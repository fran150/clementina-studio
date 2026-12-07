// Background authoring. A background is a free-sized canvas of cells, each
// naming a tile, a palette bank, flips, priority, and which of two tilesets it
// reads (CHR_ALT). The six hardware BGMODE viewport sizes are a preview aid
// here, not a canvas limit — see docs/model.md and specs/video.json.
//
// The camera preview, the loaded window and visible screen over the canvas,
// lives in grid/background-camera.js.
import { clampIndex, copyAsset, newId, removeAt } from './domain/assets.js';
import { MAX_CELLS, clampDimension, newBackground, sizeFits } from './domain/backgrounds.js';
import { cropsContent, resizedCells } from './domain/cells.js';
import { FILE_NAME, canRename, freshName } from './domain/names.js';
import { $ } from './dom.js';
import { gridEditor } from './grid-editor.js';
import { backgroundCamera } from './grid/background-camera.js';
import { mapLayers } from './grid/map-layers.js';
import { ProjectHistory } from './history.js';
import { renderBackgrounds, showView } from './lifecycle.js';
import { backgrounds, shapes, tilesets } from './state.js';
import { setStatus } from './status.js';
import { StudioShell } from './studio-shell.js';

const host = $('backgroundEditor');
const workspace = StudioShell.defineEditor({
  view: 'backgrounds',
  host,
  render,
  status: $('bgStatus'),
  onHide: () => editor.clearHover(),
});

let backgroundIndex = 0;
const background = () => backgrounds[backgroundIndex];
// The loaded window and visible screen over the canvas.
const camera = backgroundCamera({ host, background, editor: () => editor, render: () => render() });
// The map layers (collision boxes, objects, regions) and stamps: see grid/map-layers.js.
const { edit: stampEdit } = ProjectHistory.editor({
  parts: ['stamps'],
  label: 'Edit the stamps',
  after: () => render(),
});
const layers = mapLayers({
  background,
  editor: () => editor,
  edit: (label, fn) => bgEdit(label, fn),
  editStamps: stampEdit,
  render: () => render(),
  backgrounds: () => backgrounds,
  shapes: () => shapes,
});
// Tools, tile picker, stamp, palette dock and rails: see grid-editor.js.
const editor = gridEditor({
  prefix: 'bg',
  view: 'backgrounds',
  host,
  historyKey: 'backgrounds',
  editLabel: 'Edit the background',
  railLabel: 'Background tools',
  asset: background,
  grid: background,
  render: () => render(),
  transparentZero: false,
  decorate: camera.decorate,
  busy: camera.busy,
  layout: () => layers.layout(),
  dragTools: layers.dragTools,
});
const { selection, edit: bgEdit, primaryTileset, altTileset } = editor;
document.addEventListener('studiohistory', () => {
  backgroundIndex = clampIndex(backgrounds, backgroundIndex);
  selection.revalidate();
});

// Opens another background with the camera reset and a fresh pick.
function chooseBackground(i) {
  backgroundIndex = i;
  camera.reset();
  layers.reset();
  editor.resetPick();
  render();
}
function renameBackground(i, name) {
  if (!canRename(backgrounds, i, name, FILE_NAME)) {
    setStatus('Use a unique filename: letters, digits, underscore or hyphen.');
    return false;
  }
  bgEdit('Rename a background', () => (backgrounds[i].name = name));
  return true;
}
// The background list and its New, Duplicate and Delete buttons. New needs a
// tileset to draw from.
const backgroundLibrary = StudioShell.assetLibrary({
  noun: 'background',
  plural: 'backgrounds',
  list: $('bgList'),
  items: () => backgrounds,
  index: () => backgroundIndex,
  choose: chooseBackground,
  rename: renameBackground,
  render,
  buttons: {
    rail: $('bgActions'),
    create: 'bgNewAction',
    duplicate: 'bgDuplicateAction',
    remove: 'bgDeleteAction',
    empty: 'bgEmptyNew',
  },
  ready: () => (tilesets.length ? null : 'Create a tileset first.'),
  create: (label) =>
    bgEdit(label, () => {
      backgrounds.push(
        newBackground(newId(), freshName(backgrounds, 'Background'), tilesets[0].id),
      );
      backgroundIndex = backgrounds.length - 1;
      camera.reset();
      editor.resetPlanes();
    }),
  copy: (item, label) =>
    bgEdit(label, () => {
      backgrounds.push(copyAsset(item, freshName(backgrounds, 'Background')));
      backgroundIndex = backgrounds.length - 1;
    }),
  remove: (item, label) =>
    bgEdit(label, () => {
      backgroundIndex = removeAt(backgrounds, backgroundIndex);
    }),
});
function renderBackgroundList() {
  backgroundLibrary.render();
}

