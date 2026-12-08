// GPU side of aircraft rendering: model upload, per-instance bone/part state, G-buffer / shadow /
// transparent drawing and the light / propeller / beam / flame effects.
import { createTexture2D, Mesh, Program, type GL } from '../../core/gl';
import { sphereInFrustum } from '../../core/math';
import type { FrameState, ShadowCascade } from '../../engine/types';
import type { AircraftState } from '../../sim/types';
import { packDecals, packOccluders, packPaint, packStains, MAX_DECALS, MAX_OCCLUDERS, MAX_PAINT, MAX_STAINS } from '../lib/livery';
import { VERTEX_BYTES, type MeshData } from '../lib/meshBuilder';
import { evaluateParts, MAX_BONES, seq, type AircraftModel, type AnimContext, type PartDef } from '../lib/model';
import { mIdentity, mMul, type M4, type V3 } from '../lib/xform';
import { renderDecalAtlas } from './decalAtlas';
import { nightFactor } from '../cockpit/runtime';
import { dayNight, PHOTOMETRY } from './emission';
import { CANDELA_TO_INTENSITY } from '../../render/lighting/localLights';
import { ExteriorLightRig, lightPulse, lightSwitchedOn, spriteBeamFactor, spriteCandela } from './exteriorLights';
import { Emitter, PARTICLE_STYLES, RIBBON_STYLES, RibbonTrail, type ParticleSystem } from './particles';
import {
  AIRCRAFT_FS, AIRCRAFT_VS, BEAM_FS, DEFINES, EFFECT_VS, FLAME_FS, GLASS_GBUFFER_FS, GLASS_TRANSPARENT_FS, PROP_FS, SHADOW_FS, SHADOW_VS, SPRITE_FS, SPRITE_VS,
} from './shaders';

// ---------------------------------------------------------------- helpers
/** Rigid pose matrix (doubles) from a quaternion [x,y,z,w] and translation. */
export function poseMatrix(out: M4, q: ArrayLike<number>, tx: number, ty: number, tz: number): M4 {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  out[0] = 1 - (yy + zz); out[1] = xy + wz; out[2] = xz - wy; out[3] = 0;
  out[4] = xy - wz; out[5] = 1 - (xx + zz); out[6] = yz + wx; out[7] = 0;
  out[8] = xz + wy; out[9] = yz - wx; out[10] = 1 - (xx + yy); out[11] = 0;
  out[12] = tx; out[13] = ty; out[14] = tz; out[15] = 1;
  return out;
}
const xfP = (m: M4, p: ArrayLike<number>, out: Float64Array | number[], o = 0) => {
  out[o] = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
  out[o + 1] = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
  out[o + 2] = m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14];
  return out;
};
const xfD = (m: M4, d: ArrayLike<number>, out: Float64Array | number[]) => {
  out[0] = m[0] * d[0] + m[4] * d[1] + m[8] * d[2];
  out[1] = m[1] * d[0] + m[5] * d[1] + m[9] * d[2];
  out[2] = m[2] * d[0] + m[6] * d[1] + m[10] * d[2];
  return out;
};

function uploadMesh(gl: GL, d: MeshData): Mesh {
  const B = VERTEX_BYTES;
  return new Mesh(gl, [{
    data: d.vertices, stride: B,
    attribs: [
      { loc: 0, size: 3, offset: 0 }, { loc: 1, size: 3, offset: 12 }, { loc: 2, size: 2, offset: 24 },
      { loc: 3, size: 3, offset: 32 }, { loc: 4, size: 4, offset: 44 }, { loc: 5, size: 1, offset: 60 },
    ],
  }], d.indices);
}

// ---------------------------------------------------------------- GPU model
interface GpuLod { mesh: Mesh; glass: Mesh | null; minPixels: number; triangles: number }
export class GpuModel {
  readonly lods: GpuLod[];
  readonly paint: { data: Float32Array; count: number };
  readonly decals: { data: Float32Array; count: number };
  readonly stains: { data: Float32Array; count: number };
  readonly occluders: { data: Float32Array; count: number };
  readonly atlas: WebGLTexture;
  constructor(readonly gl: GL, readonly model: AircraftModel) {
    this.lods = model.lods.map((l) => ({ mesh: uploadMesh(gl, l.mesh), glass: l.glass && l.glass.triangleCount ? uploadMesh(gl, l.glass) : null, minPixels: l.minPixels, triangles: l.mesh.triangleCount }));
    const lv = model.livery;
    this.paint = packPaint(lv.paint);
    const at = renderDecalAtlas(lv.atlas);
    this.decals = packDecals(lv.decals, at.layout);
    this.stains = packStains(lv.stains);
    this.occluders = packOccluders(lv.occluders);
    this.atlas = createTexture2D(gl, { width: at.layout.width, height: at.layout.height, internalFormat: gl.SRGB8_ALPHA8, data: at.canvas as TexImageSource, filter: 'mipmap', anisotropy: 8 });
  }
  dispose() {
    for (const l of this.lods) { l.mesh.dispose(); l.glass?.dispose(); }
    this.gl.deleteTexture(this.atlas);
  }
}

// ---------------------------------------------------------------- instance
export type StateProvider = () => AircraftState | null | undefined;

/** Public per-part info for break-up / gameplay (rest-pose metadata + current world transform). */
export interface PartInfo {
  index: number;
  name: string;
  parent: number;
  breakable: boolean;
  tags: string[];
  massFraction: number;
  /** Rest-pose model-space centre of mass and bounds. */
  com: V3;
  aabb: { min: V3; max: V3 };
  /** Current transform rest-model-space → world (double precision, column-major). */
  world: Float64Array;
  damage: number;
  visible: boolean;
  overridden: boolean;
}

interface Override { pos: Float64Array; q: Float64Array | null }

/**
 * One drawn aircraft. Visual-only state (canopy/door channels, overrides, damage, visibility) lives here;
 * everything else comes from the AircraftState returned by the provider.
 */
