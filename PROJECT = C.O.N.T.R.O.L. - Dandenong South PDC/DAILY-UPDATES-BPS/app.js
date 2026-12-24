'use strict';
// DAILY-UPDATES-BPS. DB names, keys, and existing record properties are intentionally unchanged.
const DB_NAME='CONTROL_DailyUpdatesBPs_DB', DB_VERSION=1, STORE='dailyReports', AUDIT='auditEvents';
const $=selector=>document.querySelector(selector);
const $$=selector=>[...document.querySelectorAll(selector)];
const MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
let db,rows=[],editingDate=null,pendingDelete=null,selectedYear=null;let auditRows=[];
const integer=n=>Number.isSafeInteger(n)&&n>=0;
const numOrNull=n=>n===null||n===undefined||n===''?null:Number(n);
const populated=n=>n!==null&&n!==undefined&&n!==''&&Number.isFinite(Number(n));
const fmt=n=>Number(n).toLocaleString('en-AU',{maximumFractionDigits:2});
const shown=n=>populated(n)?fmt(n):'—';
const escapeHtml=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function melbourneToday(){const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Australia/Melbourne',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).filter(part=>part.type!=='literal').map(part=>[part.type,part.value]));return `${p.year}-${p.month}-${p.day}`;}
function isDate(s){if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T12:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===s;}
function prettyDate(s){if(!isDate(s))return '—';return new Intl.DateTimeFormat('en-AU',{day:'2-digit',month:'2-digit',year:'numeric',timeZone:'UTC'}).format(new Date(`${s}T12:00:00Z`));}
function dayName(s){if(!isDate(s))return '—';return new Intl.DateTimeFormat('en-AU',{weekday:'short',timeZone:'UTC'}).format(new Date(`${s}T12:00:00Z`));}
function clock(){const t=new Date();$('#currentDate').textContent=new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Melbourne',weekday:'long',day:'numeric',month:'long',year:'numeric'}).format(t);$('#currentTime').textContent=new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Melbourne',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:true}).format(t);$('#todayLabel').textContent=prettyDate(melbourneToday());}
function reqPromise(req){return new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});}
function complete(tx){return new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);});}
function openDb(){return new Promise((resolve,reject)=>{const request=indexedDB.open(DB_NAME,DB_VERSION);request.onupgradeneeded=()=>{const d=request.result;if(!d.objectStoreNames.contains(STORE))d.createObjectStore(STORE,{keyPath:'date'});if(!d.objectStoreNames.contains(AUDIT))d.createObjectStore(AUDIT,{keyPath:'id',autoIncrement:true});};request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);request.onblocked=()=>reject(new Error('Close other Daily Updates tabs before updating storage.'));});}
async function getRows(){const tx=db.transaction(STORE,'readonly');const finished=complete(tx);const result=await reqPromise(tx.objectStore(STORE).getAll());await finished;return result.sort((a,b)=>b.date.localeCompare(a.date));}
async function save(row,action='SAVE'){const tx=db.transaction([STORE,AUDIT],'readwrite'),store=tx.objectStore(STORE),before=await reqPromise(store.get(row.date));store.put(row);tx.objectStore(AUDIT).add({time:new Date().toISOString(),action,date:row.date,before:before||null,after:row,snapshot:row});await complete(tx);}
async function remove(date){const tx=db.transaction([STORE,AUDIT],'readwrite'),store=tx.objectStore(STORE),before=await reqPromise(store.get(date));store.delete(date);tx.objectStore(AUDIT).add({time:new Date().toISOString(),action:'DELETE',date,before:before||null,after:null});await complete(tx);}
function toggleWave(which){const on=$(`#${which}Confirmed`).checked,container=$(`#${which}Fields`);container.hidden=!on;const time=$(`#${which}Time`),ulds=$(`#${which}Ulds`);time.required=false;ulds.required=false;if(!on){time.value='';ulds.value='';}}
function message(text,error=false){const element=$('#formMessage');element.textContent=text;element.className=`message ${error?'error':'success'}`;}
function resetForm(){editingDate=null;$('#dailyForm').reset();$('#reportDate').value=melbourneToday();$('#reportDate').disabled=false;$('#formTitle').textContent='Add daily report';$('#saveBtn').textContent='Save report';$('#weekdayDisplay').textContent=dayName($('#reportDate').value);toggleWave('second');toggleWave('third');message('');}
function optionalNonnegative(value,label,allowDecimal=false){if(value===null||value===undefined||String(value).trim()==='')return null;const n=Number(value);if(!Number.isFinite(n)||n<0||n>1000000000||(!allowDecimal&&!integer(n)))throw Error(`${label} must be ${allowDecimal?'a non-negative number':'a non-negative whole number'} or left blank.`);return n;}
function validWave(confirmed,time,ulds,label){if(typeof confirmed!=='boolean')throw Error(`${label} confirmation is invalid.`);if(!confirmed)return {time:'',ulds:null};if(time!==''&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(time))throw Error(`${label} arrival time is invalid.`);const count=optionalNonnegative(ulds,`${label} ULD quantity`);return{time,ulds:count};}
function validateRow(r){
 if(!isDate(r.date))throw Error('Select a valid reporting date.');
 // Absent numeric values are explicitly null; genuine entered zero stays zero.
 const volume=optionalNonnegative(r.parcelVolume,'Parcel volume');
 const daily=optionalNonnegative(r.dailyUlds,'Daily ULD total');
 const s=validWave(r.secondConfirmed,r.secondTime??'',r.secondUlds,'2nd-wave');
 const t=validWave(r.thirdConfirmed,r.thirdTime??'',r.thirdUlds,'3rd-wave');
 const kg=optionalNonnegative(r.expressKg,'Express weight',true);
 const comments=String(r.comments??'');if(comments.length>10000)throw Error('Comments are too long.');const actionStatus=['Open','In progress','Completed'].includes(r.actionStatus)?r.actionStatus:'Open';
 return {...r,parcelVolume:volume,dailyUlds:daily,secondTime:s.time,secondUlds:s.ulds,thirdTime:t.time,thirdUlds:t.ulds,expressKg:kg,comments,actionStatus};
}

