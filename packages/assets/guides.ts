// Guides: the rough drawing an animator makes for each frame of an animation,
// before (or instead of) drawing the character in that pose. A guide's strokes
// use four kinds, shown in four fixed colors, that tell a reader (a person or
// an AI) what is where: the near side, the far side, the body line and head,
// and the ground and props. Guides are Studio's own working files: they never
// reach the game, and a portable project keeps them beside its assets in
// assets/guides/, outside clementina.yaml.

/** What a stroke stands for. */
export const GUIDE_KINDS = ['near', 'far', 'body', 'prop'] as const;
export type GuideKind = (typeof GUIDE_KINDS)[number];
/** The color each kind is drawn in. */
export const GUIDE_COLORS: Record<GuideKind, string> = {
  near: '#ff4a4a',
  far: '#4a8cff',
  body: '#f2f2f2',
  prop: '#ffd23f',
};
/** Limits that keep a guide file small and readable. */
export const MAX_GUIDE_FRAMES = 255,
  MAX_GUIDE_STROKES = 64,
  MAX_GUIDE_POINTS = 512;

/** A stroke: a line through points, relative to the animation's origin. */
export type GuideStroke = { kind: GuideKind; points: [number, number][] };
/** One frame's guide; frames line up with the animation's frames by position. */
export type GuideFrame = { strokes: GuideStroke[] };
/** The guide for one animation. */
export type Guide = { id: string; name: string; animationId: string; frames: GuideFrame[] };

const point = (p: unknown) =>
  Array.isArray(p) &&
  p.length === 2 &&
  p.every((v) => Number.isInteger(v) && v >= -512 && v <= 511);

/** Throws when `guides` aren't valid for a project with these animation ids. */
export function validateGuides(guides: Guide[], animationIds: Iterable<string>): void {
  if (!Array.isArray(guides)) throw Error('Invalid guides');
  const animations = new Set(animationIds),
    ids = new Set<string>(),
    taken = new Set<string>();
  for (const g of guides) {
    if (!g || typeof g.id !== 'string' || !g.id || ids.has(g.id))
      throw Error('Guide identities must be unique');
    ids.add(g.id);
    if (typeof g.name !== 'string' || !g.name.trim()) throw Error('A guide needs a name');
    if (!animations.has(g.animationId)) throw Error(`Guide ${g.name} names a missing animation`);
    if (taken.has(g.animationId)) throw Error('An animation has at most one guide');
    taken.add(g.animationId);
    if (!Array.isArray(g.frames) || g.frames.length > MAX_GUIDE_FRAMES)
      throw Error(`Guide ${g.name} has too many frames`);
    for (const f of g.frames) {
      if (!f || !Array.isArray(f.strokes) || f.strokes.length > MAX_GUIDE_STROKES)
        throw Error(`Guide ${g.name} has a frame with too many strokes`);
      for (const s of f.strokes)
        if (
          !s ||
          !GUIDE_KINDS.includes(s.kind) ||
          !Array.isArray(s.points) ||
          !s.points.length ||
          s.points.length > MAX_GUIDE_POINTS ||
          !s.points.every(point)
        )
          throw Error(`Guide ${g.name} has an invalid stroke`);
    }
  }
}

/** The file a portable project keeps a guide in, relative to its root. */
export const guideFileName = (g: Guide) =>
  `assets/guides/${g.name.replace(/[^\w.-]+/g, '_')}.guide.json`;

/** A guide as its own JSON file. */
export function encodeGuide(g: Guide): string {
  return (
    JSON.stringify(
      {
        format: 'clementina-studio-guide',
        version: 1,
        id: g.id,
        name: g.name,
        animationId: g.animationId,
        frames: g.frames,
      },
      null,
      2,
    ) + '\n'
  );
}

/** Reads a guide file; validation against the project happens with the project. */
export function decodeGuide(text: string): Guide {
  const g = JSON.parse(text);
  if (g?.format !== 'clementina-studio-guide' || g.version !== 1) throw Error('Not a guide file');
  return { id: g.id, name: g.name, animationId: g.animationId, frames: g.frames };
}
