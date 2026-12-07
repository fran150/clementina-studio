// The engine's parts below the mix: audio.c's rate, level and sine tables,
// one voice's oscillator and envelope, the filter, and the sequencer's record
// decoding. engine.ts drives them.
import {
  ATTACK_MS,
  CONTROL_RING,
  DECAY_RELEASE_MS,
  FILTER_BAND_PASS,
  FILTER_HIGH_PASS,
  FILTER_LOW_PASS,
  MAX_CUTOFF,
  OP,
  SAMPLE_RATE,
  WAVE_NOISE,
  WAVE_PULSE,
  WAVE_SAW,
  WAVE_SINE,
  WAVE_TRIANGLE,
} from './model.js';

const ENV_MAX = 256 * 65536;
const rate = (ms: number) => Math.floor((ENV_MAX * 1000) / (SAMPLE_RATE * ms));
const ATTACK_RATES = ATTACK_MS.map(rate),
  DECAY_RATES = DECAY_RELEASE_MS.map(rate);
const LEVELS = [0, 17, 34, 51, 68, 85, 102, 119, 137, 154, 171, 188, 205, 222, 239, 256].map(
  (v) => v * 65536,
);
/** The sine as an unsigned byte, as audio.c's table: lround(127.5 + 127.5 sin). */
const SINE = Uint8Array.from({ length: 256 }, (_, i) =>
  Math.round(127.5 + Math.sin(((Math.PI * 2) / 256) * i) * 127.5),
);
/** WAVEFORM bits 0-2: reserved, and silent when set. */
const WAVEFORM_RESERVED = 0x07;
export const RELEASE = 0,
  ATTACK = 1,
  DECAY = 2,
  SUSTAIN = 3;
/** Output is a 10-bit PWM level around its center. */
export const OUT_MIN = -512,
  OUT_MAX = 511,
  OUT_SCALE = 512;

export interface Voice {
  freq: number;
  inc: number;
  pulse: number;
  volume: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  wave: number;
  control: number;
  panL: number;
  panR: number;
  adsr: number;
  vol: number;
  phase: number;
  /** MOD_SOURCE: the voice driving this one's SYNC and RING. */
  modSource: number;
  /** The noise's 23-bit shift register, and its output byte. */
  lfsr: number;
  noise8: number;
}
export interface Sequencer {
  /** Whether a track base was set; without one, AUDIO_SEQ_START leaves the voice stopped. */
  hasTrack: boolean;
  running: boolean;
  taken: boolean;
  catchingUp: boolean;
  bytes: Uint8Array;
  cursor: number;
  countdown: number;
  eventDuration: number;
  catchupRemaining: number;
  takenAt: number;
  noteIndex: number;
}
export const RECORD_SIZE = [0, 6, 4, 2, 3, 2, 2, 2, 4, 6, 3, 5];
export const read24 = (b: Uint8Array, at: number) =>
  (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16)) >>> 0;
/** audio_seq_is_timed: NOTE, TIE and REST take time and advance the note index. */
export const isTimed = (op: number) => op === OP.NOTE || op === OP.TIE || op === OP.REST;
/** audio_seq_event_ticks: a NOTE, TIE or REST's length in ticks; a duration of 0 still takes its decode tick. */
export const eventTicks = (bytes: Uint8Array, at: number, op: number) =>
  read24(bytes, at + (op === OP.REST ? 1 : 3)) || 1;

export function emptySequencer(): Sequencer {
  return {
    hasTrack: false,
    running: false,
    taken: false,
    catchingUp: false,
    bytes: new Uint8Array(0),
    cursor: 0,
    countdown: 0,
    eventDuration: 0,
    catchupRemaining: 0,
    takenAt: 0,
    noteIndex: 0,
  };
}
/** A JUMP's signed 24-bit offset is relative to the byte after its own record. */
export function jumpTarget(b: Uint8Array, at: number): number {
  return at + 4 + ((read24(b, at + 1) << 8) >> 8);
}
/** The noise's shift register at reset, and after RESET_PHASE. */
export const LFSR_SEED = 0x7fffff;
/**
 * One step of the noise's shift register (bit 22 XOR bit 17 in at
 * the bottom), and its output byte: bits 20, 18, 14, 11, 9, 5, 2 and 0.
 */
