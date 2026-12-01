const MiB = 1024 * 1024;
const maximumPhoto = 15 * MiB;
const byId = id => document.getElementById(id);
const koreanNumber = number => number.toLocaleString('ko-KR');
const norm = text => String(text || '').normalize('NFC');
const fileKey = name => norm(name).replace(/\s*\(\d+\)(?=\.zip$)/i, '').toLowerCase();
const delay = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const expect = (ok, message) => { if (!ok) throw new Error(message); };
const view = buffer => new DataView(buffer);
const u16 = (v, i) => v.getUint16(i, true);
const u32 = (v, i) => v.getUint32(i, true);

// Index the central directory only. Original images remain in their selected local files.
export async function readZip(file) {
  const tailStart = Math.max(0, file.size - 65557);
  const tail = view(await file.slice(tailStart).arrayBuffer());
  let end = tail.byteLength - 22;
  while (end >= 0 && !(u32(tail, end) === 0x06054b50 && end + 22 + u16(tail, end + 20) === tail.byteLength)) end--;
  expect(end >= 0, 'ZIP의 파일 목록을 읽을 수 없습니다.');
  expect(u16(tail, end + 4) === 0 && u16(tail, end + 6) === 0, '분할 ZIP은 지원하지 않습니다.');
  const count = u16(tail, end + 10);
  const length = u32(tail, end + 12), offset = u32(tail, end + 16);
  expect(count !== 65535 && length <= 16 * MiB && offset + length <= file.size && count === u16(tail, end + 8), '지원 범위를 벗어난 ZIP입니다.');
  const table = view(await file.slice(offset, offset + length).arrayBuffer());
  const decoder = new TextDecoder('utf-8');
  const entries = new Map();
  let at = 0;
  for (let i = 0; i < count; i++) {
    expect(at + 46 <= table.byteLength && u32(table, at) === 0x02014b50, '손상된 ZIP 파일 목록입니다.');
    const n = u16(table, at + 28), extra = u16(table, at + 30), comment = u16(table, at + 32);
    const next = at + 46 + n + extra + comment;
    expect(next <= table.byteLength, 'ZIP 파일명이 손상되었습니다.');
    const name = norm(decoder.decode(new Uint8Array(table.buffer, at + 46, n)));
    entries.set(name, {at:u32(table, at + 42), flags:u16(table, at + 8), method:u16(table, at + 10), packed:u32(table, at + 20), size:u32(table, at + 24)});
    at = next;
  }
  return {file, entries};
}

export async function extractPhoto(zip, entry) {
  expect(entry && entry.size > 0 && entry.size <= maximumPhoto && entry.packed <= maximumPhoto + 65536, '원본 사진이 없거나 15 MiB를 초과합니다.');
  expect(!(entry.flags & 1), '암호화된 ZIP은 지원하지 않습니다.');
  const header = view(await zip.file.slice(entry.at, entry.at + 30).arrayBuffer());
  expect(header.byteLength === 30 && u32(header, 0) === 0x04034b50, '손상된 사진 항목입니다.');
  const at = entry.at + 30 + u16(header, 26) + u16(header, 28);
  expect(at + entry.packed <= zip.file.size, '사진 데이터가 잘렸습니다.');
  const compressed = zip.file.slice(at, at + entry.packed);
  if (entry.method === 0) { expect(entry.packed === entry.size, '사진 크기가 일치하지 않습니다.'); return compressed; }
  expect(entry.method === 8 && typeof DecompressionStream !== 'undefined', '이 압축 형식을 읽을 수 있는 최신 브라우저에서 열어 주세요.');
  const reader = compressed.stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts = []; let size = 0;
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      size += value.byteLength;
      expect(size <= entry.size, '압축된 사진 크기가 색인과 일치하지 않습니다.');
      parts.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  expect(size === entry.size, '사진 크기가 일치하지 않습니다.');
  return new Blob(parts);
}

