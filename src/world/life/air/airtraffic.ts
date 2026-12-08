// Air traffic: GA aircraft flying circuits at nearby airports with the real FlightModel (CircuitPilot), high
// altitude airliners with contrails on fixed tracks across Switzerland, paragliders thermalling near summits,
// ridge-soaring gliders, hot-air balloons in calm mornings/evenings and a rescue helicopter flying missions.
import type { AircraftInstance } from '../../../aircraft/render/aircraftRenderer';
import { RibbonTrail, type RibbonStyle } from '../../../aircraft/render/particles';
import { wgs84ToWorld } from '../../../core/geo';
import type { Engine } from '../../../engine/engine';
import type { FrameState } from '../../../engine/types';
import { StillAir, toSurfaceQuery, type SurfaceQuery } from '../../../sim/env';
import { FlightModel } from '../../../sim/model';
import { AIRCRAFT_IDS } from '../../../sim/aircraft';
import type { AircraftId } from '../../../sim/types';
import airportsData from '../../../data/airports.json';
import type { LifeContext } from '../context';
import { balloonWindow, summerFactor, thermalActivity } from '../density';
import { CD_TO_RAD, LIFE_CD } from '../photometry';
import { MeshId } from '../render/meshes';
import { hash01, hashInts, pmod, quatHPR, sstep } from '../util';
import { CircuitPilot, type RunwaySpec } from './autopilot';

export interface TrafficInfo { id: string; type: string; position: [number, number, number]; velocity: [number, number, number] }

export interface AirSettings {
  enabled: boolean;
  /** GA circuit traffic (FlightModel) at airports within `gaRadius`. */
  ga: boolean;
  gaRadius: number;
  /** Model ids tried for GA aircraft; ids without a registered visual model or sim definition are skipped. */
  gaModels: string[];
  gaPerAirport: number;
  airliners: boolean;
  contrails: boolean;
  paragliders: boolean;
  gliders: boolean;
  balloons: boolean;
  helicopter: boolean;
}

// ---------------------------------------------------------------- airports
interface Rwy { thrA: [number, number]; thrB: [number, number]; elevA: number; elevB: number; hdgAB: number; length: number }
interface Airport { icao: string; x: number; z: number; elev: number; type: string; runways: Rwy[] }

interface JsonThr { lat: number; lon: number; elev_m: number | null }
interface JsonRwy { le_threshold: JsonThr | null; he_threshold: JsonThr | null; length_m: number; surface: string }
interface JsonApt { icao: string; oa_type: string; arp: { lat: number; lon: number }; elevation_m: number; runways: JsonRwy[] }

export function parseAirports(data: { airports: JsonApt[] }): Airport[] {
  const out: Airport[] = [];
  for (const a of data.airports) {
    const p = wgs84ToWorld(a.arp.lon, a.arp.lat, a.elevation_m);
    const rw: Rwy[] = [];
    for (const r of a.runways) {
      if (!r.le_threshold || !r.he_threshold || r.length_m < 450) continue;
      const A = wgs84ToWorld(r.le_threshold.lon, r.le_threshold.lat, 0), B = wgs84ToWorld(r.he_threshold.lon, r.he_threshold.lat, 0);
      const len = Math.hypot(B[0] - A[0], B[2] - A[2]);
      if (len < 400) continue;
      rw.push({ thrA: [A[0], A[2]], thrB: [B[0], B[2]], elevA: r.le_threshold.elev_m ?? a.elevation_m, elevB: r.he_threshold.elev_m ?? a.elevation_m, hdgAB: Math.atan2(B[0] - A[0], -(B[2] - A[2])), length: len });
    }
    out.push({ icao: a.icao, x: p[0], z: p[2], elev: a.elevation_m, type: a.oa_type, runways: rw });
  }
  return out;
}

/** Pick the runway direction with the best headwind (ties → longer runway). */
export function chooseRunway(apt: Airport, windX: number, windZ: number, minLen: number): RunwaySpec | null {
  let best: RunwaySpec | null = null, bs = -Infinity;
  for (const r of apt.runways) {
    if (r.length < minLen) continue;
    for (const rev of [false, true]) {
      const h = rev ? r.hdgAB + Math.PI : r.hdgAB;
      const ux = Math.sin(h), uz = -Math.cos(h);
      const head = -(windX * ux + windZ * uz);
      const score = head * 10 + r.length * 0.001 + (rev ? 0 : 0.01);
      if (score > bs) {
        bs = score;
        const t = rev ? r.thrB : r.thrA;
        best = { x: t[0], z: t[1], elev: rev ? r.elevB : r.elevA, heading: h, length: r.length };
      }
    }
  }
  return best;
}

interface GaPlane { model: FlightModel; pilot: CircuitPilot; inst: AircraftInstance | null; apt: string; startIn: number; id: string; started: boolean; slot: number; idleT: number }

/** Distance between waiting GA aircraft on the ground (m, along the runway, behind the threshold). */
export const GA_SLOT_SPACING = 45;
/**
 * Ground spawn position of the GA aircraft in parking `slot` of a runway: slot 0 stands 20 m after the threshold ready for
 * take-off, every further slot waits GA_SLOT_SPACING behind the previous one (queue behind the threshold) so that nothing
 * stacks up. Returns world x/z.
 */
export function gaSlotPosition(rwy: { x: number; z: number; heading: number }, slot: number, out: [number, number] = [0, 0]): [number, number] {
  const ux = Math.sin(rwy.heading), uz = -Math.cos(rwy.heading);
  const d = 20 - slot * GA_SLOT_SPACING;
  out[0] = rwy.x + ux * d; out[1] = rwy.z + uz * d;
  return out;
}
/** Smallest free slot (0,1,2…) given the slots already taken. */
export function freeGaSlot(taken: Iterable<number>): number {
  const t = new Set(taken);
  let k = 0;
  while (t.has(k)) k++;
  return k;
}

