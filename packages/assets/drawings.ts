// Drawings: pictures drawn pixel by pixel, with one or more frames, before
// anything is cut into tiles. Each frame is stored as rows of two hex digits
// per pixel: 00 is transparent, otherwise bank * 8 + color index. Drawings
// are Studio's own working files, like guides: they never reach the game,
// and a portable project keeps them in assets/drawings/, outside
// clementina.yaml.

/** Limits that keep a drawing within the screen and a file readable. */
export const MAX_DRAWING_WIDTH = 320,
  MAX_DRAWING_HEIGHT = 200,
  MAX_DRAWING_FRAMES = 64;

/** One frame: `height` rows of `width` two-digit hex pixels, and an optional name (a pose). */
export type DrawingFrame = {
  name?: string;
  rows: string[];
  /**
   * The pose sketch, a guide that never becomes tiles: `height` rows of one
   * digit per pixel, 0 empty, 1 back, 2 center, 3 front.
   */
  pose?: string[];
  /** A reference image shown under the frame while drawing; never exported. */
  reference?: FrameReference;
  /**
   * The tile each inked cell packed to last time, as "x,y:tile" with h/v for
   * a mirrored tile. Studio writes these when it packs; they keep a tile's
   * number when the drawing is edited, so shapes and maps using it follow.
   */
  tiles?: string[];
};
/**
 * Where a frame shows a reference image: which image, which of its frames (an
 * animated GIF has several), its top-left corner and scale in drawing pixels,
 * and how opaque it is.
 */
export type FrameReference = {
  image: string;
  frame: number;
  x: number;
  y: number;
  scale: number;
  opacity: number;
};
/**
 * A reference image: a picture to draw over, such as a photo or a GIF of a
 * run cycle. Kept with the project as base64; a portable project keeps it as a
 * file in assets/drawings/references/.
 */
export type ReferenceImage = { id: string; name: string; mime: string; data: string };
export const REFERENCE_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/gif': 'gif',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
/** The largest reference image: 8 MB. */
export const MAX_REFERENCE_BYTES = 8 * 1024 * 1024;
export type Drawing = {
  id: string;
  name: string;
  width: number;
  height: number;
  /** Where the 8-pixel tile lines start, 0-7 on each axis. */
  gridX: number;
  gridY: number;
  /**
   * The tileset (tile bank) Studio packs this drawing into, by id; without
   * it the drawing is not cut into tiles.
   */
  tileset?: string;
  /**
   * Frames in blocks: the first tile of a run that holds every frame's cells
   * in order, for a game that copies a frame's tiles into place in one piece.
   * Frame f's cells (every cell on the tile lines, row by row, blank ones
   * too) are tiles tileBlock + f × cells onward, and no other cell shares
   * them. Without it, cells share tiles and take any free number.
   */
  tileBlock?: number;
  frames: DrawingFrame[];
  /**
   * When the drawing is a sprite: the point the game positions (its origin),
   * collision boxes and named frame sequences, in drawing pixels. Studio makes
   * a shape per frame and an animation per sequence from them.
   */
  sprite?: DrawingSprite;
};
export type DrawingSprite = {
  originX: number;
  originY: number;
  hitboxes?: {
    x: number;
    y: number;
    width: number;
    height: number;
    type: string;
    frames?: number[];
  }[];
  animations?: { name: string; frames: string; ticks: number }[];
};

const ROW = /^(?:[0-7][0-9a-f])*$/,
  POSE_ROW = /^[0-3]*$/,
  TILE = /^-?\d{1,3},-?\d{1,3}:\d{1,3}h?v?$/;
const size = (v: unknown, max: number) =>
  Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max;
const offset = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 7;

