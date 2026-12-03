import assert from 'node:assert/strict';
import test from 'node:test';
import {deflateSync, inflateSync} from 'node:zlib';
import {createMosaicAtlas} from '../server/mosaic-atlas.mjs';

// Three plain grayscale squares exercise masking without publishing archive photos.
const sources = ['first-tile', 'second-tile', 'third-tile'];
const previews = Object.fromEntries(sources.map(source => [source, true]));
const mosaicAtlasData = {
  columns:2, rows:2, tileSize:2, version:'test-gray',
  webp:'UklGRiQAAABXRUJQVlA4TBgAAAAvA8AAAB/wGbPPmH3GbP4DAQ6H0o/ofzA=',
  pixels:deflateSync(Buffer.from([1,1,2,2,1,1,2,2,3,3,0,0,3,3,0,0])).toString('base64'),
  palette:Buffer.from([255,255,255,51,51,51,102,102,102,153,153,153]).toString('base64')
};

function atlasRequest(tag, method = 'GET') {
  return new Request('https://tego.example/api/photos/mosaic-atlas', {
    method,
    headers:tag ? {'If-None-Match':tag} : {}
  });
}

function readIndexedPng(bytes) {
  assert.deepEqual([...bytes.subarray(0,8)], [137,80,78,71,13,10,26,10]);
  const chunks = [];
  for (let i = 8; i < bytes.length;) {
    const size = bytes.readUInt32BE(i);
    chunks.push([bytes.toString('ascii',i+4,i+8),bytes.subarray(i+8,i+8+size)]);
    i += size + 12;
  }
  assert.deepEqual(chunks.map(([name]) => name), ['IHDR','PLTE','IDAT','IEND']);
  const [[,header],[,palette],[,compressed]] = chunks;
  const {columns,rows,tileSize} = mosaicAtlasData;
  assert.equal(header.readUInt32BE(0), columns * tileSize);
  assert.equal(header.readUInt32BE(4), rows * tileSize);
  assert.deepEqual([...header.subarray(8)], [8,3,0,0,0]);
  assert.deepEqual(palette, Buffer.from(mosaicAtlasData.palette, 'base64'));
  return inflateSync(compressed);
}

test('an installation without an archive has no atlas slots or thumbnail body', async () => {
  const empty = createMosaicAtlas({}, {rows:0,columns:64,tileSize:12,version:'empty',webp:'',palette:'',pixels:''});
  assert.equal(empty.mosaicSlotFor('new-member-photo'), undefined);
  for (const method of ['GET','HEAD']) {
    const response = await empty.serveMosaicAtlas(atlasRequest(undefined,method), ['new-member-photo']);
    assert.equal(response.status,204);
    assert.equal(response.headers.get('content-type'), null);
    assert.equal(response.body, null);
  }
});

test('the member atlas revalidates against live photos and removes the actual pixels of hidden slots', async () => {
  const {mosaicSlotFor, serveMosaicAtlas} = createMosaicAtlas(previews, mosaicAtlasData);
  assert.equal(mosaicSlotFor(sources[0]), 0);
  assert.equal(mosaicSlotFor(sources.at(-1)), sources.length - 1);
  assert.equal(mosaicSlotFor(null), undefined);
  assert.equal(mosaicSlotFor('__proto__'), undefined);

  const full = await serveMosaicAtlas(atlasRequest(), sources);
  const fullTag = full.headers.get('ETag');
  assert.match(full.headers.get('Cache-Control'), /private.*no-store/);
  assert.equal(full.headers.get('Content-Type'), 'image/webp');
  assert.deepEqual(Buffer.from(await full.arrayBuffer()), Buffer.from(mosaicAtlasData.webp,'base64'));
  const cached = await serveMosaicAtlas(atlasRequest('W/' + fullTag), [...sources].reverse());
  assert.equal(cached.status, 304);
  assert.equal(cached.body, null);

  const hidden = Math.floor(sources.length / 2);
  const subset = sources.filter((_, i) => i !== hidden);
  subset.push(sources[0], null, 'new-member-photo');
  const masked = await serveMosaicAtlas(atlasRequest(fullTag), subset);
  assert.equal(masked.status, 200);
  assert.equal(masked.headers.get('Content-Type'), 'image/png');
  const maskedTag = masked.headers.get('ETag');
  assert.notEqual(maskedTag, fullTag);
  const pixels = readIndexedPng(Buffer.from(await masked.arrayBuffer()));

  const {columns,rows,tileSize} = mosaicAtlasData;
  const width = columns * tileSize;
  const height = rows * tileSize;
  const original = inflateSync(Buffer.from(mosaicAtlasData.pixels, 'base64'));
  assert.equal(pixels.length, (width+1)*height);
  const flat = Buffer.alloc(tileSize);
  for (let y = 0; y < height; y++) {
    const offset = y * (width+1);
    assert.equal(pixels[offset], 0);
    for (let column = 0; column < columns; column++) {
      const x = column * tileSize;
      const slot = Math.floor(y / tileSize) * columns + column;
      const expected = slot === hidden || slot >= sources.length ? flat : original.subarray(y*width+x,y*width+x+tileSize);
      assert.deepEqual(pixels.subarray(offset+1+x, offset+1+x+tileSize), expected);
    }
  }
  assert.equal((await serveMosaicAtlas(atlasRequest(maskedTag), subset)).status, 304);
  const restored = await serveMosaicAtlas(atlasRequest(maskedTag, 'HEAD'), sources);
  assert.equal(restored.status, 200);
  assert.equal(restored.headers.get('ETag'), fullTag);
  assert.equal(restored.body, null);
});

test('the public overview returns only one averaged RGB triple for each visible tile', async () => {
  const {mosaicOverview} = createMosaicAtlas(previews, mosaicAtlasData);
  const result = await mosaicOverview([sources[1], 'uploaded-photo', sources[0]]);
  assert.deepEqual(Object.keys(result).sort(), ['colors', 'total']);
  assert.equal(result.total, 3);
  assert.deepEqual([...Buffer.from(result.colors,'base64')], [102,102,102,69,103,84,51,51,51]);
});