export class AircraftInstance {
  /** Animation channels not present in AircraftState (0 closed … 1 open). */
  canopyOpen = 0;
  doorOpen = 0;
  /** Draw the aircraft at all. */
  visible = true;
  /** Interior view: null = automatic (camera inside model.interiorVolume). */
  interiorOverride: boolean | null = null;
  /** True while the camera is inside the cockpit (after update). */
  interior = false;
  /** True while the camera is inside the passenger cabin volume (model.cabin; after update). */
  inCabin = false;
  /** Ambient darkness 0 (day) … 1 (night) from the sun elevation / sky light: cabin light mood. */
  night = 0;
  /** Effect emission (smoke, vapour, contrails …). */
  effects = true;
  /** Seaplane hull wetness 0..1 and waterline height (model y) – see AircraftModel.wetHull. */
  wetness = 0;
  wetLineY = -1e4;
  /** LOD chosen in the last prepare (−1 = lights only / culled). */
  lod = 0;
  pixelRadius = 0;

  readonly parts: PartDef[];
  /** Model-space animated part matrices. */
  readonly anim: M4[];
  /** Rest-model-space → world (doubles). */
  readonly world: M4[];
  readonly damage: Float32Array;
  readonly userVisible: Float32Array;
  private readonly overrides: (Override | null)[];
  private overrideCount = 0;
  private pilotVisible = true;
  readonly ctx: AnimContext;
  state: AircraftState | null = null;
  /** Packed GPU uniforms. */
  readonly bones = new Float32Array(MAX_BONES * 12);
  readonly partFx = new Float32Array(MAX_BONES * 2);
  private readonly visEff: Float32Array;
  private pose = new Float64Array(16);
  private tmp = new Float64Array(16);
  private tmp2 = new Float64Array(16);
  private preparedFrame = -1;
  /** Rel-space centre (float) of the last prepare and cull radius. */
  readonly relCenter = new Float64Array(3);
  cullRadius = 0;
  // effects state
  private prevCompression = [0, 0, 0];
  private prevRunning = false;
  private startSmoke = 0;
  private emitters: Emitter[] = [];
  private exhaustEmitters: Emitter[] = [];
  private sprayEmitters: Emitter[] = [];
  private damageEmitters = new Map<number, [Emitter, Emitter]>();
  private vortex: RibbonTrail[] = [];
  private contrails: RibbonTrail[] = [];
  private flapVapour: Emitter[] = [];
  /** Landing / taxi / nav / strobe / beacon lights in the deferred lighting pass (registered until dispose()). */
  readonly lightRig: ExteriorLightRig;

  constructor(readonly model: AircraftModel, readonly gpu: GpuModel, readonly provider: StateProvider, private readonly particles: ParticleSystem) {
    const n = model.parts.length;
    this.parts = model.parts;
    this.anim = model.parts.map(() => mIdentity());
    this.world = model.parts.map(() => mIdentity());
    this.damage = new Float32Array(n);
    this.userVisible = new Float32Array(n).fill(1);
    this.visEff = new Float32Array(n);
    this.overrides = new Array(n).fill(null);
    const nProps = model.anchors.props.length;
    this.ctx = { state: null as unknown as AircraftState, time: 0, dt: 0, propAngle: new Array(nProps).fill(0), propBlur: new Array(nProps).fill(0), canopyOpen: 0, doorOpen: 0, interior: false, smooth: {} };
    const A = model.anchors;
    this.exhaustEmitters = A.exhausts.map(() => new Emitter(particles, { style: 'whiteSmoke', rate: 40, spread: 0.05, jitter: 0.6, inherit: 1 }));
    this.sprayEmitters = A.wheels.map(() => new Emitter(particles, { style: 'waterSpray', rate: 60, spread: 0.3, velocity: [0, 2.5, 0], jitter: 1.5, inherit: 0.4 }));
    this.flapVapour = A.flapEdges.map(() => new Emitter(particles, { style: 'vapour', rate: 60, spread: 0.08, inherit: 0.95 }));
    this.vortex = A.wingtips.map(() => new RibbonTrail(RIBBON_STYLES.wingtipVortex, 96));
    this.contrails = A.contrails.map(() => new RibbonTrail(RIBBON_STYLES.contrail, 256));
    this.lightRig = new ExteriorLightRig(model);
  }

  /** Host view for the light rig: in the cockpit or the cabin the shadowless point lights would light the interior. */
  private get lightHost() {
    return { world: this.world, effectiveVisibility: this.visEff, damage: this.damage, visible: this.visible, interior: this.interior || this.inCabin };
  }
  /** Interior glass mode (canopy / windows drawn as thin transparent layer): cockpit or cabin. */
  get glassInterior() { return this.interior || this.inCabin; }

  /** Release per-instance resources registered outside the renderer (local lights). */
  dispose() { this.lightRig.dispose(); }

