// The tools Studio gives an AI agent connected through Studio's MCP server
// (assist-mcp.ts). The page carries them out (assist/tools.js):
// reading tools return the project's own data and pictures Studio rendered;
// drawing tools change the project, each call one undo step named with the
// agent's summary, and answer with Studio's rendering of the result.

/** One tool, in the shape both MCP and the Claude API take. */
export type AssistTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

const ROWS = {
  type: 'array',
  description:
    "The picture, one string per row, all the same length (at most 320 × 200). Each character is a pixel: '.' or '0' transparent, '1'–'7' a color of the palette bank.",
  items: { type: 'string' },
};
const BANK_ROWS = {
  type: 'array',
  description:
    "Optional: a palette bank per pixel, the same size as rows, one hex digit '0'–'f' each. Each 8 × 8 tile uses a single bank, so keep a tile's inked pixels on one bank. Without it every pixel uses paletteBank.",
  items: { type: 'string' },
};
const ORIGIN = {
  originX: {
    type: 'integer',
    description:
      "The shape's origin in picture pixels: the point the game positions, usually between the feet. Keep it in the same place on the character in every frame.",
  },
  originY: { type: 'integer', description: 'See originX.' },
};
const SUMMARY = {
  type: 'string',
  description:
    'One or two plain sentences for the user: what you changed and why. Studio shows it when the change lands and names the undo step with it.',
};
const STROKES = {
  type: 'array',
  description:
    'The pose as strokes, in screen pixels relative to the origin (x right, y down; feet near y = 0).',
  items: {
    type: 'object',
    properties: {
      kind: {
        type: 'string',
        enum: ['near', 'far', 'body', 'prop'],
        description:
          'near: limbs on the side facing the viewer (drawn red); far: limbs on the far side (blue); body: head, spine, torso or a non-human body (white); prop: ground, weapons and objects (yellow).',
      },
      points: {
        type: 'array',
        description:
          'A polyline of [x, y] points; one point is a dot. A closed loop can outline a blob.',
        items: { type: 'array', items: { type: 'integer' }, minItems: 2, maxItems: 2 },
      },
    },
    required: ['kind', 'points'],
  },
};

/** What an agent should know before it starts. */
export const ASSIST_INSTRUCTIONS = `Clementina Studio makes graphics for the Clementina 6502 computer: 8 × 8 pixel tiles, 3 bits per pixel (7 colors + transparent per palette bank, 16 banks), shapes of up to 64 hardware sprites, animations of shapes at 60 ticks per second on a 320 × 200 screen.
Start with studio_overview. Read before drawing: read_drawing for a drawing's frames and pose sketches, read_shape for a character's neutral pose, read_animation for an animation's frames and guides (the user's rough pose drawings: red near-side limbs, blue far-side limbs, white body, yellow props).
Your drawing tools change the project directly: draw_drawing, draw_shape, draw_frames and draw_guides each make one undo step, and Studio shows the user your summary with an Undo button. Each answers with Studio's own rendering of the result and its cost in tiles and sprites: check that picture and draw again if it is wrong (the user can also undo). Locked shapes cannot be redrawn. Change only what the user asked for.
Drawings (read_drawing, draw_drawing) are pictures drawn pixel by pixel before anything is cut into tiles; frames are numbered from 1 as the user sees them, and each frame can have a pose sketch (3 front green, 2 center white, 1 back red) the user draws to show a pose. To draw a frame from its pose, keep the character from the neutral frame (usually frame 1): same palette, proportions and outline.
Every other asset can be read and changed too, live, each change one undo step with the same banner: palettes and bank configs, tile banks, drawings (name, bank, tile lines), shapes (sprites, hitboxes, origin), animations (frames, ticks, offsets, flips), backgrounds (cells, size, collision boxes, objects, regions), overlays (cells, placeholders), stamps, instruments, sounds, songs and the Builder's settings. list_assets lists them all; read_asset shows one as Studio holds it (read before you change, and copy its shape for new ones); create_asset, update_asset and delete_asset change them; paint_cells, place_stamp and edit_map_layers edit maps; show_asset opens one in its editor so the user can watch. Studio checks every change against the SDK's rules before it lands and answers with what is wrong when it can't take it. Maps travel as rows of cell tokens: "16.2" is tile 16 in palette bank 2, letters after it flip it (h, v), give it priority (p) or read the alternate tileset (a), "." is blank and "-" keeps a cell when painting.
Graphics are drawn first, in drawings, and Studio packs them into tile banks: never try to write tiles. A character or object is one drawing used as a sprite: its frames are its poses, and its sprite setup (update_asset kind drawing, changes {sprite: {originX, originY, hitboxes: [{x, y, width, height, type, frames?}], animations: [{name, frames: "1-3,4:30,R2", ticks}]}}, in drawing pixels) makes a shape per frame (<drawing>_1, _2…) and an animation per sequence; those shapes and animations change only through the drawing. Which drawings share a bank is the user's decision: ask before moving a drawing to another bank or making a bank. Names of shapes, animations, stamps, sounds, instruments and songs are used by game code: rename them only when asked. undo_last_change takes back your own newest change while the user has not changed anything since.
Pixel art rules: keep the character's palette, proportions, outline and silhouette from its neutral pose; move whole parts (head, arms, legs) to match the guide rather than redrawing; keep the origin at the same place on the body in every frame; draw within the tile budget (fewer, reused tiles are better).`;

