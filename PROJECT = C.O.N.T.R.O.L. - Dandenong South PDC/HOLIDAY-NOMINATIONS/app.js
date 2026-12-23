'use strict';
const DB='CONTROL_HolidayNominations_DB', STORES=['staff','nominations','settings','audit','blackouts','holidays'];
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let db,people=[],requests=[],settings=null,weeks=[],blackouts=[],holidays=[],suggestions=[], dialogCallback=null;
const request=r=>new Promise((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
const done=t=>new Promise((resolve,reject)=>{t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error);});
function openDb(){return new Promise((resolve,reject)=>{const q=indexedDB.open(DB,3);q.onupgradeneeded=()=>{for(const x of STORES)if(!q.result.objectStoreNames.contains(x))q.result.createObjectStore(x,{keyPath:'id',autoIncrement:true});};q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);q.onblocked=()=>reject(Error('Close other holiday tabs and reload.'));});}
async function getAll(store){const t=db.transaction(store,'readonly'),data=await request(t.objectStore(store).getAll());await done(t);return data;}
async function put(store,row){const tx=db.transaction([store,'audit'],'readwrite'),s=tx.objectStore(store),old=row.id?await request(s.get(row.id)):null,now=new Date().toISOString(),x={...row,createdAt:old?.createdAt||now,updatedAt:now};if(!old)delete x.id;const id=await request(s.put(x));tx.objectStore('audit').add({action:old?'UPDATE':'CREATE',at:now,store,entityId:id,before:old||null,after:{...x,id}});await done(tx);return id;}
async function del(store,id){const tx=db.transaction([store,'audit'],'readwrite'),s=tx.objectStore(store),old=await request(s.get(id));if(!old){tx.abort();throw Error('Record not found');}s.delete(id);tx.objectStore('audit').add({action:'DELETE',at:new Date().toISOString(),store,entityId:id,before:old});await done(tx);}
async function reload(){[people,requests]=await Promise.all([getAll('staff'),getAll('nominations')]);settings=(await getAll('settings'))[0]||null;blackouts=await getAll('blackouts');holidays=await getAll('holidays');suggestions=[];$('#applySuggestions').disabled=true;renderAll();}
function message(id,text,bad=false){const e=$('#'+id);e.textContent=text;e.className='message'+(bad?' error':'');}
function confirmAction(title,text,fn){$('#dialogTitle').textContent=title;$('#dialogText').textContent=text;dialogCallback=fn;$('#confirmDialog').showModal();}
function dateStr(d){const v=new Date(d);return `${v.getUTCFullYear()}-${String(v.getUTCMonth()+1).padStart(2,'0')}-${String(v.getUTCDate()).padStart(2,'0')}`;}
function toDate(s){return new Date(s+'T00:00:00Z');}
function addDays(date,days){const d=toDate(date);d.setUTCDate(d.getUTCDate()+days);return dateStr(d);}
function startMonday(s){const d=toDate(s);return addDays(s,-(d.getUTCDay()+6)%7);}
function isWeekday(s){const d=toDate(s).getUTCDay();return d!==0&&d!==6;}
function weekdays(a,b){if(!a||!b||a>b)return [];const out=[];let d=a;while(d<=b){if(isWeekday(d))out.push(d);if(out.length>8000)break;d=addDays(d,1);}return out;}
function weekBlocks(y){
 const jan=`${y}-01-01`,mon=startMonday(jan),first=mon<jan?addDays(mon,7):mon,end=`${y}-12-31`,a=[];
 // Block 0 preserves early-January weekdays without renumbering historical blocks.
 if(mon<jan)a.push({number:0,start:mon,end:addDays(mon,4)});
 let d=first,n=1;while(d<=end){a.push({number:n++,start:d,end:addDays(d,4)});d=addDays(d,7);}return a;
}
function au(s){return s?toDate(s).toLocaleDateString('en-AU',{timeZone:'UTC'}):'—';}
function staffName(id){return people.find(p=>p.id===+id)?.name||`Staff #${id}`;}
function staffApsId(id){return people.find(p=>p.id===+id)?.apsId||"";}
function activePeople(){return people.filter(p=>!p.archived);}
function selectedWeekNumbers(r){return r.type==='AL'?r.alBlocks:r.selectedBlocks;}
function requestYear(r){return Number(r.type==='AL'?r.alYear||r.blockYear||r.start?.slice(0,4):r.blockYear||r.start?.slice(0,4));}
function leaveDates(r){
 const nums=selectedWeekNumbers(r);
 if(Array.isArray(nums)){
  const all=weekBlocks(requestYear(r));
  return [...new Set(nums.flatMap(n=>{const w=all.find(x=>x.number===Number(n));return w?weekdays(w.start,w.end):[];}))].sort();
 }
 return weekdays(r.start,r.end); // Legacy date-based records remain unchanged.
}
function countDays(r,year){if(Array.isArray(selectedWeekNumbers(r))&&requestYear(r)===Number(year))return leaveDates(r).length;return leaveDates(r).filter(d=>d.slice(0,4)===String(year)).length;}
function leaveDaysLabel(r){const amount=leaveDates(r).length;return `${amount} (${(amount/5).toFixed(1)} wk)`;}
function leaveRangeLabel(r){const nums=selectedWeekNumbers(r);return Array.isArray(nums)?nums.length?`Selected blocks ${nums.join(', ')} (${requestYear(r)})`:`No weeks selected (${requestYear(r)})`:`${au(r.start)} to ${au(r.end)}`;}
function duplicateAlPreference(candidate,originalId=null){const year=requestYear(candidate);return candidate.type==='AL'&&requests.some(r=>r.type==='AL'&&r.staffId===candidate.staffId&&Number(r.rank)===Number(candidate.rank)&&requestYear(r)===year&&r.id!==originalId);}
const DEFAULT_LEAVE_LIMITS={AL:4,LSL:8,'48/52':4};
function leaveLimit(type,config=settings){
 const value=Number(config?.leaveLimits?.[type]);
 return Number.isInteger(value)&&value>=1&&value<=53?value:DEFAULT_LEAVE_LIMITS[type];
}
function maxLeaveDays(type,config=settings){return leaveLimit(type,config)*5;}
function selectedFormWeeks(){return $$('.week-choice select').map(x=>x.value).filter(Boolean).map(Number);}
function populateAlWeeks(){
 const type=$('#nomType').value,limit=leaveLimit(type),year=Number($('#year').value),blocks=weekBlocks(year);
 const previous=$$('.week-choice select').map(x=>x.value);
 const holder=$('#weekSelectionFields');
 holder.innerHTML=Array.from({length:limit},(_,i)=>`<label class="week-choice" data-week-slot="${i+1}">Week selection ${i+1}<select id="alWeek${i+1}" class="al-week" aria-label="Leave week selection ${i+1}"><option value="">Choose a block${type==='AL'?'':' (optional)'}</option>${blocks.map(w=>`<option value="${w.number}">Block ${w.number}: ${au(w.start)} to ${au(w.end)}</option>`).join('')}</select></label>`).join('');
 for(let i=0;i<limit;i++)if(blocks.some(w=>String(w.number)===previous[i]))$('#alWeek'+(i+1)).value=previous[i];
}
function toggleLeaveFields(){
 const type=$('#nomType').value,limit=leaveLimit(type);
 $('#alWeeksPanel').hidden=false;
 $('#weekPanelTitle').textContent=type==='AL'?`Annual Leave: ${limit} weekly blocks`:type==='LSL'?`Long-Service Leave: up to ${limit} weekly blocks`:`Purchased Leave (48/52): up to ${limit} weekly blocks`;
 $('#weekPanelHint').textContent=type==='AL'?`All ${limit} different weeks are required.`:`Choose up to ${limit} different weeks. All selections are optional, but at least one week is needed for approval.`;
 populateAlWeeks();
 $('#nomStart').required=false;$('#nomEnd').required=false;
}
function enteredBlocks(type){return Array.from({length:leaveLimit(type)},(_,i)=>$('#alWeek'+(i+1)).value).filter(v=>v!=='').map(Number);}
function enteredAlBlocks(){return enteredBlocks('AL');}
let activeLeaveFilters=new Set();
function filteredLeave(list){return activeLeaveFilters.size?list.filter(r=>activeLeaveFilters.has(r.type)):list;}
function updateLeaveFilterButtons(){$$('[data-leave-filter]').forEach(b=>b.setAttribute('aria-pressed',String(activeLeaveFilters.has(b.dataset.leaveFilter))));}
function toggleLeaveFilter(type){if(activeLeaveFilters.has(type))activeLeaveFilters.delete(type);else activeLeaveFilters.add(type);updateLeaveFilterButtons();renderTimeline();renderWeekList();}
function blackoutOn(day){return blackouts.find(b=>b.start<=day&&day<=b.end);}
function blackoutConflict(r){const blocked=leaveDates(r).find(day=>blackoutOn(day));return blocked?`Peak blackout zone (${blackoutOn(blocked).name}) applies on ${au(blocked)}. No leave nominations are permitted in this period.`:'';}
function blackoutWeeks(w){return blackouts.some(b=>weekdays(w.start,w.end).some(d=>b.start<=d&&d<=b.end));}
function blackoutApproved(b){return approved().filter(r=>leaveDates(r).some(d=>d>=b.start&&d<=b.end));}
function renderBlackouts(){
 $('#blackoutResults').innerHTML=blackouts.slice().sort((a,b)=>a.start.localeCompare(b.start)).map(b=>`<tr><td>${esc(b.name)}</td><td>${au(b.start)}</td><td>${au(b.end)}</td><td><span class="${blackoutApproved(b).length?'blackout-alert':''}">${blackoutApproved(b).length} existing approval(s) overlap</span></td><td><button type="button" data-blackoutedit="${b.id}">Edit</button> <button type="button" data-blackoutdelete="${b.id}">Remove</button></td></tr>`).join('')||'<tr><td colspan="5">No blackout periods entered.</td></tr>';
 $$('[data-blackoutedit]').forEach(el=>el.onclick=()=>{const b=blackouts.find(x=>x.id===+el.dataset.blackoutedit);if(!b)return;$('#blackoutId').value=b.id;$('#blackoutName').value=b.name;$('#blackoutStart').value=b.start;$('#blackoutEnd').value=b.end;});
 $$('[data-blackoutdelete]').forEach(el=>el.onclick=()=>{const b=blackouts.find(x=>x.id===+el.dataset.blackoutdelete);confirmAction('Remove blackout zone',`Remove ${b.name} (${au(b.start)} to ${au(b.end)})?`,async()=>{await del('blackouts',b.id);await reload();});});
}
function resetBlackout(){$('#blackoutForm').reset();$('#blackoutId').value='';message('blackoutMessage','');}
function capFor(){if(!settings)return null;const n=activePeople().length;return n<settings.minAvailable?settings.maxAway:Math.max(0,Math.min(settings.maxAway,n-settings.minAvailable));}
function availabilityError(candidate,chosen,ignoreId=null){
 const other=chosen.filter(r=>r.id!==ignoreId),dates=leaveDates(candidate),cap=capFor();
 if(cap===null)return 'Set staffing capacity before approving.';
 const coverage=dayMap(other);
 for(const d of dates){
  const away=new Set(coverage.get(d)||[]);away.add(candidate.staffId);
  if(away.size>cap)return `No available leave capacity on ${au(d)} (maximum ${cap} away).`;
 }
 return '';
}
function preferenceFamily(r){return `${r.staffId}:${r.type}:${requestYear(r)}`;}
function alternativeApproved(candidate,chosen,ignoreId=null){return chosen.some(r=>r.id!==ignoreId&&r.type==='AL'&&candidate.type==='AL'&&preferenceFamily(r)===preferenceFamily(candidate)&&r.rank!==candidate.rank);}

