// What an agent connected through Studio's MCP server can do to the project's
// assets, as plain operations on the project's parts (state.projectParts):
// read any asset, create, change, rename and delete one, paint a map's cells
// and place stamps, and edit a map's collision boxes, objects and regions.
// Each operation changes the parts it is given and says what it did; the
// page applies it as one undo step after the SDK has checked the result
// (assist/assets.js). Pure: nothing here touches the page.
//
// Tiles are never written here: a tile bank's tiles are packed from the
// drawings (domain/tilepack.js), and drawings are drawn with draw_drawing.
import { MAX_FRAMES, newAnimation } from './animations.js';
import { newBackground, sizeFits } from './backgrounds.js';
import { blankCell, isBlank, resizedCells } from './cells.js';
import { css565ToInput, inputTo565 } from './colors.js';
import { FILE_NAME, SYMBOL_NAME } from './names.js';
import { newOverlay } from './overlays.js';
import { newConfig, newPalette, BLACK_PALETTE } from './palettes.js';
import { newShape } from './shapes.js';
import { newTileset } from './tilesets.js';
import { drawnFrom, isDrawn } from './drawn-sprites.js';

/**
 * The kinds of asset, each with the project part that holds it (the part an
 * undo step snapshots), its list, how a new one is made and how names look.
 * `fields` lists what update may change when not everything may.
 */
export const KINDS = {
  palette: {
    part: 'palettes',
    list: (p) => p.palettes.paletteLibrary,
    names: FILE_NAME,
    make: (id, name, spec) => newPalette(id, name, spec.colors ?? BLACK_PALETTE),
  },
  paletteConfig: {
    part: 'palettes',
    list: (p) => p.palettes.paletteConfigs,
    names: FILE_NAME,
    make: (id, name, spec, p) => newConfig(id, name, p.palettes.paletteLibrary, spec.banks),
  },
  tileset: {
    part: 'tilesets',
    list: (p) => p.tilesets,
    names: FILE_NAME,
    make: (id, name) => newTileset(id, name),
    fields: ['name'],
  },
  drawing: {
    part: 'drawings',
    list: (p) => p.drawings,
    names: FILE_NAME,
    fields: ['name', 'tileset', 'gridX', 'gridY', 'sprite'],
  },
  shape: {
    part: 'shapes',
    list: (p) => p.shapes,
    names: SYMBOL_NAME,
    make: (id, name, spec, p) => newShape(id, name, spec.tilesetId ?? p.tilesets[0]?.id),
  },
  animation: {
    part: 'animations',
    list: (p) => p.animations,
    names: SYMBOL_NAME,
    make: (id, name, spec, p) =>
      newAnimation(id, name, spec.frames?.[0]?.shapeId ?? p.shapes[0]?.id),
  },
  background: {
    part: 'backgrounds',
    list: (p) => p.backgrounds,
    names: FILE_NAME,
    grid: true,
    make: (id, name, spec, p) => newBackground(id, name, spec.tilesetId ?? p.tilesets[0]?.id),
  },
  overlay: {
    part: 'overlays',
    list: (p) => p.overlays,
    names: FILE_NAME,
    grid: true,
    make: (id, name, spec, p) => newOverlay(id, name, spec.tilesetId ?? p.tilesets[0]?.id),
  },
  stamp: {
    part: 'stamps',
    list: (p) => p.stamps,
    names: SYMBOL_NAME,
    grid: true,
    make: (id, name, spec, p) => {
      const tilesetId = spec.tilesetId ?? p.tilesets[0]?.id;
      return {
        id,
        name,
        width: 1,
        height: 1,
        tilesetId,
        altTilesetId: tilesetId,
        cells: [blankCell()],
      };
    },
  },
  instrument: { part: 'instruments', list: (p) => p.instruments, names: SYMBOL_NAME },
  sound: { part: 'sounds', list: (p) => p.sounds, names: SYMBOL_NAME },
  song: { part: 'songs', list: (p) => p.songs, names: SYMBOL_NAME },
};
/** The kinds by name, for messages and schemas. */
export const KIND_NAMES = Object.keys(KINDS);

/** The kind named `kind`, or a clear error. */
export function kindOf(kind) {
  const k = KINDS[kind];
  if (!k) throw new Error(`Unknown kind "${kind}". Kinds: ${KIND_NAMES.join(', ')}.`);
  return k;
}

/** The asset of `kind` whose id or name is `key` (names ignore case). */
export function findAsset(parts, kind, key) {
  const list = kindOf(kind).list(parts);
  const wanted = String(key ?? '').toLowerCase();
  const found =
    list.find((a) => a.id === key) ?? list.find((a) => a.name?.toLowerCase() === wanted);
  if (!found)
    throw new Error(
      `No ${kind} named "${key}". There are: ${list.map((a) => a.name).join(', ') || 'none'}.`,
    );
  return found;
}

