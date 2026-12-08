// Aircraft model description: part hierarchy (bones), animation, lights, effect anchors, livery,
// walk/exit/seat data for characters, and breakable-structure metadata.
import type { AircraftState } from '../../sim/types';
import type { CabinLighting, Livery } from './livery';
import type { Bounds, MeshBuilder, MeshData, RGB } from './meshBuilder';
import { mCopy, mHinge, mIdentity, mMul, mRotation, mTranslation, type M4, type V3 } from './xform';

/** Maximum bones per aircraft (one draw call per aircraft). */
export const MAX_BONES = 64;

/** Inputs for part animation. `state` is the simulated aircraft; the rest is per-instance visual state. */
export interface AnimContext {
  state: AircraftState;
  /** Seconds (instance clock). */
  time: number;
  dt: number;
  /** Integrated propeller angle (rad) for each propeller anchor. */
  propAngle: number[];
  /** 0 = sharp blades … 1 = fully blurred (blades hidden, disc drawn). */
  propBlur: number[];
  /** Instance channels not in AircraftState (0..1). */
  canopyOpen: number;
  doorOpen: number;
  /** Eye inside the canopy volume (first-person). */
  interior: boolean;
  /** Eye inside the passenger cabin volume (AircraftModel.cabin). */
  inCabin?: boolean;
  /** Ambient darkness 0 (day) … 1 (night): cabin light mood, lit windows. */
  night?: number;
  /** Free-form smoothed values parts may keep between frames (e.g. pilot head). */
  smooth: Record<string, number>;
}

export interface PartDef {
  name: string;
  /** Parent part index (must be lower than this part's index); −1 for the root. */
  parent: number;
  /** Rest-pose model-space pivot and unit axis used by the standard animators. */
  pivot: V3;
  axis: V3;
  /** Writes the part's transform relative to its parent, in model space (identity = rest). Rigid transforms only. */
  animate?: (ctx: AnimContext, out: M4, part: PartDef) => void;
  /** Visibility 0..1 (dithered fade; 0 = hidden). */
  visibility?: (ctx: AnimContext) => number;
  /** Separable structural piece for break-up (debris). */
  breakable?: boolean;
  /** Relative mass weight (normalised by finalizeModel into massFraction). Default: proportional to surface area. */
  mass?: number;
  tags?: string[];
  // ---- filled by finalizeModel
  /** Fraction of total aircraft mass (sums to 1 over all parts). */
  massFraction?: number;
  /** Rest-pose model-space centre of mass estimate (area-weighted centroid). */
  com?: V3;
  /** Rest-pose model-space bounding box. */
  aabb?: Bounds;
}

/**
 * Standard light colours (linear, saturated: off-channel leakage would be blown up to white by the tone mapper
 * at the sprite core). The sprite shader additionally limits the exposed peak of coloured lights to keep the hue.
 */
export const NAV_RED: RGB = [1, 0.012, 0.004];
export const NAV_GREEN: RGB = [0.004, 1, 0.1];
export const NAV_WHITE: RGB = [1, 0.97, 0.9];
export const STROBE_WHITE: RGB = [0.92, 0.95, 1];
export const BEACON_RED: RGB = [1, 0.025, 0.006];

export type LightType ='nav' | 'strobe' | 'beacon' | 'landing' | 'taxi' | 'formation' | 'logo';
export type LightPattern = 'steady' | 'strobe' | 'double' | 'beacon';

export interface LightDef {
  name: string;
  type: LightType;
  /** Rest-pose model-space position; follows `part`. */
  position: V3;
  part: number;
  /** Linear RGB colour (normalised) and peak radiance (see ARCHITECTURE: strobes/landing 200–2000). */
  color: RGB;
  intensity: number;
  /** Physical sprite radius (m). */
  size: number;
  /** Main emission direction (model space) for nav sectors / beams; omnidirectional if absent. */
  direction?: V3;
  /** Half-angle of the visible sector (deg) around `direction` (nav: 110° / 2 etc.). */
  sectorDeg?: number;
  /** Beam half-angle for landing/taxi cones (deg). */
  coneDeg?: number;
  /** Beam length for the cone glow (m). */
  coneLength?: number;
  pattern: LightPattern;
  /** Flash period (s) and phase offset (s). */
  period?: number;
  phase?: number;
}

