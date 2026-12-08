// Birds: alpine chough flocks around summits, raptors circling in thermals (over ridges and forests), gull flocks
// over lakes and crow flocks over woods. Sites come from the vector tiles (peaks, big water / forest polygons, interior
// points found by point-in-polygon search, cached per tile) plus the lake areas of the boats module. Fixed-phase
// motion (life clock), flapping in the vertex shader, kept low (< ~400 m AGL) and sparse.
import { ForestClass, WaterClass } from '../vector/classes';
import type { PolygonSet, VectorTile } from '../vector/types';
import type { LifeContext } from './context';
import { birdActivity, thermalActivity } from './density';
import { MeshId } from './render/meshes';
import { hash01, hashInts, quatHPR } from './util';

export interface BirdSettings { enabled: boolean; density: number; distance: number }

export const BirdKind = { CHOUGH: 0, RAPTOR: 1, GULL: 2, CROW: 3 } as const;
export type BirdKind = (typeof BirdKind)[keyof typeof BirdKind];
interface Flock { x: number; z: number; y: number; kind: BirdKind; n: number; seed: number; agl: boolean }
/** A place a flock may live: peak summit, lake / forest interior point. */
export interface BirdSite { x: number; z: number; kind: 'peak' | 'water' | 'forest'; elev: number; seed: number; size: number }

const _q = new Float32Array(4);
const COLORS: [number, number, number][] = [[0.02, 0.02, 0.022], [0.13, 0.08, 0.04], [0.75, 0.75, 0.74], [0.025, 0.025, 0.03]];
const SCALE = [0.85, 2.1, 1.2, 1.0];

