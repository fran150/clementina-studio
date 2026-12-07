// The engine: clementina-mia src/mia/audio/audio.c, bit for bit — the same
// sine table, oscillators, noise generator and combined waveforms, sync and
// ring modulation, filter, envelope rate and level tables, fixed-point gain
// chain, pan law and 10-bit output clamp, and the same sequencer, timing
// included. The sequencer holds a NOTE, TIE or REST for exactly its duration
// field, counting the tick that decodes it, and a duration of 0 still takes
// that tick (clementina-6502's audio_sequencer_test.go asserts the same).
import {
  CONTROL_GATE,
  CONTROL_RESET_PHASE,
  CONTROL_RING,
  CONTROL_SYNC,
  FILTER,
  OP,
  PAN_MAX,
  PAN_MIN,
  OUTPUT_PER_TICK,
  REG,
  SEQ_MOD_FILTER,
  VOICE_COUNT,
  WAVE_NOISE,
  WAVE_PULSE,
} from './model.js';
import {
  ATTACK,
  Filter,
  LFSR_SEED,
  OUT_MAX,
  OUT_MIN,
  OUT_SCALE,
  RECORD_SIZE,
  RELEASE,
  Sequencer,
  Voice,
  clockLfsr,
  emptyFilter,
  emptySequencer,
  envelopeStep,
  eventTicks,
  filterRun,
  filterUpdate,
  isTimed,
  jumpTarget,
  sample,
} from './voice.js';

/** Where the filter block starts, counted from the audio block's start ($12050). */
const FILTER_LOC = 16 + 16 * VOICE_COUNT;

/** MIA's audio block and sequencer, as audio.c runs them in its 48 kHz interrupt (a 24 kHz tick). */
export class MiaEngine {
  /** Each voice's 16-byte register record, as MIA RAM holds it. */
  readonly regs = new Uint8Array(16 * VOICE_COUNT);
  /** The filter block, as MIA RAM holds it. */
  readonly filterRegs = new Uint8Array(16);
  /** AUDIO_VOLUME as MIA RAM holds it, and as the engine last applied it. */
  masterRegister = 15;
  master = 15;
  /** Free-running sample counter (audio_seq_clock). */
  clock = 0;
  /** How many tracks have reached their end (each would raise IRQ_AUDIO_SEQ_DONE). */
  finishedTracks = 0;
  private voices: Voice[] = [];
  private seqs: Sequencer[] = [];
  private filter: Filter = emptyFilter();
  // Each voice's phase before the sample's step.
  constructor() {
    this.reset();
  }

  /** AUDIO_RESET then AUDIO_ENABLE: every voice at the firmware's defaults, synced, and no tracks. */
  reset(): void {
    this.regs.fill(0);
    this.filterRegs.fill(0);
    this.filter = emptyFilter();
    this.masterRegister = this.master = 15;
    this.clock = 0;
    this.finishedTracks = 0;
    this.voices = [];
    this.seqs = [];
    this.queue = [];
    this.overflow = false;
    for (let v = 0; v < VOICE_COUNT; v++) {
      const b = v * 16;
      this.regs[b + REG.PULSE_WIDTH] = 128;
      this.regs[b + REG.SUSTAIN_RELEASE] = 0xf5;
      this.regs[b + REG.WAVEFORM] = WAVE_PULSE;
      this.regs[b + REG.VOLUME] = 255;
      this.regs[b + REG.MOD_SOURCE] = (v + VOICE_COUNT - 1) % VOICE_COUNT;
      this.voices.push({
        freq: 0,
        inc: 0,
        pulse: 128,
        volume: 255,
        attack: 0,
        decay: 0,
        sustain: 15,
        release: 5,
        wave: WAVE_PULSE,
        control: 0,
        panL: 64,
        panR: 64,
        adsr: RELEASE,
        vol: 0,
        phase: 0,
        modSource: (v + VOICE_COUNT - 1) % VOICE_COUNT,
        lfsr: LFSR_SEED,
        noise8: 0,
      });
      this.seqs.push(emptySequencer());
    }
  }

