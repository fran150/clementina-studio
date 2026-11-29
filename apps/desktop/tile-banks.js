// Tile banks: the tilesets Studio packs from drawings (see domain/tilepack.js),
// shown read-only. Drawings are where graphics are drawn; a bank is what the
// machine loads, 256 tiles, made again from its drawings whenever the project
// is read, each tile keeping its number. Here the user makes banks, chooses
// which drawings pack into each, and sees every tile and where it is used.
import { clampIndex, newId, removeAt } from './domain/assets.js';
import { css565 } from './domain/colors.js';
import { FILE_NAME, canRename, freshName } from './domain/names.js';
import { TILES, newTileset, tilePixel } from './domain/tilesets.js';
import { $ } from './dom.js';
import { ProjectHistory } from './history.js';
import { showView } from './lifecycle.js';
import {
  backgrounds,
  bankColor,
  bankDrawings,
  drawings,
  overlays,
  packable,
  packResults,
  shapes,
  syncPackedTilesets,
  tilesets,
} from './state.js';
import { setStatus } from './status.js';
import { StudioShell } from './studio-shell.js';
import { openDrawing } from './drawing-editor.js';

const host = $('tileBanks'),
  grid = /** @type {HTMLCanvasElement} */ ($('tbGrid'));
const SCALE = 4,
  CELL = 8 * SCALE + 1;
const tb = { index: 0, hover: -1 };
const bank = () => tilesets[tb.index];

const { edit } = ProjectHistory.editor({
  parts: ['tilesets', 'drawings'],
  label: 'Tile banks',
  after: () => render(),
});

const workspace = StudioShell.defineEditor({
  view: 'banks',
  host,
  render,
  status: $('tbStatus'),
  onHide: () => (tb.hover = -1),
  onReset: () => (tb.index = 0),
});

/** What uses a tileset besides drawings: shapes, backgrounds and overlays. */
function usersOf(t) {
  return [
    ...shapes.filter((s) => s.tilesetId === t.id).map((s) => `shape ${s.name}`),
    ...backgrounds
      .filter((b) => b.tilesetId === t.id || b.altTilesetId === t.id)
      .map((b) => `background ${b.name}`),
    ...overlays
      .filter((o) => o.tilesetId === t.id || o.altTilesetId === t.id)
      .map((o) => `overlay ${o.name}`),
  ];
}

const library = StudioShell.assetLibrary({
  noun: 'tile bank',
  plural: 'tile banks',
  list: $('tbList'),
  items: () => tilesets,
  index: () => tb.index,
  choose: (i) => {
    tb.index = i;
    render();
  },
  rename: (i, name) => {
    if (!canRename(tilesets, i, name, FILE_NAME)) {
      setStatus('Use a unique name: letters, digits, - and _; start with a letter.');
      return false;
    }
    edit('Rename a tile bank', () => (tilesets[i].name = name));
    return true;
  },
  render,
  maxLength: 48,
  limited: false,
  buttons: {
    rail: $('tbActions'),
    create: 'tbNew',
    duplicate: 'tbDuplicate',
    remove: 'tbDelete',
    empty: 'tbEmptyNew',
  },
  create: (label) =>
    edit(label, () => {
      tilesets.push(newTileset(newId(), freshName(tilesets, 'bank')));
      tb.index = tilesets.length - 1;
    }),
  copy: () => {},
  removable: (t) => {
    const users = usersOf(t);
    return users.length
      ? `${t.name} is still used by ${users.slice(0, 3).join(', ')}${users.length > 3 ? ` and ${users.length - 3} more` : ''}.`
      : '';
  },
  remove: (t, label) =>
    edit(label, () => {
      for (const d of bankDrawings(t.id)) delete d.tileset;
      tb.index = removeAt(tilesets, tb.index);
    }),
});
// A bank is made from drawings: copying one would only pack the same tiles twice.
$('tbDuplicate').hidden = true;

/** tile -> [{drawing, frames}], from the last packing of the bank. */
function tileUses(t) {
  const result = packResults.get(t.id),
    uses = new Map();
  if (!result) return uses;
  for (const d of bankDrawings(t.id))
    (result.placements[d.id] ?? []).forEach((cells, f) => {
      for (const c of cells) {
        if (!uses.has(c.tile)) uses.set(c.tile, new Map());
        const byDrawing = uses.get(c.tile);
        if (!byDrawing.has(d)) byDrawing.set(d, new Set());
        byDrawing.get(d).add(f);
      }
    });
  return uses;
}

