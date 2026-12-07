// What an agent can do to the project's assets through Studio's MCP server:
// read them (maps as cell tokens), make, change, rename and delete them,
// paint maps, place stamps and edit map layers.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cellToken,
  createAsset,
  deleteAsset,
  editLayers,
  findAsset,
  listAssets,
  paintCells,
  placeStamp,
  readAsset,
  tokenCell,
  updateAsset,
  updateBuilder,
} from '../apps/desktop/domain/asset-ops.js';
import { newBackground } from '../apps/desktop/domain/backgrounds.js';
import { newTileset } from '../apps/desktop/domain/tilesets.js';

let ids = 0;
const newId = () => `id${++ids}`;
function project() {
  const tileset = newTileset('tileset:t', 'tiles');
  return {
    palettes: {
      paletteLibrary: [{ id: 'palette:sky', name: 'sky', colors: Array(8).fill(0) }],
      paletteConfigs: [
        { id: 'cfg', name: 'main', banks: ['palette:sky', ...Array(15).fill(null)] },
      ],
      activeConfigId: 'cfg',
    },
    tilesets: [tileset],
    drawings: [
      {
        id: 'd1',
        name: 'hero',
        width: 16,
        height: 16,
        gridX: 0,
        gridY: 0,
        tileset: 'tileset:t',
        frames: [{ pixels: Array(256).fill(0) }],
      },
    ],
    shapes: [{ id: 'shape:a', name: 'a', tilesetId: 'tileset:t', sprites: [] }],
    animations: [{ id: 'anim:walk', name: 'walk', frames: [{ shapeId: 'shape:a', ticks: 6 }] }],
    backgrounds: [newBackground('bg:level', 'level', 'tileset:t')],
    overlays: [],
    stamps: [
      {
        id: 'stamp:block',
        name: 'block',
        width: 2,
        height: 1,
        tilesetId: 'tileset:t',
        altTilesetId: 'tileset:t',
        cells: [tokenCell('5.1'), tokenCell('6.1h')],
        boxes: [{ x: 0, y: 0, width: 16, height: 8, type: 'solid' }],
      },
    ],
    instruments: [],
    sounds: [],
    songs: [],
    builder: { folder: 'ASSETS', checks: true, slots: [], include: [] },
  };
}

test('cells travel as tokens: tile.bank, flips, priority, alternate tileset, blank', () => {
  const cell = tokenCell('48.4hvpa');
  assert.deepEqual(cell, {
    tile: 48,
    paletteBank: 4,
    flipX: true,
    flipY: true,
    priority: true,
    chrAlt: true,
  });
  assert.equal(cellToken(cell), '48.4hvpa');
  assert.equal(cellToken(tokenCell('.')), '.');
  assert.equal(cellToken(tokenCell('7')), '7.0');
  assert.equal(tokenCell('-'), null);
  assert.throws(() => tokenCell('300.1', 'Row 1'), /not a cell/);
  assert.throws(() => tokenCell('3.16', 'Row 1'), /not a cell/);
});

test('reading a map gives token rows, a region of them on request', () => {
  const p = project();
  paintCells(p, 'background', 'level', { col: 2, row: 1, rows: ['16.2 17.2', '- 18.3v'] });
  const all = readAsset(p, 'background', 'LEVEL');
  assert.equal(all.rows.length, 25);
  assert.equal(all.cells, undefined);
  assert.equal(all.rows[1].split(' ').slice(0, 4).join(' '), '. . 16.2 17.2');
  const part = readAsset(p, 'background', 'level', { region: { x: 2, y: 1, width: 2, height: 2 } });
  assert.deepEqual(part.rows, ['16.2 17.2', '. 18.3v']);
  assert.deepEqual(part.region, { x: 2, y: 1, width: 2, height: 2 });
});

