// Shapes and animations made from a drawing are edited in the drawing (its
// frames, origin, boxes and sequences): Studio makes them again from it every
// time it packs, so a change made to them directly would vanish. An edit that
// changes one is taken back at once, with a pointer to the drawing.
import { drawnFrom, isDrawn } from './domain/drawn-sprites.js';
import { ProjectHistory } from './history.js';
import { drawings } from './state.js';
import { setStatus } from './status.js';

/** Runs `run` (an undoable edit); if it changed any made `kind` in `list()`, undoes it. */
export function guardDrawn(run, list, kind) {
  const made = () => JSON.stringify(list().filter(isDrawn));
  const before = made();
  const depth = ProjectHistory.depth();
  run();
  if (made() === before || ProjectHistory.depth() === depth) return;
  const changed =
    list()
      .filter(isDrawn)
      .find((a) => !before.includes(JSON.stringify(a))) ?? list().find(isDrawn);
  ProjectHistory.undo();
  const d = drawnFrom(changed, drawings);
  setStatus(
    `That ${kind} is made from the drawing ${d?.name ?? ''}: change it there (frames, origin and boxes in its Sprite panel).`,
  );
}
