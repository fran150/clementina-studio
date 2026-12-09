# Audio: sounds, songs and instruments

How Studio models MIA's audio, why it has two audio editors, and exactly what
a song and a sound effect become. This is to audio what [model.md](model.md)
is to graphics. The hardware sources are clementina-mia's
`src/mia/audio/audio.c`, `docs/audio.md`, `docs/audio-sequencer.md` and
`docs/audio-programmer-guide.md`, and clementina-rom's `docs/basic-sound.md`.

## What the hardware has

MIA's audio is a small programmable sound generator, not sample playback:
four voices mixed to stereo 10-bit PWM at 48 000 samples a second, on a clock
of 24 000 ticks a second. Register writes, the sequencer and the envelopes step
once per tick; the oscillators run on every output sample. Everywhere below, a
"sample" of time — a duration, a song position, `SAMPLE_RATE` — means one of
those 24 kHz ticks, and the engine plays two output samples for each. Each voice
is a 16-byte register record at `$12010 + 16·v`:

| Register | Range | Meaning |
| --- | --- | --- |
| `FREQ_L`/`FREQ_H` | 0–65535 | Frequency in Hz × 16 (12.4 fixed point), under 4096 Hz |
| `WAVEFORM` | bits | Sine `$08`, and the SID's triangle `$10`, saw `$20`, pulse `$40` and noise `$80` (pitched, 16 values a cycle); several combine, and 0 is silent |
| `PULSE_WIDTH` | 0–255 | Where the pulse goes high; 128 is square |
| `ATTACK_DECAY`, `SUSTAIN_RELEASE` | four nibbles | Attack, decay and release are rates (2 ms to 24 s); sustain is a level |
| `VOLUME` | 0–255 | A linear trim after the envelope |
| `PAN` | −64–63 | A linear balance |
| `CONTROL` | gate, reset phase, sync, ring | The gate's rising edge starts the attack, its falling edge the release; `SYNC` and `RING` take their source from `MOD_SOURCE` |
| `MOD_SOURCE` | 0–3 | The voice that drives this one's sync and ring modulation; the previous voice after reset |

A master `AUDIO_VOLUME`, 0–15, scales the mix. A filter block at `$12050`
(cutoff in Hz, resonance, low/band/high-pass mode, a routing bit per voice)
runs a state-variable filter on the routed voices before the mix.

Studio's instruments and sound effects use every waveform, alone or
combined. An instrument can also use hard sync and ring modulation from the
previous voice and go through the song's filter, and can start each note with
up to 8 frames of their own waveform and pitch: a drum is a frame of noise and
then a tone. Sound effects leave `SYNC`, `RING`, `MOD_SOURCE` and the filter
as they are. The engine models them all, sample for sample (see Preview
fidelity).

A voice is driven one of two ways:

