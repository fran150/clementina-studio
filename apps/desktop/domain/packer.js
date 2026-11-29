// The tile packer: turns a picture (a sketch, or a frame Assist drew) into a
// shape's sprites on a tileset. It cuts the picture into 8 × 8 tiles on the
// grid that needs the fewest, reuses tiles the tileset already has (flipped
// too) and tiles repeated within the picture, and puts the rest in free tiles:
// blank ones no shape or map uses. Pure: it returns a plan, and applyPack
// writes it. Nothing here touches the page.
import { GH, TILES, setTilePixel, tilePixel } from './tilesets.js';
import { MAX_SPRITES } from './shapes.js';

/**
 * A picture: {width, height, pixels, banks?, bank?, originX, originY}.
 * pixels holds a color index per pixel, row by row, 0 transparent; banks an
 * optional palette bank per pixel (else bank, default 0). The origin is the
 * shape's origin, in picture pixels.
 */

/** The 64 color indices of a tile, row by row, as a key. */
const tileKey = (read) => {
  let key = '';
  for (let y = 0; y < GH; y++) for (let x = 0; x < 8; x++) key += read(x, y);
  return key;
};
const FLIPS = [
  { flipX: false, flipY: false },
  { flipX: true, flipY: false },
  { flipX: false, flipY: true },
  { flipX: true, flipY: true },
];

/** The picture's color index at (x, y), 0 outside it. */
function pictureAt(picture, x, y) {
  if (x < 0 || y < 0 || x >= picture.width || y >= picture.height) return 0;
  return picture.pixels[y * picture.width + x] ?? 0;
}

/** The cells, on the grid offset by (ox, oy), with any ink. */
function cellsAt(picture, ox, oy) {
  const cells = [];
  for (let cy = -oy; cy < picture.height; cy += GH)
    for (let cx = -ox; cx < picture.width; cx += 8) {
      let ink = false;
      for (let y = 0; y < GH && !ink; y++)
        for (let x = 0; x < 8 && !ink; x++) ink = pictureAt(picture, cx + x, cy + y) !== 0;
      if (ink) cells.push({ x: cx, y: cy });
    }
  return cells;
}

/** The palette bank most of a cell's inked pixels use, and whether any differ. */
function cellBank(picture, cell) {
  const counts = new Map();
  for (let y = 0; y < GH; y++)
    for (let x = 0; x < 8; x++) {
      const px = cell.x + x,
        py = cell.y + y;
      if (!pictureAt(picture, px, py)) continue;
      const bank = picture.banks?.[py * picture.width + px] ?? picture.bank ?? 0;
      counts.set(bank, (counts.get(bank) ?? 0) + 1);
    }
  const sorted = [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  return { bank: sorted[0]?.[0] ?? 0, mixed: sorted.length > 1 };
}

/** Whether a tile is blank on every plane. */
function blankTile(tileset, tile) {
  for (let p = 0; p < 3; p++)
    for (let y = 0; y < GH; y++) if (tileset.chr[p * TILES * GH + tile * GH + y]) return false;
  return true;
}

/**
 * Plans packing `picture` onto `tileset`. `used` is the set of tiles other
 * assets use, which stay as they are even when blank. The plan is
 * {sprites, writes, reused, added, warnings, errors}: sprites for a shape,
 * relative to the origin; writes, the tiles to draw ({tile, pixels, bank});
 * errors when it does not fit.
 */
export function packPicture(tileset, picture, { used = new Set() } = {}) {
  const errors = [],
    warnings = [];
  if (tileset.bpp === 1) errors.push('The tileset is 1bpp; Assist draws on 3bpp tilesets.');
  // The grid offset that needs the fewest tiles; the picture's own grid first.
  let best = null;
  for (let oy = 0; oy < GH; oy++)
    for (let ox = 0; ox < 8; ox++) {
      const cells = cellsAt(picture, ox, oy);
      if (!best || cells.length < best.cells.length) best = { ox, oy, cells };
    }
  // Tiles the tileset has, by every flip of their pixels.
  const known = new Map();
  const remember = (tile, pixels) => {
    for (const f of FLIPS) {
      const key = tileKey((x, y) => pixels[(f.flipY ? 7 - y : y) * 8 + (f.flipX ? 7 - x : x)]);
      if (!known.has(key)) known.set(key, { tile, ...f });
    }
  };
  const free = [];
  for (let t = 0; t < TILES; t++) {
    if (blankTile(tileset, t)) {
      // Tile 0 is the blank cell every background starts with.
      if (t && !used.has(t)) free.push(t);
      continue;
    }
    const pixels = [];
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < 8; x++) pixels.push(tilePixel(tileset, t, x, y));
    remember(t, pixels);
  }
  const sprites = [],
    writes = [];
  let reused = 0,
    mixed = 0;
  for (const cell of best.cells) {
    const pixels = [];
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < 8; x++) pixels.push(pictureAt(picture, cell.x + x, cell.y + y));
    const { bank, mixed: isMixed } = cellBank(picture, cell);
    if (isMixed) mixed++;
    const key = pixels.join('');
    let place = known.get(key);
    if (place) reused++;
    else {
      const tile = free.shift();
      if (tile === undefined) {
        errors.push('The tileset has no free tiles left.');
        break;
      }
      writes.push({ tile, pixels, bank });
      remember(tile, pixels);
      place = { tile, flipX: false, flipY: false };
    }
    sprites.push({
      tile: place.tile,
      x: cell.x - picture.originX,
      y: cell.y - picture.originY,
      paletteBank: bank,
      flipX: place.flipX,
      flipY: place.flipY,
    });
  }
  if (sprites.length > MAX_SPRITES)
    errors.push(`It needs ${sprites.length} sprites; a shape holds at most ${MAX_SPRITES}.`);
  if (mixed)
    warnings.push(
      `${mixed} ${mixed === 1 ? 'tile mixes' : 'tiles mix'} palette banks; each uses its most common bank.`,
    );
  return { sprites, writes, reused, added: writes.length, warnings, errors };
}

/** Draws a plan's new tiles on the tileset. */
export function applyPack(tileset, plan) {
  for (const w of plan.writes) {
    for (let y = 0; y < GH; y++)
      for (let x = 0; x < 8; x++) setTilePixel(tileset, w.tile, x, y, w.pixels[y * 8 + x]);
    if (tileset.tilePaletteBanks) tileset.tilePaletteBanks[w.tile] = w.bank;
  }
}

/**
 * The tiles a project's shapes and backgrounds use on `tilesetId`, so the
 * packer leaves them alone even when they are blank.
 */
export function usedTiles(tilesetId, shapes, backgrounds = []) {
  const used = new Set();
  for (const s of shapes)
    if (s.tilesetId === tilesetId) for (const sprite of s.sprites) used.add(sprite.tile);
  for (const b of backgrounds)
    for (const cell of b.cells ?? [])
      if ((cell.chrAlt ? b.altTilesetId : b.tilesetId) === tilesetId) used.add(cell.tile);
  return used;
}