export function clockLfsr(s: Voice): void {
  const r = ((s.lfsr << 1) | (((s.lfsr >>> 22) ^ (s.lfsr >>> 17)) & 1)) & 0x7fffff;
  s.lfsr = r;
  s.noise8 =
    ((r >>> 13) & 0x80) |
    ((r >>> 12) & 0x40) |
    ((r >>> 9) & 0x20) |
    ((r >>> 7) & 0x10) |
    ((r >>> 6) & 0x08) |
    ((r >>> 3) & 0x04) |
    ((r >>> 1) & 0x02) |
    (r & 0x01);
}
/**
 * A voice's sample at its current phase (audio_next_sample): each selected
 * waveform as an unsigned byte, ANDed, then centred. `source` is its
 * MOD_SOURCE's phase, for RING.
 */
export function sample(s: Voice, source: number): number {
  const p = s.phase >>> 24,
    wave = s.wave;
  if (wave === 0 || wave & WAVEFORM_RESERVED) return 0;
  let out = 0xff;
  if (wave & WAVE_SINE) out &= SINE[p];
  if (wave & WAVE_TRIANGLE) {
    const msb = s.control & CONTROL_RING ? p ^ (source >>> 24) : p;
    out &= ((msb & 0x80 ? ~p & 0xff : p) << 1) & 0xff;
  }
  if (wave & WAVE_SAW) out &= p;
  if (wave & WAVE_PULSE) out &= p >= s.pulse ? 0xff : 0;
  if (wave & WAVE_NOISE) out &= s.noise8;
  return out - 128;
}
export function envelopeStep(s: Voice): void {
  const target = LEVELS[s.sustain];
  switch (s.adsr) {
    case ATTACK:
      s.vol += ATTACK_RATES[s.attack];
      if (s.vol >= ENV_MAX) {
        s.vol = ENV_MAX;
        s.adsr = DECAY;
      }
      break;
    case DECAY: {
      const r = DECAY_RATES[s.decay];
      if (s.vol <= target || s.vol <= target + r) {
        s.vol = target;
        s.adsr = SUSTAIN;
      } else s.vol -= r;
      break;
    }
    case SUSTAIN:
      s.vol = target;
      break;
    default: {
      const r = DECAY_RATES[s.release];
      s.vol = s.vol <= r ? 0 : s.vol - r;
    }
  }
}

// tan(pi * fc / 48000) in Q16 for fc = 0, 80, ..., 20000 Hz (audio.c's
// audio_filter_g), interpolated between.
const FILTER_STEP_HZ = 80;
const FILTER_G = [
  0, 343, 686, 1030, 1373, 1716, 2060, 2403, 2747, 3091, 3435, 3779, 4123, 4468, 4813, 5158, 5503,
  5849, 6195, 6541, 6888, 7235, 7583, 7931, 8279, 8628, 8977, 9327, 9678, 10028, 10380, 10732,
  11085, 11438, 11792, 12146, 12502, 12858, 13214, 13572, 13930, 14289, 14649, 15010, 15371, 15734,
  16097, 16462, 16827, 17193, 17560, 17929, 18298, 18668, 19040, 19413, 19786, 20162, 20538, 20915,
  21294, 21674, 22055, 22438, 22822, 23208, 23594, 23983, 24373, 24764, 25157, 25551, 25948, 26345,
  26745, 27146, 27549, 27953, 28360, 28768, 29179, 29591, 30005, 30421, 30839, 31259, 31681, 32106,
  32532, 32961, 33392, 33826, 34261, 34700, 35140, 35583, 36029, 36477, 36928, 37381, 37837, 38296,
  38758, 39222, 39690, 40161, 40634, 41111, 41590, 42073, 42560, 43049, 43542, 44038, 44538, 45042,
  45549, 46059, 46574, 47092, 47615, 48141, 48671, 49206, 49745, 50288, 50835, 51387, 51943, 52504,
  53070, 53641, 54216, 54797, 55382, 55973, 56569, 57171, 57778, 58390, 59009, 59633, 60263, 60900,
  61542, 62191, 62847, 63509, 64178, 64853, 65536, 66226, 66923, 67628, 68340, 69061, 69789, 70525,
  71270, 72023, 72785, 73556, 74336, 75125, 75924, 76733, 77551, 78380, 79219, 80069, 80930, 81802,
  82686, 83581, 84489, 85408, 86340, 87286, 88244, 89216, 90203, 91203, 92218, 93248, 94294, 95355,
  96433, 97528, 98640, 99769, 100917, 102083, 103268, 104473, 105699, 106945, 108213, 109503,
  110815, 112151, 113512, 114897, 116308, 117745, 119210, 120702, 122224, 123776, 125359, 126974,
  128622, 130304, 132021, 133776, 135568, 137399, 139271, 141185, 143143, 145146, 147196, 149295,
  151445, 153647, 155904, 158218, 160591, 163026, 165525, 168091, 170727, 173436, 176221, 179086,
  182033, 185068, 188194, 191415, 194736, 198163, 201699, 205351, 209126, 213028, 217066, 221246,
  225576, 230066, 234724, 239559, 244584,
];
/** Q16 damping at RESONANCE 0 (Q 0.71), and what each step of RESONANCE takes off, down to Q 4. */
const FILTER_K_MAX = 92682,
  FILTER_K_STEP = 299;
