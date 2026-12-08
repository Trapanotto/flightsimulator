// Player camera: aircraft views (cockpit / chase / flyby / free) and character views (first / third person on
// foot, freefall, canopy flight, passenger seat) with 0.5 s blends between aircraft and character.
// Registered AFTER the flight sim and the character system so it sees their final state.
import { clamp, qfromAxisAngle, qfromHPR, qmul, qrotate, qslerp, quat, v3, v3addScaled, v3copy, v3len, v3sub, type Quat, type Vec3 } from '../core/math';
import type { Engine } from '../engine/engine';
import type { FrameState, System } from '../engine/types';
import { PLAYER_SERVICE, type PlayerService } from '../sim/types';
import type { FreeCamera } from '../dev/freecam';
import { WreckOrbit, type WreckPose } from './wreckOrbit';

export type CameraMode = 'cockpit' | 'chase' | 'flyby' | 'free';
export type CharacterView = 'first' | 'third';
const MODES: CameraMode[] = ['chase', 'cockpit', 'flyby', 'free'];
const BLEND_TIME = 0.5;
/** Free hull distance (m) behind the head below which the third-person camera switches to a shoulder / ego view. */
const NARROW = 1.2;

interface InputLike {
  on(action: string, cb: () => void): () => void;
  consumeLookDelta(): [number, number];
  consumeZoomDelta(): number;
  axis(name: string): number;
}

/** Subset of the character service the camera needs (src/character). */
interface CharacterLike {
  readonly mode: string;
  readonly activity: string;
  readonly inAircraft: boolean;
  readonly inCabin?: boolean;
  readonly eye: Vec3;
  readonly pelvis: Vec3;
  readonly heading: number;
  readonly viewHeading?: number;
  readonly bodyOrientation: Quat;
  setFirstPerson?(b: boolean): void;
  /** Free travel distance of a camera ray before it enters the player's aircraft hull. */
  cameraClearance?(origin: ArrayLike<number>, dir: ArrayLike<number>, maxD: number, margin?: number): number;
}

/** Subset of the destruction service (src/destruction). */
interface DestructionLike { readonly active: boolean; readonly debrisCenter: ArrayLike<number>; readonly debrisRadius: number }

/** Optional vegetation service (src/world/vegetation). */
interface VegetationLike { canopyHeightAt?(x: number, z: number): number; isForest?(x: number, z: number): boolean }
/** Assumed crown height (m) in a forest when only isForest is known: 19 m + the 9 m orbit clearance = 28 m above the ground. */
const FOREST_FALLBACK = 19;

interface Pose { pos: Vec3; q: Quat; fov: number; near: number }
const pose = (): Pose => ({ pos: v3(), q: quat(), fov: 60, near: 0.1 });

export class CameraSystem implements System {
  readonly name = 'camera';
  mode: CameraMode = 'chase';
  /** Chase orbit angles (rad) and distance in aircraft lengths. */
  orbitYaw = 0;
  orbitPitch = 0.22;
  distance = 2.6;
  /** Cockpit head look. */
  headYaw = 0;
  headPitch = 0;
  /** Apply the cockpit's default head pitch once its definition is available. */
  private wantDefaultPitch = false;
  fov = 60;
  /** Photo-mode roll around the view axis (rad). Applied after the pose blend; reset to 0 when leaving photo mode. */
  roll = 0;
  /** Character view: first / third person (toggle with the camera keys while outside the aircraft). */
  charView: CharacterView = 'third';
  /** World view yaw (heading, rad) and pitch on foot – the character walks relative to this yaw. */
  characterViewYaw = 0;
  characterViewPitch = -0.12;
  /** Third-person distance (m). */
  charDistance = 4;
  /** Look offsets relative to the body while skydiving / under canopy / seated as passenger. */
  private relYaw = 0;
  private relPitch = 0;
  private source: 'aircraft' | 'character' = 'aircraft';
  private blendT = 1;
  private readonly from = pose();
  private readonly to = pose();
  private smoothQ: Quat = quat();
  private first = true;
  private flybyPos = v3();
  private flybyValid = false;
  private tmp = v3();
  private tmp2 = v3();
  private q1 = quat();
  private q2 = quat();
  private input: InputLike | null = null;
  private openK = 0;
  private hullFirst = false;
  private lastMode: 0 | 1 | 2 = 0;
  private transT = 0;
  private lastValid = false;
  private readonly lastPos = v3();
  private readonly lastQ = quat();
  private camD = 4;
  private camDValid = false;
  private dtLast = 1 / 60;
  /** Wreck orbit camera after a crash (weighted blend with the normal aircraft view). */
  readonly wreck = new WreckOrbit();
  private readonly wreckPose: WreckPose = { pos: v3(), q: quat(), fov: 50, near: 0.5 };

