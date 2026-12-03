// Uses Node 22.13+ and the same SQL migration as deployment.
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createCipheriv, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { unlistedPhotoSources } from '../server/photo-curation.mjs';
// The curation regression uses a synthetic source ID local to this test process.
const hiddenFixtureSource = 'sha256:' + '0'.repeat(64);
unlistedPhotoSources.push(hiddenFixtureSource);
const {handleApi:sourceHandler} = await import('../server/api.mjs');
const handleApi = process.env.TEGO_TEST_BUNDLE === '1'
  ? (await import('../dist/server/index.js')).default.fetch
  : sourceHandler;

function memoryD1() {
  const sqlite = new DatabaseSync(':memory:');
  const journal=JSON.parse(readFileSync(new URL('../drizzle/meta/_journal.json',import.meta.url),'utf8'));
  for (const entry of journal.entries) {
    sqlite.exec(readFileSync(new URL('../drizzle/'+entry.tag+'.sql',import.meta.url),'utf8'));
  }
  class Statement {
    constructor(query, params=[]) { this.query = query; this.params = params; }
    bind(...params) { return new Statement(this.query,params); }
    async first() { return sqlite.prepare(this.query).get(...this.params) ?? null; }
    async all() { return {results:sqlite.prepare(this.query).all(...this.params)}; }
    async run() { return sqlite.prepare(this.query).run(...this.params); }
  }
  return {
    prepare(query) { return new Statement(query); },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const responses = [];
        for (const statement of statements) responses.push(await statement.all());
        sqlite.exec('COMMIT'); return responses;
      } catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    }
  };
}
function memoryR2() {
  const map = new Map();
  return {
    async put(key, bytes) { map.set(key,await new Response(bytes).arrayBuffer()); },
    async get(key) { return map.has(key) ? {body:map.get(key),size:map.get(key).byteLength} : null; },
    async head(key) { return this.get(key); },
    async delete(keys) { for (const key of Array.isArray(keys)?keys:[keys]) map.delete(key); },
    size() { return map.size; }
  };
}
const origin = 'https://tego.example.test';
const chairHeaders = {'oai-authenticated-user-id':'chair','oai-authenticated-user-email':'chair@example.test'};
const tinyPNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVQI12P4/x8AAwMCAO+n22cAAAAASUVORK5CYII=', 'base64');
function photo(source, date = '2026-03-11') {
  const f = new FormData();
  f.set('file',new Blob([tinyPNG],{type:'image/png'}),'private.png');
  f.set('thumb',new Blob([tinyPNG],{type:'image/png'}),'thumb.png');
  f.set('title','테스트 사진'); f.set('category','일상'); f.set('date',date);
  if (source) f.set('sourceId',source);
  return f;
}

test('archive curation applies before pagination and file reads without removing stored originals',async()=>{
  const env={DB:memoryD1(),PHOTOS:memoryR2(),AUTH_ORIGIN:origin,ADMIN_EMAIL:'chair@example.test'};
  const get=(path,method='GET',headers=chairHeaders)=>sourceHandler(new Request(origin+path,{method,headers}),env);
  const hiddenSource=hiddenFixtureSource;
  assert.match(hiddenSource || '',/^sha256:[a-f0-9]{64}$/);
  const add=env.DB.prepare("INSERT INTO photos(id,source_id,title,date,category,owner_name,file_key,file_type,thumb_key,thumb_type) VALUES(?,?,'물통 옆 단체사진',?,'일상','TEGO','original','image/png','thumb','image/png')");
  const hiddenId=crypto.randomUUID();
  await add.bind(hiddenId,hiddenSource,'2026-11-30').run();
  await add.bind(crypto.randomUUID(),'retained-archive','2026-11-29').run();
  const memberId=crypto.randomUUID();
  await add.bind(memberId,null,'2026-11-28').run();
  for (let i=0;i<23;i++) await add.bind(crypto.randomUUID(),null,'2026-11-27').run();
  await env.PHOTOS.put('original',tinyPNG);
  await env.PHOTOS.put('thumb',tinyPNG);

  const query='/api/photos?year=2026&q='+encodeURIComponent('물통');
  const first=await (await get(query)).json();
  const second=await (await get(query+'&page=2')).json();
  assert.equal(first.total,25);
  assert.equal(first.items.length,24);
  assert.equal(second.total,25);
  assert.equal(second.items.length,1);
  const ids=new Set([...first.items,...second.items].map(row=>row.id));
  assert.equal(ids.size,25);
  assert.equal(ids.has(hiddenId),false);
  assert.equal(ids.has(memberId),true);
  for (const variant of ['file','thumb']) {
    for (const method of ['GET','HEAD']) {
      assert.equal((await get('/api/photos/'+hiddenId+'/'+variant,method)).status,404);
      assert.equal((await get('/api/photos/'+memberId+'/'+variant,method)).status,200);
    }
  }
  const expanded = await (await get(query+'&pageSize=72')).json();
  assert.equal(expanded.pageSize,72);
  assert.equal(expanded.items.length,expanded.total);
  assert.deepEqual(await (await get('/api/import/status','GET',chairHeaders)).json(),{total:1,originals:1,results:0});
  assert.equal((await env.DB.prepare("SELECT deleted FROM photos WHERE id=?").bind(hiddenId).first()).deleted,0);
  assert.equal(env.PHOTOS.size(),2);
});

