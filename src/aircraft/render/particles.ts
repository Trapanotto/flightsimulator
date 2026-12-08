// Pooled world-space particles (camera-facing billboards) and ribbon trails.
//
// Emitter API
// -----------
//   const ps = new ParticleSystem(capacity);           // CPU pool; GPU resources are created lazily in render()
//   ps.emit(PARTICLE_STYLES.fire, worldPos, worldVel, { size: 2, life: 1.5 });   // one particle
//   const em = new Emitter(ps, { style: 'blackSmoke', rate: 30, spread: 0.5, velocity: [0, 4, 0], jitter: 1.5 });
//   em.update(dt, worldPos, sourceVelocity, intensity); // per frame; emits rate*intensity/s, interpolated along the path
//   ps.update(dt, frame?) ; ps.render(frame)            // once per frame (render in the transparent pass)
//
// Positions are world doubles (Float64), converted to camera-relative floats on upload. Each style has
// size- and colour-over-life curves, a blend mode ('alpha' = lit, premultiplied alpha; 'additive' =
// emissive light, order independent), drag, gravity/buoyancy and a wind factor: the vertex shader
// drifts every particle by u_wind * age * windFactor (wind is not integrated on the CPU).
// Alpha and additive particles share one depth-sorted draw (additive writes alpha 0).
import { Mesh, Program, type GL } from '../../core/gl';
import type { FrameState } from '../../engine/types';
import { PARTICLE_FS, PARTICLE_VS, RIBBON_FS, RIBBON_VS } from './shaders';

export type V3l = ArrayLike<number>;
export type BlendMode = 'alpha' | 'additive';

export interface ParticleStyle {
  name: string;
  blend: BlendMode;
  /** Lifetime range (s). */
  life: [number, number];
  /** Radius (m) range at birth, multiplied by sizeOverLife. */
  size: [number, number];
  /** [t 0..1, multiplier] stops. */
  sizeOverLife: [number, number][];
  /** [t, r, g, b, a] stops – linear albedo (alpha) or radiance colour (additive) and opacity. */
  colorOverLife: [number, number, number, number, number][];
  /** Emissive radiance scale (> 0: unlit, colour × emissive). Additive styles should be emissive. */
  emissive: number;
  /** Linear drag (1/s) towards rest. */
  drag: number;
  /** Vertical acceleration (m/s², negative = falls, positive = rises). */
  gravity: number;
  /** 0..1 how much the particle drifts with the wind. */
  wind: number;
  /** Random spin (rad/s). */
  spin: number;
  /** Velocity stretch (s): elongates along velocity (sparks). */
  stretch?: number;
  /** Bounce coefficient on the ground (needs ParticleSystem.ground); undefined = pass through. */
  bounce?: number;
}

