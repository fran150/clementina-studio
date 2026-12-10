import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, cp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadProject, saveProject } from '@clementina/project/node';
import { emptyProject, encodeProject, decodeProject } from '../dist/packages/assets/index.js';
import {
  defaultAssets,
  inspectBuilder,
  writeBuilderProject,
  writePortableStudioProject,
  readPortableStudioProject,
  readBuilderFolder,
  buildStudioProject,
} from '../dist/apps/desktop/builder.js';

test('Builder settings survive Studio save and recovery snapshots', () => {
  const p = emptyProject();
  p.builder = defaultAssets();
  p.builder.slots.push({ name: 'maps', mia: 0x14000, size: 4096 });
  assert.deepEqual(decodeProject(encodeProject(p)).builder, p.builder);
});
const hasTools = ['ca65', 'ld65', 'ar65'].every(
  (t) => spawnSync(t, [t === 'ar65' ? 'V' : '--version'], { stdio: 'ignore' }).status === 0,
);
test('Builder plans through the SDK, writes a portable folder and preserves program source', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-builder-')),
    p = emptyProject(),
    settings = defaultAssets();
  settings.include.push({ kind: 'paletteConfig', id: p.paletteConfigs[0].id, slot: 'palettes' });
  const plan = inspectBuilder(p, settings, 'Test');
  assert.equal(plan.ok, true, JSON.stringify(plan.diagnostics));
  assert.equal(plan.catalog[0].kind, 'paletteConfig');
  await writeBuilderProject(root, p, settings, 'Test');
  assert.deepEqual((await readBuilderFolder(root)).settings, settings);
  const source =
    '.setcpu "65C02"\n.export game_start\n.segment "CODE"\ngame_start: jmp game_start\n';
  await writeFile(join(root, 'src/main.s'), source);
  await writeBuilderProject(root, p, settings, 'Test');
  assert.equal(await readFile(join(root, 'src/main.s'), 'utf8'), source);
});
test('The library checks toggle is saved as build.assembly.checks, not in build.assets', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-builder-')),
    settings = { ...defaultAssets(), checks: false };
  await writeBuilderProject(root, emptyProject(), settings, 'Test');
  const loaded = await loadProject(root);
  assert.equal(loaded.ok, true);
  assert.equal(loaded.value.manifest.build.assembly.checks, false);
  assert.equal('checks' in loaded.value.manifest.build.assets, false);
  assert.equal((await readBuilderFolder(root)).settings.checks, false);
});

test('Builder builds the written folder with the real toolchain', { skip: !hasTools }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-builder-build-')),
    p = emptyProject(),
    settings = defaultAssets();
  settings.include.push({ kind: 'paletteConfig', id: p.paletteConfigs[0].id, slot: 'palettes' });
  const built = await buildStudioProject(root, p, settings, 'Test');
  assert.equal(built.ok, true, JSON.stringify(built.diagnostics));
  assert.equal(built.value.sdRoot, 'build/sd');
});
test('Builder refuses unrelated nonempty output folders and reports invalid settings', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-builder-refuse-'));
  await writeFile(join(root, 'notes.txt'), 'keep');
  await assert.rejects(
    writeBuilderProject(root, emptyProject(), defaultAssets(), 'Test'),
    /empty folder/,
  );
  assert.equal(await readFile(join(root, 'notes.txt'), 'utf8'), 'keep');
  const settings = defaultAssets();
  settings.slots.push({ name: 'bad', mia: 0, size: 1 });
  assert.equal(inspectBuilder(emptyProject(), settings, 'Test').ok, false);
});
test('A save asks before taking assets the Studio project lacks out of clementina.yaml', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-builder-remove-')),
    mine = emptyProject(),
    other = emptyProject();
  const written = await writeBuilderProject(root, mine, defaultAssets(), 'Test');
  const manifest = () => readFile(join(root, 'clementina.yaml'), 'utf8'),
    before = await manifest();
  // Saving the same project again removes nothing, so nothing asks.
  assert.ok(
    await writeBuilderProject(root, mine, defaultAssets(), 'Test', () => assert.fail('asked')),
  );
  // Another project's save names every asset it would remove, and declining writes nothing.
  let asked;
  assert.equal(
    await writeBuilderProject(root, other, defaultAssets(), 'Test', (removed) => {
      asked = removed;
      return false;
    }),
    undefined,
  );
  assert.deepEqual(
    asked.map((a) => a.id).sort(),
    Object.values(written.assets)
      .flat()
      .map((a) => a.id)
      .sort(),
  );
  assert.equal(
    await writeBuilderProject(root, other, defaultAssets(), 'Test'),
    undefined,
    'declines unless asked',
  );
  assert.equal(
    await buildStudioProject(root, other, defaultAssets(), 'Test'),
    undefined,
    'a build saves first',
  );
  assert.equal(await manifest(), before);
  // Confirming replaces the folder's assets with the Studio project's.
  assert.ok(await writeBuilderProject(root, other, defaultAssets(), 'Test', async () => true));
  const loaded = await loadProject(root);
  assert.equal(loaded.ok, true);
  assert.deepEqual(
    loaded.value.assets.paletteConfigs.map((c) => c.id),
    other.paletteConfigs.map((c) => c.id),
  );
});

