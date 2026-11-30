// The studio's frame: the config picker, project commands, the application
// menu and view switching. The editors attach to it.
import { toggleAssist } from './assist/drawer.js';
import { runAssistTool } from './assist/tools.js';
import { $, editingText } from './dom.js';
import { ProjectHistory } from './history.js';
import {
  newProject,
  redrawAll,
  resetBuilderFolder,
  restoreStudioProject,
  setBuilderFolder,
  showView,
} from './lifecycle.js';
import {
  activeConfigId,
  clearProject,
  currentView,
  loadDefaultPalettes,
  loadProject,
  paletteConfigs,
  setActiveConfigId,
  setCurrentView,
  setFrameIndex,
  setPlaying,
  studioProject,
  syncPackedTilesets,
} from './state.js';
import {
  dirty,
  markDirty,
  setDirty,
  setDirtyLabel,
  setNameFromFile,
  setProjectFile,
  setStatus,
} from './status.js';
import { StudioShell } from './studio-shell.js';

// The editors redraw themselves; the config picker is the core's own.
redrawAll.after(() => {
  renderConfigPicker();
});

// ===== active config picker =====
// Switching config is a constant part of drawing, not a setting, so it lives in
// the header where every view can reach it.
export function renderConfigPicker() {
  const picker = $('configPicker');
  picker.replaceChildren(
    ...paletteConfigs.map((c) => new Option(c.name, c.id, false, c.id === activeConfigId)),
  );
  picker.disabled = paletteConfigs.length < 2;
  $('configPickerWrap').title =
    paletteConfigs.length < 2
      ? 'Add more configs in Palettes to switch between them'
      : 'Preview only — it does not change what a project exports';
}
$('configPicker').onchange = () => {
  setActiveConfigId($('configPicker').value);
  redrawAll();
};

// ===== project =====
newProject.after(() => {
  window.studio?.newProject();
  resetBuilderFolder();
  clearProject();
  ProjectHistory.clear();
  loadDefaultPalettes();
  $('nameInput').value = 'tiles';
  setProjectFile(null);
  setDirty(false);
  setDirtyLabel();
  redrawAll();
  setStatus('New project — create your first tileset.');
});
restoreStudioProject.after((p, name = 'Recovered project') => {
  resetBuilderFolder();
  loadProject(p);
  ProjectHistory.clear();
  setNameFromFile(name);
  setDirty(false);
  setDirtyLabel();
  redrawAll();
});
export async function studioAction(action) {
  try {
    await action();
  } catch (e) {
    alert(e.message);
    setStatus(e.message);
  }
}
// Ask before any editor resets, so Cancel keeps everything as it was.
$('newBtn').onclick = () => {
  if (dirty && !confirm('Discard unsaved changes?')) return;
  newProject();
};
$('nativeOpen').onclick = () =>
  studioAction(async () => {
    if (dirty && !confirm('Discard unsaved changes?')) return;
    const file = await window.studio.open();
    if (!file) return;
    restoreStudioProject(file.project, file.name);
    await window.studio.opened(file.path, file.kind);
    if (file.kind === 'portable') setBuilderFolder(file.root);
    restoreUi();
    setStatus('Opened ' + file.name);
  });
export async function nativeSave(saveAs) {
  const snapshot = studioProject();
  const name = await window.studio.save(snapshot, saveAs);
  if (name) {
    if (saveAs) resetBuilderFolder();
    setProjectFile(name);
    setDirty(JSON.stringify(snapshot) !== JSON.stringify(studioProject()));
    setDirtyLabel();
    setStatus('Saved ' + name);
  }
}
$('nativeSave').onclick = () => studioAction(() => nativeSave(false));
$('nativeSaveAs').onclick = () => studioAction(() => nativeSave(true));
if (!window.studio)
  for (const id of ['nativeOpen', 'nativeSave', 'nativeSaveAs']) $(id).disabled = true;
