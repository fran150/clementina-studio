// Instruments: the properties panel (waveform, pulse width, volume and
// envelope, heard as they change) and the instrument library's new,
// duplicate, delete, choose and rename.
import { StudioAudio } from '../audio-shared.js';
import { clampIndex, copyAsset, newId } from '../domain/assets.js';
import { SYMBOL_NAME, canRename, freshName } from '../domain/names.js';
import { $ } from '../dom.js';
import { instruments, songs } from '../state.js';
import { markDirty, setStatus } from '../status.js';
import { StudioShell } from '../studio-shell.js';
import { A, checkpoint, edit, instrument, mu } from './model.js';
import { selected } from './notes.js';
import { hear, replay } from './playback.js';

/** Changes one of the instrument's settings as a slider moves. */
function tweak(label, key, value, first) {
  const i = instrument();
  if (!i) return;
  if (first) checkpoint(label, ['instruments']);
  i[key] = value;
  markDirty();
  renderInstrumentProps();
}
// Hearing an instrument as it changes: once a slider is let go, or a pick made.
function sample() {
  const i = instrument();
  if (i) hear(60, i.id);
}

/**
 * The waveform checkboxes, one per WAVEFORM bit: checking several combines
 * them. They come from the audio module, once it has loaded.
 */
function waveChoices() {
  const a = A();
  if (!a || $('muWave').children.length) return;
  $('muWave').replaceChildren(
    ...a.WAVES.map(([bit, name]) => {
      const box = document.createElement('input'),
        label = document.createElement('label');
      box.type = 'checkbox';
      box.value = String(bit);
      box.onchange = () => {
        const i = instrument();
        if (!i) return;
        edit('Change the waveform', () => (i.wave = box.checked ? i.wave | bit : i.wave & ~bit), [
          'instruments',
        ]);
        sample();
      };
      label.append(box, name);
      return label;
    }),
  );
  renderInstrumentProps();
}

// A relative start frame turned fixed plays the note it would play on C4.
const FIXED_FROM = 48;
const MOD_NAMES = { sync: 'sync', ring: 'ring modulation', filter: 'the filter' };

/** Changes start frame `k` of the open instrument as one undoable edit. */
function editFrame(label, k, fn) {
  const i = instrument();
  if (!i?.frames?.[k]) return;
  edit(label, () => fn(i.frames[k], i), ['instruments']);
  sample();
}
/** One start frame's row: its waveform, its pitch, whether it is fixed, and remove. */
function frameRow(frame, k) {
  const a = A(),
    row = document.createElement('div'),
    no = document.createElement('span'),
    wave = document.createElement('select'),
    pitch = document.createElement('input'),
    fixed = document.createElement('input'),
    fixedLabel = document.createElement('label'),
    out = document.createElement('output'),
    remove = document.createElement('button');
  row.className = 'muFrame';
  no.textContent = String(k + 1);
  const choices = a.WAVES.map(([bit, name]) => ({ bit, name: /** @type {string} */ (name) }));
  if (!choices.some((c) => c.bit === frame.wave))
    choices.push({ bit: frame.wave, name: a.waveName(frame.wave) });
  wave.replaceChildren(...choices.map((c) => new Option(c.name, String(c.bit))));
  wave.value = String(frame.wave);
  wave.setAttribute('aria-label', `Frame ${k + 1} waveform`);
  wave.onchange = () => editFrame('Change a start frame', k, (f) => (f.wave = Number(wave.value)));
  pitch.type = 'number';
  pitch.min = frame.fixed ? '0' : '-95';
  pitch.max = '95';
  pitch.value = String(frame.pitch);
  pitch.setAttribute(
    'aria-label',
    frame.fixed ? `Frame ${k + 1} note` : `Frame ${k + 1} semitones from the note`,
  );
  pitch.onchange = () => {
    const n = Number(pitch.value);
    if (!Number.isInteger(n) || n < Number(pitch.min) || n > 95) {
      setStatus(
        frame.fixed
          ? 'A fixed frame plays a note, 0 to 95.'
          : 'A frame is -95 to 95 semitones from the note.',
      );
      renderInstrumentProps();
      return;
    }
    editFrame('Change a start frame', k, (f) => (f.pitch = n));
  };
  fixed.type = 'checkbox';
  fixed.checked = !!frame.fixed;
  fixed.onchange = () =>
    editFrame(fixed.checked ? 'Fix a start frame' : 'Make a start frame relative', k, (f) => {
      if (fixed.checked) {
        f.fixed = true;
        f.pitch = Math.min(95, Math.max(0, FIXED_FROM + f.pitch));
      } else {
        delete f.fixed;
        f.pitch -= FIXED_FROM;
      }
    });
  fixedLabel.title = 'Play a note of its own instead of one relative to the note';
  fixedLabel.append(fixed, 'Fixed');
  out.textContent = frame.fixed
    ? a.noteName(frame.pitch)
    : frame.pitch > 0
      ? `+${frame.pitch}`
      : String(frame.pitch);
  remove.type = 'button';
  remove.textContent = '×';
  remove.setAttribute('aria-label', `Remove frame ${k + 1}`);
  remove.onclick = () =>
    editFrame('Remove a start frame', k, (f, i) => {
      i.frames.splice(k, 1);
      if (!i.frames.length) delete i.frames;
    });
  row.append(no, wave, pitch, fixedLabel, out, remove);
  return row;
}

