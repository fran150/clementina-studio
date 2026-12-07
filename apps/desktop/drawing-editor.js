// The drawing editor: pictures drawn pixel by pixel, the way an artist draws,
// with the 8 × 8 tile lines over them as a guide. A drawing has one or more
// frames, shown in the strip under the canvas. Cells whose pixels would be
// the same tile as another cell, as is or mirrored, are tinted, so reuse
// shows while drawing; nothing is cut into tiles here. See domain/drawings.js.
import { canAdd, clampIndex, copyAsset, newId, removeAt } from './domain/assets.js';
import { css565 } from './domain/colors.js';
import { patternAt } from './domain/tilesets.js';
import {
  MAX_FRAMES,
  POSE_DEPTHS,
  framePose,
  MAX_HEIGHT,
  MAX_WIDTH,
  blankFrame,
  cellReuse,
  clearRect,
  clipRect,
  copyBlock,
  fillPixels,
  flipBlock,
  gridCells,
  newDrawing,
  pixelAt,
  pixelBank,
  pixelInk,
  pixelValue,
  placeBlock,
  reportTotals,
  resizeDrawing,
  rotateBlock,
  setPixel,
  shiftFrame,
  tileReport,
} from './domain/drawings.js';
import { clamp, lineBetween } from './domain/geometry.js';
import { FILE_NAME, canRename, freshName } from './domain/names.js';
import { shapePixels } from './domain/tilesets.js';
import { $ } from './dom.js';
import { ProjectHistory } from './history.js';
import {
  bankColor,
  bankDrawings,
  bankPalette,
  css565ToInput,
  drawings,
  inputTo565,
  packable,
  packResults,
  referenceImages,
  setBankColor,
  syncPackedTilesets,
  tilesets,
} from './state.js';
import { newTileset } from './domain/tilesets.js';
import { markDirty, setStatus } from './status.js';
import { StudioShell } from './studio-shell.js';
import { buildSpritePanel, drawSpriteOverlay, syncSpritePanel } from './drawing/sprite-panel.js';

const host = $('drawingEditor'),
  stage = $('dwStage'),
  canvas = /** @type {HTMLCanvasElement} */ ($('dwCanvas'));

/** The tools, in rail order, with the letter that picks each. */
const TOOLS = [
  {
    name: 'select',
    key: 's',
    label:
      'Select (S) — drag a rectangle, then drag inside it to move the pixels; Alt+drag moves a copy',
  },
  { name: 'pencil', key: 'b', label: 'Pencil (B) — right-drag erases' },
  { name: 'eraser', key: 'e', label: 'Eraser (E)' },
  { name: 'fill', key: 'g', label: 'Fill (G) — fills the touching pixels of one color' },
  { name: 'line', key: 'l', label: 'Line (L)' },
  { name: 'rectangle', key: 'r', label: 'Rectangle (R) — Shift draws a square' },
  { name: 'ellipse', key: 'o', label: 'Ellipse (O) — Shift draws a circle' },
  { name: 'picker', key: 'i', label: 'Pick color (I) — or Alt+click with any tool' },
  {
    name: 'move',
    key: 'm',
    label: 'Move reference (M) — drag the reference image; size and opacity are in the panel',
  },
  { name: 'pan', key: 'h', label: 'Pan (H) — Space or the middle button pan with any tool' },
];

/** The editor's working state; the drawings themselves live in state.js. */
const dw = {
  index: 0,
  frame: 0,
  tool: 'pencil',
  bank: 0,
  ink: 1,
  zoom: 8,
  fittedId: null,
  showGrid: true,
  showTints: true,
  /** Rectangles and ellipses are filled, in the fill pattern. */
  filled: false,
  /** The fill tools' pattern: 'solid', 'checker' or 'stripes'. */
  pattern: 'solid',
  /** Transparent pixels show as a checkerboard, or in `background`. */
  zeroAsColor: false,
  background: '#000000',
  pasteOpaque: false,
  /** How opaque the art and the pose sketch show, 0-1 (view only). */
  artOpacity: 1,
  poseOpacity: 0.6,
  /** The animation preview's timer, while it plays, and its step. */
  playing: null,
  playFrame: 0,
  previewScale: 3,
  /** The drawing whose frame order the preview's field shows. */
  sequenceFor: null,
  /** The pixel under the pointer, {x, y}, or null. */
  hover: null,
  /** A line or rectangle being dragged: {from, to, erase, filled}. */
  shape: null,
  /** The last pixel a pencil or eraser stroke reached. */
  last: null,
  erase: false,
  /** Which layer the tools draw on: 'art' or 'pose' (the pose sketch). */
  layer: 'art',
  /** The pose depth drawn with: 3 front, 2 center, 1 back. */
  pose: 3,
  showPose: true,
  showReference: true,
  /** A reference image being dragged: {start, from}. */
  refDrag: null,
  /** The selected rectangle {x, y, width, height}, in pixels, or null. */
  selection: null,
  /** A selection being dragged out ({from}) or pixels being moved ({start, block, at}). */
  drag: null,
  spaceHeld: false,
  panDrag: null,
  zoomControls: null,
  report: null,
};

const drawing = () => drawings[dw.index];
const frame = () => drawing()?.frames[dw.frame];
/**
 * What the tools draw on: the frame's art, or its pose sketch seen as a
 * frame of its own, so every tool works on either.
 */
const target = () => (dw.layer === 'pose' ? { pixels: framePose(drawing(), frame()) } : frame());
const { checkpoint, edit } = ProjectHistory.editor({
  parts: ['drawings'],
  label: 'Draw',
  after: () => render(),
});

const workspace = StudioShell.defineEditor({
  view: 'drawings',
  host,
  render,
  status: $('dwStatus'),
  onHide: () => (dw.hover = null),
  onReset: () => {
    dw.index = 0;
    dw.frame = 0;
  },
});

// ===== the library =====
const library = StudioShell.assetLibrary({
  noun: 'drawing',
  plural: 'drawings',
  list: $('dwList'),
  items: () => drawings,
  index: () => dw.index,
  choose: (i) => {
    dw.index = i;
    dw.frame = 0;
    dw.selection = null;
    render();
  },
  rename: (i, name) => {
    if (!canRename(drawings, i, name, FILE_NAME)) {
      setStatus('Use a unique name: letters, digits, - and _; start with a letter.');
      return false;
    }
    edit('Rename a drawing', () => (drawings[i].name = name));
    return true;
  },
  render,
  maxLength: 48,
  buttons: {
    rail: $('dwActions'),
    create: 'dwNew',
    duplicate: 'dwDuplicate',
    remove: 'dwDelete',
    empty: 'dwEmptyNew',
  },
  create: (label) =>
    edit(label, () => {
      drawings.push(newDrawing(newId(), freshName(drawings, 'Drawing')));
      dw.index = drawings.length - 1;
      dw.frame = 0;
    }),
  copy: (d, label) =>
    edit(label, () => {
      drawings.push(copyAsset(d, freshName(drawings, d.name)));
      dw.index = drawings.length - 1;
    }),
  remove: (d, label) =>
    edit(label, () => {
      dw.index = removeAt(drawings, dw.index);
      dw.frame = 0;
    }),
});

// ===== colors =====
const swatches = $('dwSwatches');
function buildSwatches() {
  swatches.classList.add('bankSwatches');
  swatches.replaceChildren(
    ...Array.from({ length: 16 }, (_, bank) => {
      const row = document.createElement('div');
      row.className = 'paletteGroup';
      row.dataset.palette = String(bank);
      const label = document.createElement('span');
      label.textContent = String(bank).padStart(2, '0');
      const name = document.createElement('b');
      name.className = 'dwBankName';
      row.append(name, label);
      for (let ink = 0; ink < 8; ink++) {
        const swatch = document.createElement('i');
        swatch.dataset.ink = String(ink);
        swatch.title = ink
          ? `Bank ${bank}, color ${ink} — double-click to edit it`
          : 'Transparent (color 0 is never drawn on a sprite)';
        swatch.onclick = () => chooseColor(bank, ink);
        swatch.ondblclick = () => editColor(bank, ink);
        swatch.oncontextmenu = (e) => swatchMenu(e, bank, ink);
        row.append(swatch);
      }
      return row;
    }),
  );
}
function chooseColor(bank, ink) {
  dw.bank = bank;
  dw.ink = ink;
  if (dw.tool === 'eraser' || dw.tool === 'picker' || dw.tool === 'pan') dw.tool = 'pencil';
  render();
}
function syncSwatches() {
  const used = new Set();
  for (const f of drawing()?.frames ?? []) for (const v of f.pixels) if (v) used.add(pixelBank(v));
  swatches.querySelectorAll('.paletteGroup').forEach((row, bank) => {
    const palette = bankPalette(bank);
    row.querySelector('.dwBankName').textContent = palette ? palette.name : 'empty';
    row.classList.toggle('dwEmptyBank', !palette);
    row.classList.toggle('usedBank', used.has(bank));
    row.querySelectorAll('i').forEach((swatch, ink) => {
      swatch.style.background = ink ? css565(bankColor(bank, ink)) : StudioShell.TRANSPARENT_ZERO;
      swatch.classList.toggle('chosenColor', bank === dw.bank && ink === dw.ink);
    });
  });
  syncHoverBanks();
}
/**
 * Outlines the palette the tile under the pointer uses (a sprite shows one
 * tile in one palette, so a tile with two shows both, and is flagged red on
 * the canvas) and the color of the pixel under it.
 */
