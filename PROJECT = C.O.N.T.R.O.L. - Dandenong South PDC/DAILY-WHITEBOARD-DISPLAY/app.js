'use strict';

/**
 * C.O.N.T.R.O.L. Daily Whiteboard Display
 * Read-only client for existing module IndexedDB stores. No writes or migrations.
 */
const SOURCE = Object.freeze({
  dock: {db: 'CONTROL_DockOnHand_DB', store: 'movements'},
  volumes: {db: 'CONTROL_VolumesCompliance_DB', store: 'dailyKpis'},
  staff: {db: 'CONTROL_HolidayNominations_DB', store: 'staff'},
  leave: {db: 'CONTROL_HolidayNominations_DB', store: 'nominations'},
  settings: {db: 'CONTROL_VolumesCompliance_DB', store: 'settings'},
  bps: {db: 'CONTROL_DailyUpdatesBPs_DB', store: 'dailyReports'}
});
const FACILITIES = Object.freeze([
  {code:'MPF', name:'Melbourne Parcel Facility',colour:'#e65100'},
  {code:'SS/W',name:'Sunshine West Parcel Facility',colour:'#7b1fa2'},
  {code:'B/W', name:'Bayswater Parcel Facility',colour:'#0067b9'},
  {code:'TPF', name:'Tullamarine Parcel Facility',colour:'#00875a'},
  {code:'M/N', name:'Melbourne North Parcel Facility',colour:'#00796b'},
  {code:'S/T', name:'Star-Track',colour:'#c2185b'},
  {code:'DLC', name:'Dandenong Letter Centre',colour:'#a4262c'},
  {code:'OTHER',name:'Other facilities',colour:'#b26a00'}
]);
const CONTRACTS = Object.freeze([
  {id:'49',code:'V03849',name:'Mornington',css:''},
  {id:'61',code:'V03861',name:'Frankston',css:'blue'},
  {id:'62',code:'V03862',name:'Dandenong',css:'green'}
]);
const $ = id => document.getElementById(id);
const locale = 'en-AU';
const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const validDate = date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date);
const num = value => {const result = Number(value);return Number.isFinite(result) ? result : 0;};
const int = value => metricNumber(value) === null ? '—' : Math.round(Number(value)).toLocaleString(locale);
const percent = value => metricNumber(value) === null ? '—' : `${Number(value).toFixed(2)}%`;
function dateAu(value) {
  if (!validDate(value)) return '—';
  return new Date(value + 'T00:00:00Z').toLocaleDateString(locale, {timeZone:'UTC',day:'2-digit',month:'2-digit',year:'numeric'});
}
function todayMelbourne(now = new Date()) {
  const parts = new Intl.DateTimeFormat(locale, {
    timeZone:'Australia/Melbourne',year:'numeric',month:'2-digit',day:'2-digit'
  }).formatToParts(now);
  const get = type => parts.find(part => part.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
function addDays(date, days) {
  const v = new Date(date + 'T00:00:00Z');
  v.setUTCDate(v.getUTCDate() + days);
  return v.toISOString().slice(0, 10);
}
function normaliseFacility(value) {
  const text = String(value ?? '').trim().toUpperCase();
  const aliases = {
    MPF:'MPF','MELBOURNE PARCEL FACILITY':'MPF',
    'SS/W':'SS/W',SSW:'SS/W','SUNSHINE WEST PARCEL FACILITY':'SS/W',
    'B/W':'B/W',BW:'B/W','BAYSWATER PARCEL FACILITY':'B/W',
    TPF:'TPF','TULLAMARINE PARCEL FACILITY':'TPF',
    'M/N':'M/N',MN:'M/N','MELBOURNE NORTH PARCEL FACILITY':'M/N',
    'S/T':'S/T',ST:'S/T','STAR-TRACK':'S/T','STAR TRACK':'S/T',
    DLC:'DLC','DANDENONG LETTER CENTRE':'DLC',
    OTHER:'OTHER','OTHER FACILITIES':'OTHER'
  };
  return aliases[text] || text;
}
function isInbound(entry) {
  return String(entry.dutyNumber ?? '').toUpperCase().trim() === 'INBOUND';
}
function scanned(entry) {
  const value = entry.aggScan;
  return typeof value === 'boolean' ? value : typeof value === 'number' ? value > 0 : /^(yes|true|1|y|checked)$/i.test(String(value ?? '').trim());
}
function summariseDock(rows, today) {
  const current = rows.filter(item => item.date === today);
  const movements = current.filter(item => !isInbound(item));
  const inbound = current.filter(isInbound);
  const timeline = current.slice().sort((a,b) => String(a.time || '').localeCompare(String(b.time || '')) || num(a.id)-num(b.id));
  const sum = key => current.reduce((total, item) => total + (metricNumber(item[key]) ?? 0), 0);
  const ulds = {total:current.some(x=>metricNumber(x.total)!==null)?sum('total'):null,direct:current.some(x=>metricNumber(x.direct)!==null)?sum('direct'):null,nonMach:current.some(x=>metricNumber(x.nonMach)!==null)?sum('nonMach'):null};
  // Count saved facility movements once each; do not count required INBOUND summary.
  const countByFacility = new Map(FACILITIES.map(item => [item.code, 0]));
  for (const movement of movements) {
    const code = normaliseFacility(movement.facility);
    countByFacility.set(FACILITIES.some(item => item.code === code) ? code : 'OTHER',
      (countByFacility.get(FACILITIES.some(item => item.code === code) ? code : 'OTHER') || 0) + 1);
  }
  const scanCount = movements.filter(scanned).length;
  return {
    hasRecords:current.length > 0,
    current, inbound, timeline, movements:movements.slice().sort((a,b) => String(a.time).localeCompare(String(b.time)) || num(a.id)-num(b.id)),
    ulds, countByFacility, truckLoads:movements.length, scanCount
  };
}
function selectPriorReport(rows, today) {
  // This is deliberately NOT "latest overall". Today and future are never eligible.
  const sorted = rows.filter(item => validDate(item.date) && item.date < today)
    .slice().sort((a,b) => b.date.localeCompare(a.date));
  return sorted[0] || null;
}
function dayBefore(date) {return addDays(date, -1);}
function reportFreshness(data, today) {
  if (!data) return {label:'No earlier saved report',isFallback:false};
  const yesterday = dayBefore(today);
  return data.date === yesterday ? {label:'Previous calendar day',isFallback:false}
    : {label:'Latest earlier saved report',isFallback:true};
}
// Exactly the same Monday-block numbering as HOLIDAY-NOMINATIONS/app.js.
function startMonday(date) {
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}
function holidayWeekBlocks(year) {
  const firstDay = `${year}-01-01`, lastDay = `${year}-12-31`;
  const firstMonday = startMonday(firstDay);
  const blocks=[];
  if(firstMonday < firstDay) blocks.push({number:0,start:firstMonday,end:addDays(firstMonday,4)});
  let start=firstMonday < firstDay ? addDays(firstMonday,7) : firstMonday;
  while(start<=lastDay && blocks.length<54){blocks.push({number:blocks.filter(b=>b.number>0).length+1,start,end:addDays(start,4)});start=addDays(start,7);}
  return blocks;
}
function nominationPeriods(request) {
  if(!['AL','LSL','48/52'].includes(request.type))return [];
  const raw = request.type==='AL' ? (request.alBlocks??request.blocks??request.weekBlocks??request.weekSelections??request.selectedWeeks??request.selectedBlocks)
    : request.type==='LSL' ? (request.lslBlocks??request.blocks??request.weekBlocks??request.weekSelections??request.selectedWeeks??request.selectedBlocks)
    : (request.purchasedBlocks??request.blocks??request.weekBlocks??request.weekSelections??request.selectedWeeks??request.selectedBlocks);
  if(Array.isArray(raw) && raw.length){
    const year=Number(request.alYear??request.planningYear??request.year??String(request.start||'').slice(0,4));
    if(!Number.isInteger(year)||year<2020||year>2100)return [];
    const blocks=holidayWeekBlocks(year);
    const chosen=[...new Set(raw.map(v=>typeof v==='object'&&v!==null?Number(v.number??v.block):Number(v)))].sort((a,b)=>a-b)
      .map(number=>blocks.find(b=>b.number===number)).filter(Boolean);
    const output=[];
    for(const block of chosen){const last=output.at(-1);if(last&&addDays(last.end,3)===block.start)last.end=block.end;
      else output.push({start:block.start,end:block.end});}
    return output;
  }
  return realIsoDate(request.start)&&realIsoDate(request.end)&&request.end>=request.start?[{start:request.start,end:request.end}]:[];
}
function upcomingLeave(staff, nominations, today, count = 5) {
  const names = new Map(staff.map(member => [Number(member.id),String(member.name || '').trim()]));
  const candidates = [];
  for (const request of nominations) {
    if (request.status !== 'Approved') continue;
    const name = names.get(Number(request.staffId));
    if (!name) continue;
    const type = request.type;
    if (!['AL','LSL','48/52'].includes(type)) continue;
    for (const dates of nominationPeriods(request)) {
      if (dates.end < today) continue;
      candidates.push({name,type,start:dates.start,end:dates.end,
        current:dates.start <= today && today <= dates.end, id:num(request.id)});
    }
  }
  candidates.sort((a,b) => Number(b.current)-Number(a.current) || a.start.localeCompare(b.start) ||
    a.end.localeCompare(b.end) || a.name.localeCompare(b.name) || a.id-b.id);
  // Deduplicate identical approved periods entered via multiple preferences.
  const unique = new Set();
  return candidates.filter(item => {
    const key = [item.name.toLowerCase(),item.type,item.start,item.end].join('|');
    if (unique.has(key)) return false;
    unique.add(key);
    return true;
  }).slice(0, count);
}

// Read existing object stores without changing records or database versions.
async function readExistingDbStore(name, storeName) {
  if (!('indexedDB' in globalThis)) throw new Error('IndexedDB is unavailable. Use the same browser profile and origin as the original C.O.N.T.R.O.L. modules.');
  // Where supported, avoid creating an empty database when a source module was never opened.
  if (typeof indexedDB.databases === 'function') {
    const existing = await indexedDB.databases();
    if (!existing.some(entry => entry.name === name)) {
      throw new Error(`${name} is not present. Open the source module from the same browser profile and origin, then refresh.`);
    }
  }
  // Opening an existing database without a version does not upgrade its schema.
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name);
    let createdNew = false;
    request.onupgradeneeded = event => {
      if (event.oldVersion === 0) {createdNew = true;request.transaction.abort();}
    };
    request.onerror = () => reject(request.error || new Error('Cannot open database.'));
    request.onblocked = () => reject(new Error('Close other CONTROL tabs and try again.'));
    request.onsuccess = () => {
      const db = request.result;
      if (createdNew || !db.objectStoreNames.contains(storeName)) {
        db.close();
        reject(new Error(`${name} has no saved ${storeName} store yet. Open the source module from the same browser profile and origin, then refresh.`));
        return;
      }
      const tx = db.transaction(storeName, 'readonly');
      const q = tx.objectStore(storeName).getAll();
      q.onsuccess = () => {const result = q.result;db.close();resolve(result);};
      q.onerror = () => {db.close();reject(q.error);};
      tx.onabort = () => {db.close();reject(tx.error || new Error('Read failed.'));};
    };
  });
}

