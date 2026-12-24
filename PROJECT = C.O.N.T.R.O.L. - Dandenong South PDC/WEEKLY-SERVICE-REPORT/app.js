'use strict';

// The database, store names, keys and field semantics are unchanged from the existing module.
const DB = 'CONTROL_WeeklyServiceReport_DB';
const VERSION = 2;
const KPI = 'weeklyKpis';
const COMPLAINT = 'networkComplaints';
const AUDIT = 'auditEvents';
const CONTRACTS = ['V03849', 'V03861', 'V03862'];
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
let db, kpis = [], complaints = [], pending = null, editingComplaintId = null;
let reportYear=null,restorePending=null,targets={ftd:92,eta:95,nps:70,odp:99};
const TARGET_KEY='CONTROL_WEEKLY_SERVICE_TARGETS_V1';
const METRICS=['cpt','responseTime','ftd','complaints','eta','carded','ppd','nps','odp','nonCompliant'];
const PERCENT=['ftd','eta','carded','odp'];const WHOLE=['complaints','ppd','nonCompliant'];
function dateOK(s){if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T12:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;}
function validateKpi(row){if(!row||!dateOK(row.weekEnding)||!CONTRACTS.includes(row.contract))throw Error('Invalid week-ending date or contract.');for(const key of METRICS){const n=row[key];if(typeof n!=='number'||!Number.isFinite(n)||(key==='nps'?(n < -100||n >100):(n<0))||(PERCENT.includes(key)&&n>100)||(WHOLE.includes(key)&&!Number.isSafeInteger(n)))throw Error('Invalid '+key+' for '+row.weekEnding+'.');}return row;}
function validateComplaint(row){if(!row||!dateOK(row.weekEnding)||!CONTRACTS.includes(row.contract)||typeof row.userId!=='string'||!row.userId.trim()||row.userId.length>50)throw Error('Invalid complaint date, contract or User ID.');for(const k of ['networkComplaints','complaintsPerThousand'])if(typeof row[k]!=='number'||!Number.isFinite(row[k])||row[k]<0||(k==='networkComplaints'&&!Number.isSafeInteger(row[k])))throw Error('Invalid '+k+'.');return row;}
function loadTargets(){try{const t=JSON.parse(localStorage.getItem(TARGET_KEY)||'null');if(t&&Object.keys(targets).every(k=>Number.isFinite(t[k])&&t[k]>= (k==='nps'?-100:0)&&t[k]<=100))targets=t;}catch{}}


function req(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function done(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}
function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(KPI)) {
        const store = database.createObjectStore(KPI, {keyPath: 'id', autoIncrement: true});
        store.createIndex('weekEnding', 'weekEnding');
        store.createIndex('contract', 'contract');
      }
      if (!database.objectStoreNames.contains(COMPLAINT)) {
        const store = database.createObjectStore(COMPLAINT, {keyPath: 'id', autoIncrement: true});
        store.createIndex('weekEnding', 'weekEnding');
        store.createIndex('contract', 'contract');
        store.createIndex('userId', 'userId');
      }
      if (!database.objectStoreNames.contains(AUDIT)) {
        const store = database.createObjectStore(AUDIT, {keyPath: 'id', autoIncrement: true});
        store.createIndex('eventAt', 'eventAt');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Close other Weekly Service Report tabs and reload.'));
  });
}
async function all(store) {
  const transaction = db.transaction(store, 'readonly');
  const rows = await req(transaction.objectStore(store).getAll());
  await done(transaction);
  return rows;
}
async function put(store,row){if(store===KPI)validateKpi(row);else validateComplaint(row);const hasId=Number.isInteger(row.id)&&row.id>0,tx=db.transaction([store,AUDIT],'readwrite'),finished=done(tx),s=tx.objectStore(store);const before=hasId?await req(s.get(row.id)):null;const value={...row};if(!hasId)delete value.id;const id=await req(s.put(value));tx.objectStore(AUDIT).add({eventAt:new Date().toISOString(),action:before?'UPDATE':'CREATE',entityType:store,entityId:id,before:before||null,snapshot:{...value,id}});await finished;return id;}
async function del(store,id){const tx=db.transaction([store,AUDIT],'readwrite'),finished=done(tx),s=tx.objectStore(store),before=await req(s.get(id));s.delete(id);tx.objectStore(AUDIT).add({eventAt:new Date().toISOString(),action:'DELETE',entityType:store,entityId:id,before:before||null,snapshot:null});await finished;}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}
function formatDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return String(value || '');
  return new Date(value + 'T00:00:00').toLocaleDateString('en-AU');
}
function clock() {
  const date = new Date();
  $('#currentDate').textContent = new Intl.DateTimeFormat('en-AU', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Melbourne'
  }).format(date);
  $('#currentTime').textContent = new Intl.DateTimeFormat('en-AU', {
    hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true,
    timeZone: 'Australia/Melbourne'
  }).format(date);
}
function render() {
  renderYears(); renderHero(); renderSummary(); renderKpis(); renderComplaints(); renderManagement(); renderAudit().catch(console.error);
}
function renderHero() {
  // Count unique saved reporting dates, not the number of contract or complaint rows.
  const weeksForYear = rows => [...new Set(rows
    .map(row => row.weekEnding)
    .filter(date => dateOK(date) && (!reportYear || date.startsWith(String(reportYear)))))].sort();
  const kpiWeeks = weeksForYear(kpis);
  const complaintWeeks = weeksForYear(complaints);
  $('#weekCount').textContent = String(kpiWeeks.length);
  $('#latestWeek').textContent = kpiWeeks.length ? `Latest: ${formatDate(kpiWeeks.at(-1))}` : 'No KPI weeks saved';
  $('#complaintWeekCount').textContent = String(complaintWeeks.length);
  $('#latestComplaintWeek').textContent = complaintWeeks.length ? `Latest: ${formatDate(complaintWeeks.at(-1))}` : 'No complaint weeks saved';
}
function avg(key) {
  const nums=kpis.filter(r=>!reportYear||r.weekEnding?.startsWith(String(reportYear))).map(r=>r[key]).filter(Number.isFinite);return nums.length?nums.reduce((a,b)=>a+b,0)/nums.length:NaN;
}
function renderSummary() {
  const items = [
    ['CPT', 'cpt', ''], ['Response', 'responseTime', ''], ['FTD', 'ftd', '%'],
    ['Complaints', 'complaints', ''], ['2-Hr ETA', 'eta', '%'], ['Carded', 'carded', '%'],
    ['PPD', 'ppd', ''], ['NPS', 'nps', ''], ['ODP', 'odp', '%'], ['Non-comp.', 'nonCompliant', '']
  ];
  $('#yearSummary').innerHTML = items.map(([label, key, suffix]) => {
    const average = avg(key);
    const result = Number.isFinite(average)
      ? average.toFixed(['ppd', 'complaints', 'nonCompliant'].includes(key) ? 0 : 1) + suffix
      : '&mdash;';
    return `<div class="summary"><span>${label} AVG</span><strong>${result}</strong><small>All saved records</small></div>`;
  }).join('');
}
function cls(key, value) {
  if(value===null||value===undefined||value===''||!Number.isFinite(Number(value)))return '';
  const n = Number(value);
  if (key === 'ftd') return Number.isFinite(n)&&n >= targets.ftd ? 'good' : 'bad';
  if (key === 'eta') return Number.isFinite(n)&&n >= targets.eta ? 'good' : 'bad';
  if (key === 'nps') return Number.isFinite(n)&&n >= targets.nps ? 'good' : 'bad';
  if (key === 'odp') return Number.isFinite(n)&&n >= targets.odp ? 'good' : 'bad';
  return '';
}
function savedScrollPositions(selector, historySelector) {
  const result = new Map();
  $$(selector).forEach(group => {
    const scroll = group.querySelector(historySelector);
    if (scroll) result.set(group.dataset.contract, {top: scroll.scrollTop, left: scroll.scrollLeft});
  });
  return result;
}
function restoreScrollPositions(selector, historySelector, values) {
  $$(selector).forEach(group => {
    const scroll = group.querySelector(historySelector), old = values.get(group.dataset.contract);
    if (scroll && old) { scroll.scrollTop = old.top; scroll.scrollLeft = old.left; }
  });
}