// ===== cells as text =====
// A map's cells travel as rows of space-separated tokens, so a 40 × 25 screen
// is 25 short strings: "16.2" is tile 16 in palette bank 2; letters after it
// flip it (h, v), give it priority over sprites (p) or read the alternate
// tileset (a); "." is the blank cell; when painting, "-" keeps the cell.
const TOKEN = /^(\d{1,3})(?:\.(\d{1,2}))?([hvpa]*)$/;

/** One cell as a token. */
export function cellToken(cell) {
  if (isBlank(cell)) return '.';
  return (
    `${cell.tile}.${cell.paletteBank}` +
    (cell.flipX ? 'h' : '') +
    (cell.flipY ? 'v' : '') +
    (cell.priority ? 'p' : '') +
    (cell.chrAlt ? 'a' : '')
  );
}
/** A token as a cell; null for "-" (keep). */
export function tokenCell(token, where) {
  if (token === '-') return null;
  if (token === '.') return blankCell();
  const m = TOKEN.exec(token);
  if (!m || Number(m[1]) > 255 || Number(m[2] ?? 0) > 15)
    throw new Error(
      `${where}: "${token}" is not a cell. Write tile.bank (0-255 . 0-15) with h, v, p or a after it, "." for blank or "-" to keep.`,
    );
  return {
    tile: Number(m[1]),
    paletteBank: Number(m[2] ?? 0),
    flipX: m[3].includes('h'),
    flipY: m[3].includes('v'),
    priority: m[3].includes('p'),
    chrAlt: m[3].includes('a'),
  };
}
/** The size of a grid asset: overlays are always 40 × 25. */
const gridSize = (a) => ({ width: a.width ?? 40, height: a.height ?? 25 });
/** A rectangle of a grid's cells as token rows. */
export function cellRows(asset, region) {
  const { width, height } = gridSize(asset);
  const r = clipRegion(region ?? { x: 0, y: 0, width, height }, width, height);
  const rows = [];
  for (let y = r.y; y < r.y + r.height; y++) {
    const row = [];
    for (let x = r.x; x < r.x + r.width; x++) row.push(cellToken(asset.cells[y * width + x]));
    rows.push(row.join(' '));
  }
  return { region: r, rows };
}
function clipRegion(r, width, height) {
  const x = Math.max(0, Math.min(width, r.x ?? 0)),
    y = Math.max(0, Math.min(height, r.y ?? 0));
  return {
    x,
    y,
    width: Math.max(0, Math.min(width - x, r.width ?? width)),
    height: Math.max(0, Math.min(height - y, r.height ?? height)),
  };
}
/** Writes token rows into a grid with their top-left cell at (col, row); returns how many cells changed. */
export function paintRows(asset, col, row, rows) {
  const { width, height } = gridSize(asset);
  if (!Array.isArray(rows) || !rows.length)
    throw new Error('Send rows: one string of cell tokens per row.');
  let changed = 0;
  rows.forEach((line, dy) => {
    const tokens = String(line).trim().split(/\s+/);
    tokens.forEach((token, dx) => {
      const x = col + dx,
        y = row + dy;
      const cell = tokenCell(token, `Row ${dy + 1}, token ${dx + 1}`);
      if (!cell) return;
      if (x < 0 || y < 0 || x >= width || y >= height)
        throw new Error(`Cell ${x},${y} is outside the ${width} × ${height} ${asset.name}.`);
      asset.cells[y * width + x] = cell;
      changed++;
    });
  });
  return changed;
}

// ===== reading =====
const hex = (colors) => colors.map((v) => css565ToInput(v));
/**
 * An asset as an agent reads it: its own data, with cells as token rows
 * (optionally only `region`, in cells), colors as #rrggbb, and a tileset's
 * tile pixels left out (they come from the drawings).
 *
 * @param {any} parts
 * @param {string} kind
 * @param {string} key
 * @param {{ region?: { x: number, y: number, width: number, height: number } }} [options]
 */
export function readAsset(parts, kind, key, { region } = {}) {
  const k = kindOf(kind),
    a = findAsset(parts, kind, key),
    out = structuredClone(a);
  if (kind === 'palette') out.colors = hex(a.colors);
  if (kind === 'tileset') {
    delete out.chr;
    out.packedFrom = parts.drawings.filter((d) => d.tileset === a.id).map((d) => d.name);
  }
  if (kind === 'drawing') {
    delete out.frames;
    out.frames = a.frames.length;
    out.note = 'Read and draw the art with read_drawing and draw_drawing.';
  }
  if (k.grid) {
    delete out.cells;
    const { region: r, rows } = cellRows(a, region);
    out.region = r;
    out.rows = rows;
  }
  return out;
}