function syncHoverBanks() {
  const cell = hoveredCell(),
    banks = new Set(cell?.banks ?? []),
    v = dw.hover && drawing() ? pixelAt(drawing(), frame(), dw.hover.x, dw.hover.y) : 0;
  swatches.querySelectorAll('.paletteGroup').forEach((row, bank) => {
    row.classList.toggle('hoverBank', banks.has(bank));
    row
      .querySelectorAll('i')
      .forEach((swatch, ink) =>
        swatch.classList.toggle('hoverColor', !!v && pixelBank(v) === bank && pixelInk(v) === ink),
      );
  });
}

// ===== rails =====
function setTool(name) {
  dw.tool = name;
  dw.shape = null;
  if (name !== 'select') dw.selection = null;
  render();
}
const toolId = (t) => 'dw' + t.name[0].toUpperCase() + t.name.slice(1) + 'Tool';
function buildRails() {
  const libraryPanel = host.querySelector('.dwLibrary');
  const libraryToggle = StudioShell.panelToggle(
    libraryPanel,
    'dwLibraryToggle',
    'Drawings',
    'drawing',
    'dwLeft',
  );
  const action = (id, label, icon, fn) =>
    Object.assign(StudioShell.iconButton(id, label, icon), { onclick: fn });
  const rail = StudioShell.toolRail('dwRail', 'Drawing tools');
  host.prepend(rail);
  StudioShell.railLayout(
    rail,
    [
      [libraryToggle],
      TOOLS.map((t) =>
        Object.assign(StudioShell.iconButton(toolId(t), t.label, t.name), {
          onclick: () => setTool(t.name),
        }),
      ),
    ],
    [
      action('dwCopy', 'Copy the selected pixels (Ctrl/Cmd+C)', 'copy', copySelection),
      action('dwPaste', 'Paste pixels (Ctrl/Cmd+V)', 'paste', pastePixels),
      ...StudioShell.historyButtons('dw'),
    ],
  );
  // The right rail opens one panel at a time, as the other editors do.
  const panels = [
    ['dwColorsPanel', 'dwColorsToggle', 'Colors — click to draw, double-click to edit', 'palette'],
    ['dwLayersPanel', 'dwLayersToggle', 'Opacity — drawing, pose and reference', 'layers'],
    ['dwAnimPanel', 'dwAnimToggle', 'Animation preview — play frames in any order', 'animation'],
    ['dwRefPanel', 'dwRefToggle', 'Reference image', 'reference'],
    ['dwSizePanel', 'dwSizeToggle', 'Size and tile lines', 'resize'],
    ['dwNudgePanel', 'dwNudgeToggle', 'Move this frame', 'nudge'],
    ['dwTilesPanel', 'dwTilesToggle', 'Tiles — how many, and which are reused', 'report'],
    [
      'dwSpritePanel',
      'dwSpriteToggle',
      'Sprite — origin, collision boxes and animations for the game',
      'hitbox',
    ],
  ].map(([panel, id, label, icon]) =>
    StudioShell.panelToggle($(panel), id, label, icon, 'dwRight', true),
  );
  const side = StudioShell.toolRail('dwSideRail', 'Drawing', 'right');
  host.append(side);
  StudioShell.railLayout(side, [
    panels,
    [
      action(
        'dwFlipH',
        'Flip left-right (Shift+H) — the selection, or the whole frame',
        'flipH',
        () => flipSelection('x'),
      ),
      action(
        'dwFlipV',
        'Flip top-bottom (Shift+V) — the selection, or the whole frame',
        'flipV',
        () => flipSelection('y'),
      ),
      action(
        'dwRotate',
        'Rotate 90° clockwise (Shift+R) — the selection, or a square frame',
        'rotate',
        rotateSelection,
      ),
    ],
    [action('dwClearSelection', 'Delete the selected pixels (Delete)', 'delete', deleteSelection)],
  ]);
  for (const id of [
    'dwLayersPanel',
    'dwAnimPanel',
    'dwRefPanel',
    'dwSizePanel',
    'dwNudgePanel',
    'dwTilesPanel',
  ])
    $(id).hidden = true;
  $('dwColorsPanel').hidden = false;
  libraryPanel.hidden = false;
}

// ===== layers =====
/** Builds the Art / Pose switch and the pose depths in the top bar. */
function buildLayerBar() {
  const bar = $('dwLayerBar');
  const button = (id, text, title, fn) =>
    Object.assign(document.createElement('button'), { id, textContent: text, title, onclick: fn });
  bar.append(
    button('dwLayerArt', 'Art', 'Draw the art (P switches)', () => setLayer('art')),
    button('dwLayerPose', 'Pose', 'Sketch the pose: front, center and back (P switches)', () =>
      setLayer('pose'),
    ),
  );
  const depths = $('dwPoseDepths');
  for (const [i, depth] of POSE_DEPTHS.entries()) {
    const chip = button(
      'dwPose' + depth.name,
      depth.name,
      `${depth.name} (${i + 1}) — ${['the near side', 'the body and head', 'the far side'][i]}`,
      () => {
        dw.pose = depth.value;
        render();
      },
    );
    chip.style.setProperty('--pose', depth.color);
    chip.className = 'dwPoseChip';
    depths.append(chip);
  }
}
function setLayer(layer) {
  dw.layer = layer;
  if (dw.tool === 'pan') dw.tool = 'pencil';
  render();
}
function syncLayerBar() {
  $('dwLayerArt').classList.toggle('on', dw.layer === 'art');
  $('dwLayerPose').classList.toggle('on', dw.layer === 'pose');
  $('dwPoseDepths').hidden = dw.layer !== 'pose';
  for (const depth of POSE_DEPTHS)
    $('dwPose' + depth.name).classList.toggle('on', depth.value === dw.pose);
}

// ===== frames =====
const frameAction = (id, label, icon, fn) =>
  Object.assign(StudioShell.iconButton(id, label, icon), { onclick: fn });
function buildFrameBar() {
  $('dwFrameActions').append(
    frameAction('dwAddFrame', 'New blank frame after this one', 'newItem', () => addFrame(false)),
    frameAction('dwDuplicateFrame', 'Duplicate this frame (Ctrl/Cmd+D)', 'duplicate', () =>
      addFrame(true),
    ),
    frameAction('dwFrameEarlier', 'Move this frame earlier', 'earlier', () => moveFrame(-1)),
    frameAction('dwFrameLater', 'Move this frame later', 'later', () => moveFrame(1)),
    frameAction('dwDeleteFrame', 'Delete this frame', 'delete', deleteFrame),
  );
}
function addFrame(copy) {
  const d = drawing();
  if (!d) return;
  if (d.frames.length >= MAX_FRAMES) {
    setStatus(`A drawing holds at most ${MAX_FRAMES} frames.`);
    return;
  }
  edit(copy ? 'Duplicate a frame' : 'New frame', () => {
    d.frames.splice(
      dw.frame + 1,
      0,
      copy ? structuredClone(d.frames[dw.frame]) : blankFrame(d.width, d.height),
    );
    dw.frame++;
  });
}
function moveFrame(dir) {
  const d = drawing(),
    to = dw.frame + dir;
  if (!d || to < 0 || to >= d.frames.length) return;
  edit('Move a frame', () => {
    const [f] = d.frames.splice(dw.frame, 1);
    d.frames.splice(to, 0, f);
    dw.frame = to;
  });
}
function deleteFrame() {
  const d = drawing();
  if (!d || d.frames.length < 2) {
    setStatus('A drawing keeps at least one frame.');
    return;
  }
  edit('Delete a frame', () => {
    d.frames.splice(dw.frame, 1);
    dw.frame = Math.min(dw.frame, d.frames.length - 1);
  });
}
function chooseFrame(i) {
  dw.frame = i;
  render();
}
function renderFrames() {
  const d = drawing(),
    list = $('dwFrames');
  if (list.children.length !== d.frames.length)
    list.replaceChildren(
      ...d.frames.map((_, i) => {
        const item = document.createElement('div');
        item.className = 'dwFrame';
        item.setAttribute('role', 'option');
        item.onclick = () => chooseFrame(i);
        const label = document.createElement('span');
        label.textContent = String(i + 1);
        item.append(document.createElement('canvas'), label);
        return item;
      }),
    );
  const scale = clamp(Math.floor(56 / Math.max(d.width, d.height)), 1, 4);
  [...list.children].forEach((item, i) => {
    item.classList.toggle('on', i === dw.frame);
    /** @type {HTMLElement} */ (item).title = d.frames[i].name
      ? `${i + 1}: ${d.frames[i].name}`
      : `Frame ${i + 1}`;
    item.setAttribute('aria-selected', String(i === dw.frame));
    const c = /** @type {HTMLCanvasElement} */ (item.querySelector('canvas'));
    c.width = d.width;
    c.height = d.height;
    c.style.width = d.width * scale + 'px';
    c.style.height = d.height * scale + 'px';
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, d.width, d.height);
    paintPixels(ctx, d, d.frames[i], 1);
    if (dw.showPose || dw.layer === 'pose') paintPose(ctx, d, d.frames[i], 1, 0.6);
  });
}

