// A background's map layers and the project's stamps, in the background
// editor. A background used as a game map carries three layers the SDK
// build turns into tables for the game (clementina-sdk docs/gamedev):
//
// - collision boxes, in map pixels, each with a hit type name: the build
//   makes them a grid of 8 x 8 cells for MapProbe and MapHits;
// - map objects: things the game places, such as enemies or items, at a
//   point, with a type name and a byte the game reads; NextSpawn hands
//   them over as they come into view;
// - regions: named rectangles, such as rooms or camera bounds.
//
// A stamp is a reusable group of cells with its own collision boxes. The
// Stamp tool copies both into the map; games can also place stamps at run
// time (MapStamp). Stamps are made from a selection of cells.
//
// The tools work on the cell grid: a box or region covers the cells dragged
// over, an object sits at the bottom middle of the cell clicked, which is
// where a character standing on the cell below has its feet. The
// properties panel sets exact pixels.
import { freshName } from '../domain/names.js';
import { newId } from '../domain/assets.js';
import { $ } from '../dom.js';
import { setStatus } from '../status.js';
import { StudioShell } from '../studio-shell.js';
import { animations, bankColor, css565, shapes, stamps, tilesetById } from '../state.js';
import { spriteBounds } from '../domain/shapes.js';
import { placedPixel } from '../domain/tilesets.js';
import { dragRegion, outlineDrag } from './drag.js';

export const HIT_TYPE = /^[a-z][a-z0-9_]{0,15}$/;
export const OBJECT_TYPE = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const REGION_NAME = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const MAX_HIT_TYPES = 8;

// One color per hit type, the same wherever it shows.
const TYPE_COLORS = [
  '#ff5a5a',
  '#4ad0ff',
  '#ffd23f',
  '#7cff6b',
  '#ff7ae0',
  '#b18cff',
  '#ff9f43',
  '#ffffff',
];
/** Every hit type name the project uses, sorted: the order the build numbers them. */
export function projectHitTypes(backgrounds, shapes) {
  const names = new Set();
  for (const b of backgrounds) for (const box of b.boxes ?? []) names.add(box.type);
  for (const s of shapes) for (const box of s.hitboxes ?? []) names.add(box.type);
  for (const s of stamps) for (const box of s.boxes ?? []) names.add(box.type);
  return [...names].sort();
}
/** The color of a hit type: its place among the project's types. */
export function hitColor(types, type) {
  const i = types.indexOf(type);
  return TYPE_COLORS[(i < 0 ? 0 : i) % TYPE_COLORS.length];
}

/**
 * Sets up the layers and stamps for the background editor.
 *
 * @param {object} o
 * @param {() => any} o.background The background being edited.
 * @param {() => any} o.editor The grid editor.
 * @param {(label: string, fn: () => void) => void} o.edit An undoable edit of the backgrounds.
 * @param {(label: string, fn: () => void) => void} o.editStamps An undoable edit of the stamps.
 * @param {() => void} o.render Redraws the background editor.
 * @param {() => any[]} o.backgrounds Every background, for the hit type list.
 * @param {() => any[]} o.shapes Every shape, for the hit type list.
 */
