// One undo history for the whole project — the project is the document, as
// in any editor — shared by every workspace, so Ctrl/Cmd+Z, the rails' Undo
// buttons and Edit ▸ Undo all mean the same thing. An entry snapshots only
// the parts of the project its edit touches, taken just before the edit, and
// is labeled with where the edit happened for the status message.
import { isField, editingText } from './dom.js';
import { redrawAll } from './lifecycle.js';
import { projectParts } from './state.js';
import { markDirty, setStatus } from './status.js';

const parts = projectParts;
const LIMIT = 100;
let undo = [],
  redo = [];
const capture = (names) =>
  JSON.stringify(Object.fromEntries(names.map((name) => [name, parts[name].get()])));
/**
 * Gives an Undo or Redo button (data-history="undo" or "redo") the step it
 * would take, in its tooltip, or disables it when there is none.
 */
export function syncHistoryButton(button) {
  const kind = button.dataset.history,
    entry = (kind === 'undo' ? undo : redo).at(-1),
    keys = kind === 'undo' ? 'Ctrl/Cmd+Z' : 'Ctrl/Cmd+Shift+Z';
  const title = entry
    ? `${kind === 'undo' ? 'Undo' : 'Redo'} ${entry.label} (${keys})`
    : `Nothing to ${kind} (${keys})`;
  button.title = title;
  button.setAttribute('aria-label', title);
  button.disabled = !entry;
}
// Every Undo and Redo button says which step it would take.
function changed() {
  document.querySelectorAll('[data-history]').forEach(syncHistoryButton);
  document.dispatchEvent(new Event('studiohistorychange'));
  publishMenu();
}
// Edit ▸ Undo and Redo name the step as well. While a text field has focus
// they are the field's own, so they go back to plain and enabled.
let published = '';
function publishMenu() {
  const text = editingText();
  const item = (verb, entry) =>
    text
      ? { label: verb, enabled: true }
      : { label: entry ? `${verb} ${entry.label}` : verb, enabled: !!entry };
  const menu = { undo: item('Undo', undo.at(-1)), redo: item('Redo', redo.at(-1)) },
    json = JSON.stringify(menu);
  if (json !== published) {
    published = json;
    window.studio?.historyMenu?.(menu);
  }
}
document.addEventListener('focusin', publishMenu);
// Focus has not landed anywhere yet during focusout.
document.addEventListener('focusout', () => setTimeout(publishMenu));
function step(from, to, verb) {
  const entry = from.pop();
  if (!entry) return;
  to.push({ ...entry, state: capture(entry.parts) });
  for (const [name, value] of Object.entries(JSON.parse(entry.state))) parts[name].set(value);
  // Editors clamp their indices and drop transient state, then everything
  // redraws: an edit in one asset shows up wherever it is used.
  document.dispatchEvent(new Event('studiohistory'));
  markDirty();
  redrawAll();
  setStatus(`${verb}: ${entry.label}.`);
  changed();
}
export const ProjectHistory = Object.freeze({
  /** Records the named parts of the project before an edit changes them. */
  checkpoint(names, label) {
    undo.push({ parts: names, label, state: capture(names) });
    if (undo.length > LIMIT) undo.shift();
    redo = [];
    changed();
  },
  undo: () => step(undo, redo, 'Undone'),
  redo: () => step(redo, undo, 'Redone'),
  canUndo: () => undo.length > 0,
  canRedo: () => redo.length > 0,
  /** How many steps Undo can take back. */
  depth: () => undo.length,
  /** The name of the step Undo would take back, if any. */
  lastLabel: () => undo.at(-1)?.label,
  /**
   * Makes an editor's two history functions. checkpoint(label, parts?)
   * records an undo step for `parts`; edit(label?, fn, parts?) is one whole
   * undoable edit: it records the step, runs fn, marks the project changed
   * and calls `after` to redraw. Without a label the step is `label`.
   * @param {{ parts: string[], label?: string, after: () => void }} options
   *   The project parts the editor's edits change, the default step name,
   *   and what redraws after an edit.
   */
  editor({ parts: editorParts, label: editorLabel = 'Edit', after }) {
    const checkpoint = (label = editorLabel, names = editorParts) =>
      ProjectHistory.checkpoint(names, label);
    /** @param {[string | (() => void), ...any[]]} args */
    const edit = (...args) => {
      const label = typeof args[0] === 'string' ? args.shift() : editorLabel;
      const [fn, names] = /** @type {[() => void, string[]?]} */ (args);
      checkpoint(label, names);
      fn();
      markDirty();
      after();
    };
    return { checkpoint, edit };
  },
  /** A new or opened project starts with an empty history. */
  clear() {
    undo = [];
    redo = [];
    changed();
  },
});

// Ctrl/Cmd+Z undoes and Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y redoes in every
// workspace; text fields keep their own undo.
publishMenu();
window.addEventListener(
  'keydown',
  (event) => {
    if (
      !(event.ctrlKey || event.metaKey) ||
      event.altKey ||
      isField(event.target) ||
      document.querySelector('dialog[open]')
    )
      return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (key === 'y' || event.shiftKey) ProjectHistory.redo();
    else ProjectHistory.undo();
  },
  true,
);
