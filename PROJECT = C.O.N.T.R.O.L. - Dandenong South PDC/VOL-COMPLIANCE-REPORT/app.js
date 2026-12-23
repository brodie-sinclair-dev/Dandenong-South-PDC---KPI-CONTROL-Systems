/* CONTROL IndexedDB storage layer */
const DB_NAME = 'CONTROL_VolumesCompliance_DB';
const DB_VERSION = 1;
const STORES = {
  dailyKpis: 'dailyKpis',
  settings: 'settings',
  audit: 'auditEvents'
};

const KPI_FIELDS=['facSection','facScan','v49Section','v49Scan','v49Volume','v61Section','v61Scan','v61Volume','v62Section','v62Scan','v62Volume'];
const PERCENT_FIELDS=KPI_FIELDS.filter(k=>!k.endsWith('Volume'));
const VOLUME_FIELDS=KPI_FIELDS.filter(k=>k.endsWith('Volume'));
function validDate(value){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const d=new Date(value+'T00:00:00Z');return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===value;}
function validateKpi(record){if(!record||!validDate(record.date))throw Error('Invalid calendar date.');for(const key of KPI_FIELDS){const v=record[key];if(typeof v!=='number'||!Number.isFinite(v)||v<0||(PERCENT_FIELDS.includes(key)&&v>100)||(VOLUME_FIELDS.includes(key)&&(!Number.isSafeInteger(v))))throw Error('Invalid '+key+' on '+record.date+'.');}const sum=record.v49Volume+record.v61Volume+record.v62Volume;if(!Number.isSafeInteger(sum)||sum<0)throw Error('Facility volume is outside the supported range.');if(record.facVolume!==undefined&&record.facVolume!==null&&record.facVolume!==sum)throw Error('Facility volume does not match the contract sum on '+record.date+'.');return {...record,facVolume:sum,month:record.date.slice(0,7)};}
function validateTargets(v){if(!v||!Number.isFinite(v.section)||!Number.isFinite(v.scan)||v.section<0||v.section>100||v.scan<0||v.scan>100)throw Error('Targets must be numbers between 0 and 100.');return v;}

let dbPromise;

function requestPromise(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionPromise(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
  });
}

function openControlDb() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('This browser does not support IndexedDB.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = event => {
      const db = event.target.result;
      if (!db.objectStoreNames.contains(STORES.dailyKpis)) {
        const store = db.createObjectStore(STORES.dailyKpis, { keyPath: 'date' });
        store.createIndex('month', 'month', { unique: false });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.settings)) {
        db.createObjectStore(STORES.settings, { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains(STORES.audit)) {
        const audit = db.createObjectStore(STORES.audit, { keyPath: 'id', autoIncrement: true });
        audit.createIndex('eventAt', 'eventAt', { unique: false });
        audit.createIndex('entityDate', 'entityDate', { unique: false });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Database upgrade blocked. Close other CONTROL tabs and reload.'));
  });
  return dbPromise;
}

