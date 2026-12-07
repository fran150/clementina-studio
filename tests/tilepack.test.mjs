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

// Studio remembers each frame's tiles after a pack (state.syncPackedTilesets).
import { frameTiles } from '../apps/desktop/domain/tilepack.js';
import { storedDrawing, loadedDrawing } from '../apps/desktop/domain/drawings.js';
function packAndRemember(t, drawings) {
  const r = packDrawings(t, drawings);
  assert.deepEqual(r.errors, []);
  for (const d of drawings)
    d.frames.forEach((f, i) => (f.tiles = frameTiles(r.placements[d.id][i])));
  return r;
}
const fill = (d, x0, v) => {
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) setPixel(d, d.frames[0], x0 + x, y, v);
};

test('an edited cell keeps its tile number, even after a lower number is freed', () => {
  const a = newDrawing('a', 'a', 8, 8),
    b = newDrawing('b', 'b', 16, 8);
  fill(a, 0, 1);
  fill(b, 0, 2);
  fill(b, 8, 3);
  let r = packAndRemember(newTileset('t', 't'), [a, b]);
  assert.deepEqual(
    r.placements.b[0].map((c) => c.tile),
    [2, 3],
  );
  // Drawing a goes away (tile 1 is free), then one pixel of b's second cell changes.
  setPixel(b, b.frames[0], 8, 0, 4);
  r = packAndRemember(r.tileset, [b]);
  assert.deepEqual(
    r.placements.b[0].map((c) => c.tile),
    [2, 3],
  );
  assert.equal(tilePixel(r.tileset, 3, 0, 0), 4);
  assert.equal(tilePixel(r.tileset, 1, 0, 0), 0, 'the freed tile is cleared');
  assertRedraws(b, r);
});

test('a cell edited to match another keeps its own number, so nothing using it goes blank', () => {
  const b = newDrawing('b', 'b', 16, 8);
  fill(b, 0, 2);
  fill(b, 8, 3);
  let r = packAndRemember(newTileset('t', 't'), [b]);
  fill(b, 8, 2);
  r = packAndRemember(r.tileset, [b]);
  assert.deepEqual(
    r.placements.b[0].map((c) => c.tile),
    [1, 2],
  );
  assert.equal(tilePixel(r.tileset, 2, 3, 3), 2);
  // And it stays put on the next pack.
  r = packAndRemember(r.tileset, [b]);
  assert.deepEqual(
    r.placements.b[0].map((c) => c.tile),
    [1, 2],
  );
  assertRedraws(b, r);
});

test('editing one copy of a shared tile gives that cell a new tile and leaves the others', () => {
  const b = newDrawing('b', 'b', 16, 8);
  mark(b, 0, 1, 1);
  mark(b, 0, 9, 1);
  let r = packAndRemember(newTileset('t', 't'), [b]);
  assert.deepEqual(
    r.placements.b[0].map((c) => c.tile),
    [1, 1],
  );
  setPixel(b, b.frames[0], 15, 7, 5);
  r = packAndRemember(r.tileset, [b]);
  assert.deepEqual(
    r.placements.b[0].map((c) => c.tile),
    [1, 2],
  );
  assertRedraws(b, r);
});

test('a tileset drawn before its drawings packs into the same numbers, flips included', () => {
  const src = newDrawing('s', 's', 16, 8);
  mark(src, 0, 1, 1);
  fill(src, 8, 6);
  const t = packAndRemember(newTileset('t', 't'), [src]).tileset;
  // A new drawing of the same art, mirrored, with no tiles remembered.
  const d = newDrawing('d', 'd', 16, 8);
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 16; x++)
      setPixel(d, d.frames[0], 15 - x, y, pixelAt(src, src.frames[0], x, y));
  const r = packDrawings(t, [d]);
  assert.deepEqual(
    r.placements.d[0].map((c) => [c.tile, c.flipX]),
    [
      [2, false],
      [1, true],
    ],
  ); // a solid tile needs no mirror
  assert.deepEqual(r.tileset.chr, t.chr);
});

