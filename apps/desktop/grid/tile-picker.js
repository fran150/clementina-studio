// The grid editors' tile picker: the primary and alternate tileset lists, a
// 1bpp tileset's page pickers, the 16 × 16 map of the picked tileset's tiles
// and the drawings packed into it. Picking a tile, dragging out a group or
// picking a drawing sets what the next paint lays down.
import { TILES_PER_ROW } from '../domain/cells.js';
import { rectBetween } from '../domain/geometry.js';
import { frameLabel } from '../domain/drawings.js';
import { bankColor, bankDrawings, css565, packResults, tilePixel, tilesets } from '../state.js';
import { StudioShell } from '../studio-shell.js';

/** A single tile at the top left of the picker. */
export const SINGLE_TILE = Object.freeze({ col: 0, row: 0, width: 1, height: 1 });

/**
 * Wires up the tile picker of one grid editor.
 *
 * @param {any} ed The editor's shared state and helpers (see grid-editor.js).
 */
export function tilePicker(ed) {
  const { el, tileMap, transparentZero } = ed;
  // Where a drag on the picker started, in tile coordinates.
  let pickAnchor = null;

  // The two tileset lists, and the page pickers a 1bpp tileset adds.
  function renderTilesetAssignment() {
    const a = ed.asset();
    for (const [listId, field] of [
      ['PrimaryList', 'tilesetId'],
      ['AltList', 'altTilesetId'],
    ]) {
      StudioShell.renderOptions(el(listId), tilesets, {
        label: (t) => t.name,
        selected: (t) => !!a && t.id === a[field],
        choose: (t) => {
          if (!a || t.id === a[field]) return;
          ed.edit(
            field === 'tilesetId' ? 'Change the primary tileset' : 'Change the alternate tileset',
            () => {
              a[field] = t.id;
            },
          );
        },
      });
    }
    el('PrimaryPlaneLabel').hidden = ed.primaryTileset()?.bpp !== 1;
    el('PrimaryPlane').value = String(ed.primaryPlane);
    el('AltPlaneLabel').hidden = ed.altTileset()?.bpp !== 1;
    el('AltPlane').value = String(ed.altPlane);
  }
  el('PrimaryPlane').onchange = () => {
    ed.primaryPlane = Number(el('PrimaryPlane').value);
    ed.paintCanvas();
    drawTileMap();
  };
  el('AltPlane').onchange = () => {
    ed.altPlane = Number(el('AltPlane').value);
    ed.paintCanvas();
    drawTileMap();
  };

  // Draws all 256 tiles of the picked tileset at 2× in a 16×16 grid, each in
  // its authored bank, and outlines the picked region or drawing's tiles.
  function drawTileMap() {
    const source = ed.pickingTileset(),
      ctx = tileMap.getContext('2d');
    ctx.fillStyle = '#252830';
    ctx.fillRect(0, 0, 256, 256);
    if (source)
      for (let t = 0; t < 256; t++) {
        const bank = source.tilePaletteBanks[t];
        for (let y = 0; y < 8; y++)
          for (let x = 0; x < 8; x++) {
            // As on the canvas: color 0 is the bank's color unless it is
            // transparent in this layer.
            const ink = tilePixel(source, t, x, y, ed.pickAlt ? ed.altPlane : ed.primaryPlane);
            ctx.fillStyle = ink === 0 && transparentZero ? '#252830' : css565(bankColor(bank, ink));
            ctx.fillRect(((t % 16) * 8 + x) * 2, (Math.floor(t / 16) * 8 + y) * 2, 2, 2);
          }
      }
    ctx.strokeStyle = '#ffffff30';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let n = 0; n <= 16; n++) {
      ctx.moveTo(n * 16, 0);
      ctx.lineTo(n * 16, 256);
      ctx.moveTo(0, n * 16);
      ctx.lineTo(256, n * 16);
    }
    ctx.stroke();
    if (!source || ed.stamp.chrAlt !== ed.pickAlt) return;
    ctx.strokeStyle = '#36c9d6';
    ctx.lineWidth = 2;
    // A picked drawing outlines every tile its frame uses.
    const picked = ed.pickedFrame();
    const regions = picked
      ? picked.placed.map((c) => ({
          col: c.tile % TILES_PER_ROW,
          row: Math.floor(c.tile / TILES_PER_ROW),
          width: 1,
          height: 1,
        }))
      : [ed.pickRegion];
    for (const r of regions)
      ctx.strokeRect(r.col * 16 + 1, r.row * 16 + 1, r.width * 16 - 2, r.height * 16 - 2);
  }
  // The tile under the pointer on the picker, clamped to its 16×16 grid.
  function tileMapCell(e) {
    return StudioShell.pointerCell(e, tileMap, 16, 16);
  }
  // Makes a region of the picked tileset the stamp: its top-left tile, in
  // that tile's authored bank.
  function pick(region) {
    const source = ed.pickingTileset();
    ed.pickRegion = region;
    ed.pickDrawing = null;
    const tile = region.row * TILES_PER_ROW + region.col;
    ed.stamp = {
      ...ed.stamp,
      tile,
      paletteBank: source.tilePaletteBanks[tile],
      chrAlt: ed.pickAlt,
    };
    ed.stampTool();
    ed.render();
  }
  // Dragging on the tile picker picks a rectangular group; a plain click is a
  // 1×1 drag.
  function selectPickRegion(x, y) {
    if (!ed.pickingTileset() || !pickAnchor) return;
    const r = rectBetween(pickAnchor.x, pickAnchor.y, x, y);
    pick({ col: r.x, row: r.y, width: r.width, height: r.height });
  }
  tileMap.onpointerdown = (e) => {
    if (!ed.pickingTileset()) return;
    pickAnchor = tileMapCell(e);
    tileMap.setPointerCapture(e.pointerId);
    selectPickRegion(pickAnchor.x, pickAnchor.y);
  };
  tileMap.onpointermove = (e) => {
    if (pickAnchor) {
      const { x, y } = tileMapCell(e);
      selectPickRegion(x, y);
    }
  };
  tileMap.onpointerup = tileMap.onpointercancel = () => (pickAnchor = null);
  el('PickSlot').onchange = () => {
    ed.pickAlt = el('PickSlot').value === 'alt';
    ed.pickRegion = { ...SINGLE_TILE };
    ed.pickDrawing = null;
    ed.render();
  };
  // The drawings packed into the picked tileset, a row per frame. Picking
  // one stamps its tiles as drawn, each in the bank it was drawn in.
  function renderDrawingList() {
    const source = ed.pickingTileset();
    const frames = source
      ? bankDrawings(source.id).flatMap((d) =>
          d.frames.map((_, i) => ({ drawing: d, frame: i, name: frameLabel(d, i) })),
        )
      : [];
    const picked = ed.pickedFrame();
    StudioShell.renderList(el('DrawingList'), frames, {
      selected: (f) => picked?.drawing === f.drawing && picked.frame === f.frame,
      choose: (f) => pickFrame(f.drawing, f.frame),
      render: ed.render,
    });
  }
  // Makes a drawing's frame the group to stamp; a blank frame picks nothing.
  function pickFrame(drawing, frame) {
    const first = packResults.get(drawing.tileset)?.placements?.[drawing.id]?.[frame]?.[0];
    if (!first) return;
    ed.pickDrawing = { id: drawing.id, frame };
    ed.pickRegion = { ...SINGLE_TILE };
    ed.stamp = { ...ed.stamp, tile: first.tile, paletteBank: first.bank, chrAlt: ed.pickAlt };
    ed.stampTool();
    ed.render();
  }

  return { renderTilesetAssignment, drawTileMap, renderDrawingList };
}