function approved(except=null){return requests.filter(r=>r.status==='Approved'&&r.id!==except);}
function dayMap(list){const map=new Map();for(const r of list){for(const d of leaveDates(r)){if(!map.has(d))map.set(d,new Set());map.get(d).add(r.staffId);}}return map;}
function conflict(candidate,chosen,ignoreId=null){
 const person=people.find(x=>x.id===candidate.staffId);if(!person||person.archived)return 'Staff member is not active.';
 const yr=requestYear(candidate);
 if(!leaveDates(candidate).length)return 'Select at least one week before approving this request.';
 if(!Array.isArray(selectedWeekNumbers(candidate))&&candidate.type!=='AL'&&Number(candidate.end.slice(0,4))!==yr)return 'Split requests crossing calendar years into separate nominations.';
 const blackoutError=blackoutConflict(candidate);if(blackoutError)return blackoutError;
 if(duplicateAlPreference(candidate,ignoreId))return `Preference #${candidate.rank} is already entered for ${staffName(candidate.staffId)} (Annual Leave).`;
 if(alternativeApproved(candidate,chosen,ignoreId))return 'Another annual-leave preference is already approved for this staff member and year.';
   const limit=maxLeaveDays(candidate.type);
 const used=chosen.filter(x=>x.staffId===candidate.staffId&&x.type===candidate.type&&x.id!==ignoreId).reduce((total,r)=>total+countDays(r,yr),0);
 const days=leaveDates(candidate).length;
 if(used+days>limit)return `Exceeds ${candidate.type} ${limit}-weekday planning cap (${used}+${days}).`;
 const candidateDates=leaveDates(candidate), allOther=chosen.filter(r=>r.staffId===candidate.staffId&&r.id!==ignoreId);
 for(const other of allOther){const otherDays=new Set(leaveDates(other));if(candidateDates.some(d=>otherDays.has(d)))return 'Overlaps another approved leave day for this staff member.';}
 return availabilityError(candidate,chosen,ignoreId);
}
function blocksOf(r){const days=new Set(leaveDates(r));return weeks.filter(w=>weekdays(w.start,w.end).some(d=>days.has(d))).map(w=>w.number);}
function setPage(page){$$('.page').forEach(e=>e.classList.toggle('active',e.id===page));$$('[data-page]').forEach(e=>e.classList.toggle('active',e.dataset.page===page));}
function refreshStaffSelect(){const old=$('#nomStaff').value;$('#nomStaff').innerHTML='<option value="">Choose staff member</option>'+activePeople().sort((a,b)=>a.name.localeCompare(b.name)).map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('');if(activePeople().some(p=>String(p.id)===old))$('#nomStaff').value=old;}
function renderAll(){const y=+$('#year').value;weeks=weekBlocks(y);const act=activePeople().length,app=approved(),coverage=dayMap(app),cap=capFor();$('#staffCount').textContent=act;$('#pendingCount').textContent=yearRequests().filter(r=>r.status==='Pending').length;$('#approvedCount').textContent=yearRequests().filter(r=>r.status==='Approved').length;
 let at=0,over=0;for(const w of weeks){const counts=weekdays(w.start,w.end).map(d=>coverage.get(d)?.size||0);if(counts.some(n=>cap!==null&&n===cap))at++;if(counts.some(n=>cap!==null&&n>cap))over++;}$('#capacityCount').textContent=cap===null?'—':at;$('#overCount').textContent=cap===null?'—':over;
 refreshStaffSelect();renderPeople();renderNominations();renderBlackouts();renderTimeline();renderWeekList();renderEnhancements();for(const [type,id] of [['AL','limitAL'],['LSL','limitLSL'],['48/52','limitPL']])$('#'+id).value=leaveLimit(type);if(settings){$('#maxAway').value=settings.maxAway;$('#minAvailable').value=settings.minAvailable;}else{$('#maxAway').value='';$('#minAvailable').value='';}}
