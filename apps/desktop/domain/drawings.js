// Drawings: pictures drawn pixel by pixel, the way an artist draws, before
// anything is cut into tiles. A drawing is one size, width × height pixels,
// with one or more frames (an animation's poses, or just one picture). Each
// pixel holds 0 (transparent) or a palette bank and a color index, packed as
// bank * 8 + ink with ink 1-7. The tile lines, every 8 pixels from the grid
// offset, are a guide only: nothing here cuts the drawing into tiles. The
// tile report says which 8 × 8 cells would be the same tile, as is or
// mirrored, so reuse shows while drawing. Nothing here touches the page.
import { floodFill } from './geometry.js';

/** The largest drawing: the physical screen. */
export const MAX_WIDTH = 320,
  MAX_HEIGHT = 200,
  MAX_FRAMES = 64;

/** A pixel value from a bank and a color index; ink 0 is transparent. */
export const pixelValue = (bank, ink) => (ink ? bank * 8 + ink : 0);
/** The bank and color index of a pixel value. */
export const pixelBank = (v) => v >> 3;
export const pixelInk = (v) => v & 7;

/** A blank frame for a width × height drawing. */
export const blankFrame = (width, height) => ({ pixels: Array(width * height).fill(0) });

/** A new drawing of one blank frame, 16 × 24 by default (a two-by-three-tile character). */
export function newDrawing(id, name, width = 16, height = 24) {
  return { id, name, width, height, gridX: 0, gridY: 0, frames: [blankFrame(width, height)] };
}

/** The pixel at (x, y) of a frame, 0 outside the drawing. */
export function pixelAt(drawing, frame, x, y) {
  if (x < 0 || y < 0 || x >= drawing.width || y >= drawing.height) return 0;
  return frame.pixels[y * drawing.width + x];
}

/** Sets the pixel at (x, y) of a frame; outside the drawing it does nothing. */
export function setPixel(drawing, frame, x, y, v) {
  if (x < 0 || y < 0 || x >= drawing.width || y >= drawing.height) return;
  frame.pixels[y * drawing.width + x] = v;
}

/** The pixels a fill at `start` [x, y] covers: same value, 4-connected. */
export function fillPixels(drawing, frame, start) {
  return floodFill(drawing.width, drawing.height, start, (x, y) => pixelAt(drawing, frame, x, y));
}

/**
 * Resizes a drawing to width × height, keeping every frame's pixels where
 * they were from the top-left corner; new pixels are transparent.
 */
export function resizeDrawing(drawing, width, height) {
  for (const frame of drawing.frames)
    for (const layer of LAYERS) {
      if (!frame[layer]) continue;
      const pixels = Array(width * height).fill(0);
      for (let y = 0; y < Math.min(height, drawing.height); y++)
        for (let x = 0; x < Math.min(width, drawing.width); x++)
          pixels[y * width + x] = frame[layer][y * drawing.width + x];
      frame[layer] = pixels;
    }
  drawing.width = width;
  drawing.height = height;
}

/** Moves every pixel of a frame by (dx, dy); pixels pushed past the edge are lost. */
export function shiftFrame(drawing, frame, dx, dy) {
  for (const layer of LAYERS) {
    if (!frame[layer]) continue;
    const from = { pixels: frame[layer] },
      pixels = Array(drawing.width * drawing.height).fill(0);
    for (let y = 0; y < drawing.height; y++)
      for (let x = 0; x < drawing.width; x++)
        pixels[y * drawing.width + x] = pixelAt(drawing, from, x - dx, y - dy);
    frame[layer] = pixels;
  }
}

// ===== the pose sketch =====
// Beside its art, a frame can hold a pose sketch: a rough drawing of where
// each part of the body goes, in three depths, front, center and back, so a
// reader (a person or an AI) can tell which limb is which and what is in
// front. It is a guide only: it never becomes tiles.

/** The pose sketch's values: 0 empty, then back, center and front. */
export const POSE_BACK = 1,
  POSE_CENTER = 2,
  POSE_FRONT = 3;
