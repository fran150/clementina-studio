// Stamps, a map's layers and shape hitboxes survive the session file and the
// portable project, and the hit types number the same way the SDK does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeProject, decodeProject, emptyProject } from '../dist/packages/assets/index.js';
import { fromStudioProjectV2, toStudioProjectV2 } from '@clementina/project';
import { gameTypes } from '@clementina/build';

const cell = (tile) => ({
  tile,
  paletteBank: 0,
  flipX: false,
  flipY: false,
  priority: false,
  chrAlt: false,
});

function project() {
  const p = emptyProject();
  p.tilesets.push({
    id: 'tileset:t',
    name: 'T',
    bpp: 3,
    chr: Array(6144).fill(0),
    tilePaletteBanks: Array(256).fill(0),
    compositions: [],
  });
  p.backgrounds.push({
    id: 'background:m',
    name: 'M',
    width: 4,
    height: 2,
    tilesetId: 'tileset:t',
    altTilesetId: 'tileset:t',
    cells: Array.from({ length: 8 }, (_, i) => cell(i)),
    boxes: [{ x: 0, y: 8, width: 32, height: 8, type: 'solid' }],
    objects: [{ id: 'seal-1', type: 'seal', x: 12, y: 8, value: 1 }],
    regions: [{ id: 'top', name: 'top', x: 0, y: 0, width: 32, height: 8 }],
  });
  p.stamps = [
    {
      id: 'stamp:ice',
      name: 'ice',
      width: 2,
      height: 1,
      tilesetId: 'tileset:t',
      altTilesetId: 'tileset:t',
      cells: [cell(1), cell(2)],
      boxes: [{ x: 0, y: 0, width: 16, height: 8, type: 'ice' }],
    },
  ];
  p.shapes.push({
    id: 'shape:hero',
    name: 'hero',
    tilesetId: 'tileset:t',
    sprites: [{ tile: 3, x: -4, y: -8, paletteBank: 0, flipX: false, flipY: false }],
    hitboxes: [{ x: -3, y: -8, width: 6, height: 8, type: 'body' }],
  });
  return p;
}

test('the session file keeps stamps, map layers and hitboxes', () => {
  const p = project();
  const back = decodeProject(encodeProject(p));
  assert.deepEqual(back.stamps, p.stamps);
  assert.deepEqual(back.backgrounds[0].boxes, p.backgrounds[0].boxes);
  assert.deepEqual(back.backgrounds[0].objects, p.backgrounds[0].objects);
  assert.deepEqual(back.backgrounds[0].regions, p.backgrounds[0].regions);
  assert.deepEqual(back.shapes[0].hitboxes, p.shapes[0].hitboxes);
});

test('a project without stamps saves without a stamps list', () => {
  const p = emptyProject();
  assert.equal(JSON.parse(encodeProject(p)).stamps, undefined);
});

test('the portable project keeps them, and the hit types are numbered by name', () => {
  const portable = fromStudioProjectV2(project());
  assert.equal(portable.stamps.length, 1);
  assert.deepEqual(gameTypes(portable).hits, ['body', 'ice', 'solid']);
  const studio = toStudioProjectV2(portable);
  assert.deepEqual(studio.stamps[0].boxes, [{ x: 0, y: 0, width: 16, height: 8, type: 'ice' }]);
  assert.deepEqual(studio.backgrounds[0].objects[0], {
    id: 'seal-1',
    type: 'seal',
    x: 12,
    y: 8,
    value: 1,
  });
  assert.deepEqual(studio.shapes[0].hitboxes[0].type, 'body');
});