function renderPeople(){$('#staffResults').innerHTML=people.sort((a,b)=>a.name.localeCompare(b.name)).map(p=>`<tr><td>${esc(p.name)}</td><td>${esc(p.apsId||'Not provided')}</td><td>${esc(p.team||'—')}</td><td>${p.archived?'Archived':'Active'}</td><td><button type="button" data-personedit="${p.id}">Edit</button> <button type="button" data-personarchive="${p.id}">${p.archived?'Restore':'Archive'}</button> <button type="button" class="danger-outline" data-persondelete="${p.id}" title="Permanently delete staff record">Permanently Delete</button></td></tr>`).join('');$$('[data-personedit]').forEach(b=>b.onclick=()=>{const p=people.find(x=>x.id===+b.dataset.personedit);$('#staffId').value=p.id;$('#staffName').value=p.name;$('#staffApsId').value=p.apsId||'';$('#staffTeam').value=p.team||'';setPage('people');});$$('[data-personarchive]').forEach(b=>b.onclick=async()=>{const p=people.find(x=>x.id===+b.dataset.personarchive);if(!p.archived&&approved().some(r=>r.staffId===p.id))return message('staffMessage','Cannot archive staff with approved future/planning leave; resolve that leave first.',true);confirmAction('Change staff status',`${p.archived?'Restore':'Archive'} ${p.name}?`,async()=>{await put('staff',{...p,archived:!p.archived});await reload();});});
 $$('[data-persondelete]').forEach(b=>b.onclick=()=>{
  const p=people.find(x=>x.id===Number(b.dataset.persondelete));if(!p)return;
  const linked=requests.filter(r=>r.staffId===p.id);
  if(linked.length){
   message('staffMessage',`${p.name} has ${linked.length} linked holiday nomination(s). Remove or resolve those nominations before permanently deleting the staff record.`,true);
   return;
  }
  confirmAction('Permanently delete staff member',`Permanently delete ${p.name} from the Staff Register? This cannot be undone through Restore. Make a backup first if you may need this record again.`,async()=>{
   // Recheck the database before deletion to prevent orphaned nominations.
   const live=(await getAll('nominations')).filter(r=>r.staffId===p.id);
   if(live.length)throw Error('Deletion cancelled: holiday nominations still reference this staff member.');
   await del('staff',p.id);
   if(Number($('#staffId').value)===p.id)resetStaff();
   await reload();message('staffMessage',`${p.name} permanently removed from the staff register.`);
  });
 });}
