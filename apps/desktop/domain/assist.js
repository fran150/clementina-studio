// Assist's proposals, without the page: reading pictures an agent sends,
// turning shapes into pictures it can read, and planning and applying the
// three kinds of proposal (a shape, an animation's frames, an animation's
// guides) on a project {tilesets, shapes, animations, guides, backgrounds}.
// A plan is made on a copy, so proposing never changes the project; applying
// makes the plan again on the project as it is then. See docs/assist.md.
import { DEFAULT_TICKS, animationTilesetId, frameSprites } from './animations.js';
import { MAX_ASSETS } from './assets.js';
import { MAX_GUIDE_POINTS, MAX_GUIDE_STROKES, alignGuide, ensureGuide, guideOf } from './guides.js';
import { applyPack, packPicture, usedTiles } from './packer.js';
import { MAX_CANVAS_HEIGHT, MAX_CANVAS_WIDTH, newShape, spriteBounds } from './shapes.js';
import { SYMBOL_NAME, uniqueName } from './names.js';
import { GH, TILES, newTileset, placedPixel } from './tilesets.js';

export const MAX_FRAMES = 255;
const KINDS = ['near', 'far', 'body', 'prop'];

/** The item of `list` whose id or name is `ref` (names ignore case). */
export function findAsset(list, ref) {
  if (typeof ref !== 'string' || !ref) return undefined;
  return (
    list.find((x) => x.id === ref) ?? list.find((x) => x.name.toLowerCase() === ref.toLowerCase())
  );
}

/** A name that suits an asset: a letter first, then letters, digits and _. */
export function assetName(text, fallback) {
  const cleaned = String(text ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^[^A-Za-z]+/, '')
    .slice(0, 32);
  return SYMBOL_NAME.test(cleaned) ? cleaned : fallback;
}

/**
 * Reads an agent's picture: rows of '.', '0'–'7', an optional bank per pixel
 * as hex digits, and the origin. Throws with a message the agent can act on.
 */
export function readPicture({ rows, bankRows, paletteBank = 0, originX, originY }) {
  if (!Array.isArray(rows) || !rows.length || rows.some((r) => typeof r !== 'string'))
    throw new Error('rows must be a non-empty list of strings.');
  const width = rows[0].length,
    height = rows.length;
  if (!width) throw new Error('rows must not be empty strings.');
  if (width > MAX_CANVAS_WIDTH || height > MAX_CANVAS_HEIGHT)
    throw new Error(`The picture is ${width} × ${height}; at most 320 × 200.`);
  if (!Number.isInteger(paletteBank) || paletteBank < 0 || paletteBank > 15)
    throw new Error('paletteBank must be 0–15.');
  if (!Number.isInteger(originX) || !Number.isInteger(originY))
    throw new Error('originX and originY must be whole numbers.');
  const pixels = [];
  rows.forEach((row, y) => {
    if (row.length !== width)
      throw new Error(`Row ${y} is ${row.length} long; every row must be ${width}.`);
    for (const [x, ch] of [...row].entries()) {
      const v = ch === '.' ? 0 : Number(ch);
      if (!/^[.0-7]$/.test(ch))
        throw new Error(`Row ${y}, column ${x}: '${ch}' is not '.' or 0–7.`);
      pixels.push(v);
    }
  });
  let banks;
  if (bankRows !== undefined) {
    if (!Array.isArray(bankRows) || bankRows.length !== height)
      throw new Error('bankRows must have as many rows as rows.');
    banks = [];
    bankRows.forEach((row, y) => {
      if (typeof row !== 'string' || row.length !== width)
        throw new Error(`bankRows row ${y} must be ${width} long.`);
      for (const ch of row) {
        if (!/^[0-9a-fA-F]$/.test(ch)) throw new Error(`bankRows row ${y}: '${ch}' is not 0–f.`);
        banks.push(parseInt(ch, 16));
      }
    });
  }
  if (!pixels.some((v) => v)) throw new Error('The picture has no pixels drawn.');
  return { width, height, pixels, banks, bank: paletteBank, originX, originY };
}

/**
 * A shape (or a frame's sprites) as a picture: the pixels its sprites cover,
 * later sprites on top, with each pixel's bank, and the origin's place in it.
 */
