// Packing drawings into a tileset: reuse of same and mirrored tiles, stable
// numbers across repacks, and placements that redraw every frame exactly.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newDrawing,
  pixelValue,
  setPixel,
  pixelAt,
  pixelInk,
} from '../apps/desktop/domain/drawings.js';
import { packDrawings } from '../apps/desktop/domain/tilepack.js';
import { newTileset, tilePixel } from '../apps/desktop/domain/tilesets.js';

/** An asymmetric L of `ink` with its corner at (x, y). */
const mark = (d, f, x, y, bank = 0, ink = 1) => {
  for (let i = 0; i < 4; i++) setPixel(d, d.frames[f], x, y + i, pixelValue(bank, ink));
  for (let i = 1; i < 3; i++) setPixel(d, d.frames[f], x + i, y + 3, pixelValue(bank, ink));
};
/** Every frame redrawn from its placements matches the drawing's inks. */
function assertRedraws(d, packed) {
  d.frames.forEach((frame, f) => {
    const want = d.frames[f].pixels.map(pixelInk);
    const got = Array(d.width * d.height).fill(0);
    for (const c of packed.placements[d.id][f])
      for (let y = 0; y < 8; y++)
        for (let x = 0; x < 8; x++) {
          const px = c.x + x,
            py = c.y + y;
          if (px < 0 || py < 0 || px >= d.width || py >= d.height) continue;
          got[py * d.width + px] = tilePixel(
            packed.tileset,
            c.tile,
            c.flipX ? 7 - x : x,
            c.flipY ? 7 - y : y,
          );
        }
    assert.deepEqual(got, want, `frame ${f}`);
  });
}

test('same and mirrored cells share one tile; banks do not split tiles', () => {
  const d = newDrawing('a', 'a', 24, 8);
  mark(d, 0, 1, 1);
  // The same L mirrored left-right in the next cell, and plain in bank 3.
  for (let i = 0; i < 4; i++) setPixel(d, d.frames[0], 14, 1 + i, 1);
  for (let i = 1; i < 3; i++) setPixel(d, d.frames[0], 14 - i, 4, 1);
  mark(d, 0, 17, 1, 3);
  const packed = packDrawings(newTileset('t', 't'), [d]);
  assert.deepEqual(packed.errors, []);
  assert.equal(packed.used, 2);
  const cells = packed.placements.a[0];
  assert.equal(cells.length, 3);
  assert.ok(cells.every((c) => c.tile === 1));
  assert.equal(cells[1].flipX, true);
  assert.equal(cells[2].bank, 3);
  assertRedraws(d, packed);
});

test('numbers stay put when a drawing changes, and freed tiles clear', () => {
  const a = newDrawing('a', 'a', 8, 8),
    b = newDrawing('b', 'b', 16, 8);
  mark(a, 0, 0, 0, 0, 2);
  mark(b, 0, 0, 0, 0, 3);
  mark(b, 0, 9, 0, 0, 4);
  const first = packDrawings(newTileset('t', 't'), [a, b]);
  const tileOf = (p, id, i = 0) => p.placements[id][0][i].tile;
  const [ta, tb0, tb1] = [tileOf(first, 'a'), tileOf(first, 'b', 0), tileOf(first, 'b', 1)];
  // Clear drawing a: its tile frees; b keeps its numbers even packed first.
  a.frames[0].pixels.fill(0);
  const second = packDrawings(first.tileset, [b, a]);
  assert.equal(tileOf(second, 'b', 0), tb0);
  assert.equal(tileOf(second, 'b', 1), tb1);
  assert.equal(tilePixel(second.tileset, ta, 0, 0), 0);
  // A new tile takes the lowest free number.
  mark(a, 0, 0, 0, 0, 5);
  const third = packDrawings(second.tileset, [b, a]);
  assert.equal(tileOf(third, 'a'), ta);
  assertRedraws(b, third);
});

test('a tile stored mirrored keeps its number and its cells flip again', () => {
  const a = newDrawing('a', 'a', 8, 8);
  mark(a, 0, 0, 0);
  const first = packDrawings(newTileset('t', 't'), [a]);
  // Redraw the drawing mirrored: the same tile, now used flipped.
  const flipped = newDrawing('a', 'a', 8, 8);
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++)
      setPixel(flipped, flipped.frames[0], 7 - x, y, pixelAt(a, a.frames[0], x, y));
  const second = packDrawings(first.tileset, [flipped]);
  assert.equal(second.placements.a[0][0].tile, first.placements.a[0][0].tile);
  assert.equal(second.placements.a[0][0].flipX, true);
  assertRedraws(flipped, second);
});

test('too many tiles leaves the tileset as it was', () => {
  const d = newDrawing('d', 'd', 8, 8);
  d.frames = [];
  for (let i = 0; i < 256; i++) {
    const frame = { pixels: Array(64).fill(0) };
    // 256 different tiles: the bits of i, one pixel each.
    for (let b = 0; b < 8; b++) if (i & (1 << b)) frame.pixels[b] = 1;
    frame.pixels[63] = 2;
    d.frames.push(frame);
  }
  const t = newTileset('t', 't');
  const packed = packDrawings(t, [d]);
  assert.equal(packed.tileset, t);
  assert.match(packed.errors[0], /256 tiles/);
});

test('cells mixing banks are flagged', () => {
  const d = newDrawing('d', 'd', 8, 8);
  setPixel(d, d.frames[0], 0, 0, pixelValue(1, 1));
  setPixel(d, d.frames[0], 1, 0, pixelValue(2, 1));
  setPixel(d, d.frames[0], 2, 0, pixelValue(2, 1));
  const c = packDrawings(newTileset('t', 't'), [d]).placements.d[0][0];
  assert.equal(c.mixed, true);
  assert.equal(c.bank, 2);
});
