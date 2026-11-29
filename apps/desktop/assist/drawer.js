// The Assist drawer: shows how to connect the user's agent to Studio's MCP
// server (always on while the project is open), locks shapes, and lists the
// agent's changes this session. Each change is already in the project as one
// undo step; a banner says what it was, with Undo. The drawer stays closed
// until the user opens it.
import { $ } from '../dom.js';
import { ProjectHistory } from '../history.js';
import { setIcon } from '../shell/icons.js';
import { newProject, redrawAll, restoreStudioProject } from '../lifecycle.js';
import { shapeIndex, shapes } from '../state.js';
import { setStatus } from '../status.js';
import { changes, locked, onChanges, setLocked } from './changes.js';

const studio = window.studio;

/** Opens or closes the drawer (View ▸ Assist, Ctrl/Cmd+Alt+A, or an editor's Assist button). */
export function toggleAssist(open = $('assistDrawer').hidden) {
  $('assistDrawer').hidden = !open;
  for (const b of buttons) {
    b.classList.toggle('on', open);
    b.setAttribute('aria-pressed', String(open));
  }
  if (open) {
    render();
    void syncAgent();
  }
}

// An Assist button at the end of the top bar of each editor Assist draws
// for: shapes, and animations' frames and guides.
const buttons = ['shapeEditor', 'animationEditor'].map((editor) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'assistButton';
  setIcon(b, 'assist', 'Assist: AI help with drawing (Ctrl/Cmd+Alt+A)', { size: 20 });
  b.setAttribute('aria-pressed', 'false');
  b.onclick = () => toggleAssist();
  document.querySelector(`#${editor} .studioBarEnd`)?.append(b);
  return b;
});
// And one with the project's file buttons at the end of the editor tabs, in
// every editor.
const navButton = document.createElement('button');
navButton.type = 'button';
navButton.id = 'assistNavButton';
navButton.className = 'assistNavButton';
setIcon(navButton, 'assist', 'Assist: AI help with drawing (Ctrl/Cmd+Alt+A)', { size: 24 });
navButton.setAttribute('aria-pressed', 'false');
navButton.onclick = () => toggleAssist();
document.querySelector('#workflowNav .navProject')?.append(navButton);
buttons.push(navButton);

$('assistClose').onclick = () => toggleAssist(false);
async function syncAgent() {
  if (studio?.assistAgentInfo) showAgent(await studio.assistAgentInfo());
}

function showAgent(info) {
  if (!info?.running) {
    $('assistAgentStatus').textContent = 'The MCP server could not start.';
    return;
  }
  $('assistAgentStatus').textContent =
    `Listening on ${info.url} for this computer only. ` +
    (info.lastCall
      ? `Last call ${new Date(info.lastCall).toLocaleTimeString()}.`
      : 'No agent has called yet.');
  $('assistAgentCommand').value =
    `claude mcp add --scope user --transport http clementina-studio ${info.url} --header "Authorization: Bearer ${info.token}"`;
}
$('assistCopyCommand').onclick = async () => {
  await navigator.clipboard.writeText($('assistAgentCommand').value);
  setStatus('Copied the command to add Studio to Claude Code.');
};
$('assistNewToken').onclick = async () => showAgent(await studio.assistNewToken());
$('assistLock').onchange = () => {
  const shape = shapes[shapeIndex];
  if (shape) setLocked(shape.id, $('assistLock').checked);
};
function showLock() {
  const shape = shapes[shapeIndex];
  $('assistShapeName').textContent = shape ? `Shape ${shape.name}` : 'No shape selected';
  $('assistLock').disabled = !shape;
  $('assistLock').checked = !!shape && locked.has(shape.id);
}

// ===== changes =====
// The drawer lists this session's changes by an agent, newest first; the
// banner shows the latest one with Undo, while that is still the last step.
function render() {
  if ($('assistDrawer').hidden) return;
  showLock();
  const list = $('assistChanges');
  list.replaceChildren();
  if (!changes.length) {
    const empty = document.createElement('p');
    empty.className = 'assistDim';
    empty.textContent =
      'Nothing yet. What your agent draws goes straight into the project, one undo step per change, and is listed here.';
    list.append(empty);
    return;
  }
  for (const c of changes) {
    const box = document.createElement('div');
    box.className = 'assistChange';
    const title = document.createElement('strong');
    title.textContent = c.summary;
    const done = document.createElement('span');
    done.className = 'assistDim';
    done.textContent = `${new Date(c.time).toLocaleTimeString()} · ${c.done}`;
    box.append(title, done);
    list.append(box);
  }
}

/** @type {{ summary: string, done: string, depth: number } | null} */
let shown = null;
const latestStep = () =>
  !!shown && ProjectHistory.depth() === shown.depth && !ProjectHistory.canRedo();
function showBanner(change) {
  shown = change;
  $('assistChangedText').textContent = `Assist: ${change.summary}`;
  $('assistChangedText').title = change.done;
  $('assistChanged').hidden = false;
  syncBanner();
}
function syncBanner() {
  if (!shown) return;
  // Undone by Ctrl/Cmd+Z, or replaced by a newer project: nothing to show.
  if (ProjectHistory.depth() < shown.depth) hideBanner();
  else $('assistChangedUndo').disabled = !latestStep();
}
function hideBanner() {
  shown = null;
  $('assistChanged').hidden = true;
}
$('assistChangedUndo').title = 'Take this change back (Ctrl/Cmd+Z)';
$('assistChangedUndo').onclick = () => {
  if (latestStep()) ProjectHistory.undo();
  hideBanner();
};
$('assistChangedOk').onclick = hideBanner;
document.addEventListener('studiohistorychange', syncBanner);
newProject.after(hideBanner);
restoreStudioProject.after(hideBanner);

onChanges((change) => {
  if (change) showBanner(change);
  render();
});
redrawAll.after(render);