const S = (s: ParticleStyle) => s;
/** Built-in styles. Colours are linear. */
export const PARTICLE_STYLES = {
  fire: S({ name: 'fire', blend: 'additive', life: [0.5, 1.1], size: [0.5, 0.9], sizeOverLife: [[0, 0.6], [0.4, 1.1], [1, 1.5]],
    colorOverLife: [[0, 1, 0.75, 0.35, 1], [0.35, 1, 0.38, 0.08, 0.8], [1, 0.4, 0.06, 0.01, 0]], emissive: 30, drag: 1.2, gravity: 6, wind: 0.6, spin: 1.5 }),
  blackSmoke: S({ name: 'blackSmoke', blend: 'alpha', life: [4, 8], size: [0.8, 1.4], sizeOverLife: [[0, 0.6], [0.3, 1.8], [1, 5]],
    colorOverLife: [[0, 0.03, 0.028, 0.025, 0], [0.06, 0.03, 0.028, 0.025, 0.85], [0.5, 0.05, 0.048, 0.045, 0.55], [1, 0.08, 0.08, 0.08, 0]], emissive: 0, drag: 0.6, gravity: 2.5, wind: 1, spin: 0.4 }),
  whiteSmoke: S({ name: 'whiteSmoke', blend: 'alpha', life: [1.5, 3.5], size: [0.25, 0.45], sizeOverLife: [[0, 0.5], [1, 4]],
    colorOverLife: [[0, 0.5, 0.5, 0.52, 0], [0.08, 0.55, 0.55, 0.57, 0.55], [1, 0.6, 0.6, 0.62, 0]], emissive: 0, drag: 1.5, gravity: 0.6, wind: 1, spin: 0.5 }),
  tyreSmoke: S({ name: 'tyreSmoke', blend: 'alpha', life: [0.8, 2.2], size: [0.2, 0.35], sizeOverLife: [[0, 0.6], [1, 4.5]],
    colorOverLife: [[0, 0.7, 0.7, 0.72, 0.55], [1, 0.75, 0.75, 0.77, 0]], emissive: 0, drag: 2.5, gravity: 0.3, wind: 1, spin: 0.6 }),
  sparks: S({ name: 'sparks', blend: 'additive', life: [0.25, 0.8], size: [0.015, 0.03], sizeOverLife: [[0, 1], [1, 0.5]],
    colorOverLife: [[0, 1, 0.85, 0.5, 1], [0.5, 1, 0.5, 0.12, 0.9], [1, 0.8, 0.15, 0.02, 0]], emissive: 120, drag: 0.4, gravity: -9.81, wind: 0.1, spin: 0, stretch: 0.03, bounce: 0.35 }),
  dust: S({ name: 'dust', blend: 'alpha', life: [1.5, 4], size: [0.4, 0.9], sizeOverLife: [[0, 0.5], [1, 4]],
    colorOverLife: [[0, 0.42, 0.36, 0.27, 0.5], [1, 0.45, 0.4, 0.32, 0]], emissive: 0, drag: 1.8, gravity: -0.3, wind: 1, spin: 0.3 }),
  waterSpray: S({ name: 'waterSpray', blend: 'alpha', life: [0.6, 1.6], size: [0.15, 0.4], sizeOverLife: [[0, 0.5], [1, 3]],
    colorOverLife: [[0, 0.85, 0.88, 0.9, 0.55], [1, 0.9, 0.92, 0.95, 0]], emissive: 0, drag: 0.9, gravity: -9.81, wind: 0.5, spin: 0.8, bounce: 0 }),
  vapour: S({ name: 'vapour', blend: 'alpha', life: [0.15, 0.4], size: [0.25, 0.5], sizeOverLife: [[0, 0.6], [1, 1.6]],
    colorOverLife: [[0, 0.95, 0.95, 0.97, 0], [0.2, 0.95, 0.95, 0.97, 0.35], [1, 0.95, 0.95, 0.97, 0]], emissive: 0, drag: 0, gravity: 0, wind: 0.2, spin: 0.2 }),
  embers: S({ name: 'embers', blend: 'additive', life: [1, 3], size: [0.02, 0.05], sizeOverLife: [[0, 1], [1, 0.3]],
    colorOverLife: [[0, 1, 0.45, 0.1, 1], [1, 0.6, 0.1, 0.02, 0]], emissive: 40, drag: 0.8, gravity: 2, wind: 1, spin: 0, stretch: 0.02 }),
} satisfies Record<string, ParticleStyle>;
export type ParticleStyleName = keyof typeof PARTICLE_STYLES;

export interface EmitOptions {
  /** Multipliers for size / lifetime; alpha multiplier. */
  size?: number;
  life?: number;
  alpha?: number;
  /** Override colour tint (multiplies colourOverLife rgb). */
  tint?: V3l;
}

const INST_FLOATS = 20;

function evalStops1(stops: [number, number][], t: number) {
  if (t <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) { const a = stops[i - 1], b = stops[i]; const k = (t - a[0]) / Math.max(b[0] - a[0], 1e-6); return a[1] + (b[1] - a[1]) * k; }
  }
  return stops[stops.length - 1][1];
}
function evalStops4(stops: [number, number, number, number, number][], t: number, out: Float32Array, o: number) {
  let a = stops[0], b = stops[0], k = 0;
  if (t > stops[0][0]) {
    b = stops[stops.length - 1]; a = b;
    for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) { a = stops[i - 1]; b = stops[i]; k = (t - a[0]) / Math.max(b[0] - a[0], 1e-6); break; }
  }
  for (let j = 0; j < 4; j++) out[o + j] = a[j + 1] + (b[j + 1] - a[j + 1]) * k;
}

let _seed = 0x9e3779b9;
const rnd = () => { _seed ^= _seed << 13; _seed ^= _seed >>> 17; _seed ^= _seed << 5; return ((_seed >>> 0) % 1_000_000) / 1_000_000; };

