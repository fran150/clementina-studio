// Packing drawings into a tileset: the drawings are what the user draws, and
// a tileset (one CHR bank of 256 tiles) is what Studio makes from them. Each
// drawing names the tileset it packs into. Every inked 8 × 8 cell on a
// drawing's tile lines becomes a tile; a cell that matches a tile already
// packed, as is or mirrored, reuses it. A tile holds color indices only: the
// palette bank is chosen where it is placed, so the same shape in two banks
// is one tile.
//
// Numbers stay put: each frame remembers the tile every cell packed to
// (frame.tiles), so shapes and maps that use a tile keep showing that cell
// when the drawing is edited: an unchanged cell keeps its tile, an edited cell
// keeps its number with the new pixels (even when they now match another
// tile), and only a cell that is new is matched against the other tiles or
// given the lowest free number. A cell without a remembered tile that matches
// a tile the tileset already holds keeps that tile's number, so a tileset
// drawn before its drawings packs into the same numbers. An edited cell keeps
// the way round its tile was stored too, so a map that shows the tile
// mirrored still shows the cell. Tiles no cell uses any more are cleared.
// Tile 0 stays blank.
//
// A drawing whose frames are in blocks (drawing.tileBlock) is packed first
// and differently: frame f's cells, every one on the tile lines in reading
// order, blank or repeated, take the tiles from tileBlock + f × cells on, so
// a game can copy a frame's tiles into place in one piece. No other cell
// shares a block's tiles. Pure: nothing here touches the page.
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
/** A tile's 64 color indices as a key, flipped. */
function flipKey(key, flipX, flipY) {
  if (!flipX && !flipY) return key;
  let out = '';
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) out += key[(flipY ? 7 - y : y) * 8 + (flipX ? 7 - x : x)];
  return out;
}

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
 * tileset holds, or blocks overlap or run past its end, the tileset is
 * returned unchanged. A frame's `tiles`, when it has them, are what its cells
 * packed to last time (see frameTiles).
 * @param {any} tileset
 * @param {any[]} drawings
 */
