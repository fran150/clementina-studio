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
Pixel art rules: keep the character's palette, proportions, outline and silhouette from its neutral pose; move whole parts (head, arms, legs) to match the guide rather than redrawing; keep the origin at the same place on the body in every frame; draw within the tile budget (fewer, reused tiles are better).`;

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
];

/** A tool's result: MCP content blocks (text, or a base64 PNG image). */
export type AssistContent =
  { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
export type AssistResult = { content: AssistContent[]; isError?: boolean };