function resetStaff(){$('#staffForm').reset();$('#staffId').value='';message('staffMessage','');}
function resetNom(){$('#nominationForm').reset();$('#nominationId').value='';$('#editState').textContent='New nomination';toggleLeaveFields();for(const el of $$('.week-choice select'))el.value='';message('nomMessage','');}
function renderNominations(){let items=yearRequests().filter(r=>!$('#nomFilter').value||r.status===$('#nomFilter').value).sort((a,b)=>a.start.localeCompare(b.start)||a.rank-b.rank);$('#nomResults').innerHTML=items.map(r=>`<tr><td>${esc(staffName(r.staffId))}</td><td>#${r.rank}</td><td>${esc(r.type)}</td><td>${leaveRangeLabel(r)} ${blackoutConflict(r)?'<span class="peak-tag">BLACKOUT</span>':''}</td><td>${leaveDaysLabel(r)}</td><td>${blocksOf(r).join(', ')||'—'}</td><td><span class="badge ${r.status}">${r.status}</span></td><td>${esc(r.notes||'')}</td><td><button type="button" data-nedit="${r.id}">Edit</button> ${r.status!=='Approved'?`<button type="button" data-approve="${r.id}">Approve</button>`:''} ${r.status!=='Declined'?`<button type="button" data-decline="${r.id}">Decline</button>`:''} <button type="button" data-ndelete="${r.id}">Remove</button></td></tr>`).join('');
 $$('[data-nedit]').forEach(b=>b.onclick=()=>{const r=requests.find(x=>x.id===+b.dataset.nedit);$('#nominationId').value=r.id;$('#nomStaff').innerHTML='<option value="">Choose staff member</option>'+people.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('');$('#nomStaff').value=r.staffId;$('#nomType').value=r.type;$('#nomRank').value=r.rank;$('#nomStart').value=r.start;$('#nomEnd').value=r.end;$('#nomNotes').value=r.notes||'';toggleLeaveFields();for(const el of $$('.week-choice select'))el.value='';const saved=selectedWeekNumbers(r);
 if(Array.isArray(saved)){saved.forEach((n,i)=>{if(i<leaveLimit(r.type))$('#alWeek'+(i+1)).value=String(n);});if(saved.length>leaveLimit(r.type))message('nomMessage','This older nomination has more weeks than the current limit. Review all selections before saving.',true);}
 else if(r.type!=='AL'){
  const matching=weekBlocks(requestYear(r)).filter(w=>leaveDates(r).some(d=>d>=w.start&&d<=w.end));
  matching.slice(0,leaveLimit(r.type)).forEach((w,i)=>$('#alWeek'+(i+1)).value=String(w.number));
  message('nomMessage','This older request used exact dates. Saving it will change the dates to the full weeks selected above. Review before saving.',true);
 }$('#editState').textContent='Editing '+r.status+' request';setPage('nominations');$('#nominationForm').scrollIntoView({behavior:'smooth'});});
 $$('[data-approve]').forEach(b=>b.onclick=async()=>{const r=requests.find(x=>x.id===+b.dataset.approve);const err=conflict(r,approved(),r.id);if(err)return message('nomMessage','Approval blocked: '+err,true);confirmAction('Approve nominated leave',`Approve ${staffName(r.staffId)}: ${leaveRangeLabel(r)}?`,async()=>{await put('nominations',{...r,status:'Approved'});await reload();});});
 $$('[data-decline]').forEach(b=>b.onclick=()=>{const r=requests.find(x=>x.id===+b.dataset.decline);confirmAction('Decline nominated leave',`Decline the recorded preference for ${staffName(r.staffId)}?`,async()=>{await put('nominations',{...r,status:'Declined'});await reload();});});
 $$('[data-ndelete]').forEach(b=>b.onclick=()=>{const r=requests.find(x=>x.id===+b.dataset.ndelete);confirmAction('Remove nomination',`Remove the ${r.type} nomination for ${staffName(r.staffId)}?`,async()=>{await del('nominations',r.id);await reload();});});}
// Public holidays belong to the Monday-Sunday calendar week, including weekends.
// The leave grid itself remains Monday-Friday and its staffing counts are unchanged.
function holidaysInBlock(w){
 const sunday=addDays(w.start,6);
 return holidays.filter(h=>h.date>=w.start&&h.date<=sunday).sort((a,b)=>a.date.localeCompare(b.date));
}
function renderSelectedHolidays(){
 const w=weeks.find(x=>String(x.number)===$('#weekSelect').value);
 if(!w)return;
 const list=holidaysInBlock(w);
 $('#holidayWeekHeading').textContent=`Public holidays in Block ${w.number} (${au(w.start)} to ${au(addDays(w.start,6))})`;
 $('#selectedHolidayDetails').innerHTML=list.length?list.map(h=>`<tr><td>${esc(au(h.date))}</td><td>${esc(h.name)}</td></tr>`).join(''):'<tr><td colspan="2">No public holidays recorded for this block.</td></tr>';
}
// Print a simple one-row-per-person-per-block roster, independent of visual leave filters.
function printRosterRows(year){
 const schedule=weekBlocks(Number(year));
 const confirmed=approved();
 const rows=[];
 for(const w of schedule){
  const staffIds=new Set();
  for(const r of confirmed){
   if(leaveDates(r).some(d=>d>=w.start&&d<=w.end))staffIds.add(r.staffId);
  }
  for(const id of staffIds)rows.push({block:w.number,start:w.start,end:w.end,name:staffName(id)});
 }
 return rows.sort((a,b)=>a.block-b.block||a.name.localeCompare(b.name));
}
function renderPrintRoster(){
 const year=Number($('#year').value);
 $('#printRosterYear').textContent=`Planning year ${year}`;
 const rows=printRosterRows(year);
 $('#printRosterBody').innerHTML=rows.length?rows.map(r=>`<tr><td>Block ${r.block}</td><td>${esc(au(r.start))}</td><td>${esc(au(r.end))}</td><td>${esc(r.name)}</td></tr>`).join(''):'<tr><td colspan="4">No approved leave recorded for this planning year.</td></tr>';
}
function renderTimeline(){const active=activePeople().sort((a,b)=>a.name.localeCompare(b.name)),capture=filteredLeave(approved()),covered=dayMap(capture),cap=capFor(),selected=$('#weekSelect').value;let html='<thead><tr><th class="headerperson">STAFF / BLOCK</th>'+weeks.map(w=>`<th class="weekhead ${blackoutWeeks(w)?'blackout-week':''}" title="${blackoutWeeks(w)?'Peak blackout applies; ':''}Select block ${w.number}" data-weektop="${w.number}">Block ${w.number}<small>${au(w.start)}<br>${au(w.end)}</small></th>`).join('')+'</tr></thead><tbody>';
 for(const p of active){html+=`<tr><th class="person">${esc(p.name)}</th>`;for(const w of weeks){const matching=capture.filter(r=>r.staffId===p.id&&leaveDates(r).some(d=>d>=w.start&&d<=w.end));const types=[...new Set(matching.map(r=>r.type))];const cls=(types.length>1?'multi':types[0]==='AL'?'on-al':types[0]==='LSL'?'on-lsl':types[0]?'on-pl':'')+(blackoutWeeks(w)?' blackout-cell':'');const title=matching.map(r=>r.type+': '+leaveRangeLabel(r)).join('; ');html+=`<td class="${cls}" title="${esc(title)}" data-weekcell="${w.number}">${types.join('+')||(blackoutWeeks(w)?(weekdays(w.start,w.end).every(d=>!!blackoutOn(d))?'BLACKOUT':'PARTIAL PEAK'):'')}</td>`;}html+='</tr>';}
 html+='<tr class="holiday-row"><th class="person">PUBLIC HOLIDAYS</th>';
 for(const w of weeks){
  const dates=holidaysInBlock(w);
  const tip=dates.map(h=>`${au(h.date)}: ${h.name}`).join('; ');
  html+=`<td class="holiday-cell ${dates.length?'has-holiday':''}" data-holiday-week="${w.number}" title="${esc(tip||'No public holidays recorded')}">${dates.length?`${dates.length} PH`: '—'}</td>`;
 }
 html+='</tr>';
 html+='<tr class="countrow"><th class="person">STAFF ON LEAVE (PEAK)</th>';for(const w of weeks){const counts=weekdays(w.start,w.end).map(d=>covered.get(d)?.size||0),peak=Math.max(0,...counts);html+=`<td class="${cap===null?'':peak>cap?'over':peak===cap?'maxed':''}" title="Maximum staff leave count on a single weekday">${peak}${cap===null?' / ?':''}</td>`;}html+='</tr></tbody>';$('#timelineTable').innerHTML=html;
 $('#weekSelect').innerHTML=weeks.map(w=>`<option value="${w.number}">Block ${w.number}: ${au(w.start)} – ${au(w.end)}</option>`).join('');$('#weekSelect').value=selected&&weeks.some(w=>w.number===+selected)?selected:'1';$$('[data-weektop]').forEach(el=>el.onclick=()=>{$('#weekSelect').value=el.dataset.weektop;renderWeekList();});
 $$('[data-holiday-week]').forEach(el=>el.onclick=()=>{$('#weekSelect').value=el.dataset.holidayWeek;renderWeekList();});}
