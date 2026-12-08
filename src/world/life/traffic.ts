// Road traffic: cars, vans, trucks, buses and yellow PostAuto coaches driving on the stitched road network,
// right-hand traffic with lane offsets, class speeds, time-of-day density, head/tail lights + light pools at night.
import { LineFlag, RoadClass } from '../vector/classes';
import type { VectorTile } from '../vector/types';
import { now, TileTracker, keyOf, type LifeContext } from './context';
import { trafficDensity } from './density';
import { CD_TO_RAD, LIFE_CD, unitLuminance } from './photometry';
import { advance, fillHeights, heightsReady, LineNetwork, samplePiece, type Cursor, type JunctionPolicy, type NetPiece, type PathPoint } from './network';
import { MeshId } from './render/meshes';
import { hash01, hashInts, quatHPR, Rng, weighted } from './util';

/** Cruise speed per road class (m/s). */
export const ROAD_SPEED: Record<number, number> = {
  [RoadClass.MOTORWAY]: 33, [RoadClass.TRUNK]: 25, [RoadClass.PRIMARY]: 22, [RoadClass.SECONDARY]: 19.5,
  [RoadClass.TERTIARY]: 16.5, [RoadClass.MINOR]: 13.5, [RoadClass.SERVICE]: 7,
};
/** Peak (rush hour) vehicles per km and carriageway direction. */
export const ROAD_DENSITY: Record<number, number> = {
  [RoadClass.MOTORWAY]: 24, [RoadClass.TRUNK]: 14, [RoadClass.PRIMARY]: 9, [RoadClass.SECONDARY]: 5.5,
  [RoadClass.TERTIARY]: 3.5, [RoadClass.MINOR]: 1.4, [RoadClass.SERVICE]: 0.5,
};
const LANE_W: Record<number, number> = {
  [RoadClass.MOTORWAY]: 3.75, [RoadClass.TRUNK]: 3.6, [RoadClass.PRIMARY]: 3.4, [RoadClass.SECONDARY]: 3.2,
  [RoadClass.TERTIARY]: 3.0, [RoadClass.MINOR]: 2.8, [RoadClass.SERVICE]: 2.5,
};
const isMajor = (c: number) => c >= RoadClass.MOTORWAY && c <= RoadClass.SECONDARY;
const isMinor = (c: number) => c >= RoadClass.TERTIARY && c <= RoadClass.SERVICE;

// Realistic Swiss car colour palette (linear RGB), weighted.
const CAR_COLORS: readonly (readonly [number, readonly [number, number, number]])[] = [
  [22, [0.78, 0.78, 0.76]], [18, [0.018, 0.018, 0.02]], [18, [0.16, 0.165, 0.17]], [14, [0.42, 0.43, 0.44]],
  [6, [0.02, 0.045, 0.14]], [5, [0.05, 0.14, 0.42]], [7, [0.42, 0.02, 0.02]], [3, [0.03, 0.1, 0.05]],
  [3, [0.42, 0.35, 0.25]], [1.5, [0.7, 0.5, 0.04]], [1, [0.6, 0.18, 0.02]], [1.5, [0.25, 0.27, 0.3]],
];
const TRUCK_COLORS: readonly (readonly [number, readonly [number, number, number]])[] = [
  [30, [0.8, 0.8, 0.78]], [12, [0.45, 0.03, 0.02]], [10, [0.04, 0.1, 0.35]], [6, [0.03, 0.15, 0.05]], [6, [0.7, 0.45, 0.02]], [10, [0.15, 0.15, 0.16]],
];
const BUS_COLORS: readonly (readonly [number, readonly [number, number, number]])[] = [
  [10, [0.04, 0.12, 0.42]], [8, [0.5, 0.04, 0.03]], [10, [0.78, 0.78, 0.76]], [4, [0.05, 0.25, 0.08]],
];
const POSTAUTO: readonly [number, number, number] = [0.85, 0.58, 0.015];