const KIND = {
  type: 'string',
  enum: [
    'palette',
    'paletteConfig',
    'tileset',
    'drawing',
    'shape',
    'animation',
    'background',
    'overlay',
    'stamp',
    'instrument',
    'sound',
    'song',
    'builder',
  ],
  description:
    "The kind of asset. tileset is a tile bank (its tiles come from drawings); builder is the Builder's settings (no name).",
};
const NAME = { type: 'string', description: "The asset's name or id." };
const REGION = {
  type: 'object',
  description:
    'Cells to read, from the top left: x, y, width, height in cells. All of them by default.',
  properties: {
    x: { type: 'integer', minimum: 0 },
    y: { type: 'integer', minimum: 0 },
    width: { type: 'integer', minimum: 1 },
    height: { type: 'integer', minimum: 1 },
  },
};
const CELL_ROWS = {
  type: 'array',
  items: { type: 'string' },
  description:
    'Cells, one string per row, tokens separated by spaces: "16.2" tile 16 in palette bank 2, then h/v to flip, p for priority over sprites, a for the alternate tileset; "." blank; "-" leaves the cell as it is.',
};
const RECT = {
  type: 'object',
  properties: {
    x: { type: 'integer' },
    y: { type: 'integer' },
    width: { type: 'integer', minimum: 1 },
    height: { type: 'integer', minimum: 1 },
  },
  required: ['x', 'y', 'width', 'height'],
};