- **The background sequencer.** Each voice can run a *track*: bytes in MIA
  RAM of `NOTE` and `TIE` (frequency and duration) and `REST` (duration), where
  durations are 24-bit sample counts, and the zero-duration opcodes
  `SET_WAVE`, `SET_ADSR`, `SET_PULSE`, `SET_VOL`, `SET_PAN`, `SET_MOD` (a
  voice's sync, ring, filter routing and modulating voice) and `SET_FILTER`
  (the shared filter's cutoff, resonance and mode). A track ends
  with `END`, or loops with a `JUMP`. Once `AUDIO_SEQ_START` starts the
  tracks, MIA plays them on its own. The 6502 pays nothing per note.
- **Program writes.** A program writes a voice's registers through its
  index. The writes reach the engine through a 63-entry queue, 16 of them at
  the top of each sample. `AUDIO_VOICE_TAKE` (`VTAKE`) freezes a voice's
  track, without silencing it, so a program can drive the voice.
  `AUDIO_VOICE_RELEASE` (`VGIVE`) hands the voice back, caught up to where
  its track would be had it kept running.

Three details of the firmware shape everything below.

1. **Every `NOTE` attacks; a `TIE` doesn't.** `NOTE` drops the gate and
   raises it again, so its envelope starts over even straight after another
   `NOTE`, and it resets the oscillator's phase. `TIE` changes only the
   frequency of the note that is sounding: the envelope carries on and the
   phase is kept. A `TIE` on a released voice has nothing to carry on and
   starts a note, as `NOTE` does.
2. **The sequencer holds an event for exactly its duration field.** The
   sample that decodes the event counts, and a duration of 0 still takes that
   sample. clementina-6502's `audio_sequencer_test.go` asserts the same
   timing.
3. **The sequencer changes registers only at its events.** A pitch slide on
   it is a run of `TIE`s, one per step. A program writing `FREQ_L`/`FREQ_H`
   directly changes the pitch whenever it writes.

## Two editors, one engine

Music and sound effects are made of the same voice registers. The hardware
plays them through two different paths, though, and that difference decides
what each one is:

- A **song** runs on the sequencer: up to four voices at once, notes on a
  musical grid, a loop, no cost to the game. It changes a voice's registers
  only at its events: the notes, ties and `SET_` opcodes of its tracks.
- A **sound effect** is what a program writes to one voice, frame by frame:
  pitch sweeps, volume and pulse-width moves, a noise burst turning into a
  tone. It is written by a small driver, on a voice the song leaves free or
  on one it takes with `VTAKE` for a moment.

So Studio has a **Sounds** editor, which edits registers per frame on lanes,
and a **Music** editor, which edits notes on a piano roll. What they share
is real:

- **One engine.** Both preview on `MiaEngine` in
  `packages/assets/audio/engine.ts`, a port of `audio.c`.
- **One envelope.** Both editors show the envelope as the engine runs it.
- **One vocabulary.** Voice, frame, wave, pulse, volume and pan mean the same
  in both, and the register names in this document.

## Naming

| Studio term | Means | Hardware |
| --- | --- | --- |
| voice | one of four, numbered 0–3 | a register record; one track |
| instrument | waveform, pulse width, envelope and volume, sync, ring and the filter, and start frames, named | what `SET_WAVE`, `SET_ADSR`, `SET_PULSE`, `SET_VOL` and `SET_MOD` put on a voice; its start frames, a `SET_WAVE` and 1/60 s of `NOTE` or `TIE` each |
| song | four voices of notes on a step grid, a tempo, a loop and a filter with its cutoff lane | four tracks started together; the filter is a `SET_FILTER` on the first one, and the lane more of them on that track, splitting its notes into `TIE`s and its rests where the cutoff changes |
| note | a pitch, a start and a length in steps, an instrument, legato or not | a `NOTE`, or a `TIE` when it is legato |
| sound | one voice's registers for each 60 Hz frame, with one envelope and pan | what a driver writes to the voice it takes |
| frame | 1/60 s: 400 samples | one tick of `TI`, the machine's 60 Hz clock |

Pitches are semitones from C0 to B7 (0–95), the ROM's `NOTE` range. Studio
tunes them in exact equal temperament with A4 = 440 Hz: `round(Hz × 16)`,
the values in clementina-mia's programmer guide. The ROM builds its `NOTE`
table by doubling a rounded octave 0, which drifts a few cents sharp in the
top octaves.

## Songs

A song has a tempo in beats per minute (20–400), a number of steps per beat
(1, 2, 3, 4, 6 or 8), beats per bar for the grid, a length of up to 4096
steps, and an optional loop start. It always has four voices, since MIA has
four. Each voice has a pan and a list of notes that never overlap: a voice
plays one note at a time. A voice without notes compiles to nothing and stays
free for sound effects.

`compileSong` turns a song into one track per voice, which is the whole
recipe for its bytes:

- **Time.** Steps become samples once, at the song's tempo. Each step
  boundary is rounded, rather than each duration, so every voice keeps the
  same clock: a boundary falls on the same sample in every track. Every
  event's duration field is its length in samples. Events longer than
  2²⁴ − 1 samples are split.
- **Pan.** A `SET_PAN` opens each track.
- **Instruments.** Before each note come the `SET_*` opcodes for what its
  instrument changes on the voice. Nothing is assumed at the start of a
  track, nor at the loop start, where playback arrives from two places.
- **Articulation.** A note is a `NOTE`, which starts it with its own
  attack, even straight after another note. A **legato** note right after
  another is a `TIE`: it changes the pitch of the sounding note without a
  new attack, the way a tied or slurred note would. A legato note after a
  rest, or first on its voice, has nothing to carry on and is a `NOTE`.
- **Loop.** A note held across the loop start is split there, and its
  second part is a `TIE`, so the first pass hears one note. The track
  ends with a `JUMP` back to the loop start, or with `END`. The loop body
  has the same length in samples in every voice, so the voices stay
  together through every pass.

The Song panel shows each voice's size in bytes as it would sit in MIA RAM.

## Sound effects

A sound has an envelope, a pan, and 1 to 600 frames. Each frame holds a
frequency, a volume, a pulse width, a waveform and the gate. `soundWrites`
is what a driver writes, frame by frame:

- On the first frame, the whole register record.
- On each later frame, only the registers that change.
- Raising the gate also resets the phase, as the ROM's `NOTE` does, so each
  attack starts the same way.
- After the last frame, the gate falls, and the release plays out.

The Generate buttons make the effects games ask for most, sfxr-style: blip,
coin, jump, laser, explosion, hit, power-up and random. Each click is a new
take, from a new seed. `generateSound(preset, seed)` makes the same sound
again from the same seed. Explosions and hits use the noise, and random
picks combined waveforms too.

## Preview fidelity

`MiaEngine` reproduces `audio.c` sample for sample:

- the sine table and the oscillators;
- the waveforms and their combinations, and the noise's shift register,
  clocked 16 times a cycle;
- hard sync and ring modulation from each voice's `MOD_SOURCE`;
- the filter: its cutoff table, coefficients and integer state-variable
  filter, in stereo, and the states' reset while nothing is routed;
- the envelope's rate and level tables;
- the fixed-point gain, pan and master stages, and the 10-bit clamp;
- the live-write queue, including the filter block, and the resync from
  RAM when it overflows;
- the sequencer, with its budgets and the `VOICE_RELEASE` catch-up.

`npm run test:firmware` holds it to that. It compiles clementina-mia's own
`audio.c` on the desktop, against the stub headers in `tests/firmware/`, and
plays every scenario in `tests/firmware/audio-scenarios.mjs` on both the
firmware and the engine. It compares every sample. The scenarios exercise
each waveform, envelopes, pan and master volume, the write queue, compiled
songs with legato and loops, every generated sound, and a sound taking a
voice from a song and giving it back. Six more cover the combined
waveforms and those that play nothing (`sid`), sync and ring modulation,
including a track keeping `RING` through its notes (`mod`), the filter's
modes, cutoffs and resonance (`filter`), a queue overflow (`flood`), a song
and a sound in combined waveforms with the filter on (`sidsong`), and a song
whose instruments use sync, ring, the filter and start frames (`modsong`). The firmware's output hashes are
recorded in `tests/audio.test.mjs`, so `npm test` checks the engine without
the firmware checkout. Rerun the cross-check when the firmware's audio
changes.

Not modeled: the PWM output stage and its filtering, and the timing of the
6502 that issues the commands. A song played from partway through is first
run silently from its start up to that point, so every register and envelope
is where the chip would have it. Muting a voice while previewing leaves its
track unloaded.

## Authoring versus output

Stored in the project: instruments, songs and sounds.

Exported by the Builder tab, through the SDK's copy of the compiler:

- each song's tracks, with the bytes `compileSong` produces;
- each sound's frames, with a driver that writes them as `soundWrites` does.

Not exported: which voice is being drawn on, mutes, the cursor, zoom, and
snap. They are editor state.

## Build step

Built: the Builder tab includes songs and sounds like any other asset. See
[`clementina-sdk/docs/gamedev/builder.md`](../../clementina-sdk/docs/gamedev/builder.md).
For audio:

- **Songs.** A song is a file holding its compiled tracks, and a slot in MIA RAM
  gives it a default address. `PlaySong` points each voice at its track with
  `AUDIO_SEQ_SET_BASE<v>`, loads the tracks, then starts the voices together.
- **Sounds.** A sound is a file of `soundWrites` frames. `PlaySound` takes a
  voice, and `TickSound` writes one frame per call. Both are in the runtime
  library.
- **Voices.** Which voices a song leaves free for sound effects is the game's
  decision. It says which voice each `PlaySound` uses.

## Editors

**Sounds.** A library of sounds on the left. The frames run across five
lanes:

- pitch, on a log scale that snaps to semitones while Snap is on;
- volume and pulse width, dimmed on frames whose waveform has no pulse;
- waveform, a row for each waveform bit;
- gate.

The pencil (B) draws values, the line (L) drags an even ramp (an even pitch
sweep, a volume fade), and the eraser (E) and a painting tool's right button
write 0. In the waveform lane, each row stacks its waveform on the frame's,
combining them; erasing a row takes just that waveform out. The Select tool (S) takes a range of frames to copy, cut, paste,
duplicate or delete. The right rail reverses the frames (Shift+H), inverts
their pitch (Shift+V) and transposes them (↑ and ↓; Shift for an octave);
these act on the whole sound when no frames are selected. The Sound panel on
the right holds the envelope with its curve, the pan, the length, the
Generate buttons, and a readout of the frame under the pointer.

**Music.** Songs and instruments are libraries on the left. The main area
holds:

- a voice strip, which picks the voice to draw on (1–4) and mutes voices for
  the preview;
- a piano roll, where the other voices show dimmed behind the one being
  drawn on;
- a transport under the roll.

The pencil adds a note of the last length, and dragging sizes it. It drags
a note to move it and its end to resize it; right-click erases. Notes placed
on a voice cut whatever they land on, since a voice plays one note at a
time. The Select tool (S) boxes notes. ← and → move them a step; ↑ and ↓
transpose them (Shift for an octave); Shift+H reverses them in time and
Shift+V inverts them; L makes them legato, drawn joined to the note before.
Clicking an instrument gives it to the selected notes.

The ruler sets the cursor that playing and pasting start from. Its
right-click menu plays from there or sets the loop. The Song panel holds the
tempo, step size, meter, length, loop, the filter (cutoff, resonance and
mode; the song sets it when it starts if any of its instruments go through
it), each voice's pan and the sequencer sizes. The Instrument panel holds the
waveform (a checkbox for each; check several to combine them), pulse width,
volume, sync, ring and the filter, the start frames (each a waveform and a
pitch, in semitones from the note or a fixed note) and the envelope. A new
project's kit is Lead, Bass, Keys, and Kick, Snare and Hat made of start
frames. Click the roll's keyboard to hear the instrument, frames and filter
included. A song plays on
from wherever it is when it is edited.

Space plays and stops in both editors when tapped, and pans while held, as
it does on every canvas.
