// The drawing editor's Sprite panel: makes a drawing a sprite. Its frames
// become shapes and its named sequences animations (domain/drawn-sprites.js),
// so a character is drawn, given an origin and collision boxes, and animated
// in one place. The canvas shows the origin and the boxes while it is open.
import { newSprite, readSequence, spriteBase } from '../domain/drawn-sprites.js';
import { pixelAt } from '../domain/drawings.js';
import { $ } from '../dom.js';
import { shapes, spriteProblems, syncPackedTilesets, tilesets } from '../state.js';

const panel = () => $('dwSpritePanel');
let ctx = /** @type {any} */ (null);
const preview = { timer: 0, step: 0, name: '' };

const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};
const num = (value, onchange, title, min = -512, max = 832) =>
  el('input', {
    type: 'number',
    value: String(value),
    min: String(min),
    max: String(max),
    title,
    onchange: (e) => onchange(Math.round(Number(e.target.value) || 0)),
  });

/** The ink bounds of every frame together, in drawing pixels. */
function artBounds(d) {
  let x0 = d.width,
    y0 = d.height,
    x1 = -1,
    y1 = -1;
  for (const f of d.frames)
    for (let y = 0; y < d.height; y++)
      for (let x = 0; x < d.width; x++)
        if (pixelAt(d, f, x, y)) {
          x0 = Math.min(x0, x);
          y0 = Math.min(y0, y);
          x1 = Math.max(x1, x);
          y1 = Math.max(y1, y);
        }
  return x1 < 0
    ? { x: 0, y: 0, width: d.width, height: d.height }
    : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** The bank most hand-made shapes use: the one the game shows sprites from. */
function spriteBank(d) {
  const counts = new Map();
  for (const s of shapes)
    if (!s.id.includes(`drawn-${d.id}-`))
      counts.set(s.tilesetId, (counts.get(s.tilesetId) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}

function change(label, fn) {
  const d = ctx.drawing();
  if (!d) return;
  ctx.edit(label, () => fn(d));
  syncPackedTilesets();
}

/** Builds the panel; `options` gives the drawing, the frame, edit() and paint(). */
export function buildSpritePanel(options) {
  ctx = options;
  $('dwSpriteOn').onchange = (e) => {
    const on = /** @type {HTMLInputElement} */ (e.target).checked;
    change(on ? 'Use the drawing as a sprite' : 'Stop using the drawing as a sprite', (d) => {
      if (on) d.sprite = d.sprite ?? newSprite(d);
      else delete d.sprite;
    });
  };
  /** @type {Array<[string, (d: any) => number[], string]>} */
  const presets = [
    [
      'Feet',
      (d) => [Math.floor(d.width / 2), d.height],
      'The bottom middle: where a character stands',
    ],
    ['Center', (d) => [Math.floor(d.width / 2), Math.floor(d.height / 2)], 'The middle'],
    ['Top', (d) => [Math.floor(d.width / 2), 0], 'The top middle: where something hangs from'],
  ];
  for (const [label, at, title] of presets)
    $('dwOriginPresets').append(
      el('button', {
        type: 'button',
        textContent: label,
        title,
        onclick: () =>
          change(`Put the origin at the ${label.toLowerCase()}`, (d) => {
            [d.sprite.originX, d.sprite.originY] = at(d);
          }),
      }),
    );
  $('dwAddBox').onclick = () =>
    change('Add a collision box', (d) => {
      const b = artBounds(d);
      (d.sprite.hitboxes ??= []).push({ ...b, type: d.sprite.hitboxes.length ? 'hit' : 'body' });
    });
  $('dwAddSeq').onclick = () =>
    change('Add an animation', (d) => {
      const list = (d.sprite.animations ??= []);
      const base = spriteBase(d.name);
      let name = list.length ? `${base}_${list.length + 1}` : base;
      while (list.some((a) => a.name === name)) name += '_';
      list.push({ name, frames: d.frames.length > 1 ? `1-${d.frames.length}` : '1', ticks: 8 });
    });
}

/** Shows the drawing's sprite setup. */
export function syncSpritePanel() {
  const d = ctx?.drawing();
  if (!d || panel().hidden) return stopPreview();
  const on = !!d.sprite;
  /** @type {HTMLInputElement} */ ($('dwSpriteOn')).checked = on;
  $('dwSpriteBody').hidden = !on;
  if (!on) {
    $('dwSpriteNote').textContent =
      'A sprite drawing makes a shape for every frame and an animation for every sequence you name, ready for the game.';
    $('dwSpriteProblems').textContent = '';
    return stopPreview();
  }
  syncPackedTilesets();
  const s = d.sprite,
    base = spriteBase(d.name),
    bank = tilesets.find((t) => t.id === d.tileset),
    usual = spriteBank(d);
  const made = d.frames.length === 1 ? `${base}_1` : `${base}_1 to ${base}_${d.frames.length}`;
  $('dwSpriteNote').textContent = bank
    ? `Makes the shapes ${made}${s.animations?.length ? ` and the animations ${s.animations.map((a) => a.name).join(', ')}` : ''}, from the ${bank.name} bank.`
    : 'Choose its tile bank in the Tiles panel first.';
  const problems = [...(spriteProblems.get(d.id) ?? [])];
  if (bank && usual && usual !== d.tileset)
    problems.push(
      `The other sprites come from the ${tilesets.find((t) => t.id === usual)?.name} bank, and the game shows sprites from one bank at a time: is ${bank.name} right?`,
    );
  $('dwSpriteProblems').textContent = problems.join(' ');
  // Origin
  const ox = /** @type {HTMLInputElement} */ ($('dwOriginX')),
    oy = /** @type {HTMLInputElement} */ ($('dwOriginY'));
  if (document.activeElement !== ox) ox.value = String(s.originX);
  if (document.activeElement !== oy) oy.value = String(s.originY);
  ox.onchange = () =>
    change('Move the origin', (d) => (d.sprite.originX = Math.round(Number(ox.value) || 0)));
  oy.onchange = () =>
    change('Move the origin', (d) => (d.sprite.originY = Math.round(Number(oy.value) || 0)));
  // Boxes
  const boxes = $('dwBoxList');
  boxes.replaceChildren(
    ...(s.hitboxes ?? []).map((b, i) =>
      el(
        'div',
        { className: 'dwSpriteRow' },
        el('input', {
          type: 'text',
          value: b.type,
          title: 'What the box is, for the game: body, hit, enemy…',
          className: 'dwName',
          onchange: (e) =>
            change(
              'Name the box',
              (d) =>
                (d.sprite.hitboxes[i].type =
                  e.target.value.trim().replace(/[^A-Za-z0-9_]/g, '_') || 'box'),
            ),
        }),
        ...['x', 'y', 'width', 'height'].map((k) =>
          num(
            b[k],
            (v) =>
              change(
                'Resize the box',
                (d) =>
                  (d.sprite.hitboxes[i][k] = k === 'width' || k === 'height' ? Math.max(1, v) : v),
              ),
            k,
            k === 'width' || k === 'height' ? 1 : -512,
          ),
        ),
        el('input', {
          type: 'text',
          value: b.frames?.join(',') ?? '',
          placeholder: 'all',
          title: 'The frames that have this box, like 3,4; empty for every frame',
          className: 'dwFrames',
          onchange: (e) =>
            change('Choose the box frames', (d) => {
              const list = e.target.value
                .split(',')
                .map((x) => Number(x.trim()))
                .filter((n) => Number.isInteger(n) && n >= 1 && n <= d.frames.length);
              if (list.length) d.sprite.hitboxes[i].frames = list;
              else delete d.sprite.hitboxes[i].frames;
            }),
        }),
        el('button', {
          type: 'button',
          textContent: '×',
          title: 'Delete the box',
          onclick: () => change('Delete the box', (d) => d.sprite.hitboxes.splice(i, 1)),
        }),
      ),
    ),
  );
  // Animations
  const seqs = $('dwSeqList');
  seqs.replaceChildren(
    ...(s.animations ?? []).map((a, i) => {
      const { error } = readSequence(a.frames, d.frames.length);
      return el(
        'div',
        { className: 'dwSpriteRow' },
        el('input', {
          type: 'text',
          value: a.name,
          className: 'dwName',
          title: "The animation's name: the game plays it as ANIM_" + a.name.toUpperCase(),
          onchange: (e) =>
            change(
              'Rename the animation',
              (d) => (d.sprite.animations[i].name = e.target.value.trim()),
            ),
        }),
        el('input', {
          type: 'text',
          value: a.frames,
          className: 'dwFrames' + (error ? ' invalid' : ''),
          title: error || 'Frames to play: 1-4, R2 mirrored, 4:30 for 30 ticks',
          onchange: (e) =>
            change(
              'Change the animation frames',
              (d) => (d.sprite.animations[i].frames = e.target.value.trim()),
            ),
        }),
        num(
          a.ticks,
          (v) =>
            change(
              'Change the animation speed',
              (d) => (d.sprite.animations[i].ticks = Math.max(1, Math.min(255, v))),
            ),
          'Ticks per frame (60 a second)',
          1,
          255,
        ),
        el('button', {
          type: 'button',
          textContent: preview.timer && preview.name === a.name ? '■' : '▶',
          title: 'Play it below',
          onclick: () =>
            preview.timer && preview.name === a.name ? stopPreview() : startPreview(a.name),
        }),
        el('button', {
          type: 'button',
          textContent: '×',
          title: 'Delete the animation',
          onclick: () => change('Delete the animation', (d) => d.sprite.animations.splice(i, 1)),
        }),
      );
    }),
  );
  drawSpritePreview();
}

// ===== the preview =====
function currentSequence() {
  const d = ctx.drawing(),
    a = d?.sprite?.animations?.find((x) => x.name === preview.name);
  if (!a) return null;
  const { steps, error } = readSequence(a.frames, d.frames.length);
  return error || !steps.length ? null : { d, a, steps };
}
function drawSpritePreview() {
  const c = /** @type {HTMLCanvasElement} */ ($('dwSpritePreview'));
  const d = ctx.drawing();
  const scale = 3;
  c.width = d.width * scale;
  c.height = d.height * scale;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, c.width, c.height);
  const seq = currentSequence();
  const step = seq
    ? seq.steps[preview.step % seq.steps.length]
    : { frame: ctx.frame(), mirror: false };
  g.save();
  if (step.mirror) {
    // A mirrored frame turns about the origin, as the game does.
    g.translate(2 * d.sprite.originX * scale, 0);
    g.scale(-1, 1);
  }
  ctx.paint(g, d, d.frames[step.frame], scale);
  g.restore();
}
function startPreview(name) {
  stopPreview();
  preview.name = name;
  preview.step = 0;
  const tick = () => {
    const seq = currentSequence();
    if (!seq || panel().hidden) return stopPreview();
    drawSpritePreview();
    const st = seq.steps[preview.step % seq.steps.length];
    preview.timer = window.setTimeout(
      () => {
        preview.step++;
        tick();
      },
      ((st.ticks ?? seq.a.ticks) * 1000) / 60,
    );
  };
  tick();
  syncSpritePanel();
}
function stopPreview() {
  if (preview.timer) clearTimeout(preview.timer);
  preview.timer = 0;
}

/** Draws the origin and this frame's boxes over the canvas at zoom `z`. */
export function drawSpriteOverlay(g, d, z, frame) {
  if (!d?.sprite || panel().hidden) return;
  const s = d.sprite;
  for (const b of s.hitboxes ?? []) {
    if (b.frames?.length && !b.frames.includes(frame + 1)) continue;
    g.strokeStyle = '#ff6fae';
    g.lineWidth = 2;
    g.setLineDash([6, 4]);
    g.strokeRect(b.x * z + 1, b.y * z + 1, b.width * z - 2, b.height * z - 2);
    g.setLineDash([]);
    g.fillStyle = '#ff6fae';
    g.font = '11px ui-monospace, monospace';
    g.fillText(b.type, b.x * z + 3, b.y * z + 12);
  }
  const x = s.originX * z,
    y = s.originY * z;
  g.strokeStyle = '#36c9d6';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(x - 10, y);
  g.lineTo(x + 10, y);
  g.moveTo(x, y - 10);
  g.lineTo(x, y + 10);
  g.stroke();
}