test('painting outside the map or with a bad token changes nothing that matters and says why', () => {
  const p = project();
  assert.throws(
    () => paintCells(p, 'background', 'level', { col: 39, row: 0, rows: ['1.0 1.0'] }),
    /outside/,
  );
  assert.throws(() => paintCells(p, 'shape', 'a', { rows: ['1.0'] }), /no cells/);
  assert.throws(() => paintCells(p, 'background', 'level', { rows: ['1.0 x'] }), /token 2/);
});

test('making assets: defaults from the editors, names checked, fields applied', () => {
  const p = project();
  assert.equal(
    createAsset(p, 'background', { name: 'level2', width: 80, height: 50 }, { newId }),
    'made background level2',
  );
  const bg = findAsset(p, 'background', 'level2');
  assert.equal(bg.cells.length, 80 * 50);
  assert.equal(bg.tilesetId, 'tileset:t');
  createAsset(
    p,
    'palette',
    { name: 'fire', colors: ['#000000', '#ff0000', '#ffff00', '#ffffff', 0, 0, 0, 0] },
    { newId },
  );
  assert.equal(findAsset(p, 'palette', 'fire').colors[1], 0xf800);
  createAsset(p, 'sound', { name: 'zap', frames: [] }, { newId });
  assert.equal(findAsset(p, 'sound', 'zap').name, 'zap');
  assert.throws(
    () => createAsset(p, 'shape', { name: 'bad name' }, { newId }),
    /letter, then letters/,
  );
  assert.throws(() => createAsset(p, 'shape', { name: 'A' }, { newId }), /already exists/);
  assert.throws(() => createAsset(p, 'drawing', { name: 'x' }, { newId }), /draw_drawing/);
  assert.throws(
    () => createAsset(p, 'sound', { name: 'z2', id: 'mine' }, { newId }),
    /Leave the id out/,
  );
});

