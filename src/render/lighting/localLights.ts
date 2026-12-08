// Local (point / spot) lights shaded in the deferred lighting pass: aircraft landing / taxi lights,
// nav / strobe / beacon lights. Producers register persistent LocalLight objects and mutate them
// every frame (position, direction, enabled); the lighting stage packs the enabled ones nearest
// to the camera into uniforms right before shading. Works while the sim is paused (no per-frame
// submission needed). No shadow maps for these lights (the cone of a landing light starts in front
// of the wing; nav lights only produce a small reflex on the ground / airframe).

/** Max lights shaded per frame (nearest to the camera win). */
export const MAX_LOCAL_LIGHTS = 16;
/**
 * Candela → engine intensity (irradiance units · m²; E = I / d²). Physically 1 cd ≈ 1/10 900 of the
 * engine unit (SUN_E0 = 11 ≈ 120 klx). The night sky / moon are boosted for readability (≈ ×2000),
 * so lamps are boosted ×12 to keep a landing-lit apron 5–7 stops above the moonless ground, as seen.
 */
export const CANDELA_TO_INTENSITY = 1.1e-3;

export interface LocalLight {
  /** 'point' (omni) or 'spot' (cone around `direction`). */
  kind: 'point' | 'spot';
  /** World position (m, double precision). */
  position: ArrayLike<number>;
  /** Spot axis, unit world vector (ignored for points). */
  direction: ArrayLike<number>;
  /** Linear rgb colour, 0..1 (multiplied by `intensity`). */
  color: ArrayLike<number>;
  /** Luminous intensity (cd); spots: on-axis peak. 0 = off. */
  intensity: number;
  /** Spot: half-angle (rad) of the full-intensity core / of the cone edge. */
  innerAngle: number;
  outerAngle: number;
  /** Influence radius (m); the light fades smoothly to 0 there. */
  range: number;
  enabled: boolean;
}

const registry = new Set<LocalLight>();

/** Register a light (returns an unregister function). Mutate the object every frame as needed. */
export function registerLocalLight(l: LocalLight): () => void {
  registry.add(l);
  return () => { registry.delete(l); };
}
/** Convenience constructor with sensible defaults. */
export function createLocalLight(kind: 'point' | 'spot', o: Partial<Omit<LocalLight, 'kind'>> = {}): LocalLight {
  return {
    kind,
    position: o.position ?? [0, 0, 0],
    direction: o.direction ?? [0, 0, -1],
    color: o.color ?? [1, 1, 1],
    intensity: o.intensity ?? 0,
    innerAngle: o.innerAngle ?? 0.1,
    outerAngle: o.outerAngle ?? 0.2,
    range: o.range ?? (kind === 'spot' ? 400 : 30),
    enabled: o.enabled ?? true,
  };
}
export const localLightCount = () => registry.size;

/** Uniform blocks of the packed lights (rel space = world − camera, no curvature). */
export interface PackedLights {
  count: number;
  /** xyz rel position, w range (m). */
  pos: Float32Array;
  /** rgb intensity (engine units · m²), w = cos(inner half-angle) for spots, 2 for points. */
  col: Float32Array;
  /** xyz spot axis, w = cos(outer half-angle). */
  dir: Float32Array;
}
export function createPackedLights(): PackedLights {
  return { count: 0, pos: new Float32Array(MAX_LOCAL_LIGHTS * 4), col: new Float32Array(MAX_LOCAL_LIGHTS * 4), dir: new Float32Array(MAX_LOCAL_LIGHTS * 4) };
}

const sel: { l: LocalLight; d2: number }[] = [];
/** Pack the enabled registered lights (nearest MAX_LOCAL_LIGHTS) relative to `camPos`. */
export function packLocalLights(out: PackedLights, camPos: ArrayLike<number>, lights: Iterable<LocalLight> = registry): PackedLights {
  sel.length = 0;
  for (const l of lights) {
    if (!l.enabled || !(l.intensity > 0) || !(l.range > 0)) continue;
    const dx = l.position[0] - camPos[0], dy = l.position[1] - camPos[1], dz = l.position[2] - camPos[2];
    const d2 = dx * dx + dy * dy + dz * dz;
    // a light whose sphere of influence is far from the camera cannot light anything visible nearby
    const reach = l.range + 20000;
    if (d2 > reach * reach) continue;
    sel.push({ l, d2: Math.max(0, Math.sqrt(d2) - l.range) });
  }
  if (sel.length > MAX_LOCAL_LIGHTS) sel.sort((a, b) => a.d2 - b.d2);
  const n = Math.min(MAX_LOCAL_LIGHTS, sel.length);
  for (let i = 0; i < n; i++) {
    const l = sel[i].l, o = i * 4;
    out.pos[o] = l.position[0] - camPos[0]; out.pos[o + 1] = l.position[1] - camPos[1]; out.pos[o + 2] = l.position[2] - camPos[2];
    out.pos[o + 3] = l.range;
    const I = l.intensity * CANDELA_TO_INTENSITY;
    out.col[o] = l.color[0] * I; out.col[o + 1] = l.color[1] * I; out.col[o + 2] = l.color[2] * I;
    if (l.kind === 'spot') {
      const dl = Math.hypot(l.direction[0], l.direction[1], l.direction[2]) || 1;
      const outer = Math.min(Math.PI * 0.499, Math.max(1e-3, l.outerAngle));
      const inner = Math.min(outer * 0.999, Math.max(0, l.innerAngle));
      out.dir[o] = l.direction[0] / dl; out.dir[o + 1] = l.direction[1] / dl; out.dir[o + 2] = l.direction[2] / dl;
      out.dir[o + 3] = Math.cos(outer);
      out.col[o + 3] = Math.cos(inner);
    } else {
      out.dir[o] = 0; out.dir[o + 1] = -1; out.dir[o + 2] = 0; out.dir[o + 3] = -1;
      out.col[o + 3] = 2;
    }
  }
  out.count = n;
  return out;
}

/** Irradiance (engine units, rgb luminance-ish scalar per channel) a packed light delivers at rel point p facing n (mirrors localLight() in LIGHTING_FS). */
export function localLightIrradiance(pk: PackedLights, i: number, p: ArrayLike<number>, n: ArrayLike<number>): [number, number, number] {
  const o = i * 4;
  const lx = pk.pos[o] - p[0], ly = pk.pos[o + 1] - p[1], lz = pk.pos[o + 2] - p[2];
  const d2 = lx * lx + ly * ly + lz * lz, r = pk.pos[o + 3];
  if (d2 > r * r) return [0, 0, 0];
  const d = Math.sqrt(d2), ux = lx / d, uy = ly / d, uz = lz / d;
  const q = d2 / (r * r), win = (1 - q * q) ** 2;
  let cone = 1;
  if (pk.col[o + 3] < 1.5) {
    const c = -(ux * pk.dir[o] + uy * pk.dir[o + 1] + uz * pk.dir[o + 2]);
    const t = Math.min(1, Math.max(0, (c - pk.dir[o + 3]) / (pk.col[o + 3] - pk.dir[o + 3])));
    cone = t * t * (3 - 2 * t);
  }
  const ndl = Math.max(0, n[0] * ux + n[1] * uy + n[2] * uz);
  const k = (win * cone * ndl) / Math.max(d2, 0.04);
  return [pk.col[o] * k, pk.col[o + 1] * k, pk.col[o + 2] * k];
}
