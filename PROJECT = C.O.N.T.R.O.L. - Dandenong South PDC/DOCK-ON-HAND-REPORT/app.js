 'use strict';
const DB_NAME='CONTROL_DockOnHand_DB',DB_VERSION=3,STORE='movements',AUDIT='auditEvents';
const FACILITIES=[{code:'MPF',name:'Melbourne Parcel Facility',colour:'#e65100'},{code:'SS/W',name:'Sunshine West Parcel Facility',colour:'#7b1fa2'},{code:'B/W',name:'Bayswater Parcel Facility',colour:'#0067b9'},{code:'TPF',name:'Tullamarine Parcel Facility',colour:'#00875a'},{code:'M/N',name:'Melbourne North Parcel Facility',colour:'#00796b'},{code:'S/T',name:'Star-Track',colour:'#c2185b'},{code:'DLC',name:'Dandenong Letter Centre',colour:'#a4262c'},{code:'OTHER',name:'Other facilities',colour:'#b26a00'}];
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];let db,records=[],pendingDeleteId=null,pendingDeleteDate=null,editingId=null,editingDate=null;
function req(r){return new Promise((ok,no)=>{r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})}function done(t){return new Promise((ok,no)=>{t.oncomplete=ok;t.onerror=()=>no(t.error);t.onabort=()=>no(t.error)})}
function normaliseAggregateScan(value){if(typeof value==='boolean')return value;if(typeof value==='number')return value>0;return /^(yes|true|1|y|checked)$/i.test(String(value??'').trim())}
function normaliseFacility(value){const raw=String(value??'').trim().toUpperCase();const aliases={'MPF':'MPF','MELBOURNE PARCEL FACILITY':'MPF','SS/W':'SS/W','SSW':'SS/W','SUNSHINE WEST PARCEL FACILITY':'SS/W','B/W':'B/W','BW':'B/W','BAYSWATER PARCEL FACILITY':'B/W','TPF':'TPF','TULLAMARINE PARCEL FACILITY':'TPF','M/N':'M/N','MN':'M/N','MELBOURNE NORTH PARCEL FACILITY':'M/N','S/T':'S/T','ST':'S/T','STAR-TRACK':'S/T','STAR TRACK':'S/T','DLC':'DLC','DANDENONG LETTER CENTRE':'DLC','OTHER':'OTHER','OTHER FACILITIES':'OTHER'};return aliases[raw]||raw}
function migrateMovement(record){const migrated={...record},inbound=String(record.dutyNumber??'').trim().toUpperCase()==='INBOUND';migrated.date=String(record.date??'').trim();migrated.month=migrated.date.slice(0,7);migrated.dutyNumber=inbound?'INBOUND':String(record.dutyNumber??'').trim().toUpperCase();migrated.time=inbound?'00:00':String(record.time??'').trim();migrated.direct=Math.max(0,Number(record.direct)||0);migrated.nonMach=Math.max(0,Number(record.nonMach)||0);migrated.total=migrated.direct+migrated.nonMach;migrated.facility=inbound?'':normaliseFacility(record.facility);migrated.aggScan=inbound?false:normaliseAggregateScan(record.aggScan);migrated.createdAt=record.createdAt||record.updatedAt||new Date().toISOString();migrated.updatedAt=record.updatedAt||new Date().toISOString();delete migrated.isInbound;return migrated}
function openDb(){return new Promise((ok,no)=>{const r=indexedDB.open(DB_NAME,DB_VERSION);r.onupgradeneeded=event=>{const d=r.result,tx=event.target.transaction;let store;if(!d.objectStoreNames.contains(STORE)){store=d.createObjectStore(STORE,{keyPath:'id',autoIncrement:true});store.createIndex('date','date');store.createIndex('month','month');store.createIndex('facility','facility')}else store=tx.objectStore(STORE);if(!d.objectStoreNames.contains(AUDIT)){const a=d.createObjectStore(AUDIT,{keyPath:'id',autoIncrement:true});a.createIndex('eventAt','eventAt')}if(event.oldVersion>0&&event.oldVersion<3){const cursorRequest=store.openCursor();cursorRequest.onsuccess=()=>{const cursor=cursorRequest.result;if(!cursor)return;cursor.update(migrateMovement(cursor.value));cursor.continue()}}};r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);r.onblocked=()=>no(new Error('Close other Dock On-Hand tabs and reload to complete the database migration.'))})}
async function all(){const t=db.transaction(STORE,'readonly'),rows=await req(t.objectStore(STORE).getAll());await done(t);return rows}
async function put(row){const hasId=Number.isInteger(row.id)&&row.id>0,action=hasId?'UPDATE':'CREATE',t=db.transaction([STORE,AUDIT],'readwrite'),s=t.objectStore(STORE),old=hasId?await req(s.get(row.id)):null,stored={...row,month:row.date.slice(0,7),createdAt:old?.createdAt||new Date().toISOString(),updatedAt:new Date().toISOString()};if(!hasId)delete stored.id;delete stored.isInbound;const id=await req(s.put(stored));t.objectStore(AUDIT).add({eventAt:new Date().toISOString(),action,entityId:id,snapshot:{...stored,id}});await done(t)}
async function del(id){const t=db.transaction([STORE,AUDIT],'readwrite'),s=t.objectStore(STORE),old=await req(s.get(id));s.delete(id);t.objectStore(AUDIT).add({eventAt:new Date().toISOString(),action:'DELETE',entityId:id,snapshot:old});await done(t)}
function esc(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}function facility(code){return FACILITIES.find(f=>f.code===code)||FACILITIES.at(-1)}
function melbourneDate(){const p=new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Melbourne',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()),g=t=>p.find(x=>x.type===t).value;return `${g('year')}-${g('month')}-${g('day')}`}
function clock(){const n=new Date();$('#currentDate').textContent=new Intl.DateTimeFormat('en-AU',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'Australia/Melbourne'}).format(n);$('#currentTime').textContent=new Intl.DateTimeFormat('en-AU',{hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true,timeZone:'Australia/Melbourne'}).format(n)}function fmtDate(v){return new Date(v+'T00:00:00').toLocaleDateString('en-AU')}
function options(){return FACILITIES.map(f=>`<option value="${f.code}">${f.code} — ${f.name}</option>`).join('')}
function addRow(data={}){
 const isInbound=Boolean(data.isInbound);
 const row=$('#entryTemplate').content.firstElementChild.cloneNode(true);
 row.dataset.id=data.id||'';row.dataset.inbound=isInbound?'true':'false';
 const facilitySelect=row.querySelector('[data-field="facility"]');facilitySelect.insertAdjacentHTML('beforeend',options());
 row.querySelectorAll('[data-field]').forEach(input=>{const key=input.dataset.field;if(input.type==='checkbox')input.checked=Boolean(data[key]);else input.value=data[key]??(key==='total'?0:'');input.addEventListener('input',()=>{recalculateRow(row);updateDraft()})});
 if(isInbound){
  row.classList.add('inbound-row');
  row.querySelector('[data-field="time"]').value=data.time||'00:00';
  row.querySelector('[data-field="dutyNumber"]').value='INBOUND';
  row.querySelector('[data-field="time"]').readOnly=true;
  row.querySelector('[data-field="dutyNumber"]').readOnly=true;
  facilitySelect.value='';facilitySelect.disabled=true;facilitySelect.removeAttribute('required');
  const facilityCell=facilitySelect.closest('td');facilityCell.innerHTML='<span class="inbound-na">Not required</span>';
  const scan=row.querySelector('[data-field="aggScan"]');scan.checked=false;scan.disabled=true;scan.removeAttribute('required');
  const scanCell=scan.closest('td');scanCell.innerHTML='<span class="inbound-na">Not applicable</span>';
  row.querySelector('.remove-draft').disabled=true;row.querySelector('.remove-draft').textContent='Required';
 }
 row.querySelector('.remove-draft').onclick=()=>{if(isInbound)return;row.remove();updateDraft()};
 $('#entryRows').appendChild(row);recalculateRow(row);updateDraft();
}
function recalculateRow(row){const direct=Number(row.querySelector('[data-field="direct"]').value||0),nonMach=Number(row.querySelector('[data-field="nonMach"]').value||0);row.querySelector('[data-field="total"]').value=direct+nonMach}
function draftRows(){return [...$('#entryRows').children].map(row=>{const get=k=>row.querySelector(`[data-field="${k}"]`),isInbound=row.dataset.inbound==='true';return{id:row.dataset.id?Number(row.dataset.id):undefined,isInbound,time:get('time')?.value||'00:00',dutyNumber:get('dutyNumber')?.value.trim().toUpperCase()||'INBOUND',facility:isInbound?'':(get('facility')?.value||''),total:Number(get('total')?.value||0),direct:Number(get('direct')?.value||0),nonMach:Number(get('nonMach')?.value||0),aggScan:isInbound?false:Boolean(get('aggScan')?.checked)}})}
function updateDraft(){
 const rows=draftRows(),sum=key=>rows.reduce((total,row)=>total+Number(row[key]||0),0),facilityMovements=rows.filter(row=>!row.isInbound&&row.facility).length,scanCount=rows.filter(row=>!row.isInbound&&row.aggScan).length;
 $('#draftCount').textContent=`${rows.length} movement${rows.length===1?'':'s'}`;
 $('#draftTotals').textContent='Live column totals shown above';
 $('#draftFacilityCount').textContent=`${facilityMovements} facility movement${facilityMovements===1?'':'s'}`;
 $('#draftTotalUlds').textContent=sum('total').toLocaleString('en-AU');
 $('#draftDirectUlds').textContent=sum('direct').toLocaleString('en-AU');
 $('#draftNonMachUlds').textContent=sum('nonMach').toLocaleString('en-AU');
 $('#draftScanCount').textContent=`${scanCount} scanned`;
}
function resetBatch(){editingId=null;editingDate=null;$('#entryRows').innerHTML='';$('#batchDate').value=melbourneDate();addRow({isInbound:true,time:'00:00',dutyNumber:'INBOUND'});$('#editorTitle').textContent='Enter multiple dock movements';$('#batchState').textContent='New batch';$('#saveBatch').textContent='Save all movements';$('#cancelEdit').hidden=true}
function validate(rows){if(rows.filter(r=>r.isInbound).length>1)return 'Only one INBOUND row is permitted.';for(let i=0;i<rows.length;i++){const r=rows[i],label=`Row ${i+1}`;if(!r.time||!r.dutyNumber)return `${label}: complete the time and duty number.`;if(!r.isInbound&&!r.facility)return `${label}: select a facility source.`;const sourceRow=$('#entryRows').children[i],direct=sourceRow?.querySelector('[data-field="direct"]')?.value,nonMach=sourceRow?.querySelector('[data-field="nonMach"]')?.value;if(!validUld(r.direct)||!validUld(r.nonMach))return `${label}: ULD quantities must be whole numbers between 0 and 1,000,000.`;if(direct===''||nonMach==='')return `${label} (${r.dutyNumber}): enter direct and non-mach ULDs.`}return ''}

