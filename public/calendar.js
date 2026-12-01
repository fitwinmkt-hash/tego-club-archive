import { tournaments as verifiedTournaments } from './calendar.data.js';
import { getCalendarChanges, initCalendarEditor, canEditSchedule, editSchedule } from './calendar.editor.js';
function originalScheduleId(event) {
  let hash=2166136261;
  for(const ch of [event.org,event.start,event.title,event.detail].join('|')) hash=Math.imul(hash ^ ch.codePointAt(0),16777619)>>>0;
  return 's-'+hash.toString(16).padStart(8,'0');
}
const baseSchedules=verifiedTournaments.map(event=>({...event,id:originalScheduleId(event),revision:''}));
const changes=new Map();
let tournaments=baseSchedules;
function mergeChanges() {
  const map=new Map(baseSchedules.map(e=>[e.id,e]));
  let latest='';
  for(const change of changes.values()) {
    if(change.hidden) map.delete(change.id);
    else map.set(change.id,{...change.event,id:change.id,revision:change.revision});
    if(change.revision>latest) latest=change.revision;
  }
  tournaments=[...map.values()].sort((a,b)=>a.start.localeCompare(b.start)||a.org.localeCompare(b.org)||a.title.localeCompare(b.title));
  if(latest) {
    const date=kst.format(new Date(latest.split('/')[0])).split('-');
    $('stamp-label').textContent='최근 일정 편집';
    $('stamp-date').textContent=date.join('. ')+'.';
  }
}