  /**
   * A program's write to a voice register. It lands in MIA RAM at once and
   * reaches the engine through the live-write queue (mia_audio_core1_on_write):
   * 63 entries, 16 applied at the top of each sample.
   */
  write(voice: number, field: number, value: number): void {
    value &= 255;
    this.regs[voice * 16 + field] = value;
    this.enqueue(16 + voice * 16 + field, value);
  }
  /** A program's write to the header's AUDIO_VOLUME, 0-15. */
  setMaster(value: number): void {
    this.masterRegister = value & 255;
    this.enqueue(1, this.masterRegister);
  }
  /** A program's write to the filter block ($12050 + `field`). */
  writeFilter(field: number, value: number): void {
    value &= 255;
    this.filterRegs[field] = value;
    this.enqueue(FILTER_LOC + field, value);
  }
  private queue: number[] = [];
  private overflow = false;
  private enqueue(loc: number, value: number): void {
    if (this.queue.length >= 2 * 63) this.overflow = true;
    else this.queue.push(loc, value);
  }
  // audio_drain_queue: an overflow drops the queue and resyncs from RAM.
  private drain(): void {
    if (this.overflow) {
      this.master = this.masterRegister;
      for (let v = 0; v < VOICE_COUNT; v++) this.sync(v);
      for (const field of [FILTER.CUTOFF_L, FILTER.RESONANCE, FILTER.MODE, FILTER.ROUTE])
        this.applyFilter(field, this.filterRegs[field]);
      this.queue = [];
      this.overflow = false;
      return;
    }
    for (let n = 0; n < 16 && this.queue.length; n++) {
      const loc = this.queue.shift()!,
        value = this.queue.shift()!;
      if (loc === 1) this.master = value;
      else if (loc >= FILTER_LOC) this.applyFilter(loc - FILTER_LOC, value);
      else if (loc >= 16) this.apply((loc - 16) >> 4, (loc - 16) & 15, value);
    }
  }
  // audio_sync_voice_registers.
  private sync(voice: number): void {
    const b = voice * 16;
    for (const field of [
      REG.FREQ_L,
      REG.PULSE_WIDTH,
      REG.VOLUME,
      REG.ATTACK_DECAY,
      REG.SUSTAIN_RELEASE,
      REG.WAVEFORM,
      REG.MOD_SOURCE,
      REG.PAN,
      REG.CONTROL,
    ])
      this.apply(voice, field, this.regs[b + field]);
  }
  /** Applies a register value to the voice (audio_apply_register); the sequencer's writes come straight here. */
  private apply(voice: number, field: number, value: number): void {
    const b = voice * 16;
    this.regs[b + field] = value;
    const s = this.voices[voice];
    switch (field) {
      case REG.FREQ_L:
      case REG.FREQ_H:
        s.freq = this.regs[b] | (this.regs[b + 1] << 8);
        // (freq_q4 << 32) / (OUTPUT_RATE * 16), exactly: 2^32 / 768000 is 2^21 / 375.
        s.inc = s.freq ? Math.floor((s.freq * 2097152) / 375) : 0;
        break;
      case REG.PULSE_WIDTH:
        s.pulse = value;
        break;
      case REG.VOLUME:
        s.volume = value;
        break;
      case REG.ATTACK_DECAY:
        s.attack = value >> 4;
        s.decay = value & 15;
        break;
      case REG.SUSTAIN_RELEASE:
        s.sustain = value >> 4;
        s.release = value & 15;
        break;
      case REG.WAVEFORM:
        s.wave = value;
        break;
      case REG.MOD_SOURCE:
        s.modSource = value & (VOICE_COUNT - 1);
        break;
      case REG.PAN: {
        const pan = Math.max(PAN_MIN, Math.min(PAN_MAX, (value << 24) >> 24));
        s.panL = 64 - pan;
        s.panR = 64 + pan;
        break;
      }
      case REG.CONTROL: {
        const was = s.control & CONTROL_GATE,
          now = value & CONTROL_GATE;
        if (value & CONTROL_RESET_PHASE) {
          s.phase = 0;
          s.lfsr = LFSR_SEED;
        }
        if (!was && now) {
          s.adsr = ATTACK;
          s.vol = 0;
        } else if (was && !now) s.adsr = RELEASE;
        s.control = value;
        break;
      }
    }
  }
  /** Applies a filter register (audio_apply_register's filter block); the cutoff reads both bytes from RAM. */
  private applyFilter(field: number, value: number): void {
    const f = this.filter;
    switch (field) {
      case FILTER.CUTOFF_L:
      case FILTER.CUTOFF_H:
        f.cutoff = this.filterRegs[FILTER.CUTOFF_L] | (this.filterRegs[FILTER.CUTOFF_H] << 8);
        filterUpdate(f);
        break;
      case FILTER.RESONANCE:
        f.resonance = value;
        filterUpdate(f);
        break;
      case FILTER.MODE:
        f.mode = value;
        break;
      case FILTER.ROUTE:
        f.route = value;
        break;
    }
  }

