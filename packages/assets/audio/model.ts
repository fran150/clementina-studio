// The voice model as Studio authors it: the chip's constants and register
// layout, instruments, songs and sound effects, note names and frequency
// conversions, and new songs and sounds. See docs/audio.md.
import {
  AUDIO_SAMPLE_RATE,
  AUDIO_VOICE_COUNT,
  DEFAULT_SONG_FILTER,
  FILTER_CUTOFF_MAX,
  FILTER_MODE_BAND_PASS,
  FILTER_MODE_HIGH_PASS,
  FILTER_MODE_LOW_PASS,
  FILTER_REG,
  INSTRUMENT_FRAME_SAMPLES,
  MAX_INSTRUMENT_FRAMES,
  SEQ_MOD_FILTER,
  SEQ_OP,
  VOICE_REG,
  VOICE_CONTROL_GATE,
  VOICE_CONTROL_RESET_PHASE,
  VOICE_CONTROL_RING,
  VOICE_CONTROL_SYNC,
  compileSong,
  noteFrequency,
  soundWrites,
  stepSample,
} from '@clementina/assets/audio';

export { compileSong, noteFrequency, soundWrites, stepSample };
export type { CompiledSong, CompiledVoice } from '@clementina/assets/audio';

/**
 * SAMPLE_RATE is MIA's tick rate: the sequencer, the envelopes and register
 * writes step once per tick, and every time here (song positions, event
 * durations, write times) counts ticks. The chip plays OUTPUT_PER_TICK samples
 * per tick, at OUTPUT_RATE.
 */
export const SAMPLE_RATE = AUDIO_SAMPLE_RATE,
  OUTPUT_RATE = 48000,
  OUTPUT_PER_TICK = OUTPUT_RATE / SAMPLE_RATE,
  VOICE_COUNT = AUDIO_VOICE_COUNT,
  FRAME_RATE = 60,
  FRAME_SAMPLES = SAMPLE_RATE / FRAME_RATE;
/** C0 to B7: the ROM's `NOTE` range, and all of it fits the 12.4 frequency register. */
export const NOTE_COUNT = 96,
  MAX_FREQ = 0xffff;
/**
 * WAVEFORM bits. Several set together sound the AND of their outputs, as the
 * SID's combined waveforms do, and 0 is silent. Bits 4-7 are the SID's, in its
 * control register's places: the pulse is high from PULSE_WIDTH to the end of
 * the cycle, and the noise takes 16 values a cycle.
 */
export const WAVE_SINE = 0x08,
  WAVE_TRIANGLE = 0x10,
  WAVE_SAW = 0x20,
  WAVE_PULSE = 0x40,
  WAVE_NOISE = 0x80;
export const WAVES = [
  [WAVE_SINE, 'Sine'],
  [WAVE_TRIANGLE, 'Triangle'],
  [WAVE_SAW, 'Saw'],
  [WAVE_PULSE, 'Pulse'],
  [WAVE_NOISE, 'Noise'],
] as const;
/** A waveform's name: 'Saw', 'Saw + pulse' for several, or 'Silent'. */
export function waveName(wave: number): string {
  const names = WAVES.filter(([bit]) => wave & bit).map(([, name], i) =>
    i ? name.toLowerCase() : name,
  );
  return names.length ? names.join(' + ') : 'Silent';
}
/** Whether a waveform plays PULSE_WIDTH. */
export function usesPulse(wave: number): boolean {
  return (wave & WAVE_PULSE) !== 0;
}
/** The share of each cycle the pulse is high, 0 to 1: from PULSE_WIDTH on. */
export function pulseDuty(pulse: number): number {
  return (256 - pulse) / 256;
}
/** Envelope rate nibbles, in milliseconds (docs/audio.md, the tables in audio.c). */
export const ATTACK_MS = [2, 8, 16, 24, 38, 56, 68, 80, 100, 250, 500, 800, 1000, 3000, 5000, 8000];
export const DECAY_RELEASE_MS = [
  6, 24, 48, 72, 114, 168, 204, 240, 300, 750, 1500, 2400, 3000, 9000, 15000, 24000,
];
export const PAN_MIN = -64,
  PAN_MAX = 63;
