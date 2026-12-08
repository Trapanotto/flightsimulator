// Procedural livery description (no textures): analytic paint regions in model space, projected
// decals from a canvas-generated atlas, soot/exhaust stains and panel-line settings. Packed into
// fixed-size uniform arrays for the aircraft fragment shader (see render/shaders.ts).
import type { RGB } from './meshBuilder';
import { vCross, vNorm, type V3 } from './xform';

export const MAX_PAINT = 16;
export const MAX_DECALS = 20;
export const MAX_STAINS = 12;
export const MAX_OCCLUDERS = 12;

export type PaintShape =
  /** Region above / below the curve y = c0 + c1 z + c2 z² + c3 z³ for z in [zMin, zMax] (and |x| ≤ xAbsMax if > 0). */
  | { type: 'above' | 'below'; curve: [number, number, number, number]; zMin?: number; zMax?: number; xAbsMax?: number }
  /** Axis-aligned box. */
  | { type: 'box'; min: V3; max: V3 }
  /** Slab d0 ≤ dot(p, normal) ≤ d1. */
  | { type: 'slab'; normal: V3; d0: number; d1: number }
  /** Ellipsoid. */
  | { type: 'ellipsoid'; center: V3; radii: V3 };

export interface PaintRegion {
  /** Livery group the region applies to (Material.livery); 0 = all painted groups. */
  group: number;
  /** Linear RGB. */
  color: RGB;
  /** Override roughness (default: keep the vertex roughness). */
  roughness?: number;
  shape: PaintShape;
  /** Edge softness (m) – 0 = crisp anti-aliased edge. */
  soft?: number;
  /** Evaluate with |x| (symmetric regions). */
  mirrorX?: boolean;
}

const TYPE_ID = { above: 1, below: 2, box: 3, slab: 4, ellipsoid: 5 } as const;

/** 4 vec4 per region: (rgb, type) (params A) (params B) (group, soft, roughness|-1, mirror). Regions apply in order. */
export function packPaint(regions: PaintRegion[]): { data: Float32Array; count: number } {
  if (regions.length > MAX_PAINT) throw new Error(`livery: max ${MAX_PAINT} paint regions`);
  const d = new Float32Array(MAX_PAINT * 16);
  regions.forEach((r, i) => {
    const o = i * 16, s = r.shape;
    d.set([r.color[0], r.color[1], r.color[2], TYPE_ID[s.type]], o);
    if (s.type === 'above' || s.type === 'below') {
      d.set(s.curve, o + 4);
      d.set([s.zMin ?? -1e4, s.zMax ?? 1e4, s.xAbsMax ?? 0, 0], o + 8);
    } else if (s.type === 'box') {
      d.set([s.min[0], s.min[1], s.min[2], 0], o + 4);
      d.set([s.max[0], s.max[1], s.max[2], 0], o + 8);
    } else if (s.type === 'slab') {
      d.set([s.normal[0], s.normal[1], s.normal[2], s.d0], o + 4);
      d.set([s.d1, 0, 0, 0], o + 8);
    } else if (s.type === 'ellipsoid') {
      d.set([s.center[0], s.center[1], s.center[2], 0], o + 4);
      d.set([s.radii[0], s.radii[1], s.radii[2], 0], o + 8);
    }
    d.set([r.group, r.soft ?? 0, r.roughness ?? -1, r.mirrorX ? 1 : 0], o + 12);
  });
  return { data: d, count: regions.length };
}