// ===== properties =====
function bindProps() {
  const number = (id, apply) =>
    ($(id).onchange = () => {
      const d = drawing();
      if (d) apply(d, Math.round(Number(/** @type {HTMLInputElement} */ ($(id)).value) || 0));
    });
  number('dwWidth', (d, v) => {
    v = clamp(v, 1, MAX_WIDTH / 8) * 8;
    if (v !== d.width) edit('Resize a drawing', () => resizeDrawing(d, v, d.height));
    else render();
  });
  number('dwHeight', (d, v) => {
    v = clamp(v, 1, MAX_HEIGHT / 8) * 8;
    if (v !== d.height) edit('Resize a drawing', () => resizeDrawing(d, d.width, v));
    else render();
  });
  number('dwGridX', (d, v) => edit('Move the tile lines', () => (d.gridX = clamp(v, 0, 7))));
  number('dwGridY', (d, v) => edit('Move the tile lines', () => (d.gridY = clamp(v, 0, 7))));
  for (const { id, label, dx, dy } of [
    { id: 'dwNudgeLeft', label: '←', dx: -1, dy: 0 },
    { id: 'dwNudgeRight', label: '→', dx: 1, dy: 0 },
    { id: 'dwNudgeUp', label: '↑', dx: 0, dy: -1 },
    { id: 'dwNudgeDown', label: '↓', dx: 0, dy: 1 },
  ]) {
    const b = document.createElement('button');
    b.id = id;
    b.textContent = label;
    b.title = 'Move this frame one pixel (Shift+arrow key)';
    b.onclick = () => nudge(dx, dy);
    $('dwNudge').append(b);
  }
  buildViewTools();
}
/** The view toggles, the popovers and help, as icons in the top bar. */
const VIEW_TOGGLES = [
  ['dwShowGrid', 'showGrid', 'grid', 'Tile lines (#)'],
  [
    'dwShowTints',
    'showTints',
    'reuse',
    'Reuse marks (T) — green = the same tile elsewhere, blue ⇄ = a mirrored copy',
  ],
  ['dwShowReference', 'showReference', 'reference', "This frame's reference image"],
  ['dwShowPose', 'showPose', 'pose', 'The pose sketch over the art'],
];
function buildViewTools() {
  const bar = $('dwViewTools');
  for (const [id, key, icon, label] of VIEW_TOGGLES)
    bar.append(
      Object.assign(StudioShell.iconButton(id, label, icon), {
        onclick: () => {
          dw[key] = !dw[key];
          render();
        },
      }),
    );
  for (const [id, name, label] of [
    ['dwPasteOptions', 'paste', 'Paste options'],
    ['dwDisplaySettings', 'settings', 'Display settings'],
  ]) {
    const details = /** @type {HTMLDetailsElement} */ ($(id));
    StudioShell.setIcon(details.querySelector('summary'), name, label);
    details.addEventListener('toggle', () => {
      if (details.open)
        for (const other of ['dwPasteOptions', 'dwDisplaySettings'])
          if (other !== id) /** @type {HTMLDetailsElement} */ ($(other)).open = false;
    });
  }
  bar.append($('dwPasteOptions'), $('dwDisplaySettings'), StudioShell.helpButton());
  const opaque = /** @type {HTMLInputElement} */ ($('dwPasteOpaque'));
  opaque.onchange = () => (dw.pasteOpaque = opaque.checked);
  const zero = /** @type {HTMLSelectElement} */ ($('dwZeroMode')),
    bg = /** @type {HTMLInputElement} */ ($('dwBackground'));
  zero.onchange = () => {
    dw.zeroAsColor = zero.value === 'color';
    render();
  };
  bg.oninput = () => {
    dw.background = bg.value;
    render();
  };
  // The fill tools' options: shown while a tool that uses them is active.
  const options = $('dwToolOptions');
  const glyphs = {
    filled:
      '<rect x="3" y="3" width="20" height="20"/><path d="M5 5h16v16z" fill="currentColor" stroke="none"/>',
    solid: '<rect x="4" y="4" width="18" height="18" fill="currentColor"/>',
    checker:
      '<rect x="4" y="4" width="18" height="18"/><path d="M4 4h6v6H4zM16 4h6v6h-6zM10 10h6v6h-6zM4 16h6v6H4zM16 16h6v6h-6z" fill="currentColor" stroke="none"/>',
    stripes:
      '<rect x="4" y="4" width="18" height="18"/><path d="M4 7h18M4 13h18M4 19h18" stroke-width="3"/>',
  };
  const filled = document.createElement('button');
  filled.id = 'dwFilled';
  StudioShell.setIcon(filled, glyphs.filled, 'Filled rectangles and ellipses');
  filled.onclick = () => {
    dw.filled = !dw.filled;
    render();
  };
  options.append(filled);
  for (const [name, label] of [
    ['solid', 'Solid fill'],
    ['checker', 'Checkerboard fill'],
    ['stripes', 'Horizontal stripe fill'],
  ]) {
    const b = document.createElement('button');
    b.id = 'dwPattern_' + name;
    StudioShell.setIcon(b, glyphs[name], label);
    b.onclick = () => {
      dw.pattern = name;
      render();
    };
    options.append(b);
  }
}
function syncViewTools() {
  for (const [id, key] of VIEW_TOGGLES) {
    $(id).classList.toggle('on', !!dw[key]);
    $(id).setAttribute('aria-pressed', String(!!dw[key]));
  }
  const shapes = ['rectangle', 'ellipse'].includes(dw.tool);
  $('dwToolOptions').hidden = !shapes && dw.tool !== 'fill';
  $('dwFilled').hidden = !shapes;
  $('dwFilled').classList.toggle('on', dw.filled);
  for (const name of ['solid', 'checker', 'stripes']) {
    const b = $('dwPattern_' + name);
    b.classList.toggle('on', dw.pattern === name);
    /** @type {HTMLButtonElement} */ (b).disabled = shapes && !dw.filled;
  }
}
function nudge(dx, dy) {
  const d = drawing();
  if (d) edit('Move a frame', () => shiftFrame(d, frame(), dx, dy));
}
// ===== the tile bank =====
// The tileset this drawing packs into (domain/tilepack.js): a bank some
// drawings already fill, a blank one, or a new one. Hand-drawn tilesets are
// not offered, since packing would clear their tiles.
const NEW_BANK = '+new';
function syncBank() {
  const d = drawing(),
    select = /** @type {HTMLSelectElement} */ ($('dwTileset'));
  select.replaceChildren(
    new Option('Not packed', ''),
    ...tilesets
      .filter((t) => packable(t) || t.id === d.tileset)
      .map((t) => new Option(t.name, t.id)),
    new Option('New tile bank…', NEW_BANK),
  );
  select.value = d.tileset ?? '';
  // Packing every bank takes a moment: only while the panel shows.
  if (d.tileset && !$('dwTilesPanel').hidden) syncPackedTilesets();
  const result = d.tileset && packResults.get(d.tileset),
    t = tilesets.find((x) => x.id === d.tileset);
  $('dwBankNote').textContent = !t
    ? 'Not cut into tiles. Choose a bank to pack it with other drawings.'
    : result?.errors.length
      ? result.errors.join(' ')
      : result
        ? `${t.name}: ${result.used - 1} of 255 tiles used by ${bankDrawings(t.id).length} drawings.` +
          (d.tileBlock
            ? ` This one's frames are tiles ${d.tileBlock} to ${d.tileBlock + blockTiles(d) - 1}, ${blockTiles(d) / d.frames.length} a frame.`
            : '') +
          ' See them in Tile banks.'
        : '';
  const on = /** @type {HTMLInputElement} */ ($('dwBlockOn'));
  on.checked = !!d.tileBlock;
  on.disabled = !t;
  $('dwBlockBody').hidden = !d.tileBlock;
  const from = /** @type {HTMLInputElement} */ ($('dwBlockFrom'));
  if (document.activeElement !== from) from.value = String(d.tileBlock ?? 1);
}
/** The tiles a drawing's frames take in blocks. */
const blockTiles = (d) => d.frames.length * gridCells(d).length;
/** Where a new block starts: past the other blocks in the same bank. */
const freeBlockStart = (d) =>
  bankDrawings(d.tileset)
    .filter((o) => o !== d && o.tileBlock)
    .reduce((at, o) => Math.max(at, o.tileBlock + blockTiles(o)), 1);
