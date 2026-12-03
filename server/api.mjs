import { ensureLaunchSeed, readLaunchObject } from './launch.mjs';
import { unlistedPhotoSources } from './photo-curation.mjs';
import { mosaicPreviews } from './mosaic-previews.mjs';
import { mosaicOverview, mosaicSlotFor, serveMosaicAtlas } from './mosaic-atlas.mjs';
import { mosaicAtlasData } from './mosaic-atlas-data.mjs';
import { isPublicHonoursPhoto } from './club-records.mjs';

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "Vary": "Cookie, Authorization"
};
const PHOTO_CATEGORIES = ["일상", "TEGO Championship", "대외 개인전", "단체전", "기타", "미분류"];
const RESULT_CATEGORIES = ["TEGO Championship", "대외 개인전", "단체전"];
const MIB = 1024 * 1024;
const PAGE_SIZE = 24;
const MAX_PHOTO_PAGE_SIZE = 72;
const unlistedSourceJson = JSON.stringify(unlistedPhotoSources);
// Member uploads have no archive source ID and remain visible.
const listedPhoto = "deleted=0 AND (source_id IS NULL OR source_id NOT IN (SELECT value FROM json_each(?)))";

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function fail(status, message) { throw new ApiError(status, message); }
function json(body, status = 200) {
  return Response.json(body, { status, headers: PRIVATE_HEADERS });
}
function clean(value, max, label, required = true) {
  if (typeof value !== "string") value = "";
  const text = value.trim().replace(/[\u0000-\u001f\u007f]+/g, " ");
  if ((required && !text) || text.length > max) fail(400, label + "을(를) 확인해 주세요.");
  return text;
}
function validDate(value, partial = false) {
  const date = clean(value, 10, "날짜");
  if (!/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/.test(date) || (!partial && date.length !== 10))
    fail(400, "날짜 형식을 확인해 주세요.");
  const probe = date + (date.length === 4 ? "-01-01" : date.length === 7 ? "-01" : "");
  const time = Date.parse(probe + "T00:00:00Z");
  if (date.slice(0, 4) < "1900" || !Number.isFinite(time) || new Date(time).toISOString().slice(0,10) !== probe)
    fail(400, "날짜를 확인해 주세요.");
  return date;
}
function category(value, allowed) {
  if (!allowed.includes(value)) fail(400, "분류를 선택해 주세요.");
  return value;
}
function validYoutube(value) {
  const link = clean(value, 650, "YouTube 링크", false);
  if (!link) return "";
  let url;
  try { url = new URL(link); } catch { fail(400, "올바른 YouTube 영상 주소를 입력해 주세요."); }
  let id;
  if (url.protocol === "https:" && !url.username && !url.password && !url.port) {
    if (url.hostname === "youtu.be") id = url.pathname.slice(1);
    if (["youtube.com","www.youtube.com","m.youtube.com"].includes(url.hostname)) {
      if (url.pathname === "/watch") id = url.searchParams.get("v");
      else id = /^\/(?:live|shorts|embed)\/([\w-]{11})\/?$/.exec(url.pathname)?.[1];
    }
  }
  if (!/^[\w-]{11}$/.test(id || "")) fail(400, "개별 YouTube 영상의 HTTPS 주소를 입력해 주세요.");
  return "https://www.youtube.com/watch?v=" + id;
}