export const MAX_SOUND_FRAMES = 600,
  MAX_SONG_STEPS = 4096,
  MIN_BPM = 20,
  MAX_BPM = 400;
export const STEPS_PER_BEAT = [1, 2, 3, 4, 6, 8];
export const MAX_AUDIO_ASSETS = 255;

/** Sequencer opcodes (audio.h MIA_SEQ_OP_*), and SET_MOD's filter-routing flag. */
export const OP = SEQ_OP;
export { SEQ_MOD_FILTER };
/** An instrument's start frames: at most 8, 1/60 s each; and a song's filter when it gives none. */
export { DEFAULT_SONG_FILTER, INSTRUMENT_FRAME_SAMPLES, MAX_INSTRUMENT_FRAMES };
/** Offsets in a voice's 16-byte register record. */
export const REG = VOICE_REG;
export const CONTROL_GATE = VOICE_CONTROL_GATE,
  CONTROL_RESET_PHASE = VOICE_CONTROL_RESET_PHASE,
  CONTROL_SYNC = VOICE_CONTROL_SYNC,
  CONTROL_RING = VOICE_CONTROL_RING;
/** Offsets in the filter block ($12050), and its MODE bits and highest cutoff in Hz. */
export const FILTER = FILTER_REG;
export const FILTER_LOW_PASS = FILTER_MODE_LOW_PASS,
  FILTER_BAND_PASS = FILTER_MODE_BAND_PASS,
  FILTER_HIGH_PASS = FILTER_MODE_HIGH_PASS,
  MAX_CUTOFF = FILTER_CUTOFF_MAX;

/**
 * An instrument is what the sequencer's SET_* opcodes can put on a voice
 * between notes: everything in the register record except the frequency,
 * the pan and the gate.
 */
export interface Instrument {
  id: string;
  name: string;
  wave: number;
  pulse: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  volume: number;
  /** Hard sync and ring modulation from the previous voice, and the song's filter. */
  sync?: boolean;
  ring?: boolean;
  filter?: boolean;
  /** Played at the start of each note, 1/60 s each, before the instrument's own waveform. */
  frames?: InstrumentFrame[];
}
/** A start frame: a waveform and a pitch, in semitones from the note or, `fixed`, a note of its own. */
export interface InstrumentFrame {
  wave: number;
  pitch: number;
  fixed?: boolean;
}
/** One note on one voice: a semitone (0 = C0) held from `step` for `length` steps. */
export interface SongNote {
  step: number;
  length: number;
  pitch: number;
  instrumentId: string;
  legato?: boolean;
}
/** A voice is one of MIA's four; its notes never overlap, since a voice plays one at a time. */
export interface SongVoice {
  pan: number;
  notes: SongNote[];
}
/**
 * A song is up to four voices on a step grid. Steps are resolved to samples
 * when it compiles, so the sequencer never sees tempo; `loopStart` is the
 * step the song jumps back to at its end, or absent to play once.
 */
