// Main-process Builder adapter: turns the Studio project into a portable SDK
// project folder (clementina.yaml, one JSON file per asset, and for a new
// folder a starter assembly program), and reads such folders back. All
// validation, encoding and assembly belongs to the SDK.
import { mkdir, readFile, writeFile, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { buildProject, planAssetBuild } from '@clementina/build';
import {
  assetPaths,
  checkProject,
  fromStudioProjectV2,
  toStudioProjectV2,
  type ClementinaProjectManifest,
  type PortableProject,
  type ProjectAssetsBuild,
} from '@clementina/project';
import { loadProject, saveProject } from '@clementina/project/node';
import {
  decodeDrawing,
  decodeGuide,
  drawingFileName,
  encodeDrawing,
  encodeGuide,
  guideFileName,
  validateStudioProject,
  type Drawing,
  type ReferenceImage,
  REFERENCE_TYPES,
  type Guide,
  type StudioProject,
} from '../../packages/assets/index.js';

// A new folder's program loads at LOAD_ADDRESS and may use RAM up to RAM_END;
// link.cfg's RAM area and the manifest's loadAddress both come from these.
const LOAD_ADDRESS = 0x1800,
  RAM_END = 0x8000;
const hex = (n: number) => '$' + n.toString(16).toUpperCase();

/** A new folder's src/main.s: an empty game loop that includes the built assets. */
const STARTER_MAIN = `.setcpu "65C02"
.include "assets.inc"
.export game_start
.segment "CODE"
game_start:
 ; Add Load, DrawScreen and the other library calls here.
 jmp game_start
`;
/** A new folder's link.cfg: zero page below the system's $E0-$FF, then the program and its data in RAM. */
const STARTER_LINK_CFG = `MEMORY { ZP: start=$40, size=$A0, type=rw; RAM: start=${hex(LOAD_ADDRESS)}, size=${hex(RAM_END - LOAD_ADDRESS)}, type=rw, file=%O; }
SEGMENTS { ZEROPAGE: load=ZP, type=zp; CODE: load=RAM, type=ro; RODATA: load=RAM, type=ro; DATA: load=RAM, type=rw; BSS: load=RAM, type=bss, define=yes; }
`;

/** A new folder's clementina.yaml, before its asset lists are filled in. */
function starterManifest(name: string): ClementinaProjectManifest {
  return {
    format: 'clementina-project',
    version: 1,
    name: name || 'Game',
    target: { machine: 'clementina-6502' },
    assets: {
      palettes: [],
      paletteConfigs: [],
      tilesets: [],
      backgrounds: [],
      overlays: [],
      shapes: [],
      animations: [],
    },
    build: {
      outputDirectory: 'build',
      assembly: {
        sources: ['src/main.s'],
        linkerConfig: 'link.cfg',
        outputName: 'game',
        loadAddress: LOAD_ADDRESS,
        entrySymbol: 'game_start',
      },
    },
  };
}

/** An error listing the SDK's diagnostics, one per line; `located` adds where each is. */
function diagnosticsError(
  diagnostics: { source?: string; path?: string; message: string }[],
  located = false,
) {
  return Error(
    diagnostics
      .map((d) => (located ? `${d.source ?? ''}${d.path}: ${d.message}` : d.message))
      .join('\n'),
  );
}

/**
 * The Builder's settings: the manifest's build.assets, plus whether the
 * Clementina library is assembled with its argument checks (build.assembly.checks).
 */
export type BuilderSettings = ProjectAssetsBuild & { checks?: boolean };
/** The Builder's settings for a project that has none yet. */
export const defaultAssets = (): BuilderSettings => ({
  folder: 'ASSETS',
  checks: true,
  slots: [],
  include: [],
});
/** Splits Builder settings into build.assets and the library's checks flag. */
function splitSettings(settings: BuilderSettings) {
  const { checks, ...assets } = settings;
  return { assets: assets as ProjectAssetsBuild, checks };
}
/** The Builder's settings for a manifest's build section. */
function builderSettings(build: ClementinaProjectManifest['build']): BuilderSettings {
  const assets = build?.assets
    ? structuredClone(build.assets)
    : splitSettings(defaultAssets()).assets;
  return { ...assets, checks: build?.assembly?.checks ?? true };
}
/**
 * Why a folder is written: 'builder' is the Builder's Save, Build or Run, which
 * may start a new folder and always records the Builder's settings; 'save' is
 * File > Save into an opened folder, which records them only when the folder
 * already has some or they differ from the defaults.
 */
type WriteMode = 'builder' | 'save';
/**
 * The program settings the Builder edits besides the asset build. `memoryTop`
 * is build.basic.memoryTop: a number sets it, null removes it, and leaving it
 * out keeps what the folder has. It applies only to a project with a BASIC program.
 */
export type BuilderProgram = { memoryTop?: number | null };

/**
 * The portable project for `studio`: `existing`'s manifest with its asset
 * lists replaced (keeping each asset's file path), or a starter manifest.
 */
/** Where a new asset's file goes in a portable project: its folder and file suffix. */
const NEW_ASSET_FILES: Record<string, [string, string]> = {
  palettes: ['palettes', 'palette'],
  paletteConfigs: ['palette-configs', 'palette-config'],
  tilesets: ['tilesets', 'tileset'],
  backgrounds: ['backgrounds', 'background'],
  overlays: ['overlays', 'overlay'],
  stamps: ['stamps', 'stamp'],
  shapes: ['shapes', 'shape'],
  animations: ['animations', 'animation'],
  instruments: ['instruments', 'instrument'],
  sounds: ['sounds', 'sound'],
  songs: ['songs', 'song'],
  data: ['data', 'data'],
};
function portableBuilderProject(
  studio: StudioProject,
  settings: BuilderSettings,
  name: string,
  existing?: PortableProject,
  mode: WriteMode = 'builder',
  program: BuilderProgram = {},
) {
  const assets = fromStudioProjectV2(studio);
  const manifest = existing ? structuredClone(existing.manifest) : starterManifest(name);
  for (const [kind, list] of Object.entries(assets)) {
    const key = kind as keyof typeof assets;
    // An older folder with no audio lists doesn't gain empty ones.
    if (
      existing &&
      (key === 'instruments' || key === 'sounds' || key === 'songs') &&
      !list.length &&
      !Object.prototype.hasOwnProperty.call(existing.manifest.assets, key)
    )
      continue;
    const paths = new Map(
      (existing?.assets[key] ?? []).map((asset, index) => [
        asset.id,
        assetPaths(existing!.manifest, key)[index],
      ]),
    );
    // A new asset gets a file named after it, beside its kind's others:
    // assets/shapes/hero_run.shape.json.
    const taken = new Set([...paths.values()].map((p) => p.toLowerCase()));
    manifest.assets[key] = (list as Array<{ id: string; name: string }>).map((a) => {
      const known = paths.get(a.id);
      if (known) return known;
      const [folder, suffix] = NEW_ASSET_FILES[key];
      const stem =
        a.name
          .trim()
          .replace(/[^A-Za-z0-9._-]+/g, '-')
          .replace(/^[-.]+|-+$/g, '') || 'asset';
      let path = `assets/${folder}/${stem}.${suffix}.json`;
      for (let n = 2; taken.has(path.toLowerCase()); n++)
        path = `assets/${folder}/${stem}-${n}.${suffix}.json`;
      taken.add(path.toLowerCase());
      return path;
    });
  }
  // Stamps or data all deleted: the manifest lists none either.
  if (!assets.stamps?.length) delete manifest.assets.stamps;
  if (!assets.data?.length) delete manifest.assets.data;
  const { assets: assetSettings, checks } = splitSettings(settings);
  if (
    manifest.build &&
    (mode === 'builder' ||
      manifest.build.assets ||
      JSON.stringify(assetSettings) !== JSON.stringify(splitSettings(defaultAssets()).assets))
  )
    manifest.build.assets = structuredClone(assetSettings);
  const assembly = manifest.build?.assembly;
  if (assembly && typeof checks === 'boolean' && (assembly.checks ?? true) !== checks)
    assembly.checks = checks;
  const basic = manifest.build?.basic,
    top = program.memoryTop;
  if (basic && top === null) delete basic.memoryTop;
  else if (basic && typeof top === 'number') basic.memoryTop = top;
  return { manifest, assets };
}
/**
 * What the Builder would build, without writing anything: the SDK's plan (or
 * its diagnostics) and a catalog of the assets a slot can name.
 */
export function inspectBuilder(studio: StudioProject, settings: BuilderSettings, name: string) {
  const project = portableBuilderProject(studio, settings, name);
  const checked = checkProject(project);
  // Slot kind to asset list; 'sprites' are the tilesets some shape draws from.
  const catalog = Object.entries({
    paletteConfig: 'paletteConfigs',
    tileset: 'tilesets',
    background: 'backgrounds',
    overlay: 'overlays',
    sprites: 'tilesets',
    song: 'songs',
    sound: 'sounds',
    data: 'data',
  } as const).flatMap(([kind, key]) =>
    (project.assets[key] ?? [])
      .filter((a) => kind !== 'sprites' || project.assets.shapes.some((s) => s.tilesetId === a.id))
      .map((a) => ({ kind, id: a.id, name: a.name })),
  );
  const planned = checked.ok ? planAssetBuild(project) : checked;
  return { ...planned, catalog };
}
/** The Builder's view of a chosen folder: fresh when empty, else its project and settings. */
export async function readBuilderFolder(root: string) {
  const files = await readdir(root);
  if (!files.length) return { settings: defaultAssets(), fresh: true };
  const opened = await readPortableStudioProject(root);
  if (!opened.portable.manifest.build?.assembly)
    throw Error('Choose an assembly project, or an empty folder for a new one.');
  const basic = opened.portable.manifest.build?.basic;
  return {
    settings: opened.project.builder ?? defaultAssets(),
    fresh: false,
    project: opened.project,
    name: opened.portable.manifest.name,
    // Whether the folder has a BASIC program, and the MEMSIZ it sets before running it.
    basic: basic ? { memoryTop: basic.memoryTop ?? null } : null,
  };
}
/** Opens a portable project folder as a Studio project, with its Builder settings. */
export async function readPortableStudioProject(root: string) {
  const loaded = await loadProject(root);
  if (!loaded.ok) throw diagnosticsError(loaded.diagnostics, true);
  const portable = loaded.value;
  const project: StudioProject = {
    ...toStudioProjectV2(portable.assets),
    builder: builderSettings(portable.manifest.build),
  };
  const animations = new Set(project.animations.map((a) => a.id));
  project.guides = (await readGuideFiles(root)).filter((g) => animations.has(g.animationId));
  project.drawings = await readDrawingFiles(root);
  project.referenceImages = await readReferenceFiles(root);
  validateStudioProject(project);
  return { portable, project };
}

const DRAWINGS = 'assets/drawings';
/** The drawings kept in a portable folder's assets/drawings; none when it has no such folder. */
export async function readDrawingFiles(root: string): Promise<Drawing[]> {
  let names: string[];
  try {
    names = await readdir(join(root, DRAWINGS));
  } catch {
    return [];
  }
  const drawings: Drawing[] = [];
  for (const name of names.filter((n) => n.endsWith('.drawing.json')).sort())
    drawings.push(decodeDrawing(await readFile(join(root, DRAWINGS, name), 'utf8')));
  return drawings;
}
/** Writes the project's drawings into assets/drawings and removes drawing files it no longer has. */
export async function writeDrawingFiles(root: string, drawings: Drawing[]) {
  const keep = new Set(drawings.map((d) => drawingFileName(d)));
  if (drawings.length) await mkdir(join(root, DRAWINGS), { recursive: true });
  for (const d of drawings) await writeFile(join(root, drawingFileName(d)), encodeDrawing(d));
  let names: string[] = [];
  try {
    names = await readdir(join(root, DRAWINGS));
  } catch {
    return;
  }
  for (const name of names)
    if (name.endsWith('.drawing.json') && !keep.has(`${DRAWINGS}/${name}`))
      await unlink(join(root, DRAWINGS, name));
}

const REFERENCES = 'assets/drawings/references';
/** A reference image's file, relative to the references folder. */
const referenceFile = (i: ReferenceImage) => `${i.id}.${REFERENCE_TYPES[i.mime]}`;
/** The reference images in a portable folder's assets/drawings/references. */
export async function readReferenceFiles(root: string): Promise<ReferenceImage[]> {
  let names: string[];
  try {
    names = await readdir(join(root, REFERENCES));
  } catch {
    return [];
  }
  const mimes = Object.fromEntries(Object.entries(REFERENCE_TYPES).map(([m, e]) => [e, m]));
  const images: ReferenceImage[] = [];
  for (const name of names.sort()) {
    const dot = name.lastIndexOf('.'),
      mime = mimes[name.slice(dot + 1).toLowerCase()];
    if (dot < 1 || !mime) continue;
    const data = (await readFile(join(root, REFERENCES, name))).toString('base64');
    images.push({ id: name.slice(0, dot), name, mime, data });
  }
  return images;
}
/** Writes the reference images into assets/drawings/references, removing ones no longer used. */
export async function writeReferenceFiles(root: string, images: ReferenceImage[]) {
  const keep = new Set(images.map(referenceFile));
  if (images.length) await mkdir(join(root, REFERENCES), { recursive: true });
  for (const i of images) {
    const file = join(root, REFERENCES, referenceFile(i)),
      bytes = Buffer.from(i.data, 'base64');
    // Images don't change once imported, so only new ones are written.
    try {
      if ((await readFile(file)).equals(bytes)) continue;
    } catch {
      // Not there yet.
    }
    await writeFile(file, bytes);
  }
  let names: string[] = [];
  try {
    names = await readdir(join(root, REFERENCES));
  } catch {
    return;
  }
  for (const name of names) if (!keep.has(name)) await unlink(join(root, REFERENCES, name));
}

const GUIDES = 'assets/guides';
/** The guides kept in a portable folder's assets/guides; none when it has no such folder. */
export async function readGuideFiles(root: string): Promise<Guide[]> {
  let names: string[];
  try {
    names = await readdir(join(root, GUIDES));
  } catch {
    return [];
  }
  const guides: Guide[] = [];
  for (const name of names.filter((n) => n.endsWith('.guide.json')).sort())
    guides.push(decodeGuide(await readFile(join(root, GUIDES, name), 'utf8')));
  return guides;
}
/** Writes the project's guides into assets/guides and removes guide files it no longer has. */
export async function writeGuideFiles(root: string, guides: Guide[]) {
  const keep = new Set(guides.map((g) => guideFileName(g)));
  if (guides.length) await mkdir(join(root, GUIDES), { recursive: true });
  for (const g of guides) await writeFile(join(root, guideFileName(g)), encodeGuide(g));
  let names: string[] = [];
  try {
    names = await readdir(join(root, GUIDES));
  } catch {
    return;
  }
  for (const name of names)
    if (name.endsWith('.guide.json') && !keep.has(`${GUIDES}/${name}`))
      await unlink(join(root, GUIDES, name));
}
/** An asset the folder's clementina.yaml lists but the Studio project doesn't hold. */
export type RemovedAsset = { kind: string; id: string; name: string };
/** Whether a save may take these assets out of clementina.yaml. Their files stay in the folder. */
export type ConfirmRemoval = (removed: RemovedAsset[]) => boolean | Promise<boolean>;
/** Studio writes only the assets it holds, so a save drops every other asset the folder lists. */
function assetsRemovedBySave(existing: PortableProject, project: PortableProject): RemovedAsset[] {
  return (Object.keys(existing.assets) as Array<keyof PortableProject['assets']>).flatMap(
    (kind) => {
      const kept = new Set((project.assets[kind] ?? []).map((a) => a.id));
      return (existing.assets[kind] ?? [])
        .filter((a) => !kept.has(a.id))
        .map((a) => ({ kind, id: a.id, name: a.name }));
    },
  );
}
/** Writes an existing portable folder, preserving paths and program files. */
export async function writePortableStudioProject(
  root: string,
  studio: StudioProject,
  settings: BuilderSettings,
  name: string,
  confirmRemoval: ConfirmRemoval = () => false,
) {
  return writeStudioProject(root, studio, settings, name, confirmRemoval, 'save');
}
/** Writes the folder, or returns undefined when a save would remove assets and confirmRemoval declines. */
export async function writeBuilderProject(
  root: string,
  studio: StudioProject,
  settings: BuilderSettings,
  name: string,
  confirmRemoval: ConfirmRemoval = () => false,
  program: BuilderProgram = {},
) {
  return writeStudioProject(root, studio, settings, name, confirmRemoval, 'builder', program);
}
/**
 * Writes `studio` into the folder at `root`. Only the Builder may start a new
 * folder, which must be empty and gets the starter program; it may write only
 * into an existing folder that builds assembly.
 */
async function writeStudioProject(
  root: string,
  studio: StudioProject,
  settings: BuilderSettings,
  name: string,
  confirmRemoval: ConfirmRemoval,
  mode: WriteMode,
  program: BuilderProgram = {},
) {
  let existing: PortableProject | undefined;
  try {
    await readFile(join(root, 'clementina.yaml'));
    const loaded = await loadProject(root);
    if (!loaded.ok) throw diagnosticsError(loaded.diagnostics);
    existing = loaded.value;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (!existing && mode === 'save') throw Error('Open a portable project before saving it.');
  if (existing && mode === 'builder' && !existing.manifest.build?.assembly)
    throw Error('Builder needs a portable assembly project with build.assembly settings.');
  const project = portableBuilderProject(studio, settings, name, existing, mode, program);
  // Check before asking, so a save that can't happen never asks.
  const checked = checkProject(project);
  if (!checked.ok) throw diagnosticsError(checked.diagnostics);
  if (existing) {
    const removed = assetsRemovedBySave(existing, project);
    if (removed.length && !(await confirmRemoval(removed))) return undefined;
  } else {
    if ((await readdir(root)).length) throw Error('A new portable project needs an empty folder.');
    await mkdir(join(root, 'src'), { recursive: true });
    await writeFile(join(root, 'src/main.s'), STARTER_MAIN, { flag: 'wx' });
    await writeFile(join(root, 'link.cfg'), STARTER_LINK_CFG, { flag: 'wx' });
  }
  await saveProject(root, project);
  await writeGuideFiles(root, studio.guides ?? []);
  await writeDrawingFiles(root, studio.drawings ?? []);
  await writeReferenceFiles(root, studio.referenceImages ?? []);
  return project;
}
/** Saves, then builds. Returns undefined when the save was declined. */
export async function buildStudioProject(
  root: string,
  studio: StudioProject,
  settings: BuilderSettings,
  name: string,
  confirmRemoval?: ConfirmRemoval,
  program: BuilderProgram = {},
) {
  if (!(await writeBuilderProject(root, studio, settings, name, confirmRemoval, program)))
    return undefined;
  return buildProject(root);
}