/** Each depth's name and the color it is drawn in. */
export const POSE_DEPTHS = [
  { value: POSE_FRONT, name: 'Front', color: '#3ddc84' },
  { value: POSE_CENTER, name: 'Center', color: '#f2f2f2' },
  { value: POSE_BACK, name: 'Back', color: '#ff4a4a' },
];
/**
 * How a list names frame `i` of a drawing: the drawing's name, and the
 * frame's own name or number when it has several.
 */
export function frameLabel(drawing, i) {
  return drawing.frames.length > 1
    ? `${drawing.name} ${drawing.frames[i].name || i + 1}`
    : drawing.name;
}

/** A frame's layers: its art and its pose sketch. */
export const LAYERS = ['pixels', 'pose'];

/** A frame's pose sketch, made blank the first time it is needed. */
export function framePose(drawing, frame) {
  frame.pose ??= Array(drawing.width * drawing.height).fill(0);
  return frame.pose;
}

// ===== tiles =====

/**
 * The 8 × 8 cells the tile lines make, as {x, y} pixel corners: lines every
 * 8 pixels from (gridX, gridY), so the first column or row of cells can
 * start above or left of the drawing.
 */
export function gridCells(drawing) {
  const ox = ((drawing.gridX ?? 0) % 8) - (drawing.gridX % 8 ? 8 : 0),
    oy = ((drawing.gridY ?? 0) % 8) - (drawing.gridY % 8 ? 8 : 0),
    cells = [];
  for (let y = oy; y < drawing.height; y += 8)
    for (let x = ox; x < drawing.width; x += 8) cells.push({ x, y });
  return cells;
}

/** A cell's 64 color indices, row by row, read through a flip. */
function cellInks(drawing, frame, cell, flipX = false, flipY = false) {
  const inks = [];
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++)
      inks.push(
        pixelInk(
          pixelAt(drawing, frame, cell.x + (flipX ? 7 - x : x), cell.y + (flipY ? 7 - y : y)),
        ),
      );
  return inks;
}

/**
 * Which tile each inked cell of every frame would be. A tile holds color
 * indices only (the bank is chosen where it is placed), so two cells are the
 * same tile when their indices match, even in different banks. Mirrored
 * copies count as the same tile, since a sprite or a cell can flip.
 *
 * Returns {frames, tiles}: frames[f] lists each inked cell of frame f as
 * {x, y, tile, how, flip, banks}, where tile numbers the distinct tiles in
 * the order they first appear, how is 'same' or 'mirror' (relative to that
 * first appearance; 'first' for it), flip '', 'x', 'y' or 'xy' relative to
 * it, and banks the banks its pixels use (more than
 * one cannot be one sprite's colors). tiles[t] lists where tile t is used,
 * as {frame, cell}. In a drawing whose frames are in blocks (tileBlock),
 * every cell is a tile of its own.
 */
export function tileReport(drawing) {
  const known = new Map(),
    tiles = [],
    frames = [];
  drawing.frames.forEach((frame, f) => {
    const list = [];
    for (const cell of gridCells(drawing)) {
      const plain = cellInks(drawing, frame, cell);
      if (!plain.some((v) => v)) continue;
      const banks = new Set();
      for (let y = 0; y < 8; y++)
        for (let x = 0; x < 8; x++) {
          const v = pixelAt(drawing, frame, cell.x + x, cell.y + y);
          if (v) banks.add(pixelBank(v));
        }
      const key = plain.join('');
      let entry = drawing.tileBlock ? undefined : known.get(key);
      let how = 'same';
      if (!entry) {
        // A new tile: remember it under every flip, so a mirrored copy later
        // finds it.
        entry = { tile: tiles.length, flip: '' };
        tiles.push([]);
        how = 'first';
        for (const flip of ['', 'x', 'y', 'xy']) {
          const k = cellInks(drawing, frame, cell, flip.includes('x'), flip.includes('y')).join('');
          if (!known.has(k)) known.set(k, { tile: entry.tile, flip });
        }
      } else if (entry.flip) how = 'mirror';
      const item = {
        x: cell.x,
        y: cell.y,
        tile: entry.tile,
        how,
        flip: how === 'first' ? '' : entry.flip,
        banks: [...banks].sort((a, b) => a - b),
      };
      list.push(item);
      tiles[entry.tile].push({ frame: f, cell: item });
    }
    frames.push(list);
  });
  return { frames, tiles };
}