export function spritesPicture(sprites, tileset) {
  const b = spriteBounds(sprites);
  const width = Math.max(1, b.width),
    height = Math.max(1, b.height);
  const pixels = Array(width * height).fill(0),
    banks = Array(width * height).fill(0);
  if (tileset)
    for (const sprite of sprites)
      for (let y = 0; y < GH; y++)
        for (let x = 0; x < 8; x++) {
          const ink = placedPixel(tileset, sprite, x, y);
          if (!ink) continue;
          const i = (sprite.y - b.y + y) * width + (sprite.x - b.x + x);
          pixels[i] = ink;
          banks[i] = sprite.paletteBank;
        }
  return { width, height, pixels, banks, originX: -b.x, originY: -b.y };
}

/** A picture cut to its drawn pixels, the origin moved to match. */
export function trimPicture(picture) {
  let x0 = picture.width,
    y0 = picture.height,
    x1 = -1,
    y1 = -1;
  for (let y = 0; y < picture.height; y++)
    for (let x = 0; x < picture.width; x++)
      if (picture.pixels[y * picture.width + x]) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
  if (x1 < 0) return picture;
  const width = x1 - x0 + 1,
    height = y1 - y0 + 1;
  const pick = (list) =>
    list &&
    Array.from(
      { length: width * height },
      (_, i) => list[(y0 + Math.floor(i / width)) * picture.width + x0 + (i % width)],
    );
  return {
    width,
    height,
    pixels: pick(picture.pixels),
    banks: pick(picture.banks),
    originX: picture.originX - x0,
    originY: picture.originY - y0,
  };
}

/** A picture as rows: '.' transparent, '1'–'7' a color; bankRows when banks differ. */
export function pictureRows(picture) {
  const rows = [],
    bankRows = [];
  const inked = new Set();
  for (let y = 0; y < picture.height; y++) {
    let row = '',
      bankRow = '';
    for (let x = 0; x < picture.width; x++) {
      const i = y * picture.width + x,
        v = picture.pixels[i];
      row += v ? String(v) : '.';
      bankRow += (picture.banks?.[i] ?? 0).toString(16);
      if (v) inked.add(picture.banks?.[i] ?? 0);
    }
    rows.push(row);
    bankRows.push(bankRow);
  }
  return inked.size > 1
    ? { rows, bankRows }
    : { rows, paletteBank: inked.size ? [...inked][0] : 0 };
}

/** A copy of a tileset with the tiles only `shape` uses cleared, for redrawing it. */
function freedFor(project, tileset, shape) {
  const copy = structuredClone(tileset);
  if (!shape) return copy;
  const others = usedTiles(
    tileset.id,
    project.shapes.filter((s) => s !== shape),
    project.backgrounds ?? [],
  );
  for (const sprite of shape.sprites)
    if (sprite.tile && !others.has(sprite.tile))
      for (let p = 0; p < 3; p++)
        for (let y = 0; y < GH; y++) copy.chr[p * TILES * GH + sprite.tile * GH + y] = 0;
  return copy;
}

/**
 * The tileset a new or redrawn shape goes on. A project without a 3bpp
 * tileset gets a new one, "sprites", when the proposal is applied.
 */
function shapeTileset(project, args, replaced, selected) {
  if (args.tileset && !findAsset(project.tilesets, args.tileset))
    throw new Error(`No tileset named ${args.tileset}.`);
  const ts =
    findAsset(project.tilesets, args.tileset) ??
    project.tilesets.find((t) => t.id === (replaced ?? selected)?.tilesetId) ??
    project.tilesets.find((t) => t.bpp !== 1);
  if (ts?.bpp === 1)
    throw new Error(`${ts.name} is a 1bpp tileset; Assist draws on 3bpp tilesets.`);
  return ts ?? newTileset(NEW_TILESET, uniqueName(project.tilesets, 'sprites'));
}
const NEW_TILESET = 'assist:new-tileset';

/**
 * Plans a shape proposal: {tileset, replaced, picture, plan, preview}, where
 * preview is the tileset with the plan drawn, for rendering it.
 */
/** @param {any} project @param {any} args @param {{ selected?: any, locked?: Set<string> }} [options] */
export function planShape(project, args, options = {}) {
  const { selected, locked = new Set() } = options;
  const replaced = args.replaces ? findAsset(project.shapes, args.replaces) : undefined;
  if (args.replaces && !replaced) throw new Error(`No shape named ${args.replaces}.`);
  if (replaced && locked.has(replaced.id))
    throw new Error(
      `${replaced.name} is locked; the user keeps it as it is. Propose a new shape instead.`,
    );
  if (!replaced && project.shapes.length >= MAX_ASSETS)
    throw new Error(`The project has ${MAX_ASSETS} shapes, the most it can hold.`);
  const tileset = shapeTileset(project, args, replaced, selected);
  const picture = readPicture(args);
  const preview = freedFor(project, tileset, replaced);
  const plan = packPicture(preview, picture, {
    used: usedTiles(
      tileset.id,
      project.shapes.filter((s) => s !== replaced),
      project.backgrounds ?? [],
    ),
  });
  applyPack(preview, plan);
  return { tileset, replaced, picture, plan, preview };
}