// ---------------------------------------------------------------- airliners
const TRACKS: [number, number, number, number][] = [
  [5.4, 45.7, 10.9, 47.9], [5.6, 47.45, 10.7, 47.65], [8.1, 48.3, 9.1, 45.5], [6.0, 48.0, 10.3, 45.8], [5.8, 45.95, 10.6, 46.75], [6.6, 45.6, 8.7, 48.2],
];
/** Night photometry (see photometry.ts): nav light ~100 cd, strobe ~1000 cd, red beacon, burner flame, searchlight. */
const NAV = LIFE_CD.navLight * CD_TO_RAD, STROBE = LIFE_CD.strobe * CD_TO_RAD, BEACON = LIFE_CD.beacon * CD_TO_RAD, BURN = LIFE_CD.burner * CD_TO_RAD, SEARCH = LIFE_CD.searchlight * CD_TO_RAD;
/** Paraglider mesh draw distance (m); 11 m wing is ~2 px at 9 km. */
export const PARAGLIDER_DISTANCE = 9000;
const AIRLINER_SPEED = 232;
const AIRLINER_SPACING = 85000;
const CONTRAIL: RibbonStyle = { color: [0.95, 0.96, 1], emissive: 0, additive: false, life: 75, width: 2.5, growth: 0.45, alpha: 0.65, fadeIn: 1.5, wind: 1, minSpacing: 70 };
/** Dry upper air: the ice crystals sublimate quickly, short thin trail. */
const CONTRAIL_SHORT: RibbonStyle = { ...CONTRAIL, life: 24, growth: 0.18, alpha: 0.5, minSpacing: 40 };
/** Airliners closer than this are drawn as meshes, beyond as an honest point of light (never inflated). */
export const LINER_MESH_DISTANCE = 9000;
/** Effective sun-lit projected area radius of a medium airliner (m): ~ 900 m² broadside incl. wings. */
export const LINER_SPRITE_RADIUS = 17;

/**
 * Contrail formation by humidity / season. `moist` 0..1 from cirrus + cloud cover + cold season; `f` = per-flight random.
 * Returns 0 none, 1 short-lived, 2 persistent.
 */
export function contrailKind(moist: number, f: number): 0 | 1 | 2 {
  const m = Math.max(0, Math.min(1, moist));
  if (f < m - 0.1) return 2;
  if (f < m + 0.25) return 1;
  return 0;
}

interface Liner { x: number; y: number; z: number; vx: number; vz: number; hdg: number; key: number; contrail: boolean; moistRnd: number }

// ---------------------------------------------------------------- rescue helicopter bases (approx. WGS84)
const HELI_BASES: [number, number][] = [
  [7.87, 46.665], [8.646, 46.822], [8.55, 47.455], [7.50, 46.912], [9.53, 46.92], [9.88, 46.533], [8.88, 46.163], [6.62, 46.545],
  [7.33, 46.22], [7.753, 46.023], [9.06, 47.08], [9.56, 47.48], [7.53, 47.59], [7.38, 46.555], [8.29, 47.05], [6.95, 46.95], [8.82, 47.25],
];

type HeliPhase = 'base' | 'climb' | 'cruise' | 'site' | 'return' | 'land';
interface Heli {
  baseX: number; baseZ: number; baseY: number;
  x: number; y: number; z: number; vx: number; vy: number; vz: number; hdg: number;
  phase: HeliPhase; t: number; tx: number; tz: number; ty: number; mission: number; rotor: number; groundT: number; ground: number;
}

const _q = new Float32Array(4);
const PALETTE: [number, number, number][] = [[0.7, 0.05, 0.03], [0.75, 0.55, 0.02], [0.05, 0.2, 0.6], [0.06, 0.4, 0.08], [0.8, 0.25, 0.02], [0.35, 0.05, 0.45], [0.02, 0.45, 0.5], [0.85, 0.85, 0.82]];

interface Site { x: number; z: number; elev: number; seed: number; ground: Float32Array; gNext: number }

export class AirTraffic {
  readonly settings: AirSettings = {
    enabled: true, ga: true, gaRadius: 25000, gaModels: ['pc21', 'c172', 'c172f'], gaPerAirport: 2,
    airliners: true, contrails: true, paragliders: true, gliders: true, balloons: true, helicopter: true,
  };
  private airports: Airport[] = [];
  private engine: Engine | null = null;
  private surface: SurfaceQuery | null = null;
  private air = new StillAir();
  private ga: GaPlane[] = [];
  private gaCheckT = 0;
  private liners: Liner[] = [];
  private trails = new Map<number, RibbonTrail>();
  private freeTrails: RibbonTrail[] = [];
  private heli: Heli | null = null;
  private heliBaseIdx = -1;
  private sites: Site[] = [];
  private siteT = 0;
  private balloonSites: { x: number; z: number; seed: number; n: number; ground: number }[] = [];
  private traffic: TrafficInfo[] = [];
  private gaSeq = 0;
  stats = { ga: 0, airliners: 0, paragliders: 0, balloons: 0 };

  init(engine: Engine) {
    this.engine = engine;
    this.airports = parseAirports(airportsData as unknown as { airports: JsonApt[] });
  }

  getTraffic(): TrafficInfo[] { return this.traffic; }