// Annual graphics use the full saved register. They never alter or recalculate individual movement records.
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
let annualSelectedMonth=null;
const annualChartGeometry=new Map();
function monthlyYearData(year,rows=records){
 const months=MONTHS.map((name,index)=>({name,month:`${year}-${String(index+1).padStart(2,'0')}`,rows:[],total:0,direct:0,nonMach:0,loads:0,days:0}));
 rows.forEach(r=>{if(!r.date||r.date.slice(0,4)!==String(year))return;const index=Number(r.date.slice(5,7))-1;if(index<0||index>11)return;months[index].rows.push(r);months[index].total+=Number(r.total)||0;months[index].direct+=Number(r.direct)||0;months[index].nonMach+=Number(r.nonMach)||0;});
 months.forEach(m=>{m.loads=m.rows.filter(r=>r.dutyNumber!=='INBOUND').length;m.days=new Set(m.rows.map(r=>r.date)).size;});return months;
}
function annualNumber(n){return Math.round(n).toLocaleString('en-AU')}
function chartContext(id){const canvas=$('#'+id),width=Math.max(260,canvas.clientWidth),height=260,dpr=window.devicePixelRatio||1;canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,height);return{canvas,ctx,width,height}}
function drawAnnualChart(id,data,split=false){
 const {ctx,width}=chartContext(id),left=52,right=15,top=24,base=221,plotWidth=width-left-right,step=plotWidth/12;
 const maximum=Math.max(1,...data.map(m=>m.total))*1.12;
 ctx.font='11px Segoe UI';ctx.textAlign='right';
 for(let i=0;i<5;i++){const y=top+(base-top)*i/4,value=maximum*(1-i/4);ctx.strokeStyle='#ffffff1c';ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(width-right,y);ctx.stroke();ctx.fillStyle='#bdcbd4';ctx.fillText(value>=1000?`${(value/1000).toFixed(value>=10000?0:1)}k`:String(Math.round(value)),left-8,y+4);}
 if(!split)ctx.beginPath();
 const points=[];data.forEach((m,index)=>{const x=left+step*(index+.5),topValue=base-m.total/maximum*(base-top),selected=annualSelectedMonth===m.month;
  if(split){const barWidth=Math.max(8,Math.min(26,step*.58));const directH=m.direct/maximum*(base-top),nonH=m.nonMach/maximum*(base-top);ctx.fillStyle='#00b37e';ctx.fillRect(x-barWidth/2,base-directH,barWidth,directH);ctx.fillStyle='#f4b400';ctx.fillRect(x-barWidth/2,base-directH-nonH,barWidth,nonH);if(selected){ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.strokeRect(x-barWidth/2-2,topValue-3,barWidth+4,base-topValue+5);}}
  else{if(m.loads){if(index===0||!data[index-1].loads){ctx.moveTo(x,topValue)}else ctx.lineTo(x,topValue)}else{ctx.moveTo(x,base)}}
  ctx.fillStyle=selected?'#fff':'#c3cdd5';ctx.textAlign='center';ctx.fillText(m.name,x,243);points.push({x,y:topValue,month:m.month,index});
 });
 if(!split){ctx.strokeStyle='#f5c518';ctx.lineWidth=2.5;ctx.stroke();points.forEach(p=>{const m=data[p.index];if(!m.loads)return;ctx.fillStyle=annualSelectedMonth===m.month?'#fff':'#f5c518';ctx.beginPath();ctx.arc(p.x,p.y,annualSelectedMonth===m.month?6:4,0,Math.PI*2);ctx.fill()});}
 if(data.every(m=>!m.loads)){ctx.textAlign='center';ctx.fillStyle='#e0e6e9';ctx.fillText('No saved records for this year',width/2,115);}
 annualChartGeometry.set(id,{points,step,left,base,top});
}
function renderAnnualCharts(){
 const year=String($('#chartYear').value||melbourneDate().slice(0,4));if(!/^\d{4}$/.test(year))return;
 const data=monthlyYearData(year),sum=k=>data.reduce((a,m)=>a+m[k],0);
 $('#yearKpis').innerHTML=[['Total ULDs',sum('total')],['Direct ULDs',sum('direct')],['Non-mach ULDs',sum('nonMach')],['Truck loads',sum('loads')]].map(([label,val])=>`<div class="yearly-stat"><span>${label}</span><strong>${annualNumber(val)}</strong></div>`).join('');
 drawAnnualChart('monthlyTotalChart',data,false);drawAnnualChart('monthlySplitChart',data,true);
 if(annualSelectedMonth){const selected=data.find(m=>m.month===annualSelectedMonth);if(selected)showAnnualMonth(selected,false);else{$('#chartMonthDetails').hidden=true;annualSelectedMonth=null;}}
}
function showAnnualMonth(m,repaint=true){annualSelectedMonth=m.month;$('#chartMonthDetails').hidden=false;
 $('#detailMonthTitle').textContent=`${new Date(m.month+'-01T00:00:00').toLocaleDateString('en-AU',{month:'long',year:'numeric'})} · ${m.loads?'Dock volume breakdown':'No saved movements'}`;
 const fields=[['Total ULDs',m.total],['Direct ULDs',m.direct],['Non-mach ULDs',m.nonMach],['Truck loads',m.loads],['Days recorded',m.days]];
 $('#detailMonthMetrics').innerHTML=fields.map(([title,n])=>`<div><span>${title}</span><strong>${annualNumber(n)}</strong></div>`).join('');
 $('#detailFacilityTotals').replaceChildren();FACILITIES.forEach(f=>{const value=m.rows.filter(r=>r.facility===f.code).reduce((a,r)=>a+(Number(r.total)||0),0);const elem=document.createElement('span');elem.textContent=`${f.code}: ${annualNumber(value)} ULDs`;$('#detailFacilityTotals').appendChild(elem)});
 $('#openMonthRegister').onclick=()=>{$('#reportMonth').value=m.month;$('#searchInput').value='';$('#facilityFilter').value='';$('#dateFrom').value='';$('#dateTo').value='';render();$('.register').scrollIntoView({behavior:'smooth',block:'start'});};
 if(repaint)renderAnnualCharts();
}
function annualHit(id,event){const geom=annualChartGeometry.get(id);if(!geom)return null;const c=$('#'+id),rect=c.getBoundingClientRect();const x=(event.clientX-rect.left)*c.clientWidth/rect.width,y=(event.clientY-rect.top)*260/rect.height;const idx=Math.floor((x-geom.left)/geom.step);if(idx<0||idx>11||y<geom.top-8||y>geom.base+12)return null;return idx;}
function setupAnnualChart(id){const canvas=$('#'+id),card=canvas.parentElement,tip=document.createElement('div');tip.className='yearly-tooltip';tip.hidden=true;card.appendChild(tip);let keyboardIndex=0;
 canvas.addEventListener('pointermove',event=>{const index=annualHit(id,event);tip.hidden=index===null;canvas.style.cursor=index===null?'crosshair':'pointer';if(index===null)return;const data=monthlyYearData(String($('#chartYear').value)),m=data[index];keyboardIndex=index;tip.innerHTML=`<strong>${m.name} ${$('#chartYear').value}</strong><br>Total: ${annualNumber(m.total)} ULDs<br>Direct: ${annualNumber(m.direct)} · Non-mach: ${annualNumber(m.nonMach)}<br>${m.loads} movement(s)`;const rect=card.getBoundingClientRect();tip.style.left=`${Math.max(6,Math.min(event.clientX-rect.left+10,card.clientWidth-tip.offsetWidth-6))}px`;tip.style.top=`${Math.max(30,event.clientY-rect.top-tip.offsetHeight-8)}px`;});
 canvas.addEventListener('pointerleave',()=>{tip.hidden=true});canvas.addEventListener('click',event=>{const index=annualHit(id,event);if(index!==null)showAnnualMonth(monthlyYearData(String($('#chartYear').value))[index]);});
 canvas.addEventListener('keydown',event=>{if(event.key==='ArrowRight'||event.key==='ArrowLeft'){event.preventDefault();keyboardIndex=Math.max(0,Math.min(11,keyboardIndex+(event.key==='ArrowRight'?1:-1)));showAnnualMonth(monthlyYearData(String($('#chartYear').value))[keyboardIndex]);}else if(event.key==='Enter'||event.key===' '){event.preventDefault();showAnnualMonth(monthlyYearData(String($('#chartYear').value))[keyboardIndex]);}});
}
setupAnnualChart('monthlyTotalChart');setupAnnualChart('monthlySplitChart');
$('#chartYear').addEventListener('change',()=>{annualSelectedMonth=null;$('#chartMonthDetails').hidden=true;renderAnnualCharts();});
$('#hideMonthDetails').onclick=()=>{annualSelectedMonth=null;$('#chartMonthDetails').hidden=true;renderAnnualCharts()};
let dockChartResizeTimer;window.addEventListener('resize',()=>{clearTimeout(dockChartResizeTimer);dockChartResizeTimer=setTimeout(renderAnnualCharts,100)});

