// The page's side of Assist's tools (assist-tools.ts lists them): answers an
// agent's reads with the project's data and Studio's own pictures, and makes
// its drawing tools' changes, each one undo step (changes.js). Every answer
// to a change carries Studio's rendering of the result, for the agent to check.
import {
  findAsset,
  frameSprites,
  pictureRows,
  planFrames,
  planShape,
  readGuides,
  spritesPicture,
  trimPicture,
} from '../domain/assist.js';
import {
  POSE_DEPTHS,
  packRows,
  pixelBank,
  pixelInk,
  poseRows,
  reportTotals,
  tileReport,
} from '../domain/drawings.js';
import { guideOf, guideStrokes } from '../domain/guides.js';
import { usedTiles } from '../domain/packer.js';
import { MAX_SPRITES } from '../domain/shapes.js';
import { TILES } from '../domain/tilesets.js';
import {
  animationIndex,
  bankColor,
  bankColors,
  bankPalette,
  css565,
  currentView,
  frameIndex,
  PAL_BANKS,
  shapeIndex,
  tilesetById,
} from '../state.js';
import { applyChange, locked, project } from './changes.js';
import { coverBounds, fitScale, pngContent, sheet } from './render.js';
import { assetTools } from './assets.js';
import { listAssets } from '../domain/asset-ops.js';
import { projectParts } from '../state.js';

const hex565 = (v) => {
  const r = (v >> 11) & 31,
    g = (v >> 5) & 63,
    b = v & 31;
  const h = (n) => n.toString(16).padStart(2, '0');
  return `#${h(((r * 255) / 31) | 0)}${h(((g * 255) / 63) | 0)}${h(((b * 255) / 31) | 0)}`;
};
const text = (value) => ({
  type: 'text',
  text: typeof value === 'string' ? value : JSON.stringify(value, null, 1),
});
const UNDO_NOTE = 'The user sees it in Studio now and can undo it in one step.';
const scaleOf = (v, fallback, max) =>
  Number.isInteger(v) ? Math.max(1, Math.min(max, v)) : fallback;

function freeTiles(tileset) {
  const p = project();
  const used = usedTiles(tileset.id, p.shapes, p.backgrounds);
  let free = 0;
  for (let t = 1; t < TILES; t++) {
    if (used.has(t)) continue;
    let blank = true;
    for (let i = 0; i < 3 && blank; i++)
      for (let y = 0; y < 8 && blank; y++)
        if (tileset.chr[i * TILES * 8 + t * 8 + y]) blank = false;
    if (blank) free++;
  }
  return free;
}

function selectedShape() {
  return project().shapes[shapeIndex];
}
function selectedAnimation() {
  return project().animations[animationIndex];
}

/** The banks that hold any color, as hex colors, index 0 transparent. */
function palette() {
  const banks = [];
  for (let b = 0; b < PAL_BANKS; b++) {
    if (bankPalette(b)) banks.push({ bank: b, colors: bankColors(b).map(hex565) });
  }
  return banks;
}