  update(ctx: LifeContext) {
    this.traffic.length = 0;
    if (!this.settings.enabled) { this.clearGa(); return; }
    this.air.wind[0] = ctx.wind[0]; this.air.wind[1] = 0; this.air.wind[2] = ctx.wind[2];
    if (this.settings.ga) this.updateGa(ctx); else this.clearGa();
    if (this.settings.airliners) this.updateLiners(ctx);
    this.updateSites(ctx);
    if (this.settings.paragliders || this.settings.gliders) this.updateSoaring(ctx);
    if (this.settings.balloons) this.updateBalloons(ctx);
    if (this.settings.helicopter) this.updateHeli(ctx);
  }

  // ------------------------------------------------------------------ GA circuits
  private visualService() {
    return this.engine?.services.get('aircraft-visual') as { addInstance(id: string, p: () => unknown): AircraftInstance; removeInstance(i: AircraftInstance): void } | undefined;
  }

  private availableModels(): AircraftId[] {
    const out: AircraftId[] = [];
    // lazily import the registry check through the service module (it is loaded with the visual system)
    for (const id of this.settings.gaModels) {
      if (!(AIRCRAFT_IDS as string[]).includes(id)) continue;
      if (!hasVisual(id)) continue;
      out.push(id as AircraftId);
    }
    return out;
  }

  private clearGa() {
    const vs = this.visualService();
    for (const g of this.ga) if (g.inst && vs) vs.removeInstance(g.inst);
    this.ga.length = 0;
  }

