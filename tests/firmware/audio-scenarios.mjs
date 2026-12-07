// Scenarios that exercise every part of MIA's audio engine, shared by the
// firmware cross-check (audio-crosscheck.mjs), which plays them on the real
// audio.c, and the model tests (tests/audio.test.mjs), which hold Studio's
// engine to the hashes the firmware produced.
//
// A scenario is a list of commands, the same ones audio-harness.c reads:
// ['w', voice, field, value], ['m', volume], ['f', field, value] (the filter
// block), ['track', voice, bytes], ['start'|'stop'|'take'|'give', mask] and
// ['run', samples].

export function scenarios(audio) {
 const {REG, FRAME_SAMPLES, compileSong, soundWrites, generateSound, SOUND_PRESETS, noteFrequency} = audio;
 const write = (voice, field, value) => ['w', voice, field, value];
 const freq = (voice, f) => [write(voice, REG.FREQ_L, f & 255), write(voice, REG.FREQ_H, f >> 8)];
 const list = {};

 // Every waveform on its own voice, panned apart, with its own envelope and
 // volume; a sweep, a retrigger, a master fade and releases along the way.
 const voices = [];
 const setups = [[0x08, 0x00, 0xA4, -64, 255], [0x40, 0x13, 0xC5, 20, 200], [0x20, 0x26, 0x88, 63, 180], [0x10, 0x02, 0x03, -10, 230]];
 setups.forEach(([wave, ad, sr, pan, volume], v) => {
  voices.push(...freq(v, noteFrequency(45 + v * 7)), write(v, REG.PULSE_WIDTH, 64 + v * 40), write(v, REG.ATTACK_DECAY, ad), write(v, REG.SUSTAIN_RELEASE, sr),
   write(v, REG.WAVEFORM, wave), write(v, REG.PAN, pan & 255), write(v, REG.VOLUME, volume), write(v, REG.CONTROL, 3));
 });
 voices.push(['run', 3000]);
 for (let i = 0; i < 20; i++) voices.push(...freq(1, noteFrequency(52) + i * 97), ['run', 150]);
 voices.push(write(3, REG.WAVEFORM, 0x80), ...freq(3, noteFrequency(70)), ['run', 2000]);
 voices.push(write(0, REG.CONTROL, 0), write(2, REG.CONTROL, 0), ['m', 9], ['run', 4000]);
 voices.push(write(0, REG.CONTROL, 3), write(0, REG.WAVEFORM, 0x10), ['m', 15], ['run', 3000], write(1, REG.CONTROL, 0), write(3, REG.CONTROL, 0), ['run', 6000]);
 list.voices = voices;

 // A four-voice song through the compiler: instrument changes, legato, a
 // note held across the loop point, gaps, and two passes of the loop.
 const instruments = [
  {id: 'lead', name: 'Lead', wave: 0x40, pulse: 90, attack: 0, decay: 5, sustain: 9, release: 4, volume: 210},
  {id: 'bass', name: 'Bass', wave: 0x10, pulse: 128, attack: 1, decay: 3, sustain: 12, release: 2, volume: 255},
  {id: 'saw', name: 'Saw', wave: 0x20, pulse: 128, attack: 2, decay: 6, sustain: 7, release: 6, volume: 160},
  {id: 'sine', name: 'Sine', wave: 0x08, pulse: 128, attack: 3, decay: 4, sustain: 11, release: 7, volume: 190},
  {id: 'drum', name: 'Drum', wave: 0x80, pulse: 128, attack: 0, decay: 2, sustain: 0, release: 3, volume: 230},
 ];
 const song = {id: 's', name: 'Song', bpm: 150, stepsPerBeat: 4, beatsPerBar: 4, length: 32, loopStart: 6, voices: [
  {pan: -30, notes: [{step: 0, length: 2, pitch: 60, instrumentId: 'lead'}, {step: 2, length: 2, pitch: 64, instrumentId: 'lead'}, {step: 4, length: 4, pitch: 67, instrumentId: 'lead', legato: true},
   {step: 10, length: 3, pitch: 72, instrumentId: 'saw'}, {step: 13, length: 3, pitch: 71, instrumentId: 'saw', legato: true}, {step: 20, length: 12, pitch: 69, instrumentId: 'lead'}]},
  {pan: 30, notes: [0, 8, 16, 24].map((step, i) => ({step, length: 6, pitch: 36 + i * 2, instrumentId: 'bass'}))},
  {pan: 0, notes: [{step: 3, length: 10, pitch: 55, instrumentId: 'sine'}, {step: 16, length: 16, pitch: 57, instrumentId: 'sine'}]},
  {pan: 10, notes: Array.from({length: 16}, (_, i) => ({step: i * 2, length: 1, pitch: i % 4 === 2 ? 70 : 40, instrumentId: 'drum'}))},
 ]};
 const compiled = compileSong(song, instruments);
 const tracks = compiled.voices.flatMap((v, i) => v ? [['track', i, [...v.bytes]]] : []);
 list.song = [...tracks, ['start', 15], ['run', compiled.samples + (compiled.samples - compiled.loopSample) + 3000]];

 // A song that ends: the last events, END, and the releases after it.
 const once = {...song, loopStart: undefined, length: 20, voices: song.voices.map(v => ({...v, notes: v.notes.filter(n => n.step + n.length <= 20)}))};
 const onceCompiled = compileSong(once, instruments);
 list.once = [...onceCompiled.voices.flatMap((v, i) => v ? [['track', i, [...v.bytes]]] : []), ['start', 15], ['run', onceCompiled.samples + 12000]];

 // Every generated sound, written frame by frame as a driver writes it.
 const sounds = [];
 SOUND_PRESETS.forEach((preset, i) => {
  const writes = soundWrites({id: preset, name: preset, ...generateSound(preset, i + 1)});
  writes.forEach(frame => sounds.push(...frame.map(([field, value]) => write(0, field, value)), ['run', FRAME_SAMPLES]));
  sounds.push(['run', 6000]);
 });
 list.sounds = sounds;

 // A sound effect taking voice 1 from the song and giving it back: the
 // sequencer's catch-up. Then a stop and a restart from where it stopped.
 const take = [...tracks, ['start', 15], ['run', 7000], ['take', 2]];
 soundWrites({id: 'x', name: 'x', ...generateSound('laser', 3)}).forEach(frame => take.push(...frame.map(([field, value]) => write(1, field, value)), ['run', FRAME_SAMPLES]));
 take.push(['give', 2], ['run', 9000], ['take', 4], ['give', 4], ['run', 3000], ['stop', 9], ['run', 4000], ['start', 9], ['run', 9000]);
 list.take = take;

 // Hand-written tracks for what songs rarely produce: a NOTE straight after the
 // same NOTE, a TIE carrying a note on, a TIE after a REST starting its own,
 // and catch-up landing on a TIE while the voice still sounds.
 const {OP} = audio;
 const timed = (op, f, ticks) => [op, ...(op === OP.REST ? [] : [f & 255, f >> 8]), ticks & 255, (ticks >> 8) & 255, ticks >> 16];
 const tie0 = [OP.SET_ADSR, 0x52, 0xA4, ...timed(OP.NOTE, noteFrequency(57), 3000), ...timed(OP.NOTE, noteFrequency(57), 3000),
  ...timed(OP.TIE, noteFrequency(60), 3000), ...timed(OP.REST, 0, 1500), ...timed(OP.TIE, noteFrequency(64), 3000), OP.END];
 const tie1 = [OP.SET_ADSR, 0x61, 0xB5, ...timed(OP.NOTE, noteFrequency(45), 6000), ...timed(OP.TIE, noteFrequency(47), 6000),
  ...timed(OP.TIE, noteFrequency(48), 6000), OP.END];
 list.ties = [['track', 0, tie0], ['track', 1, tie1], ['start', 3], ['run', 2000], ['take', 2], ['run', 8000], ['give', 2], ['run', 14000]];

 // The waveform bits ($10 triangle, $20 saw, $40 pulse, $80 noise), alone
 // and combined, the sine among them; values that play nothing (a reserved
 // bit set); RESET_PHASE reseeding the
 // noise; noise at the top and bottom of the frequency range.
 const {CONTROL_SYNC, CONTROL_RING, FILTER} = audio;
 const sid = [];
 [[0x10, 45], [0x20, 52], [0x40, 57], [0x80, 70]].forEach(([wave, note], v) => {
  sid.push(...freq(v, noteFrequency(note)), write(v, REG.WAVEFORM, wave), write(v, REG.PULSE_WIDTH, 64), write(v, REG.ATTACK_DECAY, 0x05),
   write(v, REG.SUSTAIN_RELEASE, 0xA6), write(v, REG.PAN, (v * 40 - 60) & 255), write(v, REG.CONTROL, 3));
 });
 sid.push(['run', 3000]);
 for (let i = 0; i < 12; i++) sid.push(write(2, REG.PULSE_WIDTH, i * 22), ['run', 200]);
 sid.push(write(0, REG.WAVEFORM, 0x30), write(1, REG.WAVEFORM, 0x50), write(2, REG.WAVEFORM, 0x60), write(3, REG.WAVEFORM, 0x70), ['run', 3000]);
 sid.push(write(0, REG.WAVEFORM, 0x90), write(3, REG.WAVEFORM, 0xC0), write(1, REG.WAVEFORM, 0x48), write(2, REG.WAVEFORM, 0x18), ['run', 2000]);
 sid.push(write(1, REG.WAVEFORM, 0x21), write(2, REG.WAVEFORM, 5), ['run', 1000]);
 sid.push(write(3, REG.WAVEFORM, 0x80), ['run', 1500], write(3, REG.CONTROL, 3), ['run', 1500]);
 sid.push(...freq(3, 0xFFFF), ['run', 1500], ...freq(3, 3), ['run', 1500], ...freq(3, 0), ['run', 500]);
 sid.push(write(0, REG.CONTROL, 0), write(1, REG.CONTROL, 0), write(2, REG.CONTROL, 0), write(3, REG.CONTROL, 0), ['run', 6000]);
 list.sid = sid;

 // Hard sync and ring modulation: a saw synced to voice 0 while its own pitch
 // sweeps, ring-modulated triangles, MOD_SOURCE moved around, noise
 // restarted by sync, and a released source still driving
 // them. Then a sequencer track keeps RING through its notes.
 const mod = [];
 const voice = (v, wave, note, control, extra = []) => mod.push(...freq(v, noteFrequency(note)), write(v, REG.WAVEFORM, wave), write(v, REG.ATTACK_DECAY, 0x02),
  write(v, REG.SUSTAIN_RELEASE, 0xB4), write(v, REG.PAN, (v * 30 - 45) & 255), ...extra, write(v, REG.CONTROL, control));
 voice(0, 0x20, 40, 3, [write(0, REG.VOLUME, 90)]);
 voice(1, 0x20, 52, 3 | CONTROL_SYNC, [write(1, REG.MOD_SOURCE, 0)]);
 voice(2, 0x10, 64, 3 | CONTROL_RING);
 voice(3, 0x10, 59, 3 | CONTROL_RING, [write(3, REG.MOD_SOURCE, 0)]);
 mod.push(['run', 3000]);
 for (let i = 0; i < 24; i++) mod.push(...freq(1, noteFrequency(52) + i * 211), ['run', 120]);
 mod.push(write(1, REG.MOD_SOURCE, 3), write(2, REG.CONTROL, 1 | CONTROL_SYNC | CONTROL_RING), write(2, REG.WAVEFORM, 0x30), ['run', 3000]);
 mod.push(write(3, REG.WAVEFORM, 0x80), write(3, REG.CONTROL, 1 | CONTROL_SYNC), ['run', 2000], write(0, REG.CONTROL, 0), ['run', 4000]);
 mod.push(write(1, REG.MOD_SOURCE, 1), ['run', 1000], write(1, REG.CONTROL, 0), write(2, REG.CONTROL, 0), write(3, REG.CONTROL, 0), ['run', 5000]);
 const bell = [OP.SET_WAVE, 0x10, OP.SET_ADSR, 0x09, 0x0A, ...timed(OP.NOTE, noteFrequency(69), 3000), ...timed(OP.REST, 0, 1000),
  ...timed(OP.NOTE, noteFrequency(76), 3000), ...timed(OP.TIE, noteFrequency(74), 2000), OP.END];
 mod.push(write(1, REG.WAVEFORM, 0x10), ...freq(1, noteFrequency(57)), write(1, REG.CONTROL, 1), write(2, REG.CONTROL, CONTROL_RING),
  ['track', 2, bell], ['start', 4], ['run', 12000]);
 list.mod = mod;

 // The filter: low-pass on two voices with a cutoff sweep, then band-pass and
 // high-pass at full resonance, summed modes, MODE 0 silencing what it
 // routes, cutoffs past the top and at 0, a cutoff written one byte at a
 // time, the route cleared (resetting the states) and every voice routed.
 const filt = [];
 [[0x20, 45], [0x40, 52], [0x80, 60], [0x08, 64]].forEach(([wave, note], v) => {
  filt.push(...freq(v, noteFrequency(note)), write(v, REG.WAVEFORM, wave), write(v, REG.ATTACK_DECAY, 0x03), write(v, REG.SUSTAIN_RELEASE, 0xC5),
   write(v, REG.PAN, (v * 40 - 60) & 255), write(v, REG.CONTROL, 3));
 });
 const cutoff = hz => [['f', FILTER.CUTOFF_L, hz & 255], ['f', FILTER.CUTOFF_H, hz >> 8]];
 filt.push(...cutoff(800), ['f', FILTER.RESONANCE, 0], ['f', FILTER.MODE, 1], ['f', FILTER.ROUTE, 3], ['run', 3000]);
 for (let hz = 200; hz <= 12000; hz = Math.round(hz * 1.35 + 7)) filt.push(...cutoff(hz), ['run', 150]);
 filt.push(['f', FILTER.RESONANCE, 255], ['f', FILTER.MODE, 2], ...cutoff(1500), ['run', 2000]);
 for (let res = 0; res <= 255; res += 51) filt.push(['f', FILTER.RESONANCE, res], ['run', 300]);
 filt.push(['f', FILTER.MODE, 4], ...cutoff(3000), ['run', 2000], ['f', FILTER.MODE, 5], ['run', 2000], ['f', FILTER.MODE, 7], ['run', 2000]);
 filt.push(['f', FILTER.MODE, 0], ['run', 1500], ['f', FILTER.MODE, 1], ...cutoff(0xFFFF), ['run', 1500], ...cutoff(0), ['run', 1500]);
 filt.push(['f', FILTER.CUTOFF_L, 0x34], ['run', 700], ['f', FILTER.CUTOFF_H, 0x12], ['run', 700], ['f', FILTER.CUTOFF_L, 0x9B], ['run', 700]);
 filt.push(['f', FILTER.ROUTE, 0], ['run', 1000], ['f', FILTER.RESONANCE, 230], ['f', FILTER.MODE, 3], ...cutoff(1234), ['f', FILTER.ROUTE, 15], ['m', 12], ['run', 4000]);
 filt.push(write(0, REG.CONTROL, 0), write(1, REG.CONTROL, 0), write(2, REG.CONTROL, 0), write(3, REG.CONTROL, 0), ['run', 6000]);
 list.filter = filt;

 // More writes than the live-write queue holds: MIA drops the queue and
 // resyncs every voice, MOD_SOURCE and the filter from RAM.
 const flood = [];
 for (let v = 0; v < 4; v++) flood.push(...freq(v, noteFrequency(48 + v * 5)), write(v, REG.WAVEFORM, [0x20, 0x10, 0x40, 0x08][v]), write(v, REG.CONTROL, 3));
 flood.push(['run', 1000]);
 for (let i = 0; i < 40; i++) flood.push(write(i & 3, REG.PULSE_WIDTH, i * 6), write(i & 3, REG.VOLUME, 255 - i * 3));
 flood.push(write(2, REG.MOD_SOURCE, 1), write(2, REG.CONTROL, 1 | CONTROL_RING | CONTROL_SYNC), ...cutoff(2000), ['f', FILTER.RESONANCE, 180],
  ['f', FILTER.MODE, 1], ['f', FILTER.ROUTE, 5], ['run', 4000], write(0, REG.CONTROL, 0), write(1, REG.CONTROL, 0), write(2, REG.CONTROL, 0), write(3, REG.CONTROL, 0), ['run', 4000]);
 list.flood = flood;

 // A song with combined-waveform instruments through the compiler, voice 0
 // filtered, and a sound effect stepping through waveforms taking voice 3
 // from it.
 const sidInstruments = [
  {id: 'tri', name: 'Tri', wave: 0x10, pulse: 128, attack: 0, decay: 5, sustain: 9, release: 4, volume: 220},
  {id: 'saw', name: 'Saw', wave: 0x20, pulse: 128, attack: 1, decay: 3, sustain: 12, release: 2, volume: 200},
  {id: 'pls', name: 'Pls', wave: 0x40, pulse: 40, attack: 0, decay: 6, sustain: 7, release: 6, volume: 180},
  {id: 'mix', name: 'Mix', wave: 0x50, pulse: 100, attack: 2, decay: 4, sustain: 11, release: 7, volume: 230},
  {id: 'hat', name: 'Hat', wave: 0x80, pulse: 128, attack: 0, decay: 1, sustain: 0, release: 1, volume: 210},
 ];
 const sidSong = {...song, voices: [
  {pan: -20, notes: [0, 4, 8, 12, 16, 20, 24, 28].map((step, i) => ({step, length: 3, pitch: 36 + (i % 4) * 3, instrumentId: 'saw'}))},
  {pan: 20, notes: [{step: 0, length: 6, pitch: 60, instrumentId: 'tri'}, {step: 6, length: 6, pitch: 64, instrumentId: 'mix'}, {step: 14, length: 10, pitch: 67, instrumentId: 'pls'}]},
  {pan: 0, notes: [{step: 2, length: 12, pitch: 55, instrumentId: 'mix'}, {step: 16, length: 14, pitch: 57, instrumentId: 'tri', legato: false}]},
  {pan: 5, notes: Array.from({length: 16}, (_, i) => ({step: i * 2, length: 1, pitch: 60 + (i % 3) * 7, instrumentId: 'hat'}))},
 ]};
 const sidCompiled = compileSong(sidSong, sidInstruments);
 const sidTracks = sidCompiled.voices.flatMap((v, i) => v ? [['track', i, [...v.bytes]]] : []);
 const zap = {id: 'z', name: 'z', attack: 0, decay: 4, sustain: 8, release: 3, pan: 10,
  frames: Array.from({length: 24}, (_, i) => ({freq: noteFrequency(84 - i * 2), volume: 240 - i * 6, pulse: 30 + i * 8, wave: [0x40, 0x80, 0x60, 0x10][i % 4], gate: i < 20}))};
 const sidtrack = [...cutoff(1100), ['f', FILTER.RESONANCE, 140], ['f', FILTER.MODE, 1], ['f', FILTER.ROUTE, 1], ...sidTracks, ['start', 15], ['run', 9000], ['take', 8]];
 soundWrites(zap).forEach(frame => sidtrack.push(...frame.map(([field, value]) => write(3, field, value)), ['run', FRAME_SAMPLES]));
 sidtrack.push(['give', 8], ['run', sidCompiled.samples + 6000]);
 list.sidsong = sidtrack;

 // A song whose instruments use the sequencer's SET_MOD and SET_FILTER (ring
 // and sync from the previous voice, voices in and out of the song's filter)
 // and start frames (a drum kit: a noise click, then a falling tone), looping
 // so the filter and the settings are sent again at the loop start.
 const modInstruments = [
  {id: 'kick', name: 'Kick', wave: 0x10, pulse: 128, attack: 0, decay: 4, sustain: 0, release: 2, volume: 255,
   frames: [{wave: 0x80, pitch: 72, fixed: true}, {wave: 0x10, pitch: 12}, {wave: 0x10, pitch: 5}]},
  {id: 'snare', name: 'Snare', wave: 0x80, pulse: 128, attack: 0, decay: 3, sustain: 0, release: 2, volume: 220,
   frames: [{wave: 0x40, pitch: 0}, {wave: 0x80, pitch: 84, fixed: true}]},
  {id: 'bell', name: 'Bell', wave: 0x10, pulse: 128, attack: 0, decay: 9, sustain: 4, release: 8, volume: 210, ring: true},
  {id: 'sync', name: 'Sync', wave: 0x20, pulse: 128, attack: 1, decay: 5, sustain: 10, release: 4, volume: 190, sync: true, filter: true},
  {id: 'pad', name: 'Pad', wave: 0x60, pulse: 90, attack: 2, decay: 6, sustain: 11, release: 6, volume: 200, filter: true},
 ];
 const modSong = {...song, loopStart: 8, filter: {cutoff: 900, resonance: 200, mode: 1}, voices: [
  {pan: -30, notes: [0, 4, 8, 12, 16, 20, 24, 28].map((step, i) => ({step, length: 2, pitch: 36, instrumentId: i % 2 ? 'snare' : 'kick'}))},
  {pan: 30, notes: [{step: 0, length: 8, pitch: 69, instrumentId: 'bell'}, {step: 8, length: 8, pitch: 74, instrumentId: 'sync'}, {step: 16, length: 16, pitch: 72, instrumentId: 'bell'}]},
  {pan: 0, notes: [{step: 0, length: 12, pitch: 48, instrumentId: 'pad'}, {step: 12, length: 12, pitch: 52, instrumentId: 'sync'}, {step: 24, length: 8, pitch: 55, instrumentId: 'pad', legato: true}]},
  {pan: 10, notes: [{step: 2, length: 1, pitch: 30, instrumentId: 'kick'}, {step: 3, length: 6, pitch: 60, instrumentId: 'snare'}]},
 ]};
 const modCompiled = compileSong(modSong, modInstruments);
 list.modsong = [...modCompiled.voices.flatMap((v, i) => v ? [['track', i, [...v.bytes]]] : []), ['start', 15],
  ['run', modCompiled.samples * 2 - modCompiled.loopSample + 3000]];
 return list;
}