  // ---------------------------------------------------------------- public API
  partIndex(name: string): number {
    const i = this.parts.findIndex((p) => p.name === name);
    if (i < 0) throw new Error(`aircraft ${this.model.id}: unknown part ${name}`);
    return i;
  }
  /**
   * Detach a part (and its children without their own override) from the aircraft pose: the part's
   * rest-model frame is placed at world position `worldPos` with orientation `quat` (body → world), and its
   * own animation is kept. Start from the aircraft's current position/orientation for a seamless break,
   * then integrate it as a rigid body about `getParts()[i].com`. quat = null keeps the aircraft orientation.
   * worldPos = null removes the override.
   */
  setPartOverride(name: string | number, worldPos: ArrayLike<number> | null, quat: ArrayLike<number> | null) {
    const i = typeof name === 'number' ? name : this.partIndex(name);
    const had = this.overrides[i] !== null;
    if (!worldPos) { this.overrides[i] = null; if (had) this.overrideCount--; return; }
    const o = this.overrides[i] ?? { pos: new Float64Array(3), q: null };
    o.pos[0] = worldPos[0]; o.pos[1] = worldPos[1]; o.pos[2] = worldPos[2];
    if (quat) { o.q = o.q ?? new Float64Array(4); o.q[0] = quat[0]; o.q[1] = quat[1]; o.q[2] = quat[2]; o.q[3] = quat[3]; } else o.q = null;
    if (!had) this.overrideCount++;
    this.overrides[i] = o;
  }
  /** Parts are driven individually (crash debris): shadows must be cast by the full, part-aware geometry. */
  get hasOverrides(): boolean { return this.overrideCount > 0; }
  clearOverrides() { this.overrides.fill(null); this.overrideCount = 0; }
  /** Per-part damage 0..1 (soot/scorch + vertex dents; > 0.65 glowing embers, smoke/fire emission). */
  setPartDamage(name: string | number, d: number) { this.damage[typeof name === 'number' ? name : this.partIndex(name)] = Math.min(1, Math.max(0, d)); }
  /** Hide/show a part (children follow). */
  setPartVisible(name: string | number, v: boolean) { this.userVisible[typeof name === 'number' ? name : this.partIndex(name)] = v ? 1 : 0; }
  setPilotVisible(v: boolean) { this.pilotVisible = v; }
  /** Reset damage, visibility and overrides (e.g. after a respawn). */
  repair() { this.damage.fill(0); this.userVisible.fill(1); this.clearOverrides(); this.damageEmitters.clear(); }

  getParts(): PartInfo[] {
    return this.parts.map((p, i) => ({
      index: i, name: p.name, parent: p.parent, breakable: !!p.breakable, tags: p.tags ?? [], massFraction: p.massFraction ?? 0,
      com: p.com ?? p.pivot, aabb: p.aabb ?? { min: p.pivot, max: p.pivot }, world: Float64Array.from(this.world[i]),
      damage: this.damage[i], visible: this.visEff[i] > 0, overridden: this.overrides[i] !== null,
    }));
  }
  /** World position of a model-space point attached to a part (after the last update). */
  partPoint(part: number, p: ArrayLike<number>, out: Float64Array = new Float64Array(3)) { return xfP(this.world[part], p, out) as Float64Array; }

  // ---------------------------------------------------------------- update (animation + effects)
  update(frame: FrameState) {
    const s = this.provider() ?? null;
    this.state = s;
    if (!s) { this.lightRig.off(); return; }
    const dt = frame.dt, ctx = this.ctx, m = this.model;
    ctx.state = s; ctx.dt = dt; ctx.time += dt;
    ctx.canopyOpen = this.canopyOpen; ctx.doorOpen = this.doorOpen;
    m.anchors.props.forEach((pa, k) => {
      const rpm = s.propRpm || 0;
      ctx.propAngle[k] = (ctx.propAngle[k] + pa.rotation * rpm * (Math.PI / 30) * dt) % (Math.PI * 200);
      ctx.propBlur[k] = seq(rpm, 140, 650);
    });
    // interior detection: camera in the cockpit ellipsoid (model space)
    poseMatrix(this.pose, s.orientation, s.position[0], s.position[1], s.position[2]);
    const cam = frame.camera.position;
    const R = this.pose;
    const dx = cam[0] - R[12], dy = cam[1] - R[13], dz = cam[2] - R[14];
    const lx = R[0] * dx + R[1] * dy + R[2] * dz, ly = R[4] * dx + R[5] * dy + R[6] * dz, lz = R[8] * dx + R[9] * dy + R[10] * dz;
    const iv = m.interiorVolume;
    const e = ((lx - iv.center[0]) / iv.radii[0]) ** 2 + ((ly - iv.center[1]) / iv.radii[1]) ** 2 + ((lz - iv.center[2]) / iv.radii[2]) ** 2;
    this.interior = this.interiorOverride ?? (e < 1 && this.overrideCount === 0);
    ctx.interior = this.interior;
    const cab = m.cabin;
    this.inCabin = !!cab && this.overrideCount === 0 && lz > cab.zMin && lz < cab.zMax && ly > cab.floorY - 0.3 && Math.hypot(lx, ly - cab.centreY) < cab.radius + 0.05;
    ctx.inCabin = this.inCabin;
    const env = frame.env;
    this.night = env?.sunDir ? nightFactor(Math.asin(Math.max(-1, Math.min(1, env.sunDir[1]))), env.ambientSky ?? null) : 0;
    ctx.night = this.night;
    m.update?.(ctx);
    evaluateParts(this.parts, ctx, this.anim, this.tmp);
    this.computeWorld();
    this.computeVisibility(lx, ly, lz);
    this.updateWetness(s, dt);
    this.lightRig.update(this.lightHost, s, frame.time);
    if (this.effects && dt > 0) this.emitEffects(frame, s);
  }

  private updateWetness(s: AircraftState, dt: number) {
    const wh = this.model.wetHull;
    if (!wh) return;
    const imm = Math.min(1, Math.max(0, s.floatImmersion ?? 0));
    if (s.onWater) {
      const y = wh.keelY + 0.04 + wh.maxDraft * imm;
      // waterline follows the draft quickly; once wet the line only creeps down slowly (water runs off)
      this.wetLineY = this.wetness > 0.05 ? Math.max(y, this.wetLineY - dt * 0.02) : y;
      this.wetness = Math.min(1, this.wetness + dt * 2);
    } else {
      this.wetness = Math.max(0, this.wetness - dt / 90);
      if (this.wetness <= 0) this.wetLineY = -1e4;
    }
  }

