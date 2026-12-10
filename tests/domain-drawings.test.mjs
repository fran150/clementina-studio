// Drawings: pictures with frames, their tile lines and the tile report.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cellReuse,
  frameLabel,
  gridCells,
  loadedDrawing,
  newDrawing,
  pixelValue,
  reportTotals,
  resizeDrawing,
  setPixel,
  shiftFrame,
  storedDrawing,
  tileReport,
} from '../apps/desktop/domain/drawings.js';
import { validateDrawings } from '../dist/packages/assets/drawings.js';

/** A small asymmetric mark: an L of color `ink` with its corner at (x, y). */
const mark = (d, f, x, y, bank = 0, ink = 1) => {
  for (const [dx, dy] of [
    [0, 0],
    [0, 1],
    [0, 2],
    [1, 2],
  ])
    setPixel(d, d.frames[f], x + dx, y + dy, pixelValue(bank, ink));
};

test('tile lines start at the grid offset and cover the whole drawing', () => {
  const d = newDrawing('a', 'A', 16, 8);
  assert.deepEqual(
    gridCells(d).map((c) => [c.x, c.y]),
    [
      [0, 0],
      [8, 0],
    ],
  );
  d.gridX = 3;
  assert.deepEqual(
    gridCells(d).map((c) => c.x),
    [-5, 3, 11],
  );
});

test('the report finds repeated, mirrored and unique tiles across frames', () => {
  const d = newDrawing('a', 'A', 24, 8);
  d.frames.push(structuredClone(d.frames[0]));
  mark(d, 0, 1, 1); // tile in cell 0 of frame 1
  mark(d, 1, 1, 1); // the same in frame 2
  // A mirror image of the mark in cell 1 of frame 1: the L flipped left-right.
  for (const [x, y] of [
    [14, 1],
    [14, 2],
    [14, 3],
    [13, 3],
  ])
    setPixel(d, d.frames[0], x, y, pixelValue(2, 1));
  mark(d, 0, 17, 2, 0, 3); // a different tile in cell 2
  const report = tileReport(d);
  assert.equal(report.tiles.length, 2);
  const [first, mirrored, other] = report.frames[0];
  assert.equal(cellReuse(report, first), 'repeat');
  assert.equal(mirrored.how, 'mirror');
  assert.equal(mirrored.tile, first.tile);
  assert.equal(cellReuse(report, other), 'unique');
  assert.deepEqual(reportTotals(report, 0), { tiles: 2, cells: 3, unique: 1, mixed: 0 });
});

test('a mark one pixel lower is a different tile; nudging it back makes it match', () => {
  const d = newDrawing('a', 'A', 8, 16);
  d.frames.push(structuredClone(d.frames[0]));
  mark(d, 0, 2, 2);
  mark(d, 1, 2, 3);
  assert.equal(tileReport(d).tiles.length, 2);
  shiftFrame(d, d.frames[1], 0, -1);
  assert.equal(tileReport(d).tiles.length, 1);
});

test('a tile with two banks is flagged', () => {
  const d = newDrawing('a', 'A', 8, 8);
  setPixel(d, d.frames[0], 0, 0, pixelValue(1, 2));
  setPixel(d, d.frames[0], 1, 0, pixelValue(3, 2));
  assert.equal(reportTotals(tileReport(d), 0).mixed, 1);
});

test('resizing keeps pixels from the top-left', () => {
  const d = newDrawing('a', 'A', 4, 4);
  setPixel(d, d.frames[0], 3, 3, 9);
  resizeDrawing(d, 8, 2);
  assert.equal(d.frames[0].pixels.length, 16);
  resizeDrawing(d, 4, 4);
  assert.equal(d.frames[0].pixels[15], 0);
});

