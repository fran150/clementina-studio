// The page's side of the asset tools (assist-tools.ts lists them): an agent
// reads any asset, and makes, changes and deletes assets live in the open
// project. A change is made on a copy of the one project part it touches
// (domain/asset-ops.js), the whole project with it is checked by the SDK's
// own rules in the main process, and only then does it land, as one undo
// step named with the agent's summary, with the banner and its Undo button.
import {
  KINDS,
  cellRows,
  createAsset,
  deleteAsset,
  editLayers,
  findAsset,
  kindOf,
  listAssets,
  paintCells,
  placeStamp,
  readAsset,
  readBuilder,
  updateAsset,
  updateBuilder,
} from '../domain/asset-ops.js';
import { newId } from '../domain/assets.js';
import { storedDrawing } from '../domain/drawings.js';
import { placedPixel } from '../domain/tilesets.js';
import { ProjectHistory } from '../history.js';
import { redrawAll, showView } from '../lifecycle.js';
import { bankColor, css565, projectParts, studioProject, tilesetById } from '../state.js';
import { markDirty } from '../status.js';
import { changeLabel, changeSummary, locked, recordChange } from './changes.js';
import { pngContent } from './render.js';

const PARTS = [
  'palettes',
  'tilesets',
  'drawings',
  'shapes',
  'animations',
  'backgrounds',
  'overlays',
  'stamps',
  'instruments',
  'sounds',
  'songs',
  'builder',
];
/** The project's parts as the asset operations take them, `writable` copied. */
function partsFor(writable) {
  return Object.fromEntries(
    PARTS.map((n) => [
      n,
      n === writable ? structuredClone(projectParts[n].get()) : projectParts[n].get(),
    ]),
  );
}
/** A part as the saved project holds it. */
function asSaved(name, value) {
  if (name === 'palettes') return { ...value };
  if (name === 'drawings') return { drawings: value.map(storedDrawing) };
  return { [name]: value };
}
const text = (value) => ({
  type: 'text',
  text: typeof value === 'string' ? value : JSON.stringify(value, null, 1),
});
const UNDO_NOTE = 'It shows in Studio now; the user can undo it in one step.';

/**
 * Makes a change to one project part as one undo step: `run(parts)` changes
 * the copy and says what it did. Nothing lands unless the SDK accepts the
 * whole project with the change.
 */
async function change(part, args, fallback, run) {
  const summary = changeSummary(args, fallback);
  const before = JSON.stringify(projectParts[part].get());
  const parts = partsFor(part);
  const done = run(parts);
  const problem = await window.studio.assistValidate?.({
    ...studioProject(),
    ...asSaved(part, parts[part]),
  });
  if (problem) throw new Error(`Studio can't take that change: ${problem}`);
  if (JSON.stringify(projectParts[part].get()) !== before)
    throw new Error(
      'The user changed the project while Studio was checking yours. Read it again and resend.',
    );
  ProjectHistory.checkpoint([part], changeLabel(summary));
  projectParts[part].set(parts[part]);
  markDirty();
  redrawAll();
  recordChange(summary, done);
  return done;
}

// ===== pictures =====
/** A grid asset's cells drawn from its tiles, the way the machine shows them. */
function gridPicture(kind, asset, region, scale) {
  const width = asset.width ?? 40;
  const c = document.createElement('canvas');
  c.width = region.width * 8 * scale;
  c.height = region.height * 8 * scale;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, c.width, c.height);
  const main = tilesetById(asset.tilesetId),
    alt = tilesetById(asset.altTilesetId);
  for (let row = 0; row < region.height; row++)
    for (let col = 0; col < region.width; col++) {
      const cell = asset.cells[(region.y + row) * width + region.x + col],
        tileset = cell.chrAlt ? alt : main;
      if (!tileset) continue;
      for (let y = 0; y < 8; y++)
        for (let x = 0; x < 8; x++) {
          const ink = placedPixel(tileset, cell, x, y);
          // An overlay's color 0 is see-through; a background's shows.
          if (!ink && kind === 'overlay') continue;
          ctx.fillStyle = css565(bankColor(cell.paletteBank, ink));
          ctx.fillRect((col * 8 + x) * scale, (row * 8 + y) * scale, scale, scale);
        }
    }
  return c;
}
/** The picture of a grid asset's region: at most 80 × 50 cells, scaled to stay under 1280 pixels. */
function picture(kind, asset, region) {
  const r = cellRows(asset, {
    ...region,
    width: Math.min(80, region?.width ?? 80),
    height: Math.min(50, region?.height ?? 50),
  }).region;
  let scale = 3;
  while (scale > 1 && r.width * 8 * scale > 1280) scale--;
  return { region: r, image: pngContent(gridPicture(kind, asset, r, scale)) };
}
/** What an agent sees after changing a grid asset: the cells it touched, drawn. */
function gridResult(done, kind, key, region) {
  const asset = findAsset(partsFor(), kind, key);
  const shown = picture(kind, asset, region ?? { x: 0, y: 0 });
  return [
    text(
      `${done}. ${UNDO_NOTE} Studio's rendering of cells ${shown.region.x},${shown.region.y} (${shown.region.width} × ${shown.region.height}):`,
    ),
    shown.image,
  ];
}