  private computeWorld() {
    const n = this.parts.length;
    const owner = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const p = this.parts[i];
      owner[i] = this.overrides[i] ? i : p.parent >= 0 ? owner[p.parent] : -1;
      const o = owner[i] >= 0 ? this.overrides[owner[i]]! : null;
      if (o) {
        const q = o.q ?? this.state!.orientation;
        poseMatrix(this.tmp2, q, o.pos[0], o.pos[1], o.pos[2]);
        mMul(this.world[i], this.tmp2, this.anim[i]);
      } else mMul(this.world[i], this.pose, this.anim[i]);
    }
  }

  private computeVisibility(lx: number, ly: number, lz: number) {
    const s = this.state!, ctx = this.ctx;
    const hidePilots = !this.pilotVisible || s.occupied === false;
    // in the cockpit: hide the occupant of the seat nearest to the camera
    let hideSeat: number[] = [];
    if (this.interior) {
      let best = Infinity;
      for (const seat of this.model.walk.seats) {
        const d = (seat.eye[0] - lx) ** 2 + (seat.eye[1] - ly) ** 2 + (seat.eye[2] - lz) ** 2;
        if (d < best) { best = d; hideSeat = seat.pilotParts; }
      }
    }
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i];
      let v = this.userVisible[i] * (p.parent >= 0 ? (this.visEff[p.parent] > 0 ? 1 : 0) : 1);
      if (v > 0 && p.visibility) v *= Math.min(1, Math.max(0, p.visibility(ctx)));
      if (hidePilots && p.tags?.includes('pilot')) v = 0;
      if (hideSeat.includes(i)) v = 0;
      this.visEff[i] = v;
    }
  }

  private emitEffects(frame: FrameState, s: AircraftState) {
    const dt = frame.dt, A = this.model.anchors, P = this.particles;
    const vel = s.velocity;
    const p = new Float64Array(3);
    const live = !s.crashed;
    // touchdown tyre smoke
    A.wheels.forEach((w, k) => {
      const c = s.gearCompression[k] ?? 0;
      const prev = this.prevCompression[k];
      this.prevCompression[k] = c;
      if (!live || this.visEff[w.part] <= 0) return;
      if (!s.onWater && prev < 0.02 && c > 0.04 && s.groundSpeed > 15) {
        this.partPoint(w.part, w.contact, p);
        const n = Math.round(6 + Math.min(14, (s.groundSpeed - 15) * 0.5));
        for (let i = 0; i < n; i++) P.emit('tyreSmoke', [p[0] + (Math.random() - 0.5) * 0.3, p[1] + 0.1, p[2] + (Math.random() - 0.5) * 0.3], [vel[0] * 0.35 + (Math.random() - 0.5) * 2, 0.8 + Math.random(), vel[2] * 0.35 + (Math.random() - 0.5) * 2]);
      }
      // water spray from wheels / floats
      const spray = s.onWater ? seq(s.groundSpeed, 2, 12) * (0.4 + 0.6 * (s.floatImmersion ?? 0.5)) : 0;
      this.partPoint(w.part, w.contact, p);
      this.sprayEmitters[k].update(dt, p, vel, spray);
    });
    // engine start smoke from the exhausts
    if (s.engineRunning && !this.prevRunning) this.startSmoke = 1;
    this.prevRunning = s.engineRunning;
    this.startSmoke = Math.max(0, this.startSmoke - dt / 6);
    A.exhausts.forEach((ex, k) => {
      xfP(this.world[ex.part], ex.position, p);
      const dir = xfD(this.world[ex.part], ex.direction, [0, 0, 0]);
      this.exhaustEmitters[k].spec.velocity = [dir[0] * 6, dir[1] * 6, dir[2] * 6];
      const k1 = ex.kind === 'jet' ? 0 : this.startSmoke * this.startSmoke + (s.engineRunning && s.engineN < 0.3 ? 0.08 : 0);
      this.exhaustEmitters[k].update(dt, p, vel, live ? k1 : 0);
    });
    // wingtip vortices / flap vapour under load in humid air
    const g = Math.abs(s.gForce[1]);
    const humid = 0.35 + 0.65 * (frame.env.precipitation > 0 ? 1 : Math.min(1, frame.env.cloudCoverage + frame.env.wetness));
    const vortexK = live ? seq(g, 2.4, 5) * seq(s.ias, 45, 80) * humid : 0;
    A.wingtips.forEach((w, k) => { this.partPoint(w.part, w.position, p); this.vortex[k].update(dt, p, this.overrides[w.part] ? 0 : vortexK); });
    const vapK = live ? seq(s.flaps, 0.2, 0.6) * seq(g, 1.6, 3.5) * seq(s.ias, 40, 70) * humid : 0;
    A.flapEdges.forEach((f, k) => { this.partPoint(f.part, f.position, p); this.flapVapour[k].update(dt, p, vel, vapK); });
    // contrails at altitude
    const conK = live && s.engineRunning ? seq(s.altitude, 7600, 9200) : 0;
    A.contrails.forEach((c, k) => { this.partPoint(c.part, c.position, p); this.contrails[k].update(dt, p, conK); });
    // damaged parts smoke / burn (up to 4 worst parts)
    const worst = [...this.damage].map((d, i) => [d, i]).filter(([d]) => d > 0.3).sort((a, b) => b[0] - a[0]).slice(0, 4);
    for (const [d, i] of worst) {
      let em = this.damageEmitters.get(i);
      if (!em) { em = [new Emitter(P, { style: 'blackSmoke', rate: 10, spread: 0.4, velocity: [0, 1.5, 0], jitter: 0.6, inherit: 0.3 }), new Emitter(P, { style: 'fire', rate: 35, spread: 0.35, velocity: [0, 1, 0], jitter: 0.8, inherit: 0.6 })]; this.damageEmitters.set(i, em); }
      const pp = this.parts[i];
      this.partPoint(i, pp.com ?? pp.pivot, p);
      const pv = this.overrides[i] ? [0, 0, 0] : vel;
      em[0].update(dt, p, pv, seq(d, 0.3, 0.7));
      em[1].update(dt, p, pv, seq(d, 0.6, 0.95));
    }
  }

  // ---------------------------------------------------------------- per-frame GPU preparation
  /** Bone matrices in camera-relative space + LOD selection. Idempotent per frame. */
  prepare(frame: FrameState) {
    if (this.preparedFrame === frame.frameIndex || !this.state) return;
    this.preparedFrame = frame.frameIndex;
    const cam = frame.camera.position, n = this.parts.length, B = this.bones, F = this.partFx;
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < n; i++) {
      const W = this.world[i], o = i * 12;
      const tx = W[12] - cam[0], ty = W[13] - cam[1], tz = W[14] - cam[2];
      const v = this.visEff[i];
      if (v <= 0) { B.fill(0, o, o + 12); }
      else {
        B[o] = W[0]; B[o + 1] = W[4]; B[o + 2] = W[8]; B[o + 3] = tx;
        B[o + 4] = W[1]; B[o + 5] = W[5]; B[o + 6] = W[9]; B[o + 7] = ty;
        B[o + 8] = W[2]; B[o + 9] = W[6]; B[o + 10] = W[10]; B[o + 11] = tz;
      }
      F[i * 2] = v >= 1 ? 0 : 1 - v;
      F[i * 2 + 1] = this.damage[i];
    }
    // bounding sphere: aircraft origin, or all part origins when pieces are detached
    const R0 = this.pose;
    cx = R0[12] - cam[0]; cy = R0[13] - cam[1]; cz = R0[14] - cam[2];
    let rad = this.model.radius;
    if (this.overrideCount) {
      for (let i = 0; i < n; i++) {
        const W = this.world[i];
        const d = Math.hypot(W[12] - R0[12], W[13] - R0[13], W[14] - R0[14]) + this.model.radius;
        if (d > rad) rad = d;
      }
    }
    this.relCenter[0] = cx; this.relCenter[1] = cy; this.relCenter[2] = cz;
    this.cullRadius = rad;
    const dist = Math.max(0.01, Math.hypot(cx, cy, cz));
    const cam_ = frame.camera;
    this.pixelRadius = (this.model.radius * frame.height) / (2 * Math.tan(cam_.fovY / 2) * dist);
    const lods = this.gpu.lods;
    this.lod = -1;
    if (this.visible && (this.pixelRadius >= this.model.lightsOnlyPixels || this.glassInterior)) {
      this.lod = lods.length - 1;
      for (let k = 0; k < lods.length; k++) if (this.pixelRadius >= lods[k].minPixels) { this.lod = k; break; }
      if (this.glassInterior) this.lod = 0;
    }
  }

  get effectiveVisibility() { return this.visEff; }
  get ribbons(): RibbonTrail[] { return [...this.vortex, ...this.contrails]; }
  get poseMatrix() { return this.pose; }
}