  constructor(private freecam?: FreeCamera) {}

  init(engine: Engine) {
    this.input = (engine.services.get('input') as InputLike | undefined) ?? null;
    const set = (m: CameraMode) => () => this.setMode(m);
    this.input?.on('camera.cockpit', () => (this.source === 'character' ? this.setCharView('first') : this.setMode('cockpit')));
    this.input?.on('camera.chase', () => (this.source === 'character' ? this.setCharView('third') : this.setMode('chase')));
    this.input?.on('camera.flyby', set('flyby'));
    this.input?.on('camera.free', set('free'));
    this.input?.on('camera.next', () => {
      if (this.source === 'character' && this.mode !== 'free') this.setCharView(this.charView === 'first' ? 'third' : 'first');
      else this.setMode(MODES[(MODES.indexOf(this.mode) + 1) % MODES.length]);
    });
    engine.services.set('camera', this);
    this.setMode(this.mode);
  }

  setMode(m: CameraMode) {
    this.mode = m;
    this.flybyValid = false;
    this.headYaw = this.headPitch = 0;
    this.wantDefaultPitch = m === 'cockpit';
    if (this.freecam) this.freecam.enabled = m === 'free';
  }

  setCharView(v: CharacterView) {
    if (this.mode === 'free') this.setMode('chase');
    this.charView = v;
    this.relYaw = 0; this.relPitch = 0;
  }

  update(f: FrameState) {
    const player = f.engine.services.get(PLAYER_SERVICE) as PlayerService | undefined;
    const ch = f.engine.services.get('character') as CharacterLike | undefined;
    if (this.freecam) this.freecam.enabled = this.mode === 'free' || (!player && !ch);
    const outside = !!ch && !ch.inAircraft;
    const src = outside ? 'character' : 'aircraft';
    if (src !== this.source) {
      this.source = src;
      this.blendT = 0;
      this.camDValid = false;
      this.hullFirst = false; this.lastValid = false;
      if (src === 'character' && ch) {
        this.charView = this.mode === 'cockpit' ? 'first' : 'third';
        this.characterViewYaw = ch.viewHeading ?? ch.heading;
        this.characterViewPitch = -0.12;
        this.relYaw = 0; this.relPitch = 0;
      }
    }
    ch?.setFirstPerson?.(outside && this.mode !== 'free' && this.effectiveCharView(ch) === 'first' && ch.activity !== 'passenger');
    if (this.mode === 'free') return;
    if (!player && !ch) return;
    const cam = f.camera;
    const [dx, dy] = this.input?.consumeLookDelta() ?? [0, 0];
    const zoom = this.input?.consumeZoomDelta() ?? 0;
    const lx = this.input?.axis('look.x') ?? 0, ly = this.input?.axis('look.y') ?? 0;
    const realDt = Math.min(0.1, 1 / Math.max(5, f.engine.fps));
    this.dtLast = realDt;
    const lookX = dx + lx * 2 * realDt, lookY = dy + ly * 2 * realDt;

    if (src === 'aircraft' || !ch) {
      if (!player) return;
      this.updateAircraft(f, player, lookX, lookY, zoom, realDt, this.to);
      if (this.blendT < 1 && ch) this.updateCharacter(f, ch, 0, 0, 0, this.from);
    } else {
      this.updateCharacter(f, ch, lookX, lookY, zoom, this.to);
      if (this.blendT < 1 && player) this.updateAircraft(f, player, 0, 0, 0, realDt, this.from);
    }
    let k = 1;
    if (this.blendT < 1) {
      this.blendT = Math.min(1, this.blendT + realDt / BLEND_TIME);
      k = this.blendT * this.blendT * (3 - 2 * this.blendT);
    }
    const a = this.from, b = this.to;
    if (k >= 1) {
      v3copy(cam.position, b.pos); cam.orientation.set(b.q); this.fov = b.fov; cam.near = b.near;
    } else {
      for (let i = 0; i < 3; i++) cam.position[i] = a.pos[i] + (b.pos[i] - a.pos[i]) * k;
      qslerp(cam.orientation, a.q, b.q, k);
      this.fov = a.fov + (b.fov - a.fov) * k;
      cam.near = Math.min(a.near, b.near);
    }
    // photo mode: optional camera roll around the view axis (0 = off; orientation is rebuilt every frame)
    if (this.roll !== 0) { qfromAxisAngle(this.q1, [0, 0, 1], this.roll); qmul(cam.orientation, cam.orientation, this.q1); }
    cam.fovY = (this.fov * Math.PI) / 180;
  }