function renderWeekList(){const num=+$('#weekSelect').value,w=weeks.find(x=>x.number===num);if(!w)return;const view=$('#leaveView').value;const rows=filteredLeave(requests).filter(r=>(r.status==='Approved'||view==='all'&&r.status==='Pending')&&leaveDates(r).some(d=>d>=w.start&&d<=w.end)).sort((a,b)=>staffName(a.staffId).localeCompare(staffName(b.staffId)));$('#weeklyList').innerHTML=rows.map(r=>`<tr><td>${esc(staffName(r.staffId))}</td><td>${esc(r.type)}</td><td>${blocksOf(r).join(', ')||'—'}</td><td>${leaveRangeLabel(r)}</td><td>${leaveDates(r).length} / ${(leaveDates(r).length/5).toFixed(1)}</td><td><span class="badge ${r.status}">${r.status}</span></td><td>${esc(r.notes||'—')}</td></tr>`).join('')||'<tr><td colspan="7">No matching leave for this block.</td></tr>';$('#weekMessage').textContent=`Block ${num} · ${au(w.start)} to ${au(w.end)} · ${rows.length} matching nomination(s) (not necessarily all leave on the same day)`;renderSelectedHolidays();}
function generateSuggestions(){const pend=requests.filter(r=>r.status==='Pending'&&(requestYear(r)===Number($('#year').value))),picked=[...approved()],allocated=new Map();for(const r of picked)allocated.set(r.staffId,(allocated.get(r.staffId)||0)+countDays(r,+$('#year').value));
 const queue=[...pend].sort((a,b)=>a.rank-b.rank||(allocated.get(a.staffId)||0)-(allocated.get(b.staffId)||0)||a.start.localeCompare(b.start)||a.id-b.id);const results=[];for(const r of queue){const err=conflict(r,picked,r.id);if(!err){picked.push(r);allocated.set(r.staffId,(allocated.get(r.staffId)||0)+leaveDates(r).length);}results.push({r,eligible:!err,reason:err||'Within individual cap, no overlap and weekday coverage limit.'});}
 suggestions=results;$('#suggestionsBody').innerHTML=results.map(s=>`<tr><td>${esc(staffName(s.r.staffId))} · #${s.r.rank} · ${s.r.type}</td><td>${esc(leaveRangeLabel(s.r))}</td><td><span class="badge ${s.eligible?'Approved':'Pending'}">${s.eligible?'Recommend':'Not accommodated'}</span></td><td>${esc(s.reason)}</td></tr>`).join('');const count=results.filter(x=>x.eligible).length;$('#applySuggestions').disabled=!count;message('optimiseMessage',`${count} of ${results.length} pending preferences recommended. Advisory greedy allocation, not a globally optimal or contract-approved roster.`);}