// ---------------------------------------------------------------- renderer
const LIGHT_FLOATS = 8;
/** Fraction of a nav light's intensity visible outside its sector (lens glow). */
export const NAV_LENS_GLOW = 0.07;
const MAX_SPRITES = 512;

/** Draws aircraft instances. Owned by AircraftVisualSystem; usable standalone. */
export class AircraftRenderer {
  private progG: Program;
  private progGlassG: Program;
  private progGlassT: Program;
  private progShadow: Program;
  private progSprite: Program;
  private progProp: Program;
  private progBeam: Program;
  private progFlame: Program;
  private spriteMesh: Mesh;
  private spriteData = new Float32Array(MAX_SPRITES * LIGHT_FLOATS);
  private disc: Mesh;
  private cone: Mesh;
  private flame: Mesh;
  private interiorView: boolean | null = null;
  /** Exterior canopy glass: 'gbuffer' (MAT_GLASS, opaque) or 'transparent' (see-through fresnel layer). */
  exteriorGlass: 'gbuffer' | 'transparent' = 'gbuffer';
  private m32 = new Float32Array(16);
  private shadowViewProj = new Float32Array(16);

  constructor(readonly gl: GL) {
    const o = (label: string) => ({ defines: DEFINES, label });
    this.progG = new Program(gl, AIRCRAFT_VS, AIRCRAFT_FS, o('aircraft-gbuffer'));
    this.progGlassG = new Program(gl, AIRCRAFT_VS, GLASS_GBUFFER_FS, o('aircraft-glass-gbuffer'));
    this.progGlassT = new Program(gl, AIRCRAFT_VS, GLASS_TRANSPARENT_FS, o('aircraft-glass-transparent'));
    this.progShadow = new Program(gl, SHADOW_VS, SHADOW_FS, o('aircraft-shadow'));
    this.progSprite = new Program(gl, SPRITE_VS, SPRITE_FS, o('aircraft-lights'));
    this.progProp = new Program(gl, EFFECT_VS, PROP_FS, o('aircraft-prop'));
    this.progBeam = new Program(gl, EFFECT_VS, BEAM_FS, o('aircraft-beam'));
    this.progFlame = new Program(gl, EFFECT_VS, FLAME_FS, o('aircraft-flame'));
    this.spriteMesh = new Mesh(gl, [
      { data: new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), attribs: [{ loc: 0, size: 2 }] },
      { data: this.spriteData.byteLength, stride: LIGHT_FLOATS * 4, attribs: [{ loc: 4, size: 4, offset: 0, divisor: 1 }, { loc: 5, size: 4, offset: 16, divisor: 1 }] },
    ], new Uint16Array([0, 1, 2, 0, 2, 3]));
    this.disc = makeDisc(gl, 64, 8);
    this.cone = makeTaperedTube(gl, 32, 12, 0, 1);
    this.flame = makeTaperedTube(gl, 24, 24, 1, 0.4);
  }

  /** Force the interior (cockpit) glass mode on/off for the instance the camera is in; null = automatic. */
  setInteriorView(v: boolean | null) { this.interiorView = v; }
  get interiorViewSetting() { return this.interiorView; }

  // ---------------------------------------------------------------- draw helpers
  private bindInstance(p: Program, inst: AircraftInstance) {
    p.setFloatArray('u_bones', inst.bones, 4);
    p.setFloatArray('u_partFx', inst.partFx, 4);
  }
  private bindLivery(p: Program, g: GpuModel, s: AircraftState | null, wet: AircraftInstance | null = null) {
    const lv = g.model.livery;
    p.setFloatArray('u_paint', g.paint.data, 4).set1i('u_paintCount', Math.min(g.paint.count, MAX_PAINT));
    p.setFloatArray('u_decal', g.decals.data, 4).set1i('u_decalCount', Math.min(g.decals.count, MAX_DECALS));
    p.setFloatArray('u_stain', g.stains.data, 4).set1i('u_stainCount', Math.min(g.stains.count, MAX_STAINS));
    p.setFloatArray('u_occ', g.occluders.data, 4).set1i('u_occCount', Math.min(g.occluders.count, MAX_OCCLUDERS));
    const pl = lv.panelLines;
    p.set4f('u_panel', pl.spacingU, pl.spacingV, pl.width, pl.strength);
    const lightsOn = s ? (lightSwitchedOn('nav', s) ? 1 : 0) : 1;
    p.set4f('u_misc2', pl.rivetSpacing, lv.weathering, lightsOn, Math.min(1, Math.max(0, lv.clearcoat ?? 0.5)));
    const wh = g.model.wetHull;
    p.set4f('u_misc3', Math.min(1, Math.max(0, pl.variation ?? 0.5)), wet ? wet.wetLineY : -1e4, wh && wet ? wet.wetness : 0, wh ? wh.group : -100);
    const cab = g.model.cabin;
    if (cab) {
      // cabin light mood: bright boarding / day light, dimmed warm light at night; dark after a crash
      const n = wet ? wet.night : 0, dead = !!s?.crashed;
      const lamp = dead ? 0 : dayNight(PHOTOMETRY.cabinLampDay, PHOTOMETRY.cabinLampNight, n);
      const fill = dead ? 0 : dayNight(PHOTOMETRY.cabinDay, PHOTOMETRY.cabinNight, n);
      const warm = Math.min(1, Math.max(0, (cab.warmth ?? 0.55) * (0.6 + 0.6 * n)));
      p.set4f('u_cabin', cab.zMin, cab.zMax, cab.floorY, lamp);
      p.set4f('u_cabin2', cab.centreY, cab.radius, warm, fill);
    } else { p.set4f('u_cabin', 0, 0, 0, 0); p.set4f('u_cabin2', 0, 0, 0, 0); }
    const win = cab?.windows;
    if (win) {
      p.set4f('u_cabWin', win.first, win.pitch, win.count, win.corner);
      p.set4f('u_cabWin2', win.halfW, win.y0, win.y1, wet?.inCabin ? 1 : 0);
      p.set4f('u_cabWin3', win.skip[0] ?? -1e4, win.skip[1] ?? -1e4, win.skipR, 0);
    } else p.set4f('u_cabWin', 0, 1, 0, 0);
    p.setTex('u_decalTex', 0, g.atlas);
  }

  private isInterior(inst: AircraftInstance) { return this.interiorView ?? inst.glassInterior; }

  renderShadow(frame: FrameState, cascade: ShadowCascade, instances: AircraftInstance[]) {
    const gl = this.gl;
    let first = true;
    for (const inst of instances) {
      inst.prepare(frame);
      if (inst.lod < 0 || !inst.state) continue;
      const c = inst.relCenter;
      if (Math.hypot(c[0], c[1], c[2]) > cascade.radius + inst.cullRadius) continue;
      if (first) { this.progShadow.use(); this.shadowViewProj.set(cascade.viewProj); this.progShadow.setMat4('u_shadowViewProj', this.shadowViewProj); first = false; }
      this.bindInstance(this.progShadow, inst);
      // outside: a cheaper LOD casts the shadow; inside the cockpit the full LOD so the canopy frame / sill shadows
      // line up with the visible geometry. Canopy glass is transparent and never casts a shadow.
      const lod = inst.gpu.lods[this.isInterior(inst) || inst.hasOverrides ? 0 : Math.min(inst.gpu.lods.length - 1, Math.max(inst.lod, 1))];
      lod.mesh.draw();
    }
    void gl;
  }

  renderGBuffer(frame: FrameState, instances: AircraftInstance[]) {
    const planes = frame.camera.planes;
    for (const inst of instances) {
      inst.prepare(frame);
      if (inst.lod < 0 || !inst.state) continue;
      const c = inst.relCenter;
      if (!sphereInFrustum(planes, c[0], c[1], c[2], inst.cullRadius)) continue;
      const lod = inst.gpu.lods[inst.lod];
      const p = this.progG.use();
      this.bindInstance(p, inst);
      this.bindLivery(p, inst.gpu, inst.state, inst);
      lod.mesh.draw();
      if (lod.glass && !this.isInterior(inst) && this.exteriorGlass === 'gbuffer') {
        const q = this.progGlassG.use();
        this.bindInstance(q, inst);
        lod.glass.draw();
      }
    }
  }

  renderTransparent(frame: FrameState, instances: AircraftInstance[], particles: ParticleSystem | null) {
    const gl = this.gl;
    const cull = gl.isEnabled(gl.CULL_FACE);
    // ribbons and particles first (farther away on average), then aircraft-attached effects
    for (const inst of instances) for (const r of inst.ribbons) r.render(frame);
    particles?.render(frame);
    gl.disable(gl.CULL_FACE);
    let nSprites = 0;
    for (const inst of instances) {
      inst.prepare(frame);
      if (!inst.state || !inst.visible) continue;
      if (inst.lod >= 0) {
        this.drawBeams(frame, inst);
        this.drawFlames(frame, inst);
        this.drawProps(frame, inst);
      }
      nSprites = this.collectLights(frame, inst, nSprites);
    }
    if (nSprites) {
      this.spriteMesh.updateBuffer(1, this.spriteData.subarray(0, nSprites * LIGHT_FLOATS));
      this.progSprite.use();
      this.spriteMesh.draw(nSprites);
    }
    // canopy glass seen from inside (or exterior transparent mode) – closest surface, drawn last
    for (const inst of instances) {
      if (inst.lod < 0 || !inst.state) continue;
      const lod = inst.gpu.lods[inst.lod];
      if (!lod.glass) continue;
      if (!this.isInterior(inst) && this.exteriorGlass === 'gbuffer') continue;
      const p = this.progGlassT.use();
      this.bindInstance(p, inst);
      lod.glass.draw();
    }
    if (cull) gl.enable(gl.CULL_FACE);
  }

  // ---------------------------------------------------------------- effects
  /** u_model = bone(part) × local(model space) → rel, as Float32. */
  private setModel(p: Program, inst: AircraftInstance, part: number, local: M4) {
    const W = inst.world[part], cam = this.camPos;
    const out = this.tmpM;
    mMul(out, W, local);
    const m = this.m32;
    for (let i = 0; i < 16; i++) m[i] = out[i];
    m[12] = out[12] - cam[0]; m[13] = out[13] - cam[1]; m[14] = out[14] - cam[2];
    p.setMat4('u_model', m);
  }
  private tmpM = new Float64Array(16);
  private local = new Float64Array(16);
  private camPos: ArrayLike<number> = [0, 0, 0];

  /** local frame: origin o, columns x/y/z (model space, already scaled). */
  private frameMatrix(o: ArrayLike<number>, x: ArrayLike<number>, y: ArrayLike<number>, z: ArrayLike<number>) {
    const L = this.local;
    L[0] = x[0]; L[1] = x[1]; L[2] = x[2]; L[3] = 0;
    L[4] = y[0]; L[5] = y[1]; L[6] = y[2]; L[7] = 0;
    L[8] = z[0]; L[9] = z[1]; L[10] = z[2]; L[11] = 0;
    L[12] = o[0]; L[13] = o[1]; L[14] = o[2]; L[15] = 1;
    return L;
  }

  private drawProps(frame: FrameState, inst: AircraftInstance) {
    const s = inst.state!, ctx = inst.ctx;
    this.camPos = frame.camera.position;
    inst.model.anchors.props.forEach((pa, k) => {
      const blur = ctx.propBlur[k];
      if (blur <= 0.01) return;
      const holder = inst.parts[pa.hubPart].parent >= 0 ? inst.parts[pa.hubPart].parent : pa.hubPart;
      if (inst.effectiveVisibility[pa.hubPart] <= 0) return;
      const z = [-pa.axis[0], -pa.axis[1], -pa.axis[2]];
      let y = [0 - z[1] * z[0], 1 - z[1] * z[1], 0 - z[1] * z[2]];
      const yl = Math.hypot(y[0], y[1], y[2]) || 1; y = [y[0] / yl, y[1] / yl, y[2] / yl];
      const x = [y[1] * z[2] - y[2] * z[1], y[2] * z[0] - y[0] * z[2], y[0] * z[1] - y[1] * z[0]];
      const r = pa.radius;
      const L = this.frameMatrix(pa.center, [x[0] * r, x[1] * r, x[2] * r], [y[0] * r, y[1] * r, y[2] * r], z);
      const p = this.progProp.use();
      this.setModel(p, inst, holder, L);
      const rpm = s.propRpm || 0;
      // motion blur: angle swept during a half-frame exposure at the true blade angle of the frame (rpm-dependent:
      // idle shows blurred blade sectors, cruise an even translucent disc); as a fraction of the blade period
      const smearRad = rpm * (Math.PI / 30) * Math.max(1 / 120, Math.min(1 / 30, (frame.dt || 1 / 60) * 0.5));
      const smear = Math.min(1, (smearRad * pa.blades) / (2 * Math.PI));
      p.set4f('u_prop', pa.blades, pa.rotation * (ctx.propAngle[k] - Math.PI / 2), blur * 0.75, pa.chord / r);
      p.set4f('u_prop2', pa.hubRadius / r, smear, -pa.rotation, 0);
      p.set3fv('u_bladeColor', pa.color);
      p.set3fv('u_tipColor', pa.tipColor);
      this.disc.draw();
    });
  }

  private drawBeams(frame: FrameState, inst: AircraftInstance) {
    const s = inst.state!;
    if (!lightSwitchedOn('landing', s)) return;
    this.camPos = frame.camera.position;
    const heavy = inst.model.lights.some((x) => Math.abs(x.position[0]) > 12);
    const dw = [0, 0, 0];
    for (const l of inst.model.lights) {
      if ((l.type !== 'landing' && l.type !== 'taxi') || !l.direction || !l.coneDeg || !l.coneLength) continue;
      if (inst.effectiveVisibility[l.part] <= 0 || inst.damage[l.part] > 0.6) continue;
      if (!lightSwitchedOn(l.type, s)) continue;
      // beam shell: out to where I / z² has dropped well below the spill of the cone (soft end)
      const len = Math.max(l.coneLength, l.type === 'landing' ? 90 : 40), rr = Math.tan((l.coneDeg * Math.PI) / 180) * len;
      const z = l.direction;
      const up = Math.abs(z[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      let x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]];
      const xl = Math.hypot(x[0], x[1], x[2]) || 1; x = [x[0] / xl, x[1] / xl, x[2] / xl];
      const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
      const L = this.frameMatrix(l.position, [x[0] * rr, x[1] * rr, x[2] * rr], [y[0] * rr, y[1] * rr, y[2] * rr], [z[0] * len, z[1] * len, z[2] * len]);
      const p = this.progBeam.use();
      this.setModel(p, inst, l.part, L);
      const I = spriteCandela(l, heavy).cd * CANDELA_TO_INTENSITY;
      p.set3f('u_beamColor', l.color[0] * I, l.color[1] * I, l.color[2] * I);
      p.set4f('u_beam2', Math.tan((l.coneDeg * Math.PI) / 180), len, 0.6, 0);
      xfD(inst.world[l.part], z, dw);
      const dl = Math.hypot(dw[0], dw[1], dw[2]) || 1;
      p.set3f('u_beamDir', dw[0] / dl, dw[1] / dl, dw[2] / dl);
      this.cone.draw();
    }
  }

  private drawFlames(frame: FrameState, inst: AircraftInstance) {
    const s = inst.state!;
    this.camPos = frame.camera.position;
    for (const ex of inst.model.anchors.exhausts) {
      if (ex.kind !== 'jet' || !s.engineRunning) continue;
      if (inst.effectiveVisibility[ex.part] <= 0) continue;
      const ab = s.afterburner;
      const dry = Math.max(0, s.throttle - 0.6) / 0.4;
      if (ab <= 0.01 && dry <= 0.05) continue;
      const len = (ex.length ?? ex.radius * 8) * (0.35 + 0.9 * ab);
      const z = ex.direction;
      const up = Math.abs(z[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      let x = [up[1] * z[2] - up[2] * z[1], up[2] * z[0] - up[0] * z[2], up[0] * z[1] - up[1] * z[0]];
      const xl = Math.hypot(x[0], x[1], x[2]) || 1; x = [x[0] / xl, x[1] / xl, x[2] / xl];
      const y = [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]];
      const p = this.progFlame.use();
      for (const [layer, rs, ls] of [[0, 1.0, 1.0], [0.5, 0.75, 0.8], [1, 0.45, 0.55]] as [number, number, number][]) {
        const r = ex.radius * rs, l = len * ls;
        const L = this.frameMatrix(ex.position, [x[0] * r, x[1] * r, x[2] * r], [y[0] * r, y[1] * r, y[2] * r], [z[0] * l, z[1] * l, z[2] * l]);
        this.setModel(p, inst, ex.part, L);
        p.set4f('u_flame', ab, dry, layer, frame.time);
        this.flame.draw();
      }
    }
  }

  private collectLights(frame: FrameState, inst: AircraftInstance, n: number): number {
    const s = inst.state!;
    const cam = frame.camera.position, t = frame.time;
    const pos = new Float64Array(3), dir = [0, 0, 0];
    const heavy = inst.model.lights.some((x) => Math.abs(x.position[0]) > 12);
    for (const l of inst.model.lights) {
      if (n >= MAX_SPRITES) break;
      if (!lightSwitchedOn(l.type, s) || inst.effectiveVisibility[l.part] <= 0 || inst.damage[l.part] > 0.6) continue;
      // same flash clock as the local lights (ExteriorLightRig): the ground flash is in sync with the lamp
      let k = lightPulse(l, t);
      if (k <= 0.002) continue;
      xfP(inst.world[l.part], l.position, pos);
      const rx = pos[0] - cam[0], ry = pos[1] - cam[1], rz = pos[2] - cam[2];
      const dist = Math.hypot(rx, ry, rz) || 1;
      if (l.direction) {
        xfD(inst.world[l.part], l.direction, dir);
        const cosA = -(dir[0] * rx + dir[1] * ry + dir[2] * rz) / dist;
        if (l.type === 'landing' || l.type === 'taxi') k *= spriteBeamFactor(l.type, cosA);
        else {
          const sec = ((l.sectorDeg ?? 180) * Math.PI) / 180;
          const inSector = seq(cosA, Math.cos(Math.min(Math.PI, sec + 0.09)), Math.cos(Math.max(0, sec - 0.09)));
          // position lights: the lens itself still glows faintly in its colour outside the beam sector
          k *= l.type === 'nav' ? NAV_LENS_GLOW + (1 - NAV_LENS_GLOW) * inSector : inSector;
        }
      }
      if (k <= 0.002) continue;
      // photometric sprite: luminous intensity (cd → engine units) and glare gain
      const ph = spriteCandela(l, heavy);
      const o = n * LIGHT_FLOATS, D = this.spriteData, I = ph.cd * CANDELA_TO_INTENSITY * k;
      D[o] = rx; D[o + 1] = ry; D[o + 2] = rz; D[o + 3] = l.size * 0.5;
      D[o + 4] = l.color[0] * I; D[o + 5] = l.color[1] * I; D[o + 6] = l.color[2] * I; D[o + 7] = ph.glare;
      n++;
    }
    return n;
  }

  dispose() {
    for (const p of [this.progG, this.progGlassG, this.progGlassT, this.progShadow, this.progSprite, this.progProp, this.progBeam, this.progFlame]) p.dispose();
    this.spriteMesh.dispose(); this.disc.dispose(); this.cone.dispose(); this.flame.dispose();
  }
}

