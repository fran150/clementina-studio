// Songs: voices of notes on a step grid. A note is {step, length, pitch,
// instrumentId, legato?}: it starts at `step`, lasts `length` steps and
// sounds `pitch` semitones above C0. A voice plays one note at a time, so
// notes never overlap within a voice. Nothing here touches the page.
import { clamp } from './geometry.js';

/** Pitches run from C0 (0) to B7 (NOTES - 1). */
export const NOTES = 96;

/** A pitch kept within the playable range. */
export function clampPitch(p) {
  return clamp(p, 0, NOTES - 1);
}

/** The note in `notes` sounding `pitch` at (fractional) `step`, or null. */
export function noteAt(notes, step, pitch) {
  return notes.find((n) => n.pitch === pitch && step >= n.step && step < n.step + n.length) ?? null;
}

/** The steps and pitches a list of notes covers: {from, to, low, high}. */
export function noteSpan(list) {
  return {
    from: Math.min(...list.map((n) => n.step)),
    to: Math.max(...list.map((n) => n.step + n.length)),
    low: Math.min(...list.map((n) => n.pitch)),
    high: Math.max(...list.map((n) => n.pitch)),
  };
}

/**
 * A voice's notes once `placed` land among `others` in a song `length` steps
 * long. Placed notes cut what they land on: a note they start inside keeps
 * its head, one they cover goes, one whose start they cover keeps its tail.
 * Placed notes past the end go and the rest are cut to fit (changing them in
 * place, so a caller can find them again); the result is sorted by step.
 */
export function settle(others, placed, length) {
  const kept = [];
  for (const n of others) {
    let a = n.step,
      b = n.step + n.length;
    for (const p of placed) {
      const pa = p.step,
        pb = p.step + p.length;
      if (pb <= a || pa >= b) continue;
      if (a < pa) b = pa;
      else if (b > pb) a = pb;
      else {
        a = b;
        break;
      }
    }
    if (b > a)
      kept.push(a === n.step && b === n.step + n.length ? n : { ...n, step: a, length: b - a });
  }
  const clipped = placed
    .filter((p) => p.step < length)
    .map((p) => {
      p.length = Math.min(p.length, length - p.step);
      return p;
    });
  return [...kept, ...clipped].sort((x, y) => x.step - y.step);
}

/**
 * Why notes can't move by `steps` and `semitones` in a song `length` steps
 * long ('pitch' or 'song'), or null when they can.
 */
export function shiftBlocked(list, steps, semitones, length) {
  const b = noteSpan(list);
  if (
    b.from + steps < 0 ||
    b.to + steps > length ||
    b.low + semitones < 0 ||
    b.high + semitones >= NOTES
  )
    return semitones ? 'pitch' : 'song';
  return null;
}

/** Copies of the notes moved by `steps` and `semitones`. */
export function shiftedNotes(list, steps, semitones) {
  return list.map((n) => ({ ...n, step: n.step + steps, pitch: n.pitch + semitones }));
}

/** Copies of the notes played backwards within their span. */
export function reversedNotes(list) {
  const b = noteSpan(list);
  return list.map((n) => ({ ...n, step: b.from + b.to - (n.step + n.length) }));
}

/** Copies of the notes turned upside down within their pitch span. */
export function invertedNotes(list) {
  const b = noteSpan(list);
  return list.map((n) => ({ ...n, pitch: b.low + b.high - n.pitch }));
}

/**
 * Sets or clears legato (sliding into a note instead of restarting it) on
 * every note, in place; an unset note stores no flag.
 */
export function setLegato(list, on) {
  for (const n of list) {
    if (on) n.legato = true;
    else delete n.legato;
  }
}

/** Copies of the notes with steps counted from the first one's start, for the clipboard. */
export function relativeNotes(list) {
  const b = noteSpan(list);
  return list.map((n) => ({ ...n, step: n.step - b.from }));
}

/**
 * Copies of relative notes placed from step `at`. A note whose instrument
 * `hasInstrument` rejects plays `fallback` instead.
 */
export function notesAt(list, at, hasInstrument, fallback) {
  return list.map((n) => ({
    ...n,
    step: n.step + at,
    instrumentId: hasInstrument(n.instrumentId) ? n.instrumentId : fallback,
  }));
}

/**
 * The cutoff lane. A song's filter may carry `sweep`, points {step, cutoff}
 * in step order: the filter's own cutoff holds until the first point, the
 * cutoff glides from each point to the next on a log scale, as a sweep is
 * heard, and the last point holds. The SDK's compileSong plays it the same way.
 */
/** The lowest cutoff a glide is reckoned from: the log scale has no 0. */
const GLIDE_FLOOR = 20;

/** The cutoff in Hz at (fractional) `step`, for a filter {cutoff, sweep?}. */
export function cutoffAt(filter, step) {
  const points = filter.sweep ?? [];
  const next = points.findIndex((p) => p.step > step);
  if (next === 0 || !points.length) return filter.cutoff;
  const from = points[next === -1 ? points.length - 1 : next - 1];
  if (next === -1 || from.step === step) return from.cutoff;
  const to = points[next],
    t = (step - from.step) / (to.step - from.step),
    low = Math.log(Math.max(from.cutoff, GLIDE_FLOOR)),
    high = Math.log(Math.max(to.cutoff, GLIDE_FLOOR));
  return Math.round(Math.exp(low + (high - low) * t));
}

/** The sweep with a point at `step` set to `cutoff` (replacing one there), in step order. */
export function withCutoffPoint(sweep, step, cutoff) {
  return [...(sweep ?? []).filter((p) => p.step !== step), { step, cutoff }].sort(
    (a, b) => a.step - b.step,
  );
}

/** A filter with `sweep` as its lane: no `sweep` at all once it has no points. */
export function withSweep(filter, sweep) {
  const { sweep: _old, ...rest } = filter;
  return sweep.length ? { ...rest, sweep } : rest;
}