function monthRows(){const a=$('#dateFrom').value,b=$('#dateTo').value;return records.filter(r=>a||b?(!a||r.date>=a)&&(!b||r.date<=b):r.month===$('#reportMonth').value)}
function movementRow(r){
 const inbound=r.dutyNumber==='INBOUND',f=inbound?null:facility(r.facility);
 return `<tr class="${inbound?'saved-inbound':''}"><td>${esc(r.time)}</td><td><strong>${esc(r.dutyNumber)}</strong></td><td>${inbound?'<span class="not-applicable">Not applicable</span>':`<span class="facility-chip" style="background:${f.colour}18;color:${f.colour}">${f.code} · ${f.name}</span>`}</td><td>${r.total.toLocaleString('en-AU')}</td><td>${r.direct.toLocaleString('en-AU')}</td><td>${r.nonMach.toLocaleString('en-AU')}</td><td>${inbound?'<span class="not-applicable">Not applicable</span>':`<span class="${r.aggScan?'yes':'no'}">${r.aggScan?'✓ Yes':'No'}</span>`}</td><td><div class="row-actions"><button class="edit" data-edit="${r.id}">Edit</button><button class="remove" data-remove="${r.id}">Remove</button></div></td></tr>`
}
function renderDateGroups(rows,forceOpen=false){
 const groups=rows.reduce((map,row)=>{(map[row.date]??=[]).push(row);return map},{});
 const dates=Object.keys(groups).sort((a,b)=>b.localeCompare(a));
 $('#dateGroups').innerHTML=dates.map((date,index)=>{
  const dayRows=groups[date].sort((a,b)=>a.time.localeCompare(b.time));
  const sum=key=>dayRows.reduce((total,row)=>total+Number(row[key]||0),0);
  const scanned=dayRows.filter(row=>row.dutyNumber!=='INBOUND'&&row.aggScan).length;
  return `<details class="date-group" ${forceOpen?'open':''}><summary><span class="expand-icon" aria-hidden="true">›</span><strong class="summary-date">${fmtDate(date)}</strong><span><small>Movements</small><b>${dayRows.length}</b></span><span><small>Total ULDs</small><b>${sum('total').toLocaleString('en-AU')}</b></span><span><small>Direct</small><b>${sum('direct').toLocaleString('en-AU')}</b></span><span><small>Non-mach</small><b>${sum('nonMach').toLocaleString('en-AU')}</b></span><span><small>Scanned</small><b>${scanned}</b></span><em>View movements</em><span class="day-actions"><button type="button" class="day-edit" data-edit-date="${date}" aria-label="Edit all movements on ${fmtDate(date)}">Edit date</button><button type="button" class="day-remove" data-remove-date="${date}" aria-label="Remove all movements on ${fmtDate(date)}">Remove date</button></span></summary><div class="date-detail"><table class="register-table"><thead><tr><th>Time</th><th>Duty number</th><th>Facility</th><th>Total</th><th>Direct</th><th>Non-mach</th><th>Agg scan</th><th>Actions</th></tr></thead><tbody>${dayRows.map(movementRow).join('')}</tbody></table></div></details>`
 }).join('');
}
function render(){
 const base=monthRows(),q=$('#searchInput').value.trim().toLowerCase(),filter=$('#facilityFilter').value;
 const rows=base.filter(r=>(!q||`${r.dutyNumber} ${r.facility} ${facility(r.facility).name} ${r.date} ${r.time} ${r.direct} ${r.nonMach}`.toLowerCase().includes(q))&&(!filter||r.facility===filter)).sort((a,b)=>b.date.localeCompare(a.date)||a.time.localeCompare(b.time));
 const sum=key=>base.reduce((n,r)=>n+Number(r[key]||0),0),total=sum('total'),direct=sum('direct'),nonMach=sum('nonMach');
 $('#totalUlds').textContent=total.toLocaleString('en-AU');$('#directUlds').textContent=direct.toLocaleString('en-AU');$('#nonMachUlds').textContent=nonMach.toLocaleString('en-AU');$('#truckLoads').textContent=base.filter(r=>r.dutyNumber!=='INBOUND').length.toLocaleString('en-AU');
 $('#directRate').textContent=`${total?(direct/total*100).toFixed(2):'0.00'}% of total`;$('#nonMachRate').textContent=`${total?(nonMach/total*100).toFixed(2):'0.00'}% of total`;$('#daysRecorded').textContent=`${new Set(base.map(r=>r.date)).size} days recorded`;
 $('#facilitySummary').innerHTML=FACILITIES.map(f=>{const list=base.filter(r=>r.facility===f.code);return `<article class="summary-card" style="--colour:${f.colour}"><span>${f.code} · ${f.name}</span><strong>${list.reduce((n,r)=>n+r.total,0).toLocaleString('en-AU')}</strong><small>${list.length} load${list.length===1?'':'s'}</small></article>`}).join('');
 const dateCount=new Set(rows.map(r=>r.date)).size;$('#recordCount').textContent=`${dateCount} date${dateCount===1?'':'s'} · ${rows.length} of ${base.length} records`;
 renderDateGroups(rows,Boolean(q||filter));dailySummary();$('#emptyState').hidden=rows.length!==0;
 $$('[data-edit]').forEach(b=>b.onclick=()=>edit(+b.dataset.edit));$$('[data-remove]').forEach(b=>b.onclick=()=>askDelete(+b.dataset.remove));$$('[data-edit-date]').forEach(b=>b.onclick=e=>{e.preventDefault();e.stopPropagation();editDate(b.dataset.editDate)});$$('[data-remove-date]').forEach(b=>b.onclick=e=>{e.preventDefault();e.stopPropagation();askDeleteDate(b.dataset.removeDate)});renderAnnualCharts();
}

