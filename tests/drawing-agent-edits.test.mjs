// An agent's draw_drawing edits: art and pose rows read strictly, frames
// changed by number or added, a new drawing made when named with a size.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyDrawingEdit,
  newDrawing,
  poseRows,
  readArtRows,
} from '../apps/desktop/domain/drawings.js';

let ids = 0;
const newId = () => `id${++ids}`;
const art = (w, h, v = '00') => Array.from({ length: h }, () => v.repeat(w));

test('art rows read as bank × 8 + color, with .. and 00 transparent', () => {
  assert.deepEqual(readArtRows(3, 1, ['..4100'], 'Frame 1'), [0, 0x41, 0]);
  assert.throws(() => readArtRows(3, 1, ['..41'], 'Frame 1'), /needs 6 characters/);
  assert.throws(() => readArtRows(1, 1, ['80'], 'Frame 1'), /00-7f/);
  assert.throws(() => readArtRows(1, 2, ['00'], 'Frame 1'), /needs 2 rows/);
  // A bank with color 0 is still transparent.
  assert.deepEqual(readArtRows(1, 1, ['40'], 'Frame 1'), [0]);
});

test('changes a frame by number and adds frames at the end', () => {
  const d = newDrawing('d', 'ruben', 2, 2);
  const drawings = [d];
  const done = applyDrawingEdit(
    drawings,
    {
      drawing: 'Ruben',
      frames: [
        { frame: 1, art: ['0900', '0009'] },
        { art: art(2, 2, '0a'), pose: ['30', '01'], name: 'jump' },
      ],
    },
    newId,
  );
  assert.equal(done, 'In ruben: changed frame 1, added frame 2');
  assert.deepEqual(d.frames[0].pixels, [9, 0, 0, 9]);
  assert.equal(d.frames[1].name, 'jump');
  assert.deepEqual(poseRows(d, d.frames[1]), ['30', '01']);
  assert.throws(
    () =>
      applyDrawingEdit(
        drawings,
        { drawing: 'ruben', frames: [{ frame: 5, art: art(2, 2) }] },
        newId,
      ),
    /frames 1-2/,
  );
});

test('a pose-only edit keeps the art', () => {
  const d = newDrawing('d', 'spider', 1, 1);
  d.frames[0].pixels = [9];
  applyDrawingEdit([d], { drawing: 'spider', frames: [{ frame: 1, pose: ['2'] }] }, newId);
  assert.deepEqual(d.frames[0].pixels, [9]);
  assert.deepEqual(d.frames[0].pose, [2]);
});

test('makes a new drawing only when given a size', () => {
  const drawings = [];
  assert.throws(
    () => applyDrawingEdit(drawings, { drawing: 'bat', frames: [{ art: art(8, 8) }] }, newId),
    /width and height/,
  );
  const done = applyDrawingEdit(
    drawings,
    { drawing: 'bat', width: 8, height: 4, frames: [{ art: art(8, 4, '11') }, { art: art(8, 4) }] },
    newId,
  );
  assert.equal(done, 'Made bat: added frames 1, 2');
  assert.equal(drawings.length, 1);
  assert.equal(drawings[0].frames.length, 2);
  assert.equal(drawings[0].frames[0].pixels[0], 0x11);
});