/** A one-line summary of every asset, for the overview. */
export function listAssets(parts) {
  const out = {};
  for (const kind of KIND_NAMES) {
    out[kind] = KINDS[kind].list(parts).map((a) => {
      const brief = { id: a.id, name: a.name };
      if (KINDS[kind].grid) Object.assign(brief, gridSize(a));
      if (kind === 'drawing') brief.tileset = a.tileset;
      if (kind === 'animation') brief.frames = a.frames.length;
      if (kind === 'shape') brief.sprites = a.sprites.length;
      return brief;
    });
  }
  return out;
}

// ===== changing =====
/** Colors as RGB565 numbers, from numbers or #rrggbb strings. */
function colors565(list) {
  if (!Array.isArray(list) || list.length !== 8) throw new Error('A palette has 8 colors.');
  return list.map((c) => {
    if (Number.isInteger(c) && c >= 0 && c <= 0xffff) return c;
    if (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c)) return inputTo565(c);
    throw new Error(`"${c}" is not a color: write #rrggbb.`);
  });
}
function checkName(kind, list, name, self) {
  const k = kindOf(kind);
  if (typeof name !== 'string' || !k.names.test(name))
    throw new Error(
      k.names === SYMBOL_NAME
        ? `"${name}" can't name a ${kind}: a letter, then letters, digits or _ (at most 32). Game code uses the name.`
        : `"${name}" can't name a ${kind}: a letter, then letters, digits, - or _.`,
    );
  if (list.some((a) => a !== self && a.name.toLowerCase() === name.toLowerCase()))
    throw new Error(`A ${kind} named ${name} already exists.`);
}
/** Applies `changes` (fields of the asset) to `a`; grids take rows, width and height too. */
function applyFields(kind, a, changes) {
  const k = kindOf(kind);
  const c = { ...changes };
  if ('id' in c) throw new Error("An asset's id can't change; rename it with name.");
  if (k.fields) {
    const extra = Object.keys(c).filter((f) => !k.fields.includes(f));
    if (extra.length)
      throw new Error(
        `A ${kind} can change only ${k.fields.join(', ')} here` +
          (kind === 'drawing'
            ? '; draw its art with draw_drawing.'
            : kind === 'tileset'
              ? '; its tiles come from the drawings packed into it.'
              : '.'),
      );
  }
  if (kind === 'palette' && c.colors) c.colors = colors565(c.colors);
  if (k.grid) {
    if (kind === 'overlay' && ('width' in c || 'height' in c))
      throw new Error('An overlay is always 40 × 25.');
    if ('width' in c || 'height' in c) {
      const width = c.width ?? a.width,
        height = c.height ?? a.height;
      if (
        !Number.isInteger(width) ||
        !Number.isInteger(height) ||
        width < 1 ||
        height < 1 ||
        !sizeFits(width, height)
      )
        throw new Error(`${width} × ${height} is not a size this ${kind} can have.`);
      a.cells = resizedCells(a, width, height);
      a.width = width;
      a.height = height;
      delete c.width;
      delete c.height;
    }
    if ('cells' in c) throw new Error('Send cells as rows of tokens, not as cell objects.');
    if ('rows' in c) {
      paintRows(a, 0, 0, c.rows);
      delete c.rows;
    }
  }
  for (const [f, v] of Object.entries(c)) {
    if (v === null) delete a[f];
    else a[f] = structuredClone(v);
  }
}

/** Makes a new asset; returns what was done. */
export function createAsset(parts, kind, spec, { newId }) {
  const k = kindOf(kind),
    list = k.list(parts);
  const { name, ...rest } = spec ?? {};
  checkName(kind, list, name);
  if (kind === 'drawing')
    throw new Error('Make a drawing with draw_drawing (give it a width and height).');
  if (list.length >= 255) throw new Error(`A project holds at most 255 of each kind.`);
  let a;
  if (k.make) {
    a = k.make(newId(), name, rest, parts);
    applyFields(kind, a, rest);
  } else {
    if ('id' in rest) throw new Error('Leave the id out: Studio gives the new asset one.');
    a = { id: newId(), name, ...structuredClone(rest) };
  }
  if (kind === 'animation' && a.frames.length > MAX_FRAMES)
    throw new Error(`An animation has at most ${MAX_FRAMES} frames.`);
  list.push(a);
  return `made ${kind} ${name}`;
}

