// Assist's pictures: Studio draws what an agent reads and what it proposes
// from the tiles themselves, the way the game will show them, so a proposal
// looks exactly like the asset it becomes.
import { paintStrokes } from '../domain/guides.js';
import { spriteBounds } from '../domain/shapes.js';
import { placedPixel } from '../domain/tilesets.js';
import { bankColor, css565 } from '../state.js';

const BACKDROP = ['#22262e', '#292d35'];

/** The rectangle sprites and strokes cover, relative to the origin, with a margin. */
export function coverBounds(spriteLists, strokeLists = [], margin = 2) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity;
  for (const sprites of spriteLists) {
    if (!sprites.length) continue;
    const b = spriteBounds(sprites);
    x0 = Math.min(x0, b.x);
    y0 = Math.min(y0, b.y);
    x1 = Math.max(x1, b.x + b.width);
    y1 = Math.max(y1, b.y + b.height);
  }
  for (const strokes of strokeLists)
    for (const s of strokes)
      for (const [x, y] of s.points) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x + 1);
        y1 = Math.max(y1, y + 1);
      }
  if (x0 === Infinity) return { x: -8, y: -8, width: 16, height: 16 };
  return {
    x: x0 - margin,
    y: y0 - margin,
    width: x1 - x0 + 2 * margin,
    height: y1 - y0 + 2 * margin,
  };
}

/**
 * Draws one cell: a checkered backdrop, the origin's cross faintly, the
 * sprites from `tileset`, and guide strokes over them. `at` is the cell's
 * top left on the context, in cell pixels times `scale`.
 */
export function paintCell(
  ctx,
  { sprites = [], tileset, strokes = [], bounds, scale, at = [0, 0], guideAlpha = 0.7 },
) {
  ctx.save();
  ctx.translate(at[0], at[1]);
  ctx.scale(scale, scale);
  for (let y = 0; y < bounds.height; y += 4)
    for (let x = 0; x < bounds.width; x += 4) {
      ctx.fillStyle = BACKDROP[((x + y) / 4) % 2];
      ctx.fillRect(x, y, 4, 4);
    }
  ctx.fillStyle = '#586174';
  ctx.fillRect(-bounds.x, 0, 1, bounds.height);
  ctx.fillRect(0, -bounds.y, bounds.width, 1);
  if (tileset)
    for (const sprite of sprites)
      for (let y = 0; y < 8; y++)
        for (let x = 0; x < 8; x++) {
          const ink = placedPixel(tileset, sprite, x, y);
          if (!ink) continue;
          ctx.fillStyle = css565(bankColor(sprite.paletteBank, ink));
          ctx.fillRect(sprite.x - bounds.x + x, sprite.y - bounds.y + y, 1, 1);
        }
  if (strokes.length) {
    // paintStrokes draws around a 320 × 200 screen's middle.
    ctx.translate(-bounds.x - 160, -bounds.y - 100);
    paintStrokes(ctx, strokes, { alpha: guideAlpha });
  }
  ctx.restore();
}

/**
 * A sheet of cells, `columns` across, each cell the same bounds, with a
 * line between cells. Returns the canvas.
 */
export function sheet(cells, { bounds, scale, columns = 8 }) {
  const across = Math.min(columns, Math.max(1, cells.length)),
    down = Math.ceil(cells.length / across) || 1;
  const w = bounds.width * scale,
    h = bounds.height * scale;
  const canvas = document.createElement('canvas');
  canvas.width = across * (w + 2) - 2;
  canvas.height = down * (h + 2) - 2;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  cells.forEach((cell, i) =>
    paintCell(ctx, {
      ...cell,
      bounds,
      scale,
      at: [(i % across) * (w + 2), Math.floor(i / across) * (h + 2)],
    }),
  );
  return canvas;
}

/** A canvas as MCP image content. */
export function pngContent(canvas) {
  return {
    type: 'image',
    mimeType: 'image/png',
    data: canvas.toDataURL('image/png').split(',')[1],
  };
}

/** The largest scale at most `wanted` that keeps a sheet under `limit` pixels across. */
export function fitScale(bounds, count, wanted, columns = 8, limit = 1600) {
  const across = Math.min(columns, Math.max(1, count));
  let scale = wanted;
  while (scale > 1 && across * (bounds.width * scale + 2) > limit) scale--;
  return scale;
}