function bindBank() {
  const select = /** @type {HTMLSelectElement} */ ($('dwTileset'));
  select.onchange = () => {
    const d = drawing();
    if (!d) return;
    const value = select.value;
    edit(
      value ? 'Choose a tile bank' : 'Stop packing a drawing',
      () => {
        if (value === NEW_BANK) {
          const t = newTileset(newId(), freshName(tilesets, 'bank'));
          tilesets.push(t);
          d.tileset = t.id;
        } else if (value) d.tileset = value;
        else {
          delete d.tileset;
          delete d.tileBlock;
        }
        syncPackedTilesets();
      },
      ['drawings', 'tilesets'],
    );
  };
  const on = /** @type {HTMLInputElement} */ ($('dwBlockOn'));
  on.onchange = () => {
    const d = drawing();
    if (!d?.tileset) return;
    edit(
      on.checked ? 'Put frames in blocks of tiles' : 'Let frames share tiles',
      () => {
        if (on.checked) d.tileBlock = freeBlockStart(d);
        else delete d.tileBlock;
        syncPackedTilesets();
      },
      ['drawings', 'tilesets'],
    );
  };
  const from = /** @type {HTMLInputElement} */ ($('dwBlockFrom'));
  from.onchange = () => {
    const d = drawing();
    if (!d?.tileBlock) return;
    const v = clamp(Math.round(Number(from.value) || 1), 1, 255);
    if (v === d.tileBlock) return syncBank();
    edit(
      'Move a block of tiles',
      () => {
        d.tileBlock = v;
        syncPackedTilesets();
      },
      ['drawings', 'tilesets'],
    );
  };
}
/** Opens drawing `id` at frame `f` (from Tile banks). */
export function openDrawing(id, f = 0) {
  const i = drawings.findIndex((d) => d.id === id);
  if (i < 0) return;
  dw.index = i;
  dw.frame = f;
  dw.selection = null;
  render();
}

function syncProps() {
  const d = drawing(),
    set = (id, v) => {
      const input = /** @type {HTMLInputElement} */ ($(id));
      if (document.activeElement !== input) input.value = String(v);
    };
  set('dwWidth', Math.ceil(d.width / 8));
  set('dwHeight', Math.ceil(d.height / 8));
  $('dwSizePixels').textContent = `${d.width} × ${d.height} pixels`;
  set('dwGridX', d.gridX ?? 0);
  set('dwGridY', d.gridY ?? 0);
  syncViewTools();
  syncBank();
  const t = reportTotals(dw.report, dw.frame);
  $('dwReport').replaceChildren(
    ...[
      `<b>${t.tiles}</b> different tiles in the whole drawing (mirrored copies count once).`,
      `This frame: <b>${t.cells}</b> tiles with ink, <b>${t.unique}</b> of them used nowhere else.`,
      t.mixed ? `<b>${t.mixed}</b> tiles mix palette banks: one sprite has one bank.` : '',
    ]
      .filter(Boolean)
      .map((html) => Object.assign(document.createElement('p'), { innerHTML: html })),
  );
}

