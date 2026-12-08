// Boats on lakes: scheduled passenger ships between piers near towns, sailboat clusters heeling to the wind,
// motorboats with foam wakes, navigation lights at night. Lakes come from a coarse water grid rasterised from
// z12 vector tiles around the camera (region snapped to an 8 km lattice so routes are stable), built
// time-sliced with a generator. Motion is fixed-phase in the life clock (deterministic, no pops on reload).
import type { ParticleStyle } from '../../aircraft/render/particles';
import { WaterClass } from '../vector/classes';
import { rasterizeSources } from '../vector/raster';
import { now, type LifeContext } from './context';
import { boatingActivity, ferryActivity } from './density';
import { CD_TO_RAD, LIFE_CD } from './photometry';
import { MeshId } from './render/meshes';
import { hash01, hashInts, pmod, quatHPR } from './util';

const N = 256;
const CELL = 125;
const HALF = (N * CELL) / 2;
const LATTICE = 8000;
const MIN_LAKE_CELLS = 160; // ≈ 2.5 km²

export interface BoatSettings { enabled: boolean; density: number; meshDistance: number; wakes: boolean }

interface Route { pts: Float64Array; cum: Float64Array; len: number; level: number; seed: number; ships: number; scale: number }
interface Area { x: number; z: number; r: number; level: number; seed: number; n: number; sail: boolean }

export const FOAM: ParticleStyle = {
  name: 'lifeFoam', blend: 'alpha', life: [5, 9], size: [0.5, 0.9], sizeOverLife: [[0, 0.6], [1, 4.5]],
  colorOverLife: [[0, 0.85, 0.88, 0.9, 0], [0.05, 0.9, 0.92, 0.94, 0.7], [1, 0.9, 0.92, 0.94, 0]], emissive: 0, drag: 2.5, gravity: 0, wind: 0.05, spin: 0.2,
};

const _q = new Float32Array(4);
const _p = { x: 0, z: 0, h: 0 };
const _v = [0, 0, 0];
const _w = [0, 0, 0];

export class Boats {
  readonly settings: BoatSettings = { enabled: true, density: 1, meshDistance: 6000, wakes: true };
  private regionX = NaN;
  private regionZ = NaN;
  private job: Generator<boolean, void, void> | null = null;
  private ctx!: LifeContext;
  routes: Route[] = [];
  areas: Area[] = [];
  private nextRoutes: Route[] = [];
  private nextAreas: Area[] = [];
  private emitBudget = 0;
  stats = { routes: 0, areas: 0, boats: 0, restarts: 0, building: false, buildMs: 0 };

  /** Distance (m) of the camera from the built region beyond which old content is discarded at once (teleport). */
  private static readonly JUMP = LATTICE * 1.6;
  private sleepUntil = 0;
  private jobStart = 0;
  /** Region currently covered by `routes` / `areas` (NaN = nothing). */
  private builtX = NaN;
  private builtZ = NaN;

  update(ctx: LifeContext) {
    this.ctx = ctx;
    if (!this.settings.enabled || !ctx.vector) return;
    const cx = ctx.cam[0], cz = ctx.cam[2];
    const rx = Math.round(cx / LATTICE) * LATTICE, rz = Math.round(cz / LATTICE) * LATTICE;
    const first = Number.isNaN(this.regionX);
    if (first || (rx !== this.regionX || rz !== this.regionZ) && (Math.abs(cx - this.regionX) > LATTICE * 0.75 || Math.abs(cz - this.regionZ) > LATTICE * 0.75)) {
      // position jump: content of the old region is worthless – drop it immediately, restart the job with priority
      const jump = first || Math.abs(cx - this.regionX) > Boats.JUMP || Math.abs(cz - this.regionZ) > Boats.JUMP;
      if (jump || (!Number.isNaN(this.builtX) && (Math.abs(cx - this.builtX) > Boats.JUMP || Math.abs(cz - this.builtZ) > Boats.JUMP))) {
        this.routes = []; this.areas = []; this.builtX = NaN; this.builtZ = NaN;
        this.stats.restarts++;
      }
      this.regionX = rx; this.regionZ = rz;
      this.job = this.build(rx, rz);   // the old generator is simply dropped (it holds no external resources)
      this.jobStart = now();
      this.sleepUntil = 0;
    }
    if (this.job && now() >= this.sleepUntil) {
      // never starve: other modules usually eat the shared slice; the job gets its own guaranteed budget, more while nothing is built
      const empty = Number.isNaN(this.builtX);
      const dl = Math.max(ctx.deadline, now() + (empty ? 3 : 0.7));
      for (;;) {
        const r = this.job.next();
        if (r.done) {
          this.job = null; this.routes = this.nextRoutes; this.areas = this.nextAreas;
          this.builtX = this.regionX; this.builtZ = this.regionZ;
          this.stats.buildMs = now() - this.jobStart;
          break;
        }
        if (r.value === false) { this.sleepUntil = now() + 150; break; } // waiting (tiles / terrain)
        if (now() >= dl) break;
      }
    }
    this.stats.building = this.job !== null;
    this.draw(ctx);
  }