/** Why a shape or animation made from a drawing can't be changed by itself. */
const madeHere = (parts, kind, a) =>
  `${kind} ${a.name} is made from the drawing ${drawnFrom(a, parts.drawings)?.name ?? ''}: change the drawing's frames, or its sprite setup (update_asset kind drawing, changes {sprite}).`;

/** Changes fields of an asset; returns what was done. */
export function updateAsset(parts, kind, key, changes, { locked = new Set() } = {}) {
  const a = findAsset(parts, kind, key),
    k = kindOf(kind);
  if (kind === 'shape' && locked.has(a.id))
    throw new Error(`The user locked shape ${a.name}: leave it as it is.`);
  if (isDrawn(a)) throw new Error(madeHere(parts, kind, a));
  if (!changes || typeof changes !== 'object' || !Object.keys(changes).length)
    throw new Error('Send changes: the fields to set.');
  if ('name' in changes) checkName(kind, k.list(parts), changes.name, a);
  const before = a.name;
  applyFields(kind, a, changes);
  return `changed ${kind} ${before} (${Object.keys(changes).join(', ')})`;
}

/** What uses the asset: names of the assets that would break without it. */
export function usersOf(parts, kind, a) {
  const named = (list, test) => list.filter(test).map((x) => x.name);
  switch (kind) {
    case 'palette':
      return named(parts.palettes.paletteConfigs, (c) => c.banks.includes(a.id)).map(
        (n) => `config ${n}`,
      );
    case 'tileset':
      return [
        ...named(parts.shapes, (s) => s.tilesetId === a.id).map((n) => `shape ${n}`),
        ...[...parts.backgrounds, ...parts.overlays, ...parts.stamps]
          .filter((g) => g.tilesetId === a.id || g.altTilesetId === a.id)
          .map((g) => g.name),
        ...named(parts.drawings, (d) => d.tileset === a.id).map((n) => `drawing ${n}`),
      ];
    case 'shape':
      return named(parts.animations, (x) => x.frames.some((f) => f.shapeId === a.id)).map(
        (n) => `animation ${n}`,
      );
    case 'instrument':
      return named(parts.songs, (s) => JSON.stringify(s).includes(`"${a.id}"`)).map(
        (n) => `song ${n}`,
      );
    default:
      return [];
  }
}

/** Deletes an asset nothing uses; returns what was done. */
export function deleteAsset(parts, kind, key, { locked = new Set() } = {}) {
  const k = kindOf(kind),
    a = findAsset(parts, kind, key),
    list = k.list(parts);
  if (kind === 'shape' && locked.has(a.id))
    throw new Error(`The user locked shape ${a.name}: leave it as it is.`);
  if (isDrawn(a)) throw new Error(madeHere(parts, kind, a));
  if (kind === 'paletteConfig' && list.length === 1)
    throw new Error('The project keeps at least one bank config.');
  const users = usersOf(parts, kind, a);
  if (users.length) throw new Error(`${a.name} is still used by ${users.join(', ')}.`);
  list.splice(list.indexOf(a), 1);
  if (kind === 'paletteConfig' && parts.palettes.activeConfigId === a.id)
    parts.palettes.activeConfigId = list[0].id;
  return `deleted ${kind} ${a.name}`;
}

/** Paints token rows into a background, overlay or stamp; returns what was done. */
export function paintCells(parts, kind, key, { col = 0, row = 0, rows }) {
  if (!kindOf(kind).grid)
    throw new Error(`A ${kind} has no cells: paint a background, overlay or stamp.`);
  const a = findAsset(parts, kind, key);
  const n = paintRows(a, col, row, rows);
  return `painted ${n} cells of ${a.name} at ${col},${row}`;
}

/**
 * Places a stamp's cells on a background with its top-left cell at
 * (col, row), the way the Stamp tool does: boxes wholly under the stamp go and
 * the stamp's own boxes come in. Returns what was done.
 */
