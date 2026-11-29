// The tile packer: pictures into a shape's sprites on a tileset.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPack, packPicture, usedTiles } from '../apps/desktop/domain/packer.js';
import { newTileset, setTilePixel, tilePixel } from '../apps/desktop/domain/tilesets.js';

const picture = (width, height, ink, extra = {}) => {
  const pixels = Array(width * height).fill(0);
  for (const [x, y, v] of ink) pixels[y * width + x] = v;
  return { width, height, pixels, originX: 0, originY: 0, ...extra };
};

test('packs a picture into new tiles and sprites relative to the origin', () => {
  const ts = newTileset('t', 'T');
  const pic = picture(
    16,
    8,
    [
      [0, 0, 1],
      [9, 3, 2],
    ],
    { originX: 8, originY: 4 },
  );
  const plan = packPicture(ts, pic);
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.added, 2);
  assert.equal(plan.sprites.length, 2);
  assert.deepEqual(plan.sprites.map((s) => [s.x, s.y]).sort(), [
    [-8, -4],
    [0, -4],
  ]);
  assert.ok(plan.sprites.every((s) => s.tile !== 0));
  applyPack(ts, plan);
  const first = plan.sprites.find((s) => s.x === -8);
  assert.equal(tilePixel(ts, first.tile, 0, 0), 1);
});

test('reuses tiles the tileset has, flipped too, and repeats within the picture', () => {
  const ts = newTileset('t', 'T');
  setTilePixel(ts, 5, 0, 0, 3);
  // The same pixel at the top right: tile 5 flipped across.
  const pic = picture(16, 8, [
    [7, 0, 3],
    [15, 0, 3],
  ]);
  const plan = packPicture(ts, pic);
  assert.equal(plan.added, 0);
  assert.equal(plan.reused, 2);
  assert.ok(plan.sprites.every((s) => s.tile === 5 && s.flipX && !s.flipY));
});

test('chooses the grid that needs the fewest tiles', () => {
  const ts = newTileset('t', 'T');
  // A 2 × 2 dot straddling the 8-pixel grid fits one tile on a shifted grid.
  const pic = picture(16, 16, [
    [7, 7, 1],
    [8, 7, 1],
    [7, 8, 1],
    [8, 8, 1],
  ]);
  assert.equal(packPicture(ts, pic).sprites.length, 1);
});

test('leaves used and blank-cell tiles alone, and says when it does not fit', () => {
  const ts = newTileset('t', 'T');
  const used = new Set(Array.from({ length: 255 }, (_, i) => i + 1));
  const plan = packPicture(ts, picture(8, 8, [[0, 0, 1]]), { used });
  assert.match(plan.errors[0], /no free tiles/);
});

test('warns on a tile that mixes palette banks', () => {
  const ts = newTileset('t', 'T');
  const pic = picture(8, 8, [
    [0, 0, 1],
    [1, 0, 1],
    [2, 0, 1],
  ]);
  pic.banks = Array(64).fill(2);
  pic.banks[2] = 3;
  const plan = packPicture(ts, pic);
  assert.equal(plan.sprites[0].paletteBank, 2);
  assert.equal(plan.warnings.length, 1);
});

test('usedTiles reads shapes and both background tilesets', () => {
  const shapes = [
    { tilesetId: 'a', sprites: [{ tile: 4 }] },
    { tilesetId: 'b', sprites: [{ tile: 9 }] },
  ];
  const backgrounds = [
    { tilesetId: 'a', altTilesetId: 'b', cells: [{ tile: 7 }, { tile: 8, chrAlt: true }] },
  ];
  assert.deepEqual([...usedTiles('a', shapes, backgrounds)].sort(), [4, 7]);
});