const FILTER_SHIFT = 12;

/**
 * The filter (audio_filter_t): a state-variable filter in its
 * topology-preserving form, on the left and right sums of the routed voices.
 * g, kg and d are Q16, the states Q12 samples.
 */
export interface Filter {
  cutoff: number;
  resonance: number;
  mode: number;
  route: number;
  g: number;
  kg: number;
  d: number;
  s1l: number;
  s2l: number;
  s1r: number;
  s2r: number;
}
export function emptyFilter(): Filter {
  const f = {
    cutoff: 0,
    resonance: 0,
    mode: 0,
    route: 0,
    g: 0,
    kg: 0,
    d: 0,
    s1l: 0,
    s2l: 0,
    s1r: 0,
    s2r: 0,
  };
  filterUpdate(f);
  return f;
}
/** The filter's coefficients for its cutoff and resonance (audio_filter_update). */
export function filterUpdate(f: Filter): void {
  const cutoff = Math.min(f.cutoff, MAX_CUTOFF),
    i = Math.floor(cutoff / FILTER_STEP_HZ),
    frac = cutoff % FILTER_STEP_HZ;
  let g = FILTER_G[i];
  if (frac) g += Math.floor(((FILTER_G[i + 1] - g) * frac) / FILTER_STEP_HZ);
  const k = FILTER_K_MAX - FILTER_K_STEP * f.resonance;
  // The products stay below 2^53, so these are audio.c's 64-bit results exactly.
  const den = 65536 + Math.floor((k * g) / 65536) + Math.floor((g * g) / 65536);
  f.g = g;
  f.kg = k + g;
  f.d = Math.floor(0xffffffff / den);
}
/** (a * b) >> 16 as audio.c's int64 math, truncated to int32: exact while |a * b| < 2^53. */
const mul16 = (a: number, b: number) => Math.floor((a * b) / 65536) | 0;
/** One sample of the filter on one channel (audio_filter_run); `right` picks the channel's states. */
export function filterRun(f: Filter, input: number, right: boolean): number {
  const s1 = right ? f.s1r : f.s1l,
    s2 = right ? f.s2r : f.s2l;
  const x = (input * (1 << FILTER_SHIFT)) | 0;
  const feedback = (x - mul16(f.kg, s1) - s2) | 0;
  const hp = mul16(feedback, f.d);
  const v1 = mul16(f.g, hp);
  const bp = (v1 + s1) | 0;
  const v2 = mul16(f.g, bp);
  const lp = (v2 + s2) | 0;
  if (right) {
    f.s1r = (bp + v1) | 0;
    f.s2r = (lp + v2) | 0;
  } else {
    f.s1l = (bp + v1) | 0;
    f.s2l = (lp + v2) | 0;
  }
  let out = 0;
  if (f.mode & FILTER_LOW_PASS) out = (out + lp) | 0;
  if (f.mode & FILTER_BAND_PASS) out = (out + bp) | 0;
  if (f.mode & FILTER_HIGH_PASS) out = (out + hp) | 0;
  return out >> FILTER_SHIFT;
}