export function readIndex(text, filename) {
  const data = text.replace(/^\uFEFF/,'').trim();
  let value;
  try { value = JSON.parse(data); }
  catch (e) {
    if (!/\.jsonl$/i.test(filename)) throw new Error('올바른 JSON 색인이 아닙니다.');
    value = data.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  }
  if (Array.isArray(value)) return {photos:value.filter(row => row && 'archive' in row), results:value.filter(row => row && 'placing' in row && !('archive' in row))};
  expect(value && (Array.isArray(value.photos) || Array.isArray(value.results)), '사진 또는 입상 기록 목록이 없는 색인입니다.');
  return {photos:value.photos || [],results:value.results || [],downloads:Array.isArray(value.archiveDownloads) ? value.archiveDownloads : []};
}

function mimeOf(bytes) {
  if (bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return ['image/jpeg','jpg'];
  if (bytes[0]===137 && bytes[1]===80 && bytes[2]===78 && bytes[3]===71) return ['image/png','png'];
  if (String.fromCharCode(...bytes.slice(0,4))==='RIFF' && String.fromCharCode(...bytes.slice(8,12))==='WEBP') return ['image/webp','webp'];
  if (bytes[0]===66 && bytes[1]===77) return ['image/bmp','bmp'];
  throw new Error('지원하지 않는 사진 형식입니다.');
}
async function thumbnail(blob) {
  const uri = URL.createObjectURL(blob);
  try {
    const image = new Image(); image.src=uri; await image.decode();
    expect(image.naturalWidth && image.naturalHeight,'사진 크기를 읽을 수 없습니다.');
    const scale = Math.min(1,560/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(image.naturalWidth*scale)); canvas.height = Math.max(1,Math.round(image.naturalHeight*scale));
    const context = canvas.getContext('2d',{alpha:false}); context.fillStyle='#fff'; context.fillRect(0,0,canvas.width,canvas.height); context.drawImage(image,0,0,canvas.width,canvas.height);
    const preview = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',.78));
    expect(preview && preview.size<=MiB,'미리보기를 만들 수 없습니다.');return preview;
  } finally { URL.revokeObjectURL(uri); }
}
async function photoBody(item) {
  const blob = await extractPhoto(item.zip,item.entry), bytes = new Uint8Array(await blob.arrayBuffer());
  const [type,extension] = mimeOf(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const hex = Array.from(digest, byte => byte.toString(16).padStart(2,'0')).join('');
  expect('sha256:'+hex===item.row.sourceId,'원본의 해시가 색인과 일치하지 않습니다.');
  const file = new Blob([bytes],{type});
  const form = new FormData();
  for(const field of ['title','category','date','sourceId']) form.set(field,item.row[field]);
  form.set('file',file,'original.'+extension);
  form.set('thumb',await thumbnail(file),'preview.jpg');return form;
}

class RequestError extends Error { constructor(message,status){ super(message);this.status=status; } }
async function request(path, options={}) {
  const retryable = status => !status || status===429 || status>=500;
  for(let tries=0;;tries++){
    try {
      const response = await fetch(path,{credentials:'same-origin',redirect:'error',cache:'no-store',...options});
      const data = await response.json().catch(()=>({}));
      if(!response.ok) throw new RequestError(data.error || '서버 응답 '+response.status,response.status);
      return data;
    } catch(e) {
      if(tries>=3 || !retryable(e.status)) throw e;
      await delay(550 * 2**tries + Math.random()*240);
    }
  }
}
const jsonPost = input => ({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
let selection = null,revision=0,runActive=false,stopRequested=false;
async function selectFiles() {
  const version=++revision; selection=null; byId('start').disabled=true;
  const downloads=byId('archive-downloads'); downloads.replaceChildren(); byId('download-box').hidden=true;
  const manifests=Array.from(byId('manifest').files), archives=Array.from(byId('archives').files);
  if(!manifests.length){ byId('summary').textContent='복원 색인을 먼저 선택하세요.'; return; }
  byId('summary').textContent='선택한 파일을 읽고 있습니다…';
  try {
    const rows=new Map(),results=new Map(),zips=new Map();
    for(const input of manifests){
      expect(input.size<20*MiB,'색인이 20 MiB를 초과합니다.');
      const index=readIndex(await input.text(),input.name);
      for (const entry of index.downloads || []) {
        if (typeof entry?.url !== 'string' || typeof entry.name !== 'string') continue;
        let url;
        try { url=new URL(entry.url); } catch { continue; }
        if (url.origin!=='https://chatgpt.com' || url.pathname!=='/library' || !url.searchParams.has('file_id') || url.username || url.password) continue;
        const link=document.createElement('a'),li=document.createElement('li');
        link.href=url.href; link.textContent=entry.name; link.target='_blank'; link.rel='noopener noreferrer';
        li.append(link);downloads.append(li);
      }
      byId('download-box').hidden=!downloads.childElementCount;
      for (const row of index.photos) {
        expect(typeof row.archive==='string' && typeof row.member==='string' && /^sha256:[a-f0-9]{64}$/.test(row.sourceId),'사진 색인의 원본 식별자 또는 파일 경로가 올바르지 않습니다.');
        rows.set(row.sourceId,row);
      }
      for(const row of index.results) {
        expect(typeof row.sourceId==='string' && typeof row.title==='string' && typeof row.placing==='string','입상 기록 색인이 올바르지 않습니다.');
        results.set(row.sourceId,row);
      }
    }
    for(const file of archives){
      const key=fileKey(file.name);expect(!zips.has(key),'같은 연도의 ZIP이 여러 개 선택되었습니다.');
      zips.set(key,await readZip(file));
    }
    const tasks=[]; const archiveNames=new Map(); const seenArchives=new Set();
    let absentArchive=0, missing=0;
    for(const row of rows.values()){
      const key=fileKey(row.archive); const zip=zips.get(key);
      archiveNames.set(key,row.archive);
      if(!zip){absentArchive++;continue;}
      seenArchives.add(key);
      const entry=zip.entries.get(norm(row.member));
      if(!entry){missing++;continue;}
      tasks.push({kind:'photo',row,zip,entry});
    }
    const photoCount=tasks.length;
    if(byId('results').checked) for(const row of results.values()) tasks.push({kind:'result',row});
    if(version!==revision) return;
    selection=tasks;
    const lines=['선택된 사진 '+koreanNumber(photoCount)+'장 · 입상 기록 '+koreanNumber(tasks.length-photoCount)+'건'];
    if(absentArchive||missing) lines.push('미선택 ZIP의 사진 '+koreanNumber(absentArchive)+'장 · 선택한 ZIP에서 찾지 못한 사진 '+koreanNumber(missing)+'장');
    const needed=[...archiveNames].filter(([key])=>!seenArchives.has(key)).map(([,name])=>name);
    if(needed.length) lines.push('추가로 선택할 수 있는 ZIP: '+needed.join(', '));
    const unused=[...zips].filter(([key])=>!archiveNames.has(key)).map(([,zip])=>zip.file.name);
    if(unused.length) lines.push('색인과 맞지 않는 ZIP: '+unused.join(', '));
    byId('summary').textContent=lines.join('\n');byId('start').disabled=!tasks.length;
  } catch(error) {if(version===revision) byId('summary').textContent='파일 확인 실패 · '+error.message;}
}

function setRunning(running) {
  runActive=running;
  for(const id of ['manifest','archives','results']) byId(id).disabled=running;
  byId('start').disabled=running || !selection?.length; byId('stop').disabled=!running;
}
async function restore() {
  if(runActive || !selection?.length) return;
  const tasks=selection, counts={created:0,upgraded:0,existing:0,errors:0}; let completed=0;
  stopRequested=false;setRunning(true);byId('errors').hidden=true;byId('error-list').replaceChildren();
  const show=()=>{byId('counts').textContent='신규 '+koreanNumber(counts.created)+' · 원본 교체 '+koreanNumber(counts.upgraded)+' · 이미 저장됨 '+koreanNumber(counts.existing)+' · 오류 '+koreanNumber(counts.errors);
    byId('meter').value=completed;byId('state').textContent='처리 중 '+koreanNumber(completed)+' / '+koreanNumber(tasks.length);};
  byId('meter').max=tasks.length; show();
  let blocked='';
  const note=(item,error)=>{
    counts.errors++;byId('errors').hidden=false;
    if(counts.errors<=30){const li=document.createElement('li');li.textContent=item.row.title+' · '+error.message;byId('error-list').append(li);}
    if([401,403].includes(error.status)) blocked='운영진 로그인을 다시 확인해 주세요.';
    else if(error instanceof TypeError || error.status===429 || error.status>=500) blocked='서버 연결을 확인한 뒤 복원을 다시 시작해 주세요.';
  };
  try {
    for(let first=0;first<tasks.length && !stopRequested && !blocked;first+=80){
      const block=tasks.slice(first,first+80);
      const preflight=await request('/api/import/check',jsonPost({sourceIds:block.map(item=>item.row.sourceId),videoSourceIds:block.filter(item=>item.kind==='result' && item.row.youtube).map(item=>item.row.sourceId)}));
      expect(Array.isArray(preflight.existing),'서버에서 원본 저장 여부를 확인하지 못했습니다.');
      const existing=new Set(preflight.existing);
      const next=block.filter(item=>!existing.has(item.row.sourceId));
      counts.existing+=block.length-next.length;completed+=block.length-next.length;show();
      let cursor=0;
      async function worker(){
        while(cursor<next.length && !stopRequested && !blocked){
          const item=next[cursor++];
          try {
            const result = item.kind==='result'
              ? await request('/api/import/result',jsonPost(item.row))
              : await request('/api/import/photo',{method:'POST',body:await photoBody(item)});
            expect(typeof result.created==='boolean','서버에서 저장 결과를 확인하지 못했습니다.');
            if(result.created) counts.created++;else if(result.upgraded) counts.upgraded++;else counts.existing++;
          } catch(error) { note(item,error); }
          completed++;show();
        }
      }
      await Promise.all([worker(),worker()]);
    }
    byId('state').textContent=blocked || (stopRequested?'복원을 일시 정지했습니다.':counts.errors?'처리를 마쳤습니다. 오류 항목을 확인하세요.':'선택한 항목의 복원이 끝났습니다.');
  } catch(error){byId('state').textContent='복원 중단 · '+error.message;}
  finally {setRunning(false);byId('start').textContent='다시 확인하고 복원';}
}
async function initialize(){
  const gate=byId('gate');
  try{
    const me=await request('/api/me');
    if(me.status!=='approved'||!me.admin){
      gate.replaceChildren();const message=document.createElement('p'),anchor=document.createElement('a');
      const anonymous=me.status==='anonymous';
      message.textContent=anonymous?'클럽 운영진 계정으로 로그인해 주세요.':'승인된 클럽 운영진만 사용할 수 있습니다.';
      anchor.textContent=anonymous?'운영진 로그인':'회원 라운지로';anchor.className='gate-link';
      anchor.href=anonymous?'/signin-with-chatgpt?return_to=%2Farchive-import':'/members';anchor.target='_top';gate.append(message,anchor);return;
    }
    gate.hidden=true;byId('workspace').hidden=false;
    for(const id of ['manifest','archives','results']) byId(id).addEventListener('change',selectFiles);
    byId('start').addEventListener('click',restore);byId('stop').addEventListener('click',()=>{stopRequested=true;byId('stop').disabled=true;byId('state').textContent='진행 중인 항목을 마치고 정지합니다.';});
    window.addEventListener('beforeunload',event=>{if(runActive){event.preventDefault();event.returnValue='';}});
  } catch(error){gate.textContent='운영진 권한을 확인하지 못했습니다. '+error.message;}
}
if(typeof document!=='undefined') initialize();