async function readBody(request, limit) {
  if (Number(request.headers.get("Content-Length") || 0) > limit) fail(413, "파일 또는 요청 용량이 너무 큽니다.");
  if (!request.body) fail(400, "요청 내용을 확인해 주세요.");
  const reader = request.body.getReader();
  const chunks = [];
  let length = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    length += part.value.byteLength;
    if (length > limit) {
      await reader.cancel();
      fail(413, "파일 또는 요청 용량이 너무 큽니다.");
    }
    chunks.push(part.value);
  }
  return new Blob(chunks, {type: request.headers.get("Content-Type") || "application/octet-stream"});
}
async function readJSON(request) {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type") || "")) fail(415, "JSON 요청이 필요합니다.");
  const body = await readBody(request, 12 * 1024);
  try {
    const data = JSON.parse(await body.text());
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error();
    return data;
  } catch { fail(400, "요청 내용을 확인해 주세요."); }
}
async function readPhotoForm(request) {
  const contentType = request.headers.get("Content-Type") || "";
  if (!/^multipart\/form-data\s*;/i.test(contentType)) fail(415, "사진 파일을 첨부해 주세요.");
  const body = await readBody(request, 16 * MIB + 64 * 1024);
  try { return await new Response(body, {headers: {"Content-Type": contentType}}).formData(); }
  catch { fail(400, "사진 첨부 형식을 확인해 주세요."); }
}
function db(env) { if (!env.DB) fail(503,"회원 기록 저장소를 준비 중입니다."); return env.DB; }
function bucket(env) { if (!env.PHOTOS) fail(503,"사진 저장소를 준비 중입니다."); return env.PHOTOS; }
function signedIdentity(request, env) {
  // Only the registered Sites origin is behind its authenticated dispatch. Alternative
  // deployments must integrate their own verified identity rather than trust headers.
  if (!env.AUTH_ORIGIN || new URL(request.url).origin !== env.AUTH_ORIGIN) return null;
  const id = request.headers.get("oai-authenticated-user-id")?.trim();
  if (!id || id.length > 256) return null;
  const email = (request.headers.get("oai-authenticated-user-email") || "").trim().toLowerCase().slice(0,320);
  let fullName = request.headers.get("oai-authenticated-user-full-name") || "";
  if (request.headers.get("oai-authenticated-user-full-name-encoding") === "percent-encoded-utf-8") {
    try { fullName = decodeURIComponent(fullName); } catch { fullName = ""; }
  }
  const name = fullName.trim().replace(/[\u0000-\u001f\u007f]+/g, " ").slice(0,50);
  return {id,email,name};
}
function emailAdmin(env,email) {
  const configured = (env.ADMIN_EMAIL || "").trim().toLowerCase();
  return Boolean(configured && email && configured === email);
}
const PERSON_ROW = "SELECT id,name,email,status FROM members WHERE id=?";
async function member(request, env) {
  const identity = signedIdentity(request,env);
  if (!identity) return {status:"anonymous", admin:false, id:null, name:"",email:""};
  const database = db(env);
  let row = await database.prepare(PERSON_ROW).bind(identity.id).first();
  const byEmail = emailAdmin(env, identity.email);
  if (byEmail && (!row || row.status !== "approved")) {
    await database.prepare("INSERT INTO members(id,name,email,status) VALUES(?,?,?,'approved') ON CONFLICT(id) DO UPDATE SET status='approved',email=excluded.email")
      .bind(identity.id,identity.name || "운영진",identity.email).run();
    row = await database.prepare(PERSON_ROW).bind(identity.id).first();
  }
  return {...identity, name:row?.name || identity.name, status:row?.status || "none", admin:byEmail};
}
function requireSigned(who) { if (!who.id) fail(401, "먼저 로그인해 주세요."); }
function requireMember(who) {
  requireSigned(who);
  if (who.status !== "approved") fail(403, "회원 승인 후 이용할 수 있습니다.");
}
function requireAdmin(who) {
  requireMember(who);
  if (!who.admin) fail(403, "운영진 권한이 필요합니다.");
}
function sameOrigin(request) {
  if (request.headers.get("Origin") !== new URL(request.url).origin ||
      request.headers.get("Sec-Fetch-Site") === "cross-site") fail(403, "요청 출처를 확인할 수 없습니다.");
}
async function secretMatches(candidate, expected) {
  if (typeof expected !== "string" || expected.length < 32 || typeof candidate !== "string" || candidate.length > 512) return false;
  const encoder = new TextEncoder();
  const [a,b] = await Promise.all([candidate, expected].map(v => crypto.subtle.digest("SHA-256",encoder.encode(v))));
  const left = new Uint8Array(a), right = new Uint8Array(b);
  let diff = 0;
  for (let i=0;i<left.length;i++) diff |= left[i] ^ right[i];
  return diff === 0;
}
function positivePage(value) {
  if (!value) return 1;
  if (!/^[1-9]\d{0,5}$/.test(value)) fail(400, "페이지 번호를 확인해 주세요.");
  return Number(value);
}
function listFilter(url,who,photos) {
  const terms = [photos ? listedPhoto : "deleted=0"];
  const args = photos ? [unlistedSourceJson] : [];
  const year = url.searchParams.get("year");
  if (year) {
    if (!/^\d{4}$/.test(year)) fail(400,"연도를 확인해 주세요.");
    terms.push("date>=? AND date<?"); args.push(year,String(Number(year)+1));
  }
  const cat = url.searchParams.get("category");
  if (cat) { terms.push("category=?"); args.push(category(cat,photos ? PHOTO_CATEGORIES : RESULT_CATEGORIES)); }
  if (url.searchParams.get("mine") === "1") {
    requireMember(who);
    terms.push("owner_id=?");
    args.push(who.id);
  }
  if (!photos && url.searchParams.get("withVideo") === "1") terms.push("youtube<>''");
  const query = clean(url.searchParams.get("q"),100,"검색어",false);
  if (query) {
    const fields = ["title","category"];
    if (who.status === "approved") fields.push("owner_name");
    if (!photos) fields.push("placing","member_names");
    const literal = query.replace(/[\\%_]/g,c=>"\\" + c);
    terms.push("(" + fields.map(f=>f+" LIKE ? ESCAPE '\\'").join(" OR ") + ")");
    args.push(...fields.map(()=>"%"+literal+"%"));
  }
  return {sql:terms.length ? " WHERE "+terms.join(" AND ") : "", args};
}
async function listRecords(env,url,who,photos) {
  const {sql,args} = listFilter(url,who,photos);
  const page = positivePage(url.searchParams.get("page"));
  const pageSize = photos && url.searchParams.has("pageSize")
    ? positivePage(url.searchParams.get("pageSize")) : PAGE_SIZE;
  if (pageSize > MAX_PHOTO_PAGE_SIZE) fail(400,"페이지 크기를 확인해 주세요.");
  const table = photos ? "photos" : "results";
  const includeOwner = who.status === "approved";
  const columns = "id,title,date,category" + (includeOwner ? ",owner_id,owner_name" : "") +
    (photos ? ",file_key LIKE 'launch-preview/%' AS preview_only" :
      ",placing,youtube,member_names AS memberNames,(SELECT p.id FROM photos AS p WHERE p.id=results.photo_id AND "+listedPhoto+") AS photoId");
  const database = db(env);
  const [count,records] = await database.batch([
    database.prepare("SELECT COUNT(*) AS total FROM "+table+sql).bind(...args),
    database.prepare("SELECT "+columns+" FROM "+table+sql+" ORDER BY date DESC,id DESC LIMIT ? OFFSET ?")
      .bind(...(photos ? [] : [unlistedSourceJson]),...args,pageSize,(page-1)*pageSize)
  ]);
  const items = records.results.map(({owner_id,owner_name,preview_only,...row})=>({
    ...row,
    ...(includeOwner ? {ownerName:owner_name,mine:owner_id === who.id} : {}),
    ...(photos ? {previewOnly:Boolean(preview_only),fileUrl:"/api/photos/"+row.id+"/file",thumbUrl:"/api/photos/"+row.id+"/thumb"} : {})
  }));
  return json({items,total:count.results[0].total,page,pageSize});
}

