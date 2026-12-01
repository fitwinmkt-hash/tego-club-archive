import { mosaicPreviews } from './mosaic-previews.mjs';
import { mosaicAtlasData } from './mosaic-atlas-data.mjs';

function atlasBytes(base64) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(base64);
  return Uint8Array.from(atob(base64), character => character.charCodeAt(0));
}

const atlasCrcTable = Uint32Array.from({length:256}, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  return crc >>> 0;
});

function atlasPngChunk(name, data) {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(new TextEncoder().encode(name), 4);
  chunk.set(data, 8);
  let crc = 0xffffffff;
  for (let i = 4; i < chunk.length - 4; i++) {
    crc = (crc >>> 8) ^ atlasCrcTable[(crc ^ chunk[i]) & 255];
  }
  view.setUint32(chunk.length - 4, (crc ^ 0xffffffff) >>> 0);
  return chunk;
}

async function maskedAtlasPng(visible, atlasData, slotCount) {
  const {columns, rows, tileSize, pixels, palette} = atlasData;
  const width = columns * tileSize, height = rows * tileSize;
  const pixelStream = new Blob([atlasBytes(pixels)]).stream().pipeThrough(new DecompressionStream('deflate'));
  const original = new Uint8Array(await new Response(pixelStream).arrayBuffer());
  if (original.length !== width * height) throw new Error('Unexpected mosaic atlas dimensions');

  // Every row begins with PNG filter 0. Only currently listed tiles are copied.
  // Unused and removed slots share one solid color, palette entry 0.
  const scanlines = new Uint8Array((width + 1) * height);
  for (let slot = 0; slot < slotCount; slot++) {
    if (!(visible[slot >> 3] & (1 << (slot & 7)))) continue;
    const left = (slot % columns) * tileSize;
    const top = Math.floor(slot / columns) * tileSize;
    for (let y = top; y < top + tileSize; y++) {
      const start = y * width + left;
      scanlines.set(original.subarray(start, start + tileSize), y * (width + 1) + 1 + left);
    }
  }

  const header = new Uint8Array(13);
  const dimensions = new DataView(header.buffer);
  dimensions.setUint32(0, width);
  dimensions.setUint32(4, height);
  header.set([8, 3], 8); // Eight-bit indexed color, standard compression, no interlacing.
  const stream = new Blob([scanlines]).stream().pipeThrough(new CompressionStream('deflate'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  return new Blob([
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    atlasPngChunk('IHDR', header),
    atlasPngChunk('PLTE', atlasBytes(palette)),
    atlasPngChunk('IDAT', compressed),
    atlasPngChunk('IEND', new Uint8Array())
  ], {type:'image/png'});
}

export function createMosaicAtlas(previews, atlasData) {
  const mosaicSlotMap = new Map(Object.keys(previews).map((source, index) => [source, index]));
  function mosaicSlotFor(sourceId) {
    return mosaicSlotMap.get(sourceId);
  }

  let atlasCompleteImage;
  let atlasMaskedImage;
  let atlasMaskedTag;
  async function serveMosaicAtlas(request, visibleSources) {
    if (mosaicSlotMap.size === 0) {
      return new Response(null, {status:204, headers:{'Cache-Control':'private, no-cache'}});
    }
    const visible = new Uint8Array(Math.ceil(mosaicSlotMap.size / 8));
    let count = 0;
    for (const source of visibleSources) {
      const slot = mosaicSlotFor(source);
      if (slot === undefined) continue;
      const bit = 1 << (slot & 7);
      if (visible[slot >> 3] & bit) continue;
      visible[slot >> 3] |= bit;
      count++;
    }

    const complete = count === mosaicSlotMap.size;
    let visibilityTag = 'all';
    if (!complete) {
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', visible));
      visibilityTag = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
    }
    const etag = '"' + atlasData.version + '-' + visibilityTag + '"';
    const headers = {
      'Content-Type': complete ? 'image/webp' : 'image/png',
      'Cache-Control': 'private, no-cache',
      'ETag': etag,
      'Cross-Origin-Resource-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff'
    };
    const matches = (request.headers.get('If-None-Match') || '').split(',').some(value => {
      const tag = value.trim().replace(/^W\//, '');
      return tag === etag || tag === '*';
    });
    if (matches) return new Response(null, {status:304, headers});
    if (request.method === 'HEAD') return new Response(null, {headers});

    if (complete) {
      atlasCompleteImage ??= atlasBytes(atlasData.webp);
      return new Response(atlasCompleteImage, {headers});
    }
    if (etag !== atlasMaskedTag) {
      atlasMaskedTag = etag;
      atlasMaskedImage = maskedAtlasPng(visible, atlasData, mosaicSlotMap.size).catch(error => {
        if (atlasMaskedTag === etag) atlasMaskedTag = undefined;
        throw error;
      });
    }
    return new Response(await atlasMaskedImage, {headers});
  }
  return {mosaicSlotFor, serveMosaicAtlas};
}

const galleryAtlas = createMosaicAtlas(mosaicPreviews, mosaicAtlasData);
export const mosaicSlotFor = galleryAtlas.mosaicSlotFor;
export const serveMosaicAtlas = galleryAtlas.serveMosaicAtlas;
