// Sprites made from drawings: a drawing used as a sprite (drawing.sprite) is
// the character. Its frames are its poses, and it carries its origin, its
// collision boxes and its named animations, as GB Studio's sprites carry
// their animation states and Aseprite's files their tags and pivot. Studio
// makes a shape for every frame and an animation for every named sequence
// from the drawing's packed tiles, every time it packs, so nobody assembles
// sprites from tiles by hand. The game sees ordinary shapes and animations
// (SHAPE_BEAR_1, ANIM_BEAR_WALK). Pure: nothing here touches the page.
//
//   drawing.sprite = {
//     originX, originY,                       // the point the game positions, in drawing pixels
//     hitboxes: [{x, y, width, height, type, frames?}],   // drawing pixels; frames: only these (from 1)
//     animations: [{name, frames: '1-3,4:30,R2', ticks}],
//   }

/** The id marker of everything made from a drawing. */
const DRAWN = 'drawn-';
/** The shape Studio makes for frame `i` (from 0) of drawing `d`. */
export const drawnShapeId = (d, i) => `shape:${DRAWN}${d.id}-${i + 1}`;
/**
 * The animation Studio makes for drawing `d`'s sequence `name`. An id holds
 * at most 64 characters, so a long name (with a long drawing id) is replaced
 * by a short stable code made from it.
 */
export function drawnAnimationId(d, name) {
  const id = `animation:${DRAWN}${d.id}-${name}`;
  if (id.length <= 64) return id;
  let h = 5381;
  for (const ch of name) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return `animation:${DRAWN}${d.id}-${h.toString(36)}`.slice(0, 64);
}
/** Whether a shape or animation is made from a drawing (and edited there). */
export const isDrawn = (asset) => !!asset?.id?.includes(`:${DRAWN}`);
/** The drawing a made shape or animation comes from. */
export const drawnFrom = (asset, drawings) =>
  isDrawn(asset) ? drawings.find((d) => asset.id.includes(`:${DRAWN}${d.id}-`)) : undefined;

/** A drawing's name as the start of assembly names: bear-cub → bear_cub. */
export const spriteBase = (name) =>
  String(name)
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^[^A-Za-z]+/, '')
    .slice(0, 28) || 'sprite';

/** A new sprite setup for drawing `d`: origin between the feet, one box around the art. */
export function newSprite(d) {
  return {
    originX: Math.floor(d.width / 2),
    originY: d.height,
    hitboxes: [],
    animations: [],
  };
}

/**
 * The steps of a frame sequence: "1-4" plays frames 1 to 4, "R2" frame 2
 * mirrored, "4:30" frame 4 for 30 ticks; commas separate steps.
 * Returns {steps: [{frame (from 0), mirror, ticks?}], error}.
 *
 * @param {unknown} text
 * @param {number} count
 * @returns {{ steps: Array<{ frame: number, mirror: boolean, ticks?: number }>, error: string }}
 */
export function readSequence(text, count) {
  const steps = [];
  const parts = String(text ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!parts.length)
    return {
      steps: Array.from({ length: count }, (_, i) => ({ frame: i, mirror: false })),
      error: '',
    };
  for (const part of parts) {
    const m = /^(R)?(\d+)(?:-(\d+))?(?::(\d+))?$/i.exec(part);
    if (!m)
      return {
        steps: [],
        error: `"${part}" is not a frame: write 3, 1-4, R2 (mirrored) or 4:30 (30 ticks).`,
      };
    const from = Number(m[2]),
      to = Number(m[3] ?? m[2]),
      ticks = m[4] === undefined ? undefined : Number(m[4]);
    for (const n of [from, to])
      if (n < 1 || n > count)
        return { steps: [], error: `There is no frame ${n}; the drawing has ${count}.` };
    if (ticks !== undefined && (ticks < 1 || ticks > 255))
      return { steps: [], error: `${ticks} ticks: write 1 to 255.` };
    const dir = to >= from ? 1 : -1;
    for (let n = from; ; n += dir) {
      steps.push({ frame: n - 1, mirror: !!m[1], ...(ticks === undefined ? {} : { ticks }) });
      if (n === to) break;
    }
  }
  return { steps, error: '' };
}

