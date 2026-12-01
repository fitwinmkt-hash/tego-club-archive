const official = {KATA:'https://kata-tennis.com/tournaments',KATO:'https://kato.kr/openList',KTA:'https://join.kortennis.or.kr/sportsForAll/sportsForAll.do'};
const endpoint='/api/calendar/live';
const ids = id=>document.getElementById(id);
let ready=false, editing=null, onPublished=null, busy=false;
function formField(name) { return ids('schedule-form').elements.namedItem(name); }
export async function getCalendarChanges() {
  const response=await fetch(endpoint,{headers:{Accept:'application/json'},cache:'no-store'});
  if(!response.ok) throw new Error('calendar');
  const data=await response.json();
  if(!Array.isArray(data.updates)) throw new Error('calendar');
  return data.updates;
}
export function canEditSchedule() { return ready; }
export function editSchedule(event,defaultDay) {
  if(!ready || busy) return;
  editing=event ? {...event} : {id:crypto.randomUUID(),revision:''};
  const form=ids('schedule-form'); form.reset();
  const value=event || {org:'KATA',start:defaultDay,end:defaultDay,source:official.KATA};
  for(const name of ['org','title','start','end','detail','time','location','source']) formField(name).value=value[name]||'';
  ids('edit-title').textContent=event?'공개 일정 수정':'공개 일정 추가';
  ids('hide-schedule').hidden=!event;
  ids('edit-message').textContent='';
  ids('schedule-dialog').showModal();
  formField('title').focus();
}
async function save(hidden) {
  if(busy || !ready || !editing) return;
  if(hidden && !window.confirm('이 일정을 공개 달력에서 숨기시겠습니까?')) return;
  const form=ids('schedule-form');
  const event=Object.fromEntries(new FormData(form));
  if(!hidden && (event.end<event.start || (event.time && event.start!==event.end))) {
    ids('edit-message').textContent='종료일은 시작일 이후여야 합니다. 경기 시작 시각은 단일 날짜의 일정에만 입력할 수 있습니다.';
    return;
  }
  busy=true; form.querySelectorAll('button').forEach(b=>b.disabled=true);
  ids('edit-message').textContent='저장 중…';
  try {
    const res=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json'},body:JSON.stringify({id:editing.id,revision:editing.revision||'',event,hidden})});
    const data=await res.json();
    if(!res.ok) throw new Error(data.error || '저장할 수 없습니다.');
    const changed={id:editing.id,revision:data.revision,event,hidden};
    ids('schedule-dialog').close();
    await onPublished(changed);
  } catch(err) { ids('edit-message').textContent=err.message || '변경을 저장할 수 없습니다.'; }
  finally {busy=false;form.querySelectorAll('button').forEach(b=>b.disabled=false);}
}
export async function initCalendarEditor(callback,currentDate) {
  const me=await fetch('/api/me',{headers:{Accept:'application/json'},cache:'no-store'}).then(r=>r.ok?r.json():null).catch(()=>null);
  if(!me?.admin || me.status!=='approved') return;
  ready=true;onPublished=callback;
  ids('calendar-ops').hidden=false;
  ids('add-schedule').addEventListener('click',()=>editSchedule(null,currentDate()));
  ids('close-editor').addEventListener('click',()=>ids('schedule-dialog').close());
  ids('schedule-dialog').addEventListener('cancel',event=>{if(busy)event.preventDefault();});
  ids('schedule-form').addEventListener('submit',event=>{event.preventDefault();save(false);});
  ids('hide-schedule').addEventListener('click',()=>save(true));
  formField('org').addEventListener('change',()=>{if(!formField('source').value || Object.values(official).includes(formField('source').value))formField('source').value=official[formField('org').value];});
  formField('start').addEventListener('change',()=>{if(!formField('end').value || formField('end').value<formField('start').value || !editing?.start) formField('end').value=formField('start').value;});
}