  private readonly wreckSurface = {
    terrain: null as FrameState['engine']['terrain'] | null,
    veg: null as VegetationLike | null,
    heightAt(x: number, z: number): number | null {
      const g = this.terrain?.heightAt(x, z);
      if (g == null) return null;
      const v = this.veg;
      if (!v) return g;
      // above the tree crowns: measured crown height when the vegetation service has it, else a forest stand (28 m clearance in total)
      if (typeof v.canopyHeightAt === 'function') return g + v.canopyHeightAt(x, z);
      if (typeof v.isForest === 'function' && v.isForest(x, z)) return g + FOREST_FALLBACK;
      return g;
    },
  };
  private wreckTerrain(f: FrameState) {
    const s = this.wreckSurface;
    s.terrain = f.engine.terrain; s.veg = (f.engine.services.get('vegetation') as VegetationLike | undefined) ?? null;
    return s;
  }

  /** After a crash: blend the aircraft view into an automatic, slowly orbiting wreck camera (40 m and more). */
  private applyWreck(f: FrameState, out: Pose, lookX: number, lookY: number, zoom: number, realDt: number) {
    const d = f.engine.services.get('destruction') as DestructionLike | undefined;
    const active = !!d?.active && this.mode !== 'free';
    if (!active && !this.wreck.engaged) return;
    const c = d ? d.debrisCenter : out.pos;
    const surf = this.wreckTerrain(f);
    if (active && this.mode !== 'cockpit') {
      // the normal chase camera (fade-in of the wreck orbit) must not sit inside a tree crown: stay 2 m above the crowns
      const top = surf.heightAt(out.pos[0], out.pos[2]);
      if (top != null && out.pos[1] < top + 2) out.pos[1] = top + 2;
    }
    const w = this.wreck.update(realDt, active, c, d?.debrisRadius ?? 6, surf, lookX, lookY, zoom, out.pos, this.wreckPose);
    if (w <= 0) return;
    const k = w * w * (3 - 2 * w);
    for (let i = 0; i < 3; i++) out.pos[i] += (this.wreckPose.pos[i] - out.pos[i]) * k;
    qslerp(out.q, out.q, this.wreckPose.q, k);
    out.fov += (this.wreckPose.fov - out.fov) * k;
    out.near += (this.wreckPose.near - out.near) * k;
    this.fov = out.fov;
  }

  private effectiveCharView(ch: CharacterLike): CharacterView {
    // inside a cabin the third-person camera would clip through the fuselage
    return ch.inCabin || ch.activity === 'passenger' || this.hullFirst ? 'first' : this.charView;
  }