export interface Song {
  id: string;
  name: string;
  bpm: number;
  stepsPerBeat: number;
  beatsPerBar: number;
  length: number;
  loopStart?: number;
  /**
   * The filter its filtered instruments go through: cutoff in Hz, resonance
   * 0-255, MODE bits, and the cutoff lane: `sweep` points in step order, the
   * cutoff gliding from one to the next.
   */
  filter?: {
    cutoff: number;
    resonance: number;
    mode: number;
    sweep?: Array<{ step: number; cutoff: number }>;
  };
  voices: SongVoice[];
}
/** One 60 Hz frame of a sound effect: what the driver writes to its voice that frame. */
export interface SoundFrame {
  freq: number;
  volume: number;
  pulse: number;
  wave: number;
  gate: boolean;
}
/** A sound effect: one voice's registers, frame by frame, under one envelope and pan. */
export interface Sound {
  id: string;
  name: string;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  pan: number;
  frames: SoundFrame[];
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export function noteName(note: number): string {
  const n = Math.round(note);
  return NAMES[((n % 12) + 12) % 12] + Math.floor(n / 12);
}
/** The fractional semitone a frequency register value sounds, C0 = 0; -Infinity for 0 Hz. */
export function frequencyNote(freq: number): number {
  return freq > 0 ? 57 + 12 * Math.log2(freq / 16 / 440) : -Infinity;
}
export function frequencyHz(freq: number): number {
  return freq / 16;
}
export function hzToFrequency(hz: number): number {
  return Math.min(MAX_FREQ, Math.max(0, Math.round(hz * 16)));
}

// Validation shares the SDK's browser-safe audio contract with the project validator.
export {
  isAudioWaveform as isWaveform,
  validateStudioInstruments as validateInstruments,
  validateStudioSongs as validateSongs,
  validateStudioSounds as validateSounds,
} from '@clementina/assets/audio';

/** A starting set, so a first song has something to draw with. */
export function defaultInstruments(id: () => string): Instrument[] {
  return [
    {
      id: id(),
      name: 'Lead',
      wave: WAVE_PULSE,
      pulse: 128,
      attack: 0,
      decay: 6,
      sustain: 10,
      release: 5,
      volume: 200,
    },
    {
      id: id(),
      name: 'Bass',
      wave: WAVE_TRIANGLE,
      pulse: 128,
      attack: 0,
      decay: 4,
      sustain: 12,
      release: 3,
      volume: 255,
    },
    {
      id: id(),
      name: 'Keys',
      wave: WAVE_SAW,
      pulse: 128,
      attack: 0,
      decay: 7,
      sustain: 6,
      release: 6,
      volume: 170,
    },
    // The drums start with frames, as C64 drums do. A kick: a click of
    // noise, then a triangle falling to the note (C2, 24, thumps). A snare: a
    // triangle knock two octaves down, then noise at the note (C6, 72, is
    // bright). A hat is noise alone, high and short.
    {
      id: id(),
      name: 'Kick',
      wave: WAVE_TRIANGLE,
      pulse: 128,
      attack: 0,
      decay: 5,
      sustain: 0,
      release: 3,
      volume: 255,
      frames: [
        { wave: WAVE_NOISE, pitch: 72, fixed: true },
        { wave: WAVE_TRIANGLE, pitch: 12 },
        { wave: WAVE_TRIANGLE, pitch: 7 },
        { wave: WAVE_TRIANGLE, pitch: 3 },
      ],
    },
    {
      id: id(),
      name: 'Snare',
      wave: WAVE_NOISE,
      pulse: 128,
      attack: 0,
      decay: 4,
      sustain: 0,
      release: 3,
      volume: 220,
      frames: [{ wave: WAVE_TRIANGLE, pitch: -24 }],
    },
    {
      id: id(),
      name: 'Hat',
      wave: WAVE_NOISE,
      pulse: 128,
      attack: 0,
      decay: 1,
      sustain: 0,
      release: 1,
      volume: 140,
    },
  ];
}
/** Four bars of four beats in sixteenths at 120 BPM, looping from the top. */
export function newSong(id: string, name: string): Song {
  return {
    id,
    name,
    bpm: 120,
    stepsPerBeat: 4,
    beatsPerBar: 4,
    length: 64,
    loopStart: 0,
    voices: Array.from({ length: VOICE_COUNT }, () => ({ pan: 0, notes: [] })),
  };
}
/** An A4 pulse held for twelve frames, then released. */
export function newSound(id: string, name: string): Sound {
  return {
    id,
    name,
    attack: 0,
    decay: 5,
    sustain: 10,
    release: 4,
    pan: 0,
    frames: Array.from({ length: 16 }, (_, i) => ({
      freq: noteFrequency(57),
      volume: 200,
      pulse: 128,
      wave: WAVE_PULSE,
      gate: i < 12,
    })),
  };
}
