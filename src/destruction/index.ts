// DestructionSystem: aircraft break-up on crash (player + optionally tracked AI aircraft).
//
//   engine.add(new DestructionSystem());          // after FlightSimSystem and AircraftVisualSystem
//   const d = engine.services.get('destruction') as DestructionSystem;
//   d.onCrash((e) => ui.showRestartPrompt());     // "Neustart"
//   d.active / d.settled / d.debrisCenter / d.debrisRadius  → camera framing
//
// Watches PLAYER_SERVICE: on the frame `state.crash` becomes non-null it plans the fracture
// (fracture.ts), splits the aircraft into rigid bodies (breakup.ts, own 120 Hz solver in rigid.ts),
// drives the instance's part overrides, scatters shards (shards.ts) and runs fire/smoke/dust/water
// effects (effects.ts). Graded damage (gear collapse, prop strike, wingtip strike) detaches parts
// while the aircraft keeps flying. A reset (crash cleared / teleport / damage cleared) repairs everything.
import type { Engine } from '../engine/engine';
import type { Environment, FrameState, ShadowCascade, System, TerrainQuery } from '../engine/types';
import { PLAYER_SERVICE, type AircraftInfo, type AircraftState, type CrashInfo, type PlayerService } from '../sim/types';
import type { ParticleStyle, EmitOptions } from '../aircraft/render/particles';
import { Wreck, type BreakableInstance, type DamageFlags, type WreckBody } from './breakup';
import { CrashEffects, type ParticleSink } from './effects';
import type { CrashClass } from './fracture';
import { DebrisSolver, type Ground } from './rigid';
import { ShardField } from './shards';

export { Wreck, type BreakableInstance, type WreckBody } from './breakup';
export { DebrisSolver, Body, type Ground } from './rigid';
export { planCrash, planMidAir, partStrength, type FracturePlan, type PartLike, type CrashClass } from './fracture';
export { ShardField } from './shards';
export { CrashEffects, FX_STYLES } from './effects';

export const DESTRUCTION_SERVICE = 'destruction';

export interface CrashEvent {
  crash: CrashInfo;
  crashClass: CrashClass;
  /** Effective impact speed (m/s). */
  severity: number;
  player: boolean;
  midAir: boolean;
  wreck: Wreck;
}

/** Ground adapter over engine.terrain (+ water zones from water crashes when the terrain has no isWater). */
export class TerrainGround implements Ground {
  terrain: TerrainQuery | null = null;
  private zones: number[] = [];
  height(x: number, z: number) { return this.terrain?.heightAt(x, z) ?? null; }
  normal(x: number, z: number, out: Float64Array) { return !!this.terrain?.normalAt?.(x, z, out); }
  water(x: number, z: number): number | null {
    const t = this.terrain;
    if (t?.isWater) return t.isWater(x, z) ? t.heightAt(x, z) : null;
    const Z = this.zones;
    for (let i = 0; i < Z.length; i += 4) {
      const dx = x - Z[i], dz = z - Z[i + 1];
      if (dx * dx + dz * dz < Z[i + 3] * Z[i + 3]) return Z[i + 2];
    }
    return null;
  }
  addWaterZone(x: number, z: number, level: number, radius: number) { if (this.zones.length < 64) this.zones.push(x, z, level, radius); }
  clearZones() { this.zones.length = 0; }
}

interface Tracked {
  inst: BreakableInstance;
  provider: () => AircraftState | null | undefined;
  wreck: Wreck;
  player: boolean;
  mass: number;
  lastCrash: CrashInfo | null;
  midAirCrash: CrashInfo | null;
  readonly lastPos: Float64Array;
  hasPos: boolean;
  readonly dmgPrev: boolean[];
  gTimer: number;
}

interface VisualService {
  player: BreakableInstance | null;
  particles: ParticleSink;
}

type PlayerExt = PlayerService & { damage?: DamageFlags; model?: { mass?: number } };

export class DestructionSystem implements System {
  readonly name = 'destruction';
  /** Slow motion for the first 2.5 s of a violent player crash (applies to this system's simulation only). */
  slowMotion = true;
  /** Wings fail in flight when |g| exceeds the aircraft limits by `midAirFactor` at speed. */
  midAirBreakup = true;
  midAirFactor = 1.8;
  /** Current time scale of the debris simulation and the value recommended to the engine/camera. */
  timeScale = 1;
  recommendedTimeScale = 1;
  /** Player wreck exists (crash happened and not yet reset). */
  active = false;
  /** All player debris has come to rest. */
  settled = false;
  /** Mass-weighted centre of the player's debris (world) and radius enclosing the pieces. */
  readonly debrisCenter = new Float64Array(3);
  debrisRadius = 0;
  /** Position of the largest piece of the player's wreck. */
  readonly mainWreckPosition = new Float64Array(3);
  /** Last crash classification and severity (player). */
  crashClass: CrashClass | null = null;
  severity = 0;