// ===== drawing the canvas =====
/** Paints a frame's pixels at `scale` screen pixels per art pixel. */
function paintPixels(ctx, d, f, scale, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  const colors = new Map();
  for (let y = 0; y < d.height; y++)
    for (let x = 0; x < d.width; x++) {
      const v = f.pixels[y * d.width + x];
      if (!v) continue;
      let c = colors.get(v);
      if (!c) colors.set(v, (c = css565(bankColor(pixelBank(v), pixelInk(v)))));
      ctx.fillStyle = c;
      ctx.fillRect(x * scale, y * scale, scale, scale);
    }
  ctx.restore();
}
/** Paints a frame's pose sketch, each depth in its color. */
function paintPose(ctx, d, f, scale, alpha) {
  if (!f.pose) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  const colors = Object.fromEntries(POSE_DEPTHS.map((p) => [p.value, p.color]));
  for (let y = 0; y < d.height; y++)
    for (let x = 0; x < d.width; x++) {
      const v = f.pose[y * d.width + x];
      if (!v) continue;
      ctx.fillStyle = colors[v];
      ctx.fillRect(x * scale, y * scale, scale, scale);
    }
  ctx.restore();
}
/** The pixels a line or rectangle drag covers. */
function shapePoints(s) {
  if (s.kind === 'line') return lineBetween(s.from, s.to);
  let to = s.to;
  if (s.square) {
    // Shift: a square or a circle, as wide as the drag's longer side.
    const side = Math.max(Math.abs(to[0] - s.from[0]), Math.abs(to[1] - s.from[1]));
    to = [
      s.from[0] + Math.sign(to[0] - s.from[0] || 1) * side,
      s.from[1] + Math.sign(to[1] - s.from[1] || 1) * side,
    ];
  }
  return shapePixels(s.kind, s.from, to, s.filled).filter(
    ([x, y]) => !s.filled || s.erase || patternAt(dw.pattern, x, y),
  );
}
/** The report's cell under the hovered pixel, in the current frame. */
function hoveredCell() {
  if (!dw.hover || !dw.report) return null;
  return (
    dw.report.frames[dw.frame]?.find(
      (c) => dw.hover.x >= c.x && dw.hover.x < c.x + 8 && dw.hover.y >= c.y && dw.hover.y < c.y + 8,
    ) ?? null
  );
}
function draw() {
  const d = drawing(),
    f = frame(),
    z = dw.zoom;
  canvas.style.width = d.width * z + 'px';
  canvas.style.height = d.height * z + 'px';
  const { ctx, w, h } = StudioShell.sizedContext(canvas);
  // Transparent pixels show as a checkerboard, two art pixels a square.
  if (dw.zeroAsColor) {
    ctx.fillStyle = dw.background;
    ctx.fillRect(0, 0, w, h);
  } else {
    const sq = Math.max(4, z * 2);
    for (let y = 0; y < h; y += sq)
      for (let x = 0; x < w; x += sq) {
        // Mid greys: a near-black outline and white both stand out on them.
        ctx.fillStyle = ((x + y) / sq) % 2 ? '#5d626e' : '#50545f';
        ctx.fillRect(x, y, sq, sq);
      }
  }
  paintReference(ctx, z);
  const cells = dw.report.frames[dw.frame] ?? [];
  const tints = dw.showTints
    ? cells.flatMap((c) => {
        const reuse = cellReuse(dw.report, c);
        return reuse === 'unique'
          ? []
          : [{ c, color: reuse === 'repeat' ? '70,220,120' : '80,150,255' }];
      })
    : [];
  const posing = dw.layer === 'pose';
  // The Opacity panel sets how strongly each shows; lower the drawing to
  // sketch a pose over it.
  paintPixels(ctx, d, f, z, dw.artOpacity);
  if (posing || dw.showPose) paintPose(ctx, d, f, z, dw.poseOpacity);
  if (dw.shape) {
    ctx.fillStyle = dw.shape.erase
      ? 'rgba(0,0,0,0.6)'
      : posing
        ? POSE_DEPTHS.find((p) => p.value === dw.pose).color
        : css565(bankColor(dw.bank, dw.ink));
    for (const [x, y] of shapePoints(dw.shape)) ctx.fillRect(x * z, y * z, z, z);
  }
  // A small corner tab marks a reused tile without hiding the art: "=" for
  // the same tile elsewhere, "⇄" for a mirrored copy.
  const tab = Math.max(10, Math.min(16, z * 2));
  ctx.font = `bold ${Math.round(tab * 0.8)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const { c, color } of tints) {
    const x = c.x * z + 1,
      y = c.y * z + 1;
    ctx.fillStyle = `rgba(${color},0.95)`;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + tab * 1.4, y);
    ctx.lineTo(x, y + tab * 1.4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#000';
    ctx.fillText(color === '70,220,120' ? '=' : '⇄', x + tab * 0.4, y + tab * 0.4);
  }
  // A faint pixel grid once pixels are big enough to aim at.
  if (z >= 12) {
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 1; x < d.width; x++) (ctx.moveTo(x * z + 0.5, 0), ctx.lineTo(x * z + 0.5, h));
    for (let y = 1; y < d.height; y++) (ctx.moveTo(0, y * z + 0.5), ctx.lineTo(w, y * z + 0.5));
    ctx.stroke();
  }
  if (dw.showGrid) {
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = d.gridX ?? 0; x <= d.width; x += 8)
      (ctx.moveTo(x * z + 0.5, 0), ctx.lineTo(x * z + 0.5, h));
    for (let y = d.gridY ?? 0; y <= d.height; y += 8)
      (ctx.moveTo(0, y * z + 0.5), ctx.lineTo(w, y * z + 0.5));
    ctx.stroke();
  }
  for (const c of cells)
    if (c.banks.length > 1) StudioShell.dashedRect(ctx, c.x * z, c.y * z, 8 * z, 8 * z, '#ff5050');
  // Hovering a tile outlines every place this frame uses it.
  const hovered = posing ? null : hoveredCell();
  if (hovered)
    for (const c of cells)
      if (c.tile === hovered.tile)
        StudioShell.dashedRect(ctx, c.x * z, c.y * z, 8 * z, 8 * z, '#ffd23f', '#000');
  if (dw.drag?.block) {
    const { block, at } = dw.drag;
    for (let by = 0; by < block.height; by++)
      for (let bx = 0; bx < block.width; bx++) {
        const v = block.data[by * block.width + bx];
        if (!v) continue;
        ctx.fillStyle =
          dw.layer === 'pose'
            ? POSE_DEPTHS.find((p) => p.value === v).color
            : css565(bankColor(pixelBank(v), pixelInk(v)));
        ctx.fillRect((at.x + bx) * z, (at.y + by) * z, z, z);
      }
  }
  drawSpriteOverlay(ctx, d, z, dw.frame);
  if (dw.selection) {
    const r = dw.selection;
    StudioShell.dashedRect(ctx, r.x * z, r.y * z, r.width * z, r.height * z, '#fff', '#000');
  }
  if (dw.hover && !['pan', 'select', 'move'].includes(dw.tool)) {
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.strokeRect(dw.hover.x * z + 0.5, dw.hover.y * z + 0.5, z - 1, z - 1);
  }
}
function syncStatus() {
  const d = drawing(),
    name = d.frames[dw.frame].name,
    parts = [
      `${d.width} × ${d.height} px`,
      `frame ${dw.frame + 1} of ${d.frames.length}${name ? ` (${name})` : ''}`,
    ];
  const t = reportTotals(dw.report, dw.frame);
  parts.push(`${t.tiles} tiles in the drawing`);
  if (dw.hover) {
    parts.push(`(${dw.hover.x}, ${dw.hover.y})`);
    const c = hoveredCell();
    if (c) {
      const uses = dw.report.tiles[c.tile],
        frames = [...new Set(uses.map((u) => u.frame + 1))];
      parts.push(
        uses.length > 1
          ? `this tile is used ${uses.length}× (frames ${frames.join(', ')})`
          : 'this tile is used only here',
      );
    }
  }
  $('dwStatus').textContent = parts.join(' · ');
}

// ===== rendering =====
// The drawing's size, tile bank and whether it is a sprite, as labelled
// buttons beside its name: each opens the panel that changes it, so none of
// them hides behind an icon.
function syncFacts(d) {
  const bank = tilesets.find((t) => t.id === d.tileset);
  const fact = (text, title, toggle, warn = false) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dwFact' + (warn ? ' dwFactWarn' : '');
    b.textContent = text;
    b.title = title;
    b.onclick = () => {
      const t = $(toggle);
      if (t.getAttribute('aria-expanded') !== 'true') t.click();
    };
    return b;
  };
  $('dwFacts').replaceChildren(
    fact(`${d.width} × ${d.height}`, 'Size and tile lines', 'dwSizeToggle'),
    fact(
      bank ? `${bank.name} bank` : 'Not packed',
      'The tile bank it packs into',
      'dwTilesToggle',
      !bank,
    ),
    fact(
      d.sprite ? 'Sprite' : 'Not a sprite',
      'Use it as a sprite: origin, boxes and animations',
      'dwSpriteToggle',
    ),
  );
}

function render() {
  if (!workspace.shown()) return;
  dw.index = clampIndex(drawings, dw.index);
  const d = drawing();
  $('dwEmpty').hidden = !!d;
  $('dwWork').hidden = !d;
  StudioShell.emptyEditor(host, !d);
  library.render();
  /** @type {HTMLButtonElement} */ ($('dwNew')).disabled = !canAdd(drawings);
  /** @type {HTMLButtonElement} */ ($('dwDuplicate')).disabled = /** @type {HTMLButtonElement} */ (
    $('dwDelete')
  ).disabled = !d;
  for (const t of TOOLS) $(toolId(t)).classList.toggle('on', t.name === dw.tool);
  syncLayerBar();
  if (drawing()) syncReferencePanel();
  syncSwatches();
  if (!d) {
    $('dwStatus').textContent = '';
    return;
  }
  dw.frame = clamp(dw.frame, 0, d.frames.length - 1);
  dw.report = tileReport(d);
  $('dwTitle').textContent = d.name;
  syncFacts(d);
  // A drawing opens fitted to the window; coming back to one keeps its zoom.
  if (d.id !== dw.fittedId && stage.clientWidth) {
    dw.fittedId = d.id;
    fit();
    return;
  }
  dw.zoomControls.sync();
  syncProps();
  renderFrames();
  draw();
  syncColorEditor();
  syncOpacity();
  drawPreview();
  syncSpritePanel();
  syncStatus();
}
function fit() {
  const d = drawing();
  if (!d) return;
  dw.zoom = StudioShell.fitZoom(
    stage.clientWidth - 48,
    stage.clientHeight - 48,
    d.width,
    d.height,
    1,
    32,
  );
  render();
}

// ===== reference images =====
// A frame can show a reference image under its art: a photo, or one frame of
// an animated GIF, to draw over. Images are decoded once into bitmaps, one
// per GIF frame.
const decoded = new Map();
const imageById = (id) => referenceImages.find((i) => i.id === id);
const bytesOf = (image) => Uint8Array.from(atob(image.data), (c) => c.charCodeAt(0));
/** The image's frames as bitmaps, decoding it the first time; null while that runs. */
function bitmaps(image) {
  if (!decoded.has(image.id)) {
    decoded.set(image.id, null);
    decodeImage(image)
      .then((frames) => {
        decoded.set(image.id, frames);
        render();
      })
      .catch((e) => {
        decoded.set(image.id, []);
        setStatus(`Could not read ${image.name}: ${e.message}`);
      });
  }
  return decoded.get(image.id);
}
async function decodeImage(image) {
  const bytes = bytesOf(image),
    Decoder = /** @type {any} */ (window).ImageDecoder;
  if (Decoder && (image.mime === 'image/gif' || image.mime === 'image/webp')) {
    const decoder = new Decoder({ data: bytes, type: image.mime });
    await decoder.tracks.ready;
    const count = decoder.tracks.selectedTrack.frameCount,
      frames = [];
    for (let i = 0; i < count; i++) {
      const { image: frame } = await decoder.decode({ frameIndex: i });
      frames.push(await createImageBitmap(frame));
      frame.close();
    }
    decoder.close();
    return frames;
  }
  return [await createImageBitmap(new Blob([bytes], { type: image.mime }))];
}
const MIMES = ['image/png', 'image/gif', 'image/jpeg', 'image/webp'];
/** Adds a picture as this frame's reference, fitted to the drawing at half opacity. */
async function importReference(blob, name) {
  const d = drawing();
  if (!d) return;
  if (!MIMES.includes(blob.type)) {
    setStatus('Use a PNG, GIF, JPEG or WebP image.');
    return;
  }
  if (blob.size > 8 * 1024 * 1024) {
    setStatus('Use an image smaller than 8 MB.');
    return;
  }
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
  const image = { id: newId(), name: name || 'Reference', mime: blob.type, data };
  const frames = await decodeImage(image);
  if (!frames.length) return;
  decoded.set(image.id, frames);
  const scale = Math.min(d.width / frames[0].width, d.height / frames[0].height);
  edit(
    'Add a reference image',
    () => {
      referenceImages.push(image);
      frame().reference = {
        image: image.id,
        frame: 0,
        x: (d.width - frames[0].width * scale) / 2,
        y: d.height - frames[0].height * scale,
        scale,
        opacity: 0.5,
      };
    },
    ['references', 'drawings'],
  );
  dw.showReference = true;
  setStatus(
    frames.length > 1
      ? `Added ${image.name}: ${frames.length} frames. Pick one per frame, or spread them over the next frames.`
      : `Added ${image.name} as this frame's reference.`,
  );
}
/** Reads an image from the system clipboard; false when it holds none. */
async function pasteReference() {
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => MIMES.includes(t));
      if (type) {
        await importReference(await item.getType(type), 'Pasted image');
        return true;
      }
    }
  } catch {
    // No access to the clipboard, or nothing there.
  }
  return false;
}
const reference = () => frame()?.reference;
/** Changes this frame's reference as one undo step, or within a step already taken. */
function changeReference(label, fn) {
  const r = reference();
  if (r) edit(label, () => fn(frame().reference));
}
function buildReferencePanel() {
  const picker = /** @type {HTMLInputElement} */ ($('dwRefFile'));
  picker.onchange = () => {
    const file = picker.files?.[0];
    picker.value = '';
    if (file) void importReference(file, file.name);
  };
  $('dwRefImport').onclick = () => picker.click();
  // An image already in the project can go on this frame too.
  const use = /** @type {HTMLSelectElement} */ ($('dwRefUse'));
  use.onchange = () => {
    const image = imageById(use.value),
      d = drawing();
    if (!image || !d) return;
    const r = reference(),
      first = bitmaps(image)?.[0];
    edit('Use a reference image', () => {
      frame().reference = r
        ? { ...r, image: image.id, frame: 0 }
        : {
            image: image.id,
            frame: 0,
            x: 0,
            y: 0,
            scale: first ? Math.min(d.width / first.width, d.height / first.height) : 1,
            opacity: 0.5,
          };
    });
  };
  $('dwRefPaste').onclick = async () => {
    if (!(await pasteReference())) setStatus('The clipboard holds no image. Copy one first.');
  };
  $('dwRefRemove').onclick = () =>
    changeReference('Remove the reference', () => delete frame().reference);
  $('dwRefPrev').onclick = () => stepReferenceFrame(-1);
  $('dwRefNext').onclick = () => stepReferenceFrame(1);
  $('dwRefSpread').onclick = spreadReference;
  $('dwRefFit').onclick = () => {
    const r = reference(),
      img = r && bitmaps(imageById(r.image))?.[0],
      d = drawing();
    if (!img) return;
    changeReference('Fit the reference', (ref) => {
      ref.scale = Math.min(d.width / img.width, d.height / img.height);
      ref.x = (d.width - img.width * ref.scale) / 2;
      ref.y = d.height - img.height * ref.scale;
    });
  };
  // Sliders change live; the step is taken when the drag starts.
  for (const { id, key, read } of [
    { id: 'dwRefOpacity', key: 'opacity', read: (v) => v / 100 },
    { id: 'dwRefScale', key: 'scale', read: (v) => 2 ** (v / 20) },
  ]) {
    const input = /** @type {HTMLInputElement} */ ($(id));
    input.addEventListener('pointerdown', () => reference() && checkpoint('Change the reference'));
    input.oninput = () => {
      const r = reference();
      if (!r) return;
      if (key === 'scale') {
        // Scale around the image's center, so it stays where it was.
        const img = bitmaps(imageById(r.image))?.[r.frame] ?? bitmaps(imageById(r.image))?.[0],
          next = read(Number(input.value));
        if (img) {
          r.x += (img.width * (r.scale - next)) / 2;
          r.y += (img.height * (r.scale - next)) / 2;
        }
        r.scale = next;
      } else r[key] = read(Number(input.value));
      markDirty();
      draw();
    };
  }
  // Dropping an image file on the canvas makes it this frame's reference.
  stage.addEventListener('dragover', (e) => {
    if (drawing() && e.dataTransfer?.types.includes('Files')) e.preventDefault();
  });
  stage.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (!file || !drawing()) return;
    e.preventDefault();
    void importReference(file, file.name);
  });
}
/** Shows the GIF's previous or next frame in this drawing frame. */
function stepReferenceFrame(dir) {
  const r = reference(),
    count = r ? (bitmaps(imageById(r.image))?.length ?? 1) : 1;
  if (!r || count < 2) return;
  changeReference('Change the reference frame', (ref) => {
    ref.frame = (ref.frame + dir + count) % count;
  });
}
/**
 * Gives each following drawing frame this reference, in the same place and
 * size, showing the GIF's next frame each time.
 */