/** Fills the waveform choices and wires the instrument's settings. */
export function instrumentProps() {
  waveChoices();
  document.addEventListener('miaaudioready', waveChoices);
  for (const box of $('muMod').querySelectorAll('input'))
    box.onchange = () => {
      const i = instrument();
      if (!i) return;
      edit(
        `${box.checked ? 'Turn on' : 'Turn off'} ${MOD_NAMES[box.value]}`,
        () => (box.checked ? (i[box.value] = true) : delete i[box.value]),
        ['instruments'],
      );
      sample();
    };
  $('muFrameAdd').onclick = () => {
    const i = instrument();
    if (!i || (i.frames?.length ?? 0) >= A().MAX_INSTRUMENT_FRAMES) return;
    // A first frame is a noise click, the start of a drum.
    edit(
      'Add a start frame',
      () => (i.frames ??= []).push({ wave: i.frames.length ? i.wave : A().WAVE_NOISE, pitch: 0 }),
      ['instruments'],
    );
    sample();
  };
  StudioAudio.bindRange($('muPulse'), (value, first) =>
    tweak('Change the pulse width', 'pulse', value, first),
  );
  StudioAudio.bindRange($('muVolume'), (value, first) =>
    tweak('Change the volume', 'volume', value, first),
  );
  StudioAudio.bindEnvelope('muEnv_', (key, value, first) =>
    tweak('Change the envelope', key, value, first),
  );
  for (const id of [
    'muPulse',
    'muVolume',
    'muEnv_attack',
    'muEnv_decay',
    'muEnv_sustain',
    'muEnv_release',
  ])
    $(id).addEventListener('change', () => {
      mu.render();
      replay();
      if (!StudioAudio.playing()) sample();
    });
}
/** Shows the instrument's settings and envelope. */
export function renderInstrumentProps() {
  const i = instrument();
  $('muInstrumentName').textContent = i
    ? `${i.name} — used by ${songs.reduce((n, s) => n + s.voices.reduce((m, v) => m + v.notes.filter((x) => x.instrumentId === i.id).length, 0), 0)} notes`
    : 'No instruments yet.';
  for (const id of [
    'muPulse',
    'muVolume',
    'muEnv_attack',
    'muEnv_decay',
    'muEnv_sustain',
    'muEnv_release',
  ])
    $(id).disabled = !i;
  for (const box of $('muWave').querySelectorAll('input')) {
    box.disabled = !i;
    box.checked = !!i && (i.wave & Number(box.value)) !== 0;
  }
  for (const box of $('muMod').querySelectorAll('input')) {
    box.disabled = !i;
    box.checked = !!i?.[box.value];
  }
  const a = A(),
    frames = i?.frames ?? [];
  $('muFrameAdd').disabled = !i || !a || frames.length >= a.MAX_INSTRUMENT_FRAMES;
  // Rebuilt unless a frame's field is being edited.
  if (a && !$('muFrames').contains(document.activeElement))
    $('muFrames').replaceChildren(...frames.map(frameRow));
  if (!i) return;
  for (const key of ['pulse', 'volume']) {
    const input = $(key === 'pulse' ? 'muPulse' : 'muVolume');
    if (document.activeElement !== input) input.value = i[key];
  }
  const pulse = a ? a.usesPulse(i.wave) : (i.wave & 0x40) !== 0;
  $('muPulseOut').textContent = pulse
    ? `${Math.round((a ? a.pulseDuty(i.pulse) : (256 - i.pulse) / 256) * 100)}%`
    : 'pulse only';
  $('muPulse').disabled = !pulse;
  $('muVolumeOut').textContent = i.volume;
  StudioAudio.syncEnvelope('muEnv_', i);
  StudioAudio.drawEnvelope($('muEnvelope'), i, 250);
}

