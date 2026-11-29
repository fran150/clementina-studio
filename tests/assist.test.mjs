// Assist: reading an agent's pictures, planning and applying proposals
// (domain/assist.js), and Studio's MCP server (assist-mcp.ts).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyProposal,
  assetName,
  pictureRows,
  planFrames,
  planShape,
  readGuides,
  readPicture,
  spritesPicture,
  trimPicture,
} from '../apps/desktop/domain/assist.js';
import { newTileset, tilePixel } from '../apps/desktop/domain/tilesets.js';
import { ASSIST_TOOLS } from '../dist/apps/desktop/assist-tools.js';
import { AssistMcpServer, answer, authorized } from '../dist/apps/desktop/assist-mcp.js';

let ids = 0;
const newId = () => `id${++ids}`;
const blankProject = () => ({
  tilesets: [newTileset('t', 'Sprites')],
  shapes: [],
  animations: [],
  guides: [],
  backgrounds: [],
});
// A 10 × 4 picture with the origin at its bottom middle.
const ROWS = ['..11..22..', '.111..222.', '..3....4..', '..3....4..'];

test('reads pictures and says what is wrong', () => {
  const p = readPicture({ rows: ROWS, originX: 5, originY: 4, paletteBank: 2 });
  assert.equal(p.width, 10);
  assert.equal(p.pixels[2], 1);
  assert.equal(p.bank, 2);
  assert.throws(() => readPicture({ rows: ['..', '...'], originX: 0, originY: 0 }), /Row 1/);
  assert.throws(() => readPicture({ rows: ['.9'], originX: 0, originY: 0 }), /not '\.' or 0–7/);
  assert.throws(() => readPicture({ rows: ['..'], originX: 0, originY: 0 }), /no pixels/);
  assert.throws(() => readPicture({ rows: ['1'], originX: 0.5, originY: 0 }), /whole numbers/);
  assert.equal(assetName('ruben walk 2', 'x'), 'ruben_walk_2');
  assert.equal(assetName('42', 'shape'), 'shape');
});

test('a proposed shape packs, applies, and reads back the same', () => {
  const project = blankProject();
  const args = { name: 'ruben', rows: ROWS, originX: 5, originY: 4, paletteBank: 1 };
  const { plan } = planShape(project, args);
  assert.deepEqual(plan.errors, []);
  // Planning changes nothing.
  assert.equal(project.shapes.length, 0);
  assert.equal(tilePixel(project.tilesets[0], 1, 0, 0), 0);
  applyProposal(project, { kind: 'shape', args }, { newId });
  const [shape] = project.shapes;
  assert.equal(shape.name, 'ruben');
  assert.equal(shape.originAnchor, 'custom');
  const back = spritesPicture(shape.sprites, project.tilesets[0]);
  const rows = pictureRows(trimPicture(back));
  assert.equal(rows.paletteBank, 1);
  assert.deepEqual(
    rows.rows,
    ROWS.map((r) => r.slice(1, 9)),
  );
  // The same pixels, relative to the same origin.
  const at = (pic, x, y) => {
    const px = x + pic.originX,
      py = y + pic.originY;
    return px < 0 || py < 0 || px >= pic.width || py >= pic.height
      ? 0
      : pic.pixels[py * pic.width + px];
  };
  const original = readPicture(args);
  for (let y = -4; y < 0; y++)
    for (let x = -5; x < 5; x++) assert.equal(at(back, x, y), at(original, x, y), `${x},${y}`);
});

test('a shape in a project without a tileset gets a new one', () => {
  const project = { ...blankProject(), tilesets: [] };
  const args = { name: 'sketch', rows: ROWS, originX: 0, originY: 0 };
  assert.equal(planShape(project, args).tileset.name, 'sprites');
  assert.equal(project.tilesets.length, 0);
  applyProposal(project, { kind: 'shape', args }, { newId });
  assert.equal(project.tilesets.length, 1);
  assert.equal(project.shapes[0].tilesetId, project.tilesets[0].id);
});

test('redrawing a shape reuses its own tiles, and locks refuse it', () => {
  const project = blankProject();
  const args = { name: 'ruben', rows: ROWS, originX: 5, originY: 4 };
  applyProposal(project, { kind: 'shape', args }, { newId });
  const shape = project.shapes[0];
  const before = shape.sprites.map((s) => s.tile).sort();
  const redraw = {
    replaces: 'ruben',
    rows: ROWS.map((r) => r.replace(/1/g, '5')),
    originX: 5,
    originY: 4,
  };
  applyProposal(project, { kind: 'shape', args: redraw }, { newId });
  assert.equal(project.shapes.length, 1);
  assert.deepEqual(shape.sprites.map((s) => s.tile).sort(), before);
  assert.throws(() => planShape(project, redraw, { locked: new Set([shape.id]) }), /locked/);
});