/** The tools for every other asset (assist/assets.js carries them out). */
const ASSET_TOOLS: AssistTool[] = [
  {
    name: 'list_assets',
    description:
      'Every asset in the project, by kind: names and ids, with sizes for maps and frame counts for animations.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'read_asset',
    description:
      "One asset as Studio holds it: all its fields, palettes' colors as #rrggbb, maps' cells as rows of tokens (a region of them on request) with Studio's rendering of them. A tile bank lists the drawings packed into it instead of its tile bytes.",
    inputSchema: {
      type: 'object',
      properties: {
        kind: KIND,
        name: NAME,
        region: REGION,
        picture: {
          type: 'boolean',
          description: "For maps: include Studio's rendering (default true).",
        },
      },
      required: ['kind'],
    },
  },
  {
    name: 'create_asset',
    description:
      "Makes a new asset of any kind but drawing (use draw_drawing). Fields left out take the editor's defaults (a background starts 40 × 25, a shape and map on the first tile bank); give maps' cells as rows. For instruments, sounds and songs give every field: read an existing one first to copy its shape. One undo step.",
    inputSchema: {
      type: 'object',
      properties: {
        kind: KIND,
        name: { type: 'string', description: "The new asset's name." },
        asset: {
          type: 'object',
          description:
            "The asset's fields, as read_asset shows them (no id: Studio gives it one). Maps take rows (cell tokens) instead of cells.",
        },
        summary: SUMMARY,
      },
      required: ['kind', 'name', 'summary'],
    },
  },
  {
    name: 'update_asset',
    description:
      'Changes fields of an asset: name (renames; game code uses many names), and any field read_asset shows, each replaced whole (send the whole frames or hitboxes list). Maps also take width and height (resizing keeps the top-left) and rows (painted from the top-left; use paint_cells for part of a map). A field set to null is removed. A drawing changes only its name, bank (tileset: ask the user first) and tile lines; a tile bank only its name. One undo step.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: KIND,
        name: NAME,
        changes: {
          type: 'object',
          description: 'The fields to set, e.g. {"frames": [...]} or {"name": "hero_run"}.',
        },
        summary: SUMMARY,
      },
      required: ['kind', 'changes', 'summary'],
    },
  },
  {
    name: 'delete_asset',
    description:
      'Deletes an asset nothing else uses (Studio says what still uses it). One undo step.',
    inputSchema: {
      type: 'object',
      properties: { kind: KIND, name: NAME, summary: SUMMARY },
      required: ['kind', 'name', 'summary'],
    },
  },
  {
    name: 'paint_cells',
    description:
      "Paints cells of a background, overlay or stamp: rows of tokens with their top-left cell at col, row. Answers with Studio's rendering around them. One undo step.",
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['background', 'overlay', 'stamp'] },
        name: NAME,
        col: { type: 'integer', minimum: 0 },
        row: { type: 'integer', minimum: 0 },
        rows: CELL_ROWS,
        summary: SUMMARY,
      },
      required: ['kind', 'name', 'rows', 'summary'],
    },
  },
  {
    name: 'place_stamp',
    description:
      'Places a stamp on a background with its top-left cell at col, row, like the Stamp tool: its cells, and its collision boxes replacing the boxes under it. One undo step.',
    inputSchema: {
      type: 'object',
      properties: {
        background: NAME,
        stamp: { type: 'string', description: "The stamp's name or id." },
        col: { type: 'integer', minimum: 0 },
        row: { type: 'integer', minimum: 0 },
        summary: SUMMARY,
      },
      required: ['background', 'stamp', 'col', 'row', 'summary'],
    },
  },
  {
    name: 'edit_map_layers',
    description:
      'Adds and removes a background\'s collision boxes ({x, y, width, height, type} in pixels), objects ({type, x, y} plus any fields; Studio names them) and regions ({name, x, y, width, height}). remove.boxes takes the boxes wholly inside each rectangle (of its type, if given); remove.objects takes ids or "type:<type>"; remove.regions takes ids or names. One undo step.',
    inputSchema: {
      type: 'object',
      properties: {
        background: NAME,
        add: {
          type: 'object',
          properties: {
            boxes: {
              type: 'array',
              items: {
                ...RECT,
                properties: { ...RECT.properties, type: { type: 'string' } },
                required: [...RECT.required, 'type'],
              },
            },
            objects: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  type: { type: 'string' },
                  x: { type: 'integer' },
                  y: { type: 'integer' },
                },
                required: ['type', 'x', 'y'],
              },
            },
            regions: {
              type: 'array',
              items: {
                ...RECT,
                properties: { ...RECT.properties, name: { type: 'string' } },
                required: [...RECT.required, 'name'],
              },
            },
          },
        },
        remove: {
          type: 'object',
          properties: {
            boxes: {
              type: 'array',
              items: { ...RECT, properties: { ...RECT.properties, type: { type: 'string' } } },
            },
            objects: { type: 'array', items: { type: 'string' } },
            regions: { type: 'array', items: { type: 'string' } },
          },
        },
        summary: SUMMARY,
      },
      required: ['background', 'summary'],
    },
  },
  {
    name: 'show_asset',
    description:
      'Opens an asset in its editor, so the user sees what you are working on. Use it when the user wants to watch; it changes nothing.',
    inputSchema: { type: 'object', properties: { kind: KIND, name: NAME }, required: ['kind'] },
  },
  {
    name: 'undo_last_change',
    description:
      "Takes back your newest change, as the user's Undo would, but only while it is still the newest step (not after the user has edited). The user can redo it.",
    inputSchema: { type: 'object', properties: {} },
  },
];