test('changing assets: fields, rename, resize; tiles and art stay out of reach', () => {
  const p = project();
  updateAsset(p, 'animation', 'walk', { frames: [{ shapeId: 'shape:a', ticks: 9, flipX: true }] });
  assert.equal(findAsset(p, 'animation', 'walk').frames[0].ticks, 9);
  updateAsset(p, 'shape', 'a', {
    name: 'hero_stand',
    hitboxes: [{ x: -4, y: -8, width: 8, height: 8, type: 'body' }],
  });
  assert.equal(findAsset(p, 'shape', 'shape:a').name, 'hero_stand');
  paintCells(p, 'background', 'level', { col: 39, row: 24, rows: ['9.1'] });
  updateAsset(p, 'background', 'level', { width: 20, height: 10 });
  const bg = findAsset(p, 'background', 'level');
  assert.equal(bg.cells.length, 200);
  updateAsset(p, 'drawing', 'hero', { tileset: null });
  assert.equal(findAsset(p, 'drawing', 'hero').tileset, undefined);
  assert.throws(() => updateAsset(p, 'drawing', 'hero', { frames: [] }), /draw_drawing/);
  assert.throws(() => updateAsset(p, 'tileset', 'tiles', { chr: [] }), /drawings packed/);
  assert.throws(() => updateAsset(p, 'shape', 'hero_stand', { id: 'x' }), /id can't change/);
  assert.throws(
    () => updateAsset(p, 'shape', 'hero_stand', { name: 'x' }, { locked: new Set(['shape:a']) }),
    /locked/,
  );
  assert.throws(() => updateAsset(p, 'background', 'level', { cells: [] }), /rows of tokens/);
});

test('deleting refuses what other assets use, and locked shapes', () => {
  const p = project();
  assert.throws(() => deleteAsset(p, 'shape', 'a'), /animation walk/);
  assert.throws(() => deleteAsset(p, 'tileset', 'tiles'), /shape a.*level.*drawing hero/);
  assert.throws(() => deleteAsset(p, 'palette', 'sky'), /config main/);
  assert.throws(() => deleteAsset(p, 'paletteConfig', 'main'), /at least one/);
  deleteAsset(p, 'animation', 'walk');
  assert.throws(() => deleteAsset(p, 'shape', 'a', { locked: new Set(['shape:a']) }), /locked/);
  assert.equal(deleteAsset(p, 'shape', 'a'), 'deleted shape a');
  assert.equal(p.shapes.length, 0);
});

test('stamps place cells and swap the boxes under them, like the Stamp tool', () => {
  const p = project();
  editLayers(p, 'level', {
    add: {
      boxes: [
        { x: 8, y: 8, width: 8, height: 8, type: 'ice' },
        { x: 100, y: 100, width: 8, height: 8, type: 'ice' },
      ],
    },
  });
  placeStamp(p, 'level', 'block', 1, 1);
  const bg = findAsset(p, 'background', 'level');
  assert.deepEqual(
    readAsset(p, 'background', 'level', { region: { x: 1, y: 1, width: 2, height: 1 } }).rows,
    ['5.1 6.1h'],
  );
  assert.deepEqual(
    bg.boxes.map((b) => [b.x, b.y, b.type]),
    [
      [100, 100, 'ice'],
      [8, 8, 'solid'],
    ],
  );
  assert.throws(() => placeStamp(p, 'level', 'block', 40, 0), /not a cell/);
});

test('map layers: add and remove boxes, objects and regions', () => {
  const p = project();
  editLayers(p, 'level', {
    add: {
      boxes: [
        { x: 0, y: 0, width: 16, height: 8, type: 'solid' },
        { x: 0, y: 8, width: 8, height: 8, type: 'ice' },
      ],
      objects: [
        { type: 'enemy', x: 40, y: 40 },
        { type: 'enemy', x: 80, y: 40 },
      ],
      regions: [{ name: 'summit', x: 0, y: 0, width: 64, height: 16 }],
    },
  });
  const bg = findAsset(p, 'background', 'level');
  assert.deepEqual(
    bg.objects.map((o) => o.id),
    ['enemy', 'enemy_2'],
  );
  assert.equal(bg.regions[0].id, 'summit');
  editLayers(p, 'level', {
    remove: {
      boxes: [{ x: 0, y: 0, width: 64, height: 64, type: 'ice' }],
      objects: ['type:enemy'],
      regions: ['summit'],
    },
  });
  assert.deepEqual(
    bg.boxes.map((b) => b.type),
    ['solid'],
  );
  assert.equal(bg.objects, undefined);
  assert.equal(bg.regions, undefined);
  assert.throws(() => editLayers(p, 'level', {}), /Nothing/);
});

test('the overview lists every kind; the Builder takes its own settings only', () => {
  const p = project();
  const all = listAssets(p);
  assert.deepEqual(all.background, [{ id: 'bg:level', name: 'level', width: 40, height: 25 }]);
  assert.deepEqual(all.drawing, [{ id: 'd1', name: 'hero', tileset: 'tileset:t' }]);
  assert.equal(readAsset(p, 'palette', 'sky').colors[0], '#000000');
  assert.equal(readAsset(p, 'tileset', 'tiles').chr, undefined);
  assert.deepEqual(readAsset(p, 'tileset', 'tiles').packedFrom, ['hero']);
  updateBuilder(p, { folder: 'GAME' });
  assert.equal(p.builder.folder, 'GAME');
  assert.throws(() => updateBuilder(p, { root: '/' }), /settings are/);
});

test('every tool the MCP server lists has a handler in the page', async () => {
  const { readFile } = await import('node:fs/promises');
  const { ASSIST_TOOLS } = await import('../dist/apps/desktop/assist-tools.js');
  const page =
    (await readFile(new URL('../apps/desktop/assist/tools.js', import.meta.url), 'utf8')) +
    (await readFile(new URL('../apps/desktop/assist/assets.js', import.meta.url), 'utf8'));
  const handlers = new Set([...page.matchAll(/^ {2}(?:async )?(\w+)\(/gm)].map((m) => m[1]));
  for (const tool of ASSIST_TOOLS)
    assert.ok(handlers.has(tool.name), `${tool.name} has no handler`);
  // Every tool's schema is an object schema MCP clients accept.
  for (const tool of ASSIST_TOOLS) assert.equal(tool.inputSchema.type, 'object', tool.name);
});