const tools = {
  ...assetTools,
  studio_overview() {
    const p = project();
    return [
      text({
        selected: {
          view: currentView,
          shape: selectedShape()?.name,
          animation: selectedAnimation()?.name,
          frame: frameIndex,
        },
        tilesets: p.tilesets.map((t) => ({
          id: t.id,
          name: t.name,
          bpp: t.bpp,
          freeTiles: freeTiles(t),
        })),
        shapes: p.shapes.map((s) => ({
          id: s.id,
          name: s.name,
          tileset: tilesetById(s.tilesetId)?.name,
          sprites: s.sprites.length,
          locked: locked.has(s.id) || undefined,
        })),
        animations: p.animations.map((a) => ({
          id: a.id,
          name: a.name,
          frames: a.frames.length,
          ticks: a.frames.map((f) => f.ticks),
          guide: !!guideOf(p.guides, a.id)?.frames.some((f) => f.strokes.length),
        })),
        drawings: p.drawings.map((d) => ({
          id: d.id,
          name: d.name,
          width: d.width,
          height: d.height,
          frames: d.frames.length,
        })),
        palette: palette(),
        // Every other asset, by kind; read_asset reads one, list_assets lists them all.
        otherAssets: (() => {
          const all = listAssets(
            Object.fromEntries(Object.entries(projectParts).map(([n, part]) => [n, part.get()])),
          );
          return Object.fromEntries(
            [
              'palette',
              'paletteConfig',
              'background',
              'overlay',
              'stamp',
              'instrument',
              'sound',
              'song',
            ].map((k) => [k, all[k].map((a) => a.name)]),
          );
        })(),
        limits: {
          tilePixels: '8 × 8',
          colorsPerBank: '7 and transparent (index 0)',
          paletteBanks: PAL_BANKS,
          tilesPerTileset: TILES,
          spritesPerShape: MAX_SPRITES,
          framesPerAnimation: 255,
          ticksPerSecond: 60,
          screen: '320 × 200',
        },
      }),
    ];
  },

  read_shape(args) {
    const p = project();
    const shape = args.shape ? findAsset(p.shapes, args.shape) : selectedShape();
    if (!shape) throw new Error(args.shape ? `No shape named ${args.shape}.` : 'No shape is open.');
    const tileset = tilesetById(shape.tilesetId);
    const picture = trimPicture(spritesPicture(shape.sprites, tileset));
    const bounds = coverBounds([shape.sprites]);
    const scale = scaleOf(args.scale, 4, 8);
    return [
      text({
        name: shape.name,
        tileset: tileset?.name,
        sprites: shape.sprites.length,
        locked: locked.has(shape.id),
        width: picture.width,
        height: picture.height,
        originX: picture.originX,
        originY: picture.originY,
        ...pictureRows(picture),
      }),
      pngContent(sheet([{ sprites: shape.sprites, tileset }], { bounds, scale })),
      text('The same at real size:'),
      pngContent(sheet([{ sprites: shape.sprites, tileset }], { bounds, scale: 1 })),
    ];
  },

  read_animation(args) {
    const p = project();
    const a = args.animation ? findAsset(p.animations, args.animation) : selectedAnimation();
    if (!a)
      throw new Error(
        args.animation ? `No animation named ${args.animation}.` : 'No animation is open.',
      );
    const guide = guideOf(p.guides, a.id);
    const cells = a.frames.map((f, i) => {
      const shape = p.shapes.find((s) => s.id === f.shapeId);
      return {
        sprites: frameSprites(f, p.shapes),
        tileset: tilesetById(shape?.tilesetId),
        strokes: guideStrokes(guide, i),
      };
    });
    const bounds = coverBounds(
      cells.map((c) => c.sprites),
      cells.map((c) => c.strokes),
    );
    const scale = fitScale(bounds, cells.length, scaleOf(args.scale, 3, 6));
    return [
      text({
        name: a.name,
        origin: 'Strokes and sprites are relative to the origin (x right, y down).',
        frames: a.frames.map((f, i) => ({
          index: i,
          shape: p.shapes.find((s) => s.id === f.shapeId)?.name,
          ticks: f.ticks,
          dx: f.dx ?? 0,
          dy: f.dy ?? 0,
          flipX: !!f.flipX,
          flipY: !!f.flipY,
          guide: guideStrokes(guide, i),
        })),
      }),
      text('Frames left to right, 8 to a row, with the guide drawn over each:'),
      pngContent(sheet(cells, { bounds, scale })),
    ];
  },

  draw_shape(args) {
    const { replaced, plan, preview } = planShape(project(), args, {
      selected: selectedShape(),
      locked,
    });
    const report = packReport(plan);
    if (plan.errors.length) throw new Error(`${plan.errors.join(' ')} ${report}`);
    const done = applyChange(
      'shape',
      args,
      replaced ? `Redrew ${replaced.name}` : `New shape ${args.name ?? 'shape'}`,
    );
    const bounds = coverBounds([plan.sprites]);
    return [
      text(`${done}. ${report} ${UNDO_NOTE} Studio's rendering:`),
      pngContent(sheet([{ sprites: plan.sprites, tileset: preview }], { bounds, scale: 4 })),
    ];
  },

  draw_frames(args) {
    const p = project();
    const { animation, preview, frames } = planFrames(p, args);
    const guide = guideOf(p.guides, animation.id);
    const done = applyChange(
      'frames',
      args,
      `Drew ${frames.length} ${frames.length === 1 ? 'frame' : 'frames'} of ${animation.name}`,
    );
    const cells = frames.map((f) => ({ sprites: f.plan.sprites, tileset: preview }));
    const withGuides = frames.map((f, i) => ({
      ...cells[i],
      strokes: guideStrokes(guide, f.index),
    }));
    const bounds = coverBounds(
      cells.map((c) => c.sprites),
      withGuides.map((c) => c.strokes),
    );
    const scale = fitScale(bounds, cells.length, 3);
    const tiles = frames.reduce((n, f) => n + f.plan.added, 0);
    return [
      text(
        `${done}: frames ${frames.map((f) => f.index).join(', ')}; ${tiles} new tiles, sprites per frame ${frames.map((f) => f.plan.sprites.length).join(', ')}. ${frames.flatMap((f) => f.plan.warnings).join(' ')} ${UNDO_NOTE} Studio's rendering:`,
      ),
      pngContent(sheet(cells, { bounds, scale })),
      text('With each frame’s guide over it:'),
      pngContent(sheet(withGuides, { bounds, scale })),
    ];
  },

  draw_guides(args) {
    const { animation, frames } = readGuides(project(), args);
    const done = applyChange(
      'guides',
      args,
      `Guides for ${animation.name}, ${frames.length} poses`,
    );
    const cells = frames.map((f) => ({ strokes: f.strokes }));
    const bounds = coverBounds(
      [],
      cells.map((c) => c.strokes),
    );
    return [
      text(`${done}. ${UNDO_NOTE} Studio's rendering:`),
      pngContent(sheet(cells, { bounds, scale: fitScale(bounds, cells.length, 3) })),
    ];
  },

  read_drawing(args) {
    const d = findDrawing(args.drawing);
    const numbers =
      Array.isArray(args.frames) && args.frames.length
        ? args.frames
        : d.frames.map((_, i) => i + 1);
    for (const n of numbers)
      if (!Number.isInteger(n) || n < 1 || n > d.frames.length)
        throw new Error(`${d.name} has frames 1-${d.frames.length}.`);
    const indices = numbers.map((n) => n - 1);
    const report = tileReport(d);
    const anyPose = indices.some((i) => d.frames[i].pose?.some((v) => v));
    const scale = drawingScale(d, indices.length, scaleOf(args.scale, 4, 8));
    const out = [
      text({
        name: d.name,
        width: d.width,
        height: d.height,
        tileLines: { offsetX: d.gridX ?? 0, offsetY: d.gridY ?? 0 },
        tiles: report.tiles.length,
        format:
          'art: one row per pixel row, two hex digits per pixel: bank × 8 + color (color 1-7), 00 transparent. pose: one digit per pixel: 0 none, 3 front (green), 2 center (white), 1 back (red).',
        frames: indices.map((i) => ({
          frame: i + 1,
          name: d.frames[i].name,
          sprites: reportTotals(report, i).cells,
          art: packRows(d, d.frames[i]),
          pose: poseRows(d, d.frames[i]),
        })),
      }),
      text(`Frames ${numbers.join(', ')}, left to right, 8 to a row:`),
      pngContent(drawingSheet(d, indices, scale, false)),
    ];
    if (anyPose)
      out.push(
        text('The same frames with their pose sketches over the dimmed art:'),
        pngContent(drawingSheet(d, indices, scale, true)),
      );
    return out;
  },

  draw_drawing(args) {
    const before = project().drawings.find(
      (d) => d.id === args.drawing || d.name.toLowerCase() === String(args.drawing).toLowerCase(),
    );
    const count = before?.frames.length ?? 0;
    const done = applyChange('drawing', args, `Drew in ${args.drawing}`);
    const d = before ?? project().drawings.at(-1);
    const indices = [
      ...new Set([
        ...(args.frames ?? [])
          .map((f) => f.frame)
          .filter((n) => Number.isInteger(n) && n <= count)
          .map((n) => n - 1),
        ...d.frames.map((_, i) => i).slice(count),
      ]),
    ].sort((a, b) => a - b);
    const report = tileReport(d);
    const scale = drawingScale(d, indices.length, 4);
    const out = [
      text(
        `${done}. The drawing has ${d.frames.length} frames and ${report.tiles.length} distinct tiles; sprites per changed frame ${indices.map((i) => reportTotals(report, i).cells).join(', ')}. ${UNDO_NOTE} Studio's rendering of ${indices.length === 1 ? 'frame' : 'frames'} ${indices.map((i) => i + 1).join(', ')}:`,
      ),
      pngContent(drawingSheet(d, indices, scale, false)),
    ];
    if (indices.some((i) => d.frames[i].pose?.some((v) => v)))
      out.push(text('With the pose sketches:'), pngContent(drawingSheet(d, indices, scale, true)));
    return out;
  },
};