  // ---------------------------------------------------------------- aircraft views (unchanged behaviour)
  private updateAircraft(f: FrameState, player: PlayerService, lookX: number, lookY: number, zoom: number, realDt: number, out: Pose) {
    if (this.wantDefaultPitch && this.mode === 'cockpit') {
      const def = (f.engine.services.get('cockpit') as { current?: { id?: string; defaultHeadPitch?: number } | null } | undefined)?.current;
      if (def) { this.headPitch = def.defaultHeadPitch ?? -0.1; this.wantDefaultPitch = false; }
    }
    const s = player.state, info = player.info;
    if (this.source === 'aircraft') f.engine.terrain?.setFocus?.(s.position[0], s.position[1], s.position[2]);
    let fov = this.fov;
    if (this.mode === 'cockpit') {
      this.headYaw = clamp(this.headYaw + lookX, -2.6, 2.6);
      this.headPitch = clamp(this.headPitch + lookY, -1.2, 1.3);
      fov = clamp(this.fov - zoom * 4, 25, 95);
      qrotate(this.tmp, s.orientation, info.eyePoint);
      // small g-induced head motion
      const g = s.gForce;
      this.tmp2[0] = -clamp(g[0], -3, 3) * 0.008; this.tmp2[1] = -clamp(g[1] - 1, -4, 8) * 0.006; this.tmp2[2] = clamp(g[2], -3, 3) * 0.008;
      qrotate(this.tmp2, s.orientation, this.tmp2);
      out.pos[0] = s.position[0] + this.tmp[0] + this.tmp2[0];
      out.pos[1] = s.position[1] + this.tmp[1] + this.tmp2[1];
      out.pos[2] = s.position[2] + this.tmp[2] + this.tmp2[2];
      qfromAxisAngle(this.q1, [0, 1, 0], -this.headYaw);
      qfromAxisAngle(this.q2, [1, 0, 0], this.headPitch);
      qmul(this.q1, this.q1, this.q2);
      qmul(out.q, s.orientation, this.q1);
      out.near = 0.05;
    } else if (this.mode === 'chase') {
      this.orbitYaw += lookX;
      this.orbitPitch = clamp(this.orbitPitch - lookY, -1.4, 1.4);
      this.distance = clamp(this.distance * (1 - zoom * 0.1), 0.9, 40);
      // follow heading (and a little of pitch/roll) with lag
      const target = qfromHPR(this.q1, s.heading, s.pitch * 0.5, s.roll * 0.25);
      if (this.first) { this.smoothQ.set(target); this.first = false; }
      qslerp(this.smoothQ, this.smoothQ, target, 1 - Math.exp(-realDt * 3.5));
      qfromAxisAngle(this.q1, [0, 1, 0], -this.orbitYaw);
      qfromAxisAngle(this.q2, [1, 0, 0], -this.orbitPitch);
      qmul(this.q1, this.q1, this.q2);
      qmul(out.q, this.smoothQ, this.q1);
      const d = this.distance * info.length;
      qrotate(this.tmp, out.q, [0, 0, d]);
      out.pos[0] = s.position[0] + this.tmp[0];
      out.pos[1] = s.position[1] + this.tmp[1] + info.height * 0.25;
      out.pos[2] = s.position[2] + this.tmp[2];
      out.near = 0.3;
      fov = 55;
    } else {
      // flyby: fixed point ahead of the flight path, tracking the aircraft
      const dist = this.flybyValid ? v3len(v3sub(this.tmp, this.flybyPos, s.position)) : Infinity;
      if (!this.flybyValid || dist > Math.max(600, s.tas * 9)) {
        const sp = Math.max(30, v3len(s.velocity));
        v3addScaled(this.flybyPos, s.position, s.velocity, (Math.max(250, sp * 4)) / sp);
        qrotate(this.tmp, s.orientation, [1, 0, 0]);
        v3addScaled(this.flybyPos, this.flybyPos, this.tmp, 25 + info.span);
        this.flybyPos[1] -= 6;
        this.flybyValid = true;
      }
      v3copy(out.pos, this.flybyPos);
      v3sub(this.tmp, s.position, out.pos);
      const hd = Math.atan2(this.tmp[0], -this.tmp[2]);
      const pt = Math.atan2(this.tmp[1], Math.hypot(this.tmp[0], this.tmp[2]));
      qfromHPR(out.q, hd, pt, 0);
      const dd = v3len(this.tmp);
      fov = clamp((Math.atan2(info.length * 3, dd) * 2 * 180) / Math.PI, 4, 55);
      out.near = 0.5;
    }
    // keep the camera above the terrain
    const g = f.engine.terrain?.heightAt(out.pos[0], out.pos[2]);
    if (g != null && this.mode !== 'cockpit' && out.pos[1] < g + 1.2) out.pos[1] = g + 1.2;
    out.fov = fov;
    if (this.source === 'aircraft') this.fov = fov;
    if (this.source === 'aircraft') this.applyWreck(f, out, lookX, lookY, zoom, realDt);
  }