/** Pooled particle system. */
export class ParticleSystem {
  readonly capacity: number;
  count = 0;
  // SoA pool
  private pos: Float64Array;
  private vel: Float32Array;
  private age: Float32Array;
  private life: Float32Array;
  private size: Float32Array;
  private rot: Float32Array;
  private spin: Float32Array;
  private alpha: Float32Array;
  private tint: Float32Array;
  private style: ParticleStyle[] = [];
  /** Optional ground height query (world x, z → y) for bouncing particles. */
  ground: ((x: number, z: number) => number | null) | null = null;
  /** Global multiplier (e.g. quality setting); 0 disables emission. */
  emissionScale = 1;

  private gl: GL | null = null;
  private prog: Program | null = null;
  private mesh: Mesh | null = null;
  private inst: Float32Array;
  private order: Uint32Array;
  private dist: Float32Array;

  constructor(capacity = 4096) {
    this.capacity = capacity;
    this.pos = new Float64Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.age = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.size = new Float32Array(capacity);
    this.rot = new Float32Array(capacity);
    this.spin = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.tint = new Float32Array(capacity * 3);
    this.inst = new Float32Array(capacity * INST_FLOATS);
    this.order = new Uint32Array(capacity);
    this.dist = new Float32Array(capacity);
  }

  /** Spawn one particle. When the pool is full the oldest-relative particle (index 0 region) is recycled. */
  emit(style: ParticleStyle | ParticleStyleName, worldPos: V3l, worldVel: V3l, o: EmitOptions = {}): number {
    const st = typeof style === 'string' ? PARTICLE_STYLES[style] : style;
    let i: number;
    if (this.count < this.capacity) i = this.count++;
    else {
      // recycle the particle closest to death
      let best = 0, bk = -1;
      for (let k = 0; k < 64; k++) { const j = (rnd() * this.capacity) | 0; const r = this.age[j] / this.life[j]; if (r > bk) { bk = r; best = j; } }
      i = best;
    }
    this.pos[i * 3] = worldPos[0]; this.pos[i * 3 + 1] = worldPos[1]; this.pos[i * 3 + 2] = worldPos[2];
    this.vel[i * 3] = worldVel[0]; this.vel[i * 3 + 1] = worldVel[1]; this.vel[i * 3 + 2] = worldVel[2];
    this.age[i] = 0;
    this.life[i] = (st.life[0] + (st.life[1] - st.life[0]) * rnd()) * (o.life ?? 1);
    this.size[i] = (st.size[0] + (st.size[1] - st.size[0]) * rnd()) * (o.size ?? 1);
    this.rot[i] = rnd() * Math.PI * 2;
    this.spin[i] = (rnd() * 2 - 1) * st.spin;
    this.alpha[i] = o.alpha ?? 1;
    const t = o.tint ?? [1, 1, 1];
    this.tint[i * 3] = t[0]; this.tint[i * 3 + 1] = t[1]; this.tint[i * 3 + 2] = t[2];
    this.style[i] = st;
    return i;
  }