/** Plans a frames proposal: all frames packed together on the animation's tileset. */
export function planFrames(project, args) {
  const animation = findAsset(project.animations, args.animation);
  if (!animation) throw new Error(`No animation named ${args.animation}.`);
  const tileset =
    project.tilesets.find((t) => t.id === animationTilesetId(animation, project.shapes)) ??
    project.tilesets.find((t) => t.bpp !== 1);
  if (!tileset) throw new Error('The project has no 3bpp tileset; add one in Tilesets first.');
  if (!Array.isArray(args.frames) || !args.frames.length) throw new Error('frames is empty.');
  const added = args.frames.filter((f) => !Number.isInteger(f.index)).length;
  if (animation.frames.length + added > MAX_FRAMES)
    throw new Error(`An animation holds at most ${MAX_FRAMES} frames.`);
  if (project.shapes.length + args.frames.length > MAX_ASSETS)
    throw new Error(`The project would have more than ${MAX_ASSETS} shapes.`);
  const preview = structuredClone(tileset);
  const used = usedTiles(tileset.id, project.shapes, project.backgrounds ?? []);
  let next = animation.frames.length;
  const frames = args.frames.map((f, i) => {
    let picture;
    try {
      picture = readPicture({ paletteBank: args.paletteBank, ...f });
    } catch (error) {
      throw new Error(`Frame ${i}: ${error.message}`);
    }
    if (Number.isInteger(f.index) && (f.index < 0 || f.index >= animation.frames.length))
      throw new Error(
        `Frame ${i}: index ${f.index} is not one of the ${animation.frames.length} frames.`,
      );
    if (f.ticks !== undefined && (!Number.isInteger(f.ticks) || f.ticks < 1 || f.ticks > 255))
      throw new Error(`Frame ${i}: ticks must be 1–255.`);
    const plan = packPicture(preview, picture, { used });
    if (plan.errors.length) throw new Error(`Frame ${i}: ${plan.errors.join(' ')}`);
    applyPack(preview, plan);
    for (const s of plan.sprites) used.add(s.tile);
    return { index: Number.isInteger(f.index) ? f.index : next++, ticks: f.ticks, picture, plan };
  });
  return { animation, tileset, preview, frames };
}

/** Checks a guides proposal's strokes; returns the frames to keep. */
export function readGuides(project, args) {
  const animation = findAsset(project.animations, args.animation);
  if (!animation) throw new Error(`No animation named ${args.animation}.`);
  if (!animation.frames.length) throw new Error(`${animation.name} has no frames; add one first.`);
  if (!Array.isArray(args.frames) || !args.frames.length) throw new Error('frames is empty.');
  if (args.frames.length > MAX_FRAMES) throw new Error(`At most ${MAX_FRAMES} frames.`);
  const frames = args.frames.map((f, i) => {
    const strokes = f.strokes;
    if (!Array.isArray(strokes)) throw new Error(`Frame ${i}: strokes must be a list.`);
    if (strokes.length > MAX_GUIDE_STROKES)
      throw new Error(`Frame ${i}: at most ${MAX_GUIDE_STROKES} strokes.`);
    if (f.ticks !== undefined && (!Number.isInteger(f.ticks) || f.ticks < 1 || f.ticks > 255))
      throw new Error(`Frame ${i}: ticks must be 1–255.`);
    return {
      ticks: f.ticks,
      strokes: strokes.map((s, j) => {
        if (!KINDS.includes(s?.kind))
          throw new Error(`Frame ${i}, stroke ${j}: kind must be near, far, body or prop.`);
        if (!Array.isArray(s.points) || !s.points.length || s.points.length > MAX_GUIDE_POINTS)
          throw new Error(`Frame ${i}, stroke ${j}: 1–${MAX_GUIDE_POINTS} points.`);
        const points = s.points.map((p) => {
          if (
            !Array.isArray(p) ||
            p.length !== 2 ||
            !p.every((v) => Number.isInteger(v) && v >= -512 && v <= 511)
          )
            throw new Error(`Frame ${i}, stroke ${j}: each point is [x, y], whole numbers.`);
          return [p[0], p[1]];
        });
        return { kind: s.kind, points };
      }),
    };
  });
  return { animation, frames };
}

