// The animation editor's guide layer: a rough drawing over each frame, in
// four kinds of stroke (near side red, far side blue, body white, props
// yellow), with onion skin of the frames around it. Guides plan the motion
// before the character is drawn; an artist can use them by hand, and Assist
// reads them to draw the character in each pose. They never reach the game.
import { newId } from '../domain/assets.js';
import {
  GUIDE_KINDS,
  addStroke,
  ensureGuide,
  eraseStrokeAt,
  guideOf,
  guideStrokes,
  paintStrokes,
} from '../domain/guides.js';
import { $ } from '../dom.js';
import { frameIndex, guides, playing } from '../state.js';
import { currentAnimation, edit } from './model.js';

const remembered = (key, fallback) => {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
};
const remember = (key, value) => {
  try {
    localStorage.setItem(key, String(value));
  } catch {}
};

/**
 * Wires up the guide layer's tools in the animation editor's top bar.
 *
 * @param {object} options
 * @param {() => void} options.redraw Redraws the preview.
 */
export function guideLayer({ redraw }) {
  let on = remembered('studio.guide.on', 'false') === 'true',
    kind = remembered('studio.guide.kind', 'body'),
    erasing = false,
    // The stroke being drawn, in screen pixels relative to the origin.
    drawing = null;

  const kinds = $('anGuideKinds');
  for (const k of GUIDE_KINDS) {
    const b = document.createElement('button');
    b.className = 'anGuideKind';
    b.dataset.kind = k.kind;
    b.title = k.label;
    b.setAttribute('aria-label', k.label);
    b.style.setProperty('--guide', k.color);
    b.onclick = () => {
      kind = k.kind;
      erasing = false;
      remember('studio.guide.kind', kind);
      sync();
    };
    kinds.append(b);
  }
  $('anGuideToggle').onclick = () => {
    on = !on;
    remember('studio.guide.on', on);
    sync();
    redraw();
  };
  $('anGuideErase').onclick = () => {
    erasing = !erasing;
    sync();
  };
  $('anGuideClear').onclick = () => {
    const a = currentAnimation(),
      g = a && guideOf(guides, a.id);
    if (!guideStrokes(g, frameIndex).length) return;
    edit('Clear the frame’s guide', () => (g.frames[frameIndex].strokes = []));
  };
  for (const id of ['anGuideOnion', 'anGuideOnly']) {
    const key = 'studio.guide.' + id;
    $(id).checked = remembered(key, String($(id).checked)) === 'true';
    $(id).onchange = () => {
      remember(key, $(id).checked);
      redraw();
    };
  }

  function sync() {
    $('anGuideToggle').classList.toggle('on', on);
    $('anGuideToggle').setAttribute('aria-pressed', String(on));
    $('anGuideTools').hidden = !on;
    for (const b of /** @type {NodeListOf<HTMLElement>} */ (kinds.querySelectorAll('button'))) {
      const chosen = !erasing && b.dataset.kind === kind;
      b.classList.toggle('on', chosen);
      b.setAttribute('aria-pressed', String(chosen));
    }
    $('anGuideErase').classList.toggle('on', erasing);
    $('anGuideErase').setAttribute('aria-pressed', String(erasing));
    $('anCanvas').classList.toggle('guiding', on);
  }
  sync();

  /** The screen pixel under a pointer event, relative to the origin. */
  function at(e) {
    const rect = $('anCanvas').getBoundingClientRect();
    return [
      Math.floor(((e.clientX - rect.left) * 320) / rect.width) - 160,
      Math.floor(((e.clientY - rect.top) * 200) / rect.height) - 100,
    ];
  }

  return {
    /** Whether the layer is shown and the canvas draws guides. */
    active: () => on,
    /** Whether only the guides show, not the frames' shapes. */
    guidesOnly: () => on && $('anGuideOnly').checked,
    /** Starts a stroke, or erases one, at a pointer press; false when the layer is off. */
    pointerDown(e) {
      const a = currentAnimation();
      if (!on || !a) return false;
      const [x, y] = at(e);
      if (erasing) {
        const g = guideOf(guides, a.id);
        const frame = g?.frames[frameIndex];
        if (frame && eraseStrokeAt(structuredClone(frame), x, y))
          edit('Erase a guide stroke', () => eraseStrokeAt(frame, x, y));
        return true;
      }
      drawing = { id: e.pointerId, points: [[x, y]] };
      $('anCanvas').setPointerCapture(e.pointerId);
      redraw();
      return true;
    },
    pointerMove(e) {
      if (!drawing || e.pointerId !== drawing.id) return false;
      const p = at(e),
        last = drawing.points.at(-1);
      if (p[0] !== last[0] || p[1] !== last[1]) {
        drawing.points.push(p);
        redraw();
      }
      return true;
    },
    pointerUp(e) {
      if (!drawing || e.pointerId !== drawing.id) return false;
      const points = drawing.points,
        a = currentAnimation();
      drawing = null;
      if (a)
        edit('Draw a guide stroke', () => {
          const g = ensureGuide(guides, a, newId());
          addStroke(g.frames[frameIndex], kind, points);
        });
      return true;
    },
    /**
     * Paints the guide over the preview: the frames before and after faintly
     * (onion skin, when stopped), then the frame showing and any stroke being
     * drawn.
     */
    paint(ctx, index, shiftX) {
      const a = currentAnimation();
      if (!on || !a) return;
      const g = guideOf(guides, a.id),
        n = a.frames.length;
      if (!playing && $('anGuideOnion').checked && n > 1) {
        paintStrokes(ctx, guideStrokes(g, (index - 1 + n) % n), { alpha: 0.3 });
        if (n > 2) paintStrokes(ctx, guideStrokes(g, (index + 1) % n), { alpha: 0.15 });
      }
      paintStrokes(ctx, guideStrokes(g, index), { shiftX });
      if (drawing) paintStrokes(ctx, [{ kind, points: drawing.points }]);
    },
  };
}