  /** Integrate and retire particles. */
  update(dt: number) {
    if (dt <= 0) return;
    let i = 0;
    while (i < this.count) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) { this.kill(i); continue; }
      const st = this.style[i];
      const d = Math.exp(-st.drag * dt);
      const v = this.vel;
      v[i * 3] *= d; v[i * 3 + 1] = v[i * 3 + 1] * d + st.gravity * dt; v[i * 3 + 2] *= d;
      this.pos[i * 3] += v[i * 3] * dt; this.pos[i * 3 + 1] += v[i * 3 + 1] * dt; this.pos[i * 3 + 2] += v[i * 3 + 2] * dt;
      this.rot[i] += this.spin[i] * dt;
      if (st.bounce !== undefined && this.ground) {
        const g = this.ground(this.pos[i * 3], this.pos[i * 3 + 2]);
        if (g !== null && this.pos[i * 3 + 1] < g) {
          this.pos[i * 3 + 1] = g;
          if (v[i * 3 + 1] < 0) v[i * 3 + 1] = -v[i * 3 + 1] * st.bounce;
          v[i * 3] *= 0.7; v[i * 3 + 2] *= 0.7;
          if (st.bounce === 0) { this.kill(i); continue; }
        }
      }
      i++;
    }
  }

  private kill(i: number) {
    const j = --this.count;
    if (i === j) return;
    this.pos.copyWithin(i * 3, j * 3, j * 3 + 3);
    this.vel.copyWithin(i * 3, j * 3, j * 3 + 3);
    this.tint.copyWithin(i * 3, j * 3, j * 3 + 3);
    this.age[i] = this.age[j]; this.life[i] = this.life[j]; this.size[i] = this.size[j];
    this.rot[i] = this.rot[j]; this.spin[i] = this.spin[j]; this.alpha[i] = this.alpha[j];
    this.style[i] = this.style[j];
  }

  clear() { this.count = 0; }

  private ensureGpu(gl: GL) {
    if (this.gl === gl && this.prog) return;
    this.gl = gl;
    this.prog = new Program(gl, PARTICLE_VS, PARTICLE_FS, { label: 'aircraft-particles' });
    const B = INST_FLOATS * 4;
    this.mesh = new Mesh(gl, [
      { data: new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), attribs: [{ loc: 0, size: 2 }] },
      { data: this.inst.byteLength, stride: B, attribs: [0, 1, 2, 3, 4].map((k) => ({ loc: 4 + k, size: 4 as const, offset: k * 16, divisor: 1 })) },
    ], new Uint16Array([0, 1, 2, 0, 2, 3]));
  }

  /** Draw all particles (transparent pass state: depth test on, no depth write, premultiplied blending). */
  render(frame: FrameState) {
    if (!this.count) return;
    const gl = frame.gl;
    this.ensureGpu(gl);
    const cam = frame.camera.position;
    const n = this.count;
    for (let i = 0; i < n; i++) {
      const dx = this.pos[i * 3] - cam[0], dy = this.pos[i * 3 + 1] - cam[1], dz = this.pos[i * 3 + 2] - cam[2];
      this.dist[i] = dx * dx + dy * dy + dz * dz;
      this.order[i] = i;
    }
    const ord = this.order.subarray(0, n);
    const dist = this.dist;
    ord.sort((a, b) => dist[b] - dist[a]);
    const I = this.inst;
    for (let k = 0; k < n; k++) {
      const i = ord[k], o = k * INST_FLOATS, st = this.style[i];
      const t = this.age[i] / this.life[i];
      I[o] = this.pos[i * 3] - cam[0]; I[o + 1] = this.pos[i * 3 + 1] - cam[1]; I[o + 2] = this.pos[i * 3 + 2] - cam[2];
      I[o + 3] = this.size[i] * evalStops1(st.sizeOverLife, t);
      evalStops4(st.colorOverLife, t, I, o + 4);
      I[o + 4] *= this.tint[i * 3]; I[o + 5] *= this.tint[i * 3 + 1]; I[o + 6] *= this.tint[i * 3 + 2];
      I[o + 7] *= this.alpha[i];
      I[o + 8] = this.age[i]; I[o + 9] = st.wind; I[o + 10] = this.rot[i]; I[o + 11] = st.blend === 'additive' ? 1 : 0;
      I[o + 12] = this.vel[i * 3]; I[o + 13] = this.vel[i * 3 + 1]; I[o + 14] = this.vel[i * 3 + 2]; I[o + 15] = st.emissive;
      I[o + 16] = st.stretch ?? 0; I[o + 17] = 0; I[o + 18] = 0; I[o + 19] = 0;
    }
    this.mesh!.updateBuffer(1, I.subarray(0, n * INST_FLOATS));
    this.prog!.use();
    gl.disable(gl.CULL_FACE);
    this.mesh!.draw(n);
  }

  dispose() { this.prog?.dispose(); this.mesh?.dispose(); this.prog = null; this.mesh = null; }
}

// ---------------------------------------------------------------- emitters
export interface EmitterSpec {
  style: ParticleStyle | ParticleStyleName;
  /** Particles per second at intensity 1. */
  rate: number;
  /** Random spawn offset radius (m). */
  spread?: number;
  /** Base velocity added to the source velocity (world m/s). */
  velocity?: V3l;
  /** Random velocity magnitude (m/s, isotropic). */
  jitter?: number;
  /** Fraction of the source velocity inherited (default 1). */
  inherit?: number;
  options?: EmitOptions;
}