// Every saved KPI is shown, grouped by contract, newest reporting periods first.
// This replaces the previous single, non-vertical-scrolling KPI register.
const KPI_KEYS = ['cpt', 'responseTime', 'ftd', 'complaints', 'eta', 'carded', 'ppd', 'nps', 'odp', 'nonCompliant'];
function renderKpis() {
  const query = $('#kpiSearch').value.trim().toLowerCase();
  const contractFilter = $('#kpiFilter').value;
  const dateFilter = $('#kpiWeekFilter').value;
  const savedScroll = savedScrollPositions('.kpi-group', '.kpi-history');
  const records = kpis.filter(row => {
    const searchable = `${row.weekEnding} ${formatDate(row.weekEnding)} ${row.contract}`.toLowerCase();
    return (!reportYear || row.weekEnding?.startsWith(String(reportYear))) && (!query || searchable.includes(query)) &&
      (!contractFilter || row.contract === contractFilter) &&
      (!dateFilter || row.weekEnding === dateFilter);
  });
  $('#kpiCount').textContent = `${records.length} records`;
  const contracts = contractFilter ? [contractFilter] : CONTRACTS;
  const header = `<thead><tr><th>Week ending</th><th>Contract</th><th>CPT</th><th>Response</th><th>FTD</th><th>Complaints</th><th>2-Hr ETA</th><th>Carded</th><th>PPD</th><th>NPS</th><th>ODP</th><th>Non-comp.</th><th>Actions</th></tr></thead>`;
  $('#kpiGroups').innerHTML = contracts.map(contract => {
    const rows = records.filter(row => row.contract === contract)
      .sort((a, b) => String(b.weekEnding).localeCompare(String(a.weekEnding)) || (a.id || 0) - (b.id || 0));
    const weeks = new Set(rows.map(record => record.weekEnding));
    const body = rows.map(record => `<tr>
      <td>${esc(formatDate(record.weekEnding))}</td>
      <td><span class="contract-chip ${esc(record.contract)}">${esc(record.contract)}</span></td>
      ${KPI_KEYS.map(key => `<td class="${cls(key, record[key])}">${record[key]===null||record[key]===undefined||record[key]===''||!Number.isFinite(Number(record[key]))?'—':esc(record[key])+(['ftd','eta','carded','odp'].includes(key)?'%':'')}</td>`).join('')}
      <td><div class="row-actions"><button class="edit" type="button" data-kedit="${record.id}">Edit</button><button class="remove" type="button" data-kremove="${record.id}">Remove</button></div></td>
    </tr>`).join('');
    return `<section class="kpi-group" data-contract="${contract}">
      <h3>${contract} · ${rows.length} saved KPI record${rows.length === 1 ? '' : 's'} across ${weeks.size} week${weeks.size === 1 ? '' : 's'}</h3>
      ${rows.length ? `<div class="table-wrap kpi-history" tabindex="0" role="region" aria-label="Historical week-ending KPIs for ${contract}. Scroll up or down for previous weeks."><table class="wide">${header}<tbody>${body}</tbody></table></div><p class="history-hint">Scroll up or down for older week-ending KPI results. Scroll sideways for additional measures.</p>` : `<div class="empty">No KPI records match your selection.</div>`}
    </section>`;
  }).join('');
  restoreScrollPositions('.kpi-group', '.kpi-history', savedScroll);
  $$('[data-kedit]').forEach(button => button.onclick = () => editKpi(Number(button.dataset.kedit)));
  $$('[data-kremove]').forEach(button => button.onclick = () => ask('kpi', Number(button.dataset.kremove)));
  calendars.kpi.refresh();
}