function resizeBackground(newWidth, newHeight) {
  const a = background();
  if (!a) return;
  newWidth = clampDimension(newWidth);
  newHeight = clampDimension(newHeight);
  if (!sizeFits(newWidth, newHeight)) {
    setStatus(`That size holds too many cells — up to ${MAX_CELLS} total.`);
    render();
    return;
  }
  if (newWidth === a.width && newHeight === a.height) {
    render();
    return;
  }
  if (cropsContent(a, newWidth, newHeight))
    setStatus('Cropped the painted cells outside the new size. Ctrl/Cmd+Z brings them back.');
  selection.reset();
  bgEdit('Resize the background', () => {
    const cells = resizedCells(a, newWidth, newHeight);
    a.width = newWidth;
    a.height = newHeight;
    a.cells = cells;
  });
}
$('bgResize').onclick = () =>
  resizeBackground(Number($('bgWidth').value), Number($('bgHeight').value));

function render() {
  if (!workspace.shown()) return;
  backgroundIndex = clampIndex(backgrounds, backgroundIndex);
  const a = background();
  $('bgEmpty').hidden = !!a;
  StudioShell.emptyEditor(host, !a);
  $('bgEmptyMessage').textContent = !tilesets.length
    ? 'Create a tileset first. A background draws from two tilesets.'
    : 'No backgrounds yet. A background draws from two tilesets.';
  $('bgEmptyNew').hidden = !tilesets.length;
  $('bgCreateTileset').hidden = !!tilesets.length;
  $('bgWork').hidden = !a;
  renderBackgroundList();
  if (!a) {
    $('bgStatus').textContent = '';
    return;
  }
  $('bgTitle').textContent = a.name;
  $('bgWidth').value = a.width;
  $('bgHeight').value = a.height;
  camera.syncMode();
  editor.renderControls();
  camera.renderOverlayToggle();
  editor.paintCanvas();
  camera.layout();
  layers.layout();
  layers.renderPanel();
  editor.renderStamp();
  $('bgStatus').textContent =
    `${a.width} × ${a.height} tiles · ${a.cells.length} cells · primary ${primaryTileset()?.name ?? 'missing'} · alternate ${altTileset()?.name ?? 'missing'}`;
  editor.fitOnOpen();
}

$('bgCreateTileset').onclick = () => {
  showView('banks');
};
// Left rail: the panels to pick from, then the tools. Right rail: the
// selection's panel, then the flips and priority that the next stamp — or
// an active selection — takes.
const library = host.querySelector('.bgLibrary'),
  tileLibrary = host.querySelector('.bgTileLibrary'),
  stampLibrary = host.querySelector('.bgStampLibrary'),
  statusPanel = host.querySelector('.bgStatusPanel'),
  layersPanel = host.querySelector('.bgLayersPanel');
editor.buildRails({
  panels: [
    StudioShell.panelToggle(library, 'bgLibraryToggle', 'Backgrounds', 'background', 'bgLeft'),
    StudioShell.panelToggle(
      tileLibrary,
      'bgTileLibraryToggle',
      'Tilesets and tile picker',
      'tilePicker',
      'bgLeft',
      true,
    ),
    StudioShell.panelToggle(
      stampLibrary,
      'bgStampLibraryToggle',
      'Stamps',
      'stamp',
      'bgLeft',
      true,
    ),
  ],
  tools: [
    editor.toolButton(
      'Select (S) — drag over cells, then flip, set Priority or click a palette bank to edit them in place',
      'select',
      'select',
    ),
    editor.toolButton('Pencil (B)', 'pencil', 'pencil'),
    editor.toolButton('Eraser (E)', 'eraser', 'eraser'),
    editor.toolButton('Fill (G)', 'fill', 'fill'),
    editor.toolButton('Rectangle (R)', 'rectangle', 'rectangle'),
    editor.toolButton('Pick tile (I)', 'picker', 'picker'),
    editor.toolButton(
      'Stamp — click to place the stamp picked in Stamps, cells and collision boxes',
      'stamp',
      'stampTool',
    ),
    editor.toolButton(
      'Collision box — drag over cells; the box takes the hit type in Map layers',
      'hitbox',
      'boxTool',
    ),
    editor.toolButton(
      'Object — click the cell above where it stands; it takes the object type in Map layers',
      'mapObject',
      'objectTool',
    ),
    editor.toolButton(
      'Region — drag out a named rectangle: a room, camera bounds, a goal',
      'region',
      'regionTool',
    ),
    editor.toolButton(
      'Pan (H) — drag the canvas to scroll it; Space or the middle button pan with any other tool active',
      'pan',
      'pan',
    ),
  ],
  sidePanels: [
    StudioShell.panelToggle(
      layersPanel,
      'bgLayersToggle',
      'Map layers — collision boxes, objects and regions the game reads',
      'layers',
      'bgRight',
      true,
    ),
    StudioShell.panelToggle(
      statusPanel,
      'bgStatusToggle',
      'Status — loaded window and screen position',
      'camera',
      'bgRight',
      true,
    ),
  ],
});
library.hidden = true;
tileLibrary.hidden = true;
stampLibrary.hidden = true;
statusPanel.hidden = true;
layersPanel.hidden = true;
for (const id of [
  'bgLibraryToggle',
  'bgTileLibraryToggle',
  'bgStampLibraryToggle',
  'bgStatusToggle',
  'bgLayersToggle',
])
  $(id).setAttribute('aria-expanded', 'false');

renderBackgrounds.after(render);
render();