type Mix = readonly (readonly [number, number])[];
const MIX_MOTORWAY: Mix = [[34, MeshId.CAR_SEDAN], [22, MeshId.CAR_HATCH], [20, MeshId.CAR_ESTATE], [8, MeshId.VAN], [6, MeshId.TRUCK], [10, MeshId.SEMI]];
const MIX_MAIN: Mix = [[34, MeshId.CAR_SEDAN], [26, MeshId.CAR_HATCH], [20, MeshId.CAR_ESTATE], [9, MeshId.VAN], [5, MeshId.TRUCK], [1.5, MeshId.SEMI], [3, MeshId.BUS]];
const MIX_MINOR: Mix = [[30, MeshId.CAR_SEDAN], [32, MeshId.CAR_HATCH], [22, MeshId.CAR_ESTATE], [11, MeshId.VAN], [1.5, MeshId.TRUCK], [3, MeshId.BUS]];
const isHeavy = (m: number) => m === MeshId.TRUCK || m === MeshId.SEMI;

/** Body half length (m) per type for light placement. */
const HALF_LEN: Record<number, number> = {
  [MeshId.CAR_SEDAN]: 2.3, [MeshId.CAR_HATCH]: 2.0, [MeshId.CAR_ESTATE]: 2.35, [MeshId.VAN]: 2.7,
  [MeshId.TRUCK]: 4.75, [MeshId.SEMI]: 8.25, [MeshId.BUS]: 6.0, [MeshId.COACH]: 6.1,
};
const HALF_W: Record<number, number> = {
  [MeshId.CAR_SEDAN]: 0.65, [MeshId.CAR_HATCH]: 0.65, [MeshId.CAR_ESTATE]: 0.68, [MeshId.VAN]: 0.75,
  [MeshId.TRUCK]: 0.95, [MeshId.SEMI]: 0.95, [MeshId.BUS]: 0.97, [MeshId.COACH]: 0.97,
};

export interface Vehicle {
  cur: Cursor;
  net: LineNetwork;
  seed: number;
  mesh: number;
  r: number; g: number; b: number;
  /** Visible iff rank < density level. */
  rank: number;
  heavy: boolean;
  speedF: number;
  lane: number;
  /** Frames to skip between updates (far LOD) and accumulated dt. */
  acc: number;
  /** Last world position / heading / pitch (for rendering + LOD). */
  x: number; y: number; z: number; hdg: number; pitch: number;
  ok: boolean;
  fade: number;
}

export interface TrafficSettings {
  enabled: boolean;
  /** 0..2 multiplier on vehicle density. */
  density: number;
  /** Major roads (motorway..secondary) network radius (m). */
  majorRadius: number;
  /** Minor roads radius (m). */
  minorRadius: number;
  /** Mesh draw distance (m). */
  meshDistance: number;
  /** Light sprite distance (m). */
  lightDistance: number;
  maxVehicles: number;
}

const policy: JunctionPolicy = (from, cands, seed) => {
  if (!cands.length) return -1;
  // weight: same class strongly preferred, bigger roads slightly, random
  let best = -1, bs = -Infinity;
  for (let i = 0; i < cands.length; i++) {
    const p = cands[i].piece;
    const r = ((Math.imul(seed ^ p.seed, 0x9e3779b1) >>> 0) / 4294967296);
    const s = (p.cls === from.cls ? 1.4 : 0) + (p.cls < from.cls ? 0.3 : 0) + r;
    if (s > bs) { bs = s; best = i; }
  }
  return best;
};

/** Night photometry (engine radiance, see photometry.ts): headlight lens, tail light, headlight spot on the road (centre). */
const HEAD_RAD = LIFE_CD.headLens * CD_TO_RAD;
const TAIL_RAD = LIFE_CD.tailLens * CD_TO_RAD;
const HEAD_SPOT = unitLuminance([1, 0.95, 0.85]).map((c) => c * LIFE_CD.headSpot * CD_TO_RAD) as [number, number, number];

const _pp: PathPoint = { x: 0, z: 0, heading: 0, y: 0 };
const _pq: PathPoint = { x: 0, z: 0, heading: 0, y: 0 };
const _q = new Float32Array(4);

interface Ingest { tile: VectorTile; next: number; net: LineNetwork; accept: (c: number, f: number) => boolean }

