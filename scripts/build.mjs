import {readdir, readFile, mkdir, writeFile, copyFile, stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = path.join(root, 'public');
const archiveDirectory = path.join(root, '.private-archive');
const archiveModules = ['photo-curation.mjs', 'records-data.mjs', 'mosaic-previews.mjs', 'mosaic-atlas-data.mjs'];
const archiveFiles = new Set([...archiveModules, 'launch-seed.enc']);
let hasArchive = true;
try {
  await stat(archiveDirectory);
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  hasArchive = false;
}
if (hasArchive) {
  for (const name of archiveFiles) {
    const info = await stat(path.join(archiveDirectory, name));
    if (!info.isFile() || !info.size) throw new Error('Missing or empty private archive input: ' + name);
  }
}
const types = {'.html':'text/html', '.css':'text/css', '.js':'text/javascript', '.json':'application/json', '.gif':'image/gif', '.webp':'image/webp', '.png':'image/png', '.jpg':'image/jpeg', '.svg':'image/svg+xml', '.txt':'text/plain', '.ico':'image/x-icon', '.woff2':'font/woff2'};
const assets = {};
async function scan(folder) {
  for (const file of await readdir(folder,{withFileTypes:true})) {
    const fullPath = path.join(folder,file.name);
    if (file.isDirectory()) {await scan(fullPath);continue;}
    if (!file.isFile() || file.name.startsWith('.')) throw new Error('Unexpected public entry');
    const type = types[path.extname(file.name)];
    if (!type) throw new Error('Unknown public file type: '+file.name);
    const bytes = await readFile(fullPath);
    const key = '/'+path.relative(directory,fullPath).split(path.sep).join('/');
    assets[key] = /^(text\/|application\/json)/.test(type)
      ? {type:type+'; charset=utf-8', text:bytes.toString('utf8')}
      : {type, base64:bytes.toString('base64')};
  }
}
await scan(directory);
for(const page of ['/index.html','/photos.html','/honours.html','/videos.html','/members.html','/calendar.html','/archive-import.html','/assets/member-qr.png']) {
  if (!assets[page]) throw new Error('Missing '+page);
}
// Concatenate the project's own ESM modules, leaving only the Worker entry export.
// Check module imports explicitly to avoid silently dropping new dependencies.
const code = [];
const bundled = new Set();
async function appendModule(file) {
  if (bundled.has(file)) return;
  bundled.add(file);
  const filename = path.basename(file);
  const privateModule = hasArchive && file === path.join('server', filename) && archiveModules.includes(filename);
  const raw = await readFile(privateModule ? path.join(archiveDirectory, filename) : path.join(root, file), 'utf8');
  for (const match of raw.matchAll(/^import\s+.*?from\s+['"](\.\/[^'"]+)['"];?\s*$/gm)) {
    await appendModule(path.join(path.dirname(file),match[1]));
  }
  const flattened = raw.replace(/^import\s+.*?from\s+['"]\.\/[^'"]+['"];?\s*$/gm,'').replace(/^export (?=(?:async )?(?:function|class|const|let)\b)/gm,'');
  if(/^import\s|^export\s/m.test(flattened)) throw new Error('Unbundled dependency in '+file);
  code.push(flattened);
}
for (const file of ['server/router.mjs','server/api.mjs','server/schedules.mjs']) await appendModule(file);
const cipher = hasArchive ? await readFile(path.join(archiveDirectory,'launch-seed.enc')) : Buffer.alloc(0);
code.push('const publicAssets = '+JSON.stringify(assets)+';');
code.push('export default createSite(publicAssets, handleApi, '+JSON.stringify(cipher.toString('base64'))+', handleSchedule);');
await mkdir(path.join(root,'dist/server'),{recursive:true});
await mkdir(path.join(root,'dist/.openai'),{recursive:true});
await writeFile(path.join(root,'dist/server/index.js'),code.join('\n'));
await copyFile(path.join(root,'.openai/hosting.json'),path.join(root,'dist/.openai/hosting.json'));
console.log('Built '+Object.keys(assets).length+' public assets. Private archive included: '+hasArchive);