export const ASSIST_TOOLS: AssistTool[] = [
  {
    name: 'studio_overview',
    description:
      "What is open in Studio: the project's tilesets (with free tiles), shapes, animations (with guides), palette banks as hex colors, what the user has selected, locked shapes, and the hardware limits.",
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'read_shape',
    description:
      "A shape's pixels as rows of color indices with its palette banks and origin, and a picture of it rendered by Studio (scaled up, and at real size).",
    inputSchema: {
      type: 'object',
      properties: {
        shape: {
          type: 'string',
          description: "The shape's name or id; by default the one open in the Shapes editor.",
        },
        scale: { type: 'integer', minimum: 1, maximum: 8, description: 'Picture zoom, default 4.' },
      },
    },
  },
  {
    name: 'read_animation',
    description:
      "An animation's frames (shape, ticks, offset, flips) with each frame's guide strokes, and a contact sheet rendered by Studio: one cell per frame with the guide drawn over the frame.",
    inputSchema: {
      type: 'object',
      properties: {
        animation: {
          type: 'string',
          description:
            "The animation's name or id; by default the one open in the Animations editor.",
        },
        scale: { type: 'integer', minimum: 1, maximum: 6, description: 'Picture zoom, default 3.' },
      },
    },
  },
  {
    name: 'draw_shape',
    description:
      'Draws a shape as pixels: a new shape, or a new version of an existing one (replaces). Studio packs it into tiles (reusing tiles, flipped too), applies it as one undo step and answers with its rendering and cost.',
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'A name for a new shape: a letter, then letters, digits or _.',
        },
        replaces: {
          type: 'string',
          description: 'Optional: the name or id of a shape this redraws.',
        },
        tileset: {
          type: 'string',
          description:
            "Optional: the tileset's name or id; by default the replaced or selected shape's.",
        },
        paletteBank: { type: 'integer', minimum: 0, maximum: 15 },
        rows: ROWS,
        bankRows: BANK_ROWS,
        ...ORIGIN,
        summary: SUMMARY,
      },
      required: ['rows', 'originX', 'originY', 'summary'],
    },
  },
  {
    name: 'draw_frames',
    description:
      "Draws an animation's frames as pixels, usually the character from read_shape posed as each frame's guide. Each frame becomes a new shape; index redraws that frame, otherwise frames are added at the end. Studio packs all frames together so they share tiles.",
    inputSchema: {
      type: 'object',
      properties: {
        animation: { type: 'string', description: "The animation's name or id." },
        paletteBank: { type: 'integer', minimum: 0, maximum: 15 },
        frames: {
          type: 'array',
          minItems: 1,
          maxItems: 64,
          items: {
            type: 'object',
            properties: {
              index: {
                type: 'integer',
                minimum: 0,
                description: 'Optional: the frame (from 0) this redraws.',
              },
              ticks: { type: 'integer', minimum: 1, maximum: 255 },
              rows: ROWS,
              bankRows: BANK_ROWS,
              ...ORIGIN,
            },
            required: ['rows', 'originX', 'originY'],
          },
        },
        summary: SUMMARY,
      },
      required: ['animation', 'frames', 'summary'],
    },
  },
  {
    name: 'draw_guides',
    description:
      "Sets an animation's guides: one rough pose per frame, for the user to adjust before the character is drawn. It replaces the animation's guide and adds frames (repeating the last frame) when there are more poses than frames.",
    inputSchema: {
      type: 'object',
      properties: {
        animation: { type: 'string', description: "The animation's name or id." },
        frames: {
          type: 'array',
          minItems: 1,
          maxItems: 255,
          items: {
            type: 'object',
            properties: {
              strokes: STROKES,
              ticks: { type: 'integer', minimum: 1, maximum: 255 },
            },
            required: ['strokes'],
          },
        },
        summary: SUMMARY,
      },
      required: ['animation', 'frames', 'summary'],
    },
  },
  {
    name: 'read_drawing',
    description:
      "A drawing's frames: art as hex rows (two digits per pixel, bank × 8 + color, 00 transparent), pose sketches as digit rows, tile and sprite counts, and pictures Studio rendered of the art and of the poses over it.",
    inputSchema: {
      type: 'object',
      properties: {
        drawing: { type: 'string', description: "The drawing's name or id." },
        frames: {
          type: 'array',
          items: { type: 'integer', minimum: 1 },
          description: 'Optional: the frame numbers to read, from 1; all frames by default.',
        },
        scale: { type: 'integer', minimum: 1, maximum: 8, description: 'Picture zoom, default 4.' },
      },
      required: ['drawing'],
    },
  },
  {
    name: 'draw_drawing',
    description:
      "Draws into a drawing: replaces the art and/or pose sketch of frames by number, or adds frames at the end. A drawing that does not exist is made, width × height pixels. One undo step; answers with Studio's rendering and the tile count.",
    inputSchema: {
      type: 'object',
      properties: {
        drawing: {
          type: 'string',
          description: "The drawing's name or id (or the new drawing's name).",
        },
        width: {
          type: 'integer',
          minimum: 1,
          maximum: 320,
          description: 'For a new drawing: its width in pixels.',
        },
        height: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          description: 'For a new drawing: its height in pixels.',
        },
        frames: {
          type: 'array',
          minItems: 1,
          maxItems: 64,
          items: {
            type: 'object',
            properties: {
              frame: {
                type: 'integer',
                minimum: 1,
                description: 'The frame to change, from 1. Leave it out to add a frame at the end.',
              },
              name: { type: 'string', description: "Optional: the frame's name." },
              art: {
                type: 'array',
                items: { type: 'string' },
                description:
                  "The whole frame, one string per pixel row, two hex digits per pixel: bank × 8 + color (color 1-7), 00 or '..' transparent. Keep each 8 × 8 tile on one bank. Leave it out to keep the art.",
              },
              pose: {
                type: 'array',
                items: { type: 'string' },
                description:
                  "The frame's pose sketch, one digit per pixel: 0 none, 3 front, 2 center, 1 back. Leave it out to keep the pose.",
              },
            },
          },
        },
        summary: SUMMARY,
      },
      required: ['drawing', 'frames', 'summary'],
    },
  },
  ...ASSET_TOOLS,
];

/** A tool's result: MCP content blocks (text, or a base64 PNG image). */
export type AssistContent =
  { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
export type AssistResult = { content: AssistContent[]; isError?: boolean };