test('remembered tiles survive saving and loading a drawing', () => {
  const d = newDrawing('d', 'd', 16, 8);
  d.gridX = 4;
  mark(d, 0, 0, 1);
  packAndRemember(newTileset('t', 't'), [d]);
  const back = loadedDrawing(JSON.parse(JSON.stringify(storedDrawing(d))));
  assert.deepEqual(back.frames[0].tiles, d.frames[0].tiles);
  assert.ok(storedDrawing(d).frames[0].tiles.every((s) => /^-?\d+,-?\d+:\d+h?v?$/.test(s)));
});

test('a pinned cell keeps the way round its tile was stored, so a map showing it mirrored stays right', () => {
  const d = newDrawing('d', 'd', 8, 8);
  mark(d, 0, 1, 1);
  d.frames[0].tiles = [{ x: 0, y: 0, tile: 3, flipX: true, flipY: false }];
  const r = packDrawings(newTileset('t', 't'), [d]);
  assert.deepEqual(r.errors, []);
  const c = r.placements.d[0][0];
  assert.deepEqual([c.tile, c.flipX, c.flipY], [3, true, false]);
  // The tile holds the cell mirrored: its corner is on the right.
  assert.equal(tilePixel(r.tileset, 3, 6, 1), 1);
  assert.equal(tilePixel(r.tileset, 1, 1, 1), 0);
  assertRedraws(d, r);
});

test('frames in blocks take one run of tiles each, blank and repeated cells included', () => {
  const d = newDrawing('d', 'd', 16, 8);
  d.tileBlock = 5;
  d.frames.push(structuredClone(d.frames[0]), structuredClone(d.frames[0]));
  mark(d, 0, 1, 1);
  mark(d, 1, 1, 1);
  // Frame 3: the same L mirrored, in the second cell.
  for (let i = 0; i < 4; i++) setPixel(d, d.frames[2], 14, 1 + i, 1);
  for (let i = 1; i < 3; i++) setPixel(d, d.frames[2], 14 - i, 4, 1);
  const r = packDrawings(newTileset('t', 't'), [d]);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(
    r.placements.d.map((cells) => cells.map((c) => [c.tile, c.flipX])),
    [[[5, false]], [[7, false]], [[10, false]]],
  );
  assert.equal(r.used, 7, 'tile 0 and the six of the block');
  for (const blank of [6, 8, 9])
    for (let p = 0; p < 64; p++) assert.equal(tilePixel(r.tileset, blank, p % 8, p >> 3), 0);
  assertRedraws(d, r);
});

test("other drawings never share a block's tiles, and a remembered tile inside a block moves", () => {
  const block = newDrawing('b', 'b', 8, 8),
    other = newDrawing('o', 'o', 16, 8);
  block.tileBlock = 1;
  block.frames.push(structuredClone(block.frames[0]));
  mark(block, 0, 1, 1);
  mark(other, 0, 1, 1);
  fill(other, 8, 3);
  other.frames[0].tiles = [{ x: 8, y: 0, tile: 2, flipX: false, flipY: false }];
  const r = packDrawings(newTileset('t', 't'), [block, other]);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(
    r.placements.o[0].map((c) => c.tile),
    [3, 4],
  );
  assertRedraws(other, r);
  assertRedraws(block, r);
});

test('blocks that overlap or run past the bank leave it as it was', () => {
  const a = newDrawing('a', 'a', 8, 8),
    b = newDrawing('b', 'b', 16, 8);
  a.tileBlock = 3;
  b.tileBlock = 2;
  const t = newTileset('t', 't');
  let r = packDrawings(t, [a, b]);
  assert.equal(r.tileset, t);
  assert.match(r.errors[0], /^b: its tiles 2 to 3 overlap a's/);
  b.tileBlock = 255;
  r = packDrawings(t, [b]);
  assert.match(r.errors[0], /tiles 255 to 256/);
});