export class RoadTraffic {
  readonly settings: TrafficSettings = { enabled: true, density: 1, majorRadius: 12000, minorRadius: 3500, meshDistance: 2500, lightDistance: 15000, maxVehicles: 4500 };
  readonly major = new LineNetwork({ maxSegment: 40 });
  readonly minor = new LineNetwork({ maxSegment: 30 });
  private trMajor = new TileTracker();
  private trMinor = new TileTracker();
  private jobs: Ingest[] = [];
  readonly vehicles: Vehicle[] = [];
  private target = 0;
  private syncT = 0;
  private rng = new Rng(7);
  private spawnPool: NetPiece[] = [];
  private spawnCum: number[] = [];
  private poolVersion = -1;
  private poolT = 0;
  private frameNo = 0;
  /** Count of vehicles drawn as meshes / light pairs last frame (stats). */
  stats = { vehicles: 0, meshes: 0, lights: 0, pieces: 0 };

  update(ctx: LifeContext) {
    const st = this.settings;
    if (!st.enabled || !ctx.vector) { this.vehicles.length = 0; return; }
    this.frameNo++;
    const cx = ctx.cam[0], cz = ctx.cam[2];
    // ---- tile sync (4 Hz)
    this.syncT -= ctx.dt;
    if (this.syncT <= 0) {
      this.syncT = 0.25;
      this.trMajor.sync(ctx.vector, cx, cz, st.majorRadius, ctx.zoom);
      for (const t of this.trMajor.removed) this.dropTile(this.major, keyOf(t));
      for (const t of this.trMajor.added) this.jobs.push({ tile: t, next: 0, net: this.major, accept: (c, f) => isMajor(c) && !(f & LineFlag.FORD) });
      if (ctx.zoom === 14) {
        this.trMinor.sync(ctx.vector, cx, cz, st.minorRadius, 14);
        for (const t of this.trMinor.removed) this.dropTile(this.minor, keyOf(t));
        for (const t of this.trMinor.added) this.jobs.push({ tile: t, next: 0, net: this.minor, accept: (c, f) => isMinor(c) && !(f & (LineFlag.FORD | LineFlag.UNPAVED)) });
      } else if (this.trMinor.tiles.size) {
        for (const t of this.trMinor.tiles.values()) this.dropTile(this.minor, keyOf(t));
        this.trMinor.clear();
      }
    }
    // ---- time-sliced ingestion
    let first = true;
    while (this.jobs.length && (first || now() < ctx.deadline)) {
      first = false;
      const j = this.jobs[0];
      const k = keyOf(j.tile);
      const tracked = (j.net === this.major ? this.trMajor : this.trMinor).tiles.get(k) === j.tile;
      if (!tracked) { this.jobs.shift(); continue; }
      const n = j.tile.roads.lineOffsets.length - 1;
      const before = j.net.piecesOfTile(k).length;
      j.next = j.net.addLines(k, j.tile.roads, j.tile.originX, j.tile.originZ, j.accept, j.next, 150);
      const list = j.net.piecesOfTile(k);
      for (let i = before; i < list.length; i++) this.onPiece(list[i], ctx);
      if (j.next >= n) this.jobs.shift();
    }
    // ---- population control
    const level = trafficDensity(ctx.hour);
    const heavyLevel = trafficDensity(ctx.hour, true);
    this.balance(ctx);
    // ---- simulate + draw
    const meshD2 = st.meshDistance * st.meshDistance, lightD2 = st.lightDistance * st.lightDistance;
    const lights = ctx.lights;
    let nm = 0, nl = 0;
    const B = ctx.meshes.batches;
    const sp = ctx.sprites;
    const camY = ctx.cam[1];
    for (let i = this.vehicles.length - 1; i >= 0; i--) {
      const v = this.vehicles[i];
      if (!v.cur.piece.alive) { this.kill(i); continue; }
      const lvl = v.heavy ? heavyLevel : level;
      if (v.rank >= lvl * Math.min(1, st.density)) { v.ok = false; continue; }
      // LOD: far vehicles step every 4th frame
      const dx = v.x - cx, dz = v.z - cz;
      const d2 = dx * dx + dz * dz;
      v.acc += ctx.dt;
      const far = d2 > 3000 * 3000;
      if (far && ((this.frameNo + i) & 3) !== 0 && v.ok) continue;
      const p0 = v.cur.piece;
      const spd = (ROAD_SPEED[p0.cls] ?? 12) * v.speedF;
      const ok = advance(v.cur, v.net, spd * v.acc, policy, v.seed);
      v.acc = 0;
      if (!ok && !this.respawn(v, ctx)) { this.kill(i); continue; }
      this.place(v, ctx);
      if (!v.ok) continue;
      v.fade = Math.min(1, v.fade + ctx.dt * 0.5);
      const rx = v.x - cx, ry = v.y - camY, rz = v.z - cz;
      const dd2 = rx * rx + rz * rz;
      if (dd2 < meshD2 && ctx.visible(rx, ry, rz, 9)) {
        quatHPR(_q, 0, v.hdg, v.pitch, 0);
        if (B[v.mesh].push(rx, ry, rz, 1, _q, 0, v.r, v.g, v.b, 0, lights)) nm++;
      }
      if (lights > 0.01 && dd2 < lightD2 && ctx.visible(rx, ry, rz, 30)) {
        nl += this.drawLights(v, rx, ry, rz, Math.sqrt(dd2 + ry * ry), lights * v.fade, sp);
      }
    }
    this.stats.vehicles = this.vehicles.length; this.stats.meshes = nm; this.stats.lights = nl;
    this.stats.pieces = this.major.pieces.size + this.minor.pieces.size;
  }