function completeness(r){return populated(r.parcelVolume)&&populated(r.dailyUlds)?'Complete':'Needs figures';}
function waveWarnings(r){const warnings=[];if(r.secondConfirmed&&!r.secondTime)warnings.push('2nd wave arrival time not recorded');if(r.thirdConfirmed&&!r.thirdTime)warnings.push('3rd wave arrival time not recorded');if(r.secondConfirmed&&!populated(r.secondUlds))warnings.push('2nd wave ULDs not recorded');if(r.thirdConfirmed&&!populated(r.thirdUlds))warnings.push('3rd wave ULDs not recorded');if(r.secondConfirmed&&r.thirdConfirmed&&r.secondTime&&r.thirdTime&&r.thirdTime<r.secondTime)warnings.push('3rd wave arrival is earlier than 2nd wave; check whether this is correct');if(populated(r.dailyUlds)&&populated(r.secondUlds)&&populated(r.thirdUlds)&&Number(r.secondUlds)+Number(r.thirdUlds)>Number(r.dailyUlds))warnings.push('Combined wave ULDs exceed daily ULD total; confirm definitions');return warnings;}
function validateBackup(data){
 if(!data||data.database!==DB_NAME||!Array.isArray(data.rows))throw Error('Not a compatible Daily Updates backup.');
 if(data.rows.length>100000)throw Error('Backup has too many records.');
 if(data.audit!==undefined&&!Array.isArray(data.audit))throw Error('Invalid audit history.');
 const normalized=data.rows.map(r=>{if(!r||typeof r!=='object'||Array.isArray(r))throw Error('Invalid report record.');if(typeof r.secondConfirmed!=='boolean'||typeof r.thirdConfirmed!=='boolean')throw Error('Invalid wave confirmation flag.');return validateRow({...r,updatedAt:r.updatedAt||new Date().toISOString()});});
 if(new Set(normalized.map(r=>r.date)).size!==normalized.length)throw Error('Backup contains duplicate reporting dates.');
 if(data.audit?.some(a=>!a||typeof a.action!=='string'||typeof a.time!=='string'||!Number.isFinite(Date.parse(a.time))))throw Error('Invalid audit entry.');
 return normalized;
}
function isOutstandingFollowUp(r){return Boolean(r.comments?.trim())&&r.actionStatus!=='Completed'&&!String(r.comments).toUpperCase().includes('M2M');}
function reportAnalytics(){const year=selectedYear,ms=monthTotals(year,rows),from=$('#rangeFrom').value,to=$('#rangeTo').value,entries=rows.filter(r=>r.date.startsWith(String(year))&&(!from||r.date>=from)&&(!to||r.date<=to));
 const complete=entries.filter(r=>completeness(r)==='Complete').length,open=entries.filter(r=>isOutstandingFollowUp(r)).length;
 $('#bpCompleteness').textContent=`${complete} of ${entries.length} reports have both core figures. ${open} reports have comments/actions not marked completed.`;
 $('#bpAverages').innerHTML=ms.map((m,i)=>{const prev=i?ms[i-1]:null;const average=m.parcelRecords?m.parcel/m.parcelRecords:null;const uldAverage=m.uldRecords?m.uld/m.uldRecords:null;const previousAverage=prev?.parcelRecords?prev.parcel/prev.parcelRecords:null;return `<tr><td>${m.name}</td><td>${average===null?'—':fmt(average)}</td><td>${uldAverage===null?'—':fmt(uldAverage)}</td><td>${average===null||previousAverage===null||previousAverage===0?'—':((average-previousAverage)/previousAverage*100).toFixed(1)+'%'}</td><td>${m.parcelRecords} / ${m.reportRecords}</td></tr>`;}).join('');
 $('#bpActions').innerHTML=entries.filter(r=>isOutstandingFollowUp(r)).sort((a,b)=>b.date.localeCompare(a.date)).map(r=>`<tr><td>${prettyDate(r.date)}</td><td>${escapeHtml(r.actionStatus||'Open')}</td><td class="note-cell">${escapeHtml(r.comments)}</td></tr>`).join('')||'<tr><td colspan="3">No open actions with comments.</td></tr>';
}
async function renderAudit(){const tx=db.transaction(AUDIT,'readonly'),items=await reqPromise(tx.objectStore(AUDIT).getAll());await complete(tx);auditRows=items;$('#bpAudit').innerHTML=items.slice(-50).reverse().map(a=>`<tr><td>${escapeHtml(new Date(a.time).toLocaleString('en-AU',{timeZone:'Australia/Melbourne'}))}</td><td>${escapeHtml(a.action)}</td><td>${escapeHtml(a.date||'—')}</td><td>${a.before&&a.after?escapeHtml(Object.keys(a.after).filter(k=>JSON.stringify(a.before[k])!==JSON.stringify(a.after[k])).map(k=>k+': '+String(a.before[k]??'—')+' → '+String(a.after[k]??'—')).join('; ').slice(0,500)||'No field differences'):a.before?'Deleted record retained':'—'}</td></tr>`).join('');}
function exportMonthlyCsv(){const ms=monthTotals(selectedYear,rows),headers=['month','parcel_total','daily_uld_total','second_wave_days','second_wave_ulds','third_wave_days','third_wave_ulds','parcel_days','uld_days'];const data=ms.map(m=>[m.name,m.parcelRecords?m.parcel:'',m.uldRecords?m.uld:'',m.secondDays,m.secondUldRecords?m.secondUlds:'',m.thirdDays,m.thirdUldRecords?m.thirdUlds:'',m.parcelRecords,m.uldRecords]);download(`CONTROL_BP_Monthly_${selectedYear}.csv`,'\uFEFF'+[headers,...data].map(r=>r.map(csvCell).join(',')).join('\r\n'),'text/csv;charset=utf-8');}
function printManagement(){const ms=monthTotals(selectedYear,rows),t=sumMonths(ms),w=window.open('','_blank');if(!w){alert('Allow pop-ups to open the management summary.');return;}w.document.write(`<!doctype html><html><head><title>BP management summary</title><style>body{font:13px Arial;padding:25px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #aaa;padding:8px;text-align:left}@media print{button{display:none}}</style></head><body><h2>Daily Updates for BPs: ${selectedYear}</h2><p>${t.reportRecords} saved reporting dates. Parcel volume ${t.parcelRecords?fmt(t.parcel):'not recorded'}, ULD total ${t.uldRecords?fmt(t.uld):'not recorded'}. Missing values are excluded.</p><table><tr><th>Month</th><th>Parcel volume</th><th>ULDs</th><th>2nd wave days</th><th>3rd wave days</th></tr>${ms.map(m=>`<tr><td>${m.name}</td><td>${m.parcelRecords?fmt(m.parcel):'—'}</td><td>${m.uldRecords?fmt(m.uld):'—'}</td><td>${m.secondDays}</td><td>${m.thirdDays}</td></tr>`).join('')}</table><p><button onclick="window.print()">Print</button></p></body></html>`);w.document.close();}