function spreadReference() {
  const r = reference(),
    d = drawing(),
    count = r ? (bitmaps(imageById(r.image))?.length ?? 1) : 0;
  if (!r || count < 2) {
    setStatus('Spreading needs an animated GIF reference on this frame.');
    return;
  }
  const n = Math.min(d.frames.length - 1 - dw.frame, count - 1);
  if (n < 1) {
    setStatus('There are no frames after this one. Add some first.');
    return;
  }
  edit('Spread the reference', () => {
    for (let k = 1; k <= n; k++)
      d.frames[dw.frame + k].reference = { ...r, frame: (r.frame + k) % count };
  });
  setStatus(`Frames ${dw.frame + 2} to ${dw.frame + 1 + n} now show the GIF's next frames.`);
}
function syncReferencePanel() {
  const r = reference(),
    image = r && imageById(r.image),
    frames = image ? bitmaps(image) : null;
  $('dwRefControls').hidden = !r;
  /** @type {HTMLButtonElement} */ ($('dwRefRemove')).disabled = !r;
  const use = /** @type {HTMLSelectElement} */ ($('dwRefUse'));
  $('dwRefUseRow').hidden = !referenceImages.length;
  use.replaceChildren(
    new Option(r ? '' : 'Choose an image…', '', !r, !r),
    ...referenceImages.map((i) => new Option(i.name, i.id, false, i.id === r?.image)),
  );
  if (!r) {
    $('dwRefName').textContent = 'No reference on this frame.';
    return;
  }
  $('dwRefName').textContent = image?.name ?? '';
  const count = frames?.length ?? 1;
  $('dwRefFrameRow').hidden = count < 2;
  $('dwRefFrame').textContent = `${r.frame + 1} / ${count}`;
  const set = (id, v) => {
    const input = /** @type {HTMLInputElement} */ ($(id));
    if (document.activeElement !== input) input.value = String(v);
  };
  set('dwRefOpacity', Math.round(r.opacity * 100));
  $('dwRefOpacityOut').textContent = Math.round(r.opacity * 100) + '%';
  set('dwRefScale', Math.round(20 * Math.log2(r.scale)));
}
/** Draws this frame's reference image, if it has one and it is decoded. */
function paintReference(ctx, z) {
  const r = reference();
  if (!r || !dw.showReference) return;
  const image = imageById(r.image),
    frames = image && bitmaps(image),
    bmp = frames?.[r.frame] ?? frames?.[0];
  if (!bmp) return;
  ctx.save();
  ctx.globalAlpha = r.opacity;
  ctx.imageSmoothingEnabled = r.scale < 1;
  ctx.drawImage(bmp, r.x * z, r.y * z, bmp.width * r.scale * z, bmp.height * r.scale * z);
  ctx.restore();
}

// ===== selection =====
const CLIP = 'drawingPixels';
/** The selection, or the whole frame when nothing is selected. */
const selectedRect = () =>
  dw.selection ?? { x: 0, y: 0, width: drawing().width, height: drawing().height };
function copySelection() {
  if (!drawing() || !dw.selection) {
    setStatus('Select some pixels first (S).');
    return;
  }
  StudioShell.clipboard.set(CLIP, copyBlock(drawing(), target(), dw.selection));
  setStatus(`Copied ${dw.selection.width} × ${dw.selection.height} pixels.`);
}
function cutSelection() {
  if (!drawing() || !dw.selection) return;
  copySelection();
  edit('Cut pixels', () => clearRect(drawing(), target(), dw.selection));
}
function deleteSelection() {
  if (!drawing() || !dw.selection) {
    setStatus('Select some pixels first (S).');
    return;
  }
  edit('Delete pixels', () => clearRect(drawing(), target(), dw.selection));
}
/**
 * Pastes at the selection's corner, or the top-left of the drawing, and
 * selects what was pasted, so a drag moves it into place.
 */
function pastePixels() {
  const d = drawing(),
    block = StudioShell.clipboard.get(CLIP);
  if (!d) return;
  if (!block) {
    // An image copied from a browser or another app becomes the reference.
    void pasteReference().then((pasted) => pasted || setStatus('Copy some pixels first.'));
    return;
  }
  const x = dw.selection?.x ?? 0,
    y = dw.selection?.y ?? 0;
  edit('Paste pixels', () => placeBlock(d, target(), block, x, y, dw.pasteOpaque));
  dw.tool = 'select';
  dw.selection = clipRect(d, { x, y, width: block.width, height: block.height });
  render();
}
/** Mirrors the selection, or the whole frame, in place. */
function flipSelection(axis) {
  const d = drawing();
  if (!d) return;
  const r = selectedRect();
  edit(axis === 'x' ? 'Flip left-right' : 'Flip top-bottom', () => {
    const block = flipBlock(copyBlock(d, target(), r), axis);
    clearRect(d, target(), r);
    placeBlock(d, target(), block, r.x, r.y);
  });
}
/** Turns the selection, or a square frame, a quarter clockwise. */
function rotateSelection() {
  const d = drawing();
  if (!d) return;
  const r = selectedRect();
  if (r.x + r.height > d.width || r.y + r.width > d.height) {
    setStatus(
      dw.selection
        ? 'The turned selection would not fit. Move it away from the edge first.'
        : 'Only a square frame can turn as a whole. Select the part to turn.',
    );
    return;
  }
  edit('Rotate', () => {
    const block = rotateBlock(copyBlock(d, target(), r));
    clearRect(d, target(), r);
    placeBlock(d, target(), block, r.x, r.y);
    if (dw.selection) dw.selection = { ...r, width: block.width, height: block.height };
  });
}
/** Moves the selected pixels by (dx, dy), as one step. */
function moveSelection(dx, dy) {
  const d = drawing(),
    r = dw.selection;
  if (!d || !r) return;
  edit('Move pixels', () => {
    const block = copyBlock(d, target(), r);
    clearRect(d, target(), r);
    placeBlock(d, target(), block, r.x + dx, r.y + dy);
  });
  dw.selection = { ...r, x: r.x + dx, y: r.y + dy };
  render();
}
const inSelection = (p) =>
  !!dw.selection &&
  p.x >= dw.selection.x &&
  p.y >= dw.selection.y &&
  p.x < dw.selection.x + dw.selection.width &&
  p.y < dw.selection.y + dw.selection.height;
function selectDown(e, p) {
  if (inSelection(p)) {
    // Lift the pixels; they follow the pointer until it lets go.
    const d = drawing(),
      r = dw.selection;
    checkpoint(e.altKey ? 'Copy pixels' : 'Move pixels');
    const block = copyBlock(d, target(), r);
    if (!e.altKey) clearRect(d, target(), r);
    dw.drag = { start: [p.x, p.y], block, origin: { x: r.x, y: r.y }, at: { x: r.x, y: r.y } };
  } else {
    dw.selection = null;
    dw.drag = { from: [p.x, p.y] };
  }
  render();
}
function selectMove(p) {
  const drag = dw.drag;
  if (drag.from) {
    const [x0, y0] = drag.from;
    dw.selection = clipRect(drawing(), {
      x: Math.min(x0, p.x),
      y: Math.min(y0, p.y),
      width: Math.abs(p.x - x0) + 1,
      height: Math.abs(p.y - y0) + 1,
    });
  } else {
    drag.at = { x: drag.origin.x + p.x - drag.start[0], y: drag.origin.y + p.y - drag.start[1] };
    dw.selection = { ...dw.selection, x: drag.at.x, y: drag.at.y };
  }
}
function selectUp() {
  const drag = dw.drag;
  dw.drag = null;
  if (drag.block) {
    placeBlock(drawing(), target(), drag.block, drag.at.x, drag.at.y);
    markDirty();
  }
  render();
}