// Complaint history retains the prior scrollable-by-contract view and weekly rank reset.
function renderComplaints() {
  const query = $('#complaintSearch').value.trim().toLowerCase();
  const contractFilter = $('#complaintFilter').value;
  const dateFilter = $('#complaintWeekFilter').value;
  const savedScroll = savedScrollPositions('.complaint-group', '.complaint-history');
  const records = complaints.filter(row => {
    const searchable = `${row.weekEnding} ${formatDate(row.weekEnding)} ${row.contract} ${row.userId}`.toLowerCase();
    return (!reportYear || row.weekEnding?.startsWith(String(reportYear))) && (!query || searchable.includes(query)) &&
      (!contractFilter || row.contract === contractFilter) &&
      (!dateFilter || row.weekEnding === dateFilter);
  });
  $('#complaintCount').textContent = `${records.length} records`;
  const contracts = contractFilter ? [contractFilter] : CONTRACTS;
  $('#complaintGroups').innerHTML = contracts.map(contract => {
    const rows = records.filter(row => row.contract === contract)
      .sort((a, b) => String(b.weekEnding).localeCompare(String(a.weekEnding)) ||
        Number(b.networkComplaints) - Number(a.networkComplaints) || (a.id || 0) - (b.id || 0));
    const weekCount = new Set(rows.map(row => row.weekEnding)).size;
    let lastWeek = '', rank = 0;
    const body = rows.map(row => {
      if (row.weekEnding !== lastWeek) { lastWeek = row.weekEnding; rank = 0; }
      rank++;
      return `<tr><td class="rank">${rank}</td><td>${esc(formatDate(row.weekEnding))}</td><td>${esc(row.userId)}</td>
        <td>${esc(row.networkComplaints)}</td><td>${esc(row.complaintsPerThousand)}</td>
        <td><div class="row-actions"><button type="button" class="edit" data-cedit="${row.id}">Edit</button><button type="button" class="remove" data-cremove="${row.id}">Remove</button></div></td></tr>`;
    }).join('');
    return `<section class="complaint-group" data-contract="${contract}">
      <h3>${contract} · ${rows.length} saved complaint${rows.length === 1 ? '' : 's'} across ${weekCount} week${weekCount === 1 ? '' : 's'}</h3>
      ${rows.length ? `<div class="table-wrap complaint-history" tabindex="0" role="region" aria-label="Historical complaints for ${contract}. Scroll up or down for previous weeks."><table><thead><tr><th>Rank</th><th>Week ending</th><th>User ID</th><th>Network complaints</th><th>Complaints / 1K</th><th>Actions</th></tr></thead><tbody>${body}</tbody></table></div><p class="history-hint">Scroll within this contract to see older week-ending dates. Rankings restart for each week.</p>` : `<div class="empty">No complaint records match your selection.</div>`}
    </section>`;
  }).join('');
  restoreScrollPositions('.complaint-group', '.complaint-history', savedScroll);
  $$('[data-cedit]').forEach(button => button.onclick = () => editComplaint(Number(button.dataset.cedit)));
  $$('[data-cremove]').forEach(button => button.onclick = () => ask('complaint', Number(button.dataset.cremove)));
  calendars.complaint.refresh();
}

// Reusable, independent date pickers for KPI and complaint records.
// Counts come only from saved records in the corresponding IndexedDB store.
function createRecordCalendar(prefix, records, renderView) {
  const picker = $(`#${prefix}DatePicker`);
  const panel = $(`#${prefix}Calendar`);
  const display = $(`#${prefix}DateDisplay`);
  const field = $(`#${prefix}WeekFilter`);
  const days = $(`#${prefix}CalendarDays`);
  const monthLabel = $(`#${prefix}CalendarMonth`);
  let year = NaN, month = NaN;
  function counts() {
    const contract = $(`#${prefix}Filter`).value;
    const result = new Map();
    records().forEach(row => {
      if (contract && row.contract !== contract) return;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(row.weekEnding || ''))) return;
      result.set(row.weekEnding, (result.get(row.weekEnding) || 0) + 1);
    });
    return result;
  }
  function markDisplay() {
    display.innerHTML = `${field.value ? esc(formatDate(field.value)) : 'dd/mm/yyyy'} <span aria-hidden="true">&#9638;</span>`;
  }
  function draw() {
    if (!Number.isInteger(year) || !Number.isInteger(month)) return;
    const countByDate = counts();
    monthLabel.textContent = new Date(year, month, 1).toLocaleDateString('en-AU', {month: 'long', year: 'numeric'});
    days.replaceChildren();
    const offset = (new Date(year, month, 1).getDay() + 6) % 7;
    const max = new Date(year, month + 1, 0).getDate();
    for (let index = 0; index < offset; index++) {
      const spacer = document.createElement('span');
      spacer.className = 'calendar-spacer';
      days.append(spacer);
    }
    for (let number = 1; number <= max; number++) {
      const date = `${year}-${String(month + 1).padStart(2, '0')}-${String(number).padStart(2, '0')}`;
      const count = countByDate.get(date) || 0;
      const day = document.createElement('button');
      day.type = 'button';
      day.className = 'calendar-day';
      day.textContent = String(number);
      if (count) day.classList.add('has-records');
      if (date === field.value) day.classList.add('selected');
      if (new Date(year, month, number).getDay() === 5) day.classList.add('friday');
      day.title = count ? `${formatDate(date)}: ${count} saved record${count === 1 ? '' : 's'}` : `${formatDate(date)}: no saved records`;
      day.setAttribute('aria-label', day.title);
      if (date === field.value) day.setAttribute('aria-pressed', 'true');
      day.addEventListener('click', () => {
        field.value = date;
        close();
        renderView();
        display.focus();
      });
      days.append(day);
    }
  }
  function open() {
    const available = [...counts().keys()].sort();
    const reference = field.value || available.at(-1) || new Date().toLocaleDateString('en-CA');
    const selected = /^\d{4}-\d{2}-\d{2}$/.test(reference) ? reference : new Date().toISOString().slice(0, 10);
    year = Number(selected.slice(0, 4));
    month = Number(selected.slice(5, 7)) - 1;
    panel.hidden = false;
    display.setAttribute('aria-expanded', 'true');
    draw();
  }
  function close() {
    panel.hidden = true;
    display.setAttribute('aria-expanded', 'false');
  }
  function changeMonth(amount) {
    const next = new Date(year, month + amount, 1);
    year = next.getFullYear(); month = next.getMonth();
    draw();
  }
  display.addEventListener('click', () => panel.hidden ? open() : close());
  $(`#${prefix}CalendarPrev`).addEventListener('click', () => changeMonth(-1));
  $(`#${prefix}CalendarNext`).addEventListener('click', () => changeMonth(1));
  $(`#${prefix}CalendarClear`).addEventListener('click', () => {
    field.value = '';
    close(); renderView(); display.focus();
  });
  document.addEventListener('pointerdown', event => {
    if (!panel.hidden && !picker.contains(event.target)) close();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !panel.hidden) { close(); display.focus(); }
  });
  markDisplay();
  return {refresh: () => { markDisplay(); if (!panel.hidden) draw(); }, close};
}
const calendars = {
  kpi: createRecordCalendar('kpi', () => kpis, renderKpis),
  complaint: createRecordCalendar('complaint', () => complaints, renderComplaints)
};