/** A new shape for a packed picture. */
function shapeFor(project, id, name, tileset, picture, plan) {
  const shape = newShape(id, uniqueName(project.shapes, name), tileset.id);
  fitShape(shape, picture, plan);
  return shape;
}
/** Sets a shape's sprites, canvas and origin from a packed picture. */
function fitShape(shape, picture, plan) {
  shape.sprites = plan.sprites;
  const b = spriteBounds(plan.sprites);
  // The canvas holds the sprites, with the origin where the picture had it.
  const left = Math.min(0, b.x + picture.originX),
    top = Math.min(0, b.y + picture.originY);
  const width = Math.min(
      MAX_CANVAS_WIDTH,
      Math.max(picture.width, b.x + b.width + picture.originX) - left,
    ),
    height = Math.min(
      MAX_CANVAS_HEIGHT,
      Math.max(picture.height, b.y + b.height + picture.originY) - top,
    );
  shape.canvasPixelWidth = width;
  shape.canvasPixelHeight = height;
  shape.canvasWidth = Math.ceil(width / 8);
  shape.canvasHeight = Math.ceil(height / 8);
  shape.originX = picture.originX - left;
  shape.originY = picture.originY - top;
  shape.originAnchor = 'custom';
}

/**
 * Applies a proposal to the project, planning it again on the project as it
 * is now. `newId` makes ids for new shapes. Returns what it changed, for the
 * status line.
 */
/** @param {any} project @param {any} proposal @param {{ newId: () => string, locked?: Set<string> }} options */
export function applyProposal(project, proposal, options) {
  const { newId, locked = new Set() } = options;
  const args = proposal.args;
  if (proposal.kind === 'shape') {
    const { tileset, replaced, picture, plan } = planShape(project, args, { locked });
    if (plan.errors.length) throw new Error(plan.errors.join(' '));
    if (tileset.id === NEW_TILESET) {
      tileset.id = newId();
      project.tilesets.push(tileset);
    }
    if (replaced) {
      const freed = freedFor(project, tileset, replaced);
      tileset.chr = freed.chr;
      applyPack(tileset, plan);
      fitShape(replaced, picture, plan);
      return `Redrew ${replaced.name}`;
    }
    applyPack(tileset, plan);
    const shape = shapeFor(project, newId(), assetName(args.name, 'shape'), tileset, picture, plan);
    project.shapes.push(shape);
    return `Added ${shape.name}`;
  }
  if (proposal.kind === 'frames') {
    const { animation, tileset, frames } = planFrames(project, args);
    for (const f of frames) {
      applyPack(tileset, f.plan);
      const shape = shapeFor(
        project,
        newId(),
        `${animation.name}_${f.index + 1}`.slice(0, 32),
        tileset,
        f.picture,
        f.plan,
      );
      project.shapes.push(shape);
      const frame = animation.frames[f.index];
      if (frame) {
        frame.shapeId = shape.id;
        delete frame.dx;
        delete frame.dy;
        delete frame.flipX;
        delete frame.flipY;
        if (f.ticks) frame.ticks = f.ticks;
      } else animation.frames.push({ shapeId: shape.id, ticks: f.ticks ?? DEFAULT_TICKS });
    }
    const guide = guideOf(project.guides, animation.id);
    if (guide) alignGuide(guide, animation.frames.length);
    return `Drew ${frames.length} ${frames.length === 1 ? 'frame' : 'frames'} of ${animation.name}`;
  }
  if (proposal.kind === 'guides') {
    const { animation, frames } = readGuides(project, args);
    const last = animation.frames.at(-1);
    while (animation.frames.length < frames.length) animation.frames.push(structuredClone(last));
    frames.forEach((f, i) => {
      if (f.ticks) animation.frames[i].ticks = f.ticks;
    });
    const guide = ensureGuide(project.guides, animation, newId());
    frames.forEach((f, i) => (guide.frames[i] = { strokes: f.strokes }));
    return `Set the guides of ${animation.name}`;
  }
  throw new Error(`Unknown proposal kind ${proposal.kind}`);
}

/** A frame's sprites as the game places them (frameSprites), re-exported for the page. */
export { frameSprites };