/** Even-odd point-in-ring test (ring vertices x,z relative to the tile origin). */
export function pointInRing(c: Float32Array, s: number, e: number, x: number, z: number): boolean {
  let inside = false;
  for (let i = s, j = e - 1; i < e; j = i++) {
    const xi = c[2 * i], zi = c[2 * i + 1], xj = c[2 * j], zj = c[2 * j + 1];
    if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Interior sample points of the biggest polygons of a set accepted by `accept` whose bounding box is at least
 * `minSize` in both directions. Points are in world coordinates. At most `max` results, largest first.
 */
export function interiorSites(set: PolygonSet, originX: number, originZ: number, accept: (cls: number) => boolean, minSize: number, max: number): { x: number; z: number; size: number }[] {
  const out: { x: number; z: number; size: number }[] = [];
  const np = set.polygonOffsets.length - 1;
  const c = set.coords;
  for (let p = 0; p < np; p++) {
    if (!accept(set.classes[p])) continue;
    const r0 = set.polygonOffsets[p];
    const s = set.ringOffsets[r0], e = set.ringOffsets[r0 + 1];
    if (e - s < 3) continue;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = s; i < e; i++) {
      const x = c[2 * i], z = c[2 * i + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    const w = x1 - x0, h = z1 - z0;
    if (Math.min(w, h) < minSize) continue;
    // 5x5 candidates ordered by closeness to the bbox centre; first one inside the exterior ring and outside all holes wins
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const cand: [number, number, number][] = [];
    for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) {
      const x = x0 + ((i + 0.5) / 5) * w, z = z0 + ((j + 0.5) / 5) * h;
      cand.push([x, z, (x - cx) ** 2 + (z - cz) ** 2]);
    }
    cand.sort((a, b) => a[2] - b[2]);
    for (const [x, z] of cand) {
      if (!pointInRing(c, s, e, x, z)) continue;
      let hole = false;
      for (let r = r0 + 1; r < set.polygonOffsets[p + 1]; r++) if (pointInRing(c, set.ringOffsets[r], set.ringOffsets[r + 1], x, z)) { hole = true; break; }
      if (hole) continue;
      out.push({ x: originX + x, z: originZ + z, size: Math.min(w, h) });
      break;
    }
  }
  out.sort((a, b) => b.size - a.size);
  return out.slice(0, max);
}

/** Bird sites of one vector tile (pure function of the tile; cached by the caller). */
export function tileBirdSites(t: VectorTile): BirdSite[] {
  const out: BirdSite[] = [];
  const P = t.peaks;
  for (let i = 0; i < P.classes.length; i++) {
    if (P.classes[i] !== 1 || P.values[i] < 900) continue;
    const x = t.originX + P.coords[2 * i], z = t.originZ + P.coords[2 * i + 1];
    out.push({ x, z, kind: 'peak', elev: P.values[i], seed: hashInts(Math.round(x), Math.round(z), 5), size: 0 });
  }
  for (const s of interiorSites(t.water, t.originX, t.originZ, (c) => c !== WaterClass.POOL, 220, 3)) {
    out.push({ x: s.x, z: s.z, kind: 'water', elev: NaN, seed: hashInts(Math.round(s.x), Math.round(s.z), 6), size: s.size });
  }
  for (const s of interiorSites(t.forest, t.originX, t.originZ, (c) => c === ForestClass.FOREST || c === ForestClass.LOOSE_FOREST || c === 0, 300, 3)) {
    out.push({ x: s.x, z: s.z, kind: 'forest', elev: NaN, seed: hashInts(Math.round(s.x), Math.round(s.z), 7), size: s.size });
  }
  return out;
}

/** Decide which flock (if any) lives at a site. Deterministic. */
export function flockForSite(s: BirdSite): { kind: BirdKind; n: number } | null {
  const u = hash01(s.seed);
  switch (s.kind) {
    case 'peak':
      if (s.elev > 1800 && u < 0.4) return { kind: BirdKind.CHOUGH, n: 10 + (s.seed % 16) };
      if (u > 0.55) return { kind: BirdKind.RAPTOR, n: 1 + (s.seed % 2) };
      return null;
    case 'water':
      return u < 0.75 ? { kind: BirdKind.GULL, n: 8 + (s.seed % 14) } : null;
    case 'forest':
      if (u < 0.4) return { kind: BirdKind.CROW, n: 7 + (s.seed % 12) };
      if (u > 0.7) return { kind: BirdKind.RAPTOR, n: 1 + (s.seed % 2) };
      return null;
  }
}

export class Birds {
  readonly settings: BirdSettings = { enabled: true, density: 1, distance: 3000 };
  private flocks: Flock[] = [];
  private refreshT = 0;
  private cache = new WeakMap<VectorTile, BirdSite[]>();
  private groundCache = new Map<number, number>();
  /** Lake areas (x, z, water level) provided by the boats module. */
  lakeSpots: { x: number; z: number; level: number; seed: number }[] = [];
  stats = { birds: 0, flocks: 0, sites: 0 };

  private sitesOf(t: VectorTile) {
    let s = this.cache.get(t);
    if (!s) { s = tileBirdSites(t); this.cache.set(t, s); }
    return s;
  }

  /** Rebuild the list of nearby flocks (also called directly by tests). */
  refresh(ctx: LifeContext) {
    const cx = ctx.cam[0], cz = ctx.cam[2];
    const R = 8000;
    const fl: Flock[] = [];
    let sites = 0;
    for (const t of ctx.vector!.tilesInArea(cx - R, cz - R, cx + R, cz + R, ctx.zoom)) {
      for (const s of this.sitesOf(t)) {
        if (Math.hypot(s.x - cx, s.z - cz) > R) continue;
        sites++;
        const f = flockForSite(s);
        if (!f) continue;
        let y = s.elev;
        let agl = false;
        if (s.kind !== 'peak') {
          const key = s.seed;
          let g = this.groundCache.get(key);
          if (g === undefined) {
            const h = ctx.heightNow(s.x, s.z);
            if (h === null) continue; // terrain not there yet: try again at the next refresh
            g = h; this.groundCache.set(key, g);
            if (this.groundCache.size > 4000) this.groundCache.clear();
          }
          y = g; agl = true;
        }
        fl.push({ x: s.x, z: s.z, y, kind: f.kind, n: f.n, seed: s.seed, agl });
      }
    }
    for (const s of this.lakeSpots) if (Math.hypot(s.x - cx, s.z - cz) < R && hash01(s.seed, 3) < 0.7) fl.push({ x: s.x, z: s.z, y: s.level, kind: BirdKind.GULL, n: 8 + (s.seed % 12), seed: s.seed, agl: true });
    fl.sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
    this.flocks = fl.slice(0, 12);
    this.stats.flocks = this.flocks.length; this.stats.sites = sites;
  }

  update(ctx: LifeContext) {
    if (!this.settings.enabled || !ctx.vector) return;
    const act = birdActivity(ctx.hour, ctx.sunY) * this.settings.density;
    if (act < 0.02) { this.stats.birds = 0; return; }
    const cx = ctx.cam[0], cy = ctx.cam[1], cz = ctx.cam[2];
    this.refreshT -= ctx.dt;
    if (this.refreshT <= 0) {
      // poll quickly while nothing is found (tiles / terrain still streaming after a teleport), slowly otherwise
      this.refresh(ctx);
      this.refreshT = this.flocks.length ? 4 : 1;
    }
    const T = ctx.clock;
    const th = thermalActivity(ctx.day, ctx.hour);
    const B = ctx.meshes.batches[MeshId.BIRD];
    const D = this.settings.distance;
    let n = 0;
    for (const f of this.flocks) {
      if (Math.hypot(f.x - cx, f.z - cz) > D + 500) continue;
      const s = f.seed, k = f.kind;
      const wide = k === BirdKind.GULL ? 300 : k === BirdKind.CROW ? 220 : 160;
      const fx = f.x + Math.sin(T * 0.013 + s) * wide + (k === BirdKind.RAPTOR ? 250 : 0);
      const fz = f.z + Math.sin(T * 0.017 + s * 0.3) * (k === BirdKind.GULL ? 220 : 160) + (k === BirdKind.RAPTOR ? 250 : 0);
      let fy: number;
      switch (k) {
        case BirdKind.CHOUGH: fy = f.y + 60 + 50 * Math.sin(T * 0.05 + s); break;
        case BirdKind.RAPTOR: fy = f.y + (f.agl ? 120 : 150) + 160 * th + 40 * Math.sin(T * 0.02 + s); break;
        case BirdKind.GULL: fy = f.y + 18 + 10 * Math.sin(T * 0.07 + s); break;
        default: fy = f.y + 75 + 30 * Math.sin(T * 0.05 + s); break;
      }
      const cnt = Math.max(1, Math.round(f.n * Math.min(1, act)));
      for (let i = 0; i < cnt; i++) {
        const seed = hashInts(s, i, 1);
        const raptor = k === BirdKind.RAPTOR;
        const r = raptor ? 70 + 40 * hash01(seed) : 10 + 35 * hash01(seed);
        const v = raptor ? 13 : k === BirdKind.CHOUGH ? 11 + 3 * hash01(seed, 2) : k === BirdKind.CROW ? 10 + 3 * hash01(seed, 2) : 9 + 2 * hash01(seed, 2);
        const dirS = raptor ? 1 : hash01(seed, 3) < 0.5 ? 1 : -1;
        const w = (v / r) * dirS;
        const a = T * w + hash01(seed, 4) * 6.283;
        const x = fx + Math.cos(a) * r, z = fz + Math.sin(a) * r;
        const y = fy + Math.sin(T * 0.4 + i) * (raptor ? 6 : 12) + (hash01(seed, 5) - 0.5) * 20;
        const rx = x - cx, ry = y - cy, rz = z - cz;
        if (rx * rx + rz * rz > D * D || !ctx.visible(rx, ry, rz, 3)) continue;
        const hdg = Math.atan2(-Math.sin(a) * w, -Math.cos(a) * w);
        const roll = Math.atan((v * v) / (9.81 * r)) * dirS * 0.8;
        const flap = raptor ? (Math.sin(T * 0.3 + i) > 0.92 ? 0.5 : 0.04) : Math.sin(T * 0.7 + i * 1.7) > -0.2 ? 0.65 : 0.08;
        quatHPR(_q, 0, hdg, 0, roll);
        const c = COLORS[k];
        if (B.push(rx, ry, rz, SCALE[k] * (0.9 + 0.2 * hash01(seed, 6)), _q, 0, c[0], c[1], c[2], hash01(seed, 7) * 6.28, 0, flap, raptor ? 6 : 15)) n++;
      }
    }
    this.stats.birds = n;
  }

  dispose() { this.flocks = []; this.groundCache.clear(); }
}