/**
 * How a cell relates to the rest of the drawing: 'unique' when no other cell
 * uses its tile, 'repeat' when another uses it the same way round, 'mirror'
 * when the others only use it flipped.
 */
export function cellReuse(report, cell) {
  const others = report.tiles[cell.tile].filter((u) => u.cell !== cell);
  if (!others.length) return 'unique';
  return others.some((u) => u.cell.flip === cell.flip) ? 'repeat' : 'mirror';
}

/**
 * Totals for the status line: distinct tiles in the whole drawing, cells
 * (sprites, for a character) in frame `f`, and how many of those are tiles
 * no other cell anywhere uses.
 */
export function reportTotals(report, f) {
  const cells = report.frames[f] ?? [];
  return {
    tiles: report.tiles.length,
    cells: cells.length,
    unique: cells.filter((c) => report.tiles[c.tile].length === 1).length,
    mixed: cells.filter((c) => c.banks.length > 1).length,
  };
}

// ===== files =====
// A drawing file stores each frame as rows of two hex digits per pixel, so
// it stays small and a diff shows which rows changed.

/** A frame's pixels as hex rows. */
export function packRows(drawing, frame) {
  const rows = [];
  for (let y = 0; y < drawing.height; y++) {
    let row = '';
    for (let x = 0; x < drawing.width; x++)
      row += frame.pixels[y * drawing.width + x].toString(16).padStart(2, '0');
    rows.push(row);
  }
  return rows;
}

/** Hex rows back as a frame's pixels. */
export function unpackRows(width, height, rows) {
  const pixels = Array(width * height).fill(0);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      pixels[y * width + x] = parseInt(rows[y]?.slice(x * 2, x * 2 + 2) || '0', 16) || 0;
  return { pixels };
}

/** A pose sketch as rows of one digit per pixel; undefined when it is empty. */
function packPose(drawing, frame) {
  if (!frame.pose?.some((v) => v)) return undefined;
  const rows = [];
  for (let y = 0; y < drawing.height; y++)
    rows.push(frame.pose.slice(y * drawing.width, (y + 1) * drawing.width).join(''));
  return rows;
}
function unpackPose(width, height, rows) {
  const pose = Array(width * height).fill(0);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) pose[y * width + x] = Number(rows[y]?.[x] ?? 0) || 0;
  return pose;
}

/** A drawing as the project stores it. */
export function storedDrawing(d) {
  return {
    id: d.id,
    name: d.name,
    width: d.width,
    height: d.height,
    gridX: d.gridX ?? 0,
    gridY: d.gridY ?? 0,
    ...(d.tileset ? { tileset: d.tileset } : {}),
    ...(d.tileBlock ? { tileBlock: d.tileBlock } : {}),
    ...(d.sprite ? { sprite: structuredClone(d.sprite) } : {}),
    frames: d.frames.map((f) => {
      const pose = packPose(d, f);
      return {
        ...(f.name ? { name: f.name } : {}),
        rows: packRows(d, f),
        ...(pose ? { pose } : {}),
        ...(f.reference ? { reference: { ...f.reference } } : {}),
        ...(f.tiles?.length ? { tiles: f.tiles.map(packTile) } : {}),
      };
    }),
  };
}

/** A stored drawing back in the editor's form. */
export function loadedDrawing(d) {
  return {
    id: d.id,
    name: d.name,
    width: d.width,
    height: d.height,
    gridX: d.gridX ?? 0,
    gridY: d.gridY ?? 0,
    ...(d.tileset ? { tileset: d.tileset } : {}),
    ...(d.tileBlock ? { tileBlock: d.tileBlock } : {}),
    ...(d.sprite ? { sprite: structuredClone(d.sprite) } : {}),
    frames: d.frames.map((f) => ({
      ...(f.name ? { name: f.name } : {}),
      ...unpackRows(d.width, d.height, f.rows),
      ...(f.pose ? { pose: unpackPose(d.width, d.height, f.pose) } : {}),
      ...(f.reference ? { reference: { ...f.reference } } : {}),
      ...(f.tiles ? { tiles: f.tiles.map(unpackTile) } : {}),
    })),
  };
}