  private drawLights(v: Vehicle, rx: number, ry: number, rz: number, dist: number, k: number, sp: LifeContext['sprites']): number {
    const fx = Math.sin(v.hdg), fz = -Math.cos(v.hdg);
    const sx = Math.cos(v.hdg), sz = Math.sin(v.hdg);
    const hl = HALF_LEN[v.mesh] ?? 2.3, hw = HALF_W[v.mesh] ?? 0.65;
    const yl = isHeavy(v.mesh) || v.mesh === MeshId.BUS || v.mesh === MeshId.COACH ? 0.8 : 0.68;
    const slope = Math.sin(v.pitch);
    const fy = slope;
    const hx = rx + fx * hl, hz = rz + fz * hl, hy = ry + yl + slope * hl;
    const tx = rx - fx * (hl + 0.05), tz = rz - fz * (hl + 0.05), ty = ry + yl + 0.1 - slope * hl;
    const head = HEAD_RAD * k, tail = TAIL_RAD * k;
    let n = 0;
    if (dist < 1800) {
      for (const s of [-1, 1]) {
        sp.light(hx + sx * hw * s, hy, hz + sz * hw * s, 0.13, head, head * 0.97, head * 0.9, 1.4, fx, fy, fz, 5, 0.04);
        sp.light(tx + sx * hw * s, ty, tz + sz * hw * s, 0.1, tail, tail * 0.05, tail * 0.02, 1.2, -fx, -fy, -fz, 1.5, 0.15);
        n += 2;
      }
      if (dist < 700) sp.pool(hx, ry, hz, 26, fx, fz, HEAD_SPOT[0] * k, HEAD_SPOT[1] * k, HEAD_SPOT[2] * k, 0.16, 0);
    } else {
      sp.light(hx, hy, hz, 0.25, head * 1.9, head * 1.85, head * 1.7, 1.3, fx, fy, fz, 3, 0.05);
      sp.light(tx, ty, tz, 0.2, tail * 1.9, tail * 0.08, tail * 0.04, 1.2, -fx, -fy, -fz, 1.2, 0.2);
      n += 2;
    }
    return n;
  }