export function placeStamp(parts, backgroundKey, stampKey, col, row) {
  const a = findAsset(parts, 'background', backgroundKey),
    s = findAsset(parts, 'stamp', stampKey);
  if (
    !Number.isInteger(col) ||
    !Number.isInteger(row) ||
    col < 0 ||
    row < 0 ||
    col >= a.width ||
    row >= a.height
  )
    throw new Error(`${col},${row} is not a cell of ${a.name} (${a.width} × ${a.height}).`);
  for (let y = 0; y < s.height; y++)
    for (let x = 0; x < s.width; x++) {
      const c = col + x,
        r = row + y;
      if (c >= a.width || r >= a.height) continue;
      a.cells[r * a.width + c] = { ...s.cells[y * s.width + x] };
    }
  const left = col * 8,
    top = row * 8,
    right = Math.min(a.width, col + s.width) * 8,
    bottom = Math.min(a.height, row + s.height) * 8;
  a.boxes = (a.boxes ?? []).filter(
    (b) => !(b.x >= left && b.y >= top && b.x + b.width <= right && b.y + b.height <= bottom),
  );
  for (const b of s.boxes ?? []) {
    const x = left + b.x,
      y = top + b.y;
    if (x >= right || y >= bottom) continue;
    a.boxes.push({
      x,
      y,
      width: Math.min(b.width, right - x),
      height: Math.min(b.height, bottom - y),
      type: b.type,
    });
  }
  if (!a.boxes.length) delete a.boxes;
  return `stamped ${s.name} on ${a.name} at ${col},${row}`;
}

const within = (b, r) =>
  b.x >= r.x && b.y >= r.y && b.x + b.width <= r.x + r.width && b.y + b.height <= r.y + r.height;
/**
 * Adds and removes a background's collision boxes, objects and regions, in
 * pixels. Removing takes boxes wholly inside the given rectangles (of a type,
 * if given), and objects and regions by id, or every object of a type.
 * Returns what was done.
 *
 * @param {any} parts
 * @param {string} key
 * @param {{ add?: { boxes?: any[], objects?: any[], regions?: any[] },
 *   remove?: { boxes?: any[], objects?: string[], regions?: string[] } }} changes
 */
export function editLayers(parts, key, { add = {}, remove = {} }) {
  const a = findAsset(parts, 'background', key);
  const done = [];
  const count = (what, n) => n && done.push(`${what} ${n}`);
  if (remove.boxes?.length) {
    const before = a.boxes?.length ?? 0;
    a.boxes = (a.boxes ?? []).filter(
      (b) => !remove.boxes.some((r) => within(b, r) && (!r.type || r.type === b.type)),
    );
    count('removed boxes', before - a.boxes.length);
  }
  if (remove.objects?.length) {
    const before = a.objects?.length ?? 0;
    a.objects = (a.objects ?? []).filter(
      (o) => !remove.objects.includes(o.id) && !remove.objects.includes(`type:${o.type}`),
    );
    count('removed objects', before - a.objects.length);
  }
  if (remove.regions?.length) {
    const before = a.regions?.length ?? 0;
    a.regions = (a.regions ?? []).filter(
      (r) => !remove.regions.includes(r.id) && !remove.regions.includes(r.name),
    );
    count('removed regions', before - a.regions.length);
  }
  if (add.boxes?.length) {
    a.boxes = [
      ...(a.boxes ?? []),
      ...add.boxes.map(({ x, y, width, height, type }) => ({ x, y, width, height, type })),
    ];
    count('added boxes', add.boxes.length);
  }
  const uniqueId = (list, base) => {
    const clean = String(base).replace(/[^A-Za-z0-9_]+/g, '_') || 'item';
    let id = clean,
      n = 2;
    while (list.some((x) => x.id === id)) id = `${clean}_${n++}`;
    return id;
  };
  if (add.objects?.length) {
    a.objects ??= [];
    for (const o of add.objects) a.objects.push({ ...o, id: o.id ?? uniqueId(a.objects, o.type) });
    count('added objects', add.objects.length);
  }
  if (add.regions?.length) {
    a.regions ??= [];
    for (const r of add.regions) a.regions.push({ ...r, id: r.id ?? uniqueId(a.regions, r.name) });
    count('added regions', add.regions.length);
  }
  for (const layer of ['boxes', 'objects', 'regions'])
    if (a[layer] && !a[layer].length) delete a[layer];
  if (!done.length) throw new Error('Nothing to add or remove.');
  return `${a.name}: ${done.join(', ')}`;
}

// ===== the Builder's settings =====
/** The Builder's settings: the build folder, the library checks, the load slots and what else to include. */
export const readBuilder = (parts) => structuredClone(parts.builder);
/** Changes the Builder's settings; returns what was done. */
export function updateBuilder(parts, changes) {
  const allowed = ['folder', 'checks', 'slots', 'include'];
  const extra = Object.keys(changes ?? {}).filter((f) => !allowed.includes(f));
  if (extra.length || !Object.keys(changes ?? {}).length)
    throw new Error(`The Builder's settings are ${allowed.join(', ')}.`);
  for (const [f, v] of Object.entries(changes)) parts.builder[f] = structuredClone(v);
  return `changed the Builder's ${Object.keys(changes).join(', ')}`;
}