  // ------------------------------------------------------------------ region build (generator)
  private *build(ox: number, oz: number): Generator<boolean, void, void> {
    const minX = ox - HALF, minZ = oz - HALF, maxX = ox + HALF, maxZ = oz + HALF;
    // 1) wait for z12 tiles (requested by us; at most ~12 s)
    const t0 = now();
    for (;;) {
      const pending = this.ctx.vector!.requestArea(minX, minZ, maxX, maxZ, 12);
      if (pending === 0 || now() - t0 > 12000) break;
      yield false;
    }
    // 2) rasterise water tile by tile
    const water = new Uint8Array(N * N);
    const tiles = this.ctx.vector!.tilesInArea(minX, minZ, maxX, maxZ, 12);
    for (const t of tiles) {
      rasterizeSources([{ set: t.water, originX: t.originX, originZ: t.originZ, accept: (c) => c !== WaterClass.POOL }], minX, minZ, maxX, maxZ, N, water);
      yield true;
    }
    // 3) connected components (4-neighbour flood fill)
    const comp = new Int32Array(N * N).fill(-1);
    const sizes: number[] = [];
    const stack: number[] = [];
    for (let i = 0; i < N * N; i++) {
      if (!water[i] || comp[i] >= 0) continue;
      const id = sizes.length;
      let n = 0;
      stack.push(i); comp[i] = id;
      while (stack.length) {
        const k = stack.pop()!;
        n++;
        const r = (k / N) | 0, c = k - r * N;
        if (c > 0 && water[k - 1] && comp[k - 1] < 0) { comp[k - 1] = id; stack.push(k - 1); }
        if (c < N - 1 && water[k + 1] && comp[k + 1] < 0) { comp[k + 1] = id; stack.push(k + 1); }
        if (r > 0 && water[k - N] && comp[k - N] < 0) { comp[k - N] = id; stack.push(k - N); }
        if (r < N - 1 && water[k + N] && comp[k + N] < 0) { comp[k + N] = id; stack.push(k + N); }
      }
      sizes.push(n);
      if ((sizes.length & 15) === 0) yield true;
    }
    yield true;
    // 4) chamfer distance to land (cells), water only
    const dist = new Float32Array(N * N);
    for (let i = 0; i < N * N; i++) dist[i] = water[i] ? 1e6 : 0;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const k = r * N + c;
      if (!water[k]) continue;
      let d = dist[k];
      if (c === 0 || r === 0) d = Math.min(d, 1);
      if (c > 0) d = Math.min(d, dist[k - 1] + 1);
      if (r > 0) d = Math.min(d, dist[k - N] + 1);
      if (r > 0 && c > 0) d = Math.min(d, dist[k - N - 1] + 1.414);
      if (r > 0 && c < N - 1) d = Math.min(d, dist[k - N + 1] + 1.414);
      dist[k] = d;
    }
    yield true;
    for (let r = N - 1; r >= 0; r--) for (let c = N - 1; c >= 0; c--) {
      const k = r * N + c;
      if (!water[k]) continue;
      let d = dist[k];
      if (c === N - 1 || r === N - 1) d = Math.min(d, 1);
      if (c < N - 1) d = Math.min(d, dist[k + 1] + 1);
      if (r < N - 1) d = Math.min(d, dist[k + N] + 1);
      if (r < N - 1 && c < N - 1) d = Math.min(d, dist[k + N + 1] + 1.414);
      if (r < N - 1 && c > 0) d = Math.min(d, dist[k + N - 1] + 1.414);
      dist[k] = d;
    }
    yield true;
    // 5) lakes: level from the terrain at the deepest cell
    const lakes: { id: number; level: number; deep: number }[] = [];
    for (let id = 0; id < sizes.length; id++) {
      if (sizes[id] < MIN_LAKE_CELLS) continue;
      let deep = -1, dd = -1;
      for (let i = 0; i < N * N; i++) if (comp[i] === id && dist[i] > dd) { dd = dist[i]; deep = i; }
      lakes.push({ id, level: NaN, deep });
      yield true;
    }
    const cellX = (k: number) => minX + ((k % N) + 0.5) * CELL;
    const cellZ = (k: number) => minZ + (((k / N) | 0) + 0.5) * CELL;
    for (const L of lakes) {
      const tw = now();
      while (Number.isNaN(L.level) && now() - tw < 8000) {
        // terrain may still be streaming in after a teleport: try the deepest cell, then a few others of the lake
        let h = this.ctx.heightNow(cellX(L.deep), cellZ(L.deep));
        if (h === null) h = this.ctx.heightNow(cellX(L.deep) + CELL * 3, cellZ(L.deep));
        if (h !== null) L.level = h; else yield false;
      }
    }
    // 6) piers: nearest shore-near water cell to each town / village
    const piers = new Map<number, number[]>();
    for (const t of tiles) {
      const P = t.places;
      for (let i = 0; i < P.classes.length; i++) {
        const cls = P.classes[i];
        if (cls < 1 || cls > 4) continue; // city, town, village, hamlet
        const x = t.originX + P.coords[2 * i], z = t.originZ + P.coords[2 * i + 1];
        const c0 = Math.floor((x - minX) / CELL), r0 = Math.floor((z - minZ) / CELL);
        let best = -1, bd = Infinity;
        for (let dr = -14; dr <= 14; dr++) for (let dc = -14; dc <= 14; dc++) {
          const r = r0 + dr, c = c0 + dc;
          if (r < 0 || c < 0 || r >= N || c >= N) continue;
          const k = r * N + c;
          if (comp[k] < 0 || sizes[comp[k]] < MIN_LAKE_CELLS || dist[k] < 1.9 || dist[k] > 3.5) continue;
          const d = dr * dr + dc * dc;
          if (d < bd) { bd = d; best = k; }
        }
        if (best < 0) continue;
        const id = comp[best];
        const l = piers.get(id) ?? [];
        if (l.length < 10 && !l.some((k) => Math.abs((k % N) - (best % N)) + Math.abs(((k / N) | 0) - ((best / N) | 0)) < 6)) l.push(best);
        piers.set(id, l);
      }
      yield true;
    }
    // 7) routes between neighbouring piers (A* over water ≥ 2 cells from shore), string-pulled + smoothed
    const routes: Route[] = [];
    const areas: Area[] = [];
    for (const L of lakes) {
      if (Number.isNaN(L.level)) continue;
      const pl = piers.get(L.id) ?? [];
      const pairs: [number, number][] = [];
      for (let i = 0; i < pl.length; i++) {
        const others = pl.map((k, j) => [j, (k % N - pl[i] % N) ** 2 + (((k / N) | 0) - ((pl[i] / N) | 0)) ** 2] as [number, number]).filter((e) => e[0] !== i).sort((a, b) => a[1] - b[1]);
        for (const [j] of others.slice(0, 2)) if (i < j || !others.slice(0, 2).some((e) => e[0] === i)) pairs.push(i < j ? [i, j] : [j, i]);
      }
      const uniq = [...new Set(pairs.map((p) => p[0] * 1000 + p[1]))].slice(0, 6);
      const endpoints: [number, number][] = uniq.map((u) => [pl[Math.floor(u / 1000)], pl[u % 1000]] as [number, number]);
      if (!endpoints.length && sizes[L.id] > 600) {
        // no piers known (villages missing in the z12 data): shuttle between the two far ends of the lake
        const far = (from: number) => {
          let best = -1, bd = -1;
          const c0 = from % N, r0 = (from / N) | 0;
          for (let i = 0; i < N * N; i++) {
            if (comp[i] !== L.id || dist[i] < 2.5) continue;
            const d = ((i % N) - c0) ** 2 + (((i / N) | 0) - r0) ** 2;
            if (d > bd) { bd = d; best = i; }
          }
          return best;
        };
        const p1 = far(L.deep), p2 = p1 >= 0 ? far(p1) : -1;
        if (p1 >= 0 && p2 >= 0 && p1 !== p2) endpoints.push([p1, p2]);
        yield true;
      }
      for (const [a, b] of endpoints) {
        const path = astar(a, b, dist, comp, L.id);
        yield true;
        if (!path || path.length < 2) continue;
        const pts = smooth(stringPull(path, dist), minX, minZ);
        const cum = new Float64Array(pts.length / 2);
        for (let k = 1; k < cum.length; k++) cum[k] = cum[k - 1] + Math.hypot(pts[2 * k] - pts[2 * k - 2], pts[2 * k + 1] - pts[2 * k - 1]);
        const len = cum[cum.length - 1];
        if (len < 1500) continue;
        const seed = hashInts(a, b, 5);
        routes.push({ pts, cum, len, level: L.level, seed, ships: len > 9000 ? 2 : 1, scale: hash01(seed, 2) < 0.5 ? 1 : 0.72 });
      }
      // sailing / motorboat areas near piers (or the lake centre)
      const centres = pl.length ? pl : [L.deep];
      for (let i = 0; i < Math.min(4, centres.length); i++) {
        const k0 = centres[i];
        // move out from the pier to water ≥ 3 cells from shore
        let best = -1, bd = -1;
        const c0 = k0 % N, r0 = (k0 / N) | 0;
        for (let dr = -8; dr <= 8; dr++) for (let dc = -8; dc <= 8; dc++) {
          const r = r0 + dr, c = c0 + dc;
          if (r < 0 || c < 0 || r >= N || c >= N) continue;
          const k = r * N + c;
          if (comp[k] !== L.id) continue;
          const score = Math.min(dist[k], 6) - Math.hypot(dr, dc) * 0.25;
          if (score > bd) { bd = score; best = k; }
        }
        if (best < 0 || dist[best] < 2.5) continue;
        const seed = hashInts(best, 11);
        areas.push({ x: cellX(best), z: cellZ(best), r: Math.min(700, (dist[best] - 1) * CELL * 0.85), level: L.level, seed, n: 3 + Math.floor(hash01(seed, 1) * 6), sail: true });
        areas.push({ x: cellX(best), z: cellZ(best), r: Math.min(900, (dist[best] - 1) * CELL * 0.85), level: L.level, seed: seed + 1, n: 1 + Math.floor(hash01(seed, 2) * 3), sail: false });
      }
      yield true;
    }
    this.nextRoutes = routes;
    this.nextAreas = areas;
  }

  // ------------------------------------------------------------------ drawing
  private draw(ctx: LifeContext) {
    const st = this.settings;
    const cx = ctx.cam[0], cy = ctx.cam[1], cz = ctx.cam[2];
    const B = ctx.meshes.batches, sp = ctx.sprites;
    const T = ctx.clock;
    const md2 = st.meshDistance * st.meshDistance;
    const lightD2 = 14000 * 14000;
    const ferry = ferryActivity(ctx.day, ctx.hour);
    const leisure = boatingActivity(ctx.day, ctx.hour) * st.density;
    const lights = ctx.lights;
    const ps = st.wakes ? ctx.particles : null;
    this.emitBudget = Math.min(this.emitBudget + ctx.dt * 120, 60);
    let n = 0;
    // passenger ships
    for (const r of this.routes) {
      for (let k = 0; k < r.ships; k++) {
        if (hash01(r.seed, k, 3) > ferry * 1.2) continue;
        const v = 7.5, dwell = 150;
        const legT = r.len / v + dwell;
        const period = 2 * legT;
        const ph = pmod(T + (k * period) / r.ships + hash01(r.seed, 4) * period, period);
        const back = ph >= legT;
        const lt = back ? ph - legT : ph;
        // eased leg: accelerate / brake over 60 s
        const tm = Math.max(0, lt - dwell / 2), runT = r.len / v;
        const u = Math.min(1, tm / runT);
        const e = easeLeg(u, 60 / runT);
        const s = back ? r.len * (1 - e) : r.len * e;
        routePoint(r, s, _p);
        const hdg = back ? _p.h + Math.PI : _p.h;
        const moving = u > 0 && u < 1;
        const rx = _p.x - cx, ry = r.level - cy, rz = _p.z - cz;
        const d2 = rx * rx + rz * rz;
        if (d2 < md2 && ctx.visible(rx, ry, rz, 40 * r.scale)) {
          quatHPR(_q, 0, hdg, 0, Math.sin(T * 0.4 + k) * 0.01);
          B[MeshId.STEAMER].push(rx, ry, rz, r.scale, _q, 0, 0.8, 0.8, 0.78, 0, lights);
          n++;
        }
        if (moving && ps && d2 < 2500 * 2500 && this.emitBudget > 1) this.wake(ps, _p.x, r.level, _p.z, hdg, 31 * r.scale, v, 4.5 * r.scale, 2);
        if (lights > 0.01 && d2 < lightD2) this.navLights(sp, rx, ry, rz, hdg, 31 * r.scale, 4.4 * r.scale, 11 * r.scale, lights, 1);
      }
    }
    // leisure boats
    const wind = ctx.wind;
    const ws = Math.hypot(wind[0], wind[2]);
    for (const a of this.areas) {
      const rx0 = a.x - cx, rz0 = a.z - cz;
      if (rx0 * rx0 + rz0 * rz0 > (st.meshDistance + a.r) ** 2 && lights < 0.01) continue;
      for (let i = 0; i < a.n; i++) {
        const seed = hashInts(a.seed, i);
        if (hash01(seed, 1) > leisure * (a.sail ? 1 : 0.8)) continue;
        // closed loop: ellipse around a point inside the area
        const ang0 = hash01(seed, 2) * Math.PI * 2;
        const off = a.r * 0.45 * Math.sqrt(hash01(seed, 3));
        const ccx = a.x + Math.cos(ang0) * off, ccz = a.z + Math.sin(ang0) * off;
        const R1 = Math.max(60, (a.r - off) * (0.35 + 0.4 * hash01(seed, 4))), R2 = R1 * (0.45 + 0.4 * hash01(seed, 5));
        const speed = a.sail ? 2.2 + ws * 0.25 + hash01(seed, 6) : 9 + 5 * hash01(seed, 6);
        const rot = hash01(seed, 7) * Math.PI;
        const w = speed / ((R1 + R2) / 2) * (hash01(seed, 8) < 0.5 ? 1 : -1);
        const th = T * w + hash01(seed, 9) * 6.283;
        const ex = Math.cos(th) * R1, ez = Math.sin(th) * R2;
        const tx = -Math.sin(th) * R1 * w, tz = Math.cos(th) * R2 * w;
        const cr = Math.cos(rot), sr = Math.sin(rot);
        const x = ccx + ex * cr - ez * sr, z = ccz + ex * sr + ez * cr;
        const vx = tx * cr - tz * sr, vz = tx * sr + tz * cr;
        const hdg = Math.atan2(vx, -vz);
        const rx = x - cx, ry = a.level - cy, rz = z - cz;
        const d2 = rx * rx + rz * rz;
        let roll = 0;
        if (a.sail) {
          // heel to leeward: wind component across the boat (right = (cos h, sin h))
          const cross = wind[0] * Math.cos(hdg) + wind[2] * Math.sin(hdg);
          roll = Math.max(-0.42, Math.min(0.42, cross * 0.045 + Math.sign(cross || 1) * 0.04));
        }
        if (d2 < md2 && ctx.visible(rx, ry, rz, 12)) {
          quatHPR(_q, 0, hdg, a.sail ? 0 : 0.05, roll + Math.sin(T * 1.3 + i) * 0.02);
          B[a.sail ? MeshId.SAILBOAT : MeshId.MOTORBOAT].push(rx, ry, rz, 1, _q, 0, 0.82, 0.82, 0.8, 0, lights);
          n++;
        }
        if (!a.sail && ps && d2 < 1800 * 1800 && this.emitBudget > 1) this.wake(ps, x, a.level, z, hdg, 3.1, speed, 1.0, 1);
        if (lights > 0.01 && d2 < lightD2 && !a.sail) this.navLights(sp, rx, ry, rz, hdg, 3.1, 1.1, 1.6, lights, 0.35);
      }
    }
    this.stats.routes = this.routes.length; this.stats.areas = this.areas.length; this.stats.boats = n;
  }

  private wake(ps: NonNullable<LifeContext['particles']>, x: number, y: number, z: number, hdg: number, halfLen: number, speed: number, halfW: number, count: number) {
    const fx = Math.sin(hdg), fz = -Math.cos(hdg), sx = Math.cos(hdg), sz = Math.sin(hdg);
    for (let i = 0; i < count; i++) {
      const side = i & 1 ? 1 : -1;
      _w[0] = x - fx * halfLen + sx * halfW * side * Math.random();
      _w[1] = y + 0.15;
      _w[2] = z - fz * halfLen + sz * halfW * side * Math.random();
      _v[0] = sx * side * speed * 0.15 - fx * speed * 0.1; _v[1] = 0; _v[2] = sz * side * speed * 0.15 - fz * speed * 0.1;
      ps.emit(FOAM, _w, _v, { size: halfW * 0.8 });
      this.emitBudget--;
    }
  }

  private navLights(sp: LifeContext['sprites'], rx: number, ry: number, rz: number, hdg: number, halfLen: number, halfW: number, mast: number, k: number, size: number) {
    const fx = Math.sin(hdg), fz = -Math.cos(hdg), sx = Math.cos(hdg), sz = Math.sin(hdg);
    const I = LIFE_CD.navLight * CD_TO_RAD * 2.5 * k * size; // masthead / sidelights, ~100 cd
    // masthead white (forward 225°), sidelights red port / green starboard, stern white
    sp.light(rx + fx * halfLen * 0.4, ry + mast, rz + fz * halfLen * 0.4, 0.15, I, I, I * 0.9, 1.2, fx, 0, fz, 1, 0.1);
    sp.light(rx - sx * halfW + fx * halfLen * 0.3, ry + 2 * size, rz - sz * halfW + fz * halfLen * 0.3, 0.12, I, I * 0.03, I * 0.02, 1.1, -sx, 0, -sz, 1, 0.05);
    sp.light(rx + sx * halfW + fx * halfLen * 0.3, ry + 2 * size, rz + sz * halfW + fz * halfLen * 0.3, 0.12, I * 0.05, I, I * 0.3, 1.1, sx, 0, sz, 1, 0.05);
    sp.light(rx - fx * halfLen, ry + 1.5 * size, rz - fz * halfLen, 0.12, I * 0.8, I * 0.8, I * 0.7, 1.1, -fx, 0, -fz, 1, 0.1);
  }

  dispose() { this.routes = []; this.areas = []; this.job = null; }
}