  readonly ground = new TerrainGround();
  readonly solver = new DebrisSolver(128, this.ground);
  readonly shards = new ShardField(this.ground);
  readonly effects = new CrashEffects(null, this.ground);
  private readonly tracked: Tracked[] = [];
  private readonly wrecks: Wreck[] = [];
  private engine: Engine | null = null;
  private env: Environment | null = null;
  private readonly listeners: ((e: CrashEvent) => void)[] = [];
  private slowT = 0;
  private playerEntry: Tracked | null = null;
  private readonly listener = {
    onCrash: (w: Wreck) => {
      if (this.env) this.effects.onCrash(w, this.env);
    },
    onImpact: (w: Wreck, wb: WreckBody, speed: number) => {
      if (this.env) this.effects.onImpact(w, wb, speed, this.env);
    },
    spawnShards: (w: Wreck, n: number, p: ArrayLike<number>, v: ArrayLike<number>, spread: number, hot: number, normal: ArrayLike<number>) => {
      this.shards.spawn(n, p, v, spread, hot, normal, w.palette, Math.max(0.5, Math.sqrt(w.size / 10)), w.rng);
    },
  };

  init(engine: Engine) {
    this.engine = engine;
    engine.services.set(DESTRUCTION_SERVICE, this);
  }

  /** Subscribe to crash starts (player and tracked aircraft). Returns an unsubscribe function. */
  onCrash(cb: (e: CrashEvent) => void): () => void {
    this.listeners.push(cb);
    return () => { const i = this.listeners.indexOf(cb); if (i >= 0) this.listeners.splice(i, 1); };
  }

  /** Track another aircraft instance (AI): it breaks up when its state reports a crash. */
  track(inst: BreakableInstance, provider: () => AircraftState | null | undefined, massKg = 0): Wreck {
    const e = this.makeEntry(inst, provider, massKg, false);
    return e.wreck;
  }
  untrack(inst: BreakableInstance) {
    const i = this.tracked.findIndex((t) => t.inst === inst);
    if (i < 0) return;
    this.removeEntry(this.tracked[i]);
  }

  /** Remove all debris and repair every tracked aircraft. */
  clear() {
    for (const t of this.tracked) this.resetEntry(t);
    this.solver.clear();
    this.shards.clear();
    this.effects.clear();
    this.ground.clearZones();
    this.timeScale = this.recommendedTimeScale = 1;
    this.slowT = 0;
  }

  private makeEntry(inst: BreakableInstance, provider: () => AircraftState | null | undefined, mass: number, player: boolean): Tracked {
    const wreck = new Wreck(inst, this.solver, mass || 3000, this.listener);
    if (!mass) wreck.mass = estimateMass(wreck.size);
    const e: Tracked = { inst, provider, wreck, player, mass, lastCrash: null, midAirCrash: null, lastPos: new Float64Array(3), hasPos: false, dmgPrev: [false, false, false, false, false, false], gTimer: 0 };
    this.tracked.push(e);
    this.wrecks.push(wreck);
    return e;
  }
  private lastResetCount = -1;
  /** Remove everything that belongs to the player's previous wreck (debris, shards, fires, smoke column, light, particles). */
  resetPlayerWorld() {
    if (this.playerEntry) this.resetEntry(this.playerEntry);
    this.shards.clear();
    this.effects.clear();
    this.ground.clearZones();
    (this.effects.particles as { clear?(): void } | null)?.clear?.();
    this.timeScale = this.recommendedTimeScale = 1;
    this.slowT = 0;
    this.active = false; this.settled = false; this.debrisRadius = 0;
  }
  private removeEntry(e: Tracked) {
    this.resetEntry(e);
    const i = this.tracked.indexOf(e);
    if (i >= 0) this.tracked.splice(i, 1);
    const j = this.wrecks.indexOf(e.wreck);
    if (j >= 0) this.wrecks.splice(j, 1);
    if (e === this.playerEntry) this.playerEntry = null;
  }
  private resetEntry(e: Tracked) {
    e.wreck.dispose();
    e.lastCrash = null;
    e.midAirCrash = null;
    e.gTimer = 0;
    e.dmgPrev.fill(false);
    if (e.player) {
      this.effects.clear();
      this.shards.clear();
      this.ground.clearZones();
      this.timeScale = this.recommendedTimeScale = 1;
      this.slowT = 0;
      this.crashClass = null;
      this.severity = 0;
    }
  }

