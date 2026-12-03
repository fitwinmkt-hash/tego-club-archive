// Build first with node scripts/build.mjs. Exercise the production Worker entrypoint.
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';

const entry = new URL('../dist/server/index.js',import.meta.url);
test('published bundle serves public pages and protects member operations and backing objects', {
  skip:existsSync(entry) ? false : 'Run node scripts/build.mjs before testing the built Worker'
}, async()=>{
  const {default:worker} = await import(entry.href);
  const origin='https://tego-smoke.example.test';
  const fetchPath = (path,opts={})=>worker.fetch(new Request(origin+path,opts),{AUTH_ORIGIN:origin},{});
  for (const path of ['/','/photos','/honours','/videos','/calendar','/members','/archive-import']) {
    const page=await fetchPath(path); assert.equal(page.status,200,path);
    assert.match(page.headers.get('content-type'),/text\/html/);
    const html = await page.text();
    assert.match(html,/TEGO/i);
    assert.doesNotMatch(html,/클럽 연혁|href=["'](?:\/?history(?:\.html)?|\/?#history)["']/);
    if (path === '/') {
      assert.match(html,/<a href="\/photos">사진 보관함<\/a>/);
      assert.match(html,/<source media="\(prefers-reduced-motion: reduce\)" srcset="\/assets\/tego-intro\.webp">/);
      const src = html.match(/<img [^>]*src="(\/assets\/tego-opening\.gif(?:\?v=\d+)?)"/)?.[1];
      assert.ok(src);
      assert.ok(html.includes('rel="preload" href="' + src + '"'));
      const opening = await fetchPath(src);
      assert.equal(opening.status, 200);
      assert.equal(opening.headers.get('content-type'), 'image/gif');
      assert.equal(Buffer.from(await opening.arrayBuffer()).toString('ascii', 0, 6), 'GIF89a');
      assert.equal([...html.matchAll(/<figure class="feature-slide\b/g)].length,4);
      assert.doesNotMatch(html,/data-photo-gallery|photo-gallery\.(css|js)/);
    }
    if (path === '/honours' || path === '/videos') {
      assert.match(html, /class="record-count"/);
      assert.doesNotMatch(html,/<!--CLUB_RECORDS-->/);
      assert.equal(page.headers.get('X-Robots-Tag'),null);
    }
    if (path === '/photos') {
      assert.match(html,/data-photo-gallery\b/);
      assert.match(html,/src="\/photo-gallery\.js/);
      assert.match(html,/href="\/photo-gallery\.css/);
      assert.doesNotMatch(html,/<(?:link|img)[^>]+(?:href|src)="\/api\/photos\/(?:mosaic|[\da-f-]{36}\/)/);
    }
    assert.equal(page.headers.get('X-Content-Type-Options'),'nosniff');
  }
  for (const path of ['/history','/history/','/history.html','/drafts/history.html']) {
    assert.equal((await fetchPath(path)).status,404,path);
  }
  for (const path of ['/matches','/members?tab=results&videos=1']) {
    const page=await fetchPath(path);
    assert.equal(page.status,302);
    assert.equal(new URL(page.headers.get('location')).pathname,'/videos');
  }
  const qr=await fetchPath('/assets/member-qr.png');
  assert.equal(qr.status,200); assert.equal(qr.headers.get('Content-Type'),'image/png');
  const id='54515195-63bd-4639-801d-65e1959a2930';
  for (const path of ['/api/results','/api/admin/members','/api/import/status']) {
    const res=await fetchPath(path);
    assert.equal(res.status,401,path);
    assert.match(res.headers.get('cache-control'),/no-store/);
  }
  for (const path of ['/server/launch-seed.enc','/server/api.mjs','/.openai/hosting.json','/dist/server/index.js','/private/photos/'+id+'/original']) {
    assert.equal((await fetchPath(path)).status,404,path);
  }
  assert.equal((await (await fetchPath('/api/me')).json()).status,'anonymous');
});