/** Plays a scenario on Studio's engine; returns [left, right] pairs as the chip's signed PWM levels. */
export function runEngine(audio, scenario) {
 const engine = new audio.MiaEngine(), out = [];
 for (const [command, ...args] of scenario) {
  if (command === 'w') engine.write(...args);
  else if (command === 'm') engine.setMaster(args[0]);
  else if (command === 'f') engine.writeFilter(...args);
  else if (command === 'track') engine.loadTrack(args[0], Uint8Array.from(args[1]));
  else if (command === 'start') engine.start(args[0]);
  else if (command === 'stop') engine.stop(args[0]);
  else if (command === 'take') engine.take(args[0]);
  else if (command === 'give') engine.release(args[0]);
  else if (command === 'run') {
   const samples = args[0] * audio.OUTPUT_PER_TICK, left = new Float32Array(samples), right = new Float32Array(samples);
   engine.render(args[0], left, right);
   for (let i = 0; i < samples; i++) out.push([Math.round(left[i] * 512), Math.round(right[i] * 512)]);
  }
 }
 return out;
}

export function scenarioText(scenario) {
 return scenario.map(([command, ...args]) => command === 'track' ? `track ${args[0]} ${args[1].map(b => b.toString(16).padStart(2, '0')).join('')}` : [command, ...args].join(' ')).join('\n') + '\n';
}

/** FNV-1a over the samples, so a test can hold a long render to a short fixture. */
export function hash(samples) {
 let h = 0x811c9dc5;
 for (const [l, r] of samples) for (const v of [l & 0xffff, r & 0xffff]) for (const byte of [v & 255, v >> 8]) { h ^= byte; h = Math.imul(h, 0x01000193) >>> 0; }
 return h.toString(16).padStart(8, '0');
}