  // ---------------------------------------------------------------- frame
  update(frame: FrameState) {
    const engine = frame.engine;
    this.env = frame.env;
    this.ground.terrain = engine.terrain;
    const vis = engine.services.get('aircraft-visual') as VisualService | undefined;
    if (vis && this.effects.particles !== vis.particles) this.effects.particles = vis.particles;
    const ps = engine.services.get(PLAYER_SERVICE) as PlayerExt | undefined;
    // follow the player's instance
    const inst = vis?.player ?? null;
    if (this.playerEntry && this.playerEntry.inst !== inst) { this.removeEntry(this.playerEntry); }
    if (!this.playerEntry && inst && ps) {
      this.playerEntry = this.makeEntry(inst, () => (engine.services.get(PLAYER_SERVICE) as PlayerService | undefined)?.state, 0, true);
    }
    this.effects.setCamera(frame.camera.position);
    // every player reset / restart removes the old wreck, its fire, smoke, particles and lights at once
    const rc = ps?.resetCount;
    if (rc !== undefined && rc !== this.lastResetCount) {
      if (this.lastResetCount !== -1) this.resetPlayerWorld();
      this.lastResetCount = rc;
    }
    const dt = frame.dt;
    if (dt <= 0) return;
    for (let k = 0; k < this.tracked.length; k++) {
      const e = this.tracked[k];
      this.watch(e, dt, frame.time, e.player ? ps : undefined);
    }
    // slow motion (own simulation only)
    if (this.slowT > 0) { this.slowT -= dt; this.timeScale = 0.35; }
    else this.timeScale = Math.min(1, this.timeScale + dt * 1.3);
    this.recommendedTimeScale = this.timeScale;
    this.step(dt * this.timeScale, frame.env);
    this.updatePlayerInfo(ps?.state ?? null);
  }

  /** Advance debris, shards and effects by (scaled) dt. Public for tests / tools. */
  step(sdt: number, env: Environment) {
    this.env = env;
    if (this.solver.activeCount > 0) this.solver.advance(sdt, { wind: env.wind });
    for (const w of this.wrecks) if (w.crashed || w.broken) w.update(sdt);
    this.shards.update(sdt);
    this.effects.update(sdt, this.wrecks, env);
    for (const b of this.solver.bodies) { if (b.active) { b.impact = 0; b.slide = 0; } }
  }