// ===== pointer =====
function pixelOf(e) {
  const r = canvas.getBoundingClientRect();
  return {
    x: Math.floor((e.clientX - r.left) / dw.zoom),
    y: Math.floor((e.clientY - r.top) / dw.zoom),
  };
}
function pick(p) {
  if (dw.layer === 'pose') {
    const v = pixelAt(drawing(), target(), p.x, p.y);
    if (v) dw.pose = v;
    return;
  }
  const v = pixelAt(drawing(), frame(), p.x, p.y);
  if (v) {
    dw.bank = pixelBank(v);
    dw.ink = pixelInk(v);
  } else dw.ink = 0;
  setStatus(v ? `Picked bank ${dw.bank}, color ${dw.ink}.` : 'Picked transparent.');
}
/** Sets pixels without recording a step: the step was taken when the stroke began. */
function paint(points, erase) {
  const d = drawing(),
    f = target(),
    v = erase ? 0 : dw.layer === 'pose' ? dw.pose : pixelValue(dw.bank, dw.ink);
  for (const [x, y] of points) setPixel(d, f, x, y, v);
  markDirty();
}
function pointerDown(e) {
  if (e.button !== 0 && e.button !== 2) return;
  const d = drawing();
  if (!d || dw.tool === 'pan') return;
  e.preventDefault();
  canvas.focus();
  const p = pixelOf(e),
    erase =
      e.button === 2 ||
      dw.tool === 'eraser' ||
      (dw.layer === 'art' && !dw.ink && dw.tool !== 'picker');
  if (dw.tool === 'move') {
    const r = reference();
    if (e.button !== 0 || !r) {
      if (!r) setStatus('This frame has no reference image. Import one in the Drawing panel.');
      return;
    }
    canvas.setPointerCapture(e.pointerId);
    checkpoint('Move the reference');
    dw.refDrag = { start: [e.clientX, e.clientY], from: { x: r.x, y: r.y } };
    return;
  }
  if (dw.tool === 'select') {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    selectDown(e, p);
    return;
  }
  if (dw.tool === 'picker' || e.altKey) {
    pick(p);
    render();
    return;
  }
  if (dw.tool === 'fill') {
    if (p.x < 0 || p.y < 0 || p.x >= d.width || p.y >= d.height) return;
    edit('Fill', () =>
      paint(
        fillPixels(d, target(), [p.x, p.y]).filter(
          ([x, y]) => erase || patternAt(dw.pattern, x, y),
        ),
        erase,
      ),
    );
    return;
  }
  canvas.setPointerCapture(e.pointerId);
  if (dw.tool === 'line' || dw.tool === 'rectangle' || dw.tool === 'ellipse') {
    dw.shape = {
      kind: dw.tool,
      from: [p.x, p.y],
      to: [p.x, p.y],
      erase,
      filled: dw.filled,
      square: e.shiftKey,
    };
    render();
    return;
  }
  checkpoint(erase ? 'Erase' : 'Draw');
  dw.erase = erase;
  dw.last = [p.x, p.y];
  paint([dw.last], erase);
  render();
}
function pointerMove(e) {
  if (!drawing()) return;
  const p = pixelOf(e),
    d = drawing();
  const inside = p.x >= 0 && p.y >= 0 && p.x < d.width && p.y < d.height;
  dw.hover = inside ? p : null;
  if (dw.refDrag && reference()) {
    const r = reference();
    r.x = dw.refDrag.from.x + (e.clientX - dw.refDrag.start[0]) / dw.zoom;
    r.y = dw.refDrag.from.y + (e.clientY - dw.refDrag.start[1]) / dw.zoom;
    markDirty();
  } else if (dw.drag) selectMove(p);
  else if (dw.shape) {
    dw.shape.to = [p.x, p.y];
    dw.shape.square = e.shiftKey;
  } else if (dw.last) {
    paint(lineBetween(dw.last, [p.x, p.y]), dw.erase);
    dw.last = [p.x, p.y];
    dw.report = tileReport(d);
    renderFrames();
  }
  draw();
  syncStatus();
  syncHoverBanks();
}
function pointerUp() {
  if (dw.refDrag) {
    dw.refDrag = null;
    render();
    return;
  }
  if (dw.drag) {
    selectUp();
    return;
  }
  if (dw.shape) {
    const s = dw.shape;
    dw.shape = null;
    edit({ line: 'Line', rectangle: 'Rectangle', ellipse: 'Ellipse' }[s.kind], () =>
      paint(shapePoints(s), s.erase),
    );
    return;
  }
  if (dw.last) {
    dw.last = null;
    render();
  }
}
canvas.addEventListener('pointerdown', pointerDown);
canvas.addEventListener('pointermove', pointerMove);
canvas.addEventListener('pointerup', pointerUp);
canvas.addEventListener('pointercancel', pointerUp);
canvas.addEventListener('pointerleave', () => {
  if (dw.last || dw.shape || dw.drag || dw.refDrag) return;
  dw.hover = null;
  if (drawing()) {
    draw();
    syncStatus();
    syncHoverBanks();
  }
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// ===== keys =====
StudioShell.viewKeys('drawings', (e, k) => {
  if (!drawing()) return;
  if (k.mod) {
    const commands = {
      d: () => addFrame(true),
      a: () => {
        dw.tool = 'select';
        dw.selection = { x: 0, y: 0, width: drawing().width, height: drawing().height };
        render();
      },
      c: copySelection,
      x: cutSelection,
      v: pastePixels,
    };
    if (commands[k.key] && !e.shiftKey) {
      k.handled();
      commands[k.key]();
    }
    return;
  }
  if (e.shiftKey && k.key === 'r') {
    k.handled();
    rotateSelection();
    return;
  }
  if (e.shiftKey && (k.key === 'h' || k.key === 'v')) {
    k.handled();
    flipSelection(k.key === 'h' ? 'x' : 'y');
    return;
  }
  if (k.key === 'escape' && dw.selection) {
    k.handled();
    dw.selection = null;
    render();
    return;
  }
  if ((k.key === 'delete' || k.key === 'backspace') && dw.selection) {
    k.handled();
    deleteSelection();
    return;
  }
  const tool = TOOLS.find((t) => t.key === k.key);
  if (tool && !e.altKey) {
    k.handled();
    setTool(tool.name);
    return;
  }
  const arrows = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };
  if (arrows[k.key] && e.shiftKey) {
    k.handled();
    nudge(...arrows[k.key]);
    return;
  }
  if (arrows[k.key] && dw.selection) {
    k.handled();
    moveSelection(...arrows[k.key]);
    return;
  }
  if (k.key === ',' || k.key === '.') {
    k.handled();
    chooseFrame(clamp(dw.frame + (k.key === ',' ? -1 : 1), 0, drawing().frames.length - 1));
    return;
  }
  if (k.key === 'p') {
    k.handled();
    setLayer(dw.layer === 'art' ? 'pose' : 'art');
    return;
  }
  if (dw.layer === 'pose' && ['1', '2', '3'].includes(k.key)) {
    k.handled();
    dw.pose = POSE_DEPTHS[Number(k.key) - 1].value;
    render();
    return;
  }
  const flags = { '#': 'showGrid', t: 'showTints' };
  if (flags[k.key]) {
    k.handled();
    dw[flags[k.key]] = !dw[flags[k.key]];
    render();
  }
});

// ===== color editing =====
// As in the tileset editor: double-click a swatch (or right-click it, Edit
// color…) to change it with the system color picker. The change is one undo
// step and recolors the palette everywhere it is used.
const colorEditable = (bank, ink) => ink > 0 && !!bankPalette(bank);
let colorEdit = { bank: 0, ink: 1 };
function editColor(bank, ink) {
  if (!colorEditable(bank, ink)) return;
  colorEdit = { bank, ink };
  const input = /** @type {HTMLInputElement} */ ($('dwBankColor'));
  input.value = css565ToInput(bankColor(bank, ink));
  input.click();
}
function copyColor() {
  if (!dw.ink) return;
  StudioShell.clipboard.set('color', bankColor(dw.bank, dw.ink));
  setStatus('Color copied. Choose another swatch, then Paste color.');
  render();
}
function pasteColor() {
  if (!colorEditable(dw.bank, dw.ink) || !StudioShell.clipboard.has('color')) return;
  const value = StudioShell.clipboard.get('color');
  edit('Paste a color', () => setBankColor(dw.bank, dw.ink, value), ['palettes']);
}
function swatchMenu(e, bank, ink) {
  e.preventDefault();
  chooseColor(bank, ink);
  StudioShell.contextMenu(e.clientX, e.clientY, [
    { label: 'Copy color', disabled: ink === 0, run: copyColor },
    {
      label: 'Paste color',
      disabled: !colorEditable(bank, ink) || !StudioShell.clipboard.has('color'),
      run: pasteColor,
    },
    '-',
    { label: 'Edit color…', disabled: !colorEditable(bank, ink), run: () => editColor(bank, ink) },
  ]);
}
function buildColorEditor() {
  const actions = document.createElement('div');
  actions.className = 'colorClipboard';
  for (const [id, name, label, fn] of /** @type {[string, string, string, () => void][]} */ ([
    ['dwCopyColor', 'copy', 'Copy selected color', copyColor],
    ['dwPasteColor', 'paste', 'Paste color into selected swatch', pasteColor],
  ])) {
    const button = document.createElement('button');
    button.id = id;
    button.type = 'button';
    StudioShell.setIcon(button, name, label);
    button.onclick = fn;
    actions.append(button);
  }
  const note = document.createElement('span');
  note.textContent = 'Copy / paste color';
  actions.append(note);
  host.querySelector('#dwColorsPanel .paletteDockHead').append(actions);
  const input = /** @type {HTMLInputElement} */ ($('dwBankColor'));
  input.onchange = () => {
    const { bank, ink } = colorEdit;
    if (colorEditable(bank, ink))
      edit('Change a color', () => setBankColor(bank, ink, inputTo565(input.value)), ['palettes']);
  };
}
function syncColorEditor() {
  /** @type {HTMLButtonElement} */ ($('dwCopyColor')).disabled = !dw.ink;
  /** @type {HTMLButtonElement} */ ($('dwPasteColor')).disabled =
    !colorEditable(dw.bank, dw.ink) || !StudioShell.clipboard.has('color');
}

// ===== opacity =====
// The drawing and the pose sketch are view settings; the reference image's
// opacity is saved on its frame (its slider is wired in the reference panel).
/** @type {[string, 'artOpacity' | 'poseOpacity'][]} */
const OPACITY = [
  ['dwArtOpacity', 'artOpacity'],
  ['dwPoseOpacity', 'poseOpacity'],
];
function buildOpacity() {
  for (const [id, key] of OPACITY) {
    const input = /** @type {HTMLInputElement} */ ($(id));
    input.oninput = () => {
      dw[key] = Number(input.value) / 100;
      render();
    };
  }
}
function syncOpacity() {
  for (const [id, key] of OPACITY) {
    const input = /** @type {HTMLInputElement} */ ($(id));
    if (document.activeElement !== input) input.value = String(Math.round(dw[key] * 100));
    $(id + 'Out').textContent = Math.round(dw[key] * 100) + '%';
  }
  const r = reference();
  /** @type {HTMLInputElement} */ ($('dwRefOpacity')).disabled = !r;
  if (!r) $('dwRefOpacityOut').textContent = '';
  $('dwRefOpacityNote').hidden = !!r;
}

// ===== the animation preview =====
// Plays the frames in the order typed, as the frame bar numbers them: "2-9"
// is a range and "R2" is frame 2 mirrored. Each frame shows for some of the
// game's 60 Hz ticks. The order is remembered per drawing in this browser.
const SEQUENCE_KEY = 'clementina.studio.drawingSequence.';
function savedSequence(id) {
  try {
    return localStorage.getItem(SEQUENCE_KEY + id) ?? '';
  } catch {
    return '';
  }
}
function saveSequence(id, text) {
  try {
    if (text.trim()) localStorage.setItem(SEQUENCE_KEY + id, text);
    else localStorage.removeItem(SEQUENCE_KEY + id);
  } catch {
    // Storage can be off; the order then lasts until the drawing changes.
  }
}
/**
 * @param {string} text
 * @param {number} count
 * @returns {{ steps: { frame: number, mirror: boolean }[], error: string }}
 */
function parseSequence(text, count) {
  const tokens = text.split(/[\s,;]+/).filter(Boolean);
  if (!tokens.length)
    return {
      steps: Array.from({ length: count }, (_, frame) => ({ frame, mirror: false })),
      error: '',
    };
  const steps = [];
  for (const token of tokens) {
    const m = /^(r?)(\d+)(?:-(\d+))?$/i.exec(token);
    if (!m) return { steps: [], error: `"${token}" is not a frame number.` };
    const from = Number(m[2]),
      to = m[3] ? Number(m[3]) : from;
    for (const n of [from, to])
      if (n < 1 || n > count)
        return {
          steps: [],
          error: `There is no frame ${n}; this drawing has ${count} frame${count === 1 ? '' : 's'}.`,
        };
    const dir = to >= from ? 1 : -1;
    for (let n = from; ; n += dir) {
      steps.push({ frame: n - 1, mirror: !!m[1] });
      if (n === to) break;
    }
  }
  return { steps, error: '' };
}
const animPanel = () => $('dwAnimPanel');
const sequenceInput = () => /** @type {HTMLInputElement} */ ($('dwSequence'));
function drawPreview() {
  const d = drawing();
  if (!d || animPanel().hidden) {
    stopPreview();
    return;
  }
  if (dw.sequenceFor !== d.id) {
    stopPreview();
    dw.sequenceFor = d.id;
    sequenceInput().value = savedSequence(d.id);
  }
  const { steps, error } = parseSequence(sequenceInput().value, d.frames.length);
  if (error) stopPreview();
  const step = dw.playing
    ? steps[dw.playFrame % steps.length]
    : (steps[0] ?? { frame: dw.frame, mirror: false });
  const c = /** @type {HTMLCanvasElement} */ ($('dwPreviewCanvas')),
    scale = dw.previewScale;
  c.width = d.width * scale;
  c.height = d.height * scale;
  const ctx = c.getContext('2d');
  ctx.fillStyle = dw.zeroAsColor ? dw.background : '#000';
  ctx.fillRect(0, 0, c.width, c.height);
  if (step.mirror) {
    ctx.translate(c.width, 0);
    ctx.scale(-1, 1);
  }
  paintPixels(ctx, d, d.frames[step.frame], scale);
  $('dwPreviewScale')
    .querySelectorAll('button')
    .forEach((b) => b.classList.toggle('on', b.textContent === scale + '×'));
  const play = /** @type {HTMLButtonElement} */ ($('dwPlay'));
  play.textContent = dw.playing ? 'Stop' : 'Play';
  play.disabled = !!error;
  sequenceInput().classList.toggle('invalid', !!error);
  const shown = `frame ${step.frame + 1}${step.mirror ? ', mirrored' : ''}`;
  $('dwSequenceNote').textContent = error
    ? error
    : dw.playing
      ? `Step ${(dw.playFrame % steps.length) + 1} of ${steps.length}: ${shown}.`
      : `${steps.length} step${steps.length === 1 ? '' : 's'}. Showing ${shown}; press Play.`;
}
function stopPreview() {
  if (dw.playing) clearInterval(dw.playing);
  dw.playing = null;
  $('dwPlay').textContent = 'Play';
}
function startPreview() {
  const ticks = clamp(Number(/** @type {HTMLInputElement} */ ($('dwTicks')).value) || 6, 1, 60);
  dw.playFrame = 0;
  dw.playing = setInterval(
    () => {
      dw.playFrame++;
      if (!drawing() || host.hidden) stopPreview();
      drawPreview();
    },
    (ticks * 1000) / 60,
  );
}
function buildPreview() {
  $('dwPlay').onclick = () => {
    if (dw.playing) stopPreview();
    else startPreview();
    drawPreview();
  };
  for (const scale of [1, 2, 3, 4, 6]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = scale + '×';
    b.title = `Show the preview ${scale} times its real size`;
    b.onclick = () => {
      dw.previewScale = scale;
      drawPreview();
    };
    $('dwPreviewScale').append(b);
  }
  // Opening the panel shows the first step; closing it stops the playing.
  new MutationObserver(drawPreview).observe(animPanel(), { attributeFilter: ['hidden'] });
  sequenceInput().oninput = () => {
    const d = drawing();
    if (d) saveSequence(d.id, sequenceInput().value);
    dw.playFrame = 0;
    drawPreview();
  };
  $('dwTicks').onchange = () => {
    if (!dw.playing) return;
    stopPreview();
    startPreview();
  };
}

// ===== wiring =====
buildSwatches();
buildColorEditor();
buildOpacity();
buildPreview();
buildSpritePanel({ drawing, frame: () => dw.frame, edit, paint: paintPixels });
new MutationObserver(() => syncSpritePanel()).observe($('dwSpritePanel'), {
  attributeFilter: ['hidden'],
});
buildLayerBar();
buildReferencePanel();
buildRails();
buildFrameBar();
bindProps();
bindBank();
dw.zoomControls = StudioShell.canvasZoom({
  view: 'drawings',
  prefix: 'dw',
  min: 1,
  max: 32,
  get: () => dw.zoom,
  scrolled: {
    stage,
    content: canvas,
    apply: (z) => {
      dw.zoom = z;
      render();
    },
  },
  fit,
  wheel: stage,
});
host.querySelector('.dwTop .studioBarStart').after(dw.zoomControls.group);
StudioShell.stagePan({
  view: 'drawings',
  stage,
  cursor: canvas,
  panTool: () => dw.tool === 'pan',
  state: dw,
});
document.addEventListener('studiohistory', () => {
  dw.index = clampIndex(drawings, dw.index);
  dw.shape = null;
  dw.last = null;
  dw.drag = null;
  dw.refDrag = null;
  const d = drawing();
  if (dw.selection && d) dw.selection = clipRect(d, dw.selection);
});
StudioShell.editActions('drawings', { copy: copySelection, cut: cutSelection, paste: pastePixels });
new ResizeObserver(() => {
  if (!host.hidden) render();
}).observe(stage);
export { render as renderDrawings };
render();