/**
 * The shapes and animations every sprite drawing makes, from its frames as
 * packed (`placements`, from packDrawings: drawing id → frame → cells).
 * Names are the drawing's: bear_1, bear_2 for its frames; animations keep
 * their own names. `taken` holds the names of shapes and animations made by
 * hand, which a made one may not reuse. Returns {shapes, animations, problems},
 * problems by drawing id.
 */
export function drawnAssets(
  drawings,
  placementsOf,
  taken = { shapes: new Set(), animations: new Set() },
) {
  const shapes = [],
    animations = [],
    problems = {};
  const problem = (d, text) => (problems[d.id] ??= []).push(text);
  const shapeNames = new Set([...taken.shapes].map((n) => n.toLowerCase())),
    animationNames = new Set([...taken.animations].map((n) => n.toLowerCase()));
  for (const d of drawings) {
    const s = d.sprite;
    if (!s) continue;
    if (!d.tileset) {
      problem(d, 'Choose the tile bank it packs into (Tiles panel): sprites come from its tiles.');
      continue;
    }
    const placed = placementsOf(d);
    if (!placed) {
      problem(d, 'Its tile bank could not pack it; see the Tiles panel.');
      continue;
    }
    const ox = s.originX ?? Math.floor(d.width / 2),
      oy = s.originY ?? d.height,
      base = spriteBase(d.name);
    const ids = d.frames.map((_, i) => drawnShapeId(d, i));
    d.frames.forEach((_, i) => {
      const name = `${base}_${i + 1}`;
      if (shapeNames.has(name.toLowerCase()))
        problem(d, `A shape named ${name} already exists: rename the drawing or that shape.`);
      shapeNames.add(name.toLowerCase());
      const cells = placed[i] ?? [];
      if (cells.length > 64)
        problem(d, `Frame ${i + 1} needs ${cells.length} sprites; a shape holds 64.`);
      const hitboxes = (s.hitboxes ?? [])
        .filter((b) => !b.frames?.length || b.frames.includes(i + 1))
        .map((b) => ({ x: b.x - ox, y: b.y - oy, width: b.width, height: b.height, type: b.type }));
      shapes.push({
        id: ids[i],
        name,
        tilesetId: d.tileset,
        canvasPixelWidth: Math.min(320, d.width),
        canvasPixelHeight: Math.min(200, d.height),
        originAnchor: 'custom',
        originX: ox,
        originY: oy,
        sprites: cells.slice(0, 64).map((c) => ({
          tile: c.tile,
          x: c.x - ox,
          y: c.y - oy,
          paletteBank: c.bank,
          flipX: c.flipX,
          flipY: c.flipY,
        })),
        ...(hitboxes.length ? { hitboxes } : {}),
      });
    });
    for (const a of s.animations ?? []) {
      if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(a.name ?? '')) {
        problem(d, `"${a.name}" can't name an animation: a letter, then letters, digits or _.`);
        continue;
      }
      if (animationNames.has(a.name.toLowerCase())) {
        problem(d, `An animation named ${a.name} already exists.`);
        continue;
      }
      animationNames.add(a.name.toLowerCase());
      const { steps, error } = readSequence(a.frames, d.frames.length);
      if (error) {
        problem(d, `${a.name}: ${error}`);
        continue;
      }
      const ticks = Math.max(1, Math.min(255, Number(a.ticks) || 6));
      animations.push({
        id: drawnAnimationId(d, a.name),
        name: a.name,
        frames: steps.map((st) => ({
          shapeId: ids[st.frame],
          ticks: st.ticks ?? ticks,
          ...(st.mirror ? { flipX: true } : {}),
        })),
      });
    }
  }
  return { shapes, animations, problems };
}

/**
 * The project's shapes and animations with the made ones replaced by `made`:
 * hand-made ones keep their places, made ones follow them.
 */
export function withDrawn(list, made) {
  return [...list.filter((a) => !isDrawn(a)), ...made];
}