// ===== drawings =====
function findDrawing(ref) {
  const d = findAsset(project().drawings, ref);
  if (!d)
    throw new Error(
      ref ? `No drawing named ${ref}.` : 'Name the drawing; studio_overview lists them.',
    );
  return d;
}
/** The largest scale at most `wanted` that keeps a sheet under 1600 pixels across. */
function drawingScale(d, count, wanted) {
  const across = Math.min(8, Math.max(1, count));
  let scale = wanted;
  while (scale > 1 && across * (d.width * scale + 2) > 1600) scale--;
  return scale;
}
/** Frames of a drawing side by side, 8 to a row; `pose` dims the art and draws the pose over it. */
function drawingSheet(d, indices, scale, pose) {
  const w = d.width * scale,
    h = d.height * scale,
    gap = 2,
    across = Math.min(8, Math.max(1, indices.length));
  const c = document.createElement('canvas');
  c.width = gap + across * (w + gap);
  c.height = gap + Math.ceil(Math.max(1, indices.length) / 8) * (h + gap);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#3a3d45';
  ctx.fillRect(0, 0, c.width, c.height);
  indices.forEach((f, i) => {
    const ox = gap + (i % 8) * (w + gap),
      oy = gap + Math.floor(i / 8) * (h + gap),
      frame = d.frames[f];
    ctx.fillStyle = '#000';
    ctx.fillRect(ox, oy, w, h);
    ctx.globalAlpha = pose ? 0.35 : 1;
    for (let y = 0; y < d.height; y++)
      for (let x = 0; x < d.width; x++) {
        const v = frame.pixels[y * d.width + x];
        if (!v) continue;
        ctx.fillStyle = css565(bankColor(pixelBank(v), pixelInk(v)));
        ctx.fillRect(ox + x * scale, oy + y * scale, scale, scale);
      }
    ctx.globalAlpha = 1;
    if (pose && frame.pose)
      for (let y = 0; y < d.height; y++)
        for (let x = 0; x < d.width; x++) {
          const v = frame.pose[y * d.width + x];
          if (!v) continue;
          ctx.fillStyle = POSE_DEPTHS.find((p) => p.value === v)?.color ?? '#fff';
          ctx.fillRect(ox + x * scale, oy + y * scale, scale, scale);
        }
  });
  return c;
}

function packReport(plan) {
  return `${plan.sprites.length} sprites, ${plan.added} new tiles, ${plan.reused} reused.${plan.warnings.length ? ' ' + plan.warnings.join(' ') : ''}`;
}

/** Runs a tool for the main process: {content, isError?}. */
export async function runAssistTool({ name, args }) {
  const tool = tools[name];
  if (!tool) return { content: [text(`Unknown tool ${name}`)], isError: true };
  try {
    const out = await tool(args ?? {});
    return Array.isArray(out) ? { content: out } : out;
  } catch (error) {
    return {
      content: [text(error instanceof Error ? error.message : String(error))],
      isError: true,
    };
  }
}