function formRow(){const second=$('#secondConfirmed').checked,third=$('#thirdConfirmed').checked;
 return validateRow({date:$('#reportDate').value,parcelVolume:$('#parcelVolume').value,dailyUlds:$('#dailyUlds').value,secondConfirmed:second,secondTime:second?$('#secondTime').value:'',secondUlds:second?$('#secondUlds').value:null,thirdConfirmed:third,thirdTime:third?$('#thirdTime').value:'',thirdUlds:third?$('#thirdUlds').value:null,expressKg:$('#expressKg').value,comments:$('#comments').value.trim(),actionStatus:$('#actionStatus').value,updatedAt:new Date().toISOString()});
}
function edit(date){const r=rows.find(x=>x.date===date);if(!r)return;editingDate=date;$('#dailyForm').reset();$('#reportDate').disabled=true;$('#reportDate').value=date;$('#weekdayDisplay').textContent=dayName(date);$('#parcelVolume').value=populated(r.parcelVolume)?r.parcelVolume:'';$('#dailyUlds').value=populated(r.dailyUlds)?r.dailyUlds:'';$('#secondConfirmed').checked=Boolean(r.secondConfirmed);$('#thirdConfirmed').checked=Boolean(r.thirdConfirmed);toggleWave('second');toggleWave('third');$('#secondTime').value=r.secondTime||'';$('#secondUlds').value=populated(r.secondUlds)&&r.secondConfirmed?r.secondUlds:'';$('#thirdTime').value=r.thirdTime||'';$('#thirdUlds').value=populated(r.thirdUlds)&&r.thirdConfirmed?r.thirdUlds:'';$('#expressKg').value=populated(r.expressKg)?r.expressKg:'';$('#comments').value=r.comments||'';$('#actionStatus').value=r.actionStatus||'Open';$('#formTitle').textContent='Edit daily report';$('#saveBtn').textContent='Update report';message('');$('.editor').scrollIntoView({behavior:'smooth',block:'start'});}
function years(){const currentYear=Number(melbourneToday().slice(0,4)),selected=selectedYear||Number($('#yearSelect').value)||currentYear,all=new Set([currentYear,selected]);for(const r of rows)all.add(Number(r.date.slice(0,4)));const sorted=[...all].filter(Number.isInteger).sort((a,b)=>b-a);$('#yearSelect').innerHTML=sorted.map(y=>`<option value="${y}">${y}</option>`).join('');selectedYear=sorted.includes(selected)?selected:currentYear;$('#yearSelect').value=selectedYear;}
function monthTotals(year,entries){const out=MONTHS.map((name,index)=>({name,index,parcel:0,uld:0,secondDays:0,secondUlds:0,thirdDays:0,thirdUlds:0,parcelRecords:0,uldRecords:0,secondUldRecords:0,thirdUldRecords:0,reportRecords:0}));for(const r of entries){if(Number(r.date.slice(0,4))!==year)continue;const m=out[Number(r.date.slice(5,7))-1];m.reportRecords++;if(populated(r.parcelVolume)){m.parcel+=Number(r.parcelVolume);m.parcelRecords++;}if(populated(r.dailyUlds)){m.uld+=Number(r.dailyUlds);m.uldRecords++;}if(r.secondConfirmed){m.secondDays++;if(populated(r.secondUlds)){m.secondUlds+=Number(r.secondUlds);m.secondUldRecords++;}}if(r.thirdConfirmed){m.thirdDays++;if(populated(r.thirdUlds)){m.thirdUlds+=Number(r.thirdUlds);m.thirdUldRecords++;}}}return out;}
function sumMonths(ms){return ms.reduce((acc,m)=>{for(const k of ['parcel','uld','secondDays','secondUlds','thirdDays','thirdUlds','parcelRecords','uldRecords','secondUldRecords','thirdUldRecords','reportRecords'])acc[k]+=m[k];return acc;},{parcel:0,uld:0,secondDays:0,secondUlds:0,thirdDays:0,thirdUlds:0,parcelRecords:0,uldRecords:0,secondUldRecords:0,thirdUldRecords:0,reportRecords:0});}
function renderRegister(){const year=selectedYear,mo=$('#monthFilter').value,q=$('#searchInput').value.trim().toLowerCase();const allYear=rows.filter(r=>r.date.startsWith(String(year)));const from=$('#rangeFrom').value,to=$('#rangeTo').value,completion=$('#completenessFilter').value;const filtered=allYear.filter(r=>(!mo||r.date.slice(5,7)===mo)&&(!from||r.date>=from)&&(!to||r.date<=to)&&(!completion||completeness(r)===completion)&&(!q||`${r.date} ${prettyDate(r.date)} ${r.comments||''}`.toLowerCase().includes(q)));
 $('#recordCount').textContent=`${filtered.length} of ${allYear.length} records`;
 $('#dailyBody').innerHTML=filtered.map(r=>`<tr><td>${prettyDate(r.date)}</td><td>${dayName(r.date)}</td><td>${shown(r.parcelVolume)}</td><td>${shown(r.dailyUlds)}</td><td><span class="flag ${r.secondConfirmed?'yes':'no'}">${r.secondConfirmed?'Yes':'No'}</span></td><td>${r.secondConfirmed?(r.secondTime||'—'):'—'}</td><td>${r.secondConfirmed?shown(r.secondUlds):'—'}</td><td><span class="flag ${r.thirdConfirmed?'yes':'no'}">${r.thirdConfirmed?'Yes':'No'}</span></td><td>${r.thirdConfirmed?(r.thirdTime||'—'):'—'}</td><td>${r.thirdConfirmed?shown(r.thirdUlds):'—'}</td><td>${shown(r.expressKg)}</td><td><span class="flag ${completeness(r)==='Complete'?'yes':'no'}">${completeness(r)}</span></td><td>${escapeHtml(r.actionStatus||'Open')}</td><td class="note-cell">${escapeHtml(r.comments||'—')}</td><td><div class="row-actions"><button type="button" data-edit="${r.date}">Edit</button><button type="button" data-delete="${r.date}">Remove</button></div></td></tr>`).join('');$('#tableEmpty').hidden=filtered.length!==0;
 $$('[data-edit]').forEach(b=>b.addEventListener('click',()=>edit(b.dataset.edit)));$$('[data-delete]').forEach(b=>b.addEventListener('click',()=>{$('#deleteText').textContent=`Remove report for ${prettyDate(b.dataset.delete)}?`;pendingDelete=b.dataset.delete;$('#deleteDialog').showModal();}));
}

