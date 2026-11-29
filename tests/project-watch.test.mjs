import test from 'node:test';
import assert from 'node:assert/strict';
import { isProjectFile } from '../dist/apps/desktop/project-watch.js';

test('only asset files and the manifest count as project changes', () => {
  assert.equal(isProjectFile('clementina.yaml'), true);
  assert.equal(isProjectFile('assets/shapes/ruben_run1.shape.json'), true);
  assert.equal(isProjectFile('game.cstudio'), true);
  assert.equal(isProjectFile('build/sd/BOOT.BAS'), false);
  assert.equal(isProjectFile('build/assist/proposal.json'), false);
  assert.equal(isProjectFile('.git/index'), false);
  assert.equal(isProjectFile('src/main.s'), false);
  assert.equal(isProjectFile('assets\\palettes\\main.palette.json'), true);
});
