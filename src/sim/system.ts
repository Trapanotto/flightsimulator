import { wgs84ToWorld } from '../core/geo';
import type { Engine } from '../engine/engine';
import type { FrameState, System } from '../engine/types';
import { AirModel, createSurfaceSample, HeightSurface, type SurfaceQuery, type SurfaceSample } from './env';
import { FlightModel, type DamageState } from './model';
import { airStartConfig, resetTrimmed } from './trim';
import { AIRCRAFT_INFO } from './aircraft';
import { defaultControls, PLAYER_SERVICE, type AircraftId, type AircraftInfo, type AircraftState, type ControlInput, type PlayerService } from './types';

/** Surface query that follows engine.terrain (which may appear after init). */
class EngineSurface implements SurfaceQuery {
  private hs = new HeightSurface({ heightAt: () => null });
  constructor(private owner: { engine: Engine | null }) {}
  sample(x: number, z: number, out: SurfaceSample, wantNormal: boolean): boolean {
    const t = this.owner.engine?.terrain;
    if (!t) return false;
    this.hs.src = t;
    return this.hs.sample(x, z, out, wantNormal);
  }
}

const PROBES: ReadonlyArray<readonly [number, number]> = [[0, 0], [15, 0], [-15, 0], [0, 15], [0, -15]];
/** max height change (m) between two frames that still counts as stable */
const STABLE_TOL = 0.2;
/** seconds of unchanged surface data needed (terrain idle / still loading) */
const STABLE_FAST = 0.75;
const STABLE_SLOW = 2.0;
const MIN_WAIT = 0.25;
/** give up waiting for stable data (place on what is known) / for any data at all (air start), seconds */
const PLACE_TIMEOUT = 12;
const NO_DATA_TIMEOUT = 30;
/** a terrain that still reports pending requests/decodes delays the release for at most this long (s) */
const BUSY_CAP = 6;

interface PendingPlacement {
  pos: [number, number, number];
  heading: number;
  speed: number;
  age: number;
  stable: number;
  probes: Float64Array;
  water: Uint8Array;
  sawData: boolean;
}

/**
 * Player aircraft: owns the ControlInput (the input system mutates it), steps the flight
 * model with the engine's weather + terrain and publishes itself as PLAYER_SERVICE.
 * It never moves the camera.
 */
export class FlightSimSystem implements System, PlayerService {
  readonly name = 'flightsim';
  readonly controls: ControlInput = defaultControls();
  readonly model = new FlightModel('pc21');
  readonly air = new AirModel();
  engine: Engine | null = null;
  private readonly surface = new EngineSurface(this);

  constructor() {
    // Start: PC-21 trimmed at 150 m/s, 3200 m AMSL (≈3000 m above Interlaken), heading 160°.
    // on-ground starts over water for aircraft that cannot float → trimmed air start
    this.model.airStartHook = (position, heading, tas) => { resetTrimmed(this.model, { position, heading, tas, ...airStartConfig(this.model, tas) }, this.controls); };
    const p = wgs84ToWorld(7.86, 46.7, 3200);
    this.reset({ position: p, heading: (160 * Math.PI) / 180, speed: 150, onGround: false, aircraft: 'pc21' });
  }

  get state(): AircraftState { return this.model.state; }
  get info(): AircraftInfo { return AIRCRAFT_INFO[this.model.id]; }
  /** Graded damage short of a crash (gear collapse, prop strike, wingtip strikes, sinking). */
  get damage(): DamageState { return this.model.damage; }

  init(engine: Engine) {
    this.engine = engine;
    engine.services.set(PLAYER_SERVICE, this);
  }

  update(frame: FrameState) {
    if (frame.dt <= 0) return;
    const terrain = this.engine?.terrain ?? null;
    this.air.setWeather(frame.env, terrain ? this.surface : null);
    if (this.pending) {
      this.updatePending(frame.dt, terrain);
      return;
    }
    this.model.step(frame.dt, this.controls, this.air, terrain ? this.surface : null);
    const p = this.model.state.position;
    terrain?.setFocus?.(p[0], p[1], p[2]);
  }

  /** Number of reset() calls so far: UI / destruction close old crash screens when it changes. */
  resetCount = 0;
  /** True while a ground / water start waits for the surface below the aircraft (aircraft frozen, crash-immune). */
  get placementPending(): boolean { return this.pending !== null; }

  private pending: PendingPlacement | null = null;

  reset(opts: { position: ArrayLike<number>; heading: number; speed: number; onGround: boolean; aircraft?: AircraftId }) {
    const m = this.model;
    this.resetCount++;
    this.pending = null;
    this.air.reset();
    if (opts.aircraft && opts.aircraft !== m.id) m.setAircraft(opts.aircraft);
    m.state.fuel = m.def.fuelDefault;
    m.updateMass();
    m.state.occupied = true;
    const c = this.controls;
    // nothing of the previous scene survives (crash, damage, autopilot, surface history)
    m.resetTransient();
    c.autopilot = false;
    if (opts.onGround) {
      Object.assign(c, defaultControls());
      c.throttle = 0; c.parkingBrake = opts.speed <= 0; c.flaps = 0; c.gearDown = true;
      m.fcs.trimElev = m.fcs.trimAil = m.fcs.trimRud = 0;
      this.pending = {
        pos: [opts.position[0], opts.position[1], opts.position[2]], heading: opts.heading, speed: opts.speed,
        age: 0, stable: 0, probes: new Float64Array(PROBES.length).fill(NaN), water: new Uint8Array(PROBES.length), sawData: false,
      };
      this.freezePending(this.pending);
      const t = this.engine?.terrain;
      t?.setFocus?.(opts.position[0], opts.position[1], opts.position[2]);
    } else {
      resetTrimmed(m, { position: opts.position, heading: opts.heading, tas: opts.speed, ...airStartConfig(m, opts.speed) }, c);
      c.autopilot = false;
    }
  }