function download(name,text,mime){const a=document.createElement('a'),u=URL.createObjectURL(new Blob([text],{type:mime}));a.href=u;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(u),2500);}
function csv(x){const v=String(x??'');const safe=/^[=+@\-\t\r]/.test(v)?'\''+v:v;return '"'+safe.replace(/"/g,'""')+'"';}
function clock(){const d=new Date();$('#clock').textContent=new Intl.DateTimeFormat('en-AU',{timeZone:'Australia/Melbourne',dateStyle:'full',timeStyle:'short'}).format(d);}
function wire(){
 $$('[data-page]').forEach(b=>b.onclick=()=>setPage(b.dataset.page));$('#year').onchange=()=>{let y=+$('#year').value;if(y<2020||y>2100){$('#year').value=new Date().getFullYear();}renderAll();populateAlWeeks();};$('#weekSelect').onchange=renderWeekList;$('#leaveView').onchange=renderWeekList;$('#nomFilter').onchange=renderNominations;
 $('#dialogCancel').onclick=()=>{$('#confirmDialog').close();dialogCallback=null;};$('#dialogConfirm').onclick=async()=>{const f=dialogCallback;dialogCallback=null;$('#confirmDialog').close();if(f)try{await f();}catch(e){alert(e.message);}};
 $('#clearStaff').onclick=resetStaff;$('#staffForm').onsubmit=async e=>{e.preventDefault();const id=+$('#staffId').value,name=$('#staffName').value.trim(),apsId=$('#staffApsId').value.trim(),team=$('#staffTeam').value.trim();if(people.some(p=>p.id!==id&&p.apsId&&p.apsId.toLowerCase()===apsId.toLowerCase()))return message('staffMessage','This APS ID is already assigned to another staff member.',true);if(people.some(p=>p.id!==id&&p.name.toLowerCase()===name.toLowerCase()))return message('staffMessage','Staff name already exists.',true);await put('staff',{...(id?people.find(p=>p.id===id):{}),name,apsId,team,archived:id?people.find(p=>p.id===id).archived:false});resetStaff();await reload();message('staffMessage','Staff member saved.');};
 $('#clearBlackout').onclick=resetBlackout;
 $('#blackoutForm').onsubmit=async e=>{e.preventDefault();const id=+$('#blackoutId').value;const name=$('#blackoutName').value.trim(),start=$('#blackoutStart').value,end=$('#blackoutEnd').value;
 if(!name||!start||!end||end<start)return message('blackoutMessage','Enter a valid blackout name and date range.',true);
 const proposed={name,start,end},old=blackouts.find(b=>b.id===id);
 const overlapping=approved().filter(r=>leaveDates(r).some(d=>d>=start&&d<=end));
 const save=async()=>{await put('blackouts',{...(old||{}),...proposed});resetBlackout();await reload();message('blackoutMessage',`Blackout saved.${overlapping.length?' '+overlapping.length+' existing approved request(s) require management review.':''}`,!!overlapping.length);};
 if(overlapping.length)return confirmAction('Existing approvals overlap blackout',`${overlapping.length} already-approved nomination(s) intersect this period. They will remain unchanged and flagged for review. Save anyway?`,save);
 await save();};
 $$('[data-leave-filter]').forEach(b=>b.onclick=()=>toggleLeaveFilter(b.dataset.leaveFilter));updateLeaveFilterButtons();$('#nomType').onchange=()=>{toggleLeaveFields();for(const el of $$('.week-choice select'))el.value='';};$('#clearNom').onclick=resetNom;$('#nominationForm').onsubmit=async e=>{
 e.preventDefault();
 const id=+$('#nominationId').value,type=$('#nomType').value,staffId=+$('#nomStaff').value;
 const r={staffId,type,rank:+$('#nomRank').value,start:$('#nomStart').value,end:$('#nomEnd').value,notes:$('#nomNotes').value.trim(),status:id?requests.find(x=>x.id===id).status:'Pending'};
 if(!people.some(p=>p.id===staffId))return message('nomMessage','Select a registered staff member.',true);
   const blocks=enteredBlocks(type),year=Number($('#year').value),available=weekBlocks(year);
   if(blocks.some(n=>!available.some(w=>w.number===n)))return message('nomMessage','Choose valid week blocks.',true);
   if(new Set(blocks).size!==blocks.length)return message('nomMessage','Choose different blocks; a week cannot be selected twice.',true);
   if(type==='AL'&&blocks.length!==leaveLimit('AL'))return message('nomMessage',`Annual Leave requires all ${leaveLimit('AL')} different week selections.`,true);
   if(type==='AL'){r.alBlocks=blocks;r.alYear=year;}
   else{r.selectedBlocks=blocks;r.blockYear=year;}
   const selected=available.filter(w=>blocks.includes(w.number)).sort((a,b)=>a.start.localeCompare(b.start));
   r.start=selected.length?selected[0].start:'';
   r.end=selected.length?selected[selected.length-1].end:'';
   if(type==='AL'&&duplicateAlPreference(r,id||null))return message('nomMessage',`Annual Leave preference #${r.rank} already exists for ${staffName(staffId)}. Edit the existing preference instead.`,true);
   if(!blocks.length&&r.status==='Approved')return message('nomMessage','An approved request must have at least one selected week.',true);
 const breach=blackoutConflict(r);if(breach)return message('nomMessage','Cannot save: '+breach,true);
 const days=leaveDates(r).length;
 if(days>maxLeaveDays(type))return message('nomMessage','Requested leave exceeds the per-request planning cap.',true);
 if(r.status==='Approved'){
  const err=conflict({...r,id},approved(),id);
  if(err)return message('nomMessage','Editing this approval would violate coverage: '+err,true);
 }
 await put('nominations',{...(id?{id}:{}),...r});resetNom();await reload();message('nomMessage','Nomination saved.');
};
 $('#settingsForm').onsubmit=async e=>{e.preventDefault();const maxAway=+$('#maxAway').value,minAvailable=+$('#minAvailable').value;if(!Number.isInteger(maxAway)||!Number.isInteger(minAvailable)||maxAway<0||minAvailable<0)return message('settingsMessage','Enter valid non-negative integers.',true);const n=activePeople().length;
 const leaveLimits={AL:Number($('#limitAL').value),LSL:Number($('#limitLSL').value),'48/52':Number($('#limitPL').value)};
 if(Object.values(leaveLimits).some(n=>!Number.isInteger(n)||n<1||n>53))return message('settingsMessage','Enter whole-week limits between 1 and 53.',true);
 if(leaveLimits.AL>weekBlocks(Number($('#year').value)).length)return message('settingsMessage','Annual Leave limit exceeds the available weekly blocks for this planning year.',true);
 const approvedOver=approved().find(r=>leaveDates(r).length>leaveLimits[r.type]*5);
 if(approvedOver)return message('settingsMessage',`Cannot lower ${approvedOver.type} to ${leaveLimits[approvedOver.type]} weeks: an existing approved request exceeds that limit. Review it first.`,true);
 const proposed={maxAway,minAvailable,leaveLimits},allowed=n<minAvailable?maxAway:Math.min(maxAway,n-minAvailable),map=dayMap(approved());if([...map.values()].some(s=>s.size>allowed))return message('settingsMessage',`Current approved leave exceeds the proposed ${allowed}-person weekday limit. Review approvals before lowering capacity.`,true);
 await put('settings',{...(settings||{}),...proposed});await reload();toggleLeaveFields();message('settingsMessage',n<minAvailable?'Coverage settings saved. Staff roster is incomplete, so minimum availability cannot yet be verified.':'Coverage settings saved.');};
 $('#optimise').onclick=generateSuggestions;$('#applySuggestions').onclick=()=>{const eligible=suggestions.filter(x=>x.eligible).map(x=>x.r.id);if(!eligible.length)return;confirmAction('Apply suggestions',`Approve ${eligible.length} recommended pending nominations? This will not decline other preferences.`,async()=>{for(const id of eligible){const r=(await getAll('nominations')).find(x=>x.id===id);if(!r||r.status!=='Pending')continue;const current=(await getAll('nominations')).filter(x=>x.status==='Approved');const err=conflict(r,current,r.id);if(err)continue;await put('nominations',{...r,status:'Approved'});}await reload();message('optimiseMessage','Suggested approvals applied where capacity still permitted.');});};
 $('#exportCsv').onclick=()=>{const heads=['Staff','APS ID Number','Leave Type','Preference','Start','End','Working Days','Blocks','Status','Notes'];const rows=requests.filter(r=>requestYear(r)===Number($('#year').value)).map(r=>[staffName(r.staffId),staffApsId(r.staffId),r.type,r.rank,r.start,r.end,leaveDates(r).length,blocksOf(r).join('; '),r.status,r.notes||'']);download(`CONTROL_Holiday_Nominations_${$('#year').value}.csv`,'\uFEFF'+[heads,...rows].map(x=>x.map(csv).join(',')).join('\r\n'),'text/csv;charset=utf-8');};
 $('#backup').onclick=async()=>{const data={database:DB,version:3,created:new Date().toISOString(),stores:{}};for(const s of STORES)data.stores[s]=await getAll(s);download(`CONTROL_Holiday_Backup_${$('#year').value}.json`,JSON.stringify(data,null,2),'application/json');};
 $('#restore').onclick=()=>$('#restoreFile').click();$('#restoreFile').onchange=async e=>{
 const file=e.target.files?.[0];if(!file)return;
 try{
  if(file.size>30*1024*1024)throw Error('Backup exceeds 30 MB.');
  const input=JSON.parse(await file.text());validateBackup(input);
  const totals=STORES.map(k=>`${k}: ${input.stores[k].length}`).join(', ');
  confirmAction('Restore all holiday records',`Validated backup (${totals}). Replace ALL current local records and audit history? Export a backup first.`,async()=>{
   const tx=db.transaction(STORES,'readwrite');
   for(const name of STORES){const store=tx.objectStore(name);store.clear();for(const item of input.stores[name])store.put(item);}
   await done(tx);await reload();message('settingsMessage','Backup restored successfully.');
  });
 }catch(err){alert('Restore cancelled: '+err.message);}finally{e.target.value='';}
};
 wireEnhancements();
}
// Additional planning tools. All changes remain in the existing local IndexedDB.
function yearRequests(){const y=Number($('#year').value);return requests.filter(r=>requestYear(r)===y);}
function publicHoliday(day){return holidays.find(h=>h.date===day);}
function workingCount(r){return leaveDates(r).filter(d=>!publicHoliday(d)).length;}
function validateBackup(input){
 if(!input||input.database!==DB||!input.stores||typeof input.stores!=='object')throw Error('Not a compatible CONTROL backup.');
 // Version 2 backups did not include public holidays.
 if(!Array.isArray(input.stores.holidays))input.stores.holidays=[];
 if(!Array.isArray(input.stores.blackouts))input.stores.blackouts=[];
 for(const name of STORES){
  const rows=input.stores[name];if(!Array.isArray(rows)||rows.length>100000)throw Error(`Invalid ${name} store.`);
  const ids=new Set();for(const row of rows){if(!row||!Number.isInteger(row.id)||row.id<=0||ids.has(row.id))throw Error(`Invalid or duplicate ${name} record ID.`);ids.add(row.id);}
 }
 const staffIds=new Set(input.stores.staff.map(x=>x.id));
 for(const p of input.stores.staff)if(typeof p.name!=='string'||!p.name.trim()||p.name.length>150)throw Error('Invalid staff name.');
 const dates=(a,b)=>validDate(a)&&validDate(b)&&a<=b;
 for(const r of input.stores.nominations){
  if(!staffIds.has(r.staffId)||!['AL','LSL','48/52'].includes(r.type)||!['Pending','Approved','Declined'].includes(r.status)||![1,2,3].includes(Number(r.rank))||!(dates(r.start,r.end)||(r.status!=='Approved'&&r.start===''&&r.end===''&&Array.isArray(r.selectedBlocks)&&r.selectedBlocks.length===0&&Number.isInteger(r.blockYear))))throw Error(`Invalid nomination ${r.id}.`);
   if(r.selectedBlocks!==undefined){const limit=r.type==='LSL'?8:4;
    if(r.type==='AL'||!Array.isArray(r.selectedBlocks)||r.selectedBlocks.length>limit||new Set(r.selectedBlocks.map(Number)).size!==r.selectedBlocks.length||!Number.isInteger(r.blockYear)||r.selectedBlocks.some(n=>!weekBlocks(r.blockYear).some(w=>w.number===Number(n))))throw Error(`Invalid selected weeks in nomination ${r.id}.`);
   }
  if(r.type==='AL'&&r.alBlocks){if(!Array.isArray(r.alBlocks)||r.alBlocks.length<1||r.alBlocks.length>53||new Set(r.alBlocks.map(Number)).size!==r.alBlocks.length||!Number.isInteger(Number(r.alYear))||r.alBlocks.some(n=>!weekBlocks(Number(r.alYear)).some(w=>w.number===Number(n))))throw Error(`Invalid annual leave blocks in nomination ${r.id}.`);}
 }
 for(const b of input.stores.blackouts)if(typeof b.name!=='string'||!dates(b.start,b.end))throw Error(`Invalid blackout ${b.id}.`);
 for(const h of input.stores.holidays)if(!validDate(h.date)||typeof h.name!=='string')throw Error(`Invalid public holiday ${h.id}.`);
 for(const x of input.stores.settings){
 if(!Number.isInteger(x.maxAway)||!Number.isInteger(x.minAvailable)||x.maxAway<0||x.minAvailable<0)throw Error('Invalid staffing settings.');
 if(x.leaveLimits&&['AL','LSL','48/52'].some(t=>!Number.isInteger(x.leaveLimits[t])||x.leaveLimits[t]<1||x.leaveLimits[t]>53))throw Error('Invalid leave-week settings.');
 }
}
function validDate(s){if(typeof s!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(s))return false;return dateStr(toDate(s))===s;}
function renderEnhancements(){
 const y=Number($('#year').value),chosen=yearRequests(),approvedYear=chosen.filter(r=>r.status==='Approved');
 $('#archiveSummary').textContent=`${y}: ${chosen.length} nominations, ${approvedYear.length} approved, ${chosen.filter(r=>r.status==='Pending').length} pending. Historical records are retained when changing year.`;
 const selected=$('#profileStaff').value;
 $('#profileStaff').innerHTML='<option value="">Choose employee</option>'+people.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('');$('#profileStaff').value=selected;
 renderProfile();renderDaily();renderConflicts();renderComparisons();renderHolidays();renderAudit().catch(e=>console.error('Audit view:',e));
}
function renderProfile(){const id=Number($('#profileStaff').value);const rows=yearRequests().filter(r=>r.staffId===id);
 $('#profileResults').innerHTML=rows.map(r=>`<tr><td>${esc(r.type)}</td><td>#${r.rank}</td><td>${esc(leaveRangeLabel(r))}</td><td>${r.status}</td><td>${leaveDates(r).length}</td></tr>`).join('')||'<tr><td colspan="5">Select an employee or no nominations for this year.</td></tr>';
}
function renderDaily(){const selected=$('#dailyWeek').value;$('#dailyWeek').innerHTML=weeks.map(w=>`<option value="${w.number}">Block ${w.number}: ${au(w.start)} to ${au(w.end)}</option>`).join('');$('#dailyWeek').value=weeks.some(w=>String(w.number)===selected)?selected:'1';
 const w=weeks.find(w=>String(w.number)===$('#dailyWeek').value);if(!w)return;
 const map=dayMap(approved()),n=activePeople().length,cap=capFor();
 $('#dailyResults').innerHTML=weekdays(w.start,w.end).map(d=>{const away=map.get(d)||new Set();return `<tr><td>${au(d)}</td><td>${away.size}</td><td>${n-away.size}</td><td>${cap===null?'Not configured':away.size>cap?'Over capacity':away.size===cap?'At capacity':'Within capacity'}</td><td>${esc([...away].map(staffName).join(', ')||'—')}</td></tr>`;}).join('');
}
function renderConflicts(){const chosen=yearRequests(),all=approved(),out=[];
 for(const r of chosen){const reasons=[];if(blackoutConflict(r))reasons.push('Blackout overlap');if(r.status==='Approved'){
  const err=conflict(r,all,r.id);if(err)reasons.push(err);
 }if(reasons.length)out.push(`<tr><td>${esc(staffName(r.staffId))}</td><td>${esc(leaveRangeLabel(r))}</td><td>${esc(r.status)}</td><td>${esc(reasons.join('; '))}</td></tr>`);}
 $('#conflictResults').innerHTML=out.join('')||'<tr><td colspan="4">No current conflicts detected for this planning year.</td></tr>';
}
function renderComparisons(){const groups=new Map();for(const r of yearRequests().filter(r=>r.type==='AL')){const key=r.staffId;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(r);}
 $('#comparisonResults').innerHTML=[...groups].map(([id,rs])=>`<tr><td>${esc(staffName(id))}</td>${[1,2,3].map(rank=>{const r=rs.find(x=>Number(x.rank)===rank);return `<td>${r?esc(r.alBlocks?.join(', ')||leaveRangeLabel(r))+' ('+esc(r.status)+')':'—'}</td>`;}).join('')}</tr>`).join('')||'<tr><td colspan="4">No annual-leave preferences for this year.</td></tr>';
}
function renderHolidays(){$('#holidayResults').innerHTML=holidays.filter(h=>h.date.startsWith($('#year').value)).sort((a,b)=>a.date.localeCompare(b.date)).map(h=>`<tr><td>${au(h.date)}</td><td>${esc(h.name)}</td><td><button type="button" data-holiday-remove="${h.id}">Remove</button></td></tr>`).join('')||'<tr><td colspan="3">No dates configured. Add official dates manually.</td></tr>';
 $$('[data-holiday-remove]').forEach(b=>b.onclick=()=>confirmAction('Remove holiday','Remove this configured public holiday?',async()=>{await del('holidays',+b.dataset.holidayRemove);await reload();}));}
function formatAuditTimestamp(value){
 const date=new Date(value);
 if(!Number.isFinite(date.getTime()))return String(value??'—');
 return new Intl.DateTimeFormat('en-AU',{
  timeZone:'Australia/Melbourne',day:'numeric',month:'short',year:'numeric',
  hour:'numeric',minute:'2-digit',hour12:true
 }).format(date);
}
async function renderAudit(){const rows=(await getAll('audit')).sort((a,b)=>b.id-a.id).slice(0,100);$('#auditResults').innerHTML=rows.map(a=>`<tr><td>${esc(formatAuditTimestamp(a.at))}</td><td>${esc(({CREATE:'Added',UPDATE:'Updated',DELETE:'Removed'})[a.action]||a.action)}</td><td>${esc(({nominations:'Holiday requests',staff:'Staff records',settings:'Leave settings',blackouts:'Blackout periods',holidays:'Public holidays'})[a.store]||a.store)}</td><td>${esc(a.entityId)}</td></tr>`).join('')||'<tr><td colspan="4">No changes recorded.</td></tr>';}

function csvParse(text){const rows=[],row=[];let value='',quote=false;for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quote&&text[i+1]==='"'){value+='"';i++;}else quote=!quote;}else if(c===','&&!quote){row.push(value);value='';}else if((c==='\n'||c==='\r')&&!quote){if(c==='\r'&&text[i+1]==='\n')i++;row.push(value);if(row.some(x=>x.trim()))rows.push([...row]);row.length=0;value='';}else value+=c;}if(quote)throw Error('Unclosed CSV quote.');row.push(value);if(row.some(x=>x.trim()))rows.push(row);return rows;}
let importPreview=[];
function wireEnhancements(){
 $('#profileStaff').onchange=renderProfile;$('#dailyWeek').onchange=renderDaily;
 $('#holidayForm').onsubmit=async e=>{e.preventDefault();const date=$('#holidayDate').value,name=$('#holidayName').value.trim();if(!validDate(date)||!name)return; if(holidays.some(h=>h.date===date))return message('holidayMessage','That date already exists.',true);await put('holidays',{date,name});await reload();message('holidayMessage','Date saved. Leave-day counts remain unchanged until an authorised leave policy is configured.');};
 $('#printRoster').onclick=()=>{renderPrintRoster();window.print();};
 $('#csvImport').onchange=async e=>{try{const f=e.target.files?.[0];if(!f)return;if(f.size>2e6)throw Error('CSV exceeds 2 MB.');const lines=csvParse((await f.text()).replace(/^\uFEFF/,''));const heads=lines.shift()?.map(x=>x.trim().toLowerCase());if(!heads||!['staff','leave type','preference','start','end'].every(h=>heads.includes(h)))throw Error('Required columns: Staff, Leave Type, Preference, Start, End.');const get=(row,h)=>row[heads.indexOf(h)]||'';importPreview=lines.map((row,i)=>{const p=people.find(p=>p.name.toLowerCase()===get(row,'staff').trim().toLowerCase());const type=get(row,'leave type').trim(),rank=Number(get(row,'preference')),start=get(row,'start').trim(),end=get(row,'end').trim();if(!p||!['AL','LSL','48/52'].includes(type)||![1,2,3].includes(rank)||!validDate(start)||!validDate(end)||start>end)throw Error(`Invalid CSV row ${i+2}.`);if(type==='AL')throw Error('AL import requires four blocks; use the nomination form for AL.');if(start.slice(0,4)!==end.slice(0,4)||!weekdays(start,end).length||leaveDates({type,start,end}).length>{LSL:50,'48/52':20}[type])throw Error(`Invalid dates or cap at row ${i+2}.`);const r={staffId:p.id,type,rank,start,end,notes:get(row,'notes'),status:'Pending'};if(blackoutConflict(r))throw Error(`Blackout conflict in row ${i+2}.`);return r;});$('#importMessage').textContent=`Validated ${importPreview.length} pending LSL/48/52 nominations. Preview: ${importPreview.slice(0,5).map(r=>staffName(r.staffId)+' '+r.type+' '+r.start).join('; ')}. Confirm to import.`;$('#confirmImport').disabled=!importPreview.length;}catch(err){importPreview=[];$('#confirmImport').disabled=true;message('importMessage',err.message,true);}finally{e.target.value='';}};
 $('#confirmImport').onclick=()=>confirmAction('Import nominations',`Add ${importPreview.length} validated pending nominations?`,async()=>{for(const r of importPreview)await put('nominations',r);importPreview=[];$('#confirmImport').disabled=true;await reload();message('importMessage','CSV nominations imported.');});
}
(async()=>{clock();setInterval(clock,30000);$('#year').value=new Date(new Date().toLocaleString('en-US',{timeZone:'Australia/Melbourne'})).getFullYear();db=await openDb();wire();await reload();resetNom();})().catch(e=>alert('Holiday nominations could not load: '+e.message));