/** Continuous emitter: call update() every frame with the current world position. */
export class Emitter {
  private acc = 0;
  private last: Float64Array | null = null;
  constructor(readonly system: ParticleSystem, public spec: EmitterSpec) {}
  reset() { this.last = null; this.acc = 0; }
  /** Emits rate × intensity × dt particles spread along the segment travelled since the last call. Returns count emitted. */
  update(dt: number, worldPos: V3l, sourceVel: V3l, intensity = 1, opts?: EmitOptions): number {
    const sp = this.spec;
    if (!this.last) { this.last = new Float64Array([worldPos[0], worldPos[1], worldPos[2]]); }
    this.acc += sp.rate * Math.max(0, intensity) * dt * this.system.emissionScale;
    let n = Math.floor(this.acc);
    this.acc -= n;
    n = Math.min(n, 256);
    const inh = sp.inherit ?? 1, base = sp.velocity ?? [0, 0, 0], j = sp.jitter ?? 0, r = sp.spread ?? 0;
    const p = [0, 0, 0], v = [0, 0, 0];
    for (let k = 0; k < n; k++) {
      const f = (k + rnd()) / n;
      for (let a = 0; a < 3; a++) {
        p[a] = this.last[a] + (worldPos[a] - this.last[a]) * f + (rnd() * 2 - 1) * r;
        v[a] = sourceVel[a] * inh + base[a] + (rnd() * 2 - 1) * j;
      }
      this.system.emit(sp.style, p, v, opts ?? sp.options);
    }
    this.last[0] = worldPos[0]; this.last[1] = worldPos[1]; this.last[2] = worldPos[2];
    return n;
  }
}

// ---------------------------------------------------------------- ribbons
export interface RibbonStyle {
  /** Linear colour; emissive > 0 = unlit radiance scale. */
  color: V3l;
  emissive: number;
  additive: boolean;
  /** Seconds a point lives. */
  life: number;
  /** Half-width at birth and growth (m/s). */
  width: number;
  growth: number;
  /** Peak opacity and fade-in time (s). */
  alpha: number;
  fadeIn: number;
  wind: number;
  /** Minimum distance (m) between stored points. */
  minSpacing: number;
}

export const RIBBON_STYLES = {
  contrail: { color: [0.95, 0.96, 1], emissive: 0, additive: false, life: 40, width: 0.6, growth: 0.25, alpha: 0.7, fadeIn: 0.6, wind: 1, minSpacing: 8 } as RibbonStyle,
  wingtipVortex: { color: [0.95, 0.95, 0.97], emissive: 0, additive: false, life: 0.9, width: 0.06, growth: 0.15, alpha: 0.45, fadeIn: 0.05, wind: 0.3, minSpacing: 1.5 } as RibbonStyle,
  smokeTrail: { color: [0.92, 0.92, 0.93], emissive: 0, additive: false, life: 20, width: 0.5, growth: 0.6, alpha: 0.8, fadeIn: 0.2, wind: 1, minSpacing: 3 } as RibbonStyle,
};

/** World-space ribbon: a polyline of timestamped points rendered as a camera-facing strip. */
export class RibbonTrail {
  private pts: Float64Array;
  /** per point: birth time, intensity */
  private meta: Float32Array;
  private head = 0;
  private n = 0;
  private time = 0;
  private gl: GL | null = null;
  private mesh: Mesh | null = null;
  private verts: Float32Array;
  private static prog: Program | null = null;
  private static progGl: GL | null = null;

  constructor(public style: RibbonStyle, readonly maxPoints = 256) {
    this.pts = new Float64Array(maxPoints * 3);
    this.meta = new Float32Array(maxPoints * 2);
    this.verts = new Float32Array(maxPoints * 2 * 8);
  }
  get length() { return this.n; }
  clear() { this.n = 0; }