  private watch(e: Tracked, dt: number, time: number, ps: PlayerExt | undefined) {
    const s = e.provider();
    if (!s) return;
    const crash = s.crash;
    const w = e.wreck;
    if (w.crashed && crash !== e.lastCrash) this.resetEntry(e);
    if (!w.crashed) {
      // teleport / reset without a crash → repair detached parts
      const p = s.position;
      if (e.hasPos) {
        const jump = Math.hypot(p[0] - e.lastPos[0], p[1] - e.lastPos[1], p[2] - e.lastPos[2]);
        const v = Math.hypot(s.velocity[0], s.velocity[1], s.velocity[2]);
        if (jump > Math.max(150, v * dt * 4 + 50) && w.broken) this.resetEntry(e);
      }
      e.lastPos[0] = p[0]; e.lastPos[1] = p[1]; e.lastPos[2] = p[2]; e.hasPos = true;
      // graded damage
      const d = ps?.damage;
      if (d && !crash) {
        const flags = e.dmgPrev;
        let any = false, anyPrev = false;
        for (let i = 0; i < 6; i++) anyPrev ||= flags[i];
        for (let i = 0; i < 3; i++) {
          const g = !!d.gearCollapsed[i];
          if (g && !flags[i]) w.gradedEvent('gear', s, i);
          flags[i] = g; any ||= g;
        }
        if (d.propStrike && !flags[3]) w.gradedEvent('prop', s);
        flags[3] = d.propStrike; any ||= d.propStrike;
        if (d.wingtipStrikeL && !flags[4]) w.gradedEvent('tipL', s);
        flags[4] = d.wingtipStrikeL; any ||= d.wingtipStrikeL;
        if (d.wingtipStrikeR && !flags[5]) w.gradedEvent('tipR', s);
        flags[5] = d.wingtipStrikeR; any ||= d.wingtipStrikeR;
        if (anyPrev && !any) { this.resetEntry(e); }
      }
      // overstress break-up in flight
      if (e.player && this.midAirBreakup && !crash && ps && !s.onGround && s.agl > 30) {
        const info: AircraftInfo | undefined = ps.info;
        const gy = s.gForce[1];
        const maxG = (info?.maxG ?? 7) * this.midAirFactor, minG = (info?.minG ?? -3) * this.midAirFactor;
        if (gy > maxG || gy < minG) e.gTimer += dt; else e.gTimer = Math.max(0, e.gTimer - dt * 2);
        if (e.gTimer > 0.12) {
          const info2: CrashInfo = {
            time, point: [p[0], p[1], p[2]], normal: [0, 1, 0],
            velocity: [s.velocity[0], s.velocity[1], s.velocity[2]], angularVelocity: [s.angularVelocity[0], s.angularVelocity[1], s.angularVelocity[2]],
            normalSpeed: 0, water: false, fuel: s.fuel,
          };
          // the airframe has failed: hand it over to the debris simulation (flight model freezes on `crashed`)
          s.crashed = true;
          s.crash = info2;
          e.midAirCrash = info2;
        }
      }
    }
    const c2 = s.crash;
    if (c2 && !w.crashed) {
      e.lastCrash = c2;
      if (e.player) {
        const m = ps?.model?.mass;
        if (m && m > 0) w.mass = m;
      } else if (e.mass > 0) w.mass = e.mass;
      if (c2.water && !this.ground.terrain?.isWater) this.ground.addWaterZone(c2.point[0], c2.point[2], c2.point[1], 4000);
      const midAir = c2 === e.midAirCrash;
      w.start(c2, s, midAir);
      if (e.player) {
        this.crashClass = w.crashClass;
        this.severity = w.severity;
        if (this.slowMotion && (w.severity > 45 || midAir)) this.slowT = 2.5;
      }
      const ev: CrashEvent = { crash: c2, crashClass: w.crashClass, severity: w.severity, player: e.player, midAir, wreck: w };
      for (const cb of this.listeners.slice()) { try { cb(ev); } catch (err) { console.error(err); } }
    }
  }

  private updatePlayerInfo(s: AircraftState | null) {
    const e = this.playerEntry;
    const w = e?.wreck;
    this.active = !!w && w.crashed;
    if (!w || !w.crashed) {
      this.settled = false;
      if (s) { this.debrisCenter[0] = s.position[0]; this.debrisCenter[1] = s.position[1]; this.debrisCenter[2] = s.position[2]; this.mainWreckPosition.set(this.debrisCenter); }
      this.debrisRadius = w?.size ? w.size * 0.5 : 6;
      return;
    }
    this.settled = w.settled;
    let m = 0, cx = 0, cy = 0, cz = 0;
    for (const wb of w.bodies) {
      const b = wb.body;
      if (!b || b.sunk || wb.ghost) continue;
      m += wb.mass; cx += b.x[0] * wb.mass; cy += b.x[1] * wb.mass; cz += b.x[2] * wb.mass;
    }
    if (m > 0) { this.debrisCenter[0] = cx / m; this.debrisCenter[1] = cy / m; this.debrisCenter[2] = cz / m; }
    let r = 0;
    for (const wb of w.bodies) {
      const b = wb.body;
      if (!b || b.sunk || wb.ghost) continue;
      r = Math.max(r, Math.hypot(b.x[0] - this.debrisCenter[0], b.x[1] - this.debrisCenter[1], b.x[2] - this.debrisCenter[2]) + wb.size * 0.5);
    }
    this.debrisRadius = Math.max(r, 3);
    const main = w.main?.body;
    if (main) { this.mainWreckPosition[0] = main.x[0]; this.mainWreckPosition[1] = main.x[1]; this.mainWreckPosition[2] = main.x[2]; }
  }

  renderShadow(frame: FrameState, cascade: ShadowCascade) { this.shards.renderShadow(frame, cascade); }
  renderGBuffer(frame: FrameState) { this.shards.renderGBuffer(frame); }
  renderTransparent(frame: FrameState) { this.effects.renderTransparent(frame); }

  dispose() {
    for (const t of [...this.tracked]) this.removeEntry(t);
    this.shards.dispose();
    this.effects.dispose();
  }
}

/** Rough mass (kg) from the largest dimension when the flight model does not expose one. */
export function estimateMass(size: number) { return Math.max(300, 2.2 * size * size * size); }

// keep type-only imports referenced for isolatedModules
export type { ParticleStyle, EmitOptions };
