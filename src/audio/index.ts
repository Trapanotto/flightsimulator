// WebAudio system: procedural engines, airframe, ground, cockpit, ambience, character, crash and UI sounds.
import type { Engine } from '../engine/engine';
import type { FrameState, System } from '../engine/types';
import { qconj, qrotate, quat, v3 } from '../core/math';
import { PLAYER_SERVICE, type PlayerService } from '../sim/types';
import { BUS_NAMES, Mixer, type BusName } from './mixer';
import { distanceGain, dopplerFromVectors, insideFuselage, isInterior, propagationDelay, type CharMode, type Surface } from './mapping';
import { playShot, type ShotOpts } from './synth/shots';
import type { AudioFrame, Controller } from './types';
import { EnginesController } from './engines';
import { AirframeController } from './airframe';
import { GroundController } from './ground';
import { CockpitController } from './cockpit';
import { AmbienceController } from './ambience';
import { CharacterController } from './character';
import { CrashController } from './crash';
import { TrafficController } from './traffic';

export type { BusName } from './mixer';
export interface OneShotOpts extends ShotOpts { bus?: BusName }

const AC: typeof AudioContext | undefined = typeof window !== 'undefined' ? (window.AudioContext ?? (window as any).webkitAudioContext) : undefined;

export class AudioSystem implements System {
  readonly name = 'audio';
  /** 0..1 */
  masterVolume = 0.8;
  muted = false;
  /** Per-bus volumes 0..1(+). */
  readonly volumes: Record<BusName, number> = { engine: 1, wind: 1, cockpit: 1, world: 1, ui: 1 };

  private engine: Engine | null = null;
  private ctx: AudioContext | null = null;
  private mixer: Mixer | null = null;
  private controllers: Controller[] = [];
  private ground: GroundController | null = null;
  private crash: CrashController | null = null;
  private lastMaster = -1; private lastBus: Record<string, number> = {};
  private lastNow = 0; private clock = 0;
  private interior = 0;
  private camVel = v3(); private tmpA = v3(); private tmpB = v3(); private dop: [number, number] = [1, 0];
  private right = v3(); private fwd = v3(); private aft = v3();
  private hiddenSuspended = false; private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private errored = new Set<Controller>();
  private gestureHandler = () => { void this.resume(); };
  private visHandler = () => this.onVisibility();
  private frame: AudioFrame | null = null;
  private qc = quat(); private rel = v3(); private body = v3();