test('A portable BASIC project opens and saves through Studio without changing its paths or animation ID', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-portable-basic-'));
  await cp(new URL('../../clementina-sdk/examples/minimal-game/', import.meta.url), root, {
    recursive: true,
  });
  const before = (await loadProject(root)).value;
  const source = await readFile(join(root, before.manifest.program.entry), 'utf8');
  const opened = await readPortableStudioProject(root);
  assert.equal(opened.project.animations[0].id, before.assets.animations[0].id);
  opened.project.animations[0].name = 'Renamed';
  assert.ok(
    await writePortableStudioProject(root, opened.project, opened.project.builder, 'Ignored'),
  );
  const after = (await loadProject(root)).value;
  assert.deepEqual(after.manifest, before.manifest);
  assert.equal(after.assets.animations[0].id, before.assets.animations[0].id);
  assert.equal(after.assets.animations[0].name, 'Renamed');
  assert.equal(await readFile(join(root, before.manifest.program.entry), 'utf8'), source);
});

test('A sprite drawing packs the first time when clementina.yaml already names its sprite file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-first-pack-'));
  await cp(new URL('../../clementina-sdk/examples/library-demo/', import.meta.url), root, {
    recursive: true,
  });
  // The drawing has made no shape or animation yet; the sprites include is already there.
  const manifest = JSON.parse(await readFile(join(root, 'clementina.yaml'), 'utf8'));
  manifest.assets.shapes = [];
  manifest.assets.animations = [];
  await writeFile(join(root, 'clementina.yaml'), JSON.stringify(manifest, null, 2));
  const run = spawnSync(
    process.execPath,
    [new URL('../scripts/pack-drawings.mjs', import.meta.url).pathname, root],
    { encoding: 'utf8' },
  );
  assert.equal(run.status, 0, run.stderr);
  const packed = await loadProject(root);
  assert.equal(packed.ok, true, JSON.stringify(packed.diagnostics));
  assert.deepEqual(
    packed.value.assets.shapes.map((s) => [s.name, s.tilesetId]),
    [['player_1', 'tileset:player']],
  );
  assert.deepEqual(
    packed.diagnostics.filter((d) => d.code === 'project.build.include.sprites'),
    [],
  );
});

test('Builder retains custom portable asset paths after opening a folder', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-portable-paths-'));
  await writeBuilderProject(root, emptyProject(), defaultAssets(), 'Test');
  const original = (await loadProject(root)).value;
  original.manifest.description = 'Keep this metadata';
  original.manifest.assets.paletteConfigs[0] = 'custom/config.json';
  await saveProject(root, original);
  const opened = await readBuilderFolder(root);
  assert.equal(opened.project.paletteConfigs[0].id, original.assets.paletteConfigs[0].id);
  assert.ok(
    await writeBuilderProject(root, opened.project, opened.settings, 'Ignored', () =>
      assert.fail('asked'),
    ),
  );
  const after = (await loadProject(root)).value;
  assert.equal(after.manifest.assets.paletteConfigs[0], 'custom/config.json');
  assert.equal(after.manifest.description, 'Keep this metadata');
});

test('Builder sets and clears memoryTop for a project with a BASIC program, and keeps it otherwise', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-builder-basic-')),
    p = emptyProject();
  await writeBuilderProject(root, p, defaultAssets(), 'Test');
  assert.equal((await readBuilderFolder(root)).basic, null);
  // Give the starter project a BASIC program that calls the assembly.
  const loaded = await loadProject(root);
  loaded.value.manifest.program = { entry: 'src/main.cbas' };
  loaded.value.manifest.build.basic = { outputName: 'game' };
  await writeFile(join(root, 'src/main.cbas'), '10 SYS 6144\n');
  await saveProject(root, loaded.value);
  assert.deepEqual((await readBuilderFolder(root)).basic, { memoryTop: null });
  const top = async () => (await loadProject(root)).value.manifest.build.basic.memoryTop;
  await writeBuilderProject(root, p, defaultAssets(), 'Test', undefined, { memoryTop: 0xa000 });
  assert.equal(await top(), 0xa000);
  assert.deepEqual((await readBuilderFolder(root)).basic, { memoryTop: 0xa000 });
  await writeBuilderProject(root, p, defaultAssets(), 'Test');
  assert.equal(await top(), 0xa000);
  await writeBuilderProject(root, p, defaultAssets(), 'Test', undefined, { memoryTop: null });
  assert.equal(await top(), undefined);
});

test('A data asset is saved as assets/data/<name>.data.json, listed and built, and opens again', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-data-'));
  const p = emptyProject();
  p.data = [
    { id: 'data:level1', name: 'Level1', bytes: Buffer.from([7, 8, 9]).toString('base64') },
  ];
  const settings = {
    ...defaultAssets(),
    slots: [{ name: 'level', bank: 1, address: 0x8000, size: 0x400 }],
  };
  settings.include = [{ kind: 'data', id: 'data:level1', slot: 'level' }];
  await writeBuilderProject(root, p, settings, 'Test');
  const loaded = await loadProject(root);
  assert.equal(loaded.ok, true, JSON.stringify(loaded.diagnostics));
  assert.deepEqual(loaded.value.manifest.assets.data, ['assets/data/Level1.data.json']);
  assert.equal(
    JSON.parse(await readFile(join(root, 'assets/data/Level1.data.json'), 'utf8')).bytes,
    'BwgJ',
  );
  const opened = await readPortableStudioProject(root);
  assert.deepEqual(opened.project.data, p.data);
  // A .cstudio session keeps it too; one with no data has no data list.
  assert.deepEqual(decodeProject(encodeProject(p)).data, p.data);
  assert.equal(JSON.parse(encodeProject(emptyProject())).data, undefined);
  const plan = inspectBuilder(p, settings, 'Test');
  assert.equal(plan.ok, true, JSON.stringify(plan.diagnostics));
  assert.ok(plan.catalog.some((a) => a.kind === 'data' && a.name === 'Level1'));
  assert.deepEqual([...plan.value.assets.find((a) => a.kind === 'data').bytes], [7, 8, 9]);
});