/** Smooth trapezoidal leg profile: u (0..1 time) → distance fraction with accel/decel phases of fraction a. */
export function easeLeg(u: number, a: number): number {
  a = Math.min(0.45, Math.max(1e-3, a));
  const vmax = 1 / (1 - a);
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (u < a) return 0.5 * vmax * (u * u) / a;
  if (u > 1 - a) { const r = 1 - u; return 1 - 0.5 * vmax * (r * r) / a; }
  return 0.5 * vmax * a + vmax * (u - a);
}

function routePoint(r: Route, s: number, out: { x: number; z: number; h: number }) {
  const c = r.cum;
  let lo = 0, hi = c.length - 1;
  s = Math.max(0, Math.min(r.len, s));
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m; }
  const t = (s - c[lo]) / (c[hi] - c[lo] || 1);
  const P = r.pts;
  out.x = P[2 * lo] + (P[2 * hi] - P[2 * lo]) * t;
  out.z = P[2 * lo + 1] + (P[2 * hi + 1] - P[2 * lo + 1]) * t;
  out.h = Math.atan2(P[2 * hi] - P[2 * lo], -(P[2 * hi + 1] - P[2 * lo + 1]));
}

/** A* on the grid (8-neighbour) over cells of lake `id` that are ≥ 2 cells from shore (endpoints may be closer). Binary heap. */
function astar(a: number, b: number, dist: Float32Array, comp: Int32Array, id: number): number[] | null {
  const g = new Map<number, number>();
  const from = new Map<number, number>();
  const heapF: number[] = [], heapK: number[] = [];
  const push = (f: number, k: number) => {
    let i = heapF.length;
    heapF.push(f); heapK.push(k);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= f) break;
      heapF[i] = heapF[p]; heapK[i] = heapK[p]; i = p;
    }
    heapF[i] = f; heapK[i] = k;
  };
  const pop = () => {
    const k0 = heapK[0];
    const f = heapF.pop()!, k = heapK.pop()!;
    const n = heapF.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && heapF[c + 1] < heapF[c]) c++;
        if (heapF[c] >= f) break;
        heapF[i] = heapF[c]; heapK[i] = heapK[c]; i = c;
      }
      heapF[i] = f; heapK[i] = k;
    }
    return k0;
  };
  push(0, a);
  g.set(a, 0);
  const bc = b % N, br = (b / N) | 0, ac = a % N, ar = (a / N) | 0;
  const h = (k: number) => Math.hypot((k % N) - bc, ((k / N) | 0) - br);
  const ok = (k: number) => comp[k] === id && (dist[k] >= 2 || h(k) < 4 || Math.hypot((k % N) - ac, ((k / N) | 0) - ar) < 4);
  let iter = 0;
  const closed = new Set<number>();
  while (heapF.length && iter++ < 90000) {
    const k = pop();
    if (closed.has(k)) continue;
    closed.add(k);
    if (k === b) {
      const path = [k];
      let c = k;
      while (from.has(c)) { c = from.get(c)!; path.push(c); }
      return path.reverse();
    }
    const c0 = k % N, r0 = (k / N) | 0, gk = g.get(k)!;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      if (!dr && !dc) continue;
      const r = r0 + dr, c = c0 + dc;
      if (r < 0 || c < 0 || r >= N || c >= N) continue;
      const n = r * N + c;
      if (closed.has(n) || !ok(n)) continue;
      const ng = gk + (dr && dc ? 1.414 : 1) + (dist[n] < 3 ? 0.6 : 0);
      if (ng < (g.get(n) ?? Infinity)) { g.set(n, ng); from.set(n, k); push(ng + h(n), n); }
    }
  }
  return null;
}

