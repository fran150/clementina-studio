// The renderer's domain modules for colors, palettes and tilesets: pure
// operations, tested without a page.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLEMENTINA_16_565,
  RAINBOW_565,
  css565,
  css565ToInput,
  inputTo565,
  rgbOf565,
  to565,
} from '../apps/desktop/domain/colors.js';
import {
  BLACK_PALETTE,
  configBankPalette,
  freshSpacedName,
  newConfig,
  newPalette,
  paletteUsage,
  paletteWithColors,
  repointBanks,
} from '../apps/desktop/domain/palettes.js';
import {
  TILESET_BYTES,
  newTileset,
  patternAt,
  placedPixel,
  setTilePixel,
  shapePixels,
  strokePixels,
  tilePixel,
} from '../apps/desktop/domain/tilesets.js';

test('RGB565 converts to and from CSS and color inputs', () => {
  assert.equal(to565(255, 255, 255), 0xffff);
  assert.equal(to565(255, 0, 0), 0xf800);
  // Each channel rounds to the nearest level: 5/255 of red is closer to 1/31 than to 0.
  assert.equal(to565(5, 0, 0), 0x0800);
  assert.equal(to565(3, 0, 0), 0x0000);
  assert.deepEqual(rgbOf565(0x07e0), [0, 255, 0]);
  assert.equal(css565(0xf800), 'rgb(255,0,0)');
  assert.equal(css565ToInput(0x001f), '#0000ff');
  assert.equal(inputTo565('#ffffff'), 0xffff);
  for (const v of [...CLEMENTINA_16_565, ...RAINBOW_565])
    assert.equal(inputTo565(css565ToInput(v)), v, 'a color survives a round trip');
});

test('palettes, configs and their banks', () => {
  const library = [
    newPalette('a', 'Palette 1', RAINBOW_565),
    newPalette('b', 'Hud', BLACK_PALETTE),
  ];
  assert.equal(freshSpacedName(library, 'Palette'), 'Palette 2');
  assert.notEqual(library[0].colors, RAINBOW_565, 'a palette keeps its own copy');
  assert.equal(paletteWithColors(library, BLACK_PALETTE)?.id, 'b');
  assert.equal(paletteWithColors(library, CLEMENTINA_16_565.slice(0, 8)), undefined);
  const filled = newConfig('c1', 'Default', library);
  assert.deepEqual(filled.banks.slice(0, 3), ['a', 'b', null]);
  assert.equal(filled.banks.length, 16);
  const given = newConfig('c2', 'Other', library, ['b', 'b']);
  assert.deepEqual(given.banks, ['b', 'b']);
  assert.equal(configBankPalette(library, filled, 1)?.name, 'Hud');
  assert.equal(configBankPalette(library, filled, 2), undefined);
  assert.equal(configBankPalette(library, undefined, 0), undefined);
  assert.deepEqual(
    paletteUsage([filled, given], 'b').map((u) => [u.config.id, u.banks]),
    [
      ['c1', [1]],
      ['c2', [0, 1]],
    ],
  );
  assert.equal(repointBanks([filled, given], 'b', 'a'), 3);
  assert.deepEqual(given.banks, ['a', 'a']);
  assert.equal(repointBanks([filled], 'a', null), 2);
  assert.deepEqual(filled.banks.slice(0, 2), [null, null]);
});

test('tile pixels read and write each plane', () => {
  const t = newTileset('id', 'Tiles');
  assert.equal(t.chr.length, TILESET_BYTES);
  setTilePixel(t, 3, 2, 1, 5);
  assert.equal(tilePixel(t, 3, 2, 1), 5);
  assert.equal(tilePixel(t, 3, 3, 1), 0);
  setTilePixel(t, 3, 2, 1, 2);
  assert.equal(tilePixel(t, 3, 2, 1), 2, 'writing clears the planes the value lacks');
  const mono = { ...newTileset('m', 'Mono'), bpp: 1 };
  setTilePixel(mono, 0, 0, 0, 7, 2);
  assert.equal(tilePixel(mono, 0, 0, 0, 2), 1, 'a 1bpp page holds one bit');
  assert.equal(tilePixel(mono, 0, 0, 0, 0), 0, 'other pages are untouched');
});

test('a placed tile reads its pixels through its flips', () => {
  const t = newTileset('id', 'Tiles');
  setTilePixel(t, 4, 1, 2, 3);
  assert.equal(placedPixel(t, { tile: 4, flipX: false, flipY: false }, 1, 2), 3);
  assert.equal(placedPixel(t, { tile: 4, flipX: true, flipY: false }, 6, 2), 3);
  assert.equal(placedPixel(t, { tile: 4, flipX: false, flipY: true }, 1, 5), 3);
  assert.equal(placedPixel(t, { tile: 4, flipX: true, flipY: true }, 6, 5), 3);
});

test('strokes, shapes and patterns', () => {
  assert.deepEqual(strokePixels([0, 0], [2, 1]), [
    [0, 0],
    [1, 1],
    [2, 1],
  ]);
  const key = (points) => points.map(([x, y]) => `${x},${y}`).sort();
  assert.deepEqual(
    key(shapePixels('line', [0, 0], [3, 0], false)),
    key([
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
    ]),
  );
  const outline = shapePixels('rectangle', [0, 0], [3, 2], false);
  assert.equal(outline.length, 10);
  assert.equal(shapePixels('rectangle', [0, 0], [3, 2], true).length, 12);
  const ellipse = shapePixels('ellipse', [0, 0], [6, 4], false);
  assert.ok(ellipse.some(([x, y]) => x === 6 && y === 2));
  assert.ok(!ellipse.some(([x, y]) => x === 3 && y === 2), 'an outline leaves the middle empty');
  assert.ok(shapePixels('ellipse', [0, 0], [6, 4], true).some(([x, y]) => x === 3 && y === 2));
  assert.ok(patternAt('solid', 1, 0));
  assert.ok(patternAt('checker', 1, 1) && !patternAt('checker', 1, 0));
  assert.ok(patternAt('stripes', 1, 2) && !patternAt('stripes', 1, 1));
});