test('the compact gallery validates the current list and sends only live preview slots', async()=>{
  const env = {DB:memoryD1(), AUTH_ORIGIN:origin, ADMIN_EMAIL:'chair@example.test'};
  const get = (path, headers=chairHeaders) => sourceHandler(new Request(origin+path,{headers}),env);
  const add = env.DB.prepare("INSERT INTO photos(id,source_id,title,date,category,owner_name,file_key,file_type) VALUES(?,?,'클럽','2026-11-30','일상','TEGO','original','image/webp')");
  const id = crypto.randomUUID(), memberId = crypto.randomUUID();
  await add.bind(id,'test-import').run();
  await add.bind(memberId,null).run();
  await add.bind(crypto.randomUUID(),hiddenFixtureSource).run();
  const path = '/api/photos/mosaic?format=atlas';
  const overview = await (await get('/api/photos/overview',{})).json();
  assert.deepEqual(Object.keys(overview).sort(),['colors','total']);
  assert.equal(overview.total,2);
  assert.equal(Buffer.from(overview.colors,'base64').length,3 * overview.total);
  assert.deepEqual(await (await get('/api/photos/overview?year=2019&q=private',{})).json(),overview);
  const response = await get(path);
  assert.match(response.headers.get('cache-control'),/private.*no-store/);
  const data = await response.json();
  assert.deepEqual(data.items.sort((a,b)=>a.id.localeCompare(b.id)),
    [{id,title:'클럽'},{id:memberId,title:'클럽'}].sort((a,b)=>a.id.localeCompare(b.id)));
  assert.equal((await get(path+'&mine=1',{})).status,401);
  assert.equal((await (await get(path+'&year=2019')).json()).items.length,0);
  const manifestTag = {...chairHeaders,'If-None-Match':response.headers.get('etag')};
  assert.equal((await get(path,manifestTag)).status,304);
  assert.equal((await get(path,{'If-None-Match':response.headers.get('etag')})).status,401);
  const image = await get(data.atlas.url);
  assert.equal(image.status,204);
  assert.match(image.headers.get('cache-control'),/private.*no-store/);
  assert.equal((await get(data.atlas.url,{'If-None-Match':'*'})).status,401);
  await env.DB.prepare('UPDATE photos SET deleted=1 WHERE id=?').bind(id).run();
  const revised = await (await get('/api/photos/overview',{})).json();
  assert.equal(revised.total,1);
  assert.equal(Buffer.from(revised.colors,'base64').length,3);
  assert.deepEqual((await (await get(path,manifestTag)).json()).items,[{id:memberId,title:'클럽'}]);
  assert.equal((await get(data.atlas.url)).status,204);
});

