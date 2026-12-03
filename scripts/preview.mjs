// Local visual preview. No identity from the originating browser is trusted.
import {publicRecordRows, renderClubRecords} from '../server/club-records.mjs';
import http from 'node:http';
import {readFile, readdir} from 'node:fs/promises';
import path from 'node:path';
import {mosaicOverview} from '../server/mosaic-atlas.mjs';
import {unlistedPhotoSources} from '../server/photo-curation.mjs';
const publicRoot = path.resolve('public');
const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'text/javascript','.gif':'image/gif','.webp':'image/webp','.png':'image/png','.json':'application/json','.txt':'text/plain'};
const pages={
  '/':'/index.html',
  '/photos': '/photos.html',
  '/honours':'/honours.html',
  '/videos':'/videos.html',
  '/members':'/members.html',
  '/calendar':'/calendar.html',
  '/archive-import':'/archive-import.html'
};
// Developers can opt into real local preview records under this ignored directory.
const fixtureRoot = path.resolve('.openai/local-photo-preview');
let photos = [];
try {
  photos = JSON.parse(await readFile(path.join(fixtureRoot,'index.json'),'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  // Without a private archive the demo uses the count of the public home photos.
  const highlights = await readdir(path.join(publicRoot, 'assets/highlights'));
  photos = highlights.filter(name => name.endsWith('-small.webp')).map(() => ({}));
}

const unlisted = new Set(unlistedPhotoSources);
photos = photos.filter(photo => !photo.deleted && !unlisted.has(photo.sourceId));
const photoIds = new Set(photos.map(photo => photo.id));

const honourPhotos = new Set(publicRecordRows('honours').map(row => row.photoId).filter(Boolean));

const portArg = process.argv.indexOf('--port');
const port = Number(process.env.PORT || (portArg>=0 && process.argv[portArg+1]) || 5173);
http.createServer(async (req,res)=>{
  const {pathname} = new URL(req.url,'http://localhost');
  const readMethod = req.method === 'GET' || req.method === 'HEAD';
  if (pathname === '/api/photos/overview' && readMethod) {
    const data = await mosaicOverview(photos.map(photo => photo.sourceId));
    res.writeHead(200, {'Content-Type':'application/json', 'Cache-Control':'no-store'});
    return res.end(req.method === 'HEAD' ? undefined : JSON.stringify(data));
  }
  const image = /^\/api\/honours\/photos\/([a-f0-9-]{36})\/thumb$/.exec(pathname);
  if (image && readMethod) {
    if (honourPhotos.has(image[1]) && photoIds.has(image[1])) {
      try {
        const bytes = await readFile(path.join(fixtureRoot, image[1]+'-thumb.jpg'));
        res.writeHead(200, {'Content-Type':'image/jpeg', 'Content-Length':bytes.length,'Cache-Control':'no-store'});
        return res.end(req.method === 'HEAD' ? undefined : bytes);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    res.writeHead(404, {'Cache-Control':'no-store'});
    return res.end();
  }
  if(pathname.startsWith('/api/')) {
    res.writeHead(pathname==='/api/me'?200:401,{'Content-Type':'application/json','Cache-Control':'no-store'});
    return res.end(JSON.stringify(pathname==='/api/me'?{status:'anonymous',admin:false}:{error:'회원 인증이 필요합니다.'}));
  }
  const file = path.resolve(publicRoot,'.'+(Object.hasOwn(pages,pathname)?pages[pathname]:pathname));
  if(!file.startsWith(publicRoot+path.sep)) {res.writeHead(404);return res.end();}
  try {const raw=await readFile(file);const archive=/^\/(honours|videos)(?:\.html)?$/.exec(pathname);const bytes=archive ? renderClubRecords(raw.toString(),archive[1]) : raw;res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'});res.end(bytes);}
  catch {res.writeHead(404);res.end();}
}).listen(port,'0.0.0.0',()=>console.log('TEGO visual preview on port '+port));
