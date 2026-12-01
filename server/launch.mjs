// Launch photographs are decrypted in the Worker and served through the curated photo routes.
const LAUNCH_VERSION = "tego-2026-11-29-v1";
const LAUNCH_PREFIX = "launch-preview/";
const launchText = new TextDecoder();
let launchCachedKey, launchCachedCipher, launchPending;

function launchDecode64(s) {
  if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(s);
  const binary = atob(s), bytes = new Uint8Array(binary.length);
  for (let i=0; i<binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function openLaunchArchive(env) {
  const encrypted = launchDecode64(env.__LAUNCH_CIPHER);
  const rawKey = launchDecode64(env.TEGO_LAUNCH_KEY);
  const key = await crypto.subtle.importKey("raw", rawKey, {name:"AES-GCM"}, false, ["decrypt"]);
  const plain = new Uint8Array(await crypto.subtle.decrypt({
    name:"AES-GCM",iv:encrypted.subarray(0,12),additionalData:new TextEncoder().encode(LAUNCH_VERSION),
  }, key, encrypted.subarray(12)));
  const size = new DataView(plain.buffer).getUint32(0);
  if (size + 4 > plain.length) throw new Error("Invalid launch data");
  const header=plain.subarray(4,4+size);
  const compressed=header[0]===0x1f && header[1]===0x8b;
  const manifest=JSON.parse(compressed
    ? await new Response(new Blob([header]).stream().pipeThrough(new DecompressionStream("gzip"))).text()
    : launchText.decode(header));
  if (manifest.version !== LAUNCH_VERSION) throw new Error("Unknown launch version");
  const bytes = plain.subarray(4+size);
  const byKey = new Map();
  for (const photo of manifest.photos) {
    if (photo.offset < 0 || photo.length < 1 || photo.offset + photo.length > bytes.length) throw new Error("Invalid photo data");
    byKey.set(LAUNCH_PREFIX+photo.sourceId,photo);
  }
  return {manifest,bytes,byKey};
}

function launchArchive(env) {
  if (!env.TEGO_LAUNCH_KEY || !env.__LAUNCH_CIPHER) return null;
  if (!launchPending || env.TEGO_LAUNCH_KEY !== launchCachedKey || env.__LAUNCH_CIPHER !== launchCachedCipher) {
    launchCachedKey = env.TEGO_LAUNCH_KEY;
    launchCachedCipher = env.__LAUNCH_CIPHER;
    const attempt = openLaunchArchive(env);
    launchPending = attempt;
    attempt.catch(()=>{ if (launchPending === attempt) launchPending=undefined; });
  }
  return launchPending;
}

export async function ensureLaunchSeed(env) {
  if (!env.TEGO_LAUNCH_KEY || !env.__LAUNCH_CIPHER) return;
  const db=env.DB;
  // The authenticated encryption nonce changes for each edition, including the
  // smaller fallback edition. Deploying another edition adds any missing rows.
  const edition=LAUNCH_VERSION+"-"+env.__LAUNCH_CIPHER.slice(0,16);
  if (await db.prepare("SELECT 1 FROM launch_seed_versions WHERE id=?").bind(edition).first()) return;
  const {manifest} = await launchArchive(env);
  const statements=[];
  // A JSON bind holds a few hundred records per query. Chunked D1 batches stay
  // small enough for low-resource plans, including requests retried mid-import.
  const photoSql=db.prepare("INSERT INTO photos (id,source_id,owner_name,title,date,category,file_key,file_type) SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]'),'TEGO 아카이브',json_extract(value,'$[2]'),json_extract(value,'$[3]'),json_extract(value,'$[4]'),'launch-preview/' || json_extract(value,'$[1]'),'image/webp' FROM json_each(?) WHERE 1 ON CONFLICT(source_id) DO NOTHING");
  for (let i=0; i<manifest.photos.length; i+=200) {
    const values=manifest.photos.slice(i,i+200).map(row=>[row.id,row.sourceId,row.title,row.date,row.category]);
    statements.push(photoSql.bind(JSON.stringify(values)));
    if (statements.length===5) await db.batch(statements.splice(0));
  }
  for (let i=0; i<manifest.results.length; i+=10) {
    const group = manifest.results.slice(i,i+10);
    const slots = group.map(()=>"(?,?, 'TEGO 아카이브',?,?,?,?,?)").join(",");
    const values = group.flatMap(row=>[row.id,row.sourceId,row.title,row.date,row.category,row.placing,row.youtube || ""]);
    statements.push(db.prepare("INSERT INTO results (id,source_id,owner_name,title,date,category,placing,youtube) VALUES "+slots+" ON CONFLICT(source_id) DO UPDATE SET youtube=excluded.youtube WHERE results.youtube='' AND excluded.youtube<>'' AND results.deleted=0 AND results.edited=0").bind(...values));
  }
  statements.push(db.prepare("INSERT OR IGNORE INTO launch_seed_versions (id) VALUES (?)").bind(edition));
  // Publish the completion marker with the last transaction. Earlier batches
  // are safe to repeat because all rows use the same canonical source IDs.
  await db.batch(statements);
}

export async function readLaunchObject(env,key,head=false) {
  if (!key.startsWith(LAUNCH_PREFIX)) return null;
  const opened = await launchArchive(env);
  const photo = opened?.byKey.get(key);
  if (!photo) return null;
  const body = head ? null : opened.bytes.subarray(photo.offset,photo.offset+photo.length);
  return {body,size:photo.length};
}