export interface ExhaustAnchor { name: string; position: V3; direction: V3; radius: number; kind: 'turboprop' | 'piston' | 'jet'; part: number; length?: number }
export interface PropAnchor {
  /** Rotating hub part (spinner + blades as children) and per-blade parts. */
  hubPart: number;
  bladeParts: number[];
  center: V3;
  /** Unit thrust direction (model space, usually [0,0,−1]). */
  axis: V3;
  radius: number;
  hubRadius: number;
  blades: number;
  /** +1 clockwise seen from behind. */
  rotation: 1 | -1;
  /** Mean blade chord (m) – used by the blur disc density. */
  chord: number;
  /** Blade colour (linear) and tip stripe colour for the disc shader. */
  color: RGB;
  tipColor: RGB;
}
export interface WheelAnchor { name: string; contact: V3; radius: number; part: number }

export interface EffectAnchors {
  exhausts: ExhaustAnchor[];
  props: PropAnchor[];
  /** nose/tail, left main, right main – same order as AircraftState.gearCompression. */
  wheels: WheelAnchor[];
  /** Wingtip vortex emitters (left, right) and flap outboard edges. */
  wingtips: { position: V3; part: number }[];
  flapEdges: { position: V3; part: number }[];
  /** Contrail emitters (engine exits). */
  contrails: { position: V3; part: number }[];
}

/** Standable area for characters (body coordinates): convex quad with outward (up) normal. */
export interface WalkSurface { name: string; part: number; corners: [V3, V3, V3, V3]; normal: V3; /** Surface friction hint 0..1 (wing walk = 0.8). */ grip: number }
/** Exit / entry point: standing position just outside, outward direction, animation channel to open. */
export interface ExitDef { name: string; position: V3; outward: V3; part: number; channel: 'canopy' | 'door'; /** Seat names using this exit. */ seats: string[] }
export interface SeatDef { name: string; eye: V3; /** Seat reference point (hip). */ seat: V3; exit: string; pilotParts: number[] }

export interface ModelLod {
  mesh: MeshData;
  /** Canopy / window glass (same vertex layout and bone ids). */
  glass: MeshData | null;
  /** Use this LOD while the projected bounding radius is at least this many pixels. */
  minPixels: number;
}

export interface AircraftModel {
  id: string;
  name: string;
  parts: PartDef[];
  lods: ModelLod[];
  /** Below this projected radius (px) only lights are drawn. */
  lightsOnlyPixels: number;
  lights: LightDef[];
  anchors: EffectAnchors;
  livery: Livery;
  walk: { surfaces: WalkSurface[]; exits: ExitDef[]; seats: SeatDef[] };
  /** Ellipsoid (model space) that counts as "inside the cockpit" for automatic interior view. */
  interiorVolume: { center: V3; radii: V3 };
  bounds: Bounds;
  radius: number;
  /** Optional per-frame hook (custom secondary animation). */
  update?: (ctx: AnimContext) => void;
  /**
   * Seaplane hulls/floats (livery `group`): surfaces below the current waterline estimate
   * (keelY + 0.04 + maxDraft · state.floatImmersion) are drawn wet (darker, glossy) while on the water and dry
   * off slowly afterwards.
   */
  wetHull?: { group: number; keelY: number; maxDraft: number };
  /** Passenger cabin (airliners): interior light level, warm tint and AO volume for the aircraft shader. */
  cabin?: CabinLighting;
}

// ---------------------------------------------------------------- part helpers
export class PartList {
  readonly parts: PartDef[] = [{ name: 'root', parent: -1, pivot: [0, 0, 0], axis: [0, 0, 1] }];
  add(p: Omit<PartDef, 'parent'> & { parent?: number | string }): number {
    const parent = typeof p.parent === 'string' ? this.index(p.parent) : p.parent ?? 0;
    if (this.parts.some((q) => q.name === p.name)) throw new Error('duplicate part ' + p.name);
    if (this.parts.length >= MAX_BONES) throw new Error(`too many parts (max ${MAX_BONES})`);
    this.parts.push({ ...p, parent });
    return this.parts.length - 1;
  }
  index(name: string): number {
    const i = this.parts.findIndex((p) => p.name === name);
    if (i < 0) throw new Error('unknown part ' + name);
    return i;
  }
}