/** CPU reference of the shader's paint mask (used by tests / tools): 1 inside, 0 outside (crisp). */
export function paintMask(r: PaintRegion, p: V3): number {
  const x = r.mirrorX ? Math.abs(p[0]) : p[0], y = p[1], z = p[2];
  const s = r.shape;
  if (s.type === 'above' || s.type === 'below') {
    if (z < (s.zMin ?? -1e4) || z > (s.zMax ?? 1e4)) return 0;
    if ((s.xAbsMax ?? 0) > 0 && Math.abs(p[0]) > (s.xAbsMax ?? 0)) return 0;
    const c = s.curve, yc = c[0] + c[1] * z + c[2] * z * z + c[3] * z * z * z;
    return (s.type === 'above' ? y > yc : y < yc) ? 1 : 0;
  }
  if (s.type === 'box') return x >= s.min[0] && x <= s.max[0] && y >= s.min[1] && y <= s.max[1] && z >= s.min[2] && z <= s.max[2] ? 1 : 0;
  if (s.type === 'slab') { const d = x * s.normal[0] + y * s.normal[1] + z * s.normal[2]; return d >= s.d0 && d <= s.d1 ? 1 : 0; }
  if (s.type !== 'ellipsoid') return 0;
  const q = ((x - s.center[0]) / s.radii[0]) ** 2 + ((y - s.center[1]) / s.radii[1]) ** 2 + ((z - s.center[2]) / s.radii[2]) ** 2;
  return q <= 1 ? 1 : 0;
}

// ---------------------------------------------------------------- decal atlas
export type DecalSource =
  | { key: string; kind: 'text'; width: number; height: number; text: string; color: string; background?: string; font?: string; outline?: string }
  /** Swiss military roundel: white cross on a red square (rounded). */
  | { key: string; kind: 'swissRoundel'; width: number; height: number; red?: string }
  /** Concentric rings from outside in (CSS colours). */
  | { key: string; kind: 'roundel'; width: number; height: number; rings: string[] }
  | { key: string; kind: 'custom'; width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void };

export interface AtlasLayout {
  width: number;
  height: number;
  /** Pixel rect [x, y, w, h] (y down) and uv rect [u0, v0, u1, v1] (v0 = top, matches an unflipped canvas upload). */
  px: Record<string, [number, number, number, number]>;
  uv: Record<string, [number, number, number, number]>;
}

/** Deterministic shelf packing (2 px padding). */
export function layoutAtlas(sources: DecalSource[], width = 1024): AtlasLayout {
  const pad = 4;
  const sorted = sources.slice().sort((a, b) => b.height - a.height || a.key.localeCompare(b.key));
  let x = pad, y = pad, rowH = 0;
  const px: AtlasLayout['px'] = {};
  for (const s of sorted) {
    if (s.width + 2 * pad > width) throw new Error('atlas: decal wider than atlas: ' + s.key);
    if (x + s.width + pad > width) { x = pad; y += rowH + pad; rowH = 0; }
    px[s.key] = [x, y, s.width, s.height];
    x += s.width + pad;
    rowH = Math.max(rowH, s.height);
  }
  let height = 16;
  while (height < y + rowH + pad) height *= 2;
  const uv: AtlasLayout['uv'] = {};
  for (const k of Object.keys(px)) {
    const [a, b, w, h] = px[k];
    uv[k] = [(a + 0.5) / width, (b + 0.5) / height, (a + w - 0.5) / width, (b + h - 0.5) / height];
  }
  return { width, height, px, uv };
}

export interface DecalDef {
  /** Atlas key. */
  source: string;
  /** Model-space centre on the surface. */
  center: V3;
  /** Viewer's right direction and up direction across the decal (unit; normal = right × up points out of the surface). */
  right: V3;
  up: V3;
  /** Size (m). */
  width: number;
  height: number;
  /** Projection half-depth (m) – how far from the decal plane surfaces still receive it (default 0.25). */
  depth?: number;
  /** Only apply to this livery group (0 = any painted group). */
  group?: number;
}

/** Copy of a decal for the left side: centre mirrored, text stays readable. */
export function mirrorDecal(d: DecalDef): DecalDef {
  return { ...d, center: [-d.center[0], d.center[1], d.center[2]], right: [d.right[0], -d.right[1], -d.right[2]], up: [-d.up[0], d.up[1], d.up[2]] };
}

