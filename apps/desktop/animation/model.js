// What the animation editor's parts share: the animation and frame being
// edited, lookups, and making an undoable edit.
import {
  animationTilesetId,
  frameSprites as framePlacement,
  usableShapes as shapesFor,
} from '../domain/animations.js';
import { ProjectHistory } from '../history.js';
import { guardDrawn } from '../drawn-guard.js';
import { renderAnimations } from '../lifecycle.js';
import { animationIndex, animations, frameIndex, setPlaying, shapes } from '../state.js';

/** The animation being edited, if any. */
export const currentAnimation = () => animations[animationIndex];
/** The selected frame of the animation being edited, if any. */
export const currentFrame = () => currentAnimation()?.frames[frameIndex];
/** The shape with this id, if any. */
export const shapeById = (id) => shapes.find((s) => s.id === id);
/** The tileset an animation is pinned to: the one its existing frames use. */
export const animationTileset = (a) => animationTilesetId(a, shapes);
/** The shapes animation `a` can show: those on its tileset. */
export const usableShapes = (a) => shapesFor(a, shapes);
/** A frame's sprites as the game writes them to OAM. */
export const frameSprites = (frame) => framePlacement(frame, shapes);

/**
 * checkpoint(label) records an undo step for the animations; edit('Delete X',
 * fn) is one undoable edit that runs fn, marks the project changed, stops
 * playback and redraws every animation view.
 */
const history = ProjectHistory.editor({
  parts: ['animations', 'guides'],
  label: 'Edit the animation',
  after: () => {
    setPlaying(false);
    renderAnimations();
  },
});
export const checkpoint = history.checkpoint;
/** An undoable edit; one that would change an animation made from a drawing is taken back. */
export const edit = (/** @type {[string | (() => void), ...any[]]} */ ...args) =>
  guardDrawn(
    () => history.edit(...args),
    () => animations,
    'animation',
  );