  /** Position, height and pitch of a vehicle from its cursor. Sets v.ok. */
  private place(v: Vehicle, ctx: LifeContext) {
    const p = v.cur.piece;
    if (p.flags & LineFlag.TUNNEL) { v.ok = false; samplePiece(p, v.cur.s, _pp); v.x = _pp.x; v.z = _pp.z; return; }
    if (!heightsReady(p)) {
      const dx = p.mx - ctx.cam[0], dz = p.mz - ctx.cam[2];
      const calls = fillHeights(p, ctx.height, Math.min(ctx.heightBudget, 64), Math.hypot(dx, dz));
      ctx.heightBudget -= calls;
      if (Number.isNaN(p.h[p.h.length - 1])) { v.ok = false; samplePiece(p, v.cur.s, _pp); v.x = _pp.x; v.z = _pp.z; return; }
    }
    samplePiece(p, v.cur.s, _pp);
    const ahead = Math.min(p.len, Math.max(0, v.cur.s + v.cur.dir * 3));
    samplePiece(p, ahead, _pq);
    const y = _pp.y, y2 = _pq.y;
    const hdg = v.cur.dir > 0 ? _pp.heading : _pp.heading + Math.PI;
    const oneway = (p.flags & LineFlag.ONEWAY) !== 0;
    const lw = LANE_W[p.cls] ?? 3;
    let off: number;
    if (oneway) off = p.cls <= RoadClass.TRUNK ? (v.lane - 0.5) * lw : 0;
    else off = lw * 0.5;
    v.x = _pp.x + Math.cos(hdg) * off;
    v.z = _pp.z + Math.sin(hdg) * off;
    v.y = y;
    v.hdg = hdg;
    const dl = Math.abs(ahead - v.cur.s);
    v.pitch = dl > 0.5 ? Math.atan2(y2 - y, dl) : 0;
    // terrain cache refresh once the camera came much closer than when the heights were sampled
    const camD = Math.hypot(p.mx - ctx.cam[0], p.mz - ctx.cam[2]);
    if (p.hDist > 1500 && camD < p.hDist * 0.25 && ctx.heightBudget > p.h.length) { p.hNext = 0; p.hDist = camD; }
    v.ok = true;
  }

  private onPiece(p: NetPiece, ctx: LifeContext) {
    const dens = ROAD_DENSITY[p.cls] ?? 0;
    const oneway = (p.flags & LineFlag.ONEWAY) !== 0;
    const lanes = oneway ? 1 : 2;
    const exp = (p.len / 1000) * dens * lanes * Math.min(2, this.settings.density);
    const n = Math.floor(exp + hash01(p.seed, 99));
    p.user = n;
    this.target += n;
    for (let k = 0; k < n && this.vehicles.length < this.settings.maxVehicles; k++) {
      const seed = hashInts(p.seed, k, 17);
      const s = hash01(seed, 1) * p.len;
      const dir: 1 | -1 = oneway ? 1 : hash01(seed, 2) < 0.5 ? 1 : -1;
      this.vehicles.push(this.makeVehicle(p, s, dir, seed, ctx));
    }
  }

  private makeVehicle(p: NetPiece, s: number, dir: 1 | -1, seed: number, ctx: LifeContext): Vehicle {
    const net = isMajor(p.cls) ? this.major : this.minor;
    const mix = p.cls <= RoadClass.TRUNK ? MIX_MOTORWAY : isMajor(p.cls) ? MIX_MAIN : MIX_MINOR;
    let mesh = weighted(mix, hash01(seed, 3));
    let col = weighted(CAR_COLORS, hash01(seed, 4));
    if (isHeavy(mesh) || mesh === MeshId.VAN) col = hash01(seed, 5) < 0.55 ? weighted(TRUCK_COLORS, hash01(seed, 6)) : col;
    if (mesh === MeshId.BUS) {
      // PostAuto on rural / mountain roads, city buses elsewhere
      samplePiece(p, s, _pp);
      const h = ctx.heightNow(_pp.x, _pp.z);
      const rural = p.cls >= RoadClass.SECONDARY;
      if ((h !== null && h > 650 && rural) || hash01(seed, 7) < 0.25) { mesh = MeshId.COACH; col = POSTAUTO; }
      else col = weighted(BUS_COLORS, hash01(seed, 8));
    }
    const heavy = isHeavy(mesh);
    return {
      cur: { piece: p, s, dir }, net, seed, mesh, r: col[0], g: col[1], b: col[2],
      rank: hash01(seed, 9), heavy, speedF: heavy ? 0.78 + 0.06 * hash01(seed, 10) : 0.94 + 0.12 * hash01(seed, 10),
      lane: heavy ? 1 : hash01(seed, 11) < 0.55 ? 1 : 0, acc: 0, x: p.mx, y: 0, z: p.mz, hdg: 0, pitch: 0, ok: false, fade: 1,
    };
  }