export function decalNormal(d: DecalDef): V3 { return vNorm(vCross(d.right, d.up)); }

/** 4 vec4 per decal: (centre, depth) (right / halfW, group) (up / halfH, 0) (uv rect). */
export function packDecals(decals: DecalDef[], layout: AtlasLayout): { data: Float32Array; count: number } {
  if (decals.length > MAX_DECALS) throw new Error(`livery: max ${MAX_DECALS} decals`);
  const d = new Float32Array(MAX_DECALS * 16);
  decals.forEach((dc, i) => {
    const o = i * 16;
    const uv = layout.uv[dc.source];
    if (!uv) throw new Error('livery: unknown decal source ' + dc.source);
    const r = vNorm(dc.right), u = vNorm(dc.up);
    const hw = dc.width / 2, hh = dc.height / 2;
    d.set([dc.center[0], dc.center[1], dc.center[2], dc.depth ?? 0.25], o);
    d.set([r[0] / hw, r[1] / hw, r[2] / hw, dc.group ?? 0], o + 4);
    d.set([u[0] / hh, u[1] / hh, u[2] / hh, 0], o + 8);
    d.set(uv, o + 12);
  });
  return { data: d, count: decals.length };
}

/**
 * Soot / exhaust / oil staining: a capsule streak from `start` along `dir` (unit) for `length`, widening over
 * `radius`. Default colour is exhaust soot; give `color`/`roughness` for oil (brown, glossy) or hydraulic streaks.
 */
export interface Stain { start: V3; dir: V3; length: number; radius: number; strength: number; mirrorX?: boolean; color?: RGB; roughness?: number }

export const SOOT: RGB = [0.025, 0.022, 0.02];
export const OIL: RGB = [0.045, 0.032, 0.018];

/** 3 vec4 per stain: (start, radius; negative radius = mirrorX) (dir * length, strength) (rgb, roughness). */
export function packStains(stains: Stain[]): { data: Float32Array; count: number } {
  if (stains.length > MAX_STAINS) throw new Error(`livery: max ${MAX_STAINS} stains`);
  const d = new Float32Array(MAX_STAINS * 12);
  stains.forEach((s, i) => {
    const n = vNorm(s.dir), c = s.color ?? SOOT;
    d.set([s.start[0], s.start[1], s.start[2], s.mirrorX ? -s.radius : s.radius, n[0] * s.length, n[1] * s.length, n[2] * s.length, s.strength, c[0], c[1], c[2], s.roughness ?? 0.7], i * 12);
  });
  return { data: d, count: stains.length };
}

/**
 * Analytic ambient occlusion volume (model space ellipsoid): surfaces inside are darkened towards the centre
 * (wing roots, gear bays, intakes, engine pylons). `strength` 0..1 = occlusion at the centre.
 */
export interface Occluder { center: V3; radii: V3; strength: number; mirrorX?: boolean }

/** 2 vec4 per occluder: (centre, strength; negative = mirrorX) (1 / radii, 0). */
export function packOccluders(occ: Occluder[] | undefined): { data: Float32Array; count: number } {
  const list = occ ?? [];
  if (list.length > MAX_OCCLUDERS) throw new Error(`livery: max ${MAX_OCCLUDERS} occluders`);
  const d = new Float32Array(MAX_OCCLUDERS * 8);
  list.forEach((o, i) => {
    d.set([o.center[0], o.center[1], o.center[2], (o.mirrorX ? -1 : 1) * Math.max(1e-3, Math.min(1, o.strength)), 1 / o.radii[0], 1 / o.radii[1], 1 / o.radii[2], 0], i * 8);
  });
  return { data: d, count: list.length };
}

