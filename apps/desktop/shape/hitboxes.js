// A shape's hitboxes: rectangles in pixels from its origin, each with a hit
// type name. The game tests them with the SDK's ActorHits (against another
// actor's boxes) and ActorMapHits (against a map's collision boxes); a hit
// type is a bit, so one test can ask about several. An animation frame uses
// its shape's boxes, mirrored with the frame and the actor.
import { $ } from '../dom.js';
import { backgrounds, shapes } from '../state.js';
import { setStatus } from '../status.js';
import { StudioShell } from '../studio-shell.js';
import { HIT_TYPE, hitColor, projectHitTypes } from '../grid/map-layers.js';
import { edit, ox, oy, shape, spritesOf } from './model.js';

let index = 0;

const types = () => projectHitTypes(backgrounds, shapes);

/** Draws the shape's hitboxes on the canvas, through `screen` and at `zoom`. */
export function drawHitboxes(ctx, screen, zoom) {
  const a = shape();
  if (!a?.hitboxes?.length || !$('scShowHitboxes').checked) return;
  const list = types();
  ctx.save();
  ctx.font = '10px sans-serif';
  a.hitboxes.forEach((b, i) => {
    const [x, y] = screen(b.x + ox(), b.y + oy()),
      color = hitColor(list, b.type);
    ctx.fillStyle = color + '30';
    ctx.fillRect(x, y, b.width * zoom, b.height * zoom);
    ctx.lineWidth = i === index ? 2 : 1;
    ctx.strokeStyle = color;
    ctx.strokeRect(x + 0.5, y + 0.5, b.width * zoom - 1, b.height * zoom - 1);
    ctx.fillStyle = color;
    ctx.fillText(b.type, x + 2, y - 3);
  });
  ctx.restore();
}

/** The Hitboxes panel: the list, the selected box's fields, Add and Delete. */
export function renderHitboxes(render) {
  const a = shape();
  const boxes = a?.hitboxes ?? [];
  index = Math.max(0, Math.min(index, boxes.length - 1));
  const list = types();
  $('scHitTypes').replaceChildren(
    ...list.map((t) => {
      const o = document.createElement('option');
      o.value = t;
      return o;
    }),
  );
  StudioShell.renderList($('scHitboxList'), boxes, {
    selected: (b, i) => i === index,
    choose: (b, i) => {
      index = i;
      render();
    },
    content: (row, b) => {
      row.textContent = `${b.type} ${b.width}×${b.height} at ${b.x}, ${b.y}`;
      row.style.borderLeft = `4px solid ${hitColor(list, b.type)}`;
    },
  });
  const b = boxes[index];
  $('scHitboxFields').hidden = !b;
  $('scHitboxDelete').disabled = !b;
  $('scHitboxAdd').disabled = !a;
  if (b) {
    $('scHitX').value = b.x;
    $('scHitY').value = b.y;
    $('scHitW').value = b.width;
    $('scHitH').value = b.height;
    $('scHitType').value = b.type;
  }
}

/** Wires the panel's controls; `render` redraws the editor. */
export function hitboxControls(render) {
  $('scHitboxAdd').onclick = () => {
    const a = shape();
    if (!a) return;
    if ((a.hitboxes?.length ?? 0) >= 8) {
      setStatus('A shape has at most eight hitboxes.');
      return;
    }
    // A new box covers the sprites, a little inside them.
    const sprites = spritesOf();
    let x0 = -4,
      y0 = -8,
      x1 = 4,
      y1 = 0;
    if (sprites.length) {
      x0 = Math.min(...sprites.map((s) => s.x)) + 2;
      y0 = Math.min(...sprites.map((s) => s.y)) + 2;
      x1 = Math.max(...sprites.map((s) => s.x + 8)) - 2;
      y1 = Math.max(...sprites.map((s) => s.y + 8));
    }
    const type = types()[0] ?? 'body';
    edit('Add a hitbox', () => {
      a.hitboxes = a.hitboxes ?? [];
      a.hitboxes.push({
        x: clamp(x0),
        y: clamp(y0),
        width: Math.max(1, x1 - x0),
        height: Math.max(1, y1 - y0),
        type,
      });
      index = a.hitboxes.length - 1;
    });
  };
  $('scHitboxDelete').onclick = () => {
    const a = shape();
    if (!a?.hitboxes?.[index]) return;
    edit('Delete a hitbox', () => {
      a.hitboxes.splice(index, 1);
      if (!a.hitboxes.length) delete a.hitboxes;
    });
  };
  const field = (id, key, parse, check) => {
    $(id).onchange = () => {
      const a = shape(),
        b = a?.hitboxes?.[index];
      if (!b) return;
      const value = parse($(id).value),
        problem = check(value, b);
      if (problem) {
        setStatus(problem);
        render();
        return;
      }
      edit('Change a hitbox', () => (b[key] = value));
    };
  };
  const int = (v) => Math.round(Number(v));
  const offset = (v) =>
    Number.isInteger(v) && v >= -128 && v <= 127
      ? null
      : 'An offset is -128 to 127 pixels from the origin.';
  const size = (axis) => (v, b) =>
    Number.isInteger(v) && v >= 1 && (axis === 'x' ? b.x : b.y) + v <= 127
      ? null
      : 'A hitbox must end within 127 pixels of the origin.';
  field('scHitX', 'x', int, offset);
  field('scHitY', 'y', int, offset);
  field('scHitW', 'width', int, size('x'));
  field('scHitH', 'height', int, size('y'));
  field(
    'scHitType',
    'type',
    (v) => v.trim(),
    (v) =>
      !HIT_TYPE.test(v)
        ? 'A hit type is lowercase letters, digits and _, like body or hammer.'
        : !types().includes(v) && types().length >= 8
          ? 'A project has at most eight hit types: the bits of a byte.'
          : null,
  );
  $('scShowHitboxes').onchange = () => render();
}

const clamp = (v) => Math.max(-128, Math.min(127, v));