async function getAllDailyKpis() {
  const db = await openControlDb();
  const tx = db.transaction(STORES.dailyKpis, 'readonly');
  const rows = await requestPromise(tx.objectStore(STORES.dailyKpis).getAll());
  await transactionPromise(tx);
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

async function getMonthlyKpis(month) {
  const db = await openControlDb();
  const tx = db.transaction(STORES.dailyKpis, 'readonly');
  const rows = await requestPromise(tx.objectStore(STORES.dailyKpis).index('month').getAll(month));
  await transactionPromise(tx);
  return rows.sort((a, b) => a.date.localeCompare(b.date));
}

async function putDailyKpi(record) {
  record=validateKpi(record);const db=await openControlDb();const tx=db.transaction([STORES.dailyKpis,STORES.audit],'readwrite');
  const done=transactionPromise(tx),store=tx.objectStore(STORES.dailyKpis);
  const previous=await requestPromise(store.get(record.date));const stamp=new Date().toISOString();
  const stored={...record,createdAt:previous?.createdAt||stamp,updatedAt:stamp,storageVersion:1};
  store.put(stored);tx.objectStore(STORES.audit).add({eventAt:stamp,action:previous?'UPDATE':'CREATE',entityType:'DailyKpi',entityDate:record.date,before:previous||null,snapshot:stored});
  await done;return stored;
}
async function deleteDailyKpi(date) {
  const db = await openControlDb();
  const tx = db.transaction([STORES.dailyKpis, STORES.audit], 'readwrite');
  const previous = await requestPromise(tx.objectStore(STORES.dailyKpis).get(date));
  tx.objectStore(STORES.dailyKpis).delete(date);
  tx.objectStore(STORES.audit).add({
    eventAt: new Date().toISOString(),
    action: 'DELETE',
    entityType: 'DailyKpi',
    entityDate: date,
    before: previous || null, snapshot: null
  });
  await transactionPromise(tx);
}

async function getSetting(key, fallback = null) {
  const db = await openControlDb();
  const tx = db.transaction(STORES.settings, 'readonly');
  const row = await requestPromise(tx.objectStore(STORES.settings).get(key));
  await transactionPromise(tx);
  return row ? row.value : fallback;
}

async function putSetting(key, value) {
  const db = await openControlDb();
  const tx = db.transaction([STORES.settings, STORES.audit], 'readwrite');
  tx.objectStore(STORES.settings).put({ key, value, updatedAt: new Date().toISOString() });
  tx.objectStore(STORES.audit).add({ eventAt: new Date().toISOString(), action: 'UPDATE', entityType: 'Setting', entityDate: key, snapshot: value });
  await transactionPromise(tx);
}

async function exportDatabase() {
  const db = await openControlDb();
  const output = { database: DB_NAME, version: DB_VERSION, exportedAt: new Date().toISOString(), stores: {} };
  for (const storeName of Object.values(STORES)) {
    const tx = db.transaction(storeName, 'readonly');
    output.stores[storeName] = await requestPromise(tx.objectStore(storeName).getAll());
    await transactionPromise(tx);
  }
  return output;
}

async function importDatabase(payload) {
  if(!payload||payload.database!==DB_NAME||payload.version!==DB_VERSION||!payload.stores)throw Error('This is not a compatible CONTROL Volumes & Compliance backup.');
  const names=Object.values(STORES);for(const name of names)if(!Array.isArray(payload.stores[name]))throw Error('Missing backup store: '+name);
  if(payload.stores.dailyKpis.length>100000||payload.stores.auditEvents.length>200000)throw Error('Backup is too large.');
  const dates=new Set();for(const r of payload.stores.dailyKpis){validateKpi(r);if(dates.has(r.date))throw Error('Duplicate backup date: '+r.date);dates.add(r.date);}
  for(const s of payload.stores.settings){if(!s||typeof s.key!=='string'||!s.key)throw Error('Invalid backup setting.');if(s.key==='kpiTargets')validateTargets(s.value);}
  for(const a of payload.stores.auditEvents){if(!a||typeof a!=='object'||(a.id!==undefined&&(!Number.isInteger(a.id)||a.id<1)))throw Error('Invalid audit entry.');}
  const db=await openControlDb(),tx=db.transaction(names,'readwrite'),done=transactionPromise(tx);
  for(const name of names){const store=tx.objectStore(name);store.clear();for(const row of payload.stores[name])store.put(row);}
  await done;
}
async function migrateLegacyLocalStorage() {
  const raw=localStorage.getItem('control.volumesCompliance.v1'),targetsRaw=localStorage.getItem('control.kpiTargets.v1');
  let legacyRecords=[],legacyTargets=null;try{legacyRecords=JSON.parse(raw||'[]');legacyTargets=JSON.parse(targetsRaw||'null');}catch{return {records:0,targets:false};}
  if(!Array.isArray(legacyRecords))return {records:0,targets:false};
  if(await getSetting('legacyMigrationComplete',false))return {records:0,targets:false};
  const existing=new Set((await getAllDailyKpis()).map(r=>r.date));let migrated=0;
  for(const row of legacyRecords){if(existing.has(row.date))continue;try{await putDailyKpi(validateKpi(row));existing.add(row.date);migrated++;}catch(err){console.warn('Legacy row skipped',err);}}
  if(legacyTargets){try{validateTargets(legacyTargets);if(!(await getSetting('kpiTargets',null)))await putSetting('kpiTargets',legacyTargets);}catch{}}
  await putSetting('legacyMigrationComplete',true);return {records:migrated,targets:Boolean(legacyTargets)};
}
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
let records=[];let targets={section:95,scan:98};
const ids=['facSection','facScan','v49Section','v49Scan','v49Volume','v61Section','v61Scan','v61Volume','v62Section','v62Scan','v62Volume'];
function nowClock(){let d=new Date();$('#todayDate').textContent=new Intl.DateTimeFormat('en-AU',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Australia/Melbourne'}).format(d);$('#currentTime').textContent=new Intl.DateTimeFormat('en-AU',{hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true,timeZone:'Australia/Melbourne'}).format(d)}nowClock();setInterval(nowClock,1000);
const melbourneDate=()=>{const parts=new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Melbourne',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());const get=t=>parts.find(p=>p.type===t)?.value;return `${get('year')}-${get('month')}-${get('day')}`};
$('#entryDate').value=melbourneDate();$('#reportMonth').value=melbourneDate().slice(0,7);
function n(id){const raw=$('#'+id).value.trim();return raw===''?NaN:Number(raw)} function fmt(x){return Number.isFinite(x)?Math.round(x).toLocaleString('en-AU'):'—'} function pct(x){return Number.isFinite(x)?x.toFixed(2)+'%':'—'}
function updateFacility(){const vals=['v49Volume','v61Volume','v62Volume'].map(n);$('#facVolume').value=vals.every(Number.isFinite)?String(vals.reduce((a,b)=>a+b,0)):''} $$('.volume-input').forEach(x=>x.addEventListener('input',updateFacility));
function avg(rows,key){const nums=rows.map(r=>r[key]).filter(v=>typeof v==='number'&&Number.isFinite(v));return nums.length?nums.reduce((s,v)=>s+v,0)/nums.length:NaN}
async function reloadMonth(){records=await getMonthlyKpis($('#reportMonth').value);selectedChartPoint=null;$('#chartDetails').hidden=true;render()}
function render(){const rows=records,facTotal=rows.reduce((s,r)=>s+(Number.isFinite(r.facVolume)?r.facVolume:0),0),sa=avg(rows,'facSection'),sca=avg(rows,'facScan');$('#facilityTotal').textContent=rows.length?fmt(facTotal):'—';$('#sectionAvg').textContent=pct(sa);$('#scanAvg').textContent=pct(sca);$('#daysRecorded').textContent=rows.length;$('#sectionStatus').textContent=Number.isFinite(sa)?`${sa>=targets.section?'Target achieved':'Below target'} · ${targets.section.toFixed(1)}% target`:`Target ${targets.section.toFixed(1)}%`;$('#scanStatus').textContent=Number.isFinite(sca)?`${sca>=targets.scan?'Target achieved':'Below target'} · ${targets.scan.toFixed(1)}% target`:`Target ${targets.scan.toFixed(1)}%`;$('#sectionTargetText').textContent=targets.section.toFixed(1)+'%';$('#scanTargetText').textContent=targets.scan.toFixed(1)+'%';setTarget('section',sa,targets.section);setTarget('scan',sca,targets.scan);renderSummary(rows);renderRecords(rows);drawAll(rows);highlightRecord();renderInsights().catch(console.error)}
function setTarget(type,value,target){$('#'+type+'TargetBar').style.width=(Number.isFinite(value)?Math.min(value,100):0)+'%';$('#'+type+'TargetBar').style.background=Number.isFinite(value)&&value>=target?'#00a86b':'#d5001c';$('#'+type+'Variance').textContent=Number.isFinite(value)?`${value.toFixed(2)}% monthly average · ${(value-target)>=0?'+':''}${(value-target).toFixed(2)} percentage points to target`:'No results recorded'}
function renderSummary(rows){const data=[['V03849','Mornington','v49Volume','#f6bf00'],['V03861','Frankston','v61Volume','#00a6d6'],['V03862','Dandenong','v62Volume','#00a86b']];$('#contractSummary').innerHTML=data.map(([c,nm,k,col])=>`<div class="summary-item" style="--colour:${col}"><span>${c}</span><strong>${fmt(rows.reduce((s,r)=>s+r[k],0))}</strong><small>${nm} · ${rows.length} days</small></div>`).join('')}
function renderRecords(rows){$('#recordCount').textContent=`${rows.length} record${rows.length===1?'':'s'}`;$('#recordsBody').innerHTML=rows.length?rows.map(r=>`<tr data-date="${r.date}" tabindex="-1"><td>${new Date(r.date+'T00:00:00').toLocaleDateString('en-AU')}</td><td>${pct(r.facSection)}</td><td>${pct(r.facScan)}</td><td>${fmt(r.v49Volume)}</td><td>${fmt(r.v61Volume)}</td><td>${fmt(r.v62Volume)}</td><td><strong>${fmt(r.facVolume)}</strong></td><td><button data-delete="${r.date}">Delete</button></td></tr>`).join(''):`<tr><td colspan="8">No daily records for this month.</td></tr>`;$$('[data-delete]').forEach(b=>b.onclick=async()=>{if(confirm('Delete this daily record?')){await deleteDailyKpi(b.dataset.delete);await reloadMonth()}})}
  // Presentation-only chart interaction; all values come from the existing monthly records.
  const chartConfigs={chart49:{key:'v49Volume',code:'V03849',name:'Mornington',color:'#f6bf00'},chart61:{key:'v61Volume',code:'V03861',name:'Frankston',color:'#00a6d6'},chart62:{key:'v62Volume',code:'V03862',name:'Dandenong',color:'#00a86b'}};
  const chartPoints=new Map();
  let selectedChartPoint=null;
  const dateLabel=date=>new Date(date+'T00:00:00').toLocaleDateString('en-AU',{weekday:'short',day:'numeric',month:'short',year:'numeric'});
  function drawChart(id,rows,key,color){
    const c=$('#'+id),dpr=window.devicePixelRatio||1,w=Math.max(c.clientWidth,80),h=220;
    c.width=Math.round(w*dpr);c.height=Math.round(h*dpr);
    const ctx=c.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
    ctx.strokeStyle='#ffffff1f';ctx.fillStyle='#b9c1c7';ctx.font='10px Segoe UI';
    for(let i=0;i<5;i++){const y=20+i*42;ctx.beginPath();ctx.moveTo(38,y);ctx.lineTo(w-10,y);ctx.stroke();}
    if(!rows.length){chartPoints.set(id,[]);ctx.fillText('No data recorded for this month',48,110);return;}
    const vals=rows.map(r=>r[key]),max=Math.max(...vals,1)*1.12;
    const points=vals.map((v,i)=>({index:i,record:rows[i],x:40+(w-60)*(vals.length===1?.5:i/(vals.length-1)),y:190-v/max*160,value:v}));
    chartPoints.set(id,points);
    ctx.strokeStyle=color;ctx.lineWidth=3;ctx.beginPath();
    points.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.stroke();
    points.forEach(p=>{
      const active=selectedChartPoint?.id===id&&selectedChartPoint?.date===p.record.date;
      if(active){ctx.beginPath();ctx.arc(p.x,p.y,9,0,Math.PI*2);ctx.fillStyle='#ffffffaa';ctx.fill();}
      ctx.beginPath();ctx.arc(p.x,p.y,active?5.5:4,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
      ctx.fillStyle='#dfe4e7';ctx.font='10px Segoe UI';ctx.fillText(String(new Date(p.record.date+'T00:00:00').getDate()),p.x-3,210);
    });
  }
  function drawAll(rows){Object.entries(chartConfigs).forEach(([id,c])=>drawChart(id,rows,c.key,c.color));}
  function showPoint(id,index){
    const points=chartPoints.get(id)||[],p=points[index];if(!p)return;
    selectedChartPoint={id,date:p.record.date};const c=chartConfigs[id],r=p.record;
    $('#chartDetailTitle').textContent=`${c.code} · ${c.name} · ${dateLabel(r.date)}`;
    const metrics=[['Contract parcel volume',fmt(r[c.key])],['Facility parcel total',fmt(r.facVolume)],['Facility 2-hour sectioning',pct(r.facSection)],['Facility scanning',pct(r.facScan)]];
    $('#chartDetailMetrics').replaceChildren(...metrics.map(([name,val])=>{const box=document.createElement('div'),label=document.createElement('span'),value=document.createElement('strong');label.textContent=name;value.textContent=val;box.append(label,value);return box;}));
    $('#chartDetails').hidden=false;
    $('#chartDetailPrev').disabled=index===0;
    $('#chartDetailNext').disabled=index===points.length-1;
    $('#chartDetailPrev').onclick=()=>showPoint(id,index-1);
    $('#chartDetailNext').onclick=()=>showPoint(id,index+1);
    $('#chartDetailRow').onclick=()=>{
      const row=[...$('#recordsBody').querySelectorAll('tr[data-date]')].find(el=>el.dataset.date===r.date);
      if(row){row.scrollIntoView({behavior:'smooth',block:'center'});row.focus({preventScroll:true});}
    };
    highlightRecord();drawAll(records);
  }
  function highlightRecord(){
    $('#recordsBody').querySelectorAll('tr[data-date]').forEach(tr=>tr.classList.toggle('chart-record-selected',tr.dataset.date===selectedChartPoint?.date));
  }
  function nearestPoint(id,event){
    const canvas=$('#'+id),rect=canvas.getBoundingClientRect(),points=chartPoints.get(id)||[];
    if(!points.length||!rect.width||!rect.height)return null;
    const x=(event.clientX-rect.left)*canvas.clientWidth/rect.width,y=(event.clientY-rect.top)*220/rect.height;
    let best=null,distance=Infinity;
    for(const point of points){const delta=Math.hypot(x-point.x,y-point.y);if(delta<distance){best=point;distance=delta;}}
    return distance<=17?best:null;
  }
  Object.entries(chartConfigs).forEach(([id,config])=>{
    const canvas=$('#'+id),card=canvas.parentElement,tip=document.createElement('div');
    tip.className='chart-tooltip';tip.hidden=true;tip.setAttribute('role','status');card.appendChild(tip);
    canvas.tabIndex=0;canvas.setAttribute('role','button');
    canvas.setAttribute('aria-label',`${config.code} ${config.name} chart. Click a point to inspect its daily record. Use left and right arrow keys to choose dates; press Enter for details.`);
    let focused=0;
    canvas.addEventListener('pointermove',event=>{
      const p=nearestPoint(id,event);tip.hidden=!p;canvas.style.cursor=p?'pointer':'crosshair';
      if(!p)return;
      focused=p.index;tip.replaceChildren();const heading=document.createElement('strong');heading.textContent=`${config.code} · ${dateLabel(p.record.date)}`;
      tip.append(heading,document.createTextNode(`${fmt(p.value)} parcels`));
      const rectangle=canvas.getBoundingClientRect(),cardRect=card.getBoundingClientRect();
      tip.style.left=`${Math.max(8,Math.min(event.clientX-cardRect.left+10,card.clientWidth-tip.offsetWidth-8))}px`;
      tip.style.top=`${Math.max(30,event.clientY-cardRect.top-tip.offsetHeight-8)}px`;
    });
    canvas.addEventListener('pointerleave',()=>{tip.hidden=true;});
    canvas.addEventListener('click',event=>{const p=nearestPoint(id,event);if(p)showPoint(id,p.index);});
    canvas.addEventListener('keydown',event=>{
      const points=chartPoints.get(id)||[];if(!points.length)return;
      if(event.key==='ArrowRight'||event.key==='ArrowLeft'){
        event.preventDefault();focused=Math.max(0,Math.min(points.length-1,focused+(event.key==='ArrowRight'?1:-1)));
        showPoint(id,focused);
      }else if(event.key==='Enter'||event.key===' '){event.preventDefault();showPoint(id,focused);}
    });
  });
  $('#chartDetailClose').onclick=()=>{selectedChartPoint=null;$('#chartDetails').hidden=true;highlightRecord();drawAll(records);};
$('#entryForm').addEventListener('submit',async e=>{
  e.preventDefault();
  updateFacility();
  const date=$('#entryDate').value;
  if(!date){$('#formMessage').className='message error';$('#formMessage').textContent='Select a reporting date before saving.';return}
  const missing=ids.filter(id=>$('#'+id).value==='');
  if(missing.length){$('#formMessage').className='message error';$('#formMessage').textContent='Complete every compliance and parcel-volume field.';return}
  let data={date};ids.forEach(id=>data[id]=n(id));data.facVolume=n('facVolume');try{data=validateKpi(data);}catch(err){$('#formMessage').className='message error';$('#formMessage').textContent=err.message;return;}
  try{
    $('#saveState').textContent='Saving…';
    await putDailyKpi(data);
    // Entry date and Reporting month are intentionally independent.
    // Save the historical record under its own date, but keep the user's selected dashboard month unchanged.
    const selectedMonth=$('#reportMonth').value;
    records=await getMonthlyKpis(selectedMonth);
    render();
    $('#saveState').textContent='Saved to IndexedDB';
    $('#formMessage').className='message success';
    const savedMonth=date.slice(0,7);
    const visibleMonth=selectedMonth;
    const isVisible=savedMonth===visibleMonth;
    $('#formMessage').textContent=isVisible
      ? `Saved ${new Date(date+'T00:00:00').toLocaleDateString('en-AU')}. The selected monthly summary, graphs and daily records have refreshed.`
      : `Saved ${new Date(date+'T00:00:00').toLocaleDateString('en-AU')} successfully. The dashboard remains on ${visibleMonth}; select ${savedMonth} in Reporting month to view that historical record.`;
    if(isVisible) document.querySelector('.dashboard-grid')?.scrollIntoView({behavior:'smooth',block:'start'});
  }catch(err){
    console.error('CONTROL save failed',err);
    $('#saveState').textContent='Storage error';
    $('#formMessage').className='message error';
    $('#formMessage').textContent=`Save failed: ${err.message}`;
  }
});
$('#clearBtn').onclick=()=>{ids.forEach(id=>$('#'+id).value='');$('#facVolume').value='';$('#formMessage').textContent=''};$('#reportMonth').addEventListener('change',async()=>{await reloadMonth()});
$('#editTargets').onclick=()=>{$('#sectionTargetInput').value=targets.section;$('#scanTargetInput').value=targets.scan;$('#targetDialog').showModal()};$('#saveTargets').onclick=async e=>{e.preventDefault();try{const proposed=validateTargets({section:$('#sectionTargetInput').value.trim()===''?NaN:Number($('#sectionTargetInput').value),scan:$('#scanTargetInput').value.trim()===''?NaN:Number($('#scanTargetInput').value)});await putSetting('kpiTargets',proposed);targets=proposed;$('#targetDialog').close();render();}catch(err){alert(err.message)}};
$('#exportBtn').onclick=()=>{let cols=['date','facSection','facScan','v49Section','v49Scan','v49Volume','v61Section','v61Scan','v61Volume','v62Section','v62Scan','v62Volume','facVolume'],csv=[cols.join(','),...records.map(r=>cols.map(c=>r[c]).join(','))].join('\n'),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download=`CONTROL_Volumes_Compliance_${$('#reportMonth').value}.csv`;a.click();URL.revokeObjectURL(a.href)};
$('#backupBtn').onclick=async()=>{const backup=await exportDatabase(),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(backup,null,2)],{type:'application/json'}));a.download=`CONTROL_IndexedDB_Backup_${melbourneDate()}.json`;a.click();URL.revokeObjectURL(a.href)};
$('#restoreBtn').onclick=()=>$('#restoreFile').click();$('#restoreFile').onchange=async e=>{const file=e.target.files[0];if(!file)return;if(!confirm('Restore this backup and replace current IndexedDB records?'))return;await importDatabase(JSON.parse(await file.text()));targets=validateTargets(await getSetting('kpiTargets',{section:95,scan:98}));await reloadMonth();alert('CONTROL backup restored successfully.');e.target.value=''};
window.addEventListener('resize',()=>drawAll(records));
async function initialise(){
  try{
    const today=melbourneDate();
    $('#entryDate').value=today;
    if(!$('#reportMonth').value) $('#reportMonth').value=today.slice(0,7);
    await openControlDb();
    const migrated=await migrateLegacyLocalStorage();
    targets=validateTargets(await getSetting('kpiTargets',{section:95,scan:98}));
    await reloadMonth();
    $('#storageStatus').textContent='Local database ready';$('#saveState').textContent=migrated.records?`IndexedDB ready · ${migrated.records} records migrated`:'IndexedDB ready';
  }catch(err){
    console.error('CONTROL initialisation failed',err);
    $('#storageStatus').textContent='Local storage unavailable';$('#saveState').textContent='Storage unavailable';
    $('#formMessage').className='message error';
    $('#formMessage').textContent=`Storage unavailable: ${err.message}`;
  }
}
initialise();



/* Validated CSV import and management analysis */
let csvPending=null,analysisRange=null,analysisRows=[];let insightRun=0;
function parseCsv(text){text=text.replace(/^\uFEFF/,'');const rows=[];let row=[],field='',quoted=false;for(let i=0;i<text.length;i++){const ch=text[i];if(ch==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}else if(ch===','&&!quoted){row.push(field);field='';}else if((ch==='\r'||ch==='\n')&&!quoted){if(ch==='\r'&&text[i+1]==='\n')i++;row.push(field);if(row.some(x=>x.trim()))rows.push(row);row=[];field='';}else field+=ch;}if(quoted)throw Error('Unclosed CSV quote.');row.push(field);if(row.some(x=>x.trim()))rows.push(row);return rows;}
function csvDate(value){const v=String(value||'').trim(),m=v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);const d=m?`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`:v;if(!validDate(d))throw Error('Invalid calendar date: '+v);return d;}
function csvNumber(raw,key,line){const text=String(raw??'').trim().replace(/%$/,'');if(!text)throw Error('Row '+line+': '+key+' is blank.');const v=Number(text);if(!Number.isFinite(v))throw Error('Row '+line+': '+key+' is not numeric.');return v;}
async function prepareCsv(file){if(file.size>10*1024*1024)throw Error('CSV exceeds 10 MB.');const all=parseCsv(await file.text());if(!all.length)throw Error('CSV is empty.');const cols=['date',...KPI_FIELDS,'facVolume'],headers=all.shift().map(x=>x.trim());if(cols.some(x=>!headers.includes(x)))throw Error('CSV requires columns: '+cols.join(', '));if(all.length>20000)throw Error('CSV exceeds 20,000 rows.');const indexes=Object.fromEntries(cols.map(k=>[k,headers.indexOf(k)])),existing=new Set((await getAllDailyKpis()).map(r=>r.date)),seen=new Set(),valid=[],errors=[],overwrites=[];
  for(let i=0;i<all.length;i++){const cells=all[i],line=i+2;try{const r={date:csvDate(cells[indexes.date])};for(const k of KPI_FIELDS)r[k]=csvNumber(cells[indexes[k]],k,line);const supplied=csvNumber(cells[indexes.facVolume],'facVolume',line);r.facVolume=supplied;validateKpi(r);if(seen.has(r.date))throw Error('Duplicate date within CSV: '+r.date);seen.add(r.date);valid.push(r);if(existing.has(r.date))overwrites.push(r.date);}catch(err){errors.push(err.message);}}
  csvPending={valid,errors,overwrites,name:file.name};$('#importReview').hidden=false;$('#importReviewSummary').textContent=`${valid.length} valid records, ${overwrites.length} existing dates to replace, ${errors.length} invalid rows. All valid rows are saved together only after confirmation.`;$('#importReviewErrors').textContent=errors.slice(0,12).join(' | ')||'No validation errors.';$('#confirmCsv').disabled=errors.length>0||valid.length===0;$('#importReview').scrollIntoView({behavior:'smooth',block:'start'});
}
$('#importCsvBtn').onclick=()=>$('#importCsvFile').click();$('#importCsvFile').onchange=async e=>{const file=e.target.files?.[0];if(!file)return;try{await prepareCsv(file);}catch(err){$('#formMessage').className='message error';$('#formMessage').textContent='Import review failed: '+err.message;}finally{e.target.value='';}};
$('#cancelCsv').onclick=()=>{csvPending=null;$('#importReview').hidden=true;};
$('#confirmCsv').onclick=async()=>{const p=csvPending;if(!p||p.errors.length)return;if(p.overwrites.length&&!confirm(`Replace ${p.overwrites.length} existing daily records?`))return;$('#confirmCsv').disabled=true;try{const db=await openControlDb(),tx=db.transaction([STORES.dailyKpis,STORES.audit],'readwrite'),done=transactionPromise(tx),store=tx.objectStore(STORES.dailyKpis),audit=tx.objectStore(STORES.audit),stamp=new Date().toISOString();for(const row of p.valid){const previous=await requestPromise(store.get(row.date));const stored={...row,month:row.date.slice(0,7),createdAt:previous?.createdAt||stamp,updatedAt:stamp,storageVersion:1};store.put(stored);audit.add({eventAt:stamp,action:previous?'UPDATE':'CREATE',entityType:'DailyKpi',entityDate:row.date,before:previous||null,snapshot:stored,source:'CSV'});}await done;csvPending=null;$('#importReview').hidden=true;await reloadMonth();await renderAudit();$('#saveState').textContent='CSV imported';$('#formMessage').className='message success';$('#formMessage').textContent=`Saved ${p.valid.length} records atomically from ${p.name}.`;}catch(err){$('#formMessage').className='message error';$('#formMessage').textContent='Import failed: '+err.message;}finally{$('#confirmCsv').disabled=false;}};
$('#restoreFile').onchange=async e=>{const file=e.target.files?.[0];if(!file)return;try{if(file.size>25*1024*1024)throw Error('Backup exceeds 25 MB.');const payload=JSON.parse(await file.text());if(!payload||payload.database!==DB_NAME||payload.version!==DB_VERSION)throw Error('Wrong database or version.');if(!confirm(`Restore backup from ${payload.exportedAt||'unknown date'}? This replaces all existing records, settings and audit events.`))return;await importDatabase(payload);targets=validateTargets(await getSetting('kpiTargets',{section:95,scan:98}));await reloadMonth();await renderAudit();alert('Backup restored.');}catch(err){$('#formMessage').className='message error';$('#formMessage').textContent='Restore failed: '+err.message;}finally{e.target.value='';}};
async function renderAudit(){try{const db=await openControlDb(),tx=db.transaction(STORES.audit,'readonly'),all=await requestPromise(tx.objectStore(STORES.audit).getAll());const box=$('#auditHistory');box.replaceChildren();for(const a of all.slice(-35).reverse()){const d=document.createElement('div');d.className='audit-item';const old=a.before?.facVolume,newV=a.snapshot?.facVolume;const date=new Date(a.eventAt);d.textContent=`${Number.isNaN(date.getTime())?'Unknown':date.toLocaleString('en-AU',{timeZone:'Australia/Melbourne'})} · ${a.action||'CHANGE'} · ${a.entityDate||''}${Number.isFinite(old)&&Number.isFinite(newV)?` · facility ${fmt(old)} → ${fmt(newV)}`:''}`;box.append(d);}if(!all.length)box.textContent='No audit events recorded.';}catch(err){$('#auditHistory').textContent='Audit unavailable: '+err.message;}}
$('#refreshAudit').onclick=renderAudit;
function textBlock(lines){const box=document.createElement('div');for(const line of lines){const p=document.createElement('p');p.textContent=line;box.append(p);}return box;}
function drawInsight(canvas,rows,keys,colors,maxFixed=null){const rect=canvas.getBoundingClientRect(),w=Math.max(240,rect.width||400),height=230,dpr=window.devicePixelRatio||1;canvas.width=Math.round(w*dpr);canvas.height=Math.round(height*dpr);const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,height);ctx.fillStyle='#dce4e9';ctx.font='11px Segoe UI';if(!rows.length){ctx.fillText('No records for selected period',25,110);return;}const vals=rows.flatMap(r=>keys.map(k=>r[k]).filter(Number.isFinite)),max=maxFixed||Math.max(1,...vals)*1.08;for(let i=0;i<=4;i++){const y=20+i*42;ctx.strokeStyle='#ffffff30';ctx.beginPath();ctx.moveTo(35,y);ctx.lineTo(w-12,y);ctx.stroke();ctx.fillStyle='#dce4e9';ctx.fillText(String(Math.round(max*(4-i)/4)),2,y+3);}keys.forEach((k,z)=>{ctx.strokeStyle=colors[z];ctx.lineWidth=2.5;ctx.beginPath();let active=false;rows.forEach((r,i)=>{const v=r[k];if(!Number.isFinite(v)){active=false;return;}const x=40+(w-55)*(rows.length===1?.5:i/(rows.length-1)),y=188-(v/max)*165;if(active)ctx.lineTo(x,y);else ctx.moveTo(x,y);active=true;});ctx.stroke();});}
async function renderInsights(){const token=++insightRun;let rows=records;if(analysisRange){rows=(await getAllDailyKpis()).filter(r=>r.date>=analysisRange.from&&r.date<=analysisRange.to);}if(token!==insightRun)return;analysisRows=rows;$('#analysisPeriod').textContent=analysisRange?`Custom range: ${analysisRange.from} to ${analysisRange.to} · ${rows.length} recorded days`:`Selected month: ${$('#reportMonth').value} · ${rows.length} recorded days`;
 const contracts=[['V03849','v49'],['V03861','v61'],['V03862','v62']];const total=rows.reduce((s,r)=>s+(Number.isFinite(r.facVolume)?r.facVolume:0),0);$('#contractKpis').replaceChildren(textBlock(contracts.map(([name,p])=>{const vol=rows.reduce((s,r)=>s+(Number.isFinite(r[p+'Volume'])?r[p+'Volume']:0),0);return `${name}: ${fmt(vol)} parcels (${total?(vol/total*100).toFixed(1):'—'}% share), section ${pct(avg(rows,p+'Section'))}, scan ${pct(avg(rows,p+'Scan'))}`;})));
 const exceptions=rows.filter(r=>(Number.isFinite(r.facSection)&&r.facSection<targets.section)||(Number.isFinite(r.facScan)&&r.facScan<targets.scan));const incomplete=rows.filter(r=>{try{validateKpi(r);return false;}catch{return true;}});$('#targetExceptions').replaceChildren(textBlock([`${exceptions.length} recorded days below one or both targets.`,`${incomplete.length} incomplete or invalid saved records.`,...exceptions.slice(0,12).map(r=>`${r.date}: section ${pct(r.facSection)}, scan ${pct(r.facScan)}`)]));
 let prev=[];if(!analysisRange){const [y,m]=$('#reportMonth').value.split('-').map(Number),date=new Date(Date.UTC(y,m-2,1)),pm=date.toISOString().slice(0,7);prev=await getMonthlyKpis(pm);}if(token!==insightRun)return;const previous=prev.reduce((s,r)=>s+(Number.isFinite(r.facVolume)?r.facVolume:0),0);$('#monthComparison').replaceChildren(textBlock(analysisRange?['Monthly comparison available when viewing a single month.']:[`Current month: ${fmt(total)} parcels across ${rows.length} recorded days.`,`Previous month: ${prev.length?fmt(previous):'—'} parcels across ${prev.length} recorded days.`,`Average daily volume: ${rows.length?fmt(total/rows.length):'—'} versus ${prev.length?fmt(previous/prev.length):'—'}.`,`Sectioning: ${pct(avg(rows,'facSection'))} versus ${pct(avg(prev,'facSection'))}.`,`Scanning: ${pct(avg(rows,'facScan'))} versus ${pct(avg(prev,'facScan'))}.`]));
 drawInsight($('#facilityChart'),rows,['facVolume'],['#f6bf00']);drawInsight($('#complianceChart'),rows,['facSection','facScan'],['#00a6d6','#00a86b'],100);
}
$('#applyAnalysis').onclick=()=>{const from=$('#analysisFrom').value,to=$('#analysisTo').value;if(!validDate(from)||!validDate(to)||from>to){alert('Select a valid start and end date.');return;}analysisRange={from,to};renderInsights();};$('#resetAnalysis').onclick=()=>{analysisRange=null;$('#analysisFrom').value='';$('#analysisTo').value='';renderInsights();};
function analysisCsv(){const cols=['date',...KPI_FIELDS,'facVolume'],lines=[cols.join(',')];for(const r of analysisRows)lines.push(cols.map(k=>r[k]??'').join(','));return lines.join('\r\n');}
$('#exportAnalysis').onclick=()=>{const blob=new Blob([analysisCsv()],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='CONTROL-Volumes-Compliance-Analysis.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
$('#printSummary').onclick=()=>window.print();
window.addEventListener('resize',()=>{drawInsight($('#facilityChart'),analysisRows,['facVolume'],['#f6bf00']);drawInsight($('#complianceChart'),analysisRows,['facSection','facScan'],['#00a6d6','#00a86b'],100);});
renderAudit();
