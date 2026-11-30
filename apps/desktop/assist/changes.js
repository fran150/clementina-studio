// Assist's changes: an agent connected through Studio's MCP server draws
// straight into the project. Each tool call is one undo step, named with the
// agent's own description, so Ctrl/Cmd+Z takes back whatever the user does
// not like. A banner says what changed, with Undo, and the drawer lists this
// session's changes. Locked shapes are ones the user keeps as they are: no
// agent may redraw them.
import { newId } from '../domain/assets.js';
import { applyProposal } from '../domain/assist.js';
import { applyDrawingEdit } from '../domain/drawings.js';
import { ProjectHistory } from '../history.js';
import { redrawAll } from '../lifecycle.js';
import { animations, backgrounds, drawings, guides, shapes, tilesets } from '../state.js';
import { setStatus } from '../status.js';

/** This session's changes, newest first: {summary, done, time}. */
export const changes = [];
const listeners = [];
/** Calls `fn(change?)` whenever an agent changes the project, or the locks change. */
export const onChanges = (fn) => listeners.push(fn);
const changed = (change) => listeners.forEach((fn) => fn(change));

// Locks are the user's working state, kept per machine, not in the project.
const LOCKS = 'studio.assist.locked';
const readLocks = () => {
  try {
    return new Set(JSON.parse(localStorage.getItem(LOCKS) ?? '[]'));
  } catch {
    return new Set();
  }
};
export const locked = readLocks();
export function setLocked(shapeId, on) {
  if (on) locked.add(shapeId);
  else locked.delete(shapeId);
  try {
    localStorage.setItem(LOCKS, JSON.stringify([...locked]));
  } catch {}
  changed();
}

/** The project as the domain functions take it: the state's current arrays. */
export const project = () => ({ tilesets, shapes, animations, guides, backgrounds, drawings });

const { edit } = ProjectHistory.editor({
  parts: ['tilesets', 'shapes', 'animations', 'guides', 'drawings'],
  label: 'Assist',
  after: () => redrawAll(),
});

const run = (p, kind, args) =>
  kind === 'drawing'
    ? applyDrawingEdit(p.drawings, args, newId)
    : applyProposal(p, { kind, args }, { newId, locked });

/** The agent's description of a change, kept short enough for a banner. */
export function changeSummary(args, fallback) {
  const text = typeof args.summary === 'string' ? args.summary.trim().replace(/\s+/g, ' ') : '';
  return (text || fallback).slice(0, 300);
}

/**
 * Makes an agent's change as one undo step and returns what it did. It is
 * tried on a copy first, so a change that does not fit leaves the project
 * as it was (and throws, for the agent to fix).
 */
export function applyChange(kind, args, fallback) {
  run(structuredClone(project()), kind, args);
  const summary = changeSummary(args, fallback);
  let done = '';
  edit(changeLabel(summary), () => {
    done = run(project(), kind, args);
  });
  recordChange(summary, done);
  return done;
}

/** The undo step name for an agent's change. */
export const changeLabel = (summary) =>
  `Assist: ${summary.length > 60 ? summary.slice(0, 57) + '…' : summary}`;

/** Lists a change the agent made (it is already one undo step) and shows its banner. */
export function recordChange(summary, done) {
  const change = { summary, done, time: Date.now(), depth: ProjectHistory.depth() };
  changes.unshift(change);
  if (changes.length > 50) changes.pop();
  setStatus(`Assist: ${done}. Ctrl/Cmd+Z takes it back.`);
  changed(change);
}