export function packDrawings(tileset, drawings) {
  // The blocks first: every cell of every frame, by number.
  /** tile -> the drawing whose block holds it */
  const owner = new Map();
  const blocks = [],
    errors = [];
  for (const drawing of drawings) {
    if (!drawing.tileBlock) continue;
    const grid = gridCells(drawing),
      first = drawing.tileBlock,
      last = first + drawing.frames.length * grid.length - 1;
    if (last >= TILES) {
      errors.push(
        `${drawing.name}: its frames need tiles ${first} to ${last}; a tileset ends at tile ${TILES - 1}.`,
      );
      continue;
    }
    const clash = [...Array(last - first + 1).keys()]
      .map((i) => owner.get(first + i))
      .find(Boolean);
    if (clash) {
      errors.push(`${drawing.name}: its tiles ${first} to ${last} overlap ${clash.name}'s.`);
      continue;
    }
    drawing.frames.forEach((frame, f) =>
      grid.forEach((cell, i) => {
        const tile = first + f * grid.length + i,
          key = cellKey(drawing, frame, cell, false, false),
          { bank, banks } = cellBanks(drawing, frame, cell);
        owner.set(tile, drawing);
        blocks.push({ drawing, f, cell, key, bank, mixed: banks.length > 1, tile });
      }),
    );
  }
  if (errors.length) return { tileset, placements: {}, used: 0, errors };
  // Every other inked cell, with the tile it packed to last time.
  const cells = [];
  for (const drawing of drawings)
    if (!drawing.tileBlock)
      drawing.frames.forEach((frame, f) => {
        const before = new Map((frame.tiles ?? []).map((t) => [`${t.x},${t.y}`, t]));
        for (const cell of gridCells(drawing)) {
          const key = cellKey(drawing, frame, cell, false, false);
          if (key === BLANK) continue;
          const { bank, banks } = cellBanks(drawing, frame, cell);
          cells.push({
            drawing,
            f,
            frame,
            cell,
            key,
            bank,
            mixed: banks.length > 1,
            before: before.get(`${cell.x},${cell.y}`),
          });
        }
      });
  /** tile -> {key, bank}: what each claimed tile holds, its pixels as stored. */
  const claimed = new Map([[0, { key: BLANK, bank: 0 }]]);
  for (const b of blocks) claimed.set(b.tile, { key: b.key, bank: b.bank });
  /** Every flip of every claimed tile's pixels -> {tile, flipX, flipY}. */
  const known = new Map();
  const claim = (tile, key, bank) => {
    claimed.set(tile, { key, bank });
    for (const [fx, fy] of FLIPS) {
      const k = flipKey(key, fx, fy);
      if (!known.has(k)) known.set(k, { tile, flipX: fx, flipY: fy });
    }
  };
  const place = (c, tile, flipX, flipY) => (c.placed = { tile, flipX, flipY });
  const remembered = (c) =>
    c.before && c.before.tile > 0 && c.before.tile < TILES && !owner.has(c.before.tile);
  // 1. Unchanged cells keep their tile, stored the way it was.
  for (const c of cells) {
    if (!remembered(c)) continue;
    const { tile, flipX, flipY } = c.before;
    if (flipKey(c.key, flipX, flipY) !== tileKey(tileset, tile)) continue;
    const held = claimed.get(tile);
    if (held && held.key !== tileKey(tileset, tile)) continue;
    if (!held) claim(tile, tileKey(tileset, tile), c.bank);
    place(c, tile, flipX, flipY);
  }
  // 2. Edited cells keep their number with the new pixels, stored the same
  //    way round; another cell already showing the same pixels shares it.
  for (const c of cells) {
    if (c.placed) continue;
    const hit = known.get(c.key);
    if (remembered(c) && !claimed.has(c.before.tile)) {
      const { tile, flipX, flipY } = c.before;
      claim(tile, flipKey(c.key, flipX, flipY), c.bank);
      place(c, tile, flipX, flipY);
    } else if (hit && remembered(c)) place(c, hit.tile, hit.flipX, hit.flipY);
  }
  // 3. New cells reuse a tile with the same pixels, then a tile the tileset
  //    already holds, then the lowest free number.
  const old = new Map();
  for (let t = 1; t < TILES; t++) {
    const plain = tileKey(tileset, t);
    if (plain === BLANK || owner.has(t)) continue;
    for (const [fx, fy] of FLIPS) {
      const k = tileKey(tileset, t, fx, fy);
      if (!old.has(k)) old.set(k, { tile: t, flipX: fx, flipY: fy });
    }
  }
  const fresh = [];
  for (const c of cells) {
    if (c.placed) continue;
    const hit = known.get(c.key);
    if (hit) {
      place(c, hit.tile, hit.flipX, hit.flipY);
      continue;
    }
    const was = old.get(c.key);
    if (was && !claimed.has(was.tile)) {
      claim(was.tile, tileKey(tileset, was.tile), c.bank);
      place(c, was.tile, was.flipX, was.flipY);
      continue;
    }
    fresh.push(c);
  }
  const newKeys = new Set();
  for (const c of fresh) {
    if ([...FLIPS].some(([fx, fy]) => newKeys.has(flipKey(c.key, fx, fy)))) continue;
    newKeys.add(c.key);
  }
  const need = claimed.size - 1 + newKeys.size;
  if (need > TILES - 1)
    return {
      tileset,
      placements: {},
      used: 0,
      errors: [
        `The drawings need ${need} tiles; a tileset holds ${TILES - 1} besides blank tile 0.`,
      ],
    };
  let next = 1;
  for (const c of fresh) {
    const hit = known.get(c.key);
    if (hit) {
      place(c, hit.tile, hit.flipX, hit.flipY);
      continue;
    }
    while (claimed.has(next)) next++;
    claim(next, c.key, c.bank);
    place(c, next, false, false);
  }
  // Write the tiles: the claimed ones, the rest blank.
  const out = { ...structuredClone(tileset), bpp: 3 };
  out.chr = newTileset('', '').chr;
  out.tilePaletteBanks = Array(TILES).fill(0);
  for (const [tile, { key, bank }] of claimed) {
    if (!tile) continue;
    for (let y = 0; y < 8; y++)
      for (let x = 0; x < 8; x++) setTilePixel(out, tile, x, y, Number(key[y * 8 + x]));
    out.tilePaletteBanks[tile] = bank;
  }
  /** @type {Record<string, any[][]>} */
  const placements = {};
  for (const drawing of drawings) placements[drawing.id] = drawing.frames.map(() => []);
  for (const b of blocks)
    if (b.key !== BLANK)
      placements[b.drawing.id][b.f].push({
        x: b.cell.x,
        y: b.cell.y,
        tile: b.tile,
        flipX: false,
        flipY: false,
        bank: b.bank,
        mixed: b.mixed,
      });
  for (const c of cells)
    placements[c.drawing.id][c.f].push({
      x: c.cell.x,
      y: c.cell.y,
      ...c.placed,
      bank: c.bank,
      mixed: c.mixed,
    });
  return { tileset: out, placements, used: claimed.size, errors: [] };
}

/** A frame's cells as packed, to remember in frame.tiles: {x, y, tile, flipX, flipY}. */
export function frameTiles(cells) {
  return cells.map(({ x, y, tile, flipX, flipY }) => ({ x, y, tile, flipX, flipY }));
}