  /** A track's bytes, as if written at its voice's track_base, then AUDIO_SEQ_LOAD. */
  loadTrack(voice: number, bytes: Uint8Array): void {
    this.seqs[voice] = { ...emptySequencer(), bytes, hasTrack: true };
  }
  start(mask: number): void {
    this.each(mask, (s) => {
      if (!s.hasTrack) return;
      s.running = true;
      s.taken = false;
      s.catchingUp = false;
    });
  }
  stop(mask: number): void {
    this.each(mask, (s, v) => {
      s.running = false;
      s.taken = false;
      s.catchingUp = false;
      this.gate(v, false);
    });
  }
  /** AUDIO_VOICE_TAKE: freeze a voice's track without silencing it. */
  take(mask: number): void {
    this.each(mask, (s) => {
      s.taken = true;
      s.takenAt = this.clock;
    });
  }
  /** AUDIO_VOICE_RELEASE: hand a voice back, caught up to where its track would be. */
  release(mask: number): void {
    this.each(mask, (s) => {
      if (!s.taken) return;
      s.taken = false;
      if (!s.running) return;
      const total = s.eventDuration - s.countdown + ((this.clock - s.takenAt) >>> 0);
      if (total < s.eventDuration) s.countdown = s.eventDuration - total;
      else {
        s.catchingUp = true;
        s.catchupRemaining = total - s.eventDuration;
      }
    });
  }
  isRunning(voice: number): boolean {
    return this.seqs[voice].running;
  }
  /** CUE(v): notes and rests decoded since the track was loaded. */
  noteIndex(voice: number): number {
    return this.seqs[voice].noteIndex & 0xffff;
  }
  /** Whether every voice has finished its release. */
  silent(): boolean {
    return this.voices.every((s) => s.adsr === RELEASE && s.vol === 0);
  }
  /** A voice's envelope level, 0-256. */
  level(voice: number): number {
    return this.voices[voice].vol >>> 16;
  }

