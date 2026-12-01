// Local visual preview. No identity from the originating browser is trusted.
import {renderClubRecords} from '../server/club-records.mjs';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {mosaicPreviews} from '../server/mosaic-previews.mjs';
import {mosaicSlotFor, serveMosaicAtlas} from '../server/mosaic-atlas.mjs';
import {mosaicResponse} from '../server/api.mjs';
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
// With no local index show only the four group photographs already on the public home page.
const homePhotos = [
  ['hero-2016','클럽의 이름을 펼친 날','2016','일상'],
  ['hero-championship-group','TEGO 챔피언십','','TEGO Championship'],
  ['hero-2024','BEST90배 전국클럽대항전 우승','2024','단체전'],
  ['hero-2025','TEGO 회장배 챔피언십','2025','TEGO Championship']
];
const previewAssets = new Map();
let photos;
try {
  photos = JSON.parse(await readFile(path.join(fixtureRoot,'index.json'),'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
  photos = homePhotos.map(([asset,title,date,category]) => {
    const hex = createHash('sha256').update('local-preview/' + asset).digest('hex');
    const id = [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20,32)].join('-');
    previewAssets.set(id,asset);
    return {id,title,date,category,previewOnly:true,thumbUrl:'/api/photos/'+id+'/thumb',fileUrl:'/api/photos/'+id+'/file'};
  });
}

const unlisted = new Set(unlistedPhotoSources);
photos = photos.filter(photo => !photo.deleted && !unlisted.has(photo.sourceId));
const photoIds = new Set(photos.map(photo => photo.id));

function matchingPhotos(params) {
  const year = params.get('year'), category = params.get('category');
  const query = (params.get('q') || '').trim().toLowerCase();
  return photos.filter(photo =>
    (!year || photo.date.startsWith(year)) && (!category || photo.category === category) &&
    (!query || (photo.title+' '+photo.category).toLowerCase().includes(query)));
}

function photoPage(matches, params) {
  const page = Math.max(1, Number.parseInt(params.get('page')) || 1);
  const pageSize = Math.min(72,Math.max(1,Number.parseInt(params.get('pageSize')) || 24));
  const items = matches.slice((page-1)*pageSize,page*pageSize).map(({id,title,date,category,previewOnly,thumbUrl,fileUrl}) =>
    ({id,title,date,category,previewOnly,thumbUrl,fileUrl}));
  return {items,total:matches.length,page,pageSize};
}

function mosaicItem({id,title,previewOnly,sourceId}) {
  const mini = mosaicPreviews[sourceId];
  return mini ? {id,title,previewOnly,mini:'data:image/webp;base64,'+mini} : {id,title,previewOnly};
}

const portArg = process.argv.indexOf('--port');
const port = Number(process.env.PORT || (portArg>=0 && process.argv[portArg+1]) || 5173);
http.createServer(async (req,res)=>{
  const {pathname,searchParams} = new URL(req.url,'http://localhost');
  const request = new Request(new URL(req.url,'http://localhost'),{method:req.method,headers:req.headers});
  async function send(response) {
    res.writeHead(response.status,Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  }
  if (pathname === '/api/photos/mosaic-atlas' && (req.method === 'GET' || req.method === 'HEAD')) {
    return send(await serveMosaicAtlas(request,photos.map(photo=>photo.sourceId)));
  }
  if (req.method === 'GET' && (pathname === '/api/photos' || pathname === '/api/photos/mosaic')) {
    const matches = matchingPhotos(searchParams);
    if (pathname === '/api/photos/mosaic' && searchParams.get('format') === 'atlas') {
      return send(await mosaicResponse(request,matches.map(photo=>({id:photo.id,title:photo.title,slot:mosaicSlotFor(photo.sourceId)}))));
    }
    const payload = pathname === '/api/photos/mosaic' ? {items:matches.map(mosaicItem)} : photoPage(matches,searchParams);
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
    return res.end(JSON.stringify(payload));
  }
  const image = /^\/api\/photos\/([a-f0-9-]{36})\/(thumb|file)$/.exec(pathname);
  if (image && ['GET','HEAD'].includes(req.method)) {
    if (!photoIds.has(image[1])) { res.writeHead(404);return res.end(); }
    try {
      const asset = previewAssets.get(image[1]);
      const file = asset
        ? path.join(publicRoot,'assets/highlights',asset+(image[2]==='thumb'?'-small.webp':'.webp'))
        : path.join(fixtureRoot,image[1]+'-'+image[2]+'.jpg');
      const bytes = await readFile(file);
      res.writeHead(200,{'Content-Type':asset ? 'image/webp' : 'image/jpeg','Content-Length':bytes.length});
      return res.end(req.method === 'HEAD' ? undefined : bytes);
    } catch { res.writeHead(404);return res.end(); }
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
