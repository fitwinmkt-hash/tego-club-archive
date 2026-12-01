// Public official competition updates. Identity and private member data never appear in this feed.
import { handleApi } from './api.mjs';

const scheduleSources = {
  KATA: ['kata-tennis.com', 'www.kata-tennis.com'],
  KATO: ['kato.kr', 'www.kato.kr'],
  KTA: ['join.kortennis.or.kr', 'kortennis.or.kr', 'www.kortennis.or.kr']
};
const scheduleMaxBody = 8192;
function scheduleJson(data, status=200) {
  return Response.json(data,{status, headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'}});
}
function scheduleText(value,max,required=false) {
  if(typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('text');
  const trimmed=value.trim();
  if(trimmed.length>max || (required && !trimmed)) throw new Error('text');
  return trimmed;
}
function scheduleDate(value) {
  if(typeof value !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(value)) throw new Error('date');
  const date = new Date(value+'T00:00:00Z');
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0,10)!==value) throw new Error('date');
  return value;
}
function validateSchedule(value) {
  if(!value || !Object.hasOwn(scheduleSources,value.org)) throw new Error('org');
  const org=value.org, start=scheduleDate(value.start), end=scheduleDate(value.end);
  if(end<start) throw new Error('range');
  const source=new URL(scheduleText(value.source,1024,true));
  if(source.protocol!=='https:' || source.username || source.password || source.port || !scheduleSources[org].includes(source.hostname)) throw new Error('source');
  const time=scheduleText(value.time||'',5);
  if(time && (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)||start!==end)) throw new Error('time');
  return {org,title:scheduleText(value.title,120,true),start,end,time,detail:scheduleText(value.detail||'',120),location:scheduleText(value.location||'',160),source:source.href};
}
async function scheduleReadBody(request) {
  if(!(request.headers.get('Content-Type')||'').split(';')[0].trim().toLowerCase().match(/^application\/json$/)) throw new Error('content');
  if(Number(request.headers.get('Content-Length') || 0)>scheduleMaxBody || !request.body) throw new Error('size');
  const reader=request.body.getReader(),chunks=[];let total=0;
  while(true) {
    const {value,done}=await reader.read();if(done) break;
    total+=value.byteLength;
    if(total>scheduleMaxBody){await reader.cancel();throw new Error('size');}
    chunks.push(value);
  }
  return JSON.parse(await new Blob(chunks).text());
}
export async function handleSchedule(request,env,ctx) {
  if(new URL(request.url).pathname!=='/api/calendar/live') return scheduleJson({error:'경로를 찾을 수 없습니다.'},404);
  if(!['GET','POST'].includes(request.method)) return scheduleJson({error:'지원하지 않는 요청입니다.'},405);
  try {
    if(request.method==='GET') {
      const result=await env.DB.prepare('SELECT id,event_json,hidden,revised_at FROM calendar_updates ORDER BY revised_at,id').all();
      const updates=result.results.map(row=>({id:row.id,hidden:Boolean(row.hidden),revision:row.revised_at,...(!row.hidden && {event:JSON.parse(row.event_json)})}));
      return scheduleJson({updates});
    }
    if(request.headers.get('Origin')!==new URL(request.url).origin || request.headers.get('Sec-Fetch-Site')==='cross-site') return scheduleJson({error:'요청 출처를 확인해 주세요.'},403);
    const identity=await handleApi(new Request(new URL('/api/me',request.url),{headers:request.headers}),env);
    if(!identity.ok) return scheduleJson({error:'운영진 권한을 확인할 수 없습니다.'},503);
    const who=await identity.json();
    if(!who.admin || who.status!=='approved') return scheduleJson({error:'운영진만 일정을 편집할 수 있습니다.'},who.status==='anonymous'?401:403);
    let data,event;
    try {
      data=await scheduleReadBody(request);
      if(!data || typeof data.id!=='string' || !/^(?:s-[a-f\d]{8}|[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12})$/.test(data.id)) throw new Error('id');
      if(typeof data.hidden!=='boolean' || typeof data.revision!=='string' || data.revision.length>100) throw new Error('record');
      event=data.hidden ? {} : validateSchedule(data.event);
    } catch { return scheduleJson({error:'대회명, 실제 날짜, 해당 협회의 공식 HTTPS 주소와 입력값을 확인해 주세요.'},400); }
    const revision=new Date().toISOString()+'/'+crypto.randomUUID();
    const args=[JSON.stringify(event),data.hidden?1:0,revision,data.id];
    let result;
    if(data.revision) {
      result=await env.DB.prepare('UPDATE calendar_updates SET event_json=?,hidden=?,revised_at=? WHERE id=? AND revised_at=?').bind(...args,data.revision).run();
    } else {
      result=await env.DB.prepare('INSERT INTO calendar_updates(event_json,hidden,revised_at,id) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING').bind(...args).run();
    }
    if(result.meta.changes!==1) return scheduleJson({error:'다른 운영진이 먼저 변경했습니다. 최신 일정을 다시 확인해 주세요.'},409);
    return scheduleJson({ok:true,revision});
  } catch { return scheduleJson({error:'저장된 일정 변경을 불러올 수 없습니다.'},503); }
}