/** Remove intermediate cells while the straight segment stays over water ≥ 1.5 cells from shore. */
function stringPull(path: number[], dist: Float32Array): number[] {
  const out = [path[0]];
  let i = 0;
  while (i < path.length - 1) {
    let j = path.length - 1;
    for (; j > i + 1; j--) if (clearLine(path[i], path[j], dist)) break;
    out.push(path[j]);
    i = j;
  }
  return out;
}
function clearLine(a: number, b: number, dist: Float32Array) {
  const ac = a % N, ar = (a / N) | 0, bc = b % N, br = (b / N) | 0;
  const n = Math.ceil(Math.hypot(bc - ac, br - ar) * 2);
  for (let i = 1; i < n; i++) {
    const c = Math.round(ac + ((bc - ac) * i) / n), r = Math.round(ar + ((br - ar) * i) / n);
    if (dist[r * N + c] < 1.5 && i > 4 && i < n - 4) return false;
  }
  return true;
}
/** Cells → world points, Chaikin-smoothed twice. */
function smooth(cells: number[], minX: number, minZ: number): Float64Array {
  let p: number[] = [];
  for (const k of cells) p.push(minX + ((k % N) + 0.5) * CELL, minZ + (((k / N) | 0) + 0.5) * CELL);
  for (let it = 0; it < 2; it++) {
    const q: number[] = [p[0], p[1]];
    for (let i = 0; i < p.length / 2 - 1; i++) {
      const ax = p[2 * i], az = p[2 * i + 1], bx = p[2 * i + 2], bz = p[2 * i + 3];
      q.push(ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25, ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75);
    }
    q.push(p[p.length - 2], p[p.length - 1]);
    p = q;
  }
  return Float64Array.from(p);
}