  init(engine: Engine) {
    this.engine = engine;
    engine.services.set('audio', this);
    if (typeof window !== 'undefined') {
      for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, this.gestureHandler, { passive: true });
      document.addEventListener('visibilitychange', this.visHandler);
    }
  }

  /** Create (lazily) and resume the AudioContext. Call from a user gesture; also done automatically on first input. */
  async resume(): Promise<void> {
    if (!AC) return;
    if (!this.ctx) {
      try {
        this.ctx = new AC({ latencyHint: 'interactive' });
        this.mixer = new Mixer(this.ctx);
        this.build();
      } catch (e) { console.warn('[audio] unavailable', e); this.ctx = null; this.mixer = null; return; }
    }
    if (this.ctx.state === 'suspended' && !document.hidden) { try { await this.ctx.resume(); } catch { /* needs gesture */ } }
  }

  private build() {
    const m = this.mixer!;
    const guard = <T extends Controller>(f: () => T): T | null => { try { return f(); } catch (e) { console.warn('[audio] controller failed', e); return null; } };
    const list: (Controller | null)[] = [
      guard(() => new EnginesController(m)), guard(() => new AirframeController(m)),
      (this.ground = guard(() => new GroundController(m))), guard(() => new CockpitController(m)),
      guard(() => new AmbienceController(m)), guard(() => new CharacterController(m)), guard(() => new TrafficController(m)), (this.crash = guard(() => new CrashController(m))),
    ];
    this.controllers = list.filter((c): c is Controller => !!c);
  }

  /** Fire a named one-shot (e.g. 'ui.click', 'ui.confirm', 'ui.back', 'click', 'switch', 'splash', ...). */
  playOneShot(name: string, opts: OneShotOpts = {}): void {
    if (!this.ctx || !this.mixer) { void this.resume(); if (!this.ctx) return; }
    if (this.ctx!.state !== 'running') return;
    const bus: BusName = opts.bus ?? (name.startsWith('ui.') ? 'ui' : 'world');
    let o = opts;
    if (opts.distance && opts.distance > 1) {
      o = { ...opts, volume: (opts.volume ?? 1) * distanceGain(opts.distance, 30), delay: (opts.delay ?? 0) + propagationDelay(opts.distance) };
    }
    playShot({ ctx: this.ctx!, dest: this.mixer!.bus(bus) }, name, o);
  }

  /** Hint the surface under the wheels (e.g. 'asphalt' | 'grass' | 'snow'); null = guess. */
  setSurface(s: Surface | null) { if (this.ground) this.ground.surfaceHint = s; }
  get running() { return this.ctx?.state === 'running'; }

  private onVisibility() {
    if (!this.ctx || !this.mixer) return;
    if (document.hidden) {
      this.mixer.setMaster(0, 0.1);
      this.suspendTimer = setTimeout(() => { if (document.hidden && this.ctx) { this.hiddenSuspended = true; void this.ctx.suspend(); } }, 400);
    } else {
      if (this.suspendTimer) { clearTimeout(this.suspendTimer); this.suspendTimer = null; }
      if (this.hiddenSuspended) { this.hiddenSuspended = false; void this.ctx.resume(); }
      this.lastMaster = -1;
    }
  }

  update(f: FrameState) {
    const ctx = this.ctx, mixer = this.mixer, engine = this.engine;
    if (!ctx || !mixer || !engine) return;
    if (ctx.state !== 'running' || document.hidden) return;
    const nowMs = performance.now();
    const dt = this.lastNow ? Math.min(0.1, (nowMs - this.lastNow) / 1000) : 0.016;
    this.lastNow = nowMs; this.clock += dt;

    // master / bus volumes
    const mv = this.muted ? 0 : Math.max(0, this.masterVolume);
    if (mv !== this.lastMaster) { mixer.setMaster(mv); this.lastMaster = mv; }
    for (const b of BUS_NAMES) if (this.lastBus[b] !== this.volumes[b]) { mixer.setBus(b, this.volumes[b]); this.lastBus[b] = this.volumes[b]; }
    mixer.setSim(engine.paused ? 0 : 1, engine.paused ? 0.06 : 0.15);

    // shared frame data
    const player = engine.services.get(PLAYER_SERVICE) as PlayerService | undefined;
    const s = player?.state ?? null;
    const camSys = engine.services.get('camera') as { mode?: string } | undefined;
    const chr = engine.services.get('character') as { mode?: CharMode; position?: ArrayLike<number> } | undefined;
    const charMode: CharMode = chr?.mode ?? 'aircraft';
    const cameraMode = camSys?.mode ?? 'chase';
    const cam = f.camera;
    let cabin = 0, cabinZ = 0;
    if (s && s.id === 'a320' && chr?.mode === 'onfoot' && chr.position) {
      const r = this.rel; r[0] = chr.position[0] - s.position[0]; r[1] = chr.position[1] - s.position[1]; r[2] = chr.position[2] - s.position[2];
      qconj(this.qc, s.orientation); qrotate(this.body, this.qc, r);
      if (insideFuselage(this.body[0], this.body[1], this.body[2])) { cabin = 1; cabinZ = this.body[2]; }
    }
    const intTarget = cabin > 0 || isInterior(cameraMode, !!s?.occupied, charMode) ? 1 : 0;
    this.interior += (intTarget - this.interior) * Math.min(1, dt * 6);

    if (f.dt > 0) {
      const inv = 1 / f.dt, vx = (cam.position[0] - cam.prevPosition[0]) * inv, vy = (cam.position[1] - cam.prevPosition[1]) * inv, vz = (cam.position[2] - cam.prevPosition[2]) * inv;
      if (Math.hypot(vx, vy, vz) < 900) {
        const k = Math.min(1, dt * 12);
        this.camVel[0] += (vx - this.camVel[0]) * k; this.camVel[1] += (vy - this.camVel[1]) * k; this.camVel[2] += (vz - this.camVel[2]) * k;
      }
    }
    qrotate(this.right, cam.orientation, [1, 0, 0]); qrotate(this.fwd, cam.orientation, [0, 0, -1]);
    let srcDist = 0, srcDopp = 1, cosAft = 0;
    if (s) {
      dopplerFromVectors(cam.position, this.camVel, s.position, s.velocity, this.dop);
      srcDopp = this.dop[0]; srcDist = this.dop[1];
      if (srcDist > 1) {
        qrotate(this.aft, s.orientation, [0, 0, 1]);
        cosAft = (this.aft[0] * (cam.position[0] - s.position[0]) + this.aft[1] * (cam.position[1] - s.position[1]) + this.aft[2] * (cam.position[2] - s.position[2])) / srcDist;
      }
    }
    const fr: AudioFrame = this.frame ?? (this.frame = {} as AudioFrame);
    fr.dt = dt; fr.time = this.clock; fr.engine = engine; fr.env = f.env; fr.s = s; fr.info = player?.info ?? null;
    fr.charMode = charMode; fr.cameraMode = cameraMode; fr.interior = this.interior;
    fr.camPos = cam.position; fr.camVel = this.camVel; fr.camRight = this.right; fr.camFwd = this.fwd;
    fr.cabin = cabin; fr.cabinZ = cabinZ; fr.srcDist = srcDist; fr.srcDopp = srcDopp; fr.srcCosAft = cosAft;
    fr.silenced = !!s?.crashed; fr.paused = engine.paused;

    for (const c of this.controllers) {
      if (this.errored.has(c)) continue;
      try { c.update(fr); } catch (e) { this.errored.add(c); console.warn('[audio] controller disabled after error', e); }
    }
  }

  dispose() {
    if (typeof window !== 'undefined') {
      for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.removeEventListener(ev, this.gestureHandler);
      document.removeEventListener('visibilitychange', this.visHandler);
    }
    for (const c of this.controllers) c.dispose();
    this.controllers = [];
    void this.ctx?.close(); this.ctx = null; this.mixer = null;
  }
}