  private updateGa(ctx: LifeContext) {
    const vs = this.visualService();
    const terrain = ctx.frame.engine.terrain;
    if (!terrain) return;
    if (!this.surface) this.surface = toSurfaceQuery(terrain);
    const cx = ctx.cam[0], cz = ctx.cam[2];
    this.gaCheckT -= ctx.dt;
    if (this.gaCheckT <= 0) {
      this.gaCheckT = 3;
      const R = this.settings.gaRadius;
      // despawn far / crashed
      for (let i = this.ga.length - 1; i >= 0; i--) {
        const g = this.ga[i], s = g.model.state;
        if (s.crashed || g.idleT > 90 || Math.hypot(s.position[0] - cx, s.position[2] - cz) > R * 1.5) {
          if (g.inst && vs) vs.removeInstance(g.inst);
          this.ga.splice(i, 1);
        }
      }
      const models = this.availableModels();
      if (models.length) {
        const near = this.airports.filter((a) => a.type !== 'large_airport' && Math.hypot(a.x - cx, a.z - cz) < R)
          .sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz)).slice(0, 3);
        for (const apt of near) {
          const mine = this.ga.filter((g) => g.apt === apt.icao);
          for (let k = mine.length; k < this.settings.gaPerAirport; k++) {
            const slot = freeGaSlot(this.ga.filter((g) => g.apt === apt.icao).map((g) => g.slot));
            const id = models[hashInts(apt.icao.charCodeAt(2), apt.icao.charCodeAt(3), slot) % models.length];
            const m = new FlightModel(id);
            const minLen = m.info.vr > 40 ? 1000 : 450;
            const rwy = chooseRunway(apt, ctx.wind[0], ctx.wind[2], minLen);
            if (!rwy) break;
            const pos = gaSlotPosition(rwy, slot);
            const h = ctx.heightNow(pos[0], pos[1]);
            if (h === null) break;
            rwy.elev = h;
            m.placeOnGround([pos[0], h + 2, pos[1]], rwy.heading, this.surface);
            const pilot = new CircuitPilot(m, rwy, { leftHand: hash01(apt.x | 0, 3) < 0.6, touchAndGo: true });
            // later slots start only after the previous ones had time to clear the runway and the circuit
            const g: GaPlane = { model: m, pilot, inst: null, apt: apt.icao, startIn: 5 + slot * 110, id: `ga-${this.gaSeq++}`, started: false, slot, idleT: 0 };
            if (vs) g.inst = vs.addInstance(id, () => m.state);
            this.ga.push(g);
          }
        }
      }
    }
    for (const g of this.ga) {
      const m = g.model;
      if (!g.started) {
        g.startIn -= ctx.dt;
        if (g.startIn <= 0) { g.started = true; g.pilot.startTakeoff(); }
      }
      g.pilot.update(ctx.dt);
      m.step(ctx.dt, g.pilot.controls, this.air, this.surface);
      const s = m.state;
      // an aircraft that should be flying but does not move (stuck / crashed in place) is replaced at the next check
      if (g.started && Math.hypot(s.velocity[0], s.velocity[1], s.velocity[2]) < 1) g.idleT += ctx.dt; else g.idleT = 0;
      this.traffic.push({ id: g.id, type: m.id, position: [s.position[0], s.position[1], s.position[2]], velocity: [s.velocity[0], s.velocity[1], s.velocity[2]] });
    }
    this.stats.ga = this.ga.length;
  }

  // ------------------------------------------------------------------ airliners
  private updateLiners(ctx: LifeContext) {
    const cx = ctx.cam[0], cy = ctx.cam[1], cz = ctx.cam[2];
    const T = ctx.clock;
    this.liners.length = 0;
    const p0 = [0, 0, 0], p1 = [0, 0, 0];
    for (let ti = 0; ti < TRACKS.length; ti++) {
      const [lo0, la0, lo1, la1] = TRACKS[ti];
      wgs84ToWorld(lo0, la0, 0, p0); wgs84ToWorld(lo1, la1, 0, p1);
      const dx = p1[0] - p0[0], dz = p1[2] - p0[2], L = Math.hypot(dx, dz);
      const ux = dx / L, uz = dz / L;
      // quick reject: camera distance to the track line
      const ex = cx - p0[0], ez = cz - p0[2];
      const along = ex * ux + ez * uz, cross = Math.abs(ex * -uz + ez * ux);
      if (cross > 90000 || along < -90000 || along > L + 90000) continue;
      for (let dir = 0; dir < 2; dir++) {
        const alt = [10363, 10973, 11582, 11278][(ti + dir * 2) % 4];
        const n = Math.ceil(L / AIRLINER_SPACING);
        const off = hash01(ti, dir) * AIRLINER_SPACING;
        for (let k = 0; k < n; k++) {
          const s = pmod(T * AIRLINER_SPEED + off + k * AIRLINER_SPACING, n * AIRLINER_SPACING);
          if (s > L) continue;
          const d = dir === 0 ? s : L - s;
          const sg = dir === 0 ? 1 : -1;
          // slight lateral offset per flight so they are not on one line
          const lat = (hash01(ti, dir, k) - 0.5) * 3000;
          const x = p0[0] + ux * d - uz * lat, z = p0[2] + uz * d + ux * lat;
          if (Math.hypot(x - cx, z - cz) > 90000) continue;
          const key = ti * 10000 + dir * 1000 + (Math.floor((T * AIRLINER_SPEED + off) / (n * AIRLINER_SPACING)) % 97) * 0 + k;
          this.liners.push({ x, y: alt, z, vx: ux * sg * AIRLINER_SPEED, vz: uz * sg * AIRLINER_SPEED, hdg: Math.atan2(ux * sg, -uz * sg), key, contrail: true, moistRnd: hash01(ti, dir, k, 7) });
        }
      }
    }
    const B = ctx.meshes.batches, sp = ctx.sprites;
    const used = new Set<number>();
    const env = ctx.frame.env as { cirrus?: number; cloudCoverage?: number; sunColor?: ArrayLike<number> } | undefined;
    const winter = 1 - summerFactor(ctx.day);
    const moist = 0.2 + 0.6 * (env?.cirrus ?? 0) + 0.35 * (env?.cloudCoverage ?? 0) + 0.2 * winter;
    // sun-lit glint colour (white tinted by the sun colour) and how sunlit a plane at ~11 km is (stays lit past sunset)
    const sc = env?.sunColor;
    const smax = sc ? Math.max(sc[0], sc[1], sc[2], 1e-3) : 1;
    const tr0 = sc ? sc[0] / smax : 1, tr1 = sc ? sc[1] / smax : 1, tr2 = sc ? sc[2] / smax : 1;
    const lit = sstep(-0.12, 0.04, ctx.sunY);
    for (const l of this.liners) {
      const rx = l.x - cx, ry = l.y - cy, rz = l.z - cz;
      const d = Math.hypot(rx, ry, rz);
      this.traffic.push({ id: `al-${l.key}`, type: 'airliner', position: [l.x, l.y, l.z], velocity: [l.vx, 0, l.vz] });
      if (ctx.visible(rx, ry, rz, 40)) {
        if (d < LINER_MESH_DISTANCE) {
          quatHPR(_q, 0, l.hdg, 0.03, 0);
          B[MeshId.AIRLINER].push(rx, ry, rz, 1, _q, 0, 0.85, 0.85, 0.85, 0, ctx.lights);
        } else if (lit > 0.01) {
          // physical size, min 1 px: sub-pixel planes get energy-conserving dimming from the sprite shader
          const k = 6 * lit * (0.75 + 0.25 * Math.min(1, Math.abs(Math.sin(l.hdg))));
          sp.light(rx, ry, rz, LINER_SPRITE_RADIUS, k * tr0, k * tr1, k * tr2, 1.0);
        }
        this.linerLights(sp, rx, ry, rz, l.hdg, ctx.clock + l.key * 0.37, d, ctx.lights);
      }
      const ck = this.settings.contrails && l.contrail ? contrailKind(moist, l.moistRnd) : 0;
      if (ck && d < 90000) {
        let tr = this.trails.get(l.key);
        if (!tr) {
          if (this.trails.size >= 14) continue;
          tr = this.freeTrails.pop() ?? new RibbonTrail(CONTRAIL, 256);
          tr.clear();
          tr.style = ck === 2 ? CONTRAIL : CONTRAIL_SHORT;
          this.trails.set(l.key, tr);
          // the contrail already exists behind the plane when we arrive: pre-fill it along the track
          const sp0 = Math.hypot(l.vx, l.vz) || 1, ux = l.vx / sp0, uz = l.vz / sp0;
          const STEP_T = 0.35, n = Math.min(250, Math.floor(tr.style.life / STEP_T));
          for (let i = n; i >= 1; i--) {
            const back = i * STEP_T * sp0;
            tr.update(STEP_T, [l.x - ux * back - ux * 30, l.y - 1, l.z - uz * back - uz * 30], 1);
          }
        }
        used.add(l.key);
        const fx = Math.sin(l.hdg), fz = -Math.cos(l.hdg);
        tr.update(ctx.dt, [l.x - fx * 30, l.y - 1, l.z - fz * 30], ck === 2 ? 1 : 0.8);
      }
    }
    for (const [k, tr] of this.trails) if (!used.has(k)) { this.trails.delete(k); this.freeTrails.push(tr); }
    this.stats.airliners = this.liners.length;
  }

  private linerLights(sp: LifeContext['sprites'], rx: number, ry: number, rz: number, hdg: number, t: number, dist: number, night: number) {
    const fx = Math.sin(hdg), fz = -Math.cos(hdg), sx = Math.cos(hdg), sz = Math.sin(hdg);
    // wingtips at x ±17.5, z ≈ +9 behind the CG
    const tipL = [rx - sx * 17.5 - fx * 9, ry + 0.9, rz - sz * 17.5 - fz * 9], tipR = [rx + sx * 17.5 - fx * 9, ry + 0.9, rz + sz * 17.5 - fz * 9];
    // navigation lights only matter at night (and only up to ~35 km); white strobes (double flash) and red beacon also by day, weaker
    if (night > 0.02 && dist < 35000) {
      sp.light(tipL[0], tipL[1], tipL[2], 0.25, NAV * night, NAV * 0.03 * night, NAV * 0.02 * night, 1.3);
      sp.light(tipR[0], tipR[1], tipR[2], 0.25, NAV * 0.03 * night, NAV * night, NAV * 0.28 * night, 1.3);
      sp.light(rx - fx * 20, ry + 1.2, rz - fz * 20, 0.2, NAV * 0.7 * night, NAV * 0.7 * night, NAV * 0.65 * night, 1.1);
    }
    const sg = 0.05 + 0.95 * night;
    if (dist < 60000) {
      const ph = pmod(t, 1.2);
      if (ph < 0.06 || (ph > 0.16 && ph < 0.22)) {
        sp.light(tipL[0], tipL[1], tipL[2], 0.2, STROBE * sg, STROBE * sg, STROBE * 1.05 * sg, 1.6);
        sp.light(tipR[0], tipR[1], tipR[2], 0.2, STROBE * sg, STROBE * sg, STROBE * 1.05 * sg, 1.6);
      }
      const bp = pmod(t + 0.5, 1.1);
      if (bp < 0.12) {
        sp.light(rx, ry + 2.2, rz, 0.3, BEACON * sg, BEACON * 0.04 * sg, BEACON * 0.02 * sg, 1.4);
        sp.light(rx, ry - 2.2, rz, 0.3, BEACON * sg, BEACON * 0.04 * sg, BEACON * 0.02 * sg, 1.4);
      }
    }
  }

  /** Contrails (transparent pass). */
  renderTransparent(frame: FrameState) {
    if (!this.settings.enabled) return;
    for (const tr of this.trails.values()) tr.render(frame);
  }

  // ------------------------------------------------------------------ soaring sites (peaks)
  private updateSites(ctx: LifeContext) {
    this.siteT -= ctx.dt;
    if (this.siteT > 0 || !ctx.vector) return;
    this.siteT = 5;
    const cx = ctx.cam[0], cz = ctx.cam[2];
    const R = 15000;
    const cands: Site[] = [];
    for (const t of ctx.vector.tilesInArea(cx - R, cz - R, cx + R, cz + R, ctx.zoom)) {
      const P = t.peaks;
      for (let i = 0; i < P.classes.length; i++) {
        if (P.classes[i] !== 1) continue;
        const elev = P.values[i];
        if (elev < 900 || elev > 2900) continue;
        const x = t.originX + P.coords[2 * i], z = t.originZ + P.coords[2 * i + 1];
        if (Math.hypot(x - cx, z - cz) > R) continue;
        const seed = hashInts(Math.round(x), Math.round(z), 41);
        if (hash01(seed) > 0.6) continue;
        cands.push({ x, z, elev, seed, ground: new Float32Array(81).fill(NaN), gNext: 0 });
      }
    }
    cands.sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
    const keep = cands.slice(0, 4);
    this.sites = keep.map((s) => this.sites.find((o) => o.seed === s.seed) ?? s);
  }

  private updateSoaring(ctx: LifeContext) {
    const th = thermalActivity(ctx.day, ctx.hour, ctx.frame.env.cloudCoverage, ctx.frame.env.precipitation);
    if (th < 0.05) { this.stats.paragliders = 0; return; }
    const cx = ctx.cam[0], cy = ctx.cam[1], cz = ctx.cam[2];
    const B = ctx.meshes.batches;
    const T = ctx.clock;
    const wind = ctx.wind;
    let n = 0;
    for (const s of this.sites) {
      if (s.gNext < 81) {
        // ground heights on a 9x9 grid (±1.5 km) around the peak, sampled once, 27 per frame (one-off queries, not budgeted)
        if (Math.hypot(s.x - cx, s.z - cz) > 12000) continue;
        for (let m = 0; m < 27 && s.gNext < 81; m++) {
          const k = s.gNext;
          const h = ctx.heightNow(s.x + ((k % 9) - 4) * 375, s.z + (Math.floor(k / 9) - 4) * 375);
          if (h === null) break;
          s.ground[k] = h; s.gNext++;
        }
        if (s.gNext < 81) continue;
      }
      const gAt = (x: number, z: number) => {
        const u = Math.max(0, Math.min(7.999, (x - s.x) / 375 + 4)), v = Math.max(0, Math.min(7.999, (z - s.z) / 375 + 4));
        const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, G = s.ground;
        return (G[j * 9 + i] * (1 - fu) + G[j * 9 + i + 1] * fu) * (1 - fv) + (G[j * 9 + 9 + i] * (1 - fu) + G[j * 9 + 10 + i] * fu) * fv;
      };
      if (Math.hypot(s.x - cx, s.z - cz) > 12000) continue;
      // paragliders: 2 thermals on the sunny (south) side, drifting downwind, recycling every 12 min
      if (this.settings.paragliders) {
        const np = Math.round(3 + 7 * th * hash01(s.seed, 2));
        for (let i = 0; i < np; i++) {
          const seed = hashInts(s.seed, i, 3);
          const therm = i % 2;
          const cyc = 720, tc = pmod(T + hash01(s.seed, therm) * cyc, cyc);
          const ang = hash01(s.seed, therm + 5) * 1.6 - 0.8; // around south
          const baseX = s.x + Math.sin(ang) * (400 + 300 * therm), baseZ = s.z + Math.cos(ang) * (400 + 300 * therm);
          const tx = baseX + wind[0] * tc * 0.6, tz = baseZ + wind[2] * tc * 0.6;
          const r = 45 + 50 * hash01(seed, 1), v = 10 + 1.5 * hash01(seed, 2);
          const w = (v / r) * (therm ? 1 : -1);
          const a = T * w + hash01(seed, 3) * 6.283;
          const x = tx + Math.cos(a) * r, z = tz + Math.sin(a) * r;
          const hdg = Math.atan2(-Math.sin(a) * w, -Math.cos(a) * w);
          const climb = (tc / cyc) * (300 + 500 * th);
          const y = Math.max(gAt(x, z) + 35, s.elev + 60 + climb + hash01(seed, 4) * 180 + Math.sin(T * 0.05 + i) * 20);
          const roll = Math.atan((v * v) / (9.81 * r)) * (therm ? 1 : -1);
          const rx = x - cx, ry = y - cy, rz = z - cz;
          this.traffic.push({ id: `pg-${seed}`, type: 'paraglider', position: [x, y, z], velocity: [Math.sin(hdg) * v, 1, -Math.cos(hdg) * v] });
          if (rx * rx + rz * rz > PARAGLIDER_DISTANCE ** 2 || !ctx.visible(rx, ry, rz, 10)) continue;
          const col = PALETTE[hashInts(seed, 9) % PALETTE.length];
          quatHPR(_q, 0, hdg, 0, roll);
          B[MeshId.PARAGLIDER].push(rx, ry, rz, 1, _q, 0, col[0], col[1], col[2], 0, 0);
          n++;
        }
      }
      // gliders: racetrack along the ridge across the wind, upwind side of the peak
      if (this.settings.gliders && th > 0.2) {
        const ng = hash01(s.seed, 8) < 0.6 ? 2 : 1;
        const wl = Math.hypot(wind[0], wind[2]);
        const wx = wl > 0.5 ? wind[0] / wl : 0.7, wz = wl > 0.5 ? wind[2] / wl : 0.7;
        for (let i = 0; i < ng; i++) {
          const seed = hashInts(s.seed, i, 13);
          const R1 = 1300, R2 = 220, v = 30;
          const w = v / ((R1 + R2) / 2);
          const a = T * w + hash01(seed, 1) * 6.283;
          const ccx = s.x - wx * 350, ccz = s.z - wz * 350;
          const ex = Math.cos(a) * R1, ez = Math.sin(a) * R2;
          // ellipse axes: long axis across the wind (−wz, wx), short along the wind
          const x = ccx + -wz * ex + wx * ez, z = ccz + wx * ex + wz * ez;
          const dx = -Math.sin(a) * R1, dz = Math.cos(a) * R2;
          const vx = -wz * dx + wx * dz, vz = wx * dx + wz * dz;
          const hdg = Math.atan2(vx, -vz);
          const curv = (R1 * R2) / Math.pow(R1 * R1 * Math.sin(a) ** 2 + R2 * R2 * Math.cos(a) ** 2, 1.5);
          const roll = Math.min(0.7, Math.atan((v * v * curv) / 9.81));
          const y = Math.max(gAt(x, z) + 80, s.elev + 90 + 60 * Math.sin(T * 0.03 + i));
          const rx = x - cx, ry = y - cy, rz = z - cz;
          this.traffic.push({ id: `gl-${seed}`, type: 'glider', position: [x, y, z], velocity: [Math.sin(hdg) * v, 0, -Math.cos(hdg) * v] });
          if (rx * rx + rz * rz > 8000 * 8000 || !ctx.visible(rx, ry, rz, 10)) continue;
          quatHPR(_q, 0, hdg, 0.02, roll);
          B[MeshId.GLIDER].push(rx, ry, rz, 1, _q, 0, 0.85, 0.85, 0.83, 0, 0);
        }
      }
    }
    this.stats.paragliders = n;
  }

  // ------------------------------------------------------------------ balloons
  private updateBalloons(ctx: LifeContext) {
    const env = ctx.frame.env;
    const wind = ctx.wind;
    const ws = Math.hypot(wind[0], wind[2]);
    let win = balloonWindow(ctx.hour, ws, env.precipitation, ctx.sunY);
    // Château-d'Oex international balloon week (late January): many balloons all day
    const cdo = ctx.day >= 20 && ctx.day <= 31 && ctx.hour > 8 && ctx.hour < 16 && ws < 8 ? 1 : 0;
    if (win < 0.05 && !cdo) { this.stats.balloons = 0; return; }
    const cx = ctx.cam[0], cy = ctx.cam[1], cz = ctx.cam[2];
    // launch sites: refresh with the soaring site timer (villages / towns near the camera)
    if (this.siteT >= 4.95 && ctx.vector) {
      const R = 18000;
      const list: { x: number; z: number; seed: number; n: number; ground: number }[] = [];
      for (const t of ctx.vector.tilesInArea(cx - R, cz - R, cx + R, cz + R, ctx.zoom)) {
        const P = t.places;
        for (let i = 0; i < P.classes.length; i++) {
          if (P.classes[i] < 2 || P.classes[i] > 3) continue;
          const x = t.originX + P.coords[2 * i], z = t.originZ + P.coords[2 * i + 1];
          const seed = hashInts(Math.round(x), Math.round(z), 97);
          if (hash01(seed) > 0.3 || Math.hypot(x - cx, z - cz) > R) continue;
          list.push({ x, z, seed, n: 1 + (seed % 3), ground: NaN });
        }
      }
      const c = wgs84ToWorld(7.137, 46.476, 0);
      if (cdo && Math.hypot(c[0] - cx, c[2] - cz) < 40000) list.push({ x: c[0], z: c[2], seed: 4242, n: 14, ground: NaN });
      list.sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
      this.balloonSites = list.slice(0, 4).map((s) => this.balloonSites.find((o) => o.seed === s.seed) ?? s);
    }
    if (cdo) win = Math.max(win, 1);
    const B = ctx.meshes.batches, sp = ctx.sprites;
    const T = ctx.clock;
    let n = 0;
    for (const s of this.balloonSites) {
      if (Number.isNaN(s.ground)) { const h = ctx.heightNow(s.x, s.z); if (h === null) continue; s.ground = h; }
      for (let i = 0; i < s.n; i++) {
        const seed = hashInts(s.seed, i);
        if (hash01(seed, 1) > win) continue;
        const cyc = 7200, age = pmod(T + hash01(seed, 2) * cyc, cyc);
        if (age > 5400) continue;
        const drift = Math.min(age, 5100);
        const x = s.x + wind[0] * drift * 0.95 + (hash01(seed, 3) - 0.5) * 400, z = s.z + wind[2] * drift * 0.95 + (hash01(seed, 4) - 0.5) * 400;
        const cruise = 500 + 700 * hash01(seed, 5);
        const prof = sstep(0, 900, age) * (1 - sstep(4500, 5350, age));
        const y = s.ground + 2 + prof * cruise + Math.sin(T * 0.02 + i) * 40 * prof;
        const burner = prof > 0 && Math.sin(T * 0.25 + i * 2.1) > 0.55 ? 0.7 + 0.3 * Math.sin(T * 37 + i) : 0;
        const rx = x - cx, ry = y - cy, rz = z - cz;
        this.traffic.push({ id: `hb-${seed}`, type: 'balloon', position: [x, y, z], velocity: [wind[0], 0, wind[2]] });
        if (rx * rx + rz * rz > 25000 * 25000 || !ctx.visible(rx, ry, rz, 25)) continue;
        const col = PALETTE[hashInts(seed, 6) % PALETTE.length];
        quatHPR(_q, 0, T * 0.02 + i, 0, 0);
        B[MeshId.BALLOON].push(rx, ry, rz, 1, _q, 0, col[0], col[1], col[2], 0, 0, burner);
        if (burner > 0) sp.light(rx, ry + 4, rz, 1.0, BURN * burner, BURN * 0.46 * burner, BURN * 0.12 * burner, 1.5, 0, 0, 0, 0, 1, 0.5 + (i % 5) * 0.1);
        n++;
      }
    }
    this.stats.balloons = n;
  }

  // ------------------------------------------------------------------ rescue helicopter
  private updateHeli(ctx: LifeContext) {
    const cx = ctx.cam[0], cz = ctx.cam[2];
    // nearest base within 45 km
    let bi = -1, bd = 45000;
    const p = [0, 0, 0];
    for (let i = 0; i < HELI_BASES.length; i++) {
      wgs84ToWorld(HELI_BASES[i][0], HELI_BASES[i][1], 0, p);
      const d = Math.hypot(p[0] - cx, p[2] - cz);
      if (d < bd) { bd = d; bi = i; }
    }
    if (bi < 0) { this.heli = null; this.heliBaseIdx = -1; return; }
    if (bi !== this.heliBaseIdx || !this.heli) {
      wgs84ToWorld(HELI_BASES[bi][0], HELI_BASES[bi][1], 0, p);
      const g = ctx.heightNow(p[0], p[2]);
      if (g === null) return;
      this.heliBaseIdx = bi;
      this.heli = { baseX: p[0], baseZ: p[2], baseY: g, x: p[0], y: g, z: p[2], vx: 0, vy: 0, vz: 0, hdg: hash01(bi) * 6.28, phase: 'base', t: 300 * hash01(bi, 1), tx: 0, tz: 0, ty: 0, mission: 0, rotor: 0, groundT: 0, ground: g };
    }
    const h = this.heli;
    const dt = ctx.dt;
    h.t += dt;
    // ground below (1 Hz) and ahead
    h.groundT -= dt;
    if (h.groundT <= 0) {
      h.groundT = 0.5;
      const sp = Math.hypot(h.vx, h.vz);
      const ax = h.x + (sp > 5 ? (h.vx / sp) * 900 : 0), az = h.z + (sp > 5 ? (h.vz / sp) * 900 : 0);
      const g0 = ctx.heightNow(h.x, h.z), g1 = ctx.heightNow(ax, az);
      if (g0 !== null) h.ground = Math.max(g0, g1 ?? g0);
    }
    const flyTo = (tx: number, tz: number, cruiseAgl: number, arriveDist: number) => {
      const dx = tx - h.x, dz = tz - h.z, d = Math.hypot(dx, dz);
      const vmax = Math.min(68, Math.max(4, d * 0.06));
      const vxT = (dx / (d || 1)) * vmax, vzT = (dz / (d || 1)) * vmax;
      const k = Math.min(1, dt * 0.35);
      h.vx += (vxT - h.vx) * k; h.vz += (vzT - h.vz) * k;
      const yT = h.ground + cruiseAgl;
      h.vy += (Math.max(-6, Math.min(8, (yT - h.y) * 0.25)) - h.vy) * Math.min(1, dt);
      if (d > 30) h.hdg += Math.atan2(Math.sin(Math.atan2(dx, -dz) - h.hdg), Math.cos(Math.atan2(dx, -dz) - h.hdg)) * Math.min(1, dt * 0.8);
      return d < arriveDist;
    };
    switch (h.phase) {
      case 'base':
        h.vx = h.vy = h.vz = 0; h.y = h.baseY; h.x = h.baseX; h.z = h.baseZ;
        h.rotor = Math.max(0, h.rotor - dt * 0.1);
        if (h.t > 900) {
          // mission target: a point 5–14 km away, preferably high (sample a few candidates)
          h.mission++;
          let best = -1;
          for (let k = 0; k < 6; k++) {
            const a = hash01(this.heliBaseIdx, h.mission, k) * 6.283, r = 5000 + 9000 * hash01(this.heliBaseIdx, h.mission, k + 10);
            const x = h.baseX + Math.sin(a) * r, z = h.baseZ - Math.cos(a) * r;
            const g = ctx.heightNow(x, z);
            if (g !== null && g > best) { best = g; h.tx = x; h.tz = z; h.ty = g; }
          }
          if (best < 0) { h.t = 800; break; }
          h.phase = 'climb'; h.t = 0;
        }
        break;
      case 'climb':
        h.rotor = Math.min(1, h.rotor + dt * 0.12);
        if (h.rotor >= 1) { h.vy = Math.min(4, h.vy + dt); if (h.y > h.baseY + 40) { h.phase = 'cruise'; h.t = 0; } }
        break;
      case 'cruise':
        if (flyTo(h.tx, h.tz, 160, 60)) { h.phase = 'site'; h.t = 0; }
        break;
      case 'site': {
        const yT = h.ty + 25 + 15 * Math.sin(h.t * 0.2);
        h.vx *= 1 - Math.min(1, dt); h.vz *= 1 - Math.min(1, dt);
        h.vy = (yT - h.y) * 0.3;
        if (h.t > 240) { h.phase = 'return'; h.t = 0; }
        break;
      }
      case 'return':
        if (flyTo(h.baseX, h.baseZ, 160, 50)) { h.phase = 'land'; h.t = 0; }
        break;
      case 'land':
        h.vx *= 1 - Math.min(1, dt * 0.8); h.vz *= 1 - Math.min(1, dt * 0.8);
        h.x += (h.baseX - h.x) * Math.min(1, dt * 0.3); h.z += (h.baseZ - h.z) * Math.min(1, dt * 0.3);
        h.vy = Math.max(-4, (h.baseY - h.y) * 0.3);
        if (h.y - h.baseY < 0.3) { h.phase = 'base'; h.t = 0; h.y = h.baseY; }
        break;
    }
    if (h.phase !== 'base') { h.x += h.vx * dt; h.y += h.vy * dt; h.z += h.vz * dt; }
    if (h.phase !== 'base' && h.phase !== 'land' && h.phase !== 'climb') h.y = Math.max(h.y, h.ground + 40);
    this.traffic.push({ id: 'rescue', type: 'helicopter', position: [h.x, h.y, h.z], velocity: [h.vx, h.vy, h.vz] });
    const rx = h.x - ctx.cam[0], ry = h.y - ctx.cam[1], rz = h.z - ctx.cam[2];
    if (rx * rx + rz * rz > 15000 * 15000 || !ctx.visible(rx, ry, rz, 12)) return;
    // attitude from acceleration: nose down when fast
    const fx = Math.sin(h.hdg), fz = -Math.cos(h.hdg);
    const vFwd = h.vx * fx + h.vz * fz, vSide = h.vx * Math.cos(h.hdg) + h.vz * Math.sin(h.hdg);
    const pitch = -Math.min(0.15, vFwd * 0.0022), roll = Math.max(-0.3, Math.min(0.3, vSide * 0.01));
    quatHPR(_q, 0, h.hdg, pitch, roll);
    ctx.meshes.batches[MeshId.HELI].push(rx, ry, rz, 1, _q, 0, 0.6, 0.03, 0.03, 0, ctx.lights);
    // rotor disc: normal = body up
    const ux = 2 * (_q[0] * _q[1] - _q[3] * _q[2]), uy = 1 - 2 * (_q[0] * _q[0] + _q[2] * _q[2]), uz = 2 * (_q[1] * _q[2] + _q[3] * _q[0]);
    const sp = ctx.sprites;
    if (h.rotor > 0.05) sp.disc(rx + ux * 3.45, ry + uy * 3.45, rz + uz * 3.45, 5.5, ux, uy, uz, 0.12, 0.12, 0.13, 0.32 * h.rotor);
    if (h.phase !== 'base') {
      const t = ctx.clock;
      if (pmod(t, 1.0) < 0.1) sp.light(rx + ux * 3.2, ry + uy * 3.2, rz + uz * 3.2, 0.2, BEACON * (0.05 + 0.95 * ctx.lights), BEACON * 0.04 * (0.05 + 0.95 * ctx.lights), BEACON * 0.02 * (0.05 + 0.95 * ctx.lights), 1.4);
      if (pmod(t + 0.3, 1.3) < 0.05) sp.light(rx - fx * 7.5, ry + 2.5, rz - fz * 7.5, 0.2, STROBE * (0.05 + 0.95 * ctx.lights), STROBE * (0.05 + 0.95 * ctx.lights), STROBE * 1.05 * (0.05 + 0.95 * ctx.lights), 1.6);
      if (ctx.lights > 0.01 && (h.phase === 'site' || h.phase === 'land')) {
        // searchlight pointing down-forward + its pool on the ground
        sp.light(rx + fx * 1.5, ry + 0.6, rz + fz * 1.5, 0.25, SEARCH * ctx.lights, SEARCH * ctx.lights, SEARCH * 0.94 * ctx.lights, 1.6, fx * 0.5, -0.86, fz * 0.5, 4, 0.05);
      }
    }
  }

  dispose() {
    this.clearGa();
    for (const tr of this.trails.values()) tr.dispose();
    for (const tr of this.freeTrails) tr.dispose();
    this.trails.clear(); this.freeTrails.length = 0;
  }
}

// visual registry check (the aircraft module registers models at import time)
let hasVisualFn: ((id: string) => boolean) | null = null;
export function setVisualRegistry(fn: (id: string) => boolean) { hasVisualFn = fn; }
function hasVisual(id: string) { return hasVisualFn ? hasVisualFn(id) : id === 'pc21'; }