const $ = id => document.getElementById(id);
const displayOrg = org => org === 'KTA' ? 'KTA 생활체육' : org;
const pad = value => String(value).padStart(2,'0');
const kst = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'});
const today = kst.format(new Date());
const todayMonth = today.slice(0,7);
const query = new URLSearchParams(location.search);
const monthPattern = /^(20\d\d)-(0[1-9]|1[0-2])$/;
let month = monthPattern.test(query.get('month') || '') ? query.get('month') : todayMonth;
let org = ['KATA','KATO','KTA'].includes(query.get('org')) ? query.get('org') : 'all';
let day = '';
if (query.get('date') && query.get('date').startsWith(month + '-')) {
  const d = Number(query.get('date').slice(8));
  if (Number.isInteger(d) && d >= 1 && d <= new Date(Number(month.slice(0,4)),Number(month.slice(5,7)),0).getDate()) day = month + '-' + pad(d);
}
function node(tag, cls, content) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (content != null) el.textContent = content;
  return el;
}
function visibleFor(date,events) {
  return events.filter(event => event.start <= date && event.end >= date);
}
function dayLabel(date) {
  const [year,month,day] = date.split('-').map(Number);
  return month + '월 ' + day + '일 (' + '일월화수목금토'[new Date(year,month-1,day).getDay()] + ')';
}
function monthTitle(value) {
  return Number(value.slice(0,4)) + '년 ' + Number(value.slice(5,7)) + '월';
}
function updateUrl() {
  const url = new URL(location.href);
  if (month === todayMonth) url.searchParams.delete('month');
  else url.searchParams.set('month',month);
  if (org === 'all') url.searchParams.delete('org');
  else url.searchParams.set('org',org);
  if (day) url.searchParams.set('date',day);
  else url.searchParams.delete('date');
  history.replaceState(null,'',url);
}
function shift(delta) {
  const [y,m] = month.split('-').map(Number);
  const date = new Date(y,m-1+delta,1);
  if (date.getFullYear() < 2000 || date.getFullYear() > 2099) return;
  month = date.getFullYear() + '-' + pad(date.getMonth()+1);
  day = '';
  render();
}
function renderDays(y,m,events) {
  const start = new Date(y,m-1,1).getDay();
  const days = new Date(y,m,0).getDate();
  const slots = Math.ceil((start+days)/7)*7;
  const grid = document.createDocumentFragment();
  for (let i = 0; i < slots; i++) {
    const d = i-start+1;
    if (d<1 || d>days) {
      const blank = node('div','outside');
      blank.setAttribute('aria-hidden','true');
      grid.append(blank);
      continue;
    }
    const date = month + '-' + pad(d);
    const entries = visibleFor(date,events);
    const btn = node('button','day');
    btn.type = 'button';
    btn.dataset.active = String(date === day);
    btn.setAttribute('aria-pressed',String(date === day));
    if (date === today) btn.setAttribute('aria-current','date');
    btn.setAttribute('aria-label', dayLabel(date) + ', 일정 ' + entries.length + '건');
    btn.append(node('span','num',d));
    if (entries.length) {
      const dots = node('span','dots');
      dots.setAttribute('aria-hidden','true');
      for (const group of [...new Set(entries.map(e=>e.org))]) dots.append(node('i','dot '+group));
      btn.append(dots);
      const brief = entries.length === 1 ? entries[0].title : entries.length+'개 일정';
      btn.append(node('span','day-note',brief));
    }
    btn.addEventListener('click',() => {
      day = date === day ? '' : date;
      render();
      $('days').querySelectorAll('button')[d-1].focus({preventScroll:true});
      if (window.matchMedia('(max-width:830px)').matches) $('agenda-title').scrollIntoView({block:'start',behavior:'instant'});
    });
    grid.append(btn);
  }
  $('days').replaceChildren(grid);
}
function nextDate(date) {
  const d = new Date(date+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()+1);
  return d.toISOString().slice(0,10);
}
function icalText(value) {
  return String(value).replaceAll('\\','\\\\').replaceAll('\n','\\n').replaceAll(',','\\,').replaceAll(';','\\;');
}
function foldLine(line) {
  const encoder = new TextEncoder();
  let folded = '', bytes = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (size+bytes>75) { folded+='\r\n '; bytes=1; }
    folded+=ch; bytes+=size;
  }
  return folded;
}
function downloadEvent(e) {
  const compact = date => date.replaceAll('-','');
  const sourceKey = e.id;
  let hash = 2166136261;
  for (const ch of sourceKey) hash = Math.imul(hash ^ ch.codePointAt(0),16777619) >>> 0;
  let dates = ['DTSTART;VALUE=DATE:'+compact(e.start),'DTEND;VALUE=DATE:'+compact(nextDate(e.end))];
  if (e.time) {
    const instant = new Date(e.start+'T'+e.time+':00+09:00');
    dates = ['DTSTART:'+instant.toISOString().replace(/[-:]/g,'').replace('.000','')];
  }
  const changedOn=e.revision?e.revision.split('/')[0]:'2026-11-29T00:00:00.000Z';
  const dateStamp=changedOn.replace(/[-:]/g,'').replace(/\.\d{3}/,'');
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//TEGO Tennis Club//Tournament Calendar//KO','CALSCALE:GREGORIAN','BEGIN:VEVENT','UID:'+hash.toString(16)+'@tego-calendar','DTSTAMP:'+dateStamp,...dates,'SUMMARY:'+icalText('['+displayOrg(e.org)+'] '+e.title+' · '+e.detail),'LOCATION:'+icalText(e.location),'URL:'+e.source,'DESCRIPTION:'+icalText('경기 변경 및 참가 신청은 협회 공식 일정을 확인해 주세요. '+e.source),'END:VEVENT','END:VCALENDAR'];
  const blob = new Blob([lines.map(foldLine).join('\r\n')+'\r\n'],{type:'text/calendar;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = node('a');
  a.href=url; a.download='TEGO-'+e.org+'-'+e.start+'.ics';
  document.body.append(a); a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),3000);
}
function eventCard(e) {
  const card=node('article','event');
  const top=node('div','event-top');
  const dateLabel = e.start === e.end ? dayLabel(e.start) : dayLabel(e.start) + ' – ' + dayLabel(e.end);
  top.append(node('span','chips '+e.org,displayOrg(e.org)),node('span','event-date',dateLabel));
  card.append(top,node('h3','',e.title));
  const info=[e.detail,e.time,e.location].filter(Boolean);
  card.append(node('p','',info.join(' · ')));
  const actions=node('div','event-bottom');
  const link=node('a','',e.org === 'KATO' ? '대회 요강 ↗' : '협회 공식 일정 ↗');
  link.href=e.source; link.target='_blank'; link.rel='noopener noreferrer';
  const save=node('button','','내 캘린더에 저장'); save.type='button'; save.addEventListener('click',()=>downloadEvent(e));
  actions.append(link,save);
  if(canEditSchedule()) {
    const edit=node('button','','일정 수정'); edit.type='button';
    edit.addEventListener('click',()=>editSchedule(e,e.start));actions.append(edit);
  }
  card.append(actions);
  return card;
}
function renderAgenda(events,filtered) {
  const list=$('entries'); list.replaceChildren();
  const monthly = day ? visibleFor(day,events) : events;
  const previous = !day && month === todayMonth ? monthly.filter(e=>e.end<today) : [];
  const visible = monthly.filter(e=>!previous.includes(e));
  $('agenda-title').textContent=day ? dayLabel(day)+' 일정' : Number(month.slice(5))+'월 대회 목록';
  $('agenda-status').textContent=(org === 'all'?'전체 협회':displayOrg(org))+' · '+monthly.length+'개 일정';
  $('reset-day').hidden=!day;
  if (!monthly.length) {
    const msg=node('div','empty',day?'선택한 날짜에 등록된 일정이 없습니다.':'이 달에 등록된 일정이 없습니다.');
    if(!day && filtered.length) {
      const nearest = filtered.find(e=>e.end>=month+'-01') || filtered[filtered.length-1];
      const dest = nearest.start.slice(0,7);
      const link=node('button','',monthTitle(dest)+' 일정 보기 →');
      link.addEventListener('click',()=>{month=dest;day='';render();});
      msg.append(link);
    }
    list.append(msg);
  }
  for (const item of visible) list.append(eventCard(item));
  if (previous.length) {
    const details=node('details');
    details.append(node('summary','','이달의 지난 일정 '+previous.length+'건'));
    for (const item of previous.slice().reverse()) details.append(eventCard(item));
    list.append(details);
  }
}
function render() {
  const [y,m]=month.split('-').map(Number);
  const filtered=tournaments.filter(e=>org==='all'||org===e.org);
  const events=filtered.filter(e=>e.start<=month+'-31'&&e.end>=month+'-01');
  $('month-title').textContent=monthTitle(month);
  document.querySelectorAll('.filters button').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.org===org)));
  renderDays(y,m,events);
  renderAgenda(events,filtered);
  updateUrl();
}
$('today').addEventListener('click',()=>{month=todayMonth;day='';render();});
$('previous').addEventListener('click',()=>shift(-1));
$('next').addEventListener('click',()=>shift(1));
$('reset-day').addEventListener('click',()=>{day='';render();});
document.querySelectorAll('.filters button').forEach(btn=>btn.addEventListener('click',()=>{org=btn.dataset.org;render();}));
render();
async function loadChanges() {
  try {
    for(const change of await getCalendarChanges()) changes.set(change.id,change);
    mergeChanges();
    await initCalendarEditor(async change=>{
      changes.set(change.id,change); mergeChanges();
      if(!change.hidden) {month=change.event.start.slice(0,7); day=change.event.start; org='all';}
      render();
    },()=>day || (month===todayMonth?today:month+'-01'));
    render();
  } catch {
    const warning=node('p','live-warning','최근 운영진 편집을 확인할 수 없어 2026. 11. 29. 기준 일정을 표시합니다. 변경 사항은 하단의 협회 공식 일정을 확인해 주세요.');
    $('calendar-ops').after(warning);
  }
}
loadChanges();