const kpiIds = ['weekEnding','kpiContract','cpt','responseTime','ftd','complaints','eta','carded','ppd','nps','odp','nonCompliant'];
function resetKpi() {
  const message = $('#kpiMessage').textContent;
  $('#kpiForm').reset();
  $('#kpiId').value = '';
  $('#kpiFormTitle').textContent = 'Add week-ending KPIs';
  $('#cancelKpi').hidden = true;
  $('#kpiMessage').textContent = message;
}
function editKpi(id) {
  const row = kpis.find(record => record.id === id);
  if (!row) return;
  $('#kpiId').value = id;
  kpiIds.forEach(key => { $(`#${key}`).value = key === 'kpiContract' ? row.contract : row[key]; });
  $('#kpiFormTitle').textContent = 'Edit week-ending KPIs';
  $('#cancelKpi').hidden = false;
  $('.editor').scrollIntoView({behavior: 'smooth'});
}
$('#kpiForm').onsubmit = async event => {
  event.preventDefault();
  const row = {};
  kpiIds.forEach(key => {
    row[key] = ['weekEnding','kpiContract'].includes(key) ? $(`#${key}`).value : ($(`#${key}`).value.trim()===''?NaN:Number($(`#${key}`).value));
  });
  row.contract = row.kpiContract;
  delete row.kpiContract;
  const id = Number($('#kpiId').value);
  if (id) row.id = id;
  row.updatedAt = new Date().toISOString();
  try {
    await put(KPI, row);
    kpis = await all(KPI);
    render(); resetKpi();
    $('#kpiMessage').className = 'message success';
    $('#kpiMessage').textContent = id ? 'KPI record updated.' : 'KPI record saved.';
  } catch (error) {
    $('#kpiMessage').className = 'message error';
    $('#kpiMessage').textContent = `Save failed: ${error.message}`;
  }
};

function complaintRow(index, data = {}) {
  return `<tr data-id="${data.id || ''}"><td class="entry-rank">${index + 1}</td>
    <td><input data-field="userId" maxlength="50" value="${esc(data.userId || '')}" placeholder="User ID"></td>
    <td><input data-field="networkComplaints" type="number" min="0" step="0.1" value="${esc(data.networkComplaints ?? '')}" placeholder="0"></td>
    <td><input data-field="complaintsPerThousand" type="number" min="0" step="0.01" value="${esc(data.complaintsPerThousand ?? '')}" placeholder="0.00"></td>
    <td><button class="clear-batch-row" type="button">Clear</button></td></tr>`;
}
function buildComplaintRows(data = []) {
  $('#complaintBatchRows').innerHTML = Array.from({length: 10}, (_, index) => complaintRow(index, data[index] || {})).join('');
  $$('#complaintBatchRows input').forEach(input => input.oninput = updateComplaintTotals);
  $$('.clear-batch-row').forEach(button => button.onclick = () => {
    const row = button.closest('tr');
    row.dataset.id = '';
    row.querySelectorAll('input').forEach(input => input.value = '');
    updateComplaintTotals();
  });
  updateComplaintTotals();
}
function readComplaintRows() {
  return [...$('#complaintBatchRows').children].map((row, index) => ({
    rowNumber: index + 1,
    id: Number(row.dataset.id) || undefined,
    userId: row.querySelector('[data-field="userId"]').value.trim().toUpperCase(),
    networkComplaints: row.querySelector('[data-field="networkComplaints"]').value,
    complaintsPerThousand: row.querySelector('[data-field="complaintsPerThousand"]').value
  }));
}
function updateComplaintTotals() {
  const used = readComplaintRows().filter(row => row.userId || row.networkComplaints !== '' || row.complaintsPerThousand !== '');
  $('#completedComplaintRows').textContent = used.length;
  $('#batchComplaintTotal').textContent = used.reduce((total, row) => total + (Number(row.networkComplaints) || 0), 0).toLocaleString('en-AU');
}
function complaintMessage(text, type = '') {
  const message = $('#complaintMessage');
  message.className = `message ${type}`.trim();
  message.textContent = text;
}
function resetComplaint(preserve = false) {
  editingComplaintId = null;
  $('#complaintBatchForm').reset();
  buildComplaintRows();
  $('#complaintFormTitle').textContent = 'Add up to 10 complaints';
  $('#saveComplaintBatch').textContent = 'Save complaint entries';
  $('#cancelComplaint').hidden = true;
  if (!preserve) complaintMessage('');
}
function editComplaint(id) {
  const row = complaints.find(record => record.id === id);
  if (!row) return;
  editingComplaintId = id;
  $('#complaintWeek').value = row.weekEnding;
  $('#complaintContract').value = row.contract;
  buildComplaintRows([row]);
  $('#complaintFormTitle').textContent = 'Edit complaint entry';
  $('#saveComplaintBatch').textContent = 'Update complaint';
  $('#cancelComplaint').hidden = false;
  $('.complaint-editor').scrollIntoView({behavior: 'smooth'});
}
$('#complaintBatchForm').onsubmit = async event => {
  event.preventDefault();
  const weekEnding = $('#complaintWeek').value;
  const contract = $('#complaintContract').value;
  if (!weekEnding || !contract) return complaintMessage('Select the week-ending date and contract.', 'error');
  const used = readComplaintRows().filter(row => row.userId || row.networkComplaints !== '' || row.complaintsPerThousand !== '');
  if (!used.length) return complaintMessage('Enter at least one complaint record.', 'error');
  for (const row of used) {
    if (!row.userId || row.networkComplaints === '' || row.complaintsPerThousand === '') {
      return complaintMessage(`Row ${row.rowNumber}: complete all fields.`, 'error');
    }
  }
  try {
    $('#saveComplaintBatch').disabled=true;
    const batch=used.map(entry=>{const row={weekEnding,contract,userId:entry.userId,networkComplaints:entry.networkComplaints===''?NaN:Number(entry.networkComplaints),complaintsPerThousand:entry.complaintsPerThousand===''?NaN:Number(entry.complaintsPerThousand),updatedAt:new Date().toISOString()};if(entry.id)row.id=entry.id;return validateComplaint(row);});
    const ids=new Set(batch.filter(x=>x.id).map(x=>x.id));const existing=complaints.filter(x=>x.weekEnding===weekEnding&&x.contract===contract&&!ids.has(x.id));
    if(existing.length+batch.length>10)throw Error(`Top 10 limit exceeded: ${existing.length} existing plus ${batch.length} new/edited complaints.`);
    const keys=new Set(existing.map(x=>x.userId.toUpperCase()));for(const row of batch){const key=row.userId.toUpperCase();if(keys.has(key))throw Error('Duplicate User ID for this contract and week: '+key);keys.add(key);}
    const tx=db.transaction([COMPLAINT,AUDIT],'readwrite'),finished=done(tx),s=tx.objectStore(COMPLAINT),a=tx.objectStore(AUDIT),stamp=new Date().toISOString();
    for(const row of batch){const before=row.id?await req(s.get(row.id)):null;const val={...row};if(!row.id)delete val.id;const id=await req(s.put(val));a.add({eventAt:stamp,action:before?'UPDATE':'CREATE',entityType:COMPLAINT,entityId:id,before:before||null,snapshot:{...val,id}});}
    await finished;complaints=await all(COMPLAINT);reportYear=Number(weekEnding.slice(0,4));render();const count=batch.length;resetComplaint(true);complaintMessage(`${count} complaint entr${count===1?'y':'ies'} saved for ${contract}.`,'success');
  } catch (error) {
    complaintMessage(`Save failed: ${error.message}`, 'error');
  } finally { $('#saveComplaintBatch').disabled = false; }
};
function ask(type, id) {
  pending = {type, id};
  $('#deleteText').textContent = `Remove this ${type === 'kpi' ? 'KPI' : 'complaint'} record?`;
  $('#deleteDialog').showModal();
}
$('#confirmDelete').onclick = async event => {
  event.preventDefault();
  if (!pending) return;
  try {
    await del(pending.type === 'kpi' ? KPI : COMPLAINT, pending.id);
    $('#deleteDialog').close();
    pending = null;
    kpis = await all(KPI);
    complaints = await all(COMPLAINT);
    render();
  } catch (error) { alert(`Delete failed: ${error.message}`); }
};