const finite = (v: unknown, lo: number, hi: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
function validReference(r: FrameReference | undefined, images: Set<string>) {
  return (
    r === undefined ||
    (!!r &&
      images.has(r.image) &&
      Number.isInteger(r.frame) &&
      r.frame >= 0 &&
      finite(r.x, -4096, 4096) &&
      finite(r.y, -4096, 4096) &&
      finite(r.scale, 0.01, 64) &&
      finite(r.opacity, 0, 1))
  );
}

const int = (v: unknown, lo: number, hi: number) =>
  Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
function validSprite(s: DrawingSprite): boolean {
  return (
    !!s &&
    int(s.originX, -512, 832) &&
    int(s.originY, -512, 712) &&
    (s.hitboxes === undefined ||
      (Array.isArray(s.hitboxes) &&
        s.hitboxes.every(
          (b) =>
            int(b.x, -512, 832) &&
            int(b.y, -512, 712) &&
            int(b.width, 1, 320) &&
            int(b.height, 1, 200) &&
            typeof b.type === 'string' &&
            /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(b.type) &&
            (b.frames === undefined ||
              (Array.isArray(b.frames) && b.frames.every((f) => int(f, 1, 64)))),
        ))) &&
    (s.animations === undefined ||
      (Array.isArray(s.animations) &&
        s.animations.every(
          (a) =>
            typeof a.name === 'string' &&
            typeof a.frames === 'string' &&
            a.frames.length <= 400 &&
            int(a.ticks, 1, 255),
        )))
  );
}
/** Throws when reference images aren't valid. */
export function validateReferenceImages(images: ReferenceImage[]): void {
  if (!Array.isArray(images)) throw Error('Invalid reference images');
  const ids = new Set<string>();
  for (const i of images) {
    if (!i || typeof i.id !== 'string' || !/^[\w-]{1,64}$/.test(i.id) || ids.has(i.id))
      throw Error('Reference image identities must be unique');
    ids.add(i.id);
    if (typeof i.name !== 'string' || !REFERENCE_TYPES[i.mime] || typeof i.data !== 'string')
      throw Error(`Reference image ${i.name} is not a PNG, GIF, JPEG or WebP image`);
    if ((i.data.length * 3) / 4 > MAX_REFERENCE_BYTES)
      throw Error(`Reference image ${i.name} is larger than 8 MB`);
  }
}

/** Throws when `drawings` aren't valid; `images` are the reference images' ids. */
export function validateDrawings(drawings: Drawing[], images: Iterable<string> = []): void {
  const imageIds = new Set(images);
  if (!Array.isArray(drawings)) throw Error('Invalid drawings');
  const ids = new Set<string>(),
    names = new Set<string>();
  for (const d of drawings) {
    if (!d || typeof d.id !== 'string' || !d.id || ids.has(d.id))
      throw Error('Drawing identities must be unique');
    ids.add(d.id);
    if (typeof d.name !== 'string' || !d.name.trim()) throw Error('A drawing needs a name');
    if (names.has(d.name)) throw Error(`Two drawings are named ${d.name}`);
    names.add(d.name);
    if (!size(d.width, MAX_DRAWING_WIDTH) || !size(d.height, MAX_DRAWING_HEIGHT))
      throw Error(`Drawing ${d.name} has an invalid size`);
    if (!offset(d.gridX) || !offset(d.gridY))
      throw Error(`Drawing ${d.name} has an invalid tile grid offset`);
    if (d.tileset !== undefined && (typeof d.tileset !== 'string' || !d.tileset))
      throw Error(`Drawing ${d.name} has an invalid tile bank`);
    if (d.tileBlock !== undefined && (!d.tileset || !int(d.tileBlock, 1, 255)))
      throw Error(`Drawing ${d.name} has an invalid first tile for its frames' blocks`);
    if (d.sprite !== undefined && !validSprite(d.sprite))
      throw Error(`Drawing ${d.name} has an invalid sprite setup`);
    if (!Array.isArray(d.frames) || !d.frames.length || d.frames.length > MAX_DRAWING_FRAMES)
      throw Error(`Drawing ${d.name} needs 1 to ${MAX_DRAWING_FRAMES} frames`);
    for (const f of d.frames)
      if (
        !f ||
        (f.name !== undefined && (typeof f.name !== 'string' || f.name.length > 48)) ||
        !Array.isArray(f.rows) ||
        f.rows.length !== d.height ||
        !f.rows.every((r) => typeof r === 'string' && r.length === d.width * 2 && ROW.test(r)) ||
        (f.pose !== undefined &&
          (!Array.isArray(f.pose) ||
            f.pose.length !== d.height ||
            !f.pose.every(
              (r) => typeof r === 'string' && r.length === d.width && POSE_ROW.test(r),
            )))
      )
        throw Error(`Drawing ${d.name} has a frame that does not match its size`);
      else if (
        f.tiles !== undefined &&
        (!Array.isArray(f.tiles) || !f.tiles.every((t) => typeof t === 'string' && TILE.test(t)))
      )
        throw Error(`Drawing ${d.name} has a frame with invalid packed tiles`);
      else if (!validReference(f.reference, imageIds))
        throw Error(`Drawing ${d.name} has a frame with an invalid reference image`);
  }
}

/** The file a portable project keeps a drawing in, relative to its root. */
export const drawingFileName = (d: Drawing) =>
  `assets/drawings/${d.name.replace(/[^\w.-]+/g, '_')}.drawing.json`;

/** A drawing as its own JSON file. */
export function encodeDrawing(d: Drawing): string {
  return (
    JSON.stringify(
      {
        format: 'clementina-studio-drawing',
        version: 1,
        id: d.id,
        name: d.name,
        width: d.width,
        height: d.height,
        gridX: d.gridX,
        gridY: d.gridY,
        ...(d.tileset ? { tileset: d.tileset } : {}),
        ...(d.tileBlock ? { tileBlock: d.tileBlock } : {}),
        ...(d.sprite ? { sprite: d.sprite } : {}),
        frames: d.frames,
      },
      null,
      2,
    ) + '\n'
  );
}

/** Reads a drawing file; validation happens with the project. */
export function decodeDrawing(text: string): Drawing {
  const d = JSON.parse(text);
  if (d?.format !== 'clementina-studio-drawing' || d.version !== 1)
    throw Error('Not a drawing file');
  return {
    id: d.id,
    name: d.name,
    width: d.width,
    height: d.height,
    gridX: d.gridX ?? 0,
    gridY: d.gridY ?? 0,
    ...(typeof d.tileset === 'string' && d.tileset ? { tileset: d.tileset } : {}),
    ...(d.tileBlock !== undefined ? { tileBlock: d.tileBlock } : {}),
    ...(d.sprite ? { sprite: d.sprite } : {}),
    frames: d.frames,
  };
}