// Interactive charts are in-memory only. Stored records and monthly totals are unchanged.
const chartModels = new Map();
const chartSelected = new Map();
const hiddenChartSeries = new Map();
const chartIds = ['chartParcels','chartUlds','chartDays','chartWaves'];
const seriesCounts = {parcel:'parcelRecords',uld:'uldRecords',secondDays:'reportRecords',thirdDays:'reportRecords',secondUlds:'secondUldRecords',thirdUlds:'thirdUldRecords'};
function svgText(x,y,text,attrs=''){return `<text x="${x}" y="${y}" ${attrs}>${escapeHtml(text)}</text>`;}
function pointInformation(id,key,index){
 const model=chartModels.get(id),month=model?.months[index],series=model?.series.find(s=>s.key===key);
 if(!month||!series||!series.available(month)||hiddenChartSeries.get(id)?.has(key))return null;
 const count=month[seriesCounts[key]];
 const note=(key==='secondDays'||key==='thirdDays')
  ? `Calculated from ${fmt(count)} saved daily ${count===1?'report':'reports'}.`
  : `Available figures recorded on ${fmt(count)} ${count===1?'day':'days'}.`;
 return {id,key,index,year:model.year,month:month.name,label:series.label,colour:series.colour,value:month[key],note};
}
function detailMarkup(point){return `<span class="chart-detail-date">${escapeHtml(point.month)} ${point.year}</span><div class="chart-detail-line"><span class="chart-detail-dot" style="background:${point.colour}"></span><strong>${escapeHtml(point.label)}</strong><b>${fmt(point.value)}</b><button type="button" class="chart-detail-close" data-clear-chart="${point.id}" aria-label="Close selected chart result">Close ×</button></div><span class="chart-detail-note">${escapeHtml(point.note)}</span>`;}
function showPointDetail(id){
 const detail=$('#detail-'+id),chosen=chartSelected.get(id);
 const point=chosen?pointInformation(id,chosen.key,chosen.index):null;
 if(!point){chartSelected.delete(id);detail.hidden=true;detail.innerHTML='';return;}
 detail.hidden=false;detail.innerHTML=detailMarkup(point);
}
function hideChartTooltip(id){const wrap=$('#'+id).closest('.chart-wrap'),tip=wrap.querySelector('.chart-tooltip');tip.hidden=true;}
function showChartTooltip(id,group){
 const point=pointInformation(id,group.dataset.series,Number(group.dataset.index));if(!point)return;
 const svg=$('#'+id),wrap=svg.closest('.chart-wrap'),tip=wrap.querySelector('.chart-tooltip');
 tip.innerHTML=`<strong>${escapeHtml(point.month)} ${point.year}</strong><span>${escapeHtml(point.label)}: <b>${fmt(point.value)}</b></span>`;
 tip.hidden=false;
 const bbox=group.querySelector('circle.chart-dot').getBoundingClientRect(),rect=wrap.getBoundingClientRect();
 const x=bbox.left+bbox.width/2-rect.left, y=bbox.top+bbox.height/2-rect.top;
 tip.style.left=Math.max(95,Math.min(wrap.clientWidth-95,x))+'px';
 tip.style.top=y+'px';tip.classList.toggle('below',y<72);
}
function reselectChartPoint(id){
 $('#'+id).querySelectorAll('.chart-point').forEach(g=>{
  const s=chartSelected.get(id);
  g.classList.toggle('selected',Boolean(s&&s.key===g.dataset.series&&s.index===Number(g.dataset.index)));
 });
 showPointDetail(id);
}
function chooseChartPoint(id,group){
 const candidate=pointInformation(id,group.dataset.series,Number(group.dataset.index));if(!candidate)return;
 chartSelected.set(id,{key:candidate.key,index:candidate.index,year:candidate.year});
 reselectChartPoint(id);
}
function chart(id,months,series){
 const svg=$('#'+id),W=680,H=335,L=62,R=22,T=27,B=74,plotW=W-L-R,plotH=H-T-B;
 const year=selectedYear,old=chartModels.get(id),selected=chartSelected.get(id);
 if(selected&&selected.year!==year)chartSelected.delete(id);
 chartModels.set(id,{months,series,year});
 const hidden=hiddenChartSeries.get(id)||new Set(),visible=series.filter(s=>!hidden.has(s.key));
 svg.setAttribute('viewBox',`0 0 ${W} ${H}`);
 const values=visible.flatMap(s=>months.filter(m=>s.available(m)).map(m=>m[s.key]));
 const max=Math.max(1,...values),top=max*1.16,px=i=>L+i*plotW/11,py=v=>T+plotH-v/top*plotH,labels=months.map(m=>m.name.slice(0,3).toUpperCase());
 let html='';
 for(let i=0;i<=5;i++){const val=top*i/5,y=py(val);html+=`<line x1="${L}" y1="${y}" x2="${W-R}" y2="${y}" stroke="#51575b" stroke-width="1"/>`+svgText(L-9,y+4,Math.round(val).toLocaleString('en-AU'),`font-size="12" fill="#c8cdd0" text-anchor="end"`);}
 labels.forEach((name,i)=>{const x=px(i);html+=`<line x1="${x}" y1="${T}" x2="${x}" y2="${T+plotH}" stroke="#51575b" stroke-width=".8"/>`+svgText(-T-plotH-10,x+4,name,`transform="rotate(-90)" font-size="12" fill="#d9dddf" text-anchor="end"`);});
 for(const s of visible){
  let path='',previous=false;
  for(let i=0;i<12;i++){const m=months[i],available=s.available(m);if(!available){previous=false;continue;}const x=px(i),y=py(m[s.key]);path+=(previous?'L':'M')+x.toFixed(1)+','+y.toFixed(1)+' ';previous=true;}
  html+=`<path d="${path}" fill="none" stroke="${s.colour}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" pointer-events="none"/>`;
  months.forEach((m,i)=>{
   if(!s.available(m))return;
   const x=px(i),y=py(m[s.key]),chosen=chartSelected.get(id);
   const selectedClass=chosen&&chosen.key===s.key&&chosen.index===i?' selected':'';
   const accessible=`${m.name} ${year}; ${s.label}: ${fmt(m[s.key])}`;
   html+=`<g class="chart-point${selectedClass}" data-series="${s.key}" data-index="${i}" role="button" tabindex="0" aria-label="${escapeHtml(accessible)}"><circle class="chart-hit" cx="${x}" cy="${y}" r="13" fill="transparent"/><circle class="chart-dot" cx="${x}" cy="${y}" r="4.5" fill="${s.colour}" stroke="#333638" stroke-width="1.5"/><title>${escapeHtml(accessible)}</title></g>`;
   if(values.length<20)html+=svgText(x,y-11,fmt(m[s.key]),`fill="#e0e3e5" font-size="11" text-anchor="middle" pointer-events="none"`);
  });
 }
 if(!visible.length)html+=svgText(W/2,H/2,'Both series hidden. Select one in the legend.','fill="#dde2e5" font-size="16" text-anchor="middle"');
 else if(!values.length)html+=svgText(W/2,H/2,'No saved values for this year','fill="#dde2e5" font-size="18" text-anchor="middle"');
 svg.innerHTML=html;
 hideChartTooltip(id);reselectChartPoint(id);
}
function wireCharts(){
 for(const id of chartIds){
  const svg=$('#'+id);
  const getPoint=event=>event.target instanceof Element?event.target.closest('.chart-point'):null;
  svg.addEventListener('pointerover',e=>{const g=getPoint(e);if(g)showChartTooltip(id,g);});
  svg.addEventListener('pointerout',e=>{const g=getPoint(e);if(g&&!(e.relatedTarget instanceof Node&&g.contains(e.relatedTarget)))hideChartTooltip(id);});
  svg.addEventListener('pointerleave',()=>hideChartTooltip(id));
  svg.addEventListener('focusin',e=>{const g=getPoint(e);if(g)showChartTooltip(id,g);});
  svg.addEventListener('focusout',e=>{const g=getPoint(e);if(g&&!g.contains(e.relatedTarget))hideChartTooltip(id);});
  svg.addEventListener('click',e=>{const g=getPoint(e);if(g)chooseChartPoint(id,g);});
  svg.addEventListener('keydown',e=>{const g=getPoint(e);if(g&&(e.key==='Enter'||e.key===' ')){e.preventDefault();chooseChartPoint(id,g);}else if(e.key==='Escape'){hideChartTooltip(id);chartSelected.delete(id);reselectChartPoint(id);}});
  $('#detail-'+id).addEventListener('click',e=>{if(e.target.closest('[data-clear-chart]')){chartSelected.delete(id);reselectChartPoint(id);}});
 }
 $$('[data-chart][data-series]').forEach(button=>button.addEventListener('click',()=>{
  const id=button.dataset.chart,key=button.dataset.series;
  if(!hiddenChartSeries.has(id))hiddenChartSeries.set(id,new Set());
  const hidden=hiddenChartSeries.get(id);
  if(hidden.has(key))hidden.delete(key);else hidden.add(key);
  button.setAttribute('aria-pressed',String(!hidden.has(key)));
  const model=chartModels.get(id);if(model)chart(id,model.months,model.series);
 }));
}
function renderSummary(){const ms=monthTotals(selectedYear,rows),t=sumMonths(ms);for(const [id,key,available] of [['kParcel','parcel','parcelRecords'],['kUld','uld','uldRecords'],['kSecondDays','secondDays','reportRecords'],['kSecondUlds','secondUlds','secondUldRecords'],['kThirdDays','thirdDays','reportRecords'],['kThirdUlds','thirdUlds','thirdUldRecords']])$('#'+id).textContent=t[available]?fmt(t[key]):'—';$('#annualCaption').textContent=String(selectedYear);
 $('#monthlyBody').innerHTML=ms.map(m=>`<tr><td>${m.name}</td><td>${m.parcelRecords?fmt(m.parcel):'—'}</td><td>${m.uldRecords?fmt(m.uld):'—'}</td><td>${m.reportRecords?fmt(m.secondDays):'—'}</td><td>${m.secondUldRecords?fmt(m.secondUlds):'—'}</td><td>${m.reportRecords?fmt(m.thirdDays):'—'}</td><td>${m.thirdUldRecords?fmt(m.thirdUlds):'—'}</td></tr>`).join('');$('#yearTotal').innerHTML=`<tr><td>YEARLY TOTAL</td><td>${t.parcelRecords?fmt(t.parcel):'—'}</td><td>${t.uldRecords?fmt(t.uld):'—'}</td><td>${t.reportRecords?fmt(t.secondDays):'—'}</td><td>${t.secondUldRecords?fmt(t.secondUlds):'—'}</td><td>${t.reportRecords?fmt(t.thirdDays):'—'}</td><td>${t.thirdUldRecords?fmt(t.thirdUlds):'—'}</td></tr>`;
 chart('chartParcels',ms,[{key:'parcel',label:'Parcel volume',colour:'#ff3038',available:m=>m.parcelRecords>0}]);chart('chartUlds',ms,[{key:'uld',label:'Daily total ULDs',colour:'#ff3038',available:m=>m.uldRecords>0}]);chart('chartDays',ms,[{key:'secondDays',label:'2nd wave confirmed days',colour:'#f6df00',available:m=>m.reportRecords>0},{key:'thirdDays',label:'3rd wave confirmed days',colour:'#ff8031',available:m=>m.reportRecords>0}]);chart('chartWaves',ms,[{key:'secondUlds',label:'2nd wave ULDs',colour:'#f6df00',available:m=>m.secondUldRecords>0},{key:'thirdUlds',label:'3rd wave ULDs',colour:'#ff8031',available:m=>m.thirdUldRecords>0}]);
}
function render(){years();renderRegister();renderSummary();reportAnalytics();renderAudit().catch(console.error);}
function download(name,text,type){const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),3000);}
function csvCell(v){return `"${String(v??'').replaceAll('"','""')}"`;}