// ===== where each kind is edited =====
const EDITORS = {
  palette: ['palettes', 'palList'],
  paletteConfig: ['palettes', 'palConfigList'],
  tileset: ['banks', 'tbList'],
  drawing: ['drawings', 'dwList'],
  shape: ['shapes', 'scSprites'],
  animation: ['animations', 'anAnimList'],
  background: ['backgrounds', 'bgList'],
  overlay: ['overlays', 'ovList'],
  stamp: ['backgrounds', 'bgStampList'],
  instrument: ['music', 'muInstrumentList'],
  sound: ['sounds', 'sfList'],
  song: ['music', 'muList'],
  builder: ['builder', null],
};

const kindArg = (args) => {
  if (args.kind === 'builder') return 'builder';
  kindOf(args.kind);
  return args.kind;
};

export const assetTools = {
  list_assets() {
    return [text(listAssets(partsFor()))];
  },
  read_asset(args) {
    const kind = kindArg(args);
    if (kind === 'builder') return [text(readBuilder(partsFor()))];
    const parts = partsFor();
    /** @type {Array<{ type: string, text?: string, mimeType?: string, data?: string }>} */
    const out = [text(readAsset(parts, kind, args.name, { region: args.region }))];
    if (KINDS[kind].grid && args.picture !== false) {
      const shown = picture(kind, findAsset(parts, kind, args.name), args.region ?? { x: 0, y: 0 });
      out.push(
        text(
          `Studio's rendering of cells ${shown.region.x},${shown.region.y} (${shown.region.width} × ${shown.region.height}):`,
        ),
        shown.image,
      );
    }
    return out;
  },
  async create_asset(args) {
    const kind = kindArg(args);
    if (kind === 'builder')
      throw new Error('The Builder has settings, not assets: use update_asset.');
    const spec = { ...(args.asset ?? {}), name: args.name ?? args.asset?.name };
    const done = await change(KINDS[kind].part, args, `Make ${kind} ${spec.name}`, (p) =>
      createAsset(p, kind, spec, { newId }),
    );
    return KINDS[kind].grid ? gridResult(done, kind, spec.name) : [text(`${done}. ${UNDO_NOTE}`)];
  },
  async update_asset(args) {
    const kind = kindArg(args);
    if (kind === 'builder') {
      const done = await change('builder', args, 'Change the Builder settings', (p) =>
        updateBuilder(p, args.changes),
      );
      return [text(`${done}. ${UNDO_NOTE}`)];
    }
    const name = args.changes?.name ?? args.name;
    const done = await change(KINDS[kind].part, args, `Change ${kind} ${args.name}`, (p) =>
      updateAsset(p, kind, args.name, args.changes, { locked }),
    );
    return KINDS[kind].grid ? gridResult(done, kind, name) : [text(`${done}. ${UNDO_NOTE}`)];
  },
  async delete_asset(args) {
    const kind = kindArg(args);
    const done = await change(KINDS[kind].part, args, `Delete ${kind} ${args.name}`, (p) =>
      deleteAsset(p, kind, args.name, { locked }),
    );
    return [text(`${done}. ${UNDO_NOTE}`)];
  },
  async paint_cells(args) {
    const kind = kindArg(args);
    const col = args.col ?? 0,
      row = args.row ?? 0;
    const done = await change(KINDS[kind].part, args, `Paint ${args.name}`, (p) =>
      paintCells(p, kind, args.name, { col, row, rows: args.rows }),
    );
    const width = Math.max(...(args.rows ?? ['']).map((r) => String(r).trim().split(/\s+/).length));
    return gridResult(done, kind, args.name, {
      x: Math.max(0, col - 2),
      y: Math.max(0, row - 2),
      width: width + 4,
      height: (args.rows?.length ?? 1) + 4,
    });
  },
  async place_stamp(args) {
    const done = await change(
      'backgrounds',
      args,
      `Stamp ${args.stamp} on ${args.background}`,
      (p) => placeStamp(p, args.background, args.stamp, args.col, args.row),
    );
    const s = findAsset(partsFor(), 'stamp', args.stamp);
    return gridResult(done, 'background', args.background, {
      x: Math.max(0, args.col - 2),
      y: Math.max(0, args.row - 2),
      width: s.width + 4,
      height: s.height + 4,
    });
  },
  async edit_map_layers(args) {
    const done = await change('backgrounds', args, `Edit the layers of ${args.background}`, (p) =>
      editLayers(p, args.background, { add: args.add, remove: args.remove }),
    );
    const a = findAsset(partsFor(), 'background', args.background);
    return [
      text(
        `${done}. ${UNDO_NOTE} The map now has ${a.boxes?.length ?? 0} boxes, ${a.objects?.length ?? 0} objects, ${a.regions?.length ?? 0} regions.`,
      ),
    ];
  },
  show_asset(args) {
    const kind = kindArg(args);
    const [view, list] = EDITORS[kind];
    showView(view);
    if (!list) return [text(`Showing the ${view}.`)];
    const asset = findAsset(partsFor(), kind, args.name);
    const index = KINDS[kind].list(partsFor()).indexOf(asset);
    const row = document.querySelector(`#${list} .assetRow[data-index="${index}"]`);
    if (row instanceof HTMLElement) row.click();
    return [
      text(
        row
          ? `Showing ${kind} ${asset.name} in the ${view} editor.`
          : `Opened the ${view} editor; select ${asset.name} there.`,
      ),
    ];
  },
  undo_last_change() {
    const label = ProjectHistory.lastLabel();
    if (!label) throw new Error('There is nothing to undo.');
    if (!label.startsWith('Assist:'))
      throw new Error(
        `The newest step is the user's own (${label}): ask the user to undo instead.`,
      );
    ProjectHistory.undo();
    return [text(`Undid "${label.slice(8)}". The user can redo it.`)];
  },
};