// ---------------------------------------------------------------- effect meshes
/** Unit disc in local XY (polar grid, radius 1). */
function makeDisc(gl: GL, seg: number, rings: number): Mesh {
  const v: number[] = [], idx: number[] = [];
  for (let r = 0; r <= rings; r++) {
    const rad = r / rings;
    for (let s = 0; s <= seg; s++) { const a = (s / seg) * Math.PI * 2; v.push(Math.cos(a) * rad, Math.sin(a) * rad, 0); }
  }
  const W = seg + 1;
  for (let r = 0; r < rings; r++) for (let s = 0; s < seg; s++) { const a = r * W + s; idx.push(a, a + 1, a + W + 1, a, a + W + 1, a + W); }
  return new Mesh(gl, [{ data: new Float32Array(v), attribs: [{ loc: 0, size: 3 }] }], new Uint16Array(idx));
}
/** Open tube along local +Z (0..1) with radius r0 at z = 0 tapering linearly to r1 at z = 1. */
function makeTaperedTube(gl: GL, seg: number, rings: number, r0: number, r1: number): Mesh {
  const v: number[] = [], idx: number[] = [];
  for (let r = 0; r <= rings; r++) {
    const z = r / rings, rad = r0 + (r1 - r0) * z;
    for (let s = 0; s <= seg; s++) { const a = (s / seg) * Math.PI * 2; v.push(Math.cos(a) * rad, Math.sin(a) * rad, z); }
  }
  const W = seg + 1;
  for (let r = 0; r < rings; r++) for (let s = 0; s < seg; s++) { const a = r * W + s; idx.push(a, a + 1, a + W + 1, a, a + W + 1, a + W); }
  return new Mesh(gl, [{ data: new Float32Array(v), attribs: [{ loc: 0, size: 3 }] }], new Uint16Array(idx));
}

export { PARTICLE_STYLES };
