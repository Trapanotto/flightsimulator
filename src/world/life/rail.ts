// Trains on the rail network (SBB regional EMUs, intercity sets, red narrow-gauge mountain trains, slow rack
// railways, funiculars, trams) as articulated car chains following the stitched rail polylines, plus aerial
// ropeways (gondolas / aerial trams) hanging from catenary cables.
import { LineFlag, RailClass } from '../vector/classes';
import type { VectorTile } from '../vector/types';
import { catenaryHeight, catenaryParamForSag } from './catenary';
import { keyOf, now, TileTracker, type LifeContext } from './context';
import { advance, fillHeights, heightsReady, HistoryBuf, isDeadEnd, LineNetwork, pointBehind, samplePiece, type Cursor, type JunctionPolicy, type NetPiece, type PathPoint } from './network';
import { MeshId } from './render/meshes';
import { hash01, hashInts, pmod, quatHPR, weighted } from './util';
import { CD_TO_RAD, LIFE_CD } from './photometry';
const TRAIN_HEAD_RAD = LIFE_CD.trainHead * CD_TO_RAD;
const TAIL_RAD = LIFE_CD.tailLens * CD_TO_RAD;

type Rgb = readonly [number, number, number];
interface CarSpec { mesh: number; len: number; tint: Rgb; flip: boolean; scale: number }
type TrainKind = 'ic' | 'regio' | 'ng' | 'rack' | 'funi' | 'tram';

interface Train {
  kind: TrainKind;
  cur: Cursor;
  hist: HistoryBuf;
  net: LineNetwork;
  seed: number;
  cars: CarSpec[];
  length: number;
  speed: number;
  dwell: number;
  acc: number;
  hx: number; hz: number;
}

const SBB_RED: Rgb = [0.55, 0.025, 0.02];
const WHITE: Rgb = [0.78, 0.78, 0.76];
const RHB_RED: Rgb = [0.42, 0.02, 0.02];
const MOB_BLUE: Rgb = [0.06, 0.1, 0.3];
const RACK_COLORS: readonly (readonly [number, Rgb])[] = [[3, [0.45, 0.03, 0.02]], [2, [0.6, 0.48, 0.03]], [1, [0.08, 0.25, 0.08]], [1, [0.06, 0.14, 0.4]]];
const TRAM_COLORS: readonly (readonly [number, Rgb])[] = [[3, [0.08, 0.2, 0.55]], [2, [0.05, 0.25, 0.06]], [1, [0.55, 0.04, 0.03]], [1, [0.7, 0.55, 0.05]]];

const accept = (c: number, f: number) =>
  (c === RailClass.RAIL || c === RailClass.NARROW_GAUGE || c === RailClass.RACK_RAIL || c === RailClass.FUNICULAR || c === RailClass.TRAM) && !(f & LineFlag.SIDING);