export function mapLayers(o) {
  const { background, editor, edit, editStamps } = o;
  // What is selected: {kind: 'box' | 'object' | 'region', index}, or null.
  let chosen = null;
  let stampIndex = 0;
  const shown = { box: true, object: true, region: true };
  const types = () => projectHitTypes(o.backgrounds(), o.shapes());

  // ===== the tools =====
  function preview(color) {
    return (anchor, col, row) => {
      editor().paintCanvas();
      layout();
      outlineDrag($('bgCanvas').getContext('2d'), anchor, col, row, color);
    };
  }
  function boxType() {
    const type = $('bgBoxType').value.trim();
    if (!HIT_TYPE.test(type)) {
      setStatus('Name the box type first: lowercase letters, digits and _, like solid or ice.');
      return null;
    }
    if (!types().includes(type) && types().length >= MAX_HIT_TYPES) {
      setStatus(
        `A project has at most ${MAX_HIT_TYPES} hit types: they are the bits of a byte. Reuse one of ${types().join(', ')}.`,
      );
      return null;
    }
    return type;
  }
  const dragTools = {
    boxTool: {
      preview: preview('#ff5a5a'),
      commit(anchor, col, row) {
        const a = background(),
          type = boxType();
        if (!a || !type) return o.render();
        const r = dragRegion(anchor, col, row);
        edit('New collision box', () => {
          a.boxes = a.boxes ?? [];
          a.boxes.push({
            x: r.col * 8,
            y: r.row * 8,
            width: r.width * 8,
            height: r.height * 8,
            type,
          });
          chosen = { kind: 'box', index: a.boxes.length - 1 };
        });
      },
    },
    objectTool: {
      preview: preview('#7cff6b'),
      commit(anchor, col, row) {
        const a = background(),
          type = $('bgObjectType').value.trim();
        if (!a) return;
        if (!OBJECT_TYPE.test(type)) {
          setStatus(
            'Name the object type first: a letter, then letters, digits or _, like seal or coin.',
          );
          return o.render();
        }
        edit('New map object', () => {
          a.objects = a.objects ?? [];
          a.objects.push({ id: uniqueId(a.objects, type), type, x: col * 8 + 4, y: (row + 1) * 8 });
          chosen = { kind: 'object', index: a.objects.length - 1 };
        });
      },
    },
    regionTool: {
      preview: preview('#ffd23f'),
      commit(anchor, col, row) {
        const a = background();
        if (!a) return;
        const r = dragRegion(anchor, col, row);
        edit('New region', () => {
          a.regions = a.regions ?? [];
          const name = freshName(a.regions, 'Region');
          a.regions.push({
            id: uniqueId(a.regions, name),
            name,
            x: r.col * 8,
            y: r.row * 8,
            width: r.width * 8,
            height: r.height * 8,
          });
          chosen = { kind: 'region', index: a.regions.length - 1 };
        });
      },
    },
    stampTool: {
      preview(anchor, col, row) {
        editor().paintCanvas();
        layout();
        const s = stamps[stampIndex];
        if (s)
          outlineDrag(
            $('bgCanvas').getContext('2d'),
            { col, row },
            col + s.width - 1,
            row + s.height - 1,
            '#ff7ae0',
          );
      },
      commit(anchor, col, row) {
        placeStamp(col, row);
      },
    },
  };
  function uniqueId(items, base) {
    const stem =
      String(base)
        .replace(/[^A-Za-z0-9._:-]+/g, '-')
        .slice(0, 56) || 'item';
    let id = stem;
    for (let n = 2; items.some((i) => i.id === id); n++) id = `${stem}-${n}`;
    return id;
  }

  // ===== stamps =====
  function placeStamp(col, row) {
    const a = background(),
      s = stamps[stampIndex];
    if (!a) return;
    if (!s) {
      setStatus(
        'Make a stamp first: select cells with the Select tool, then New stamp from selection.',
      );
      return o.render();
    }
    edit(`Stamp ${s.name}`, () => {
      for (let y = 0; y < s.height; y++)
        for (let x = 0; x < s.width; x++) {
          const c = col + x,
            r = row + y;
          if (c >= a.width || r >= a.height) continue;
          a.cells[r * a.width + c] = { ...s.cells[y * s.width + x] };
        }
      // Boxes under the stamp go, then the stamp's own come in.
      const left = col * 8,
        top = row * 8,
        right = Math.min(a.width, col + s.width) * 8,
        bottom = Math.min(a.height, row + s.height) * 8;
      a.boxes = (a.boxes ?? []).filter(
        (b) => !(b.x >= left && b.y >= top && b.x + b.width <= right && b.y + b.height <= bottom),
      );
      for (const b of s.boxes ?? []) {
        const x = left + b.x,
          y = top + b.y;
        if (x >= right || y >= bottom) continue;
        a.boxes.push({
          x,
          y,
          width: Math.min(b.width, right - x),
          height: Math.min(b.height, bottom - y),
          type: b.type,
        });
      }
      if (!a.boxes.length) delete a.boxes;
    });
  }
  function stampFromSelection() {
    const a = background(),
      sel = editor().selection.rect,
      rect = sel && { col: sel.x, row: sel.y, width: sel.width, height: sel.height };
    if (!a || !rect) {
      setStatus('Select some cells with the Select tool first.');
      return;
    }
    if (rect.width > 40 || rect.height > 25) {
      setStatus('A stamp is at most one screen: 40 × 25 cells.');
      return;
    }
    const left = rect.col * 8,
      top = rect.row * 8,
      right = left + rect.width * 8,
      bottom = top + rect.height * 8;
    const cells = [];
    for (let y = 0; y < rect.height; y++)
      for (let x = 0; x < rect.width; x++)
        cells.push({ ...a.cells[(rect.row + y) * a.width + rect.col + x] });
    // The boxes inside the selection, clipped to it.
    const boxes = (a.boxes ?? []).flatMap((b) => {
      const x0 = Math.max(b.x, left),
        y0 = Math.max(b.y, top),
        x1 = Math.min(b.x + b.width, right),
        y1 = Math.min(b.y + b.height, bottom);
      return x1 > x0 && y1 > y0
        ? [{ x: x0 - left, y: y0 - top, width: x1 - x0, height: y1 - y0, type: b.type }]
        : [];
    });
    editStamps('New stamp', () => {
      const name = freshName(stamps, 'Stamp');
      stamps.push({
        id: `stamp:${newId()}`,
        name,
        width: rect.width,
        height: rect.height,
        tilesetId: a.tilesetId,
        altTilesetId: a.altTilesetId,
        cells,
        ...(boxes.length ? { boxes } : {}),
      });
      stampIndex = stamps.length - 1;
    });
    editor().setTool('stampTool');
  }

  // ===== drawing the layers =====
  /** The first frame of the sprite an object type names, drawn: {url, bounds}; cached by content. */
  const artCache = new Map();
  const spriteArea = (s) => {
    const b = s.sprites.length ? spriteBounds(s.sprites) : { width: 0, height: 0 };
    return b.width * b.height;
  };
  function objectArt(type) {
    const t = String(type).toLowerCase();
    const anim = animations.find((x) => x.name.toLowerCase() === t);
    // The animation named after the type, else the shape so named, else the
    // fullest frame of the sprite (<type>_1, _2…): an icicle shows as its
    // spike, not the drop it starts as.
    const frames = shapes.filter((x) =>
      new RegExp(`^${t.replace(/[^a-z0-9_]/g, '')}_\\d+$`).test(x.name.toLowerCase()),
    );
    const fullest = frames.sort(
      (a, b) => b.sprites.length - a.sprites.length || spriteArea(b) - spriteArea(a),
    )[0];
    const shape =
      shapes.find((x) => x.id === anim?.frames[0]?.shapeId) ??
      shapes.find((x) => x.name.toLowerCase() === t) ??
      fullest;
    const tileset = shape && tilesetById(shape.tilesetId);
    if (!shape?.sprites.length || !tileset) return null;
    const key = JSON.stringify([
      shape.sprites,
      shape.tilesetId,
      tileset.chr.length,
      tileset.chr.reduce((h, v, i) => (h + v * (i + 1)) % 1e9, 0),
    ]);
    if (artCache.has(key)) return artCache.get(key);
    const bounds = spriteBounds(shape.sprites);
    const c = document.createElement('canvas');
    c.width = bounds.width;
    c.height = bounds.height;
    const g = c.getContext('2d');
    for (const p of shape.sprites)
      for (let y = 0; y < 8; y++)
        for (let x = 0; x < 8; x++) {
          const ink = placedPixel(tileset, p, x, y);
          if (!ink) continue;
          g.fillStyle = css565(bankColor(p.paletteBank, ink));
          g.fillRect(p.x - bounds.x + x, p.y - bounds.y + y, 1, 1);
        }
    const art = { url: c.toDataURL(), bounds };
    artCache.set(key, art);
    return art;
  }
  function layout() {
    const a = background(),
      wrap = $('bgLayerOverlay');
    if (!a) {
      wrap.replaceChildren();
      return;
    }
    const zoom = editor().zoom,
      list = types();
    const tool = editor().tool;
    wrap.classList.toggle(
      'picking',
      ['boxTool', 'objectTool', 'regionTool', 'select'].includes(tool) === false,
    );
    const marks = [];
    const rect = (kind, index, x, y, w, h, color, label) => {
      const el = document.createElement('div');
      el.className = `bgLayer bgLayer-${kind}`;
      el.classList.toggle('selected', chosen?.kind === kind && chosen.index === index);
      el.style.left = x * zoom + 'px';
      el.style.top = y * zoom + 'px';
      el.style.width = Math.max(2, w * zoom) + 'px';
      el.style.height = Math.max(2, h * zoom) + 'px';
      el.style.setProperty('--layer', color);
      if (label) {
        const span = document.createElement('span');
        span.textContent = label;
        el.append(span);
      }
      // A layer's marks take clicks only while its own tool is active, so the
      // object tool places objects over boxes and regions instead of
      // selecting them (the whole map is a region, every floor a box).
      const own = { box: 'boxTool', object: 'objectTool', region: 'regionTool' }[kind];
      if (tool !== own && tool !== 'select') el.style.pointerEvents = 'none';
      el.onpointerdown = (e) => {
        if (!layerToolActive()) return;
        e.stopPropagation();
        e.preventDefault();
        choose(kind, index);
      };
      marks.push(el);
    };
    if (shown.region)
      (a.regions ?? []).forEach((r, i) =>
        rect('region', i, r.x, r.y, r.width, r.height, '#ffd23f', r.name),
      );
    if (shown.box)
      (a.boxes ?? []).forEach((b, i) =>
        rect('box', i, b.x, b.y, b.width, b.height, hitColor(list, b.type), null),
      );
    if (shown.object)
      (a.objects ?? []).forEach((ob, i) => {
        // An object whose type names a sprite shows it, standing on its origin.
        const art = objectArt(ob.type);
        if (!art) return rect('object', i, ob.x - 3, ob.y - 6, 6, 6, '#7cff6b', ob.type);
        rect(
          'object',
          i,
          ob.x + art.bounds.x,
          ob.y + art.bounds.y,
          art.bounds.width,
          art.bounds.height,
          '#7cff6b',
          ob.type,
        );
        const img = document.createElement('img');
        img.src = art.url;
        img.className = 'bgObjectArt';
        img.draggable = false;
        marks.at(-1).classList.add('bgLayer-objectArt');
        marks.at(-1).prepend(img);
      });
    wrap.replaceChildren(...marks);
  }
  // Clicking a mark selects it only while a layer tool is active, so painting
  // goes on through the marks with the others.
  const layerToolActive = () => ['boxTool', 'objectTool', 'regionTool'].includes(editor().tool);

  // ===== the panel =====
  function choose(kind, index) {
    chosen = { kind, index };
    layout();
    renderPanel();
  }
  function item() {
    const a = background();
    if (!a || !chosen) return null;
    const list = { box: a.boxes, object: a.objects, region: a.regions }[chosen.kind] ?? [];
    return list[chosen.index] ?? null;
  }
  function renderPanel() {
    const a = background();
    if (!a) return;
    const list = types();
    $('bgHitTypes').replaceChildren(
      ...list.map((t) => {
        const opt = document.createElement('option');
        opt.value = t;
        return opt;
      }),
    );
    const objectTypes = [...new Set((a.objects ?? []).map((ob) => ob.type))].sort();
    $('bgObjectTypes').replaceChildren(
      ...objectTypes.map((t) => {
        const opt = document.createElement('option');
        opt.value = t;
        return opt;
      }),
    );
    if (!$('bgBoxType').value && list.length) $('bgBoxType').value = list[0];
    $('bgHitLegend').replaceChildren(
      ...list.map((t) => {
        const span = document.createElement('span');
        span.className = 'bgHitChip';
        span.style.setProperty('--layer', hitColor(list, t));
        span.textContent = t;
        span.onclick = () => ($('bgBoxType').value = t);
        return span;
      }),
    );
    for (const kind of ['box', 'object', 'region']) $(`bgShow-${kind}`).checked = shown[kind];
    const items = [
      ...(a.regions ?? []).map((r, index) => ({ kind: 'region', index, name: `Region ${r.name}` })),
      ...(a.objects ?? []).map((ob, index) => ({
        kind: 'object',
        index,
        name: `${ob.type} at ${ob.x}, ${ob.y}`,
      })),
      ...(a.boxes ?? []).map((b, index) => ({
        kind: 'box',
        index,
        name: `${b.type} ${b.width}×${b.height} at ${b.x}, ${b.y}`,
      })),
    ];
    $('bgLayerCount').textContent =
      `${(a.boxes ?? []).length} boxes · ${(a.objects ?? []).length} objects · ${(a.regions ?? []).length} regions`;
    StudioShell.renderList($('bgLayerList'), items, {
      selected: (it) => chosen?.kind === it.kind && chosen.index === it.index,
      choose: (it) => choose(it.kind, it.index),
    });
    const it = item();
    $('bgLayerFields').hidden = !it;
    $('bgLayerDelete').disabled = !it;
    if (it) {
      const kind = chosen.kind;
      $('bgItemX').value = it.x;
      $('bgItemY').value = it.y;
      for (const id of ['bgItemW', 'bgItemH']) $(id).closest('label').hidden = kind === 'object';
      $('bgItemW').value = it.width ?? '';
      $('bgItemH').value = it.height ?? '';
      $('bgItemType').closest('label').hidden = kind === 'region';
      $('bgItemType').value = it.type ?? '';
      $('bgItemType').setAttribute('list', kind === 'box' ? 'bgHitTypes' : 'bgObjectTypes');
      $('bgItemValue').closest('label').hidden = kind !== 'object';
      $('bgItemValue').value = it.value ?? 0;
      $('bgItemName').closest('label').hidden = kind !== 'region';
      $('bgItemName').value = it.name ?? '';
    }
    renderStamps();
  }
  function setField(field, parse, check) {
    return () => {
      const it = item();
      if (!it) return;
      const input = $(
        {
          x: 'bgItemX',
          y: 'bgItemY',
          width: 'bgItemW',
          height: 'bgItemH',
          type: 'bgItemType',
          value: 'bgItemValue',
          name: 'bgItemName',
        }[field],
      );
      const value = parse(input.value);
      const problem = check(value, it);
      if (problem) {
        setStatus(problem);
        renderPanel();
        return;
      }
      edit(`Change a map ${chosen.kind}`, () => {
        if (field === 'value' && value === 0) delete it.value;
        else it[field] = value;
      });
    };
  }
  const int = (v) => Math.round(Number(v));
  const inMap = (axis) => (v, it) => {
    const a = background(),
      limit = (axis === 'x' ? a.width : a.height) * 8,
      size = axis === 'x' ? (it.width ?? 0) : (it.height ?? 0);
    return Number.isInteger(v) && v >= 0 && v + size <= limit
      ? null
      : `That puts it outside the map: 0 to ${limit - size}.`;
  };
  const size = (axis) => (v, it) => {
    const a = background(),
      limit = (axis === 'x' ? a.width : a.height) * 8 - (axis === 'x' ? it.x : it.y);
    return Number.isInteger(v) && v >= 1 && v <= limit ? null : `It must be 1 to ${limit} pixels.`;
  };
  $('bgItemX').onchange = setField('x', int, inMap('x'));
  $('bgItemY').onchange = setField('y', int, inMap('y'));
  $('bgItemW').onchange = setField('width', int, size('x'));
  $('bgItemH').onchange = setField('height', int, size('y'));
  $('bgItemType').onchange = setField(
    'type',
    (v) => v.trim(),
    (v) =>
      (chosen?.kind === 'box' ? HIT_TYPE : OBJECT_TYPE).test(v) ? null : 'Not a valid type name.',
  );
  $('bgItemValue').onchange = setField('value', int, (v) =>
    Number.isInteger(v) && v >= 0 && v <= 255 ? null : 'A value is 0 to 255.',
  );
  $('bgItemName').onchange = setField(
    'name',
    (v) => v.trim(),
    (v, it) =>
      REGION_NAME.test(v) &&
      !(background().regions ?? []).some(
        (r) => r !== it && r.name.toLowerCase() === v.toLowerCase(),
      )
        ? null
        : 'Use a unique name: a letter, then letters, digits or _.',
  );
  $('bgLayerDelete').onclick = () => {
    const a = background();
    if (!a || !item()) return;
    const key = { box: 'boxes', object: 'objects', region: 'regions' }[chosen.kind];
    edit(`Delete a map ${chosen.kind}`, () => {
      a[key].splice(chosen.index, 1);
      if (!a[key].length) delete a[key];
      chosen = null;
    });
  };
  for (const kind of ['box', 'object', 'region'])
    $(`bgShow-${kind}`).onchange = () => {
      shown[kind] = $(`bgShow-${kind}`).checked;
      layout();
    };

  function renderStamps() {
    stampIndex = Math.max(0, Math.min(stampIndex, stamps.length - 1));
    StudioShell.renderList($('bgStampList'), stamps, {
      selected: (s, i) => i === stampIndex,
      choose: (s, i) => {
        stampIndex = i;
        editor().setTool('stampTool');
        renderStamps();
      },
      rename: (i, name) => {
        if (
          !REGION_NAME.test(name) ||
          stamps.some((s, j) => j !== i && s.name.toLowerCase() === name.toLowerCase())
        ) {
          setStatus('Use a unique stamp name: a letter, then letters, digits or _.');
          return false;
        }
        editStamps('Rename a stamp', () => (stamps[i].name = name));
        return true;
      },
      content: (row, s) => {
        row.textContent = `${s.name} — ${s.width}×${s.height}${s.boxes?.length ? `, ${s.boxes.length} box${s.boxes.length > 1 ? 'es' : ''}` : ''}`;
      },
      render: renderStamps,
    });
    $('bgStampDelete').disabled = !stamps.length;
  }
  $('bgStampFromSelection').onclick = stampFromSelection;
  $('bgStampDelete').onclick = () => {
    const s = stamps[stampIndex];
    if (!s) return;
    setStatus(`Deleted stamp ${s.name}. The cells it painted stay. Ctrl/Cmd+Z brings it back.`);
    editStamps(`Delete stamp ${s.name}`, () => stamps.splice(stampIndex, 1));
  };

  return {
    dragTools,
    layout,
    renderPanel,
    reset() {
      chosen = null;
    },
  };
}