test('stored drawings round-trip and validate', () => {
  const d = newDrawing('a', 'Hero', 16, 24);
  setPixel(d, d.frames[0], 5, 7, pixelValue(15, 7));
  const stored = storedDrawing(d);
  assert.equal(stored.frames[0].rows[7].slice(10, 12), '7f');
  validateDrawings([stored]);
  assert.deepEqual(loadedDrawing(stored), d);
  assert.throws(() => validateDrawings([{ ...stored, width: 15 }]), /does not match its size/);
});

test('frames in blocks are saved with their first tile, which needs a bank and 1-255', () => {
  const d = { ...newDrawing('a', 'Store', 24, 24), tileset: 'tileset:t', tileBlock: 10 };
  const stored = storedDrawing(d);
  assert.equal(stored.tileBlock, 10);
  validateDrawings([stored]);
  assert.deepEqual(loadedDrawing(stored), d);
  assert.throws(() => validateDrawings([{ ...stored, tileBlock: 0 }]), /first tile/);
  assert.throws(() => validateDrawings([{ ...stored, tileBlock: 256 }]), /first tile/);
  const unpacked = { ...stored };
  delete unpacked.tileset;
  assert.throws(() => validateDrawings([unpacked]), /first tile/);
  // In a block every cell is its own tile, so the report shares none.
  const pair = newDrawing('b', 'Pair', 16, 8);
  for (const x of [0, 8]) setPixel(pair, pair.frames[0], x, 0, pixelValue(0, 1));
  assert.equal(tileReport(pair).tiles.length, 1);
  assert.equal(tileReport({ ...pair, tileBlock: 1 }).tiles.length, 2);
});

test('blocks copy, clear, place over transparency and flip', async () => {
  const { clearRect, clipRect, copyBlock, flipBlock, placeBlock } =
    await import('../apps/desktop/domain/drawings.js');
  const d = newDrawing('a', 'A', 8, 8),
    f = d.frames[0];
  setPixel(d, f, 1, 1, 9);
  setPixel(d, f, 2, 1, 10);
  const r = { x: 1, y: 1, width: 2, height: 1 };
  const block = copyBlock(d, f, r);
  assert.deepEqual(block.data, [9, 10]);
  assert.deepEqual(flipBlock(block, 'x').data, [10, 9]);
  clearRect(d, f, r);
  setPixel(d, f, 5, 5, 11);
  placeBlock(d, f, { width: 2, height: 1, data: [0, 9] }, 4, 5);
  assert.equal(f.pixels[5 * 8 + 4], 0);
  assert.equal(f.pixels[5 * 8 + 5], 9);
  assert.deepEqual(clipRect(d, { x: -2, y: 6, width: 4, height: 9 }), {
    x: 0,
    y: 6,
    width: 2,
    height: 2,
  });
});

test('a pose sketch is saved only when drawn, moves with the frame and validates', async () => {
  const { framePose } = await import('../apps/desktop/domain/drawings.js');
  const d = newDrawing('a', 'A', 8, 8);
  assert.equal(storedDrawing(d).frames[0].pose, undefined);
  framePose(d, d.frames[0])[0] = 3;
  shiftFrame(d, d.frames[0], 1, 1);
  assert.equal(d.frames[0].pose[9], 3);
  const stored = storedDrawing(d);
  assert.equal(stored.frames[0].pose[1], '03000000');
  validateDrawings([stored]);
  assert.deepEqual(loadedDrawing(stored).frames[0].pose, d.frames[0].pose);
  assert.throws(
    () => validateDrawings([{ ...stored, frames: [{ ...stored.frames[0], pose: ['4'] }] }]),
    /does not match/,
  );
});

test('a list names a frame by its drawing, and by number or name when there are several', () => {
  const d = newDrawing('d', 'hero', 8, 8);
  assert.equal(frameLabel(d, 0), 'hero');
  d.frames.push({ ...d.frames[0] }, { ...d.frames[0], name: 'jump' });
  assert.equal(frameLabel(d, 1), 'hero 2');
  assert.equal(frameLabel(d, 2), 'hero jump');
});
