// Packing drawings into a tileset: the drawings are what the user draws, and
// a tileset (one CHR bank of 256 tiles) is what Studio makes from them. Each
// drawing names the tileset it packs into. Every inked 8 × 8 cell on a
// drawing's tile lines becomes a tile; a cell that matches a tile already
// packed, as is or mirrored, reuses it. A tile holds color indices only: the
// palette bank is chosen where it is placed, so the same shape in two banks
// is one tile.
//
// Numbers stay put: a tile the tileset already holds keeps its number when
// the drawings are packed again, new tiles take the lowest free numbers and
// tiles no drawing uses any more are cleared. Tile 0 stays blank. Pure:
// nothing here touches the page.
import { gridCells, pixelAt, pixelBank, pixelInk } from './drawings.js';
import { TILES, newTileset, setTilePixel, tilePixel } from './tilesets.js';

const FLIPS = [
  [false, false],
  [true, false],
  [false, true],
  [true, true],
];

/** A cell's 64 color indices as a key, read through a flip. */
function cellKey(drawing, frame, cell, flipX, flipY) {
  let key = '';
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++)
      key += pixelInk(
        pixelAt(drawing, frame, cell.x + (flipX ? 7 - x : x), cell.y + (flipY ? 7 - y : y)),
      );
  return key;
}
/** A tile's 64 color indices as a key, read through a flip. */
function tileKey(tileset, tile, flipX = false, flipY = false) {
  let key = '';
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++)
      key += tilePixel(tileset, tile, flipX ? 7 - x : x, flipY ? 7 - y : y);
  return key;
}
const BLANK = '0'.repeat(64);

/** The bank most of a cell's inked pixels use, and every bank it uses. */
function cellBanks(drawing, frame, cell) {
  const counts = new Map();
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const v = pixelAt(drawing, frame, cell.x + x, cell.y + y);
      if (pixelInk(v)) counts.set(pixelBank(v), (counts.get(pixelBank(v)) ?? 0) + 1);
    }
  const banks = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([b]) => b);
  return { bank: banks[0] ?? 0, banks };
}

/**
 * Packs `drawings` (in order) into a copy of `tileset`.
 *
 * Returns {tileset, placements, used, errors}: the packed tileset;
 * placements[drawingId][frame] lists each inked cell as {x, y, tile, flipX,
 * flipY, bank, mixed}, where drawing the tile flipped as told at (x, y), in
 * `bank`, gives the cell (mixed: its pixels use more than one bank, which one
 * placed tile cannot show); used counts the tiles in use, tile 0 included;
 * errors says what did not fit. When the drawings need more tiles than the
 * tileset holds, the tileset is returned unchanged.
 * @param {any} tileset
 * @param {any[]} drawings
 */
export function packDrawings(tileset, drawings) {
  // Where each tile the tileset already holds can be found, under any flip.
  const old = new Map();
  for (let t = 1; t < TILES; t++) {
    const plain = tileKey(tileset, t);
    if (plain === BLANK) continue;
    for (const [fx, fy] of FLIPS) {
      const k = tileKey(tileset, t, fx, fy);
      if (!old.has(k)) old.set(k, { tile: t, flipX: fx, flipY: fy });
    }
  }
  // Each distinct tile the drawings need, in the order first met: its plain
  // key (the first cell's pixels), the bank it was first drawn in, and the
  // number it keeps or gets.
  /** @type {{ key: string, bank: number, tile: number }[]} */
  const needed = [];
  /** Every flip of every needed tile's key -> {index into needed, flipX, flipY}. */
  const known = new Map();
  /** @type {Record<string, any[][]>} */
  const placements = {};
  for (const drawing of drawings) {
    placements[drawing.id] = drawing.frames.map((frame) => {
      const cells = [];
      for (const cell of gridCells(drawing)) {
        const key = cellKey(drawing, frame, cell, false, false);
        if (key === BLANK) continue;
        let found = known.get(key);
        if (!found) {
          needed.push({ key, bank: cellBanks(drawing, frame, cell).bank, tile: 0 });
          const index = needed.length - 1;
          for (const [fx, fy] of FLIPS) {
            const k = cellKey(drawing, frame, cell, fx, fy);
            if (!known.has(k)) known.set(k, { index, flipX: fx, flipY: fy });
          }
          found = { index, flipX: false, flipY: false };
        }
        const { bank, banks } = cellBanks(drawing, frame, cell);
        cells.push({
          x: cell.x,
          y: cell.y,
          need: found.index,
          flipX: found.flipX,
          flipY: found.flipY,
          bank,
          mixed: banks.length > 1,
        });
      }
      return cells;
    });
  }
  if (needed.length > TILES - 1)
    return {
      tileset,
      placements: {},
      used: 0,
      errors: [
        `The drawings need ${needed.length} tiles; a tileset holds ${TILES - 1} besides blank tile 0.`,
      ],
    };
  // Keep the numbers of tiles the tileset already has. A tile found there
  // flipped is stored the old way round, so its cells flip once more.
  const claimed = new Set([0]);
  /** How each needed tile is stored relative to its plain key. */
  const stored = needed.map(() => ({ flipX: false, flipY: false }));
  needed.forEach((n, i) => {
    const hit = old.get(n.key);
    if (hit && !claimed.has(hit.tile)) {
      n.tile = hit.tile;
      stored[i] = { flipX: hit.flipX, flipY: hit.flipY };
      claimed.add(hit.tile);
    }
  });
  let next = 1;
  for (const n of needed) {
    if (n.tile) continue;
    while (claimed.has(next)) next++;
    n.tile = next;
    claimed.add(next);
  }
  // Write the tiles: the needed ones, the rest blank.
  const out = { ...structuredClone(tileset), bpp: 3 };
  out.chr = newTileset('', '').chr;
  out.tilePaletteBanks = Array(TILES).fill(0);
  needed.forEach((n, i) => {
    const { flipX, flipY } = stored[i];
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 8; x++)
        setTilePixel(out, n.tile, flipX ? 7 - x : x, flipY ? 7 - y : y, Number(n.key[y * 8 + x]));
    out.tilePaletteBanks[n.tile] = n.bank;
  });
  // A tile stored flipped (to keep its old number) flips its cells again.
  for (const frames of Object.values(placements))
    for (const cells of frames)
      for (const c of cells) {
        const s = stored[c.need];
        c.tile = needed[c.need].tile;
        c.flipX = c.flipX !== s.flipX;
        c.flipY = c.flipY !== s.flipY;
        delete c.need;
      }
  return { tileset: out, placements, used: needed.length + 1, errors: [] };
}
