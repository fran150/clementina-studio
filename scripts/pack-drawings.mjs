#!/usr/bin/env node
// Packs a portable project's drawings into their tile banks and saves it, the
// same as Studio does when it saves: for anyone (a person or an agent) who
// edited drawings in assets/drawings/ without Studio open. Run `npm run build`
// in Studio first.
//
//   node scripts/pack-drawings.mjs <project folder> [--check]
//
// Each tile keeps its number (see apps/desktop/domain/tilepack.js), so shapes
// and maps keep showing the cells they used. --check packs without saving and
// fails when saving would change the tile banks: a test that the tiles are up
// to date with the drawings.
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('..', import.meta.url));
const { readPortableStudioProject, writePortableStudioProject } = await import(
  join(here, 'dist/apps/desktop/builder.js')
);
const state = await import(join(here, 'apps/desktop/state.js'));

const args = process.argv.slice(2);
const root = args.find((a) => !a.startsWith('--'));
const check = args.includes('--check');
if (!root) {
  console.error('Usage: node scripts/pack-drawings.mjs <project folder> [--check]');
  process.exit(2);
}
const folder = resolve(root);
const { portable, project } = await readPortableStudioProject(folder);
if (!project.drawings?.length) {
  console.log('No drawings: nothing to pack.');
  process.exit(0);
}
state.loadProject(project);
const studio = state.studioProject(); // packs every bank drawings name
let failed = false;
for (const t of studio.tilesets) {
  const result = state.packResults.get(t.id);
  if (!result) continue;
  const names = state.bankDrawings(t.id).map((d) => d.name);
  if (result.errors.length) {
    failed = true;
    for (const e of result.errors) console.error(`${t.name}: ${e}`);
    continue;
  }
  const mixed = Object.entries(result.placements).flatMap(([id, frames]) =>
    frames.flatMap((cells, f) =>
      cells
        .filter((c) => c.mixed)
        .map(
          (c) => `${state.drawings.find((d) => d.id === id)?.name} frame ${f + 1} at ${c.x},${c.y}`,
        ),
    ),
  );
  console.log(
    `${t.name}: ${result.used - 1} of 255 tiles from ${names.length} drawings (${names.join(', ')})`,
  );
  for (const m of mixed)
    console.warn(`  warning: the cell in ${m} uses two palette banks; one tile shows only one`);
}
if (failed) process.exit(1);
if (check) {
  const before = new Map(
    project.tilesets.map((t) => [t.id, JSON.stringify([t.chr, t.tilePaletteBanks])]),
  );
  const stale = studio.tilesets.filter(
    (t) =>
      state.packResults.has(t.id) &&
      before.get(t.id) !== JSON.stringify([t.chr, t.tilePaletteBanks]),
  );
  if (stale.length) {
    console.error(
      `Out of date with the drawings: ${stale.map((t) => t.name).join(', ')}. Run without --check to pack.`,
    );
    process.exit(1);
  }
  console.log('The tile banks match the drawings.');
  process.exit(0);
}
await writePortableStudioProject(folder, studio, studio.builder, portable.manifest.name);
console.log(`Saved ${folder}`);