/** Smoothstep progress of x through [a, b]. */
export const seq = (x: number, a: number, b: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Animator: rotate about the part's pivot/axis by angle(ctx). */
export const hingeAnim = (angle: (ctx: AnimContext) => number) => (ctx: AnimContext, out: M4, p: PartDef) => { mHinge(out, p.pivot, p.axis, angle(ctx)); };
/** Animator: translate along the part's axis by dist(ctx) metres. */
export const slideAnim = (dist: (ctx: AnimContext) => number) => (ctx: AnimContext, out: M4, p: PartDef) => {
  const d = dist(ctx);
  mTranslation(out, p.axis[0] * d, p.axis[1] * d, p.axis[2] * d);
};
const _tm = new Float64Array(16);
/** Animator: hinge rotation followed by a translation (Fowler flaps: rotate + move along `dir`). */
export const hingeSlideAnim = (angle: (ctx: AnimContext) => number, dir: V3, dist: (ctx: AnimContext) => number) => (ctx: AnimContext, out: M4, p: PartDef) => {
  mHinge(out, p.pivot, p.axis, angle(ctx));
  const d = dist(ctx);
  mMul(out, mTranslation(_tm, dir[0] * d, dir[1] * d, dir[2] * d), out);
};
/** Mirror a part's pivot/axis for the left-hand copy (same angle → mirrored motion). */
export const mirrorPivot = (pivot: V3, axis: V3): { pivot: V3; axis: V3 } => ({ pivot: [-pivot[0], pivot[1], pivot[2]], axis: [axis[0], -axis[1], -axis[2]] });

/**
 * Evaluate all part matrices (model space, rest → animated) for an animation context. `out[i]` = parent chain product.
 * Returns the same array.
 */
export function evaluateParts(parts: PartDef[], ctx: AnimContext, out: M4[], local: M4 = new Float64Array(16)): M4[] {
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    mIdentity(local);
    p.animate?.(ctx, local, p);
    if (p.parent < 0) mCopy(out[i], local);
    else mMul(out[i], out[p.parent], local);
  }
  return out;
}

/** Fill massFraction / com / aabb for all parts from the LOD0 builder (area-weighted). */
export function finalizeParts(parts: PartDef[], b: MeshBuilder) {
  const n = parts.length;
  const area = new Float64Array(n), cx = new Float64Array(n), cy = new Float64Array(n), cz = new Float64Array(n);
  const mn = parts.map(() => [Infinity, Infinity, Infinity] as V3), mx = parts.map(() => [-Infinity, -Infinity, -Infinity] as V3);
  const P = b.pos, I = b.idx;
  for (let t = 0; t < I.length / 3; t++) {
    const a = I[t * 3], c = I[t * 3 + 1], d = I[t * 3 + 2];
    const k = b.part[a];
    if (k < 0 || k >= n) continue;
    const ux = P[c * 3] - P[a * 3], uy = P[c * 3 + 1] - P[a * 3 + 1], uz = P[c * 3 + 2] - P[a * 3 + 2];
    const vx = P[d * 3] - P[a * 3], vy = P[d * 3 + 1] - P[a * 3 + 1], vz = P[d * 3 + 2] - P[a * 3 + 2];
    const ar = 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    area[k] += ar;
    for (const v of [a, c, d]) {
      cx[k] += (ar / 3) * P[v * 3]; cy[k] += (ar / 3) * P[v * 3 + 1]; cz[k] += (ar / 3) * P[v * 3 + 2];
      for (let j = 0; j < 3; j++) { const q = P[v * 3 + j]; if (q < mn[k][j]) mn[k][j] = q; if (q > mx[k][j]) mx[k][j] = q; }
    }
  }
  let total = 0;
  const w = parts.map((p, i) => (p.mass ?? area[i]));
  for (const x of w) total += x;
  parts.forEach((p, i) => {
    p.massFraction = total > 0 ? w[i] / total : 0;
    p.com = area[i] > 0 ? [cx[i] / area[i], cy[i] / area[i], cz[i] / area[i]] : [...p.pivot] as V3;
    p.aabb = area[i] > 0 ? { min: mn[i], max: mx[i] } : { min: [...p.pivot] as V3, max: [...p.pivot] as V3 };
  });
}

/** Rotation helper for animators: out = R(axis, angle) about the origin. */
export const rotationAbout = (out: M4, axis: V3, angle: number) => mRotation(out, axis, angle);