  /**
   * Runs `count` ticks: each is audio_irq_handler's control step (register
   * writes, sequencer, envelopes) and then its OUTPUT_PER_TICK samples,
   * written as floats in [-1, 1) from sample `offset * OUTPUT_PER_TICK` in
   * `left` and `right` when given.
   */
  render(count: number, left?: Float32Array, right?: Float32Array, offset = 0): void {
    const voices = this.voices;
    for (let n = 0; n < count; n++) {
      this.clock = (this.clock + 1) >>> 0;
      if (this.queue.length || this.overflow) this.drain();
      for (let v = 0; v < VOICE_COUNT; v++) this.step(v);
      for (let v = 0; v < VOICE_COUNT; v++) envelopeStep(voices[v]);
      const gain = (this.master & 15) * 17,
        f = this.filter;
      for (let k = 0; k < OUTPUT_PER_TICK; k++) {
        // The oscillators step together, so SYNC and RING see their source's
        // same sample: every phase moves on (the noise clocks 16 times a
        // cycle), then hard sync restarts phases, then the waveforms are
        // read.
        let rising = 0;
        for (let v = 0; v < VOICE_COUNT; v++) {
          const s = voices[v],
            was = s.phase,
            now = (was + s.inc) >>> 0;
          s.phase = now;
          rising |= ((now & ~was) >>> 31) << v;
          if ((s.wave & WAVE_NOISE) !== 0 && (now ^ was) >>> 28 !== 0) clockLfsr(s);
        }
        for (let v = 0; v < VOICE_COUNT; v++) {
          const s = voices[v];
          if ((s.control & CONTROL_SYNC) !== 0 && (rising & (1 << s.modSource)) !== 0) s.phase = 0;
        }
        let l = 0,
          r = 0,
          fl = 0,
          fr = 0;
        for (let v = 0; v < VOICE_COUNT; v++) {
          const s = voices[v];
          let x = sample(s, voices[s.modSource].phase);
          x = (x * (s.vol >>> 16)) >> 8;
          x = (x * s.volume) >> 8;
          if (f.route & (1 << v)) {
            fl += (x * s.panL) >> 7;
            fr += (x * s.panR) >> 7;
          } else {
            l += (x * s.panL) >> 7;
            r += (x * s.panR) >> 7;
          }
        }
        if (f.route) {
          l += filterRun(f, fl, false);
          r += filterRun(f, fr, true);
        } else f.s1l = f.s2l = f.s1r = f.s2r = 0;
        l = (l * gain) >> 8;
        r = (r * gain) >> 8;
        const at = (offset + n) * OUTPUT_PER_TICK + k;
        if (left) left[at] = Math.max(OUT_MIN, Math.min(OUT_MAX, l)) / OUT_SCALE;
        if (right) right[at] = Math.max(OUT_MIN, Math.min(OUT_MAX, r)) / OUT_SCALE;
      }
    }
  }