function drawGrid(t, uses) {
  grid.width = 16 * CELL + 1;
  grid.height = 16 * CELL + 1;
  grid.style.width = grid.width * 1 + 'px';
  const ctx = grid.getContext('2d');
  ctx.fillStyle = '#15171b';
  ctx.fillRect(0, 0, grid.width, grid.height);
  const packed = packResults.has(t.id);
  for (let tile = 0; tile < TILES; tile++) {
    const ox = 1 + (tile % 16) * CELL,
      oy = 1 + Math.floor(tile / 16) * CELL,
      b = t.tilePaletteBanks?.[tile] ?? 0;
    let ink = false;
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 8; x++) if (tilePixel(t, tile, x, y)) ink = true;
    ctx.fillStyle = ink || (packed && uses.has(tile)) ? '#000' : '#24272e';
    ctx.fillRect(ox, oy, 8 * SCALE, 8 * SCALE);
    if (!ink) continue;
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 8; x++) {
        const v = tilePixel(t, tile, x, y);
        if (!v) continue;
        ctx.fillStyle = css565(bankColor(b, v));
        ctx.fillRect(ox + x * SCALE, oy + y * SCALE, SCALE, SCALE);
      }
  }
  if (tb.hover >= 0) {
    ctx.strokeStyle = '#f5b83d';
    ctx.lineWidth = 2;
    ctx.strokeRect(
      (tb.hover % 16) * CELL + 1,
      Math.floor(tb.hover / 16) * CELL + 1,
      8 * SCALE,
      8 * SCALE,
    );
  }
}

function syncTileInfo(t, uses) {
  const info = $('tbTileInfo');
  if (tb.hover < 0) {
    info.textContent = packResults.has(t.id)
      ? 'Hover a tile to see which drawings use it; click it to open the drawing.'
      : 'Hover a tile to see its number.';
    return;
  }
  const hex = '$' + tb.hover.toString(16).toUpperCase().padStart(2, '0');
  const byDrawing = uses.get(tb.hover);
  if (!byDrawing) {
    info.textContent = `Tile ${tb.hover} (${hex})${tb.hover === 0 ? ': always blank.' : ': free.'}`;
    return;
  }
  info.textContent =
    `Tile ${tb.hover} (${hex}), used in ` +
    [...byDrawing]
      .map(([d, frames]) => {
        const list = [...frames].map((f) => f + 1);
        return `${d.name} (${list.length === 1 ? 'frame' : 'frames'} ${list.join(', ')})`;
      })
      .join('; ') +
    '.';
}

function renderDrawingsList(t) {
  const can = packable(t);
  $('tbBankNote').textContent = can
    ? 'Tick a drawing to pack it into this bank. A drawing packs into one bank.'
    : 'A hand-drawn tileset: no drawing packs into it, so its tiles stay as they are.';
  $('tbDrawings').replaceChildren(
    ...drawings.map((d) => {
      const label = document.createElement('label'),
        box = document.createElement('input'),
        name = document.createElement('span'),
        where = document.createElement('small');
      box.type = 'checkbox';
      box.checked = d.tileset === t.id;
      box.disabled = !can;
      name.textContent = d.name;
      const other = d.tileset && d.tileset !== t.id && tilesets.find((x) => x.id === d.tileset);
      where.textContent = other ? `in ${other.name}` : '';
      box.onchange = () =>
        edit(
          box.checked ? `Pack ${d.name} into ${t.name}` : `Take ${d.name} out of ${t.name}`,
          () => {
            if (box.checked) d.tileset = t.id;
            else delete d.tileset;
            syncPackedTilesets();
          },
        );
      label.append(box, name, where);
      return label;
    }),
  );
}

function render() {
  if (!workspace.shown()) return;
  tb.index = clampIndex(tilesets, tb.index);
  const t = bank();
  $('tbEmpty').hidden = !!t;
  $('tbWork').hidden = !t;
  StudioShell.emptyEditor(host, !t);
  library.render();
  if (!t) return;
  syncPackedTilesets();
  const result = packResults.get(t.id),
    uses = tileUses(t);
  $('tbTitle').textContent = t.name;
  const count = $('tbCount');
  if (result?.errors.length) {
    count.textContent = result.errors.join(' ') + ' Showing the last packing that fit.';
    count.classList.add('full');
  } else {
    count.classList.remove('full');
    count.textContent = result
      ? `${result.used - 1} of ${TILES - 1} tiles used, from ${bankDrawings(t.id).length} drawings`
      : 'Hand-drawn';
  }
  drawGrid(t, uses);
  syncTileInfo(t, uses);
  renderDrawingsList(t);
}

const tileAt = (e) => {
  const r = grid.getBoundingClientRect(),
    x = Math.floor((e.clientX - r.left - 1) / CELL),
    y = Math.floor((e.clientY - r.top - 1) / CELL);
  return x >= 0 && x < 16 && y >= 0 && y < 16 ? y * 16 + x : -1;
};
grid.onpointermove = (e) => {
  const tile = tileAt(e);
  if (tile === tb.hover) return;
  tb.hover = tile;
  const t = bank();
  if (!t) return;
  const uses = tileUses(t);
  drawGrid(t, uses);
  syncTileInfo(t, uses);
};
grid.onpointerleave = () => {
  tb.hover = -1;
  render();
};
grid.onclick = (e) => {
  const t = bank(),
    tile = tileAt(e),
    byDrawing = t && tileUses(t).get(tile);
  if (!byDrawing) return;
  const [d, frames] = [...byDrawing][0];
  showView('drawings');
  openDrawing(d.id, Math.min(...frames));
};

export { render as renderTileBanks };