  /** Advance the trail clock and append the emitter position (intensity 0 inserts an invisible gap). */
  update(dt: number, worldPos: V3l, intensity: number) {
    this.time += dt;
    // retire old points
    while (this.n > 0) {
      const tail = (this.head - this.n + this.maxPoints) % this.maxPoints;
      if (this.time - this.meta[tail * 2] > this.style.life) this.n--; else break;
    }
    const last = (this.head - 1 + this.maxPoints) % this.maxPoints;
    const lastI = this.n ? this.meta[last * 2 + 1] : 0;
    if (intensity <= 0 && lastI <= 0) return;
    if (this.n >= 2) {
      const prev = (this.head - 2 + this.maxPoints) % this.maxPoints;
      const px = this.pts[last * 3] - this.pts[prev * 3], py = this.pts[last * 3 + 1] - this.pts[prev * 3 + 1], pz = this.pts[last * 3 + 2] - this.pts[prev * 3 + 2];
      if (px * px + py * py + pz * pz < this.style.minSpacing ** 2 && Math.abs(intensity - lastI) < 0.05) {
        // move the head point instead of adding one
        this.pts[last * 3] = worldPos[0]; this.pts[last * 3 + 1] = worldPos[1]; this.pts[last * 3 + 2] = worldPos[2];
        this.meta[last * 2 + 1] = intensity;
        return;
      }
    }
    const i = this.head;
    this.pts[i * 3] = worldPos[0]; this.pts[i * 3 + 1] = worldPos[1]; this.pts[i * 3 + 2] = worldPos[2];
    this.meta[i * 2] = this.time; this.meta[i * 2 + 1] = intensity;
    this.head = (this.head + 1) % this.maxPoints;
    this.n = Math.min(this.n + 1, this.maxPoints);
  }

  render(frame: FrameState) {
    if (this.n < 2) return;
    const gl = frame.gl;
    if (RibbonTrail.progGl !== gl) { RibbonTrail.prog = new Program(gl, RIBBON_VS, RIBBON_FS, { label: 'aircraft-ribbon' }); RibbonTrail.progGl = gl; }
    if (this.gl !== gl) {
      this.gl = gl;
      this.mesh = new Mesh(gl, [{ data: this.verts.byteLength, stride: 32, attribs: [{ loc: 0, size: 4, offset: 0 }, { loc: 1, size: 4, offset: 16 }] }], null, 0, gl.TRIANGLE_STRIP);
    }
    const cam = frame.camera.position, st = this.style, V = this.verts;
    let along = 0;
    let vc = 0;
    const N = this.n;
    for (let k = 0; k < N; k++) {
      const i = (this.head - N + k + this.maxPoints) % this.maxPoints;
      const ip = (this.head - N + Math.max(k - 1, 0) + this.maxPoints) % this.maxPoints;
      const inx = (this.head - N + Math.min(k + 1, N - 1) + this.maxPoints) % this.maxPoints;
      const rx = this.pts[i * 3] - cam[0], ry = this.pts[i * 3 + 1] - cam[1], rz = this.pts[i * 3 + 2] - cam[2];
      let tx = this.pts[inx * 3] - this.pts[ip * 3], ty = this.pts[inx * 3 + 1] - this.pts[ip * 3 + 1], tz = this.pts[inx * 3 + 2] - this.pts[ip * 3 + 2];
      const tl = Math.hypot(tx, ty, tz) || 1; tx /= tl; ty /= tl; tz /= tl;
      if (k > 0) {
        const j = (this.head - N + k - 1 + this.maxPoints) % this.maxPoints;
        along += Math.hypot(this.pts[i * 3] - this.pts[j * 3], this.pts[i * 3 + 1] - this.pts[j * 3 + 1], this.pts[i * 3 + 2] - this.pts[j * 3 + 2]);
      }
      // side = tangent × view direction
      let sx = ty * rz - tz * ry, sy = tz * rx - tx * rz, sz = tx * ry - ty * rx;
      const sl = Math.hypot(sx, sy, sz) || 1; sx /= sl; sy /= sl; sz /= sl;
      const age = this.time - this.meta[i * 2];
      const w = st.width + st.growth * age;
      const fade = Math.min(1, age / Math.max(st.fadeIn, 1e-3)) * Math.max(0, 1 - age / st.life) ** 1.5;
      const a = st.alpha * this.meta[i * 2 + 1] * fade;
      for (const side of [-1, 1]) {
        const o = vc * 8;
        V[o] = rx + sx * w * side; V[o + 1] = ry + sy * w * side; V[o + 2] = rz + sz * w * side; V[o + 3] = a;
        V[o + 4] = side; V[o + 5] = along; V[o + 6] = age; V[o + 7] = st.wind;
        vc++;
      }
    }
    this.mesh!.updateBuffer(0, V.subarray(0, vc * 8));
    const p = RibbonTrail.prog!.use();
    p.set4f('u_ribbonColor', st.color[0], st.color[1], st.color[2], st.emissive);
    p.set1f('u_additive', st.additive ? 1 : 0);
    gl.disable(gl.CULL_FACE);
    this.mesh!.draw(undefined, vc);
  }

  dispose() { this.mesh?.dispose(); this.mesh = null; this.gl = null; }
}
