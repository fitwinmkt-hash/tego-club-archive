import { createPhotoMosaic, mosaicCapacity } from './tego-mosaic.js';

const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const dialogContent = document.querySelector('#dialog-content');
const toast = document.querySelector('#toast');
const initial = new URLSearchParams(location.search);
const photoTypes = ['일상', 'TEGO Championship', '대외 개인전', '단체전', '기타'];
const archivePhotoTypes = [...photoTypes, '미분류'];
const resultTypes = ['TEGO Championship', '대외 개인전', '단체전'];
const state = {
  me: null,
  tab: ['results', 'admin'].includes(initial.get('tab')) ? initial.get('tab') : 'photos',
  page: 1,
  photoView: 'mosaic',
  filters: { q: '', year: '', category: '', mine: false, videos: initial.get('videos') === '1' },
  revision: 0
};
let toastTimer;
let nextId = 0;
const idFor = () => 'field-' + (++nextId);
const dates = new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Seoul', year:'numeric',month:'2-digit',day:'2-digit'});
const today = () => dates.format(new Date());
const displayDate = date => String(date || '').replaceAll('-', '. ');
const printable = value => typeof value === 'string' ? value.trim() : '';

function el(tag, className, value) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value != null) node.textContent = value;
  return node;
}
function group(className, ...children) { const node = el('div', className); node.append(...children.filter(Boolean)); return node; }
function button(label, cls, run) {
  const btn = el('button', cls, label);
  btn.type = 'button';
  if(run) btn.addEventListener('click', run);
  return btn;
}
function link(label, href, cls, external = false) {
  const anchor = el('a', cls, label);
  anchor.href = href;
  if(external) { anchor.target = '_blank'; anchor.rel = 'noopener noreferrer'; }
  return anchor;
}
function notice(message) { clearTimeout(toastTimer); toast.textContent = message; toastTimer = setTimeout(() => {toast.textContent = '';}, 4200); }
async function api(path, options = {}) {
  const config = { credentials:'same-origin', cache:'no-store', ...options };
  if (config.json) {
    config.headers = { ...config.headers, 'Content-Type':'application/json' };
    config.body = JSON.stringify(config.json);
    delete config.json;
  }
  const response = await fetch(path, config);
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok) {
    const message = printable(data.error) || ({
      401:'다시 로그인해 주세요.', 403:'이 작업을 할 수 있는 회원 권한이 필요합니다.',
      404:'기록을 찾을 수 없습니다.', 413:'파일이 너무 큽니다.', 429:'잠시 후 다시 시도해 주세요.'
    }[response.status]) || '요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.';
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return data;
}
function inputField(label, kind, opts = {}) {
  const id = idFor();
  const wrap = el('div', 'field' + (opts.wide ? ' wide' : ''));
  const caption = el('label', '', label); caption.htmlFor = id;
  const input = el(kind === 'select' ? 'select' : 'input'); input.id = id;
  if (kind === 'select') {
    for (const option of opts.choices) {
      const item = typeof option === 'string' ? {value:option, label:option} : option;
      input.add(new Option(item.label, item.value));
    }
  } else input.type = kind;
  for (const key of ['required','maxLength','placeholder','accept','autocomplete','min','max','value']) {
    if(opts[key] != null) input[key] = opts[key];
  }
  wrap.append(caption, input);
  return {wrap, input};
}
function checkField(label, checked) {
  const wrap = el('label','check');
  const input = el('input'); input.type = 'checkbox'; input.checked = checked;
  wrap.append(input, document.createTextNode(label));
  return {wrap,input};
}
function loginAnchor() {
  const returnTo = '/members' + location.search;
  const a = link('ChatGPT로 로그인', '/signin-with-chatgpt?return_to=' + encodeURIComponent(returnTo), 'primary');
  a.target = '_top'; return a;
}
function logoutAnchor() {
  const a = link('로그아웃', '/signout-with-chatgpt?return_to=%2Fmembers', 'text-btn');
  a.target = '_top'; return a;
}
function renderFieldError(message) { const node = el('p','error',message); node.setAttribute('role','alert'); return node; }
function onSubmit(form, submitter, err, action, label) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if(submitter.disabled) return;
    err.textContent = '';
    submitter.disabled = true;
    const oldLabel = submitter.textContent;
    if (label) submitter.textContent = label;
    try { await action(); }
    catch(error) { err.textContent = error.message || '요청을 처리하지 못했습니다.'; }
    finally { submitter.disabled = false; submitter.textContent = oldLabel; }
  });
}
function submitButton(label) {const b = button(label, 'primary'); b.type = 'submit'; return b;}
function fillDialog(title, children, wide = false) {
  const head = el('h2','',title); head.id = 'dialog-title';
  const close = button('×','close',() => dialog.close()); close.setAttribute('aria-label','닫기');
  dialog.classList.toggle('preview',wide);
  dialogContent.replaceChildren(group('dialog-head', head, close), ...children);
  if(!dialog.open) dialog.showModal();
}
dialog.addEventListener('click', e => {
  if(e.target !== dialog) return;
  const b = dialog.getBoundingClientRect();
  if(e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) dialog.close();
});
dialog.addEventListener('close',() => dialogContent.replaceChildren());
function gateCard(title, explanation) {
  const main = el('div','gate-main'); main.append(el('div','over','MEMBER ACCESS'),el('h2','',title),el('p','subtle',explanation));
  const side = el('aside','gate-side');
  const qr = el('img','qr'); qr.src='/assets/member-qr.png'; qr.alt='TEGO 회원 공간 접속 QR 코드'; qr.width = 104; qr.height=104;
  const saveQr = link('QR 코드 내려받기','/assets/member-qr.png'); saveQr.download='TEGO-회원-QR.png';
  side.append(qr,el('h3','','회원 접속 QR'),saveQr);
  app.replaceChildren(group('gate',main,side));
  return main;
}
function renderGate() {
  const {status,name,email} = state.me;
  if(status === 'anonymous') {
    const main = gateCard('회원 로그인','회원은 로그인 후 사진을 올리거나 경기 기록을 열람하고 등록할 수 있습니다.');
    main.append(group('actions',loginAnchor()));
    return;
  }
  if(status === 'pending' || status === 'revoked') {
    const pending = status === 'pending';
    const main=gateCard(pending ? '회원 승인을 기다리고 있습니다' : '회원 접근이 중지되었습니다', pending ?
      (name || '회원') + '님의 신청을 접수했습니다. 운영자가 승인한 뒤 아래에서 승인 상태를 확인해 주세요.' :
      '회원 정보 확인이 필요합니다. TEGO 운영진에게 문의해 주세요.');
    main.append(group('actions',button('상태 확인','primary',loadMe),logoutAnchor()));
    return;
  }
  if(status !== 'none') { throw new Error('회원 상태를 확인할 수 없습니다.'); }
  const main=gateCard('클럽 회원으로 가입하기','운영자가 회원 명단과 대조할 수 있도록 클럽에서 사용하는 이름을 입력해 주세요.');
  const form=el('form','stack');
  const field=inputField('회원 이름','text',{required:true,maxLength:50,autocomplete:'name',value:name && name !== email ? name : ''});
  const err=renderFieldError(''),submit=submitButton('가입 신청');
  form.append(field.wrap,err,group('actions',submit,logoutAnchor()));
  onSubmit(form,submit,err,async()=>{await api('/api/membership',{method:'POST',json:{name:field.input.value.trim()}});await loadMe();});
  main.append(form);
}
async function loadMe() {
  const rev=++state.revision; app.setAttribute('aria-busy','true');
  try {
    const me = await api('/api/me');
    if(rev !== state.revision) return;
    state.me=me;
    if (me.status === 'anonymous' && !initial.has('manage') && !initial.has('tab')) {
      window.location.replace('/photos');
      return;
    }
    if(me.status === 'approved') {
      if(state.tab==='admin' && !me.admin) state.tab='photos';
      renderMember();
    } else renderGate();
  } catch (error) {
    if(rev !== state.revision) return;
    const main=gateCard('회원 정보를 불러오지 못했습니다',error.message);
    main.append(group('actions',button('다시 시도','primary',loadMe)));
  } finally { if(rev === state.revision || state.me?.status==='approved') app.setAttribute('aria-busy','false'); }
}
function switchTab(tab) {
  state.revision++;
  state.tab=tab; state.page=1;
  state.filters={q:'',year:'',category:'',mine:false,videos:false};
  const query=new URLSearchParams(); if(tab!=='photos') query.set('tab',tab);
  history.replaceState(null,'','/members' + (query.size ? '?' + query : ''));
  renderMember();
}
function renderMember() {
  const me=state.me;
  const account=group('member-account',el('span','dot'),el('strong','',(me.name || '클럽 회원')+'님'),me.admin ? el('span','','운영자') : null);
  const bar=group('memberbar',account,logoutAnchor());
  const tabs=el('nav','tabs');tabs.setAttribute('aria-label','회원 공간 메뉴');
  const labels=[['photos','사진 보관함'],['results','입상·경기 영상']];
  if(me.admin) labels.push(['admin','회원 관리']);
  labels.forEach(([tab,label])=>{
    const b=button(label,'tab' + (state.tab===tab ? ' active' : ''),()=>switchTab(tab));
    if(state.tab===tab) b.setAttribute('aria-current','page');
    tabs.append(b);
  });
  const workspace=el('section','workspace'); workspace.id='records';
  app.replaceChildren(bar,tabs,workspace);
  if(state.tab==='admin') renderAdmin(workspace);
  else renderCollection(workspace);
}
function renderCollection(workspace) {
  const photos=state.tab==='photos';
  const title=el('h2','section-title',photos ? '사진 보관함' : '입상·경기 영상');
  const subtitle=el('p','subtle',photos ? '연도와 분류로 코트의 기억을 찾아보세요.' : '클럽 챔피언십과 대외 대회에서 남긴 개인·단체전 기록입니다.');
  const add=button(photos ? '+ 사진 올리기' : '+ 입상 기록 등록','primary',()=>openRecordForm(photos));
  const filter=el('form','filter'); filter.setAttribute('aria-label','기록 검색 및 필터');
  const f=state.filters;
  const years=[{value:'',label:'모든 연도'}];
  for(let y=Number(today().slice(0,4));y>=2016;y--) years.push(String(y));
  const search=inputField('검색','search',{value:f.q,maxLength:100,placeholder:photos ? '사진 제목, 회원 이름' : '대회명, 회원 이름, 입상 성적',wide:true});
  const year=inputField('연도','select',{choices:years,value:f.year});
  const category=inputField('분류','select',{choices:[{value:'',label:'모든 분류'},...(photos ? archivePhotoTypes : resultTypes)],value:f.category});
  const mine=checkField('내 기록',f.mine),videos=checkField('영상 있는 기록',f.videos);
  const searchButton=submitButton('조회'); searchButton.className='secondary';
  const noFilters=button('초기화','text-btn',()=>{
    state.filters={q:'',year:'',category:'',mine:false,videos:false};state.page=1;
    history.replaceState(null,'','/members' + (photos ? '' : '?tab=results'));
    renderMember();
  });
  filter.append(search.wrap,year.wrap,category.wrap,mine.wrap);
  if(!photos) filter.append(videos.wrap);
  filter.append(searchButton,noFilters);
  const list=el('div','collection');
  const update=()=>{
    state.filters={q:search.input.value.trim(),year:year.input.value,category:category.input.value,mine:mine.input.checked,videos:!photos && videos.input.checked};
    state.page=1;
    if(!photos) history.replaceState(null,'', '/members?tab=results' + (state.filters.videos ? '&videos=1&manage=1':''));
    loadRecords(list,photos);
  };
  filter.addEventListener('submit',e=>{e.preventDefault();update();});
  for(const control of [year,category,mine,...(photos ? [] : [videos])]) control.input.addEventListener('change',update);
  workspace.replaceChildren(group('tab-head',group('',title,subtitle),add),filter,list);
  loadRecords(list,photos);
}
function safeAssetURL(value,id) {
  if(typeof value !== 'string' || !id || !value.startsWith('/api/') || value.startsWith('//')) return null;
  const url=new URL(value,location.origin);
  return url.origin===location.origin ? url.pathname + url.search : null;
}
function safeVideo(url) {
  try {
    const u=new URL(url);
    if(!['http:','https:'].includes(u.protocol) || u.username || u.password || u.port) return null;
    const host=u.hostname.toLowerCase();
    let id='';
    if(host === 'youtu.be') id=u.pathname.slice(1);
    if(['youtube.com','www.youtube.com','m.youtube.com','www.youtube-nocookie.com'].includes(host)) {
      if(u.pathname === '/watch') id=u.searchParams.get('v') || '';
      else { const m=u.pathname.match(/^\/(?:shorts|live|embed)\/([a-zA-Z0-9_-]+)\/?$/); if(m) id=m[1]; }
    }
    return /^[a-zA-Z0-9_-]{11}$/.test(id) ? 'https://www.youtube.com/watch?v='+id : null;
  } catch {return null;}
}
function photoCard(item) {
  const card=button('','photo-card',()=>openPhoto(item));
  const src=safeAssetURL(item.thumbUrl || item.fileUrl,item.id);
  if(src) { const img=el('img');img.loading='lazy';img.decoding='async';img.alt='';img.src=src;card.append(item.previewOnly ? group('preview-tile',img) : img); }
  card.setAttribute('aria-label',(item.title || '클럽 사진')+' 크게 보기');
  return card;
}
function mosaicTile(item) {
  const tile=button('', '', ()=>openPhoto(item));
  const label=[item.title || '클럽 사진', displayDate(item.date), item.category].filter(Boolean).join(' · ');
  tile.setAttribute('aria-label',label+' 크게 보기');
  const src=safeAssetURL(item.thumbUrl || item.fileUrl,item.id);
  if(src) {
    const img=el('img');
    img.alt=''; img.loading='lazy'; img.decoding='async'; img.src=src;
    tile.append(img);
  }
  return tile;
}

