import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutMosaic, mosaicPath } from '../public/tego-mosaic.js';

const epsilon = 1e-6;
const glyphEdges = [76, 152, 229, 299];

test('zero results contain no interactive photo tiles', () => {
  assert.deepEqual(layoutMosaic(0).cells, []);
  assert.ok(mosaicPath.startsWith('M'));
});

test('sparse, threshold, and large sets keep exactly one rectangle per photo', () => {
  for (const n of [1, 2, 3, 4, 7, 12, 13, 27, 48, 63, 64, 65, 95, 96, 97, 385, 4214, 10001]) {
    const {width, height, cells} = layoutMosaic(n);
    assert.equal(cells.length, n);
    const distinct = new Set();
    const occupiedLetters = new Set();
    for (const {x, y, w, h} of cells) {
      assert.ok(w > 0 && h > 0);
      assert.ok(x >= 0 && y >= 0 && x + w <= width + epsilon && y + h <= height + epsilon);
      distinct.add([x,y,w,h].join(','));
      occupiedLetters.add(glyphEdges.findIndex(edge => x < edge));
    }
    assert.equal(distinct.size, n);
    if (n >= 4) assert.equal(occupiedLetters.size, 4);
  }
  assert.deepEqual(layoutMosaic(97), layoutMosaic(97));
});

test('sparse photo windows remain legible and do not occlude one another', () => {
  const {cells} = layoutMosaic(12);
  for (const [i, a] of cells.entries()) {
    assert.ok(Math.min(a.w, a.h) >= 14);
    for (const b of cells.slice(i + 1)) {
      assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);
    }
  }
});

test('dense tiles are near-square, fill all four letters, and preserve counters and gaps', () => {
  const {width, height, cells} = layoutMosaic(4214);
  assert.equal(Math.min(...cells.map(c => c.x)), 0);
  assert.equal(Math.min(...cells.map(c => c.y)), 0);
  assert.ok(Math.abs(Math.max(...cells.map(c => c.x + c.w)) - width) < epsilon);
  assert.ok(Math.abs(Math.max(...cells.map(c => c.y + c.h)) - height) < epsilon);

  const rows = new Map();
  for (const tile of cells) {
    assert.ok(tile.w / tile.h > .7 && tile.w / tile.h < 1.4);
    if (!rows.has(tile.y)) rows.set(tile.y, []);
    rows.get(tile.y).push(tile);
  }
  const sortedRows = [...rows].sort(([a], [b]) => a - b);
  for (const [i, [y, tiles]] of sortedRows.entries()) {
    const nextY = sortedRows[i + 1]?.[0] ?? height;
    const ordered = tiles.sort((a, b) => a.x - b.x);
    for (const [j, tile] of ordered.entries()) {
      assert.ok(y + tile.h <= nextY + epsilon);
      assert.ok(tile.x + tile.w <= (ordered[j + 1]?.x ?? width) + epsilon);
    }
  }
  const contains = ([px, py]) => cells.some(c =>
    c.x <= px && px <= c.x + c.w && c.y <= py && py <= c.y + c.h
  );
  for (const point of [[12,8],[32,29],[84,30],[115,29],[161,28],[203,30],[208,40],[238,27],[255,8],[290,31]]) {
    assert.ok(contains(point), 'missing stroke at ' + point);
  }
  for (const point of [[57,28],[115,18],[185,18],[186,39],[260,28],[74,29],[150,29],[225,29]]) {
    assert.ok(!contains(point), 'painted negative space at ' + point);
  }
});