$$('.tab').forEach(button => button.onclick = () => {
  $$('.tab').forEach(tab => tab.classList.toggle('active', tab === button));
  $$('.view').forEach(view => view.classList.toggle('active', view.id === button.dataset.view + 'View'));
  Object.values(calendars).forEach(calendar => calendar.close());
});
$('#clearKpi').onclick = resetKpi;
$('#cancelKpi').onclick = resetKpi;
$('#clearComplaint').onclick = () => resetComplaint();
$('#cancelComplaint').onclick = () => resetComplaint();
$('#kpiSearch').oninput = renderKpis;
$('#kpiFilter').onchange = renderKpis;
$('#complaintSearch').oninput = renderComplaints;
$('#complaintFilter').onchange = renderComplaints;
$('#printBlank').onclick = () => window.print();
$('#backup').onclick = async () => {
  try {
    const transaction = db.transaction(AUDIT, 'readonly');
    const audit = await req(transaction.objectStore(AUDIT).getAll());
    await done(transaction);
    const url = URL.createObjectURL(new Blob([JSON.stringify({
      database: DB, version: VERSION, exportedAt: new Date().toISOString(), kpis, complaints, audit
    }, null, 2)], {type: 'application/json'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'CONTROL_Weekly_Service_Backup.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) { alert(`Backup failed: ${error.message}`); }
};
$('#restore').onclick = () => $('#restoreFile').click();
$('#restoreFile').onchange=async event=>{const file=event.target.files?.[0];if(!file)return;try{if(file.size>20*1024*1024)throw Error('Backup exceeds 20 MB.');const backup=JSON.parse(await file.text());if(!backup||backup.database!==DB||backup.version!==VERSION||!Array.isArray(backup.kpis)||!Array.isArray(backup.complaints))throw Error('Incompatible Weekly Service backup.');if(backup.kpis.length>100000||backup.complaints.length>100000)throw Error('Backup has too many records.');const bad=[];const kSeen=new Set(),cSeen=new Set(),validK=[],validC=[];for(const r of backup.kpis){try{validateKpi(r);const key=r.weekEnding+'|'+r.contract;if(kSeen.has(key))throw Error('Duplicate KPI week and contract');kSeen.add(key);validK.push(r);}catch(e){bad.push('KPI: '+e.message);}}for(const r of backup.complaints){try{validateComplaint(r);const key=r.weekEnding+'|'+r.contract+'|'+r.userId.toUpperCase();if(cSeen.has(key))throw Error('Duplicate complaint User ID');cSeen.add(key);validC.push(r);}catch(e){bad.push('Complaint: '+e.message);}}
      const existingK=new Set(kpis.map(r=>r.weekEnding+'|'+r.contract)),existingC=new Set(complaints.map(r=>r.weekEnding+'|'+r.contract+'|'+r.userId.toUpperCase()));const newK=validK.filter(r=>!existingK.has(r.weekEnding+'|'+r.contract)),newC=validC.filter(r=>!existingC.has(r.weekEnding+'|'+r.contract+'|'+r.userId.toUpperCase()));const counts=new Map();for(const r of [...complaints,...newC]){const key=r.weekEnding+'|'+r.contract;counts.set(key,(counts.get(key)||0)+1);}if([...counts.values()].some(n=>n>10))bad.push('Complaint Top 10 limit exceeded for a contract/week.');
      restorePending={newK,newC,bad};$('#restorePreview').hidden=false;$('#restoreSummary').textContent=`${validK.length} valid KPI rows (${newK.length} new), ${validC.length} valid complaint rows (${newC.length} new), ${bad.length} invalid/conflicting entries. Existing records are not overwritten.`;$('#restoreIssues').textContent=bad.slice(0,8).join(' | ')||'No validation issues.';$('#confirmRestore').disabled=bad.length>0||(!newK.length&&!newC.length);$('#restorePreview').scrollIntoView({behavior:'smooth'});
    }catch(error){alert('Restore preview failed: '+error.message);}finally{event.target.value='';}};
$('#cancelRestore').onclick=()=>{restorePending=null;$('#restorePreview').hidden=true;};
$('#confirmRestore').onclick=async()=>{const p=restorePending;if(!p||p.bad.length)return;if(!confirm(`Import ${p.newK.length} new KPI and ${p.newC.length} new complaint records?`))return;$('#confirmRestore').disabled=true;try{const tx=db.transaction([KPI,COMPLAINT,AUDIT],'readwrite'),finished=done(tx),stamp=new Date().toISOString();for(const [name,items] of [[KPI,p.newK],[COMPLAINT,p.newC]]){const store=tx.objectStore(name);for(const item of items){const row={...item};delete row.id;const request=store.add(row);request.onsuccess=()=>{tx.objectStore(AUDIT).add({eventAt:stamp,action:'RESTORE',entityType:name,entityId:request.result,before:null,snapshot:{...row,id:request.result}});};}}await finished;kpis=await all(KPI);complaints=await all(COMPLAINT);restorePending=null;$('#restorePreview').hidden=true;render();$('#reportStatus').textContent='Backup imported successfully.';}catch(error){alert('Restore failed: '+error.message);}finally{$('#confirmRestore').disabled=false;}};

function fmtMetric(v,decimal=1){return Number.isFinite(v)?v.toFixed(decimal):'—';}
function renderYears(){const years=[...new Set([...kpis,...complaints].filter(r=>dateOK(r.weekEnding)).map(r=>Number(r.weekEnding.slice(0,4))))].sort((a,b)=>b-a),current=Number(new Intl.DateTimeFormat('en-AU',{year:'numeric',timeZone:'Australia/Melbourne'}).format(new Date()));if(!years.includes(current))years.push(current);if(!reportYear)reportYear=years[0]||current;const select=$('#reportYear');select.replaceChildren();for(const y of years){const option=document.createElement('option');option.value=y;option.textContent=y;select.append(option);}select.value=reportYear;}
function metricAverage(rows,key){const nums=rows.map(r=>r[key]).filter(Number.isFinite);return nums.length?nums.reduce((a,b)=>a+b,0)/nums.length:NaN;}
function lines(container,arr){const el=$(container);el.replaceChildren();for(const line of arr){const p=document.createElement('p');p.textContent=line;el.append(p);}}
function drawTrend(id,dates,series,maxFixed){const canvas=$(id),w=Math.max(240,canvas.clientWidth||400),height=230,dpr=window.devicePixelRatio||1;canvas.width=Math.round(w*dpr);canvas.height=Math.round(height*dpr);const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,height);ctx.font='11px Segoe UI';ctx.fillStyle='#dce5eb';if(!dates.length){ctx.fillText('No recorded data',35,105);return;}const max=maxFixed||Math.max(1,...series.flatMap(s=>s.values).filter(Number.isFinite))*1.12;for(let n=0;n<=4;n++){const y=20+n*43;ctx.strokeStyle='#ffffff30';ctx.beginPath();ctx.moveTo(35,y);ctx.lineTo(w-10,y);ctx.stroke();ctx.fillStyle='#dce5eb';ctx.fillText(String(Math.round(max*(4-n)/4)),3,y+4);}series.forEach(s=>{ctx.strokeStyle=s.color;ctx.lineWidth=3;ctx.beginPath();let started=false;s.values.forEach((v,i)=>{if(!Number.isFinite(v)){started=false;return;}const x=40+(w-55)*(dates.length===1?.5:i/(dates.length-1)),y=190-v/max*165;if(started)ctx.lineTo(x,y);else ctx.moveTo(x,y);started=true;});ctx.stroke();});}
function renderManagement(){renderYears();const yr=String(reportYear),ks=kpis.filter(r=>r.weekEnding?.startsWith(yr)),cs=complaints.filter(r=>r.weekEnding?.startsWith(yr));lines('#contractAverages',CONTRACTS.map(code=>{const r=ks.filter(x=>x.contract===code);return `${code}: ${r.length} reports | FTD ${fmtMetric(metricAverage(r,'ftd'))}% | ETA ${fmtMetric(metricAverage(r,'eta'))}% | NPS ${fmtMetric(metricAverage(r,'nps'))} | ODP ${fmtMetric(metricAverage(r,'odp'))}%`;}));
 const weeks=[...new Set(ks.map(r=>r.weekEnding))].sort(),last=weeks.at(-1),prev=weeks.at(-2),curr=ks.filter(r=>r.weekEnding===last),before=ks.filter(r=>r.weekEnding===prev);lines('#weeklyComparison',last?[`Latest week ${formatDate(last)}: ${curr.length} contract KPI records.`,prev?`Previous week ${formatDate(prev)}: ${before.length} contract KPI records.`:'No earlier week available.',...['ftd','eta','nps','odp'].map(k=>`${k.toUpperCase()}: ${fmtMetric(metricAverage(curr,k))} vs ${fmtMetric(metricAverage(before,k))}`)]:['No KPI weeks saved for this year.']);
 const missing=weeks.filter(w=>CONTRACTS.some(c=>!ks.some(r=>r.weekEnding===w&&r.contract===c))),exceptions=ks.filter(r=>['ftd','eta','nps','odp'].some(k=>Number.isFinite(r[k])&&r[k]<targets[k]));lines('#weeklyExceptions',[`${missing.length} reporting weeks missing at least one contract.`,`${exceptions.length} contract-week records below one or more targets.`,...exceptions.slice(0,10).map(r=>`${r.weekEnding} ${r.contract}: ${['ftd','eta','nps','odp'].filter(k=>r[k]<targets[k]).join(', ').toUpperCase()}`)]);
 const totals=new Map();for(const r of cs)totals.set(r.weekEnding,(totals.get(r.weekEnding)||0)+Number(r.networkComplaints||0));const ranked=[...cs].sort((a,b)=>b.networkComplaints-a.networkComplaints).slice(0,8);lines('#complaintAnalysis',[`${cs.length} complaint entries across ${new Set(cs.map(r=>r.weekEnding)).size} weeks.`,...ranked.map(r=>`${r.weekEnding} · ${r.contract} · ${r.userId}: ${r.networkComplaints}`)]);
 const recent=weeks.slice(-24);drawTrend('#weeklyTrend',recent,[{color:'#f6bf00',values:recent.map(w=>metricAverage(ks.filter(r=>r.weekEnding===w),'ftd'))},{color:'#00a6d6',values:recent.map(w=>metricAverage(ks.filter(r=>r.weekEnding===w),'eta'))}],100);const complaintWeeks=[...totals.keys()].sort().slice(-24);drawTrend('#complaintTrend',complaintWeeks,[{color:'#00a86b',values:complaintWeeks.map(w=>totals.get(w))}],null);}
async function renderAudit(){if(!db)return;try{const events=(await all(AUDIT)).slice(-50).reverse(),box=$('#weeklyAudit');box.replaceChildren();for(const a of events){const div=document.createElement('div');div.className='audit-entry';const before=a.before,after=a.snapshot;const changes=before&&after?Object.keys(after).filter(k=>JSON.stringify(before[k])!==JSON.stringify(after[k])).slice(0,5).map(k=>`${k}: ${before[k]??'—'} → ${after[k]??'—'}`).join('; '):before?'Previous record retained': 'New record';const d=new Date(a.eventAt);div.textContent=`${Number.isNaN(d.getTime())?'Unknown time':d.toLocaleString('en-AU',{timeZone:'Australia/Melbourne'})} · ${a.action} · ${a.entityType} #${a.entityId??'—'} · ${changes}`;box.append(div);}if(!events.length)box.textContent='No audit changes recorded.';}catch(e){$('#weeklyAudit').textContent='Audit unavailable: '+e.message;}}
$('#refreshAudit').onclick=renderAudit;
$('#reportYear').onchange=()=>{reportYear=Number($('#reportYear').value);render();};
$('#saveWeeklyTargets').onclick=()=>{const next={};for(const k of ['ftd','eta','nps','odp']){const text=$('#target'+k[0].toUpperCase()+k.slice(1)).value.trim(),n=text===''?NaN:Number(text);if(!Number.isFinite(n)||n<(k==='nps'?-100:0)||n>100){$('#targetMessage').textContent='Enter valid target values.';return;}next[k]=n;}targets=next;try{localStorage.setItem(TARGET_KEY,JSON.stringify(targets));$('#targetMessage').textContent='Targets saved in this browser.';}catch{$('#targetMessage').textContent='Targets active for this session only.';}render();};

// Independent CSV importers match the existing export formats.
let csvPending=null;
function parseImportCsv(text){
 const rows=[];let row=[],field='',quoted=false;const s=text.replace(/^\uFEFF/,'');
 for(let i=0;i<s.length;i++){
  const ch=s[i];
  if(ch==='"'){if(quoted&&s[i+1]==='"'){field+='"';i++;}else if(quoted)quoted=false;else if(field==='')quoted=true;else throw Error('Unexpected CSV quote');}
  else if(ch===','&&!quoted){row.push(field);field='';}
  else if((ch==='\n'||ch==='\r')&&!quoted){if(ch==='\r'&&s[i+1]==='\n')i++;row.push(field);if(row.some(x=>x.trim()))rows.push(row);row=[];field='';}
  else field+=ch;
 }
 if(quoted)throw Error('Unclosed CSV quote');row.push(field);if(row.some(x=>x.trim()))rows.push(row);return rows;
}
function importDate(v){const s=String(v??'').trim(),m=s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);if(!m)return s;const iso=`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`;return dateOK(iso)?iso:s;}
function importNumber(v){const s=String(v??'').trim().replace(/^'(?=-)/,'').replace(/%$/,'').trim();return s===''?NaN:Number(s);}
function csvKey(row,type){return type==='kpi'?`${row.weekEnding}|${row.contract}`:`${row.weekEnding}|${row.contract}|${row.userId.toUpperCase()}`;}
function clearCsvPreview(){csvPending=null;$('#csvImportPreview').hidden=true;$('#csvImportIssues').textContent='';}
async function previewCsv(file,type){
 clearCsvPreview();if(file.size>5*1024*1024)throw Error('CSV exceeds 5 MB');
 const rows=parseImportCsv(await file.text());if(!rows.length)throw Error('Empty CSV');
 const cols=type==='kpi'?['weekEnding','contract',...METRICS]:['weekEnding','contract','userId','networkComplaints','complaintsPerThousand'];
 const header=rows.shift().map(s=>s.trim());
 if(header.length!==cols.length||cols.some((c,i)=>c!==header[i]))throw Error('Columns must match the existing '+(type==='kpi'?'KPIs':'Complaints')+' CSV export: '+cols.join(', '));
 if(rows.length>10000)throw Error('Too many CSV rows (limit 10,000)');
 const current=type==='kpi'?kpis:complaints,seen=new Set(current.map(r=>csvKey(r,type))),counts=new Map(),fresh=[],issues=[];let skipped=0;
 if(type==='complaint')for(const r of current){const k=`${r.weekEnding}|${r.contract}`;counts.set(k,(counts.get(k)||0)+1);}
 rows.forEach((values,i)=>{try{
  if(values.length!==cols.length)throw Error('Incorrect column count');
  const raw=Object.fromEntries(cols.map((c,n)=>[c,values[n]]));let r;
  if(type==='kpi'){
   r={weekEnding:importDate(raw.weekEnding),contract:raw.contract.trim().toUpperCase()};
   for(const m of METRICS)r[m]=importNumber(raw[m]);validateKpi(r);
  }else{
   r={weekEnding:importDate(raw.weekEnding),contract:raw.contract.trim().toUpperCase(),userId:raw.userId.trim().replace(/^'(?=[=+@-])/,'').toUpperCase(),networkComplaints:importNumber(raw.networkComplaints),complaintsPerThousand:importNumber(raw.complaintsPerThousand)};validateComplaint(r);
  }
  const key=csvKey(r,type);if(seen.has(key)){skipped++;return;}
  if(type==='complaint'){const group=`${r.weekEnding}|${r.contract}`,n=counts.get(group)||0;if(n>=10)throw Error('Top 10 limit exceeded for '+group);counts.set(group,n+1);}
  seen.add(key);r.updatedAt=new Date().toISOString();fresh.push(r);
 }catch(e){issues.push(`Row ${i+2}: ${e.message}`);}});
 csvPending={type,fresh,issues};$('#csvImportTitle').textContent=type==='kpi'?'Review KPI CSV import':'Review Top 10 Complaints CSV import';
 $('#csvImportSummary').textContent=`${rows.length} rows: ${fresh.length} new, ${skipped} duplicates skipped, ${issues.length} rejected. Nothing saved yet.`;
 $('#csvImportIssues').textContent=issues.slice(0,25).join('\n')+(issues.length>25?`\n...and ${issues.length-25} more.`:'');
 $('#confirmCsvImport').disabled=!!issues.length||!fresh.length;$('#csvImportPreview').hidden=false;$('#csvImportPreview').scrollIntoView({behavior:'smooth',block:'start'});
}
async function commitCsv(){
 const p=csvPending;if(!p||p.issues.length||!p.fresh.length)return;$('#confirmCsvImport').disabled=true;
 try{
  const name=p.type==='kpi'?KPI:COMPLAINT,current=await all(name),seen=new Set(current.map(r=>csvKey(r,p.type))),counts=new Map();
  if(p.type==='complaint')for(const r of current){const key=`${r.weekEnding}|${r.contract}`;counts.set(key,(counts.get(key)||0)+1);}
  for(const r of p.fresh){const key=csvKey(r,p.type);if(seen.has(key))throw Error('Data changed since preview. Please import again.');seen.add(key);
   if(p.type==='complaint'){const group=`${r.weekEnding}|${r.contract}`,n=counts.get(group)||0;if(n>=10)throw Error('Top 10 limit changed since preview.');counts.set(group,n+1);}}
  const tx=db.transaction([name,AUDIT],'readwrite'),finished=done(tx),store=tx.objectStore(name),audit=tx.objectStore(AUDIT),stamp=new Date().toISOString();
  for(const r of p.fresh){const data={...r};delete data.id;const request=store.add(data);request.onsuccess=()=>audit.add({eventAt:stamp,action:'CSV_IMPORT',entityType:name,entityId:request.result,before:null,snapshot:{...data,id:request.result}});}
  await finished;kpis=await all(KPI);complaints=await all(COMPLAINT);const n=p.fresh.length,type=p.type;clearCsvPreview();render();$('#reportStatus').textContent=`Imported ${n} new ${type==='kpi'?'KPI':'complaint'} records.`;
 }catch(e){alert('Import failed: '+e.message);}finally{$('#confirmCsvImport').disabled=false;}
}
$('#importKpis').onclick=()=>$('#importKpisFile').click();$('#importComplaints').onclick=()=>$('#importComplaintsFile').click();
for(const [id,type] of [['importKpisFile','kpi'],['importComplaintsFile','complaint']])$('#'+id).onchange=async e=>{const file=e.target.files?.[0];if(!file)return;try{await previewCsv(file,type);}catch(err){clearCsvPreview();alert('Import preview failed: '+err.message);}finally{e.target.value='';}};
$('#cancelCsvImport').onclick=clearCsvPreview;$('#confirmCsvImport').onclick=commitCsv;
function csvSafe(v){const s=String(v??'');return '"'+(/^[=+@\-\t\r]/.test(s)?"'"+s:s).replaceAll('"','""')+'"';}
function exportCsvRows(name,rows,cols){const text=[cols.join(','),...rows.map(r=>cols.map(k=>csvSafe(r[k])).join(','))].join('\r\n'),url=URL.createObjectURL(new Blob(['\uFEFF',text],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);}
$('#exportKpis').onclick=()=>exportCsvRows('CONTROL-Weekly-KPIs.csv',kpis.filter(r=>!reportYear||r.weekEnding?.startsWith(String(reportYear))),['weekEnding','contract',...METRICS]);
$('#exportComplaints').onclick=()=>exportCsvRows('CONTROL-Weekly-Complaints.csv',complaints.filter(r=>!reportYear||r.weekEnding?.startsWith(String(reportYear))),['weekEnding','contract','userId','networkComplaints','complaintsPerThousand']);
$('#printManagement').onclick=()=>{document.body.classList.add('print-management');window.print();document.body.classList.remove('print-management');};
window.addEventListener('afterprint',()=>document.body.classList.remove('print-management'));
window.addEventListener('resize',()=>{if(db)renderManagement();});

(async () => {
  clock();
  setInterval(clock, 1000);
  db = await openDb();
  kpis = await all(KPI);
  complaints = await all(COMPLAINT);
    buildComplaintRows();loadTargets();for(const key of ['ftd','eta','nps','odp'])$('#target'+key[0].toUpperCase()+key.slice(1)).value=targets[key];render();$('#reportStatus').textContent='IndexedDB ready';
})().catch(error => alert(`Weekly Service storage failed: ${error.message}`));
