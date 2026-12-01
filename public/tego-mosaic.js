const letters = [
  ['111111', '001100', '001100', '001100', '001100', '001100', '001100'],
  ['11111',  '10000',  '10000',  '11100',  '10000',  '10000',  '11111'],
  ['011110', '100001', '100000', '100111', '100001', '100001', '011110'],
  ['011110', '100001', '100001', '100001', '100001', '100001', '011110']
];

export const mosaicCapacity = letters.join('').split('1').length - 1;

// In a partly filled page, distribute photos across the whole word. Empty
// cells retain the silhouette but never act like unavailable photographs.
export function createPhotoMosaic(photos, createTile) {
  const word = document.createElement('div');
  word.className = 'mosaic-word';
  word.setAttribute('role', 'group');
  word.setAttribute('aria-label', 'TEGO 사진 모자이크');
  const slots = new Map();
  photos.slice(0, mosaicCapacity).forEach((item, index, items) => {
    slots.set(Math.floor((index + .5) * mosaicCapacity / items.length), item);
  });
  let position = 0;
  for (const rows of letters) {
    const letter = document.createElement('div');
    letter.className = 'mosaic-letter';
    for (const row of rows) {
      for (const [column, bit] of [...row].entries()) {
        const item = bit === '1' ? slots.get(position++) : undefined;
        const cell = item ? createTile(item) : document.createElement('span');
        if (!item) {
          cell.className = bit === '1' ? 'mosaic-empty' : 'mosaic-space';
          cell.setAttribute('aria-hidden', 'true');
        } else {
          cell.classList.add('mosaic-photo');
          if (column === 0) cell.classList.add('mosaic-edge-left');
          if (column === row.length - 1) cell.classList.add('mosaic-edge-right');
        }
        letter.append(cell);
      }
    }
    word.append(letter);
  }
  return word;
}

// The outlines follow the green letterforms of the club wordmark. Coordinates
// are shared by the SVG silhouette and the photo layout, including O's counter.
const wordWidth = 298;
const wordHeight = 58;
const glyphs = [
  [[[0,0],[72,0],[66,15],[42,15],[42,58],[24,58],[24,15],[0,15]]],
  [[[89,0],[149,0],[143,15],[93,15],[93,22],[139,22],[139,36],
    [93,36],[93,43],[143,43],[143,58],[89,58],[84,57.4],[80.5,55.5],
    [78,52.5],[76.5,48.5],[76,44],[76,14],[76.5,9.5],[78,5.5],[81,2.5],[85,.6]]],
  [[[166,0],[225,0],[219,15],[170,15],[170,43],[201,43],[201,36],
    [181,36],[187,22],[219,22],[219,44],[218.5,49],[217,52.5],[214,55.5],
    [210,57.4],[206,58],[166,58],[161,57.4],[157,55.5],[154,52.5],
    [152.5,48.5],[152,44],[152,14],[152.5,9.5],[154,5.5],[157,2.5],[161,.6]]],
  [[[243,0],[284,0],[289,.6],[293,2.5],[296,6],[297.5,10],[298,14],
    [298,44],[297.5,48.5],[296,52.5],[293,55.5],[289,57.4],[284,58],
    [243,58],[238,57.4],[234,55.5],[231,52.5],[229.5,48.5],[229,44],
    [229,14],[229.5,9.5],[231,5.5],[234,2.5],[238,.6]],
   [[248,15],[248,43],[279,43],[279,15]]]
];

export const mosaicPath = glyphs.flat().map(ring =>
  'M' + ring.map(([x,y]) => x + ' ' + y).join('L') + 'Z'
).join(' ');

function ringArea(ring) {
  let twiceArea = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x, y] = ring[i];
    const [nextX, nextY] = ring[(i + 1) % ring.length];
    twiceArea += x * nextY - nextX * y;
  }
  return Math.abs(twiceArea) / 2;
}

const inkArea = glyphs.reduce((total, [outline, ...holes]) =>
  total + ringArea(outline) - holes.reduce((sum, ring) => sum + ringArea(ring), 0), 0);

// Between consecutive horizontal strokes each outer edge is monotone.
// Intersect both ends of a row so even a corner tile fits inside the letter.
const strokeBoundaries = [0, 15, 22, 36, 43, wordHeight];

function scanline(glyph, y) {
  const edges = [];
  for (const ring of glyph) {
    for (let i = 0; i < ring.length; i++) {
      const [x0, y0] = ring[i];
      const [x1, y1] = ring[(i + 1) % ring.length];
      if ((y0 > y) !== (y1 > y)) edges.push(x0 + (y - y0) * (x1 - x0) / (y1 - y0));
    }
  }
  return edges.sort((a, b) => a - b);
}

function denseLayout(count) {
  const targetSide = Math.sqrt(inkArea / count);
  const runs = [];
  let totalWidth = 0;
  for (const glyph of glyphs) {
    for (let band = 1; band < strokeBoundaries.length; band++) {
      const top = strokeBoundaries[band - 1];
      const height = strokeBoundaries[band] - top;
      const rows = Math.max(1, Math.round(height / targetSide));
      const h = height / rows;
      for (let row = 0; row < rows; row++) {
        const y = top + row * h;
        const inset = h * 1e-7;
        const upper = scanline(glyph, y + inset);
        const lower = scanline(glyph, y + h - inset);
        for (let edge = 0; edge < upper.length; edge += 2) {
          const x = Math.max(upper[edge], lower[edge]);
          const width = Math.min(upper[edge + 1], lower[edge + 1]) - x;
          if (width <= 0) continue;
          runs.push({x, y, width, h});
          totalWidth += width;
        }
      }
    }
  }

  // Round cumulative endpoints. Every real photo gets one tile, with no
  // remainder row to truncate or repeat at the end of the word.
  const cells = [];
  let widthSoFar = 0;
  for (const run of runs) {
    widthSoFar += run.width;
    const end = Math.round(count * widthSoFar / totalWidth);
    const columns = end - cells.length;
    if (columns === 0) continue;
    const w = run.width / columns;
    for (let column = 0; column < columns; column++) {
      cells.push({x: run.x + column * w, y: run.y, w, h: run.h});
    }
  }
  return cells;
}

// A handful of results can occupy wider portions of the strokes while the
// noninteractive silhouette supplies the rest of the word.
const sparseWindows = [
  [4,0,30,15],[24,18,18,21],[24,39,18,19],
  [94,0,35,15],[85,22,35,14],[95,43,34,15],
  [170,0,35,15],[152,18,18,23],[171,43,34,15],
  [248,0,31,15],[229,17,19,24],[248,43,31,15]
].map(([x,y,w,h]) => ({x,y,w,h}));

export function layoutMosaic(count) {
  if (!Number.isSafeInteger(count) || count < 0) throw new RangeError('Invalid photo count');
  const width = wordWidth;
  const height = wordHeight;
  if (count === 0) return {width, height, cells: []};
  if (count >= 64) return {width, height, cells: denseLayout(count)};

  const slots = count <= sparseWindows.length ? sparseWindows : denseLayout(64);
  const cells = Array.from({length: count}, (_, index) => {
    const slot = Math.floor((index + .5) * slots.length / count);
    return {...slots[slot]};
  });
  return {width, height, cells};
}