/** CPU reference of the shader's occluder term (1 = unoccluded). */
export function occlusionAt(occ: Occluder[] | undefined, p: V3): number {
  let ao = 1;
  for (const o of occ ?? []) {
    const x = o.mirrorX ? Math.abs(p[0]) : p[0];
    const q = Math.hypot((x - o.center[0]) / o.radii[0], (p[1] - o.center[1]) / o.radii[1], (p[2] - o.center[2]) / o.radii[2]);
    const t = Math.min(1, Math.max(0, q));
    const k = 1 - t * t * (3 - 2 * t);
    ao *= 1 - o.strength * k;
  }
  return ao;
}

/** Panel lines are never drawn narrower than this many pixels (shader constant). */
export const PANEL_MIN_PX = 0.9;
/** Lower bound of a sub-pixel panel line's contrast (fraction of `strength`) – keeps lines readable at 15–40 m. */
export const PANEL_MIN_CONTRAST = 0.45;
/** Lines fade out while the pixel footprint grows from PANEL_FADE[0] to PANEL_FADE[1] × the panel spacing (moire). */
export const PANEL_FADE: [number, number] = [0.1, 0.25];

const smoothstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * CPU mirror of the shader's panel-line term: albedo darkening (0..1) at the centre of a line, for a pixel footprint
 * of `metresPerPixel` across the line and the panel spacing `spacing` along that axis.
 */
export function panelLineDarkening(pl: PanelLineSettings, metresPerPixel: number, spacing = Math.min(pl.spacingU || Infinity, pl.spacingV || Infinity)): number {
  const fw = Math.max(metresPerPixel, 1e-5), lw = Math.max(pl.width, 1e-5);
  const wEff = Math.max(lw, fw * PANEL_MIN_PX);
  const contrast = Math.min(1, Math.max(PANEL_MIN_CONTRAST, lw / wEff));
  const mask = (1 - smoothstep(wEff * 0.5 - fw * 0.5, wEff * 0.5 + fw * 0.5, 0)) * contrast;
  const fade = 1 - smoothstep(spacing * PANEL_FADE[0], spacing * PANEL_FADE[1], fw);
  return pl.strength * mask * fade;
}

export interface PanelLineSettings {
  /** Panel size along u and v (m) – lines every spacing; 0 disables that direction. */
  spacingU: number;
  spacingV: number;
  /** Line width (m) and darkening 0..1. */
  width: number;
  strength: number;
  /** Rivet spacing along lines (m); 0 = no rivets. */
  rivetSpacing: number;
  /** Per-panel roughness / tint variation 0..1 (default 0.5). */
  variation?: number;
}

export interface Livery {
  name: string;
  paint: PaintRegion[];
  decals: DecalDef[];
  atlas: DecalSource[];
  stains: Stain[];
  panelLines: PanelLineSettings;
  /** Global grime 0..1 (lower fuselage dirt / weathering). */
  weathering: number;
  /** Analytic AO volumes (wing roots, gear bays …), at most MAX_OCCLUDERS. */
  occluders?: Occluder[];
  /** Clearcoat paint gloss 0..1 (lowers paint roughness, default 0.5). */
  clearcoat?: number;
}

/**
 * Passenger cabin volume (model space): plain / fabric / carpet surfaces inside get the cabin light level instead of
 * the exterior-lights switch, a warm tint and analytic AO (floor, bin undersides, wall below the bins).
 */
export interface CabinLighting {
  zMin: number;
  zMax: number;
  floorY: number;
  /** Centre height and inner (lining) radius of the cabin cross-section. */
  centreY: number;
  radius: number;
  /** Warm light tint 0..1 (default 0.55). */
  warmth?: number;
  /**
   * Passenger windows (both sides, regular pitch): the outer skin / exterior pane is cut inside the rounded outline
   * while the camera is in the cabin, so the view out is real. Window k sits at z = first + k · pitch (k < count),
   * skipped within skipR of a `skip` station (overwing exits).
   */
  windows?: { first: number; pitch: number; count: number; halfW: number; y0: number; y1: number; corner: number; skip: number[]; skipR: number };
}