function photoCollection(items, count) {
  const view=el('div','photo-view');
  const content=el('div','photo-view-content');
  const switches=group('photo-view-switch');
  switches.setAttribute('role','group');
  switches.setAttribute('aria-label','사진 표시 방식');
  const options=[['mosaic','모자이크'],['grid','목록']];
  const controls=options.map(([mode,label])=>button(label,'view-switch',()=>{
    state.photoView=mode;
    renderView();
  }));
  switches.append(...controls);
  const help=el('p','mosaic-hint','사진을 선택하면 크게 볼 수 있습니다.');
  const renderView=()=>{
    options.forEach(([mode],i)=>controls[i].setAttribute('aria-pressed',String(mode===state.photoView)));
    const isMosaic=state.photoView==='mosaic';
    help.hidden=!isMosaic;
    if(isMosaic) content.replaceChildren(createPhotoMosaic(items,mosaicTile));
    else {
      const grid=el('div','grid');
      for(const item of items) grid.append(photoCard(item));
      content.replaceChildren(grid);
    }
  };
  view.append(group('photo-view-head',count,switches),help,content);
  renderView();
  return view;
}

function resultDetails(item) {
  const [placing, ...legacyNames] = (item?.placing || '').split(/\s+\|\s+/);
  return {placing, names:item?.memberNames ?? legacyNames.join(' | ')};
}
function resultPhotoPicker(current) {
  const field = inputField('입상 사진 (선택)','select',{choices:[{value:'',label:'사진 없음'}]});
  const select = field.input;
  const preview = el('img');
  preview.alt = '선택한 입상 사진';
  preview.width = 120;
  const refresh = () => {
    preview.hidden = !select.value;
    if (select.value) preview.src = '/api/photos/'+encodeURIComponent(select.value)+'/thumb';
    else preview.removeAttribute('src');
  };
  if (current) {
    select.add(new Option('현재 선택한 사진',current));
    select.value = current;
  }
  select.addEventListener('change',refresh);
  refresh();
  let nextPage = 1;
  const status = el('span','subtle');
  status.setAttribute('role','status');
  const more = button('사진 더 불러오기','mini',load);
  async function load() {
    more.disabled = true;
    status.textContent = '내 사진을 불러오는 중…';
    try {
      const data = await api('/api/photos?mine=1&pageSize=72&page='+nextPage);
      for (const photo of data.items) {
        const label = [displayDate(photo.date),photo.title || 'TEGO 사진'].filter(Boolean).join(' · ');
        if (photo.id===current) select.options[1].text = label;
        else select.add(new Option(label,photo.id));
      }
      more.hidden = nextPage*data.pageSize >= data.total;
      more.textContent = '사진 더 불러오기';
      nextPage++;
      status.textContent = data.total ? '' : '사진 보관함에 올린 내 사진이 없습니다.';
    } catch (error) {
      status.textContent = error.message;
      more.hidden = false;
      more.textContent = '내 사진 다시 불러오기';
    } finally {
      more.disabled = false;
    }
  }
  field.wrap.append(preview, status, more);
  load();
  return field;
}
function resultRow(item) {
  const row=el('article','result-row');
  const {placing,names}=resultDetails(item);
  const body=group('body',el('span','meta',[displayDate(item.date),item.category].filter(Boolean).join(' · ')),el('h3','',item.title || '대회 기록'),el('p','rank',[placing,names].filter(Boolean).join(' · ')));
  if(item.photoId) {
    const photoPath = '/api/photos/'+encodeURIComponent(item.photoId);
    const photo = link('',photoPath+'/file');
    photo.setAttribute('aria-label',(item.title || '입상')+' 사진 크게 보기');
    const image=el('img'); image.src=photoPath+'/thumb'; image.width=90; image.alt=''; image.loading='lazy';
    photo.append(image); body.prepend(photo);
  }
  const tags=group('tags');
  const video=safeVideo(item.youtube);
  if(video) { const a=link('YouTube에서 보기 ↗',video,'mini',true); a.setAttribute('aria-label',(item.title||'경기')+' YouTube에서 보기 (새 창)'); tags.append(a); }
  if(item.mine || state.me.admin) tags.append(button('수정','mini',()=>openRecordForm(false,item)),button('삭제','text-btn',()=>confirmDelete(false,item)));
  row.append(body,tags);return row;
}
function openPhoto(item) {
  const src=safeAssetURL(item.fileUrl,item.id);
  if(!src) {notice('사진을 불러올 수 없습니다.');return;}
  const image=el('img','fullphoto');image.src=src;image.alt=item.title || '클럽 사진';
  const actions=group('dialog-actions',link(item.previewOnly?'미리보기 열기 ↗':'원본 열기 ↗',src,'secondary',true));
  if(item.mine || state.me.admin) actions.append(button('사진 정보 수정','mini',()=>openRecordForm(true,item)),button('삭제','text-btn',()=>confirmDelete(true,item)));
  fillDialog('사진 크게 보기',[image,actions],true);
}
async function loadRecords(target,photos) {
  const rev=++state.revision;
  // The protected API returns 24 records per page. Read only the consecutive
  // pages needed for this wordmark and keep the ordinary grid on the same set.
  const pagesPerView=photos ? mosaicCapacity/24 : 1;
  const firstPage=(state.page-1)*pagesPerView+1;
  const query=new URLSearchParams({page:String(firstPage)});
  for(const k of ['q','year','category']) if(state.filters[k]) query.set(k,state.filters[k]);
  if(state.filters.mine) query.set('mine','1');
  if(!photos && state.filters.videos) query.set('withVideo','1');
  target.replaceChildren(el('p','notice','기록을 불러오고 있습니다…'));target.setAttribute('aria-busy','true');
  try {
    const data=await api('/api/'+(photos?'photos':'results')+'?'+query);
    if(rev!==state.revision || !target.isConnected)return;
    const total=Number(data.total || 0), size=Number(data.pageSize || 24);
    const pageCount=Math.ceil(total/size),end=Math.max(1,Math.ceil(pageCount/pagesPerView));
    if(state.page>end){state.page=end;loadRecords(target,photos);return;}
    let items=data.items || [];
    if(photos && firstPage<pageCount) {
      const requests=[];
      for(let page=firstPage+1;page<=Math.min(firstPage+pagesPerView-1,pageCount);page++) {
        const next=new URLSearchParams(query);
        next.set('page',page);
        requests.push(api('/api/photos?'+next));
      }
      const more=await Promise.all(requests);
      if(rev!==state.revision || !target.isConnected)return;
      items=[...new Map([items,...more.map(part=>part.items)].flat().map(item=>[item.id,item])).values()];
    }
    const count=el('p','statusline',total.toLocaleString('ko-KR')+(photos?'장의 사진':'개의 기록'));
    if(photos && items.length) target.replaceChildren(photoCollection(items,count));
    else if(items.length) {
      const list=el('div','stream');
      for(const item of items) list.append(resultRow(item));
      target.replaceChildren(count,list);
    } else {
      const empty=Object.values(state.filters).some(Boolean) ? '검색 조건에 맞는 기록이 없습니다. 필터를 바꿔 보세요.' : (photos?'아직 사진이 없습니다. 첫 사진을 올려 주세요.':'아직 등록된 입상 기록이 없습니다. 대회 결과와 영상 링크를 남겨 주세요.');
      target.replaceChildren(count,el('p','empty',empty));
    }
    if(end>1) {
      const turn=n=>{state.page=n;loadRecords(target,photos);document.querySelector('.tab-head')?.scrollIntoView({block:'start'});};
      const prev=button('이전','mini',()=>turn(state.page-1)),next=button('다음','mini',()=>turn(state.page+1));
      prev.disabled=state.page===1;next.disabled=state.page===end;
      target.append(group('paging',prev,el('span','',state.page+' / '+end),next));
    }
  } catch(error) {
    if(rev!==state.revision || !target.isConnected) return;
    if(error.status===401 || error.status===403){await loadMe();return;}
    target.replaceChildren(renderFieldError(error.message),button('다시 불러오기','text-btn',()=>loadRecords(target,photos)));
  } finally {if(rev===state.revision)target.setAttribute('aria-busy','false');}
}
function openRecordForm(photos,item=null) {
  const form=el('form','stack'), edit=Boolean(item);
  const title=inputField(photos?'사진 제목 (선택)':'대회명','text',{required:!photos,maxLength:120,value:item?.title || '',placeholder:photos?'예: 가을 정기모임':'대회 공식 명칭'});
  const partialDate=edit && /^\d{4}(?:-\d{2})?$/.test(item.date);
  const date=inputField((photos?'촬영일':'대회일') + (partialDate?' (기록된 날짜 범위)':''),partialDate?'text':'date',{
    required:true,min:'1900-01-01',max:today(),value:item?.date || today(),placeholder:partialDate?'YYYY, YYYY-MM 또는 YYYY-MM-DD':undefined
  });
  if(partialDate) date.input.pattern='[0-9]{4}(-[0-9]{2}(-[0-9]{2})?)?';
  const category=inputField('분류','select',{choices:photos?(edit?archivePhotoTypes:photoTypes):resultTypes,value:item?.category || (photos?photoTypes[0]:resultTypes[0])});
  const file=photos&&!edit ? inputField('사진 파일 · JPG, PNG, WebP · 최대 15 MB','file',{required:true,accept:'image/jpeg,image/png,image/webp'}) : null;
  const {placing:previousPlacing,names:previousMembers}=resultDetails(item);
  const photoChoice=photos?null:resultPhotoPicker(item?.photoId);
  const placing=photos?null:inputField('입상 성적','text',{required:true,maxLength:80,value:previousPlacing,placeholder:'예: 우승, 준우승, 입상'});
  const people=photos?null:inputField('TEGO 입상 회원 또는 팀 이름','text',{required:!edit,maxLength:220,value:previousMembers,placeholder:'회원 이름은 쉼표로 구분'});
  const video=photos?null:inputField('YouTube 경기 영상 주소 (선택)','url',{maxLength:1000,value:item?.youtube || '',placeholder:'https://www.youtube.com/watch?v=…'});
  if(file) form.append(file.wrap, el('p','subtle','올린 사진은 공개 사진 보관함에 표시됩니다.'));
  form.append(title.wrap,date.wrap,category.wrap);
  if(placing) form.append(placing.wrap,people.wrap,photoChoice.wrap,video.wrap,el('p','subtle','입상 기록과 경기 영상은 누구나 볼 수 있습니다.'));
  const err=renderFieldError(''),submit=submitButton(edit?'수정 저장':photos?'사진 올리기':'입상 기록 등록');
  form.append(err,group('dialog-actions',submit,button('취소','secondary',()=>dialog.close())));
  onSubmit(form,submit,err,async()=>{
    const info={title:title.input.value.trim(),date:date.input.value,category:category.input.value};
    if(!photos && !info.title) throw new Error('대회명을 입력해 주세요.');
    if(placing) {
      const names=people.input.value.trim();
      const rank=placing.input.value.trim();
      if(!rank) throw new Error('입상 성적을 입력해 주세요.');
      if(!edit && !names) throw new Error('입상한 TEGO 회원 또는 팀 이름을 입력해 주세요.');
      info.placing=rank;
      info.memberNames=names;
      info.photoId=photoChoice.input.value || null;
      const raw=video.input.value.trim();
      info.youtube=raw?safeVideo(raw):'';
      if(raw && !info.youtube)throw new Error('영상 한 편의 YouTube 주소를 입력해 주세요.');
    }
    const url='/api/'+(photos?'photos':'results')+(edit?'/'+encodeURIComponent(item.id):'');
    if(file) {
      const picture=file.input.files[0];
      if(!picture || !['image/jpeg','image/png','image/webp'].includes(picture.type))throw new Error('JPG, PNG 또는 WebP 사진을 선택해 주세요.');
      if(picture.size>15*1024*1024)throw new Error('15 MB 이하의 사진을 선택해 주세요.');
      const body=new FormData();
      for(const [name,value] of Object.entries(info))body.append(name,value);
      body.append('file',picture);
      const thumb=await thumbnail(picture);
      if(thumb)body.append('thumb',thumb,'thumbnail.jpg');
      await api(url,{method:'POST',body});
    } else await api(url,{method:edit?'PATCH':'POST',json:info});
    dialog.close();
    notice(edit?'수정했습니다.':photos?'사진을 올렸습니다.':'입상 기록을 등록했습니다.');
    if(!edit) {state.page=1;state.filters={q:'',year:'',category:'',mine:false,videos:false};history.replaceState(null,'',photos?'/members':'/members?tab=results');}
    renderMember();
  },file?'업로드 중…':'저장 중…');
  fillDialog(edit?(photos?'사진 정보 수정':'입상 기록 수정'):(photos?'사진 올리기':'입상 기록 등록'),[form]);
}
async function thumbnail(file) {
  if(!('createImageBitmap' in window))return null;
  let img;
  try {
    img=await createImageBitmap(file);
    const scale=Math.min(1,520/Math.max(img.width,img.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0,canvas.width,canvas.height);
    return await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.80));
  } catch {return null;} finally {img?.close();}
}
function confirmDelete(photos,item) {
  const form=el('form','stack'),submit=submitButton('삭제하기');submit.className='danger';
  const err=renderFieldError('');
  form.append(el('p','subtle','“'+(item.title || '기록')+'”을 삭제하면 되돌릴 수 없습니다.'),err,group('dialog-actions',submit,button('취소','secondary',()=>dialog.close())));
  onSubmit(form,submit,err,async()=>{
    await api('/api/'+(photos?'photos':'results')+'/'+encodeURIComponent(item.id),{method:'DELETE'});
    dialog.close();notice('삭제했습니다.');renderMember();
  });
  fillDialog(photos?'사진을 삭제할까요?':'입상 기록을 삭제할까요?',[form]);
}
async function renderAdmin(workspace) {
  const rev=++state.revision;
  const list=el('div','stream');
  const refresh=button('새로고침','secondary',()=>renderAdmin(workspace));
  workspace.replaceChildren(group('tab-head',group('',el('h2','section-title','회원 관리'),el('p','subtle','가입 신청자 이름을 클럽 명단과 확인한 뒤 승인해 주세요.')),group('tags',link('기존 아카이브 일괄 복원','/archive-import','secondary'),refresh)),list);
  list.replaceChildren(el('p','notice','회원 명단을 불러오고 있습니다…'));
  try {
    const data=await api('/api/admin/members');
    if(rev!==state.revision || !list.isConnected)return;
    list.replaceChildren();
    const priority={pending:0,approved:1,revoked:2};
    const entries=[...(data.items || [])].sort((a,b)=>(priority[a.status]??3)-(priority[b.status]??3));
    const statusNames={approved:'승인',pending:'승인 대기',revoked:'접근 중지'};
    if(!entries.length)list.append(el('p','empty','접수된 회원 신청이 없습니다.'));
    for(const member of entries) {
      const controls=group('tags');
      if(member.id !== state.me.id) {
        if(member.status!=='approved')controls.append(button('승인','mini',()=>changeMember(workspace,member,'approved')));
        if(member.status!=='revoked')controls.append(button(member.status==='pending'?'신청 거절':'접근 중지','text-btn',()=>changeMember(workspace,member,'revoked')));
      }
      list.append(group('person-row',group('body',el('strong','',member.name || '이름 미등록'),el('p','meta',[member.email,statusNames[member.status] || member.status].filter(Boolean).join(' · '))),controls));
    }
  } catch(error) {
    if(rev!==state.revision || !list.isConnected)return;
    list.replaceChildren(renderFieldError(error.message));
  }
}
function changeMember(workspace,member,status) {
  const approval=status==='approved';
  const form=el('form','stack'),err=renderFieldError('');
  const submit=submitButton(approval?'회원 승인':'접근 중지');if(!approval)submit.className='danger';
  form.append(el('p','subtle',(member.name || member.email || '이 회원')+(approval?'님의 사진 업로드와 회원 경기 기록 열람·등록을 허용합니다.':'님의 사진 업로드와 회원 경기 기록 접근을 중지합니다.')),err,group('dialog-actions',submit,button('취소','secondary',()=>dialog.close())));
  onSubmit(form,submit,err,async()=>{
    await api('/api/admin/members/'+encodeURIComponent(member.id),{method:'POST',json:{status}});
    dialog.close();notice(approval?'회원을 승인했습니다.':'회원 접근을 중지했습니다.');await renderAdmin(workspace);
  });
  fillDialog(approval?'회원을 승인할까요?':'회원 접근을 중지할까요?',[form]);
}
// Returning with browser history must recheck current membership before showing archive data.
window.addEventListener('pagehide', () => {
  if (dialog.open) dialog.close();
  state.revision++;
  state.me = null;
  app.setAttribute('aria-busy','true');
  app.replaceChildren(el('p','loading','회원 정보를 확인하고 있습니다…'));
});
window.addEventListener('pageshow', event => { if (event.persisted) loadMe(); });
loadMe();