  /** Frozen look of a pending ground start: as requested, at rest, on the best surface known so far. */
  private freezePending(pd: PendingPlacement) {
    const m = this.model, st = m.state;
    const surf = this.engine?.terrain ? this.surface : null;
    // provisional seat (never an air start, never integrated)
    if (!m.placeOnGround(pd.pos, pd.heading, surf, true)) {
      // no data yet: keep the requested position, wheels down, at rest
      st.velocity.fill(0); st.angularVelocity.fill(0);
      st.onGround = true; st.onWater = false;
      st.agl = 0;
      m.deriveState();
      st.agl = 0;
    }
    st.crashed = false; st.crash = null;
  }

  private updatePending(dt: number, terrain: NonNullable<Engine['terrain']> | null) {
    const pd = this.pending!;
    pd.age += dt;
    const m = this.model;
    if (terrain) terrain.setFocus?.(pd.pos[0], pd.pos[1], pd.pos[2]);
    // probe the surface at the spawn point and four points around it
    let allKnown = !!terrain, changed = false, centreKnown = false;
    const s = this.probeSample;
    for (let i = 0; i < PROBES.length; i++) {
      const [dx, dz] = PROBES[i];
      const ok = terrain ? this.surface.sample(pd.pos[0] + dx, pd.pos[2] + dz, s, false) : false;
      if (!ok) { allKnown = false; if (!Number.isNaN(pd.probes[i])) changed = true; pd.probes[i] = NaN; continue; }
      if (i === 0) centreKnown = true;
      const w = s.water ? 1 : 0;
      if (Number.isNaN(pd.probes[i]) || Math.abs(pd.probes[i] - s.height) > STABLE_TOL || pd.water[i] !== w) changed = true;
      pd.probes[i] = s.height; pd.water[i] = w;
    }
    if (centreKnown) pd.sawData = true;
    if (changed || !allKnown) pd.stable = 0; else pd.stable += dt;
    // more detail on the way? (TerrainSystem exposes stats; the plain TerrainQuery contract only loadProgress)
    const t = terrain as unknown as { loadProgress?: number; stats?: { pendingRequests?: number; pendingDecodes?: number; pendingUploads?: number } } | null;
    const busy = !!t?.stats && ((t.stats.pendingRequests ?? 0) + (t.stats.pendingDecodes ?? 0) + (t.stats.pendingUploads ?? 0)) > 0;
    const lowProgress = t?.loadProgress !== undefined && t.loadProgress < 0.9;
    const need = lowProgress || busy ? STABLE_SLOW : STABLE_FAST;
    const ready = allKnown && !(busy && pd.age < BUSY_CAP) && pd.stable >= need && pd.age >= MIN_WAIT;
    const timeout = pd.sawData && pd.age >= PLACE_TIMEOUT;
    const noData = !pd.sawData && pd.age >= NO_DATA_TIMEOUT;
    if (!ready && !timeout && !noData) { this.freezePending(pd); return; }
    this.pending = null;
    if (noData) {
      // nothing ever arrived: do not hang frozen on the ground forever, fly on from the requested point
      const info = m.def.info;
      const tas = Math.max(1.6 * info.vs, Math.min(info.vy, 2.2 * info.vs));
      resetTrimmed(m, { position: [pd.pos[0], pd.pos[1] + 300, pd.pos[2]], heading: pd.heading, tas, ...airStartConfig(m, tas) }, this.controls);
      return;
    }
    // Timeout with unstable data: only believe "water" for a landplane when the flag was steady across the
    // probes; otherwise seat it on the (flat) ground height instead of throwing it into the air.
    const surf = this.surface;
    let waterVotes = 0;
    for (let i = 0; i < PROBES.length; i++) waterVotes += pd.water[i];
    const reliableWater = waterVotes >= 4 && allKnown;
    const c = this.controls;
    if (!m.def.floats && !reliableWater && waterVotes > 0) {
      // keep the landplane on land (provisional seat: no air start), flag stays under the model's own watch
      m.placeOnGround(pd.pos, pd.heading, surf, true);
    } else {
      m.placeOnGround(pd.pos, pd.heading, surf);
    }
    if (m.def.floats && m.state.onWater) c.gearDown = false;
    if (pd.speed > 0 && (m.state.onGround || m.state.onWater)) m.toWorld(m.state.velocity, 0, 0, -pd.speed);
  }
  private readonly probeSample = createSurfaceSample();

  /** Pilot leaves (false) / re-enters (true) the aircraft. */
  setOccupied(b: boolean) { this.model.setOccupied(b); }
  get occupied() { return this.model.state.occupied; }
}