  // ---------------------------------------------------------------- character views
  private updateCharacter(f: FrameState, ch: CharacterLike, lookX: number, lookY: number, zoom: number, out: Pose) {
    const view = this.effectiveCharView(ch);
    const m = ch.mode, act = ch.activity;
    const terrain = f.engine.terrain;
    if (act === 'passenger') {
      // seated look-around (body orientation = aircraft)
      this.relYaw = clamp(this.relYaw + lookX, -2.6, 2.6);
      this.relPitch = clamp(this.relPitch + lookY, -1.2, 1.3);
      v3copy(out.pos, ch.eye);
      qfromAxisAngle(this.q1, [0, 1, 0], -this.relYaw);
      qfromAxisAngle(this.q2, [1, 0, 0], this.relPitch);
      qmul(this.q1, this.q1, this.q2);
      qmul(out.q, ch.bodyOrientation, this.q1);
      out.near = 0.05; out.fov = 70;
      return;
    }
    if (m === 'freefall' || m === 'canopy') {
      this.relYaw = clamp(this.relYaw + lookX, -2.8, 2.8);
      this.relPitch = clamp(this.relPitch + lookY, -1.3, 1.3);
      if (view === 'first') {
        // freefall: looking down the body towards the horizon; canopy: forward with risers above
        const basePitch = m === 'freefall' ? -0.75 : -0.2;
        if (m === 'canopy') {
          qfromAxisAngle(this.q1, [0, 1, 0], -this.relYaw);
          qfromAxisAngle(this.q2, [1, 0, 0], basePitch + this.relPitch);
          qmul(this.q1, this.q1, this.q2);
          qmul(out.q, ch.bodyOrientation, this.q1);
        } else {
          qfromHPR(out.q, ch.heading + this.relYaw, clamp(basePitch + this.relPitch, -1.55, 1.2), 0);
        }
        v3copy(out.pos, ch.eye);
        out.near = 0.05; out.fov = 75;
      } else {
        const canopy = m === 'canopy';
        this.charDistance = clamp(this.charDistance * (1 - zoom * 0.1), 2, 40);
        // while the parachute opens (pilot chute, snivel, inflation) the canopy trails above / behind the jumper:
        // swing the camera out to the side and below it, eased in and out
        const opening = ch.activity === 'pilotChute' || ch.activity === 'inflating';
        this.openK += ((opening ? 1 : 0) - this.openK) * (1 - Math.exp(-this.dtLast * (opening ? 4 : 1.5)));
        const ok = this.openK;
        const dist = (canopy ? Math.max(9, this.charDistance * 2.4) : Math.max(5, this.charDistance * 1.6)) + ok * 6;
        const pitch = clamp((canopy ? -0.2 : -0.45) + this.relPitch + ok * 0.35, -1.4, 0.8);
        qfromHPR(out.q, ch.heading + this.relYaw + ok * 1.1, pitch, 0);
        qrotate(this.tmp, out.q, [0, 0, dist]);
        const pivotUp = (canopy ? 2.6 : 0.3) * (1 - ok) + ok * -0.6;
        out.pos[0] = ch.pelvis[0] + this.tmp[0];
        out.pos[1] = ch.pelvis[1] + pivotUp + this.tmp[1];
        out.pos[2] = ch.pelvis[2] + this.tmp[2];
        out.near = 0.2; out.fov = 62;
        const g = terrain?.heightAt(out.pos[0], out.pos[2]);
        if (g != null && out.pos[1] < g + 0.5) out.pos[1] = g + 0.5;
      }
      return;
    }
    // on foot / swimming / climbing: world-yaw view the character walks relative to
    this.characterViewYaw += lookX;
    this.characterViewPitch = clamp(this.characterViewPitch + lookY, -1.45, 1.4);
    this.charDistance = clamp(this.charDistance * (1 - zoom * 0.1), 1.5, 15);
    const px = ch.pelvis[0], py = ch.pelvis[1] + 0.65, pz = ch.pelvis[2];
    let mode: 0 | 1 | 2 = view === 'first' ? 2 : 0;
    let shoulderOk = false;
    if (view === 'third' || this.hullFirst) {
      // tight spot (stair landing, door sill, between hull and wing): a camera behind the head would sit inside the hull
      qfromHPR(this.q1, this.characterViewYaw, this.characterViewPitch - 0.15, 0);
      qrotate(this.tmp, this.q1, [0, 0, 1]);
      this.tmp2[0] = px; this.tmp2[1] = py; this.tmp2[2] = pz;
      const hullD = ch.cameraClearance ? ch.cameraClearance(this.tmp2, this.tmp, this.charDistance) : Infinity;
      if (this.hullFirst && hullD >= 1.6) this.hullFirst = false;
      if (!this.hullFirst && hullD < NARROW) {
        shoulderOk = this.shoulder(ch, terrain, px, py, pz, out);
        if (!shoulderOk) this.hullFirst = true;
      }
      if (this.hullFirst) mode = 2; else if (shoulderOk) mode = 1;
    }
    if (mode === 2) {
      v3copy(out.pos, ch.eye);
      qfromHPR(out.q, this.characterViewYaw, this.characterViewPitch, 0);
      out.near = ch.inCabin ? 0.03 : 0.05; out.fov = 72;
      this.smoothTransition(mode, out);
      return;
    }
    if (mode === 1) { this.smoothTransition(mode, out); return; }
    qfromHPR(out.q, this.characterViewYaw, this.characterViewPitch - 0.15, 0);
    qrotate(this.tmp, out.q, [0, 0, 1]);
    // terrain collision: pull the camera in where the ground rises between the head and the camera
    let d = this.charDistance;
    if (terrain) {
      for (let i = 1; i <= 8; i++) {
        const t = (i / 8) * d;
        const h = terrain.heightAt(px + this.tmp[0] * t, pz + this.tmp[2] * t);
        if (h != null && h + 0.3 > py + this.tmp[1] * t) { d = Math.max(0.4, t * 0.85); break; }
      }
    }
    // aircraft hull collision: pull the camera in before it enters the fuselage / wing
    if (ch.cameraClearance) {
      this.tmp2[0] = px; this.tmp2[1] = py; this.tmp2[2] = pz;
      d = Math.max(0.5, Math.min(d, ch.cameraClearance(this.tmp2, this.tmp, d)));
    }
    // collision limits are hard (never inside geometry); coming back out is a slow, soft zoom instead of a pop
    if (!this.camDValid || d <= this.camD) { this.camD = d; this.camDValid = true; }
    else this.camD += (d - this.camD) * (1 - Math.exp(-this.dtLast * 2.5));
    d = this.camD;
    out.pos[0] = px + this.tmp[0] * d;
    out.pos[1] = py + this.tmp[1] * d;
    out.pos[2] = pz + this.tmp[2] * d;
    const g = terrain?.heightAt(out.pos[0], out.pos[2]);
    if (g != null && out.pos[1] < g + 0.3) out.pos[1] = g + 0.3;
    out.near = 0.1; out.fov = 60;
    this.smoothTransition(0, out);
  }