test('sign-in alone cannot unlock any detailed photo feed or file', async()=>{
  const env = {DB:memoryD1(), AUTH_ORIGIN:origin};
  const id = crypto.randomUUID();
  for (const status of ['pending','revoked']) {
    await env.DB.prepare('INSERT INTO members(id,name,status) VALUES(?,?,?)').bind(status,'회원',status).run();
  }
  for (const [actor,expected] of [['',401],['not-enrolled',403],['pending',403],['revoked',403]]) {
    const headers = {'If-None-Match':'*'};
    if (actor) headers['oai-authenticated-user-id'] = actor;
    for (const path of ['/api/photos','/api/photos/mosaic','/api/photos/mosaic?format=atlas',
      '/api/photos/mosaic-atlas','/api/photos/'+id+'/file','/api/photos/'+id+'/thumb']) {
      const methods = path.endsWith('/file') || path.endsWith('/thumb') || path.endsWith('-atlas') ? ['GET','HEAD'] : ['GET'];
      for (const method of methods) {
        const response = await handleApi(new Request(origin+path,{method,headers}),env);
        assert.equal(response.status,expected,actor+' '+method+' '+path);
        assert.match(response.headers.get('cache-control'),/private.*no-store/);
        assert.doesNotMatch(response.headers.get('content-type') || '',/^image\//);
      }
    }
  }
});

test('an approved member can open a launch photo directly before the first listing',async()=>{
  const id=crypto.randomUUID();
  const version='tego-2026-11-29-v1';
  const bytes=Buffer.from('preview image bytes');
  const manifest=Buffer.from(JSON.stringify({version,photos:[{
    id,sourceId:'original-1',date:'2024',category:'일상',title:'코트 단체사진',offset:0,length:bytes.length
  }],results:[]}));
  const size=Buffer.alloc(4); size.writeUInt32BE(manifest.length);
  const key=randomBytes(32),nonce=randomBytes(12);
  const cipher=createCipheriv('aes-256-gcm',key,nonce);
  cipher.setAAD(Buffer.from(version));
  const encrypted=Buffer.concat([nonce,cipher.update(Buffer.concat([size,manifest,bytes])),cipher.final(),cipher.getAuthTag()]);
  const env={DB:memoryD1(),AUTH_ORIGIN:origin,ADMIN_EMAIL:'chair@example.test',__LAUNCH_CIPHER:encrypted.toString('base64'),TEGO_LAUNCH_KEY:key.toString('base64')};
  const get=(path,headers=chairHeaders)=>sourceHandler(new Request(origin+path,{headers}),env);
  assert.equal((await get('/api/photos/'+id+'/file',{})).status,401);
  const image=await get('/api/photos/'+id+'/file');
  assert.equal(image.status,200);
  assert.deepEqual(Buffer.from(await image.arrayBuffer()),bytes);
  const listed=await (await get('/api/photos')).json();
  assert.equal(listed.total,1);
  assert.equal(listed.items[0].previewOnly,true);
  const thumb=await get(listed.items[0].thumbUrl);
  assert.equal(thumb.status,200);
  assert.deepEqual(Buffer.from(await thumb.arrayBuffer()),bytes);
});

test('private member workflows and archive import',async()=>{
  const env={DB:memoryD1(),PHOTOS:memoryR2(),AUTH_ORIGIN:origin,ADMIN_EMAIL:'chair@example.test',IMPORT_TOKEN:crypto.randomUUID()};
  function request(path,{actor='',method='GET',data,bearer,reqOrigin=origin,host=origin,pretendEmail}={}) {
    const headers=new Headers();
    if (actor) {
      headers.set('oai-authenticated-user-id',actor);
      headers.set('oai-authenticated-user-email',pretendEmail || actor+'@example.test');
    }
    if (method!=='GET' && reqOrigin) headers.set('Origin',reqOrigin);
    if (bearer) headers.set('Authorization','Bearer '+bearer);
    if (data && !(data instanceof FormData)) {
      headers.set('Content-Type','application/json');
      data=JSON.stringify(data);
    }
    return handleApi(new Request(host+path,{headers,method,body:data}),env);
  }
  const send = async (path,options,expected=200) => {
    const response=await request(path,options);
    const data=await response.json();
    assert.equal(response.status,expected,JSON.stringify({path,data})); return data;
  };
  assert.equal((await send('/api/me')).status,'anonymous');
  await send('/api/photos',{},401);
  await send('/api/photos?mine=1',{},401);
  await send('/api/photos?pageSize=73',{actor:'chair'},400);
  await send('/api/photos',{method:'POST',data:photo()},401);
  await send('/api/results',{},401);
  assert.equal((await send('/api/me',{actor:'chair',host:'https://untrusted.example.test'})).status,'anonymous');
  assert.equal((await send('/api/me',{actor:'chair'})).admin,true);
  assert.equal((await send('/api/me',{actor:'impersonator',pretendEmail:'chair@example.test.attacker.test'})).admin,false);
  assert.equal((await send('/api/membership',{actor:'new',method:'POST',data:{name:'회원'}})).status,'pending');
  await send('/api/photos',{actor:'new'},403);
  await send('/api/photos',{actor:'new',method:'POST',data:photo()},403);
  await send('/api/admin/members',{actor:'new'},403);
  await send('/api/admin/members/new',{actor:'chair',method:'POST',reqOrigin:'https://untrusted.example.test',data:{status:'approved'}},403);
  await send('/api/admin/members/new',{actor:'chair',method:'POST',reqOrigin:'',data:{status:'approved'}},403);
  await send('/api/admin/members/new',{actor:'chair',method:'POST',data:{status:'approved'}});
  const data={title:'대회 결과',date:'2026-11-03',category:'대외 개인전',placing:'준우승',youtube:'https://youtu.be/dQw4w9WgXcQ'};
  const result=await send('/api/results',{actor:'new',method:'POST',data},201);
  await send('/api/results',{actor:'new',method:'POST',data:{...data,youtube:'https://youtube.com.attacker.test/watch?v=dQw4w9WgXcQ'}},400);
  await send('/api/results',{actor:'new',method:'POST',data:{...data,date:'2025-02-29'}},400);
  assert.equal((await send('/api/results?withVideo=1&q='+encodeURIComponent('우승'),{actor:'new'})).items[0].youtube,'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await send('/api/results/'+result.id,{actor:'new',method:'PATCH',data:{...data,youtube:''}});
  assert.equal((await send('/api/results?withVideo=1',{actor:'new'})).total,0);
  await send('/api/membership',{actor:'other',method:'POST',data:{name:'다른 회원'}});
  await send('/api/admin/members/other',{actor:'chair',method:'POST',data:{status:'approved'}});
  await send('/api/results/'+result.id,{actor:'other',method:'DELETE'},403);
  await send('/api/results/'+result.id,{actor:'new',method:'DELETE'});
  assert.equal((await send('/api/results',{actor:'new'})).total,0);

  const upload=await send('/api/photos',{actor:'new',method:'POST',data:photo()},201);
  const item=(await send('/api/photos?year=2026&mine=1',{actor:'new'})).items[0];
  assert.equal(item.mine,true);
  assert.equal('file_key' in item,false);
  const raw=await request(item.fileUrl,{actor:'new'});
  assert.equal(raw.headers.get('Content-Type'),'image/png');
  assert.match(raw.headers.get('Cache-Control'),/no-store/);
  assert.deepEqual(Buffer.from(await raw.arrayBuffer()),tinyPNG);
  await send('/api/photos?q='+encodeURIComponent('회원'),{},401);
  assert.equal((await send('/api/photos?q='+encodeURIComponent('회원'),{actor:'new'})).total,1);
  for (const path of [item.fileUrl,item.thumbUrl]) {
    for (const method of ['GET','HEAD']) {
      const guest = await request(path,{method});
      assert.equal(guest.status,401);
      assert.match(guest.headers.get('Cache-Control'),/private.*no-store/);
      const response = await request(path,{actor:'other',method});
      assert.equal(response.status,200);
      assert.match(response.headers.get('Cache-Control'),/private.*no-store/);
      assert.equal(Number(response.headers.get('Content-Length')),tinyPNG.length);
      if (method === 'HEAD') assert.equal(await response.text(),'');
      else assert.deepEqual(Buffer.from(await response.arrayBuffer()),tinyPNG);
    }
  }
  const awardThumb = '/api/honours/photos/'+upload.id+'/thumb';
  assert.equal((await request(awardThumb)).status,404);
  const attach = {actor:'new',method:'POST',data:{...data,memberNames:'김가람 · 이서준',photoId:upload.id}};
  const decorated = await send('/api/results',attach,201);
  const awardImage = await request(awardThumb);
  assert.equal(awardImage.status,200);
  assert.deepEqual(Buffer.from(await awardImage.arrayBuffer()),tinyPNG);
  // A member can attach a photo whose original is the only remaining rendition.
  const preview = await env.DB.prepare('SELECT thumb_key FROM photos WHERE id=?').bind(upload.id).first();
  await env.DB.prepare('UPDATE photos SET thumb_key=NULL WHERE id=?').bind(upload.id).run();
  assert.equal((await request(awardThumb)).status,404);
  assert.equal((await request(item.fileUrl,{actor:'new'})).status,200);
  await env.DB.prepare('UPDATE photos SET thumb_key=? WHERE id=?').bind(preview.thumb_key,upload.id).run();
  const lookup = async () => (await send('/api/results?q='+encodeURIComponent('이서준'),{actor:'new'})).items;
  assert.equal((await lookup())[0].memberNames,'김가람, 이서준');
  assert.equal((await lookup())[0].photoId,upload.id);
  const changes={actor:'new',method:'PATCH',data:{...data,placing:'우승'}};
  const {youtube: _, ...previousClient}=changes.data;
  await send('/api/results/'+decorated.id,{...changes,data:previousClient});
  assert.equal((await lookup())[0].photoId,upload.id);
  assert.equal((await lookup())[0].youtube,'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  await send('/api/results',{...attach,data:{...attach.data,photoId:crypto.randomUUID()}},400);
  const excludedId=crypto.randomUUID();
  await env.DB.prepare("INSERT INTO photos(id,deleted,owner_name,title,date,category,file_key,file_type) VALUES(?,1,'TEGO','자료','2026','기타','unused','image/png')")
    .bind(excludedId).run();
  await send('/api/results/'+decorated.id,{...changes,data:{...data,photoId:excludedId}},400);
  assert.equal((await lookup())[0].photoId,upload.id);
  await send('/api/results/'+decorated.id,{...changes,data:{...data,memberNames:'박영희',photoId:null}});
  assert.equal((await request(awardThumb)).status,404);
  assert.deepEqual(await lookup(),[]);
  const fromNew = await send('/api/results?q='+encodeURIComponent('박영희'),{actor:'new'});
  assert.equal(fromNew.items[0].photoId,null);
  await send('/api/results/'+decorated.id,{...changes,data:{...data,photoId:upload.id}});
  const legacy=await send('/api/results',{actor:'new',method:'POST',data:{...data,placing:'3위 | 김한울, 이슬'}},201);
  await send('/api/results/'+legacy.id,changes);
  const fromLegacy=await send('/api/results?q='+encodeURIComponent('김한울'),{actor:'new'});
  assert.equal(fromLegacy.items[0].memberNames,'김한울, 이슬');
  await send('/api/results/'+legacy.id,{actor:'new',method:'DELETE'});
  await send('/api/photos/'+upload.id,{method:'PATCH',data:{title:'수정'}},401);
  await send('/api/photos/'+upload.id,{method:'DELETE'},401);
  await send('/api/photos/'+upload.id,{actor:'other',method:'DELETE'},403);
  await send('/api/photos/'+upload.id,{actor:'new',method:'DELETE'});
  assert.equal((await request(awardThumb)).status,404);
  await send(item.fileUrl,{actor:'new'},404);
  await send(item.fileUrl,{},401);
  assert.equal((await send('/api/photos',{actor:'new'})).total,0);
  assert.equal((await send('/api/results?q='+encodeURIComponent('박영희'),{actor:'new'})).items[0].photoId,null);
  await send('/api/results',{...attach,data:{...attach.data,photoId:upload.id}},400);
  await send('/api/results/'+decorated.id,{actor:'new',method:'DELETE'});
  const withoutTitle=photo();
  withoutTitle.delete('title');
  const anonymousTitle=await send('/api/photos',{actor:'new',method:'POST',data:withoutTitle},201);
  assert.equal((await send('/api/photos?mine=1',{actor:'new'})).items[0].title,'TEGO 사진');
  await send('/api/photos/'+anonymousTitle.id,{actor:'new',method:'DELETE'});
  for (const token of ['bad',null]) await send('/api/import/photo',{method:'POST',data:photo('a'),bearer:token},token ? 403 : 401);
  const importOpts={method:'POST',bearer:env.IMPORT_TOKEN};
  const archived=await send('/api/import/photo',{...importOpts,data:photo('a','2019-03')},201);
  assert.equal((await send('/api/import/photo',{...importOpts,data:photo('a','2019-03')})).id,archived.id);
  assert.equal((await send('/api/import/status',{bearer:env.IMPORT_TOKEN})).total,1);
  assert.deepEqual((await send('/api/import/check',{actor:'chair',method:'POST',data:{sourceIds:['a','missing']}})).existing,['a']);
  await send('/api/import/check',{actor:'other',method:'POST',data:{sourceIds:['a']}},403);
  await send('/api/import/status',{actor:'other'},403);
  await send('/api/import/photo',{actor:'chair',method:'POST',reqOrigin:'https://bad.example.test',data:photo('bad')},403);
  assert.equal(env.PHOTOS.size(),2);
  const rollup={...data,date:'2025',sourceId:'tournament-A',youtube:''};
  await send('/api/import/result',{...importOpts,data:rollup},201);
  assert.equal((await send('/api/import/result',{...importOpts,data:rollup})).created,false);
  assert.equal((await send('/api/import/status',{bearer:env.IMPORT_TOKEN})).results,1);
  assert.deepEqual((await send('/api/import/check',{...importOpts,data:{sourceIds:[rollup.sourceId],videoSourceIds:[rollup.sourceId]}})).existing,[]);
  const linked=await send('/api/import/result',{...importOpts,data:{...rollup,youtube:data.youtube}});
  assert.equal(linked.upgraded,true);
  assert.deepEqual((await send('/api/import/check',{...importOpts,data:{sourceIds:[rollup.sourceId],videoSourceIds:[rollup.sourceId]}})).existing,[rollup.sourceId]);
  await send('/api/results/'+linked.id,{actor:'chair',method:'PATCH',data:{...data,youtube:''}});
  assert.equal((await send('/api/import/result',{...importOpts,data:{...rollup,youtube:data.youtube}})).upgraded,undefined);
  assert.equal((await send('/api/results?withVideo=1',{actor:'new'})).total,0);
  await send('/api/photos',{bearer:env.IMPORT_TOKEN},401);
  await send('/api/admin/members',{bearer:env.IMPORT_TOKEN},401);
  const bad=photo(); bad.set('file',new Blob(['<script>attack</script>'],{type:'image/png'}),'injected.png');
  await send('/api/photos',{actor:'new',method:'POST',data:bad},415);
  assert.equal((await send('/api/photos?q=%25',{actor:'new'})).total,0);
  const starterId=crypto.randomUUID();
  await env.DB.prepare("INSERT INTO photos(id,source_id,owner_name,title,date,category,file_key,file_type) VALUES(?,?,?,?,?,?,?,?)")
    .bind(starterId,'preview','아카이브','수정된 제목','2020','일상','launch-preview/1','image/webp').run();
  assert.equal((await send('/api/import/check',{...importOpts,data:{sourceIds:['preview']}})).existing.length,0);
  const upgraded=await send('/api/import/photo',{...importOpts,data:photo('preview','2020')});
  assert.deepEqual(upgraded,{id:starterId,created:false,upgraded:true});
  assert.equal((await send('/api/photos?q='+encodeURIComponent('수정된 제목'),{actor:'new'})).total,1);
  assert.deepEqual((await send('/api/import/check',{...importOpts,data:{sourceIds:['preview']}})).existing,['preview']);
  await send('/api/photos/'+starterId,{actor:'chair',method:'DELETE'});
  assert.equal((await send('/api/import/photo',{...importOpts,data:photo('preview','2020')})).created,false);
  await send('/api/admin/members/new',{actor:'chair',method:'POST',data:{status:'revoked'}});
  assert.equal((await request('/api/photos/'+archived.id+'/file',{actor:'new'})).status,403);
  await send('/api/photos?q=archive&mine=1',{actor:'new'},403);
  await send('/api/photos/'+archived.id,{actor:'new',method:'DELETE'},403);
  await send('/api/results',{actor:'new'},403);
  await send('/api/membership',{actor:'new',method:'POST',data:{name:'재신청'}},403);
});