const mosaicAtlasInfo = {
  url: '/api/photos/mosaic-atlas',
  columns: mosaicAtlasData.columns, rows: mosaicAtlasData.rows, tileSize: mosaicAtlasData.tileSize
};

export async function mosaicResponse(request, items) {
  const body = JSON.stringify({items, atlas:mosaicAtlasInfo});
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)));
  const etag = '"' + Array.from(digest, byte => byte.toString(16).padStart(2,'0')).join('') + '"';
  const headers = {...PRIVATE_HEADERS, 'Content-Type':'application/json; charset=utf-8', ETag:etag};
  const tags = request.headers.get('If-None-Match')?.split(',').map(tag=>tag.trim().replace(/^W\//,''));
  if (tags?.includes(etag) || tags?.includes('*')) return new Response(null,{status:304,headers});
  return new Response(body,{headers});
}

async function listMosaic(request,env,url,who) {
  const database = db(env);
  const {sql,args} = listFilter(url,who,true);
  const useAtlas = url.searchParams.get('format') === 'atlas';
  // Freeze the filtered order before reading captions in bounded D1 responses.
  // Concurrent uploads and date edits cannot move a tile into two positions.
  const {results:ids} = await database.prepare("SELECT id FROM photos"+sql+" ORDER BY date DESC,id DESC")
    .bind(...args).all();
  const details = database.prepare(
    "SELECT photos.id,title,source_id,file_key LIKE 'launch-preview/%' AS preview_only " +
    "FROM json_each(?) AS requested JOIN photos ON photos.id=requested.value" + sql + " ORDER BY requested.key"
  );
  const pages = [];
  for (let start = 0; start < ids.length; start += 512) {
    const page = ids.slice(start,start+512).map(row=>row.id);
    pages.push(details.bind(JSON.stringify(page),...args));
  }
  const items = [];
  for (let start = 0; start < pages.length; start += 8) {
    const batch = await database.batch(pages.slice(start,start+8));
    for (const {results} of batch) for (const row of results) {
      const item = {id:row.id,title:row.title};
      if (useAtlas) {
        item.slot = mosaicSlotFor(row.source_id);
      } else {
        item.previewOnly = Boolean(row.preview_only);
        if (Object.hasOwn(mosaicPreviews,row.source_id)) item.mini = 'data:image/webp;base64,' + mosaicPreviews[row.source_id];
      }
      items.push(item);
    }
  }
  return useAtlas ? mosaicResponse(request,items) : json({items});
}

async function typeOfImage(file, max, allowBmp = false) {
  if (!file || typeof file === "string" || !file.size) fail(400, "사진 파일을 첨부해 주세요.");
  if (file.size > max) fail(413, "사진 용량을 확인해 주세요.");
  const b = new Uint8Array(await file.slice(0,64).arrayBuffer());
  if (b.length >= 12 && b[0] === 255 && b[1] === 216 && b[2] === 255) return "image/jpeg";
  if (b.length >= 24 && [137,80,78,71,13,10,26,10].every((n,i)=>b[i]===n) && String.fromCharCode(...b.slice(12,16))==="IHDR") return "image/png";
  if (b.length >= 16 && String.fromCharCode(...b.slice(0,4))==="RIFF" && String.fromCharCode(...b.slice(8,12))==="WEBP") return "image/webp";
  if (allowBmp && b.length>=30 && b[0]===66 && b[1]===77 && [12,40,52,56,64,108,124].includes(new DataView(b.buffer).getUint32(14,true))) return "image/bmp";
  fail(415, "JPEG, PNG, WebP 사진을 등록해 주세요.");
}
function photoMetadata(title,date,cat,imported) {
  return [clean(title,180,"사진 제목",false) || "TEGO 사진",validDate(date,imported),category(cat,PHOTO_CATEGORIES)];
}
async function addPhoto(request,env,who,imported) {
  const form = await readPhotoForm(request);
  const source = imported ? clean(form.get("sourceId"),256,"원본 식별자") : null;
  const database = db(env);
  const lookup = () => database.prepare("SELECT id,file_key,deleted FROM photos WHERE source_id=?").bind(source).first();
  if (imported) {
    const present = await lookup();
    if (present && (present.deleted || !present.file_key.startsWith("launch-preview/"))) return json({id:present.id,created:false});
  }
  const [title,date,cat] = photoMetadata(form.get("title"),form.get("date"),form.get("category"),imported);
  const file = form.get("file"), thumb = form.get("thumb");
  const fileType = await typeOfImage(file,15*MIB,imported);
  const thumbType = thumb ? await typeOfImage(thumb,MIB) : null;
  const storage = bucket(env), id = crypto.randomUUID();
  const fileKey = "private/photos/"+id+"/original", thumbKey = thumb ? "private/photos/"+id+"/preview" : null;
  const ownerName = imported ? clean(form.get("ownerName") || "TEGO 아카이브",50,"등록자") : who.name;
  // Each attempt owns distinct R2 keys. A concurrent import can win the unique SQL
  // insert without having its objects removed by the losing attempt.
  const keys = [fileKey,...(thumbKey ? [thumbKey] : [])];
  try {
    await storage.put(fileKey,file,{httpMetadata:{contentType:fileType}});
    if (thumb) await storage.put(thumbKey,thumb,{httpMetadata:{contentType:thumbType}});
  } catch (error) {
    await storage.delete(keys).catch(()=>{});
    throw error;
  }
  const inserted = await database.prepare(
    "INSERT INTO photos(id,source_id,owner_id,owner_name,title,date,category,file_key,file_type,thumb_key,thumb_type) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(source_id) DO UPDATE SET file_key=excluded.file_key,file_type=excluded.file_type,thumb_key=excluded.thumb_key,thumb_type=excluded.thumb_type WHERE photos.file_key LIKE 'launch-preview/%' AND photos.deleted=0 RETURNING id"
  ).bind(id,source,who?.id || null,ownerName,title,date,cat,fileKey,fileType,thumbKey,thumbType).first().catch(async(error)=>{
    // On an ambiguous DB failure, confirm there is no committed row before cleanup.
    const existing = await database.prepare("SELECT id FROM photos WHERE file_key=?").bind(fileKey).first();
    if (existing) return existing;
    await storage.delete(keys).catch(()=>{});
    throw error;
  });
  if (inserted) {
    if (inserted.id !== id) return json({id:inserted.id,created:false,upgraded:true});
    return json({id,created:true},201);
  }
  await storage.delete(keys);
  const present = await lookup();
  if (!present) fail(503,"저장 상태를 확인할 수 없습니다. 다시 시도해 주세요.");
  return json({id:present.id,created:false});
}
async function photoFile(env,id,kind,head) {
  const lookup = db(env).prepare("SELECT file_key,file_type,thumb_key,thumb_type FROM photos WHERE id=? AND "+listedPhoto)
    .bind(id,unlistedSourceJson);
  let row = await lookup.first();
  // A direct link can be the first request in a newly initialized archive.
  if (!row && env.__LAUNCH_CIPHER && env.TEGO_LAUNCH_KEY) {
    await ensureLaunchSeed(env);
    row = await lookup.first();
  }
  if (!row) fail(404,"사진을 찾을 수 없습니다.");
  if (kind === "honours") {
    // A gallery thumbnail may fall back to the original for a member. Public
    // awards use a dedicated thumbnail or the explicitly stored launch preview.
    const hasPreview = row.thumb_key || row.file_key.startsWith("launch-preview/");
    if (!hasPreview || !await isPublicHonoursPhoto(db(env),id)) fail(404,"입상 사진을 찾을 수 없습니다.");
  }
  const useThumb = kind !== "file" && row.thumb_key;
  const key = useThumb ? row.thumb_key : row.file_key;
  const type = useThumb ? row.thumb_type : row.file_type;
  const object = key.startsWith("launch-preview/")
    ? await readLaunchObject(env,key,head)
    : (head ? await bucket(env).head(key) : await bucket(env).get(key));
  if (!object) fail(404,"사진을 찾을 수 없습니다.");
  const headers = new Headers(PRIVATE_HEADERS);
  headers.set("Content-Type",type);
  headers.set("Content-Length",String(object.size));
  headers.set("Content-Security-Policy","default-src 'none'; sandbox");
  headers.set("Cross-Origin-Resource-Policy","same-origin");
  headers.set("Content-Disposition",(type === "image/bmp" ? "attachment" : "inline")+'; filename="tego-'+id+'.'+({"image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/bmp":"bmp"}[type] || "img")+'"');
  return new Response(head ? null : object.body,{headers});
}
function resultFields(data, partial = false) {
  return [clean(data.title,180,"대회명"),validDate(data.date,partial),category(data.category,RESULT_CATEGORIES),
    clean(data.placing,80,"입상 결과"),validYoutube(data.youtube)];
}
function resultMemberNames(value) {
  if (value != null && typeof value !== "string") fail(400,"회원 이름을 확인해 주세요.");
  const text = clean(value,220,"회원 이름",false);
  const names = [...new Set(text.split(/[,·]/).map(name=>name.trim()).filter(Boolean))].join(", ");
  return clean(names,220,"회원 이름",false) || null;
}
function resultPhotoId(value) {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(value))
    fail(400,"사진을 확인해 주세요.");
  return value;
}
// Keep image visibility and the result write in the same SQLite statement.
const resultPhotoGuard = "EXISTS (SELECT 1 FROM photos WHERE id=? AND "+listedPhoto+")";
function requireResultWrite(row, suppliedPhoto) {
  if (row) return;
  if (suppliedPhoto) fail(400,"선택한 사진을 사용할 수 없습니다.");
  fail(404,"기록을 찾을 수 없습니다.");
}
async function recordMutation(request,env,who,id,photos) {
  const table = photos ? "photos" : "results";
  const database = db(env);
  const row = await database.prepare("SELECT * FROM "+table+" WHERE id=?").bind(id).first();
  if (!row || (row.deleted && request.method !== "DELETE")) fail(404,"기록을 찾을 수 없습니다.");
  if (!who.admin && row.owner_id!==who.id) fail(403,"직접 등록한 기록만 변경할 수 있습니다.");
  if (request.method === "DELETE") {
    if (photos) {
      // Revoke reads first and retain the tombstone so a later archive import cannot
      // restore a removed photo. Repeated deletes retry storage cleanup safely.
      await database.batch([
        database.prepare("UPDATE photos SET deleted=1 WHERE id=?").bind(id),
        database.prepare("UPDATE results SET photo_id=NULL WHERE photo_id=?").bind(id)
      ]);
      const keys = [row.file_key,row.thumb_key].filter(key=>key && !key.startsWith("launch-preview/"));
      if (keys.length) await bucket(env).delete(keys);
    } else { await database.prepare("UPDATE results SET deleted=1 WHERE id=?").bind(id).run(); }
  } else {
    const data = await readJSON(request);
    if (photos) {
      const fields = photoMetadata(data.title,data.date,data.category,Boolean(row.source_id));
      await database.prepare("UPDATE photos SET title=?,date=?,category=? WHERE id=? AND deleted=0").bind(...fields,id).run();
    } else {
      const fields = resultFields(data,Boolean(row.source_id));
      const updates = ["title=?","date=?","category=?","placing=?","edited=1"];
      if (Object.hasOwn(data,"youtube")) updates.push("youtube=?");
      else fields.pop();
      if (Object.hasOwn(data,"memberNames")) {
        updates.push("member_names=?");
        fields.push(resultMemberNames(data.memberNames));
      } else if (!data.placing.includes(" | ")) {
        // Older forms stored names after a delimiter in the placing field.
        updates.push("member_names=CASE WHEN member_names IS NULL AND instr(placing,' | ')>0 THEN trim(substr(placing,instr(placing,' | ')+3)) ELSE member_names END");
      }
      const photoId = Object.hasOwn(data,"photoId") ? resultPhotoId(data.photoId) : undefined;
      if (photoId !== undefined) { updates.push("photo_id=?"); fields.push(photoId); }
      const guard = photoId ? " AND "+resultPhotoGuard : "";
      const saved = await database.prepare("UPDATE results SET "+updates.join(",")+" WHERE id=? AND deleted=0"+guard+" RETURNING id")
        .bind(...fields,id,...(photoId ? [photoId,unlistedSourceJson] : [])).first();
      requireResultWrite(saved,photoId);
    }
  }
  return json({id});
}
async function importRoute(request,env,path) {
  // An import credential applies only to this route. It never grants membership.
  const authorization = request.headers.get("Authorization") || "";
  if (authorization) {
    if (!authorization.startsWith("Bearer ") || !await secretMatches(authorization.slice(7),env.IMPORT_TOKEN)) fail(403,"접근 권한이 없습니다.");
  } else {
    if (request.method !== "GET") sameOrigin(request);
    const account = await member(request,env);
    requireAdmin(account);
  }
  if (path === "/api/import/check" && request.method === "POST") {
    const data = await readJSON(request);
    if (!Array.isArray(data.sourceIds) || data.sourceIds.length > 100 || !data.sourceIds.length) fail(400,"원본 목록을 확인해 주세요.");
    const ids = [...new Set(data.sourceIds.map(id=>clean(id,256,"원본 식별자")))];
    const placeholders = ids.map(()=>"?").join(",");
    const database = db(env);
    const [photos,results] = await database.batch([
      database.prepare("SELECT source_id FROM photos WHERE source_id IN ("+placeholders+") AND (deleted=1 OR file_key NOT LIKE 'launch-preview/%')").bind(...ids),
      database.prepare("SELECT source_id,youtube,edited,deleted FROM results WHERE source_id IN ("+placeholders+")").bind(...ids)
    ]);
    const requestedVideos = new Set(Array.isArray(data.videoSourceIds) ? data.videoSourceIds : []);
    const ready = results.results.filter(row=>!requestedVideos.has(row.source_id) || row.deleted || row.edited || row.youtube);
    return json({existing:[...new Set([...photos.results,...ready].map(row=>row.source_id))]});
  }
  if (path === "/api/import/photo" && request.method === "POST") return addPhoto(request,env,null,true);
  if (path === "/api/import/result" && request.method === "POST") {
    const data = await readJSON(request);
    const source = clean(data.sourceId,256,"원본 식별자");
    const fields = resultFields(data,true), database = db(env);
    const owner = clean(data.ownerName || "TEGO 아카이브",50,"등록자");
    const id = crypto.randomUUID();
    const created = await database.prepare("INSERT INTO results(id,source_id,owner_name,title,date,category,placing,youtube) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(source_id) DO UPDATE SET youtube=excluded.youtube WHERE results.youtube='' AND excluded.youtube<>'' AND results.deleted=0 AND results.edited=0 RETURNING id")
      .bind(id,source,owner,...fields).first();
    if (created) return created.id === id ? json({id,created:true},201) : json({id:created.id,created:false,upgraded:true});
    const existing = await database.prepare("SELECT id FROM results WHERE source_id=?").bind(source).first();
    return json({id:existing.id,created:false});
  }
  if (path === "/api/import/status" && request.method === "GET") {
    const row = await db(env).prepare(
      "SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE file_key NOT LIKE 'launch-preview/%') AS originals, " +
      "(SELECT COUNT(*) FROM results WHERE source_id IS NOT NULL AND deleted=0) AS results " +
      "FROM photos WHERE source_id IS NOT NULL AND "+listedPhoto
    ).bind(unlistedSourceJson).first();
    return json(row);
  }
  fail(404,"경로를 찾을 수 없습니다.");
}
async function dispatch(request,env) {
  const url = new URL(request.url), path = url.pathname, method = request.method;
  if (path.startsWith("/api/import/")) return importRoute(request,env,path);
  if (!["GET","HEAD"].includes(method)) sameOrigin(request);
  const read = method === "GET" || method === "HEAD";
  if (read && path === "/api/photos/overview") {
    await ensureLaunchSeed(env);
    const {results} = await db(env).prepare("SELECT source_id FROM photos WHERE "+listedPhoto+" ORDER BY date DESC,id DESC")
      .bind(unlistedSourceJson).all();
    return json(await mosaicOverview(results.map(row=>row.source_id)));
  }
  const award = /^\/api\/honours\/photos\/([a-f\d-]{36})\/thumb$/.exec(path);
  if (read && award) return photoFile(env,award[1],"honours",method==="HEAD");
  const who = await member(request,env);
  if (path === "/api/me" && method === "GET") return json(who);
  requireSigned(who);
  const database = db(env);
  if (path === "/api/membership" && method === "POST") {
    const data = await readJSON(request), name = clean(data.name,50,"회원 이름");
    if (who.status === "revoked") fail(403,"운영진에게 회원 상태를 문의해 주세요.");
    await database.prepare("INSERT INTO members(id,name,email,status) VALUES(?,?,?,'pending') ON CONFLICT(id) DO NOTHING").bind(who.id,name,who.email).run();
    return json(await member(request,env));
  }
  requireMember(who);
  const file = /^\/api\/photos\/([a-f\d-]{36})\/(file|thumb)$/.exec(path);
  if (read && file) return photoFile(env,file[1],file[2],method==="HEAD");
  if (read && path === "/api/photos/mosaic-atlas") {
    await ensureLaunchSeed(env);
    const {results} = await database.prepare("SELECT source_id FROM photos WHERE source_id IS NOT NULL AND "+listedPhoto)
      .bind(unlistedSourceJson).all();
    return serveMosaicAtlas(request,results.map(row=>row.source_id));
  }
  if (read && (path === "/api/photos/mosaic" || path === "/api/photos")) {
    await ensureLaunchSeed(env);
    return path === "/api/photos/mosaic" ? listMosaic(request,env,url,who) : listRecords(env,url,who,true);
  }
  if (path === "/api/admin/members" && method === "GET") {
    requireAdmin(who);
    const list = await database.prepare("SELECT id,name,email,status,created_at AS createdAt FROM members ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,created_at DESC,id").all();
    return json({items:list.results});
  }
  const account = /^\/api\/admin\/members\/([^/]+)$/.exec(path);
  if (account && method === "POST") {
    requireAdmin(who);
    let target;
    try { target = decodeURIComponent(account[1]); } catch { fail(400,"회원 정보를 확인해 주세요."); }
    const data = await readJSON(request), status = data.status;
    if (status!=="approved" && status!=="revoked") fail(400,"회원 상태를 확인해 주세요.");
    const row = await database.prepare(PERSON_ROW).bind(target).first();
    if (!row) fail(404,"회원 신청을 찾을 수 없습니다.");
    if (status === "revoked" && (target === who.id || emailAdmin(env,row.email))) fail(400,"운영진 계정의 접근을 해제할 수 없습니다.");
    await database.prepare("UPDATE members SET status=? WHERE id=?").bind(status,target).run();
    return json({id:target,status});
  }
  if (path === "/api/results" && method === "GET") {
    await ensureLaunchSeed(env);
    return listRecords(env,url,who,false);
  }
  if (path === "/api/photos" && method === "POST") return addPhoto(request,env,who,false);
  if (path === "/api/results" && method === "POST") {
    const data = await readJSON(request), id = crypto.randomUUID();
    const fields = resultFields(data);
    const photoId = Object.hasOwn(data,"photoId") ? resultPhotoId(data.photoId) : null;
    const guard = photoId ? " WHERE "+resultPhotoGuard : "";
    const saved = await database.prepare("INSERT INTO results(id,owner_id,owner_name,title,date,category,placing,youtube,member_names,photo_id) SELECT ?,?,?,?,?,?,?,?,?,?"+guard+" RETURNING id")
      .bind(id,who.id,who.name,...fields,resultMemberNames(data.memberNames),photoId,...(photoId ? [photoId,unlistedSourceJson] : [])).first();
    requireResultWrite(saved,photoId);
    return json({id},201);
  }
  const record = /^\/api\/(photos|results)\/([a-f\d-]{36})$/.exec(path);
  if (record && (method === "DELETE" || method === "PATCH")) return recordMutation(request,env,who,record[2],record[1]==="photos");
  fail(404,"경로를 찾을 수 없습니다.");
}
export async function handleApi(request,env) {
  let response;
  try { response = await dispatch(request,env); }
  catch(error) {
    response = error instanceof ApiError ? json({error:error.message},error.status)
      : json({error:"저장소에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요."},503);
  }
  return request.method === "HEAD" && response.body ? new Response(null,response) : response;
}