/** Wires the instrument library's buttons; returns what draws its list. */
export function instrumentLibrary() {
  return StudioShell.assetLibrary({
    noun: 'instrument',
    plural: 'instruments',
    list: $('muInstrumentList'),
    items: () => instruments,
    index: () => mu.instrumentIndex,
    choose: chooseInstrument,
    // Choosing an instrument gives it to the selected notes; a row's Duplicate
    // or Delete should not.
    select: (k) => (mu.instrumentIndex = k),
    rename: renameInstrument,
    render: () => mu.render(),
    maxLength: 32,
    content: (row, x) => {
      row.textContent = `${x.name} · ${A()?.waveName(x.wave) ?? ''}`;
    },
    buttons: {
      rail: $('muInstrumentActions'),
      create: 'muInstrumentNew',
      duplicate: 'muInstrumentDuplicate',
      remove: 'muInstrumentDelete',
    },
    create: (label) =>
      edit(label, () => {
        instruments.push({
          id: newId(),
          name: freshName(instruments, 'Instrument'),
          wave: 0x40,
          pulse: 128,
          attack: 0,
          decay: 6,
          sustain: 10,
          release: 5,
          volume: 200,
        });
        mu.instrumentIndex = instruments.length - 1;
      }, ['instruments']),
    copy: (i, label) =>
      edit(label, () => {
        instruments.push(copyAsset(i, freshName(instruments, i.name.replace(/_\d+$/, ''))));
        mu.instrumentIndex = instruments.length - 1;
      }, ['instruments']),
    // Notes playing a deleted instrument move to the next one, as a deleted
    // palette's banks move to another; the last one cannot go while notes use it.
    removable: (i) => {
      const users = notesPlaying(i);
      return users.length && instruments.length < 2
        ? `${i.name} is the only instrument, and ${users.length} notes play it.`
        : null;
    },
    deleted: (i) => {
      const users = notesPlaying(i);
      return `Deleted ${i.name}${users.length ? `; its ${users.length} notes play ${heir().name} now` : ''}. Ctrl/Cmd+Z brings it back.`;
    },
    remove: (i, label) => {
      const next = heir();
      edit(label, () => {
        for (const n of notesPlaying(i)) n.instrumentId = next.id;
        instruments.splice(mu.instrumentIndex, 1);
        mu.instrumentIndex = clampIndex(instruments, mu.instrumentIndex);
      }, ['instruments', 'songs']);
    },
  });
}
/** Every note, in every song, that plays instrument `i`. */
function notesPlaying(i) {
  return songs
    .flatMap((s) => s.voices.flatMap((v) => v.notes))
    .filter((n) => n.instrumentId === i.id);
}
/** The instrument that takes over the open one's notes when it is deleted. */
function heir() {
  return instruments[mu.instrumentIndex + 1] ?? instruments[mu.instrumentIndex - 1];
}
/**
 * Opens instrument `k`; with notes selected, they play it from now on.
 */
export function chooseInstrument(k) {
  mu.instrumentIndex = k;
  const list = selected(),
    id = instruments[k].id;
  if (list.length && list.some((n) => n.instrumentId !== id))
    edit(`Play ${instruments[k].name}`, () => {
      for (const n of list) n.instrumentId = id;
    });
  else mu.render();
  if (!StudioAudio.playing()) sample();
}
/** Renames instrument `k`; false (with a hint) when the name is taken or not a symbol. */
export function renameInstrument(k, name) {
  if (!canRename(instruments, k, name, SYMBOL_NAME)) {
    setStatus('Use a unique name: letters, digits, underscores; start with a letter.');
    return false;
  }
  edit('Rename an instrument', () => (instruments[k].name = name), ['instruments']);
  return true;
}