function editDate(date){
 const dayRows=records.filter(r=>r.date===date).sort((a,b)=>a.time.localeCompare(b.time));
 if(!dayRows.length)return;
 editingId=null;editingDate=date;
 $('#batchDate').value=date;
 $('#entryRows').innerHTML='';
 dayRows.forEach(r=>addRow({...r,isInbound:r.dutyNumber==='INBOUND'}));
 $('#editorTitle').textContent=`Edit all movements for ${fmtDate(date)}`;
 $('#batchState').textContent=`Editing ${dayRows.length} saved movements`;
 $('#saveBatch').textContent='Save entire date';
 $('#cancelEdit').hidden=false;
 $('#formMessage').className='message';
 $('#formMessage').textContent='All movements for this date are loaded. Remove unwanted non-INBOUND rows, add new movements, or change the date. Saving replaces this day as one transaction.';
 $('.batch-editor').scrollIntoView({behavior:'smooth',block:'start'});
}
// Convert supported CSV dates and times before existing strict movement validation.
// ISO dates remain unchanged; Australian dates are interpreted as day/month/year.
function normaliseImportDate(value) {
 const raw=String(value??'').trim();
 const au=raw.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
 if(!au)return raw;
 const [,day,month,year]=au;
 const iso=`${year}-${month.padStart(2,'0')}-${day.padStart(2,'0')}`;
 return validatedDate(iso)?iso:raw;
}
function normaliseImportTime(value) {
 const raw=String(value??'').trim();
 const match=raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
 if(!match)return raw;
 let hour=Number(match[1]);
 const minute=Number(match[2]),second=match[3]===undefined?0:Number(match[3]);
 const period=match[4]?.toUpperCase();
 if(minute>59||second>59)return raw;
 if(period){if(hour<1||hour>12)return raw;hour=hour%12+(period==='PM'?12:0);}
 else if(hour>23)return raw;
 return `${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')}`;
}
function validatedDate(iso){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(iso))return false;
 const date=new Date(iso+'T00:00:00');return !Number.isNaN(date.valueOf())&&date.getFullYear()===Number(iso.slice(0,4))&&date.getMonth()+1===Number(iso.slice(5,7))&&date.getDate()===Number(iso.slice(8,10));
}
// Atomic update of a saved day, including removals and optional change of its date.
function validUld(v){return Number.isSafeInteger(v)&&v>=0&&v<=1000000;}
function checkMove(r){if(!validatedDate(r.date)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time||''))throw Error('Invalid date/time.');if(!validUld(r.direct)||!validUld(r.nonMach))throw Error('Invalid ULD quantity.');if(r.dutyNumber==='INBOUND'){r.time='00:00';r.facility='';r.aggScan=false;}else if(!r.dutyNumber||!FACILITIES.some(f=>f.code===r.facility))throw Error('Invalid duty/facility.');r.total=r.direct+r.nonMach;return r;}
async function insertBatch(rows){const tx=db.transaction([STORE,AUDIT],'readwrite'),store=tx.objectStore(STORE),audit=tx.objectStore(AUDIT);try{const inbound=new Set((await req(store.getAll())).filter(r=>r.dutyNumber==='INBOUND').map(r=>r.date));for(const raw of rows){const row=checkMove({...raw});if(row.dutyNumber==='INBOUND'){if(inbound.has(row.date))throw Error('INBOUND already exists for '+row.date);inbound.add(row.date);}const at=new Date().toISOString(),data={...row,month:row.date.slice(0,7),createdAt:at,updatedAt:at};delete data.id;delete data.isInbound;const id=await req(store.add(data));audit.add({eventAt:at,action:'CREATE',entityId:id,snapshot:{...data,id}});}}catch(e){try{tx.abort()}catch{}throw e;}await done(tx);}
let pendingImport=null;
function preview(rows){const good=[],bad=[],inbound=new Set(records.filter(r=>r.dutyNumber==='INBOUND').map(r=>r.date));rows.forEach((x,i)=>{try{const r=checkMove({...x});if(r.dutyNumber==='INBOUND'){if(inbound.has(r.date))throw Error('Duplicate INBOUND');inbound.add(r.date);}good.push(r);}catch(e){bad.push(`Row ${i+2}: ${e.message}`);}});pendingImport=good;$('#importSummary').textContent=`${good.length} valid, ${bad.length} rejected. Nothing saved yet.`;$('#importIssues').textContent=bad.slice(0,25).join('\n');$('#confirmImport').disabled=!good.length;$('#importDialog').showModal();}
function parseCSV(text){const rows=[];let row=[],field='',q=false;for(let i=0;i<text.length;i++){const x=text[i];if(x==='"'){if(q&&text[i+1]==='"'){field+='"';i++;}else q=!q;}else if(x===','&&!q){row.push(field);field='';}else if((x==='\n'||x==='\r')&&!q){if(x==='\r'&&text[i+1]==='\n')i++;row.push(field);if(row.some(v=>v!==''))rows.push(row);row=[];field='';}else field+=x;}if(q)throw Error('Unclosed quote');row.push(field);if(row.some(v=>v!==''))rows.push(row);return rows;}
async function renderAudit(){const t=db.transaction(AUDIT,'readonly'),rows=await req(t.objectStore(AUDIT).getAll());await done(t);$('#auditBody').innerHTML=rows.sort((a,b)=>String(b.eventAt).localeCompare(String(a.eventAt))).slice(0,100).map(e=>`<tr><td>${esc(e.eventAt?new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Melbourne',dateStyle:'medium',timeStyle:'short'}).format(new Date(e.eventAt)):'—')}</td><td>${esc(e.action)}</td><td>${esc(e.snapshot?.dutyNumber||e.date||'—')}</td></tr>`).join('');}
function dailySummary(){const date=$('#summaryDate').value,rows=records.filter(r=>r.date===date),inbound=rows.filter(r=>r.dutyNumber==='INBOUND'),loads=rows.filter(r=>r.dutyNumber!=='INBOUND'),sum=(a,k)=>a.reduce((n,r)=>n+Number(r[k]||0),0);$('#dailySummary').textContent=`${date}: ${loads.length} truck loads, ${sum(rows,'total')} total ULDs including INBOUND, ${loads.filter(r=>r.aggScan).length} scanned. ${inbound.length===0?'Missing INBOUND.':inbound.length>1?'Multiple INBOUND records.':'INBOUND recorded.'} ${inbound.length===1&&sum(inbound,'total')!==sum(loads,'total')?'INBOUND and facility totals differ; review only.':''}`;$('#facilityComparison').innerHTML=FACILITIES.map(f=>{const a=loads.filter(r=>r.facility===f.code);return `<tr><td>${esc(f.code)}</td><td>${a.length}</td><td>${sum(a,'total')}</td><td>${sum(a,'direct')}</td><td>${sum(a,'nonMach')}</td><td>${a.filter(r=>r.aggScan).length}</td></tr>`}).join('');}
function printDay(){const date=$('#summaryDate').value,w=window.open('','_blank');if(!w){alert('Allow pop-ups.');return;}const rows=records.filter(r=>r.date===date);w.document.write('<!doctype html><html><head><title>Dock report</title></head><body><h1>Dock report '+esc(date)+'</h1><p>'+esc($('#dailySummary').textContent)+'</p><table border="1"><tr><th>Time</th><th>Duty</th><th>Facility</th><th>ULDs</th></tr>'+rows.map(r=>`<tr><td>${esc(r.time)}</td><td>${esc(r.dutyNumber)}</td><td>${esc(r.facility)}</td><td>${r.total}</td></tr>`).join('')+'</table></body></html>');w.document.close();w.focus();w.print();}
async function saveWholeDate(oldDate,newDate,editedRows){
 if(!validatedDate(oldDate)||!validatedDate(newDate))throw Error('Select a valid reporting date.');
 const oldRows=records.filter(r=>r.date===oldDate);
 if(!oldRows.length)throw Error('The selected date no longer exists. Reload and try again.');
 if(!editedRows.length)throw Error('An edited date must retain at least one movement. Use Remove date to delete the whole day.');
 const originalIds=new Set(oldRows.map(r=>r.id));
 const ids=editedRows.map(r=>r.id).filter(id=>id!==undefined);
 if(new Set(ids).size!==ids.length||ids.some(id=>!originalIds.has(id)))throw Error('Invalid movement identifiers in this date.');
 const inbound=editedRows.filter(r=>r.isInbound);
 if(inbound.length>1||newDate!==oldDate&&inbound.length&&records.some(r=>r.date===newDate&&r.dutyNumber==='INBOUND')||oldRows.some(r=>r.dutyNumber==='INBOUND')&&inbound.length!==1)throw Error('Keep the existing required INBOUND movement.');
 if(!editedRows.some(r=>!r.isInbound)&&!inbound.length)throw Error('At least one movement must remain.');
 if(newDate!==oldDate&&records.some(r=>r.date===newDate))throw Error(`The target date ${fmtDate(newDate)} already contains movements; choose an empty date to avoid mixing records.`);
 const time=new Date().toISOString();
 const t=db.transaction([STORE,AUDIT],'readwrite'),store=t.objectStore(STORE),audit=t.objectStore(AUDIT),idsToKeep=new Set(ids);
 oldRows.filter(r=>!idsToKeep.has(r.id)).forEach(r=>{store.delete(r.id);audit.add({eventAt:time,action:'DELETE',entityId:r.id,snapshot:r,source:'DATE_EDIT',date:oldDate});});
 editedRows.forEach(r=>{
  const old=r.id?oldRows.find(x=>x.id===r.id):null;
  const stored={...r,date:newDate,month:newDate.slice(0,7),isInbound:undefined,createdAt:old?.createdAt||time,updatedAt:time,
   dutyNumber:r.isInbound?'INBOUND':r.dutyNumber,facility:r.isInbound?'':r.facility,aggScan:r.isInbound?false:r.aggScan,
   time:r.isInbound?'00:00':r.time,total:r.direct+r.nonMach};
  delete stored.isInbound;if(!old)delete stored.id;
  const request=store.put(stored);
  if(old)audit.add({eventAt:time,action:'UPDATE',entityId:old.id,snapshot:stored,source:'DATE_EDIT',previousDate:oldDate});
  else request.onsuccess=()=>audit.add({eventAt:time,action:'CREATE',entityId:request.result,snapshot:{...stored,id:request.result},source:'DATE_EDIT'});
 });
 audit.add({eventAt:time,action:'DATE_EDIT',previousDate:oldDate,date:newDate,previousCount:oldRows.length,updatedCount:editedRows.length});
 await done(t);
}
async function removeWholeDate(date){
 const dayRows=records.filter(r=>r.date===date);
 if(!dayRows.length)throw Error('This date no longer contains saved movements.');
 const time=new Date().toISOString(),t=db.transaction([STORE,AUDIT],'readwrite'),s=t.objectStore(STORE),a=t.objectStore(AUDIT);
 for(const r of dayRows){s.delete(r.id);a.add({eventAt:time,action:'DELETE',entityId:r.id,snapshot:r,source:'DATE_DELETE',date});}
 a.add({eventAt:time,action:'DATE_DELETE',date,count:dayRows.length});
 await done(t);
}
function askDeleteDate(date){
 if(!validatedDate(date))return;
 const dayRows=records.filter(r=>r.date===date);if(!dayRows.length)return;
 pendingDeleteId=null;pendingDeleteDate=date;
 $('#deleteTitle').textContent='Remove entire reporting date?';
 $('#deleteMessage').textContent=`This will permanently remove all ${dayRows.length} saved movements for ${fmtDate(date)}, including INBOUND if present. This affects the Dock On-Hand totals and Daily Whiteboard. Back up first if needed.`;
 $('#dateDeletePrompt').hidden=false;$('#dateDeleteConfirm').value='';$('#confirmDelete').disabled=true;
 $('#deleteDialog').showModal();
}
function edit(id){const r=records.find(x=>x.id===id);editingDate=null;editingId=id;$('#batchDate').value=r.date;$('#entryRows').innerHTML='';addRow({...r,isInbound:r.dutyNumber==='INBOUND'});$('#editorTitle').textContent='Edit dock movement';$('#batchState').textContent='Editing one movement';$('#saveBatch').textContent='Update movement';$('#cancelEdit').hidden=false;$('.batch-editor').scrollIntoView({behavior:'smooth'})}
function askDelete(id){pendingDeleteDate=null;pendingDeleteId=id;$('#deleteTitle').textContent='Remove dock movement?';$('#dateDeletePrompt').hidden=true;$('#confirmDelete').disabled=false;const r=records.find(x=>x.id===id);$('#deleteMessage').textContent=`Remove ${r.dutyNumber} on ${fmtDate(r.date)}?`;$('#deleteDialog').showModal()}
$('#batchForm').onsubmit=async e=>{
 e.preventDefault();
 const rows=draftRows(),error=validate(rows),date=$('#batchDate').value;
 if(error||!validatedDate(date)){$('#formMessage').className='message error';$('#formMessage').textContent=error||'Select a valid reporting date.';return;}
 try{
  if(editingDate){
   const oldRows=records.filter(r=>r.date===editingDate),removed=oldRows.filter(old=>!rows.some(r=>r.id===old.id));
   if((removed.length||date!==editingDate)&&!confirm(`Save changes to ${fmtDate(editingDate)}?${removed.length?`\n${removed.length} saved movement(s) will be removed.`:''}${date!==editingDate?`\nAll remaining movements will move to ${fmtDate(date)}.`:''}`))return;
   await saveWholeDate(editingDate,date,rows);
   records=await all();$('#reportMonth').value=date.slice(0,7);$('#chartYear').value=date.slice(0,4);render();resetBatch();
   $('#formMessage').className='message success';$('#formMessage').textContent=`Entire reporting day updated: ${rows.length} movements saved for ${fmtDate(date)}.`;
  }else{
   const wasEditing=Boolean(editingId);if(wasEditing){const item=checkMove({...rows[0],date});if(item.dutyNumber==='INBOUND'&&records.some(r=>r.date===date&&r.dutyNumber==='INBOUND'&&r.id!==item.id))throw Error('Duplicate INBOUND.');await put(item);}else await insertBatch(rows.map(r=>({...r,date})));
   records=await all();render();const count=rows.length;resetBatch();
   $('#formMessage').className='message success';renderAudit().catch(console.error);$('#formMessage').textContent=wasEditing?'Movement updated successfully.':`${count} dock movement${count===1?'':'s'} saved for ${fmtDate(date)}.`;
  }
 }catch(err){$('#formMessage').className='message error';$('#formMessage').textContent=`Save failed: ${err.message}`;}
};
$('#addRow').onclick=()=>{if(editingId)return alert('Finish or cancel the current edit before adding more rows.');addRow()};$('#clearBatch').onclick=()=>{resetBatch();$('#formMessage').textContent=''};$('#cancelEdit').onclick=resetBatch;$('#dateDeleteConfirm').addEventListener('input',()=>{$('#confirmDelete').disabled=pendingDeleteDate!==null&&$('#dateDeleteConfirm').value.trim()!=='DELETE';});
$('#deleteDialog').addEventListener('close',()=>{pendingDeleteId=null;pendingDeleteDate=null;$('#dateDeleteConfirm').value='';});
$('#confirmDelete').onclick=async e=>{
 e.preventDefault();
 if(pendingDeleteDate!==null&&$('#dateDeleteConfirm').value.trim()!=='DELETE')return;
 try{
  const deletedDate=pendingDeleteDate;
  if(deletedDate!==null)await removeWholeDate(deletedDate);
  else if(pendingDeleteId!==null)await del(pendingDeleteId);
  else return;
  $('#deleteDialog').close();records=await all();
  if(deletedDate===editingDate)resetBatch();
  render();
 }catch(err){alert(`Remove failed: ${err.message}`);}
};$('#searchInput').oninput=render;$('#dateFrom').onchange=render;$('#dateTo').onchange=render;$('#summaryDate').onchange=dailySummary;$('#printDay').onclick=printDay;$('#refreshAudit').onclick=()=>renderAudit().catch(e=>alert(e.message));$('#facilityFilter').onchange=render;$('#reportMonth').onchange=render;$('#clearFilters').onclick=()=>{$('#searchInput').value='';$('#facilityFilter').value='';$('#dateFrom').value='';$('#dateTo').value='';render()};
function cell(v){return `"${String(v??'').replaceAll('"','""')}"`}$('#exportButton').onclick=()=>{const cols=['date','time','dutyNumber','facility','total','direct','nonMach','aggScan'],csv=[cols,...monthRows().map(r=>cols.map(c=>c==='aggScan'?(r[c]?'YES':'NO'):r[c]))].map(r=>r.map(cell).join(',')).join('\n'),a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download=`CONTROL_Dock_On_Hand_${$('#reportMonth').value}.csv`;a.click();URL.revokeObjectURL(a.href)};
$('#importButton').onclick=()=>$('#importFile').click();$('#importFile').onchange=async e=>{const f=e.target.files?.[0];if(!f)return;try{if(f.size>5000000)throw Error('CSV too large');const m=parseCSV((await f.text()).replace(/^\uFEFF/,'')),head=m.shift(),required=['date','time','dutyNumber','facility','total','direct','nonMach','aggScan'];if(!head||required.some(k=>!head.includes(k)))throw Error('CSV columns missing');const ix=Object.fromEntries(head.map((k,i)=>[k,i]));preview(m.map(v=>({date:normaliseImportDate(v[ix.date]),time:normaliseImportTime(v[ix.time]),dutyNumber:String(v[ix.dutyNumber]||'').toUpperCase(),facility:normaliseFacility(v[ix.facility]),direct:v[ix.direct]===''?NaN:Number(v[ix.direct]),nonMach:v[ix.nonMach]===''?NaN:Number(v[ix.nonMach]),aggScan:normaliseAggregateScan(v[ix.aggScan])})));}catch(err){alert(err.message);}finally{e.target.value='';}};$('#cancelImport').onclick=()=>{$('#importDialog').close();pendingImport=null;};$('#confirmImport').onclick=async()=>{if(!pendingImport)return;$('#confirmImport').disabled=true;try{await insertBatch(pendingImport);records=await all();render();await renderAudit();$('#importDialog').close();pendingImport=null;}catch(e){alert(e.message);}finally{$('#confirmImport').disabled=false;}};
$('#backupButton').onclick=async()=>{const t=db.transaction(AUDIT,'readonly'),audit=await req(t.objectStore(AUDIT).getAll());await done(t);const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify({database:DB_NAME,version:DB_VERSION,records,audit},null,2)],{type:'application/json'}));a.download='CONTROL_Dock_On_Hand_Backup.json';a.click();URL.revokeObjectURL(a.href)};$('#restoreButton').onclick=()=>$('#restoreFile').click();$('#restoreFile').onchange=async e=>{const f=e.target.files?.[0];if(!f)return;try{if(f.size>10000000)throw Error('Backup too large');const b=JSON.parse(await f.text());if(b.database!==DB_NAME||b.version!==DB_VERSION||!Array.isArray(b.records))throw Error('Incompatible backup');preview(b.records.map(x=>{const r=migrateMovement(x);delete r.id;return r;}));}catch(err){alert(err.message);}finally{e.target.value='';}};
(async()=>{clock();setInterval(clock,1000);const today=melbourneDate();$('#batchDate').value=today;$('#reportMonth').value=today.slice(0,7);$('#chartYear').value=today.slice(0,4);$('#summaryDate').value=today;$('#facilityFilter').insertAdjacentHTML('beforeend',options());db=await openDb();records=(await all()).map(migrateMovement);addRow({isInbound:true,time:'00:00',dutyNumber:'INBOUND'});render();await renderAudit()})().catch(err=>alert(`Dock On-Hand storage failed: ${err.message}`));
