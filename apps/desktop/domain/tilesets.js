// Tilesets and their pixels. A tileset is one CHR bank's worth of graphics:
// three planes of 2048 bytes, each plane 256 tiles of 8 rows, bit 0 the
// leftmost pixel. A 3bpp pixel's color index is p0 | p1 << 1 | p2 << 2; a
// 1bpp tileset holds three independent mono pages, one per plane. Beside the
// pixels, each tile records the palette bank it was drawn against
// (tilePaletteBanks). Studio packs a tileset's tiles from drawings
// (tilepack.js); see docs/model.md. Also the pixel shapes the drawing editor
// draws with. Nothing here touches the page.
import { lineBetween } from './geometry.js';

export const GH = 8,
  TILES = 256,
  PLANE = TILES * GH,
  TILESET_BYTES = 3 * PLANE;

/** A new, blank 3bpp tileset. */
export function newTileset(id, name) {
  return {
    id,
    name,
    bpp: 3,
    chr: Array(TILESET_BYTES).fill(0),
    tilePaletteBanks: Array(TILES).fill(0),
  };
}

/**
 * One pixel of a tile. A 1bpp tileset reads a single plane; `plane` is the
 * page being viewed, which belongs to the editor rather than the tileset.
 */
export function tilePixel(tileset, tile, x, y, plane = 0) {
  const bit = (p) => (tileset.chr[p * PLANE + tile * GH + y] >> x) & 1;
  return tileset.bpp === 1 ? bit(plane) : bit(0) | (bit(1) << 1) | (bit(2) << 2);
}

/**
 * The color index at (x, y) of a placed tile: a background cell or a sprite,
 * {tile, flipX, flipY}, with its flips applied.
 */
export function placedPixel(tileset, placed, x, y, plane = 0) {
  return tilePixel(tileset, placed.tile, placed.flipX ? 7 - x : x, placed.flipY ? 7 - y : y, plane);
}

/** Sets one pixel of a tile; on a 1bpp tileset any value but 0 sets the bit. */
export function setTilePixel(tileset, tile, x, y, value, plane = 0) {
  for (const p of tileset.bpp === 1 ? [plane] : [0, 1, 2]) {
    const i = p * PLANE + tile * GH + y,
      bit = tileset.bpp === 1 ? (value ? 1 : 0) : (value >> p) & 1;
    if (bit) tileset.chr[i] |= 1 << x;
    else tileset.chr[i] &= ~(1 << x);
  }
}

// ===== drawing =====

/** Whether a fill pattern ('solid', 'checker' or 'stripes') covers pixel (x, y). */
export function patternAt(pattern, x, y) {
  return pattern === 'solid' || (pattern === 'checker' ? (x + y) % 2 === 0 : y % 2 === 0);
}

/**
 * The pixels a freehand stroke covers from `from` to `to`, both [x, y]:
 * every pixel on the straight line, so a fast drag leaves no gaps.
 */
export function strokePixels(from, to) {
  return lineBetween(from, to);
}

/**
 * The pixels of a 'line', 'rectangle' or 'ellipse' between corners a and b,
 * each once. A filled rectangle or ellipse also covers every pixel between
 * its outline's leftmost and rightmost on each row.
 */
export function shapePixels(kind, a, b, filled) {
  const out = new Map(),
    add = (x, y) => out.set(x + ',' + y, [x, y]);
  // Bresenham's line.
  const line = (x0, y0, x1, y1) => {
    const dx = Math.abs(x1 - x0),
      sx = x0 < x1 ? 1 : -1,
      dy = -Math.abs(y1 - y0),
      sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    while (true) {
      add(x0, y0);
      if (x0 === x1 && y0 === y1) break;
      const e = 2 * err;
      if (e >= dy) {
        err += dy;
        x0 += sx;
      }
      if (e <= dx) {
        err += dx;
        y0 += sy;
      }
    }
  };
  const x0 = Math.min(a[0], b[0]),
    x1 = Math.max(a[0], b[0]),
    y0 = Math.min(a[1], b[1]),
    y1 = Math.max(a[1], b[1]);
  if (kind === 'line' || x0 === x1 || y0 === y1) line(a[0], a[1], b[0], b[1]);
  else if (kind === 'rectangle') {
    line(x0, y0, x1, y0);
    line(x1, y0, x1, y1);
    line(x1, y1, x0, y1);
    line(x0, y1, x0, y0);
  } else {
    // The ellipse as short lines between points around it, close enough
    // together that no pixel of the outline is skipped.
    const cx = (x0 + x1) / 2,
      cy = (y0 + y1) / 2,
      rx = (x1 - x0) / 2,
      ry = (y1 - y0) / 2,
      steps = Math.ceil(8 * Math.PI * Math.max(rx, ry));
    let prev = [x1, Math.round(cy)];
    for (let n = 1; n <= steps; n++) {
      const angle = (n * 2 * Math.PI) / steps,
        next = [Math.round(cx + rx * Math.cos(angle)), Math.round(cy + ry * Math.sin(angle))];
      line(prev[0], prev[1], next[0], next[1]);
      prev = next;
    }
  }
  if (kind !== 'line' && filled) {
    for (let y = y0; y <= y1; y++) {
      const row = [...out.values()].filter((p) => p[1] === y).map((p) => p[0]);
      if (row.length) for (let x = Math.min(...row); x <= Math.max(...row); x++) add(x, y);
    }
  }
  return [...out.values()];
}