function badge(id, text, kind) {
  const element = $(id);
  element.textContent = text;
  element.className = `source-badge ${kind || ''}`.trim();
}
// Historical viewing state is deliberately kept in memory, not persisted.
// The live clock can continue updating without moving a selected historical date.
let viewingDate = todayMelbourne();
let historyPinned = false;
function realIsoDate(v) {
  if (!validDate(v)) return false;
  const date = new Date(v + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0,10) === v;
}
function syncHistoryControls() {
  const today = todayMelbourne();
  if (viewingDate > today) viewingDate = today;
  $('reportDateSelect').value = viewingDate;
  $('reportDateSelect').max = today;
  $('dayNext').disabled = viewingDate >= today;
  $('dayToday').disabled = viewingDate === today;
  const historical = viewingDate !== today;
  document.body.classList.toggle('historical-view',historical);
  $('historyCaption').textContent = historical
    ? `Historical snapshot: ${dateAu(viewingDate)}. Compliance uses the latest earlier saved report.`
    : "Live snapshot: today's dock records, previous available compliance day.";
  $('reportDateCaption').textContent = historical ? 'HISTORICAL DATE' : 'REPORT DATE';
  $('dockDateCaption').textContent = historical ? 'Selected date · Dock on-hand' : 'Today · Dock on-hand';
  $('leavePeriodHeading').textContent = historical ? 'Approved leave as of selected date' : 'Currently away & upcoming leave';
  $('dockMetricDescription').textContent = historical ? 'Saved dock movements on selected date' : "Today's saved dock movements";
}
function selectViewingDate(value) {
  if (!realIsoDate(value) || value > todayMelbourne()) {
    $('refreshStatus').textContent = 'Please choose a valid date up to today.';
    syncHistoryControls();
    return;
  }
  if (value === viewingDate) return;
  viewingDate = value;
  historyPinned = value !== todayMelbourne();
  syncHistoryControls();
  displayClock();
  refresh();
}
function displayClock() {
  const now = new Date();
  if (!historyPinned && viewingDate !== todayMelbourne(now)) {
    viewingDate = todayMelbourne(now);
    syncHistoryControls();
    refresh();
  }
  $('topClock').textContent = new Intl.DateTimeFormat(locale,{timeZone:'Australia/Melbourne',hour:'2-digit',minute:'2-digit',hour12:false}).format(now);
  $('topDate').textContent = new Intl.DateTimeFormat(locale,{timeZone:'Australia/Melbourne',weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(now);
  const today = viewingDate;
  $('todayBadge').textContent = dateAu(today);
  $('currentDayLabel').textContent = 'Operational report for ' + new Intl.DateTimeFormat(locale,{timeZone:'UTC',weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(new Date(today+'T00:00:00Z'));
}
function clearDock() {
  for (const id of ['totalUlds','directUlds','nonMachUlds','truckTotal','scanTotal']) $(id).textContent = '—';
  $('directRatio').textContent = 'No dock data for selected date';
  $('nonMachRatio').textContent = 'No dock data for selected date';
  $('scanRatio').textContent = 'No dock data for selected date';
  $('movementCount').textContent = '0 saved loads';
  $('movementsBody').innerHTML = '<tr><td colspan="7" class="empty-cell">No dock movement entries saved for the selected date.</td></tr>';
  $('facilityGrid').innerHTML = '<p class="placeholder">No dock source counts are available for the selected date.</p>';
  $('inboundOverview').innerHTML = '<span class="inbound-heading">INBOUND</span><span>No inbound summary saved</span>';$('dockReconciliation').textContent='No dock records to reconcile.';
}
function renderDock(rows, today) {
  const summary = summariseDock(rows, today);$('sourceDock').textContent='Dock: '+dateAu(today)+(summary.hasRecords?' · saved records':' · no records');
  if (!summary.hasRecords) {
    clearDock();
    badge('dockBadge','No records on selected date','warn');
    return;
  }
  const {ulds,inbound,timeline,movements,truckLoads,scanCount,countByFacility} = summary;const discrepancies=summary.current.filter(x=>[x.total,x.direct,x.nonMach].every(v=>metricNumber(v)!==null)&&Number(x.total)!==Number(x.direct)+Number(x.nonMach));$('dockReconciliation').textContent=discrepancies.length?`${discrepancies.length} movement(s) have Total ULDs different from Direct + Non-mach. Review source records.`:'Recorded rows with complete ULD figures reconcile.';$('dockReconciliation').className=discrepancies.length?'reconcile-warning':'reconcile-ok';
  $('totalUlds').textContent = int(ulds.total);
  $('directUlds').textContent = int(ulds.direct);
  $('nonMachUlds').textContent = int(ulds.nonMach);
  $('truckTotal').textContent = int(truckLoads);
  $('scanTotal').textContent = int(scanCount);
  $('directRatio').textContent = `${ulds.total !== null && ulds.direct !== null && ulds.total>0 ? (ulds.direct / ulds.total * 100).toFixed(1)+'%' : '—'} of total ULDs`;
  $('nonMachRatio').textContent = `${ulds.total !== null && ulds.nonMach !== null && ulds.total>0 ? (ulds.nonMach / ulds.total * 100).toFixed(1)+'%' : '—'} of total ULDs`;
  $('scanRatio').textContent = `${truckLoads ? (scanCount / truckLoads * 100).toFixed(1) : '0.0'}% of source loads scanned`;
  badge('dockBadge',`${summary.current.length} saved movement${summary.current.length===1?'':'s'}`,'ok');
  $('facilityGrid').innerHTML = FACILITIES.map(f => `<article class="facility" style="--tone:${f.colour}"><b>${safe(f.code)}</b><strong>${int(countByFacility.get(f.code))}</strong><small>${safe(f.name)}</small></article>`).join('');
  const inboundTotals = key => inbound.reduce((acc,row) => acc + num(row[key]),0);
  $('inboundOverview').innerHTML = inbound.length
    ? `<span class="inbound-heading">INBOUND · ${inbound.length} ${inbound.length===1?'entry':'entries'}</span><span>Direct ULDs: <b>${int(inboundTotals('direct'))}</b></span><span>Non-mach ULDs: <b>${int(inboundTotals('nonMach'))}</b></span><span>Total ULDs: <b>${int(inboundTotals('total'))}</b></span>`
    : '<span class="inbound-heading">INBOUND</span><span>No inbound summary saved</span>';
  $('movementCount').textContent = `${timeline.length} entries (${truckLoads} loads + ${inbound.length} inbound)`;
  $('movementsBody').innerHTML = timeline.length ? timeline.map(item => {
    const inboundRow = isInbound(item);
    const code = inboundRow ? 'INBOUND' : normaliseFacility(item.facility);
    const f = FACILITIES.find(f => f.code === code);
    return `<tr class="${inboundRow?'inbound-row':''}"><td>${safe(item.time || '—')}</td><td>${safe(item.dutyNumber || '—')}</td><td><span class="facility-tag">${safe(inboundRow ? 'INBOUND · Dock summary' : f ? `${f.code} · ${f.name}` : code || 'Other')}</span></td><td>${int(item.direct)}</td><td>${int(item.nonMach)}</td><td><b>${int(item.total)}</b></td><td class="${inboundRow?'':scanned(item)?'yes':'no'}">${inboundRow?'—':scanned(item)?'Yes':'No'}</td></tr>`;
  }).join('') : '<tr><td colspan="7" class="empty-cell">No entries on this day.</td></tr>';
}
function clearVolumes(message) {
  contractDetailSnapshot = null;
  if ($('contractDetailDialog')?.open) $('contractDetailDialog').close();
  if ($('contractOverviewDialog')?.open) $('contractOverviewDialog').close();
  for (const id of ['volumeDate','facilityVolume','facilitySection','facilityScan']) $(id).textContent = '—';
  $('volumeFreshness').textContent = 'No earlier reporting date';$('sourceVolume').textContent='Compliance report unavailable';
  $('volumeFreshness').className = 'freshness warn';
  $('sectionTarget').textContent = '—'; $('scanTarget').textContent = '—';
  $('contractCards').innerHTML = '<p class="placeholder">No previous saved Volumes & Compliance Report.</p>';
  $('fallbackNote').textContent = message;
}
function complianceTarget(value,target,elementId){const el=$(elementId),actual=metricNumber(value),goal=metricNumber(target);if(actual===null||goal===null){el.textContent='No recorded result / target';el.className='target-caption';return;}const pass=actual>=goal;el.textContent=`${goal.toFixed(1)}% target · ${pass?'Achieved':'Below target'}`;el.className='target-caption '+(pass?'pass':'fail');}
let contractDetailSnapshot = null;
function metricNumber(value) {
  return value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
}
function pointDifference(contractValue, facilityValue) {
  const a = metricNumber(contractValue), b = metricNumber(facilityValue);
  if (a === null || b === null) return '—';
  const diff = a - b;
  return `${diff > 0 ? '+' : ''}${diff.toFixed(2)} pp`;
}
function targetCaption(value, target) {
  const actual = metricNumber(value);
  return actual === null ? 'No result recorded' : actual >= target ? 'Target achieved' : 'Below target';
}
function detailVolume(record, contract) {
  const v=metricNumber(record[`v${contract.id}Volume`]);
  return v === null ? '—' : int(v);
}
function contractDetailMarkup(record, contract, targetSection, targetScan) {
  const volume=metricNumber(record[`v${contract.id}Volume`]);
  const section=record[`v${contract.id}Section`];
  const scan=record[`v${contract.id}Scan`];
  const facilityVolume=metricNumber(record.facVolume) ?? ([record.v49Volume,record.v61Volume,record.v62Volume].every(v=>metricNumber(v)!==null)?Number(record.v49Volume)+Number(record.v61Volume)+Number(record.v62Volume):null);
  const share = volume === null || facilityVolume === null || facilityVolume <= 0 ? '—' : `${(volume/facilityVolume*100).toFixed(1)}%`;
  const deltaSection=pointDifference(section,record.facSection);
  const deltaScan=pointDifference(scan,record.facScan);
  return `
    <div class="detail-date">Reporting date: <strong>${dateAu(record.date)}</strong><span>Selected operational date: ${dateAu(viewingDate)}</span></div>
    <div class="detail-metrics">
      <article class="detail-metric"><span>Parcels recorded</span><strong>${detailVolume(record,contract)}</strong><small>${share} of facility volume</small></article>
      <article class="detail-metric"><span>2-hour sectioning</span><strong>${percent(section)}</strong><small>${targetCaption(section,targetSection)} · target ${percent(targetSection)}</small></article>
      <article class="detail-metric"><span>Scanning compliance</span><strong>${percent(scan)}</strong><small>${targetCaption(scan,targetScan)} · target ${percent(targetScan)}</small></article>
    </div>
    <h3>Contract versus facility</h3>
    <div class="detail-table-wrap"><table class="detail-table"><thead><tr><th>Measurement</th><th>${safe(contract.code)}</th><th>Facility</th><th>Difference</th></tr></thead>
      <tbody>
        <tr><th>Parcel volume</th><td>${detailVolume(record,contract)}</td><td>${int(facilityVolume)}</td><td>${share} of facility</td></tr>
        <tr><th>2-hour sectioning</th><td>${percent(section)}</td><td>${percent(record.facSection)}</td><td>${deltaSection}</td></tr>
        <tr><th>Scanning compliance</th><td>${percent(scan)}</td><td>${percent(record.facScan)}</td><td>${deltaScan}</td></tr>
      </tbody></table></div>
    <p class="detail-explainer">Differences for compliance are in percentage points against facility performance. Targets come from the saved Volume &amp; Compliance settings.</p>
  `;
}
function showContractDetail(id) {
  const contract=CONTRACTS.find(item => item.id === id);
  if (!contract || !contractDetailSnapshot) return;
  const {record,targetSection,targetScan}=contractDetailSnapshot;
  $('detailContractTitle').textContent=`${contract.code} · ${contract.name}`;
  $('contractDetailBody').innerHTML=contractDetailMarkup(record,contract,targetSection,targetScan);
  const modal=$('contractDetailDialog');
  if (!modal.open) modal.showModal();
}
function refreshOpenContractDetail() {
  const modal=$('contractDetailDialog');
  if (modal.open && modal.dataset.contractId && contractDetailSnapshot) showContractDetail(modal.dataset.contractId);
}
function updateContractOverview() {
  const contents = $('contractOverviewContents');
  if (!contractDetailSnapshot) {
    contents.innerHTML = '<p class="placeholder">No prior saved Volumes &amp; Compliance report is available.</p>';
    $('contractOverviewDate').textContent = 'No earlier reporting date';
    $('contractOverviewNote').textContent = 'Select a later operational date if historical reports exist.';
    return;
  }
  const {record} = contractDetailSnapshot;
  $('contractOverviewDate').textContent = `Reporting date: ${dateAu(record.date)} · Operational date: ${dateAu(viewingDate)}`;
  contents.innerHTML = CONTRACTS.map(c => `<article class="contract-tv-card ${c.css}">
    <h3>${safe(c.code)} <small>${safe(c.name)}</small></h3>
    <div class="contract-tv-volume"><span>Parcel volume</span><strong>${detailVolume(record,c)}</strong></div>
    <div class="contract-tv-metric"><span>2-hour sectioning compliance</span><strong>${percent(record[`v${c.id}Section`])}</strong></div>
    <div class="contract-tv-metric"><span>Scanning compliance</span><strong>${percent(record[`v${c.id}Scan`])}</strong></div>
  </article>`).join('');
  const fresh=reportFreshness(record, viewingDate);
  $('contractOverviewNote').textContent = fresh.isFallback
    ? `Previous calendar day has no report. Showing last known saved results for ${dateAu(record.date)}.`
    : `All three contract figures are saved results for ${dateAu(record.date)}.`;
}
function openContractOverview() {
  updateContractOverview();
  const dialog=$('contractOverviewDialog');
  if (!dialog.open) dialog.showModal();
}
function renderVolumes(rows, settings, today) {
  const record = selectPriorReport(rows, today);
  if (!record) {
    clearVolumes('No Volumes & Compliance records were found before the selected date.');
    badge('volumeBadge','No earlier report','warn');
    return;
  }
  const fresh = reportFreshness(record, today);
  const configured = settings.find(item => item.key === 'kpiTargets')?.value || {};
  const targetSection = metricNumber(configured.section) ?? 95;
  const targetScan = metricNumber(configured.scan) ?? 98;
  $('volumeDate').textContent = dateAu(record.date);$('sourceVolume').textContent='Compliance report: '+dateAu(record.date)+(fresh.isFallback?' (historical fallback)':' (previous day)');
  $('volumeFreshness').textContent = fresh.label;
  $('volumeFreshness').className = 'freshness' + (fresh.isFallback ? ' warn' : '');
  $('facilityVolume').textContent = int(metricNumber(record.facVolume) ?? ([record.v49Volume,record.v61Volume,record.v62Volume].every(v=>metricNumber(v)!==null)?Number(record.v49Volume)+Number(record.v61Volume)+Number(record.v62Volume):null));
  $('facilitySection').textContent = percent(record.facSection);
  $('facilityScan').textContent = percent(record.facScan);
  complianceTarget(record.facSection,targetSection,'sectionTarget');
  complianceTarget(record.facScan,targetScan,'scanTarget');
  contractDetailSnapshot = {record,targetSection,targetScan};
  if ($('contractOverviewDialog').open) updateContractOverview();
  $('contractCards').innerHTML = CONTRACTS.map(c => `<article class="contract ${c.css}">
    <button type="button" class="contract-open" data-contract-id="${c.id}" aria-label="View full breakdown for ${c.code} ${c.name}"><span class="contract-code">${c.code}</span><span class="contract-name">${c.name}</span><span class="contract-click-hint">View breakdown ↗</span></button>
    <strong>${int(record[`v${c.id}Volume`])}</strong>
    <div class="contract-line"><span>2-hour sectioning</span><b>${percent(record[`v${c.id}Section`])}</b></div>
    <div class="contract-line"><span>Scanning</span><b>${percent(record[`v${c.id}Scan`])}</b></div>
  </article>`).join('');
  refreshOpenContractDetail();
  $('fallbackNote').textContent = fresh.isFallback
    ? `The day before the selected date (${dateAu(dayBefore(today))}) has no saved result. Showing the most recent earlier report from ${dateAu(record.date)}. The figures are from the explicitly displayed reporting date.`
    : `Using the previous calendar day saved results from ${dateAu(record.date)}. The selected operational date is excluded from compliance figures.`;
  badge('volumeBadge',fresh.isFallback?'Historical fallback':'Previous day available',fresh.isFallback?'warn':'ok');
}
function renderLeave(staff,requests,today) {
  const away=upcomingLeave(staff,requests,today,10000).filter(x=>x.current);$('awayTodayCount').textContent=away.length+' staff on approved leave for '+dateAu(today);$('awayTodayList').textContent=away.length?away.map(x=>x.name+' ('+x.type+')').join(' · '):'No approved leave covering this date.';const upcoming = upcomingLeave(staff,requests,today);$('sourceLeave').textContent='Leave: approved records as of '+dateAu(today);
  if (!upcoming.length) {
    $('leaveList').innerHTML = '<div class="empty-leave">No approved leave periods were found on or after the selected date.</div>';
    $('leaveNote').textContent = 'Only approved records appear here. Pending nominations are excluded.';
    badge('leaveBadge','No upcoming approvals','warn');
    return;
  }
  $('leaveList').innerHTML = upcoming.map(entry => `<article class="leave-item ${entry.current?'current':''}">
    <span class="leave-state">${entry.current?'On leave at selected date':'Upcoming leave'}</span>
    <h3>${safe(entry.name)}</h3><span class="leave-type">${entry.type === 'AL'?'Annual Leave':entry.type === 'LSL'?'Long-service Leave':'Purchased Leave (48/52)'}</span>
    <dl><div><dt>Start date</dt><dd>${dateAu(entry.start)}</dd></div><div><dt>End date</dt><dd>${dateAu(entry.end)}</dd></div></dl>
  </article>`).join('');
  $('leaveNote').textContent = `${upcoming.length} of the next approved leave period${upcoming.length===1?'':'s'} shown. Separate non-consecutive Annual Leave blocks appear as separate periods.`;
  badge('leaveBadge',`${upcoming.length} current / upcoming`,'ok');
}


// DAILY-UPDATES-BPS records are keyed by reporting date. Do not fall back to another
// day: a blank entry or a different day's confirmation must not imply today's wave.
function selectBpsForDate(reports, date) {
  if (!validDate(date) || !Array.isArray(reports)) return null;
  const report = reports.find(item => item && item.date === date);
  if (!report) return null;
  const rawKg = report.expressKg;
  const kg = rawKg === null || rawKg === undefined || rawKg === ''
    ? null : Number(rawKg);
  return {
    date,
    secondConfirmed: typeof report.secondConfirmed === 'boolean' ? report.secondConfirmed : null,
    thirdConfirmed: typeof report.thirdConfirmed === 'boolean' ? report.thirdConfirmed : null,
    expressKg: kg !== null && Number.isFinite(kg) && kg >= 0 ? kg : null
  };
}

function setWaveConfirmation(elementId, value) {
  const element = $(elementId);
  const available = value !== null;
  element.textContent = !available ? 'Not recorded' : value ? 'Confirmed' : 'Not confirmed';
  element.classList.remove('confirmed','unconfirmed','unknown');
  element.classList.add(!available ? 'unknown' : value ? 'confirmed' : 'unconfirmed');
}

function renderBps(reports, date) {
  const report = selectBpsForDate(reports, date);
  $('bpsReportDate').textContent = dateAu(date);$('sourceBps').textContent='BPS report: '+dateAu(date);
  const known = report !== null;
  setWaveConfirmation('secondWaveStatus',known ? report.secondConfirmed : null);
  setWaveConfirmation('thirdWaveStatus',known ? report.thirdConfirmed : null);
  $('expressWaveKg').textContent = known && report.expressKg !== null
    ? `${report.expressKg.toLocaleString(locale,{maximumFractionDigits:2})} kg` : '—';
  $('expressWaveKg').classList.toggle('no-value',!known || report.expressKg === null);
  $('expressWeightNote').textContent = !known ? 'No BPS report for selected date'
    : report.expressKg === null ? 'Weight not yet provided' : 'Combined 2nd / 3rd Express weight';
  badge('bpsBadge', known ? 'Daily report saved' : 'No report for date', known ? 'ok' : 'warn');
}

function clearBps() {
  $('bpsReportDate').textContent = dateAu(viewingDate);$('sourceBps').textContent='BPS source unavailable';
  setWaveConfirmation('secondWaveStatus',null);
  setWaveConfirmation('thirdWaveStatus',null);
  $('expressWaveKg').textContent='—';
  $('expressWaveKg').classList.add('no-value');
  $('expressWeightNote').textContent='BPS source unavailable';
  badge('bpsBadge','BPS unavailable','error');
}

let loading=false,refreshPending=false;
async function refresh(){
 if(loading){refreshPending=true;return;}
 loading=true;$('refreshButton').disabled=true;
 const date=viewingDate;
 $('refreshStatus').textContent='Refreshing saved records…';
 try{
  const results=await Promise.allSettled([
   readExistingDbStore(SOURCE.dock.db,SOURCE.dock.store),readExistingDbStore(SOURCE.volumes.db,SOURCE.volumes.store),
   readExistingDbStore(SOURCE.settings.db,SOURCE.settings.store),readExistingDbStore(SOURCE.staff.db,SOURCE.staff.store),
   readExistingDbStore(SOURCE.leave.db,SOURCE.leave.store),readExistingDbStore(SOURCE.bps.db,SOURCE.bps.store)
  ]);
  if(date!==viewingDate){refreshPending=true;return;}
  const [dock,volumes,settings,staff,leave,bps]=results;
  let failed=0;
  if(dock.status==='fulfilled')renderDock(dock.value,date);
  else{failed++;clearDock();badge('dockBadge','Dock unavailable','error');$('sourceDock').textContent='Dock source unavailable';console.warn('Dock unavailable',dock.reason);}
  if(volumes.status==='fulfilled')renderVolumes(volumes.value,settings.status==='fulfilled'?settings.value:[],date);
  else{failed++;clearVolumes('Open VOL-COMPLIANCE-REPORT in the same browser profile and origin.');badge('volumeBadge','Volumes unavailable','error');console.warn('Volumes unavailable',volumes.reason);}
  if(settings.status!=='fulfilled'){failed++;$('sourceVolume').textContent+=' · settings unavailable (default targets used)';}
  if(staff.status==='fulfilled'&&leave.status==='fulfilled')renderLeave(staff.value,leave.value,date);
  else{failed++;$('leaveList').innerHTML='<div class="empty-leave">Leave records unavailable. Open HOLIDAY-NOMINATIONS in the same browser profile and origin.</div>';$('awayTodayCount').textContent='Staff away unavailable';$('awayTodayList').textContent='';$('sourceLeave').textContent='Leave source unavailable';badge('leaveBadge','Leave unavailable','error');}
  if(bps.status==='fulfilled')renderBps(bps.value,date);
  else{failed++;clearBps();console.warn('BPS unavailable',bps.reason);}
  const stamp=new Intl.DateTimeFormat(locale,{timeZone:'Australia/Melbourne',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date());
  $('lastUpdated').textContent='Refreshed '+stamp;$('tvUpdated').textContent='Refreshed '+stamp;
  $('refreshStatus').textContent=failed?`${failed} source section(s) unavailable. Check source status below.`:'All source reads completed';
  $('tvConnection').textContent=failed?`${failed} source section(s) unavailable`:'Saved data refreshed';
  document.body.classList.toggle('tv-source-warning',Boolean(failed));
 }catch(error){$('refreshStatus').textContent='Refresh error: '+error.message;console.error(error);}
 finally{loading=false;$('refreshButton').disabled=false;if(refreshPending||date!==viewingDate){refreshPending=false;refresh();}}
}
// TV layout can also run without browser-level fullscreen, such as when a TV kiosk restricts it.
let tvModeEnabled = false,rotationEnabled=false,rotationIndex=0;const rotationSections=['dock-panel','performance-panel','express-panel','leave-panel'];
function rotateTv(){if(!tvModeEnabled||!rotationEnabled||document.hidden||window.matchMedia('(prefers-reduced-motion: reduce)').matches||document.querySelector('dialog[open]'))return;rotationIndex=(rotationIndex+1)%rotationSections.length;const el=document.querySelector('.'+rotationSections[rotationIndex]);el?.scrollIntoView({behavior:'smooth',block:'center'});}

function setTvMode(enabled) {
  tvModeEnabled = Boolean(enabled);
  document.body.classList.toggle('tv-mode', tvModeEnabled);
  const button = $('fullscreenButton');
  button.textContent = tvModeEnabled ? 'Exit TV display' : '⛶ TV display';
  button.setAttribute('aria-pressed', String(tvModeEnabled));
  if (!tvModeEnabled) $('dockTimeline').scrollTop = 0;
}
async function enterTvMode() {
  if (tvModeEnabled) return;
  setTvMode(true);
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen({navigationUI:'hide'});
    } else if (!document.documentElement.requestFullscreen) {
      $('refreshStatus').textContent = 'TV layout active. Press F11 to hide browser chrome.';
    }
  } catch (error) {
    // Keep television styling available even if browser fullscreen is denied.
    $('refreshStatus').textContent = 'TV layout active. Press F11 for full screen, or Esc to exit TV mode.';
  }
}
async function leaveTvMode() {
  setTvMode(false);
  if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
    try { await document.exitFullscreen(); } catch (_) {}
  }
}
async function toggleFullscreen() {
  if (tvModeEnabled) await leaveTvMode();
  else await enterTvMode();
}
function tvAutoScroll() {
  if (!tvModeEnabled || document.hidden || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const timeline = $('dockTimeline');
  if (!timeline || timeline.scrollHeight <= timeline.clientHeight + 4) return;
  const atEnd = timeline.scrollTop + timeline.clientHeight >= timeline.scrollHeight - 12;
  timeline.scrollTo({top:atEnd ? 0 : Math.min(timeline.scrollTop + 42,timeline.scrollHeight),behavior:'smooth'});
}

const WHITEBOARD_LOGIC = {todayMelbourne,addDays,normaliseFacility,summariseDock,selectPriorReport,reportFreshness,holidayWeekBlocks,nominationPeriods,upcomingLeave,selectBpsForDate};
if (typeof module !== 'undefined' && module.exports) module.exports = WHITEBOARD_LOGIC;
if (typeof document !== 'undefined') {
  $('refreshButton').addEventListener('click',refresh);
  $('openContractOverview').addEventListener('click',openContractOverview);
  $('closeContractOverview').addEventListener('click',() => $('contractOverviewDialog').close());
  $('contractOverviewDialog').addEventListener('click',event => {
    if (event.target === $('contractOverviewDialog')) $('contractOverviewDialog').close();
  });
  $('contractCards').addEventListener('click',event => {
    const button = event.target.closest('button[data-contract-id]');
    if (!button || !$('contractCards').contains(button)) return;
    $('contractDetailDialog').dataset.contractId = button.dataset.contractId;
    showContractDetail(button.dataset.contractId);
  });
  $('closeContractDetail').addEventListener('click',() => $('contractDetailDialog').close());
  $('contractDetailDialog').addEventListener('click',event => {
    if (event.target === $('contractDetailDialog')) $('contractDetailDialog').close();
  });
  $('reportDateSelect').addEventListener('change',event => selectViewingDate(event.target.value));
  $('dayPrev').addEventListener('click',() => selectViewingDate(addDays(viewingDate,-1)));
  $('dayNext').addEventListener('click',() => selectViewingDate(addDays(viewingDate,1)));
  $('dayToday').addEventListener('click',() => selectViewingDate(todayMelbourne()));
  syncHistoryControls();
  $('fullscreenButton').addEventListener('click',toggleFullscreen);$('rotationButton').addEventListener('click',()=>{rotationEnabled=!rotationEnabled;$('rotationButton').setAttribute('aria-pressed',String(rotationEnabled));$('rotationButton').textContent=rotationEnabled?'Stop TV rotation':'Rotate TV sections';});$('snapshotButton').addEventListener('click',()=>window.print());
  $('tvExitButton').addEventListener('click',leaveTvMode);
  document.addEventListener('fullscreenchange',() => { // Escape exits both fullscreen and the TV layout.
    if (tvModeEnabled && !document.fullscreenElement) setTvMode(false);
  });
  document.addEventListener('keydown',event => {
    if ($('contractDetailDialog').open || $('contractOverviewDialog').open) return;
    if (event.code === 'Escape' && tvModeEnabled && !document.fullscreenElement) setTvMode(false);
    else if (event.code === 'KeyF' && !event.ctrlKey && !event.metaKey && !event.altKey && !['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName)) {
      event.preventDefault();toggleFullscreen();
    }
  });
  setInterval(tvAutoScroll,8000);setInterval(rotateTv,15000);
  setInterval(displayClock,1000);
  setInterval(refresh,60000);
  document.addEventListener('visibilitychange',() => {if (!document.hidden) refresh();});
  window.addEventListener('focus',refresh);
  displayClock();
  refresh();
}