  private each(mask: number, fn: (s: Sequencer, voice: number) => void): void {
    for (let v = 0; v < VOICE_COUNT; v++) if (mask & (1 << v)) fn(this.seqs[v], v);
  }
  /** The sequencer plays the gate (and restarts the phase with it); SYNC and RING stay as the program set them. */
  private gate(voice: number, on: boolean): void {
    const keep = this.voices[voice].control & (CONTROL_SYNC | CONTROL_RING);
    this.apply(voice, REG.CONTROL, keep | (on ? CONTROL_GATE | CONTROL_RESET_PHASE : 0));
  }
  private finish(voice: number): void {
    const s = this.seqs[voice];
    s.running = false;
    s.catchingUp = false;
    this.gate(voice, false);
    this.finishedTracks++;
  }
  private freq(voice: number, at: number): void {
    const b = this.seqs[voice].bytes;
    this.apply(voice, REG.FREQ_L, b[at + 1]);
    this.apply(voice, REG.FREQ_H, b[at + 2]);
  }
  /** A new note: the envelope restarts only on the gate's rising edge, so the gate drops first. */
  private note(voice: number, at: number): void {
    this.freq(voice, at);
    this.gate(voice, false);
    this.gate(voice, true);
  }
  private config(voice: number, at: number, op: number): void {
    const b = this.seqs[voice].bytes;
    switch (op) {
      case OP.SET_WAVE:
        this.apply(voice, REG.WAVEFORM, b[at + 1]);
        break;
      case OP.SET_ADSR:
        this.apply(voice, REG.ATTACK_DECAY, b[at + 1]);
        this.apply(voice, REG.SUSTAIN_RELEASE, b[at + 2]);
        break;
      case OP.SET_PAN:
        this.apply(voice, REG.PAN, b[at + 1]);
        break;
      case OP.SET_VOL:
        this.apply(voice, REG.VOLUME, b[at + 1]);
        break;
      case OP.SET_PULSE:
        this.apply(voice, REG.PULSE_WIDTH, b[at + 1]);
        break;
      case OP.SET_MOD: {
        const flags = b[at + 1],
          bit = 1 << voice,
          route = this.filterRegs[FILTER.ROUTE];
        this.apply(voice, REG.MOD_SOURCE, b[at + 2] & 3);
        // The gate stays as it is, and without RESET_PHASE nothing restarts.
        this.apply(
          voice,
          REG.CONTROL,
          (this.voices[voice].control & CONTROL_GATE) | (flags & (CONTROL_SYNC | CONTROL_RING)),
        );
        this.seqFilter(FILTER.ROUTE, flags & SEQ_MOD_FILTER ? route | bit : route & ~bit);
        break;
      }
      case OP.SET_FILTER:
        this.seqFilter(FILTER.CUTOFF_L, b[at + 1]);
        this.seqFilter(FILTER.CUTOFF_H, b[at + 2]);
        this.seqFilter(FILTER.RESONANCE, b[at + 3]);
        this.seqFilter(FILTER.MODE, b[at + 4]);
        break;
    }
  }
  /** A track's write to the filter block (audio_seq_write_filter): mirrored, then applied. */
  private seqFilter(field: number, value: number): void {
    this.filterRegs[field] = value;
    this.applyFilter(field, value);
  }
  /**
   * Starts the event at the cursor (audio_seq_apply_timed): a NOTE starts a
   * note, a REST gates off, and a TIE changes the pitch of the sounding note.
   * A TIE starts a note instead when the voice is released, or when catch-up
   * resumes on it, since the note it continued was skipped.
   */
  private event(voice: number, op: number, size: number, ticks: number, resume = false): void {
    const s = this.seqs[voice];
    const gated = (this.voices[voice].control & CONTROL_GATE) !== 0;
    if (op === OP.TIE && gated && !resume) this.freq(voice, s.cursor);
    else if (op === OP.NOTE || op === OP.TIE) this.note(voice, s.cursor);
    else this.gate(voice, false);
    s.noteIndex++;
    s.eventDuration = ticks;
    s.countdown = ticks - 1;
    s.cursor += size;
  }
  private step(voice: number): void {
    const s = this.seqs[voice];
    if (!s.running || s.taken) return;
    if (s.catchingUp) this.catchup(voice);
    else if (s.countdown > 0) s.countdown--;
    else this.advance(voice);
  }
  // audio_seq_advance: zero-duration opcodes apply at once, up to a budget of 32.
  private advance(voice: number): void {
    const s = this.seqs[voice];
    for (let budget = 32; ; budget--) {
      if (s.cursor < 0 || s.cursor >= s.bytes.length) {
        this.finish(voice);
        return;
      }
      const op = s.bytes[s.cursor],
        size = RECORD_SIZE[op] ?? 0;
      if (!size) {
        this.finish(voice);
        return;
      }
      if (isTimed(op)) {
        this.event(voice, op, size, eventTicks(s.bytes, s.cursor, op));
        return;
      }
      if (op === OP.JUMP) s.cursor = jumpTarget(s.bytes, s.cursor);
      else {
        this.config(voice, s.cursor, op);
        s.cursor += size;
      }
      if (budget === 0) {
        this.finish(voice);
        return;
      }
    }
  }
  // audio_seq_catchup_step: skips events wholly in the past, 8 per sample.
  private catchup(voice: number): void {
    const s = this.seqs[voice];
    for (let budget = 8; budget > 0 && s.catchingUp; budget--) {
      if (s.cursor < 0 || s.cursor >= s.bytes.length) {
        this.finish(voice);
        return;
      }
      const op = s.bytes[s.cursor],
        size = RECORD_SIZE[op] ?? 0;
      if (!size) {
        this.finish(voice);
        return;
      }
      if (op === OP.JUMP) {
        s.cursor = jumpTarget(s.bytes, s.cursor);
        continue;
      }
      if (isTimed(op)) {
        const ticks = eventTicks(s.bytes, s.cursor, op);
        if (ticks <= s.catchupRemaining) {
          s.catchupRemaining -= ticks;
          s.noteIndex++;
          s.cursor += size;
          continue;
        }
        s.catchingUp = false;
        this.event(voice, op, size, ticks, true);
        return;
      }
      this.config(voice, s.cursor, op);
      s.cursor += size;
    }
  }
}