/** Prefer the straightest continuation (smallest heading change) of the same class; -1 (reverse) if all are sharp. */
const railPolicy: JunctionPolicy = (from, cands, seed) => {
  if (!cands.length) return -1;
  const node = cands[0].end === 0 ? cands[0].piece.n0 : cands[0].piece.n1;
  const exitH = exitHeading(from, node === from.n1 ? 1 : 0);
  let best = -1, bs = Infinity;
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    let d = Math.abs(((entryHeading(c.piece, c.end) - exitH + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
    if (c.piece.cls !== from.cls) d += 1.2;
    d += ((Math.imul(seed ^ c.piece.seed, 0x9e3779b1) >>> 0) / 4294967296) * 0.25;
    if (d < bs) { bs = d; best = i; }
  }
  return bs > 2.2 ? -1 : best;
};
/** Travel heading when entering piece p at end e. */
function entryHeading(p: NetPiece, e: 0 | 1) {
  const n = p.pts.length / 2, P = p.pts;
  return e === 0 ? Math.atan2(P[2] - P[0], -(P[3] - P[1])) : Math.atan2(P[2 * n - 4] - P[2 * n - 2], -(P[2 * n - 3] - P[2 * n - 1]));
}
/** Travel heading when leaving piece p through end e. */
function exitHeading(p: NetPiece, e: 0 | 1) {
  const n = p.pts.length / 2, P = p.pts;
  return e === 1 ? Math.atan2(P[2 * n - 2] - P[2 * n - 4], -(P[2 * n - 1] - P[2 * n - 3])) : Math.atan2(P[0] - P[2], -(P[1] - P[3]));
}

const _a: PathPoint = { x: 0, z: 0, heading: 0, y: 0, piece: null };
const _b: PathPoint = { x: 0, z: 0, heading: 0, y: 0, piece: null };
const _q = new Float32Array(4);

export interface RailSettings {
  enabled: boolean;
  density: number;
  radius: number;
  meshDistance: number;
  lightDistance: number;
  maxTrains: number;
  cableCars: boolean;
  cableDistance: number;
}

interface CableLine {
  pts: number[];          // world x,z
  cum: number[];
  support: boolean[];     // vertex is a pylon/station (not a tile seam)
  len: number;
  tram: boolean;
  /** Cable profile every STEP m: cable height, ground height (filled lazily). */
  cable: Float32Array | null;
  ground: Float32Array;
  gNext: number;
  hdg: Float32Array;
  seed: number;
}
const STEP = 25;

export class RailTraffic {
  readonly settings: RailSettings = { enabled: true, density: 1, radius: 14000, meshDistance: 4000, lightDistance: 15000, maxTrains: 60, cableCars: true, cableDistance: 7000 };
  readonly net = new LineNetwork({ maxSegment: 40 });
  readonly cableNet = new LineNetwork({ maxSegment: 1e9, snap: 2 });
  private tracker = new TileTracker();
  private jobs: { tile: VectorTile; next: number }[] = [];
  readonly trains: Train[] = [];
  private cables: CableLine[] = [];
  private cableVersion = -1;
  private syncT = 0;
  stats = { trains: 0, cars: 0, cableLines: 0, cabins: 0 };

  update(ctx: LifeContext) {
    const st = this.settings;
    if (!st.enabled || !ctx.vector) { this.trains.length = 0; return; }
    const cx = ctx.cam[0], cz = ctx.cam[2];
    this.syncT -= ctx.dt;
    if (this.syncT <= 0) {
      this.syncT = 0.3;
      this.tracker.sync(ctx.vector, cx, cz, ctx.zoom === 14 ? st.radius : st.radius * 2, ctx.zoom);
      for (const t of this.tracker.removed) { this.net.removeTile(keyOf(t)); this.cableNet.removeTile(keyOf(t)); }
      for (const t of this.tracker.added) this.jobs.push({ tile: t, next: 0 });
    }
    // at least one ingestion step per frame even when other modules used up the shared slice
    let first = true;
    while (this.jobs.length && (first || now() < ctx.deadline)) {
      first = false;
      const j = this.jobs[0];
      const k = keyOf(j.tile);
      if (this.tracker.tiles.get(k) !== j.tile) { this.jobs.shift(); continue; }
      const before = this.net.piecesOfTile(k).length;
      const n = j.tile.rails.lineOffsets.length - 1;
      if (j.next === 0) this.cableNet.addLines(k, j.tile.rails, j.tile.originX, j.tile.originZ, (c) => c === RailClass.CABLE_CAR);
      j.next = this.net.addLines(k, j.tile.rails, j.tile.originX, j.tile.originZ, accept, j.next, 200);
      const list = this.net.piecesOfTile(k);
      for (let i = before; i < list.length; i++) this.spawnOn(list[i]);
      if (j.next >= n) this.jobs.shift();
    }
    this.updateTrains(ctx);
    if (st.cableCars) this.updateCables(ctx);
  }

  // ------------------------------------------------------------------ trains
  private spawnOn(p: NetPiece) {
    const st = this.settings;
    if (p.flags & LineFlag.TUNNEL) return;
    const perKm = p.cls === RailClass.RAIL ? 0.16 : p.cls === RailClass.NARROW_GAUGE ? 0.2 : p.cls === RailClass.RACK_RAIL ? 0.3 : p.cls === RailClass.TRAM ? 0.7 : 0.6;
    const n = Math.floor((p.len / 1000) * perKm * st.density + hash01(p.seed, 41));
    for (let k = 0; k < n && this.trains.length < st.maxTrains; k++) {
      const seed = hashInts(p.seed, k, 77);
      this.trains.push(this.makeTrain(p, seed));
    }
  }

  private makeTrain(p: NetPiece, seed: number): Train {
    const u = hash01(seed, 1);
    const cars: CarSpec[] = [];
    let kind: TrainKind, speed: number;
    const add = (mesh: number, len: number, tint: Rgb, flip = false, scale = 1) => cars.push({ mesh, len: len * scale, tint, flip, scale });
    if (p.cls === RailClass.RAIL) {
      if (u < 0.35) {
        kind = 'ic'; speed = 33 + 8 * hash01(seed, 2);
        add(MeshId.LOCO, 18.5, SBB_RED);
        const n = 6 + Math.floor(hash01(seed, 3) * 5);
        for (let i = 0; i < n; i++) add(MeshId.IC_COACH, 26.4, i === 0 && hash01(seed, 4) < 0.5 ? [0.72, 0.72, 0.7] : WHITE);
      } else {
        kind = 'regio'; speed = 22 + 6 * hash01(seed, 2);
        const n = 2 + Math.floor(hash01(seed, 3) * 3);
        add(MeshId.EMU_HEAD, 17.5, SBB_RED);
        for (let i = 0; i < n; i++) add(MeshId.EMU_MID, 15.5, WHITE);
        add(MeshId.EMU_HEAD, 17.5, SBB_RED, true);
      }
    } else if (p.cls === RailClass.NARROW_GAUGE) {
      kind = 'ng'; speed = 13 + 4 * hash01(seed, 2);
      const col = hash01(seed, 5) < 0.75 ? RHB_RED : MOB_BLUE;
      add(MeshId.NG_HEAD, 15.5, col);
      const n = 2 + Math.floor(hash01(seed, 3) * 4);
      for (let i = 0; i < n; i++) add(MeshId.NG_COACH, 15, col);
    } else if (p.cls === RailClass.RACK_RAIL) {
      kind = 'rack'; speed = 5 + 3 * hash01(seed, 2);
      const col = weighted(RACK_COLORS, hash01(seed, 5));
      add(MeshId.NG_HEAD, 15.5, col, false, 0.9);
      if (hash01(seed, 3) < 0.6) add(MeshId.NG_COACH, 15, col, false, 0.9);
    } else if (p.cls === RailClass.FUNICULAR) {
      kind = 'funi'; speed = 4 + 3 * hash01(seed, 2);
      add(MeshId.NG_HEAD, 15.5, weighted(RACK_COLORS, hash01(seed, 5)), false, 0.75);
    } else {
      kind = 'tram'; speed = 9 + 3 * hash01(seed, 2);
      const col = weighted(TRAM_COLORS, hash01(seed, 5));
      add(MeshId.EMU_HEAD, 17.5, col, false, 0.78);
      add(MeshId.EMU_MID, 15.5, WHITE, false, 0.78);
      add(MeshId.EMU_HEAD, 17.5, col, true, 0.78);
    }
    let length = 0;
    for (const c of cars) length += c.len + 0.6;
    const dir: 1 | -1 = hash01(seed, 6) < 0.5 ? 1 : -1;
    return { kind, cur: { piece: p, s: hash01(seed, 7) * p.len, dir }, hist: new HistoryBuf(16), net: this.net, seed, cars, length, speed, dwell: 0, acc: 0, hx: p.mx, hz: p.mz };
  }

  private updateTrains(ctx: LifeContext) {
    const st = this.settings;
    const cx = ctx.cam[0], cy = ctx.cam[1], cz = ctx.cam[2];
    const B = ctx.meshes.batches, sp = ctx.sprites;
    let nCars = 0;
    const md2 = st.meshDistance * st.meshDistance, ld2 = st.lightDistance * st.lightDistance;
    for (let i = this.trains.length - 1; i >= 0; i--) {
      const t = this.trains[i];
      if (!t.cur.piece.alive) { this.trains[i] = this.trains[this.trains.length - 1]; this.trains.pop(); continue; }
      // move (dwell at termini for shuttles)
      if (t.dwell > 0) t.dwell -= ctx.dt;
      else {
        const step = t.speed * ctx.dt;
        const p = t.cur.piece;
        const room = t.cur.dir > 0 ? p.len - t.cur.s : t.cur.s;
        if (step > room && isDeadEnd(t.net, p, t.cur.dir > 0 ? 1 : 0)) {
          t.cur.s = t.cur.dir > 0 ? p.len : 0;
          t.hist.push(p, t.cur.dir);
          t.cur.dir = t.cur.dir > 0 ? -1 : 1;
          t.dwell = t.kind === 'funi' || t.kind === 'tram' ? 25 : 60;
          // the set reverses: the old tail becomes the head – re-anchor the head one train length back
          advance(t.cur, t.net, Math.max(0, t.length - 1), railPolicy, t.seed, t.hist);
        } else advance(t.cur, t.net, step, railPolicy, t.seed, t.hist);
      }
      samplePiece(t.cur.piece, t.cur.s, _a);
      t.hx = _a.x; t.hz = _a.z;
      const dx = t.hx - cx, dz = t.hz - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 > (st.lightDistance + 2000) ** 2) continue;
      // heights of the pieces under the train
      this.ensureHeights(t, ctx, Math.sqrt(d2));
      const drawMesh = d2 < md2;
      let along = 0;
      for (let c = 0; c < t.cars.length; c++) {
        const car = t.cars[c];
        const mid = along + car.len / 2;
        along += car.len + 0.6;
        if (!drawMesh && c > 0 && c < t.cars.length - 1) continue;
        pointBehind(t.cur, t.hist, mid - car.len * 0.33, _a);
        pointBehind(t.cur, t.hist, mid + car.len * 0.33, _b);
        if (Number.isNaN(_a.y) || Number.isNaN(_b.y)) continue;
        const tunnel = ((_a.piece?.flags ?? 0) & LineFlag.TUNNEL) !== 0 || ((_b.piece?.flags ?? 0) & LineFlag.TUNNEL) !== 0;
        if (tunnel) continue;
        const x = (_a.x + _b.x) / 2, z = (_a.z + _b.z) / 2, y = (_a.y + _b.y) / 2;
        const hdg = Math.atan2(_a.x - _b.x, -(_a.z - _b.z));
        const pitch = Math.atan2(_a.y - _b.y, Math.hypot(_a.x - _b.x, _a.z - _b.z));
        const rx = x - cx, ry = y - cy, rz = z - cz;
        if (drawMesh && ctx.visible(rx, ry, rz, car.len)) {
          quatHPR(_q, 0, car.flip ? hdg + Math.PI : hdg, car.flip ? -pitch : pitch, 0);
          if (B[car.mesh].push(rx, ry, rz, car.scale, _q, 0, car.tint[0], car.tint[1], car.tint[2], 0, ctx.lights)) nCars++;
        }
        if (ctx.lights > 0.01 && d2 < ld2 && (c === 0 || c === t.cars.length - 1)) this.trainLights(t, c === 0, rx, ry, rz, hdg, pitch, car, ctx.lights, sp);
      }
    }
    this.stats.trains = this.trains.length; this.stats.cars = nCars;
  }

  private trainLights(t: Train, head: boolean, rx: number, ry: number, rz: number, hdg: number, pitch: number, car: CarSpec, k: number, sp: LifeContext['sprites']) {
    const fx = Math.sin(hdg) * Math.cos(pitch), fy = Math.sin(pitch), fz = -Math.cos(hdg) * Math.cos(pitch);
    const sx = Math.cos(hdg), sz = Math.sin(hdg);
    const sc = car.scale, half = car.len / 2;
    const s = head ? 1 : -1;
    const ox = rx + fx * half * s, oy = ry + fy * half * s, oz = rz + fz * half * s;
    const narrow = t.kind === 'ng' || t.kind === 'rack' || t.kind === 'funi';
    const w = (narrow ? 0.7 : 0.85) * sc;
    if (head) {
      const I = TRAIN_HEAD_RAD * k;
      for (const side of [-1, 1]) sp.light(ox + sx * w * side, oy + 1.35 * sc, oz + sz * w * side, 0.12, I, I * 0.96, I * 0.85, 1.3, fx, fy, fz, 4, 0.04);
      sp.light(ox, oy + (narrow ? 3.2 : 3.7) * sc, oz, 0.12, I * 0.8, I * 0.78, I * 0.7, 1.2, fx, fy, fz, 4, 0.04);
    } else {
      const I = TAIL_RAD * k;
      for (const side of [-1, 1]) sp.light(ox + sx * w * side, oy + 1.35 * sc, oz + sz * w * side, 0.1, I, I * 0.05, I * 0.02, 1.1, -fx, -fy, -fz, 1.5, 0.12);
    }
  }

  private ensureHeights(t: Train, ctx: LifeContext, dist: number) {
    const fill = (p: NetPiece | null) => {
      if (!p || heightsReady(p) || ctx.heightBudget <= 0) return;
      ctx.heightBudget -= fillHeights(p, ctx.height, Math.min(ctx.heightBudget, 64), dist);
    };
    fill(t.cur.piece);
    for (let i = 0; i < t.hist.count && i < 6; i++) fill(t.hist.get(i));
    // look ahead one piece so heights are ready when the train enters it
    const p = t.cur.piece;
    const node = t.cur.dir > 0 ? p.n1 : p.n0;
    for (const r of node.refs) if (r.piece !== p) fill(r.piece);
  }

  // ------------------------------------------------------------------ aerial ropeways
  private rebuildCables() {
    this.cables = [];
    const used = new Set<NetPiece>();
    const pieces = [...this.cableNet.pieces];
    // start chains at ends with != 2 refs (stations), then remaining loops
    const walk = (start: NetPiece, startEnd: 0 | 1) => {
      const pts: number[] = [], sup: boolean[] = [];
      let p = start, entry = startEnd;
      for (let guard = 0; guard < 64; guard++) {
        used.add(p);
        const n = p.pts.length / 2;
        for (let k = 0; k < n; k++) {
          const v = entry === 0 ? k : n - 1 - k;
          if (pts.length && k === 0) { sup[sup.length - 1] = false; continue; } // seam vertex shared with the previous piece
          pts.push(p.pts[2 * v], p.pts[2 * v + 1]);
          sup.push(true);
        }
        const exitNode = entry === 0 ? p.n1 : p.n0;
        if (exitNode.refs.length !== 2) break;
        const nx = exitNode.refs.find((r) => r.piece !== p);
        if (!nx || used.has(nx.piece)) break;
        p = nx.piece; entry = nx.end;
      }
      sup[sup.length - 1] = true;
      sup[0] = true;
      const cum = [0];
      for (let k = 1; k < pts.length / 2; k++) cum.push(cum[k - 1] + Math.hypot(pts[2 * k] - pts[2 * k - 2], pts[2 * k + 1] - pts[2 * k - 1]));
      const len = cum[cum.length - 1];
      if (len < 350) return;
      const nSup = sup.filter((x) => x).length;
      const steps = Math.ceil(len / STEP) + 1;
      const hdg = new Float32Array(steps);
      this.cables.push({ pts, cum, support: sup, len, tram: nSup <= 4 && len > 1200, cable: null, ground: new Float32Array(steps).fill(NaN), gNext: 0, hdg, seed: start.seed });
    };
    for (const p of pieces) if (!used.has(p) && p.n0.refs.length !== 2) walk(p, 0);
    for (const p of pieces) if (!used.has(p) && p.n1.refs.length !== 2) walk(p, 1);
    for (const p of pieces) if (!used.has(p)) walk(p, 0);
  }

  private pointOnLine(c: CableLine, s: number, out: { x: number; z: number; h: number }) {
    const cum = c.cum;
    let lo = 0, hi = cum.length - 1;
    s = Math.max(0, Math.min(c.len, s));
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
    const seg = cum[hi] - cum[lo] || 1, t = (s - cum[lo]) / seg;
    out.x = c.pts[2 * lo] + (c.pts[2 * hi] - c.pts[2 * lo]) * t;
    out.z = c.pts[2 * lo + 1] + (c.pts[2 * hi + 1] - c.pts[2 * lo + 1]) * t;
    out.h = Math.atan2(c.pts[2 * hi] - c.pts[2 * lo], -(c.pts[2 * hi + 1] - c.pts[2 * lo + 1]));
    return out;
  }

  private buildProfile(c: CableLine, ctx: LifeContext): boolean {
    const n = c.ground.length;
    const p = { x: 0, z: 0, h: 0 };
    // own small allowance (40 / frame) besides the shared budget: other modules often exhaust the shared one first
    let own = 40;
    while (c.gNext < n) {
      if (ctx.heightBudget <= 0 && own-- <= 0) return false;
      this.pointOnLine(c, Math.min(c.len, c.gNext * STEP), p);
      const h = ctx.heightNow(p.x, p.z);
      if (ctx.heightBudget > 0) ctx.heightBudget--;
      if (h === null) return false;
      c.ground[c.gNext] = h; c.hdg[c.gNext] = p.h; c.gNext++;
    }
    // support heights (pylons 18 m, stations 7 m above ground) and catenary spans between them
    const supS: number[] = [], supH: number[] = [];
    for (let k = 0; k < c.support.length; k++) {
      if (!c.support[k]) continue;
      const s = c.cum[k];
      const g = c.ground[Math.min(n - 1, Math.round(s / STEP))];
      const end = k === 0 || k === c.support.length - 1;
      supS.push(s); supH.push(g + (end ? 7 : 18));
    }
    const cable = new Float32Array(n);
    let span = 0;
    for (let i = 0; i < n; i++) {
      const s = Math.min(c.len, i * STEP);
      while (span < supS.length - 2 && s > supS[span + 1]) span++;
      const L = supS[span + 1] - supS[span];
      const a = catenaryParamForSag(L, L * 0.035);
      let y = catenaryHeight(s - supS[span], L, supH[span], supH[span + 1], a);
      y = Math.max(y, c.ground[i] + (c.tram ? 9 : 6.5));
      cable[i] = y;
    }
    c.cable = cable;
    return true;
  }

  private updateCables(ctx: LifeContext) {
    if (this.cableVersion !== this.cableNet.version) { this.cableVersion = this.cableNet.version; this.rebuildCables(); }
    const cx = ctx.cam[0], cy = ctx.cam[1], cz = ctx.cam[2];
    const maxD = this.settings.cableDistance;
    const B = ctx.meshes.batches, sr = ctx.spriteRenderer;
    const p = { x: 0, z: 0, h: 0 };
    let cabins = 0;
    const T = ctx.clock;
    for (const c of this.cables) {
      const dx = (c.pts[0] + c.pts[c.pts.length - 2]) / 2 - cx, dz = (c.pts[1] + c.pts[c.pts.length - 1]) / 2 - cz;
      if (Math.hypot(dx, dz) - c.len / 2 > maxD) continue;
      if (!c.cable && !this.buildProfile(c, ctx)) continue;
      const cab = c.cable!;
      const yAt = (s: number) => { const f = Math.max(0, Math.min(cab.length - 1.001, s / STEP)); const i = Math.floor(f), t = f - i; return cab[i] * (1 - t) + cab[i + 1] * t; };
      const off = c.tram ? 4 : 3;
      // cables (two ropes)
      const camNear = Math.hypot(dx, dz) - c.len / 2 < 3000;
      if (camNear) {
        for (const side of [-1, 1]) {
          let px = 0, py = 0, pz = 0;
          for (let i = 0; i < cab.length; i++) {
            this.pointOnLine(c, Math.min(c.len, i * STEP), p);
            const x = p.x + Math.cos(p.h) * off * side - cx, z = p.z + Math.sin(p.h) * off * side - cz, y = cab[i] - cy;
            if (i) sr.line(px, py, pz, x, y, z);
            px = x; py = y; pz = z;
          }
        }
      }
      if (c.tram) {
        // two big cabins shuttling in opposite directions with dwell at the stations
        const v = 9, dwell = 60;
        const period = 2 * (c.len / v + dwell);
        const ph = pmod(T + hash01(c.seed, 1) * period, period);
        const half = period / 2;
        const leg = ph < half ? ph : ph - half;
        const sA = Math.min(c.len, Math.max(0, (leg - dwell / 2) * v));
        const posA = ph < half ? sA : c.len - sA;
        for (const [s, side] of [[posA, 1], [c.len - posA, -1]] as const) {
          this.pointOnLine(c, s, p);
          const x = p.x + Math.cos(p.h) * off * side, z = p.z + Math.sin(p.h) * off * side;
          const rx = x - cx, ry = yAt(s) - cy, rz = z - cz;
          if (!ctx.visible(rx, ry, rz, 12)) continue;
          quatHPR(_q, 0, p.h, 0, Math.sin(T * 0.7 + side) * 0.02);
          if (B[MeshId.AERIAL_TRAM].push(rx, ry, rz, 1, _q, 0, 0.55, 0.04, 0.03, 0, ctx.lights)) cabins++;
        }
      } else {
        const v = 5, spacing = 90;
        const loop = 2 * c.len;
        const n = Math.floor(loop / spacing);
        const tint: Rgb = hash01(c.seed, 3) < 0.5 ? [0.55, 0.04, 0.03] : hash01(c.seed, 4) < 0.5 ? [0.7, 0.7, 0.68] : [0.1, 0.25, 0.08];
        for (let k = 0; k < n; k++) {
          const u = pmod(T * v + k * spacing + c.seed % 1000, loop);
          const up = u < c.len;
          const s = up ? u : loop - u;
          this.pointOnLine(c, s, p);
          const side = up ? 1 : -1;
          const x = p.x + Math.cos(p.h) * off * side, z = p.z + Math.sin(p.h) * off * side;
          const rx = x - cx, ry = yAt(s) - cy, rz = z - cz;
          if (rx * rx + rz * rz > maxD * maxD || !ctx.visible(rx, ry, rz, 6)) continue;
          quatHPR(_q, 0, up ? p.h : p.h + Math.PI, 0, Math.sin(T * 0.9 + k) * 0.03);
          if (B[MeshId.GONDOLA].push(rx, ry, rz, 1, _q, 0, tint[0], tint[1], tint[2], 0, ctx.lights)) cabins++;
        }
      }
    }
    this.stats.cableLines = this.cables.length; this.stats.cabins = cabins;
  }

  dispose() { this.net.clear(); this.cableNet.clear(); this.trains.length = 0; this.cables = []; this.jobs.length = 0; }
}
