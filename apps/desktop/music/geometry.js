// The piano roll's geometry: where steps and pitches sit on the canvas,
// which note a point is over, and the scroll, fit and centering.
import { NOTES, noteAt as noteUnder } from '../domain/songs.js';
import { $ } from '../dom.js';
import { KEYS_W, LANE_H, ROW_H, RULER_H, STEP_W, mu, notes, song } from './model.js';

export const canvas = $('muCanvas');

/** A step's width on screen; a song's steps per bar. */
export const stepW = () => STEP_W * mu.zoom,
  stepsPerBar = (s) => s.stepsPerBeat * s.beatsPerBar;
/** A step's left edge and a pitch's top edge on the canvas. */
export const stepX = (step) => KEYS_W + step * stepW() - mu.scrollX,
  pitchY = (p) => RULER_H + (NOTES - 1 - p) * ROW_H - mu.scrollY;
/** Where the roll ends and the cutoff lane begins. */
export const laneTop = () => canvas.clientHeight - LANE_H;
/** The lane's scale: 20 Hz to 20 kHz, logarithmic, as cutoffs are heard; 0 Hz at the bottom. */
const LOW = Math.log(20),
  HIGH = Math.log(20000);
export const cutoffY = (hz) =>
    laneTop() + 6 + (1 - (Math.log(Math.max(hz, 20)) - LOW) / (HIGH - LOW)) * (LANE_H - 12),
  cutoffAtY = (y) => {
    const t = 1 - (y - laneTop() - 6) / (LANE_H - 12);
    const hz = Math.exp(LOW + Math.min(1, Math.max(0, t)) * (HIGH - LOW));
    // Three significant figures: 1,410 Hz rather than 1,413.
    const unit = 10 ** Math.max(0, Math.floor(Math.log10(hz)) - 2);
    return Math.min(20000, Math.round(hz / unit) * unit);
  };
/** The cutoff point under a canvas point, or null. */
export function lanePointAt(x, y) {
  const s = song();
  return (
    (s?.filter?.sweep ?? []).find(
      (p) => Math.abs(stepX(p.step) - x) <= 6 && Math.abs(cutoffY(p.cutoff) - y) <= 6,
    ) ?? null
  );
}
/** A pointer event's position on the canvas. */
export function point(e) {
  const r = canvas.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}
/** The (fractional) step and the pitch at a canvas point. */
export const stepAt = (x) => (x - KEYS_W + mu.scrollX) / stepW(),
  pitchAt = (y) => NOTES - 1 - Math.floor((y - RULER_H + mu.scrollY) / ROW_H);
// The note under a canvas point on the voice being drawn on, or null.
export const noteAt = (x, y) => noteUnder(notes(), stepAt(x), pitchAt(y));
/** Keeps the scroll within the song and the pitch range. */
export function clampScroll() {
  const s = song();
  if (!s) return;
  mu.scrollX = Math.max(
    0,
    Math.min(mu.scrollX, Math.max(0, s.length * stepW() - (canvas.clientWidth - KEYS_W) + 60)),
  );
  mu.scrollY = Math.max(
    0,
    Math.min(mu.scrollY, Math.max(0, NOTES * ROW_H - (laneTop() - RULER_H))),
  );
}
// Steps are a time axis, not pixel art, so a song fits the width exactly.
export const fitLevel = () =>
  Math.max(
    0.25,
    Math.min(4, (canvas.clientWidth - KEYS_W - 40) / ((song()?.length ?? 64) * STEP_W)),
  );
// Opening a song shows its notes, or middle C when it has none.
export function center() {
  const all = song().voices.flatMap((v) => v.notes);
  const mid = all.length
    ? (Math.min(...all.map((n) => n.pitch)) + Math.max(...all.map((n) => n.pitch))) / 2
    : 60;
  mu.scrollY = (NOTES - 1 - mid) * ROW_H - (laneTop() - RULER_H) / 2;
  clampScroll();
}