/**
 * A packed cell as a file keeps it: "x,y:tile", then h and/or v when the
 * tile is drawn mirrored. The tile packer wrote these; see domain/tilepack.js.
 */
export const packTile = (t) => `${t.x},${t.y}:${t.tile}${t.flipX ? 'h' : ''}${t.flipY ? 'v' : ''}`;
export function unpackTile(text) {
  const [, x, y, tile, flips] = /^(-?\d+),(-?\d+):(\d+)([hv]*)$/.exec(text) ?? [];
  return {
    x: Number(x),
    y: Number(y),
    tile: Number(tile),
    flipX: flips?.includes('h') ?? false,
    flipY: flips?.includes('v') ?? false,
  };
}

// ===== blocks =====
// A block is a rectangle of pixel values lifted out of a frame:
// {width, height, data}, row by row, 0 transparent.

/** The rectangle {x, y, width, height} kept within the drawing; null when nothing is left. */
export function clipRect(drawing, r) {
  const x0 = Math.max(0, r.x),
    y0 = Math.max(0, r.y),
    x1 = Math.min(drawing.width, r.x + r.width),
    y1 = Math.min(drawing.height, r.y + r.height);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

/** Copies a rectangle of a frame out as a block. */
export function copyBlock(drawing, frame, r) {
  const data = [];
  for (let y = 0; y < r.height; y++)
    for (let x = 0; x < r.width; x++) data.push(pixelAt(drawing, frame, r.x + x, r.y + y));
  return { width: r.width, height: r.height, data };
}

/** Makes a rectangle of a frame transparent. */
export function clearRect(drawing, frame, r) {
  for (let y = r.y; y < r.y + r.height; y++)
    for (let x = r.x; x < r.x + r.width; x++) setPixel(drawing, frame, x, y, 0);
}

/**
 * Draws a block with its top-left at (x, y). Its transparent pixels leave the
 * frame alone, the way a sprite's would; pixels past the edge are dropped.
 */
export function placeBlock(drawing, frame, block, x, y, opaque = false) {
  for (let by = 0; by < block.height; by++)
    for (let bx = 0; bx < block.width; bx++) {
      const v = block.data[by * block.width + bx];
      if (v || opaque) setPixel(drawing, frame, x + bx, y + by, v);
    }
}

/** A block turned a quarter clockwise: its width and height swap. */
export function rotateBlock(block) {
  const data = [];
  for (let y = 0; y < block.width; y++)
    for (let x = 0; x < block.height; x++)
      data.push(block.data[(block.height - 1 - x) * block.width + y]);
  return { width: block.height, height: block.width, data };
}

/** A block mirrored left-right ('x') or top-bottom ('y'). */
export function flipBlock(block, axis) {
  const data = [];
  for (let y = 0; y < block.height; y++)
    for (let x = 0; x < block.width; x++)
      data.push(
        block.data[
          (axis === 'y' ? block.height - 1 - y : y) * block.width +
            (axis === 'x' ? block.width - 1 - x : x)
        ],
      );
  return { width: block.width, height: block.height, data };
}

// ===== an agent's edits =====
// Assist's draw_drawing tool: an agent sends frames as rows, the same two hex
// digits per pixel the files use (or '..' for transparent), and pose rows of
// one digit per pixel (0 none, 1 back, 2 center, 3 front).

/** Reads an agent's art rows into pixels; throws with a message it can act on. */
export function readArtRows(width, height, rows, where) {
  if (!Array.isArray(rows) || rows.length !== height)
    throw new Error(`${where}: art needs ${height} rows, one per pixel row.`);
  const pixels = [];
  rows.forEach((row, y) => {
    if (typeof row !== 'string' || row.length !== width * 2)
      throw new Error(`${where}: art row ${y} needs ${width * 2} characters, two per pixel.`);
    for (let x = 0; x < width; x++) {
      const pair = row.slice(x * 2, x * 2 + 2);
      const v = pair === '..' ? 0 : /^[0-9a-f]{2}$/i.test(pair) ? parseInt(pair, 16) : -1;
      if (v < 0 || v > 127)
        throw new Error(
          `${where}: art row ${y}, pixel ${x} is "${pair}"; use 00-7f (bank × 8 + color) or "..".`,
        );
      pixels.push(pixelInk(v) ? v : 0);
    }
  });
  return pixels;
}

/** Reads an agent's pose rows; throws with a message it can act on. */
export function readPoseRows(width, height, rows, where) {
  if (!Array.isArray(rows) || rows.length !== height)
    throw new Error(`${where}: pose needs ${height} rows, one per pixel row.`);
  const pose = [];
  rows.forEach((row, y) => {
    if (typeof row !== 'string' || !new RegExp(`^[0-3.]{${width}}$`).test(row))
      throw new Error(`${where}: pose row ${y} needs ${width} digits 0-3 (or '.').`);
    for (const c of row) pose.push(c === '.' ? 0 : Number(c));
  });
  return pose;
}

/** A frame's pose as digit rows, for an agent to read. */
export function poseRows(drawing, frame) {
  return packPose(drawing, frame) ?? [];
}

/**
 * Applies an agent's draw_drawing call to `drawings`: changes or adds frames
 * of the drawing named `args.drawing`, or makes it (args.width × args.height)
 * when there is none. Frames are numbered from 1, as the editor shows them;
 * a frame without a number is added at the end. Returns what it did.
 * @param {any[]} drawings
 * @param {any} args
 * @param {() => string} newId
 */
export function applyDrawingEdit(drawings, args, newId) {
  const ref = String(args.drawing ?? '').trim();
  if (!ref) throw new Error('Name the drawing to change or make.');
  let drawing =
    drawings.find((d) => d.id === ref) ??
    drawings.find((d) => d.name.toLowerCase() === ref.toLowerCase());
  const specs = Array.isArray(args.frames) ? args.frames : [];
  if (!specs.length) throw new Error('Send at least one frame.');
  let made = false;
  if (!drawing) {
    const { width, height } = args;
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      width > MAX_WIDTH ||
      height > MAX_HEIGHT
    )
      throw new Error(
        `There is no drawing "${ref}". To make one, give its width and height in pixels (at most ${MAX_WIDTH} × ${MAX_HEIGHT}).`,
      );
    const name = ref.replace(/[^A-Za-z0-9_]+/g, '_').slice(0, 32) || 'drawing';
    drawing = { ...newDrawing(newId(), name, width, height), frames: [] };
    drawings.push(drawing);
    made = true;
  }
  const changed = [],
    added = [];
  for (const spec of specs) {
    const number = spec.frame;
    let frame;
    if (number === undefined || number === drawing.frames.length + 1) {
      if (drawing.frames.length >= MAX_FRAMES)
        throw new Error(`A drawing has at most ${MAX_FRAMES} frames.`);
      frame = blankFrame(drawing.width, drawing.height);
      drawing.frames.push(frame);
      added.push(drawing.frames.length);
    } else if (Number.isInteger(number) && number >= 1 && number <= drawing.frames.length) {
      frame = drawing.frames[number - 1];
      changed.push(number);
    } else
      throw new Error(
        `${drawing.name} has frames 1-${drawing.frames.length}; frame ${number} is not one (leave it out to add a frame).`,
      );
    const where = `Frame ${drawing.frames.indexOf(frame) + 1}`;
    if (spec.art === undefined && spec.pose === undefined && !added.includes(drawing.frames.length))
      throw new Error(`${where}: send art rows, pose rows or both.`);
    if (spec.art !== undefined)
      frame.pixels = readArtRows(drawing.width, drawing.height, spec.art, where);
    if (spec.pose !== undefined)
      frame.pose = readPoseRows(drawing.width, drawing.height, spec.pose, where);
    if (typeof spec.name === 'string' && spec.name.trim())
      frame.name = spec.name.trim().slice(0, 40);
  }
  if (!drawing.frames.length) drawing.frames.push(blankFrame(drawing.width, drawing.height));
  const list = (n) => (n.length === 1 ? `frame ${n[0]}` : `frames ${n.join(', ')}`);
  const parts = [];
  if (changed.length) parts.push(`changed ${list(changed)}`);
  if (added.length) parts.push(`added ${list(added)}`);
  return `${made ? 'Made' : 'In'} ${drawing.name}: ${parts.join(', ')}`;
}
