// Guides: an animator's rough drawing for each frame of an animation, in four
// kinds of stroke (near side, far side, body, props). A guide lines up with
// its animation's frames by position, and its strokes are in screen pixels
// relative to the animation's origin, like a shape's sprites. Guides never
// reach the game. Nothing here touches the page.
import { lineBetween } from './geometry.js';

/** The stroke kinds, in the order the tools show them, with their colors and names. */
export const GUIDE_KINDS = [
  { kind: 'near', color: '#ff4a4a', label: 'Near side (in front of the body)' },
  { kind: 'far', color: '#4a8cff', label: 'Far side (behind the body)' },
  { kind: 'body', color: '#f2f2f2', label: 'Body line and head' },
  { kind: 'prop', color: '#ffd23f', label: 'Ground, held items and props' },
];
export const guideColor = (kind) => GUIDE_KINDS.find((k) => k.kind === kind)?.color ?? '#ffffff';
export const MAX_GUIDE_STROKES = 64,
  MAX_GUIDE_POINTS = 512;

/** The guide for animation `animationId`, if it has one. */
export function guideOf(guides, animationId) {
  return guides.find((g) => g.animationId === animationId);
}

/**
 * The guide for `animation`, created when it has none, with a frame for each
 * of the animation's frames.
 */
export function ensureGuide(guides, animation, id) {
  let g = guideOf(guides, animation.id);
  if (!g) {
    g = { id, name: animation.name, animationId: animation.id, frames: [] };
    guides.push(g);
  }
  g.name = animation.name;
  alignGuide(g, animation.frames.length);
  return g;
}

/** Pads or trims a guide's frames to `count`. */
export function alignGuide(guide, count) {
  while (guide.frames.length < count) guide.frames.push({ strokes: [] });
  guide.frames.length = count;
}

/** The strokes for frame `index` of a guide; none past its end. */
export function guideStrokes(guide, index) {
  return guide?.frames[index]?.strokes ?? [];
}

// Frame edits that keep a guide lined up with its animation.
/** Frames inserted at `at`, copying `from`'s strokes when given. */
export function insertGuideFrames(guide, at, count, from = []) {
  if (!guide) return;
  alignGuide(guide, Math.max(guide.frames.length, at));
  const copies = Array.from({ length: count }, (_, i) => ({
    strokes: structuredClone(from[i]?.strokes ?? []),
  }));
  guide.frames.splice(at, 0, ...copies);
}
/** Frame `index` removed. */
export function removeGuideFrame(guide, index) {
  if (guide && index < guide.frames.length) guide.frames.splice(index, 1);
}
/** Frame `from` moved to `to`. */
export function moveGuideFrame(guide, from, to) {
  if (!guide) return;
  alignGuide(guide, Math.max(guide.frames.length, from + 1, to + 1));
  const [f] = guide.frames.splice(from, 1);
  guide.frames.splice(to, 0, f);
}

/**
 * Adds a stroke of `kind` through `points` to a guide frame, dropping
 * repeated points. False when the frame is full or the stroke empty.
 */
export function addStroke(frame, kind, points) {
  const kept = [];
  for (const p of points) {
    const q = [Math.round(p[0]), Math.round(p[1])];
    const last = kept.at(-1);
    if (!last || last[0] !== q[0] || last[1] !== q[1]) kept.push(q);
  }
  if (!kept.length || frame.strokes.length >= MAX_GUIDE_STROKES) return false;
  frame.strokes.push({ kind, points: kept.slice(0, MAX_GUIDE_POINTS) });
  return true;
}

/** The pixels a stroke covers: its points joined by lines. */
export function strokePixels(stroke) {
  const pts = stroke.points;
  if (pts.length === 1) return [pts[0]];
  const out = [];
  for (let i = 1; i < pts.length; i++) out.push(...lineBetween(pts[i - 1], pts[i]));
  return out;
}

/** Removes the topmost stroke passing within `radius` pixels of (x, y); true when one went. */
export function eraseStrokeAt(frame, x, y, radius = 2) {
  for (let i = frame.strokes.length - 1; i >= 0; i--)
    if (
      strokePixels(frame.strokes[i]).some(
        ([px, py]) => Math.abs(px - x) <= radius && Math.abs(py - y) <= radius,
      )
    ) {
      frame.strokes.splice(i, 1);
      return true;
    }
  return false;
}

/**
 * Draws `strokes` on a 2D context whose 320 × 200 screen has the origin at
 * (160 + shiftX, 100), one fillRect per covered pixel.
 */
export function paintStrokes(ctx, strokes, { alpha = 1, shiftX = 0 } = {}) {
  ctx.save();
  ctx.globalAlpha = alpha;
  for (const s of strokes) {
    ctx.fillStyle = guideColor(s.kind);
    for (const [x, y] of strokePixels(s)) ctx.fillRect(160 + shiftX + x, 100 + y, 1, 1);
  }
  ctx.restore();
}