  private dropTile(net: LineNetwork, key: number) {
    for (const p of net.piecesOfTile(key)) this.target -= p.user;
    net.removeTile(key);
  }

  private kill(i: number) {
    const last = this.vehicles.length - 1;
    if (i !== last) this.vehicles[i] = this.vehicles[last];
    this.vehicles.pop();
  }

  /** Respawn somewhere else (weighted by slots, preferring pieces away from the camera). */
  private respawn(v: Vehicle, ctx: LifeContext): boolean {
    const p = this.pickSpawnPiece(ctx, v.net);
    if (!p) return false;
    const seed = hashInts(v.seed, this.frameNo, 31);
    v.cur.piece = p; v.cur.s = hash01(seed, 1) * p.len;
    v.cur.dir = (p.flags & LineFlag.ONEWAY) ? 1 : hash01(seed, 2) < 0.5 ? 1 : -1;
    v.net = isMajor(p.cls) ? this.major : this.minor;
    v.fade = 0;
    this.place(v, ctx);
    return true;
  }

  private pickSpawnPiece(ctx: LifeContext, prefer: LineNetwork): NetPiece | null {
    this.poolT -= ctx.dt;
    if (this.poolVersion !== this.major.version + this.minor.version * 1e6 && this.poolT <= 0) {
      this.poolT = 0.5;
      this.poolVersion = this.major.version + this.minor.version * 1e6;
      this.spawnPool.length = 0; this.spawnCum.length = 0;
      let acc = 0;
      for (const net of [this.major, this.minor]) for (const p of net.pieces) {
        if (p.user <= 0 || (p.flags & LineFlag.TUNNEL)) continue;
        acc += p.user;
        this.spawnPool.push(p); this.spawnCum.push(acc);
      }
    }
    void prefer;
    const n = this.spawnPool.length;
    if (!n) return null;
    for (let tries = 0; tries < 6; tries++) {
      const u = this.rng.next() * this.spawnCum[n - 1];
      let lo = 0, hi = n - 1;
      while (lo < hi) { const m = (lo + hi) >> 1; if (this.spawnCum[m] < u) lo = m + 1; else hi = m; }
      const p = this.spawnPool[lo];
      if (!p.alive) continue;
      const d = Math.hypot(p.mx - ctx.cam[0], p.mz - ctx.cam[2]);
      if (d < 1500 && tries < 5) continue; // avoid visible pops near the camera
      return p;
    }
    return null;
  }

  /** Keep the vehicle count near the slot total (after tile changes / dead ends). */
  private balance(ctx: LifeContext) {
    const target = Math.min(this.target, this.settings.maxVehicles);
    let guard = 0;
    while (this.vehicles.length < target && guard++ < 40) {
      const p = this.pickSpawnPiece(ctx, this.major);
      if (!p) break;
      const seed = hashInts(p.seed, this.vehicles.length, this.frameNo);
      const v = this.makeVehicle(p, hash01(seed, 1) * p.len, (p.flags & LineFlag.ONEWAY) ? 1 : hash01(seed, 2) < 0.5 ? 1 : -1, seed, ctx);
      v.fade = 0;
      this.vehicles.push(v);
    }
    guard = 0;
    while (this.vehicles.length > target + 20 && guard++ < 40) {
      // drop the farthest of a few random picks
      let worst = -1, wd = -1;
      for (let k = 0; k < 4; k++) {
        const i = this.rng.int(this.vehicles.length);
        const v = this.vehicles[i];
        const d = (v.x - ctx.cam[0]) ** 2 + (v.z - ctx.cam[2]) ** 2;
        if (d > wd) { wd = d; worst = i; }
      }
      if (worst < 0) break;
      this.kill(worst);
    }
  }

  dispose() { this.major.clear(); this.minor.clear(); this.vehicles.length = 0; this.jobs.length = 0; }
}