// CSV import accepts the existing Daily Updates detailed export (not monthly summary).
const BP_CSV_COLUMNS=['date','day','parcel_volume','daily_total_ulds','second_wave_confirmed','second_wave_arrival','second_wave_ulds','third_wave_confirmed','third_wave_arrival','third_wave_ulds','express_weight_kg','comments'];
let bpImportPending=null;
function parseBpCsv(text){
 const out=[];let row=[],field='',quoted=false;const s=String(text).replace(/^\uFEFF/,'');
 for(let i=0;i<s.length;i++){
  const ch=s[i];
  if(ch==='"'){if(quoted&&s[i+1]==='"'){field+='"';i++;}else if(quoted)quoted=false;else if(field==='')quoted=true;else throw Error('Unexpected CSV quotation mark');}
  else if(ch===','&&!quoted){row.push(field);field='';}
  else if((ch==='\r'||ch==='\n')&&!quoted){if(ch==='\r'&&s[i+1]==='\n')i++;row.push(field);if(row.some(x=>x.trim()!==''))out.push(row);row=[];field='';}
  else field+=ch;
 }
 if(quoted)throw Error('Unclosed CSV quotation mark');row.push(field);if(row.some(x=>x.trim()!==''))out.push(row);return out;
}
function bpImportDate(value){const s=String(value??'').trim(),m=s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);if(!m)return s;const iso=`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`;return isDate(iso)?iso:s;}
function bpImportTime(value){const s=String(value??'').trim();if(!s)return '';const m=s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);if(!m)return s;let hour=Number(m[1]);const minute=Number(m[2]),seconds=m[3]===undefined?0:Number(m[3]),period=m[4]?.toUpperCase();if(minute>59||seconds>59)return s;if(period){if(hour<1||hour>12)return s;hour=hour%12+(period==='PM'?12:0);}else if(hour>23)return s;return `${String(hour).padStart(2,'0')}:${m[2]}`;}
function bpImportBoolean(value){const s=String(value??'').trim().toLowerCase();if(['yes','true','1','y'].includes(s))return true;if(['no','false','0','n',''].includes(s))return false;throw Error('Invalid wave confirmation: '+value);}
function bpImportNumber(value){const s=String(value??'').trim();return s===''?null:Number(s.replaceAll(',',''));}
function clearBpImport(){bpImportPending=null;$('#bpImportPreview').hidden=true;$('#bpImportIssues').textContent='';}
async function previewBpImport(file){
 clearBpImport();if(file.size>5*1024*1024)throw Error('CSV exceeds 5 MB');
 const data=parseBpCsv(await file.text());if(!data.length)throw Error('Empty CSV file');
 const header=data.shift().map(s=>s.trim());
 if(header.length!==BP_CSV_COLUMNS.length||BP_CSV_COLUMNS.some((col,i)=>col!==header[i]))throw Error('CSV columns must match Export CSV from Daily Updates for BPs. Monthly summary CSV cannot be imported.');
 if(data.length>10000)throw Error('CSV exceeds 10,000 reports');
 const seen=new Set(rows.map(r=>r.date)),fresh=[],issues=[];let skipped=0;
 data.forEach((cells,index)=>{try{
  if(cells.length!==BP_CSV_COLUMNS.length)throw Error('Incorrect number of columns');
  const x=Object.fromEntries(BP_CSV_COLUMNS.map((name,i)=>[name,cells[i]]));
  const date=bpImportDate(x.date),secondConfirmed=bpImportBoolean(x.second_wave_confirmed),thirdConfirmed=bpImportBoolean(x.third_wave_confirmed);
  const r=validateRow({date,parcelVolume:bpImportNumber(x.parcel_volume),dailyUlds:bpImportNumber(x.daily_total_ulds),secondConfirmed,secondTime:secondConfirmed?bpImportTime(x.second_wave_arrival):'',secondUlds:secondConfirmed?bpImportNumber(x.second_wave_ulds):null,thirdConfirmed,thirdTime:thirdConfirmed?bpImportTime(x.third_wave_arrival):'',thirdUlds:thirdConfirmed?bpImportNumber(x.third_wave_ulds):null,expressKg:bpImportNumber(x.express_weight_kg),comments:x.comments,actionStatus:'Open',updatedAt:new Date().toISOString()});
  if(seen.has(r.date)){skipped++;return;}seen.add(r.date);fresh.push(r);
 }catch(error){issues.push(`Row ${index+2}: ${error.message}`);}});
 bpImportPending={fresh,issues};$('#bpImportSummary').textContent=`${data.length} rows: ${fresh.length} new, ${skipped} existing/duplicate dates skipped, ${issues.length} rejected. Nothing saved yet.`;
 $('#bpImportIssues').textContent=issues.slice(0,25).join('\n')+(issues.length>25?`\n...and ${issues.length-25} more issues.`:'');
 $('#confirmBpImport').disabled=issues.length>0||fresh.length===0;$('#bpImportPreview').hidden=false;$('#bpImportPreview').scrollIntoView({behavior:'smooth',block:'start'});
}
async function commitBpImport(){
 const pending=bpImportPending;if(!pending||pending.issues.length||!pending.fresh.length)return;
 $('#confirmBpImport').disabled=true;
 try{
  const current=await getRows(),seen=new Set(current.map(r=>r.date));
  if(pending.fresh.some(r=>seen.has(r.date)))throw Error('Existing dates have changed since preview. Please import again.');
  const tx=db.transaction([STORE,AUDIT],'readwrite'),finished=complete(tx),store=tx.objectStore(STORE),audit=tx.objectStore(AUDIT),stamp=new Date().toISOString();
  for(const r of pending.fresh){store.add(r);audit.add({time:stamp,action:'CSV_IMPORT',date:r.date,before:null,after:r,snapshot:r});}
  await finished;const count=pending.fresh.length;rows=await getRows();clearBpImport();render();message(`${count} daily reports imported successfully.`);
 }catch(error){alert('CSV import failed: '+error.message);}finally{$('#confirmBpImport').disabled=false;}
}
function exportCsv(){const names=['date','day','parcel_volume','daily_total_ulds','second_wave_confirmed','second_wave_arrival','second_wave_ulds','third_wave_confirmed','third_wave_arrival','third_wave_ulds','express_weight_kg','comments'];const entries=rows.filter(r=>r.date.startsWith(String(selectedYear))).sort((a,b)=>a.date.localeCompare(b.date)).map(r=>[r.date,dayName(r.date),r.parcelVolume??'',r.dailyUlds??'',r.secondConfirmed?'Yes':'No',r.secondTime||'',r.secondConfirmed?r.secondUlds??'':'',r.thirdConfirmed?'Yes':'No',r.thirdTime||'',r.thirdConfirmed?r.thirdUlds??'':'',r.expressKg??'',r.comments||'']);download(`CONTROL_Daily_BP_Updates_${selectedYear}.csv`,'\uFEFF'+[names,...entries].map(line=>line.map(csvCell).join(',')).join('\r\n'),'text/csv;charset=utf-8');}
async function backup(){const tx=db.transaction(AUDIT,'readonly'),audit=await reqPromise(tx.objectStore(AUDIT).getAll());await complete(tx);download(`CONTROL_Daily_BP_Backup_${melbourneToday()}.json`,JSON.stringify({database:DB_NAME,version:DB_VERSION,exportedAt:new Date().toISOString(),rows,audit},null,2),'application/json');}
async function restore(file){if(file.size>25*1024*1024)throw Error('Backup exceeds 25 MB.');const data=JSON.parse(await file.text());const normalized=validateBackup(data);if(!confirm(`Validated ${normalized.length} reports. Supplied audit entries (${data.audit?.length||0}) are checked but not imported. Restore reports? Matching dates will be replaced; other dates retained. Back up current data first.`))return;const tx=db.transaction([STORE,AUDIT],'readwrite'),store=tx.objectStore(STORE),audit=tx.objectStore(AUDIT);for(const r of normalized)store.put(r);audit.add({time:new Date().toISOString(),action:'RESTORE',count:normalized.length});await complete(tx);rows=await getRows();render();alert(`${normalized.length} report(s) restored.`);}
function wire(){wireCharts();for(const w of ['second','third'])$(`#${w}Confirmed`).addEventListener('change',()=>toggleWave(w));$('#reportDate').addEventListener('change',()=>{$('#weekdayDisplay').textContent=dayName($('#reportDate').value);});$('#resetBtn').addEventListener('click',resetForm);
 $('#dailyForm').addEventListener('submit',async event=>{event.preventDefault();try{const r=formRow();if(!editingDate&&rows.some(x=>x.date===r.date)){message('A report already exists for this date. Use Edit on the existing row.',true);return;}if(editingDate&&editingDate!==r.date)throw Error('An edited report must retain its original reporting date.');const warnings=waveWarnings(r);if(warnings.length&&!confirm('Please review these warnings:\n- '+warnings.join('\n- ')+'\n\nSave anyway?'))return;await save(r,editingDate?'UPDATE':'CREATE');rows=await getRows();selectedYear=Number(r.date.slice(0,4));resetForm();render();message('Daily report saved successfully. You can edit missing values later.');}catch(err){message(err.message,true);}});
 $('#monthFilter').innerHTML='<option value="">All months</option>'+MONTHS.map((m,i)=>`<option value="${String(i+1).padStart(2,'0')}">${m}</option>`).join('');$('#yearSelect').addEventListener('change',()=>{selectedYear=Number($('#yearSelect').value);renderSummary();renderRegister();reportAnalytics();});$('#monthFilter').addEventListener('change',renderRegister);$('#searchInput').addEventListener('input',renderRegister);for(const id of ['rangeFrom','rangeTo','completenessFilter'])$('#'+id).addEventListener('change',()=>{renderRegister();reportAnalytics();});$('#exportMonthly').addEventListener('click',exportMonthlyCsv);$('#printManagement').addEventListener('click',printManagement);
 $('#deleteDialog').addEventListener('close',async()=>{if($('#deleteDialog').returnValue!=='confirm'||!pendingDelete){pendingDelete=null;return;}const date=pendingDelete;pendingDelete=null;try{await remove(date);rows=await getRows();if(editingDate===date)resetForm();render();}catch(err){alert('Delete failed: '+err.message);}});
 $('#exportCsv').addEventListener('click',exportCsv);$('#importCsv').addEventListener('click',()=>$('#importCsvFile').click());$('#importCsvFile').addEventListener('change',async e=>{const f=e.target.files?.[0];if(!f)return;try{await previewBpImport(f);}catch(err){clearBpImport();alert('CSV preview failed: '+err.message);}finally{e.target.value='';}});$('#cancelBpImport').addEventListener('click',clearBpImport);$('#confirmBpImport').addEventListener('click',commitBpImport);$('#backupBtn').addEventListener('click',()=>backup().catch(e=>alert(e.message)));$('#restoreBtn').addEventListener('click',()=>$('#restoreInput').click());$('#restoreInput').addEventListener('change',async e=>{const file=e.target.files?.[0];if(!file)return;try{await restore(file);}catch(err){alert('Restore failed: '+err.message);}finally{e.target.value='';}});
}
if(typeof module!=='undefined'&&module.exports)module.exports={optionalNonnegative,validWave,validateRow,monthTotals,sumMonths,populated,shown};
if(typeof document!=='undefined'){
 (async()=>{clock();setInterval(clock,30000);db=await openDb();rows=await getRows();wire();resetForm();selectedYear=Number(melbourneToday().slice(0,4));render();})().catch(e=>alert('Daily Updates could not start: '+e.message));
}