test('frames become new shapes on the animation, sharing tiles', () => {
  const project = blankProject();
  applyProposal(
    project,
    { kind: 'shape', args: { name: 'ruben', rows: ROWS, originX: 5, originY: 4 } },
    { newId },
  );
  project.animations.push({
    id: 'a',
    name: 'walk',
    frames: [{ shapeId: project.shapes[0].id, ticks: 6, dx: 3 }],
  });
  const args = {
    animation: 'walk',
    frames: [
      { index: 0, rows: ROWS, originX: 5, originY: 4, ticks: 8 },
      { rows: ROWS, originX: 5, originY: 4 },
    ],
  };
  const { frames } = planFrames(project, args);
  // The neutral pose's tiles are reused, not copied.
  assert.equal(frames[0].plan.added, 0);
  applyProposal(project, { kind: 'frames', args }, { newId });
  const walk = project.animations[0];
  assert.equal(walk.frames.length, 2);
  assert.equal(walk.frames[0].ticks, 8);
  assert.equal(walk.frames[0].dx, undefined);
  assert.equal(project.shapes.length, 3);
  assert.deepEqual(
    project.shapes.slice(1).map((s) => s.name),
    ['walk_1', 'walk_2'],
  );
  assert.throws(
    () =>
      planFrames(project, {
        animation: 'walk',
        frames: [{ index: 9, rows: ROWS, originX: 0, originY: 0 }],
      }),
    /index 9/,
  );
});

test('guides replace the animation’s guide and add frames for extra poses', () => {
  const project = blankProject();
  project.animations.push({ id: 'a', name: 'walk', frames: [{ shapeId: 's', ticks: 6 }] });
  const pose = (x) => ({
    strokes: [
      {
        kind: 'near',
        points: [
          [0, -8],
          [x, 0],
        ],
      },
    ],
  });
  const args = { animation: 'walk', frames: [pose(-3), pose(0), pose(3)] };
  assert.throws(
    () =>
      readGuides(project, {
        animation: 'walk',
        frames: [{ strokes: [{ kind: 'arm', points: [[0, 0]] }] }],
      }),
    /kind/,
  );
  applyProposal(project, { kind: 'guides', args }, { newId });
  assert.equal(project.animations[0].frames.length, 3);
  assert.equal(project.guides[0].frames.length, 3);
  assert.deepEqual(project.guides[0].frames[2].strokes[0].points, [
    [0, -8],
    [3, 0],
  ]);
});

test('the MCP server answers initialize, lists tools and calls them', async () => {
  const calls = [];
  const callTool = async (name, args) => {
    calls.push([name, args]);
    return { content: [{ type: 'text', text: 'ok' }] };
  };
  const init = await answer(
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
    callTool,
    '1',
  );
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.equal(init.result.serverInfo.name, 'clementina-studio');
  assert.equal(
    await answer({ jsonrpc: '2.0', method: 'notifications/initialized' }, callTool, '1'),
    undefined,
  );
  const list = await answer({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, callTool, '1');
  assert.deepEqual(
    list.result.tools.map((t) => t.name),
    ASSIST_TOOLS.map((t) => t.name),
  );
  const call = await answer(
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'read_shape', arguments: { shape: 'ruben' } },
    },
    callTool,
    '1',
  );
  assert.equal(call.result.content[0].text, 'ok');
  assert.deepEqual(calls, [['read_shape', { shape: 'ruben' }]]);
  const unknown = await answer(
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'rm' } },
    callTool,
    '1',
  );
  assert.equal(unknown.error.code, -32602);
  assert.ok(authorized('Bearer abc', 'abc'));
  assert.ok(!authorized('Bearer abd', 'abc'));
  assert.ok(!authorized(undefined, 'abc'));
});

test('the MCP server refuses requests without the token or from a web page', async () => {
  const server = new AssistMcpServer(
    async () => ({ content: [] }),
    () => 'secret',
    '1',
  );
  const url = await server.start();
  try {
    const post = (headers) =>
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      });
    assert.equal((await post({})).status, 401);
    assert.equal(
      (await post({ Authorization: 'Bearer secret', Origin: 'https://evil.example' })).status,
      403,
    );
    const ok = await post({ Authorization: 'Bearer secret' });
    assert.equal(ok.status, 200);
    assert.deepEqual((await ok.json()).result, {});
    assert.equal((await fetch(url, { headers: { Authorization: 'Bearer secret' } })).status, 405);
  } finally {
    server.stop();
  }
});