// The application menu owns the project and zoom shortcuts, so they work even
// while a field has focus, and forwards them here. Zoom goes to whichever
// canvas the current view shows; views without one ignore it.
const projectCommands = {
  newProject: 'newBtn',
  open: 'nativeOpen',
  save: 'nativeSave',
  saveAs: 'nativeSaveAs',
};
function runCommand(command) {
  if (projectCommands[command]) {
    $(projectCommands[command]).click();
    return;
  }
  if (command === 'shortcuts') {
    StudioShell.showShortcuts();
    return;
  }
  if (command.startsWith('view:')) {
    if (!document.querySelector('dialog[open]')) showView(command.slice(5));
    return;
  }
  if (command === 'assist') {
    toggleAssist();
    return;
  }
  if (command === 'undo' || command === 'redo') {
    if (editingText()) document.execCommand(command);
    else if (!document.querySelector('dialog[open]')) ProjectHistory[command]();
    return;
  }
  if (!document.querySelector('dialog[open]')) StudioShell.canvasCommand(currentView, command);
}
window.studio?.onCommand?.(runCommand);
// The main process asks for the project to keep a recovery snapshot and to
// guard closing, restores a recovered project and reports recovery errors.
const pageRequests = {
  snapshot: () => ({ dirty, project: studioProject() }),
  projectJson: () => JSON.stringify(studioProject()),
  recover: (project) => {
    restoreStudioProject(project);
    markDirty();
  },
  reopen: (file) => {
    restoreStudioProject(file.project, file.name);
    if (file.kind === 'portable') setBuilderFolder(file.root);
    restoreUi();
    setStatus('Reopened ' + file.name);
  },
  status: (text) => setStatus(text),
  // An agent's tool call, through Studio's MCP server.
  assistTool: (request) => runAssistTool(request),
};
window.studio?.onRequest?.((name, arg) => pageRequests[name](arg));

// ===== files changed on disk =====
// An agent, the CLI or another editor wrote the open project's files. Studio
// offers to read them again rather than keep, and later save, its older copy.
function showDiskChanged(files) {
  const named =
    files.slice(0, 3).join(', ') + (files.length > 3 ? ` and ${files.length - 3} more` : '');
  $('diskChangedText').textContent =
    `${named} changed on disk.` +
    (dirty ? ' Reloading discards your unsaved changes.' : ' Reload to see the new version.');
  $('diskChanged').hidden = false;
}
$('diskDismiss').onclick = () => ($('diskChanged').hidden = true);
$('diskReload').onclick = () =>
  studioAction(async () => {
    const file = await window.studio.reload();
    $('diskChanged').hidden = true;
    if (!file) return;
    restoreStudioProject(file.project, file.name);
    if (file.kind === 'portable') setBuilderFolder(file.root);
    setStatus('Reloaded ' + file.name + ' from disk');
  });
window.studio?.onProjectChanged?.(showDiskChanged);
newProject.after(() => ($('diskChanged').hidden = true));

// ===== where the user was =====
// The open view and, per project, the bank config previewing it, so a
// reopened project looks the way it did. Kept in this browser profile only;
// losing it costs nothing.
const UI_KEY = 'studio.ui';
let projectName = '';
function readUi() {
  try {
    return JSON.parse(localStorage.getItem(UI_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
}
function writeUi(change) {
  try {
    const ui = readUi();
    change(ui);
    localStorage.setItem(UI_KEY, JSON.stringify(ui));
  } catch {
    // Only a convenience.
  }
}
restoreStudioProject.after((_p, name = '') => (projectName = name));
newProject.after(() => (projectName = ''));
/** Shows the view and config the user last had for this project. */
function restoreUi() {
  const ui = readUi(),
    config = ui.configs?.[projectName];
  if (config && paletteConfigs.some((c) => c.id === config)) {
    setActiveConfigId(config);
    redrawAll();
  }
  if (ui.view && document.querySelector(`[data-view="${ui.view}"]`)) showView(ui.view);
}
function rememberConfig() {
  if (projectName)
    writeUi((ui) => {
      ui.configs = { ...ui.configs, [projectName]: activeConfigId };
    });
}
$('configPicker').addEventListener('change', rememberConfig);

// ===== views =====
// Tiles and the sprites made from drawings are packed again before any view
// shows, so a drawing's new tiles, shapes and animations are there at once.
showView.before(() => syncPackedTilesets());
showView.after((view) => {
  writeUi((ui) => (ui.view = view));
  StudioShell.selectView(view);
  setCurrentView(view);
  setPlaying(false);
  setFrameIndex(0);
  window.scrollTo(0, 0);
  renderConfigPicker();
  // A control the switch hid would keep focus until the next frame and
  // swallow keys meant for the new view.
  const focused = /** @type {HTMLElement} */ (document.activeElement);
  if (focused && focused !== document.body && !focused.checkVisibility()) focused.blur();
});
document
  .querySelectorAll('[data-view]')
  .forEach((button) => (button.onclick = () => showView(button.dataset.view)));

// ===== boot =====
// The editors attach to the shell and add to showView, so boot after them.
export function bootStudio() {
  newProject();
  const view = readUi().view;
  showView(view && document.querySelector(`[data-view="${view}"]`) ? view : 'drawings');
}