  /** Shoulder camera on the side away from the hull: 2.2-3 m out, ~0.6 m above the head, tilted slightly down. */
  private shoulder(ch: CharacterLike, terrain: FrameState['engine']['terrain'], px: number, py: number, pz: number, out: Pose): boolean {
    const hx = px, hy = py + 0.15, hz = pz;
    const L = 2.6, UP = 0.6;
    const offs = [0.8, -0.8, 1.57, -1.57, 2.4, -2.4, Math.PI];
    for (const off of offs) {
      const yaw = this.characterViewYaw + off;
      const dx = -Math.sin(yaw) * L, dz = Math.cos(yaw) * L;
      const len = Math.hypot(dx, UP, dz);
      this.tmp2[0] = hx; this.tmp2[1] = hy; this.tmp2[2] = hz;
      this.tmp[0] = dx / len; this.tmp[1] = UP / len; this.tmp[2] = dz / len;
      if (ch.cameraClearance && ch.cameraClearance(this.tmp2, this.tmp, len + 0.2, 0.12) < len + 0.19) continue;
      const cx = hx + dx, cy = hy + UP, cz = hz + dz;
      const g = terrain?.heightAt(cx, cz);
      if (g != null && cy < g + 0.6) continue;
      out.pos[0] = cx; out.pos[1] = cy; out.pos[2] = cz;
      const lx = hx - cx, lz = hz - cz, ly = hy - 0.1 - cy;
      qfromHPR(out.q, Math.atan2(lx, -lz), Math.atan2(ly, Math.hypot(lx, lz)), 0);
      out.near = 0.1; out.fov = 62;
      return true;
    }
    return false;
  }

  /** Blend into / out of the shoulder and ego views instead of popping. */
  private smoothTransition(mode: 0 | 1 | 2, out: Pose) {
    if (mode !== this.lastMode) { this.transT = 0.6; this.lastMode = mode; }
    if (this.transT > 0 && this.lastValid) {
      this.transT -= this.dtLast;
      const k = 1 - Math.exp(-this.dtLast * 9);
      for (let i = 0; i < 3; i++) out.pos[i] = this.lastPos[i] + (out.pos[i] - this.lastPos[i]) * k;
      qslerp(out.q, this.lastQ, out.q, k);
    }
    v3copy(this.lastPos, out.pos); this.lastQ.set(out.q); this.lastValid = true;
  }
}
