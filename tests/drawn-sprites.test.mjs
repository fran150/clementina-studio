// Sprites made from drawings: a drawing with a sprite setup makes a shape per
// frame and an animation per named sequence, from its packed tiles.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  drawnAssets,
  drawnFrom,
  drawnShapeId,
  isDrawn,
  newSprite,
  readSequence,
  withDrawn,
} from '../apps/desktop/domain/drawn-sprites.js';
import {
  newDrawing,
  pixelValue,
  setPixel,
  storedDrawing,
  loadedDrawing,
} from '../apps/desktop/domain/drawings.js';
import { packDrawings } from '../apps/desktop/domain/tilepack.js';
import { newTileset } from '../apps/desktop/domain/tilesets.js';

function spike() {
  // An 8 × 16 icicle in bank 9: frame 1 a drop, frame 2 the spike.
  const d = newDrawing('ice1', 'icicle', 8, 16);
  d.tileset = 'tileset:sprites';
  d.frames.push({ pixels: Array(128).fill(0) });
  setPixel(d, d.frames[0], 3, 1, pixelValue(9, 2));
  for (let y = 0; y < 12; y++) setPixel(d, d.frames[1], 3, y, pixelValue(9, 3));
  d.sprite = { ...newSprite(d), originX: 4, originY: 0 };
  d.sprite.hitboxes = [{ x: 2, y: 0, width: 4, height: 12, type: 'enemy', frames: [2] }];
  d.sprite.animations = [
    { name: 'icicle_form', frames: '1:30,2', ticks: 10 },
    { name: 'icicle_shake', frames: '2,R2', ticks: 4 },
  ];
  return d;
}

test('frame sequences: ranges, mirrored frames, held frames', () => {
  assert.deepEqual(readSequence('1-3,R2,4:30', 4).steps, [
    { frame: 0, mirror: false },
    { frame: 1, mirror: false },
    { frame: 2, mirror: false },
    { frame: 1, mirror: true },
    { frame: 3, mirror: false, ticks: 30 },
  ]);
  assert.equal(readSequence('', 2).steps.length, 2);
  assert.match(readSequence('5', 4).error, /no frame 5/);
  assert.match(readSequence('x', 4).error, /not a frame/);
});

test('a sprite drawing makes a shape per frame around its origin, with its boxes', () => {
  const d = spike();
  const packed = packDrawings(newTileset('tileset:sprites', 'Sprites'), [d]);
  const made = drawnAssets([d], (x) => packed.placements[x.id]);
  assert.deepEqual(made.problems, {});
  assert.deepEqual(
    made.shapes.map((s) => s.name),
    ['icicle_1', 'icicle_2'],
  );
  const [drop, spikeShape] = made.shapes;
  assert.equal(drop.tilesetId, 'tileset:sprites');
  assert.deepEqual([drop.originX, drop.originY], [4, 0]);
  // The drop's one tile sits with its top-left at (-4, 0) from the origin, in bank 9.
  assert.deepEqual(drop.sprites, [
    { tile: 1, x: -4, y: 0, paletteBank: 9, flipX: false, flipY: false },
  ]);
  assert.equal(drop.hitboxes, undefined, 'the box is on frame 2 only');
  assert.deepEqual(spikeShape.hitboxes, [{ x: -2, y: 0, width: 4, height: 12, type: 'enemy' }]);
  assert.equal(spikeShape.sprites.length, 2);
  assert.deepEqual(made.animations, [
    {
      id: 'animation:drawn-ice1-icicle_form',
      name: 'icicle_form',
      frames: [
        { shapeId: drawnShapeId(d, 0), ticks: 30 },
        { shapeId: drawnShapeId(d, 1), ticks: 10 },
      ],
    },
    {
      id: 'animation:drawn-ice1-icicle_shake',
      name: 'icicle_shake',
      frames: [
        { shapeId: drawnShapeId(d, 1), ticks: 4 },
        { shapeId: drawnShapeId(d, 1), ticks: 4, flipX: true },
      ],
    },
  ]);
  assert.ok(made.shapes.every(isDrawn) && made.animations.every(isDrawn));
  assert.equal(drawnFrom(made.animations[0], [d]), d);
});

test('made names never clash with hand-made ones, and problems say why', () => {
  const d = spike();
  const packed = packDrawings(newTileset('tileset:sprites', 'Sprites'), [d]);
  const made = drawnAssets([d], (x) => packed.placements[x.id], {
    shapes: new Set(['Icicle_2']),
    animations: new Set(['icicle_shake']),
  });
  assert.match(made.problems.ice1.join(' '), /shape named icicle_2 already exists/);
  assert.match(made.problems.ice1.join(' '), /animation named icicle_shake already exists/);
  assert.deepEqual(
    made.animations.map((a) => a.name),
    ['icicle_form'],
  );
  const noBank = spike();
  delete noBank.tileset;
  assert.match(drawnAssets([noBank], () => undefined).problems.ice1[0], /tile bank/);
});

test('made shapes replace the old made ones and follow the hand-made ones', () => {
  const hand = { id: 'shape:hero', name: 'hero' },
    old = { id: 'shape:drawn-x-1', name: 'x_1' },
    fresh = { id: 'shape:drawn-x-1', name: 'x_1', sprites: [] };
  assert.deepEqual(withDrawn([old, hand], [fresh]), [hand, fresh]);
});

test('the sprite setup is saved with the drawing', () => {
  const d = spike();
  const back = loadedDrawing(JSON.parse(JSON.stringify(storedDrawing(d))));
  assert.deepEqual(back.sprite, d.sprite);
});

test("made ids fit the SDK's 64 characters, even for long drawing ids and names", () => {
  const d = spike();
  d.id = '4425d0de-ce12-4611-9b10-1eb0892cff7b';
  d.sprite.animations = [
    { name: 'icicle_shake_really_long_name', frames: '2', ticks: 4 },
    { name: 'icicle_form', frames: '1', ticks: 4 },
  ];
  const packed = packDrawings(newTileset('tileset:sprites', 'Sprites'), [d]);
  const made = drawnAssets([d], (x) => packed.placements[x.id]);
  for (const a of [...made.shapes, ...made.animations])
    assert.match(a.id, /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/, a.id);
  assert.equal(
    made.animations[1].id,
    'animation:drawn-4425d0de-ce12-4611-9b10-1eb0892cff7b-icicle_form',
  );
  assert.equal(drawnFrom(made.animations[0], [d]), d);
});
