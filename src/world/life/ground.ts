// Ground life hints: cows on alpine pastures (summer daytime), chimney smoke over villages in cold weather
// (shared particle system, drifts with the wind) and 1 August fireworks over towns (HDR particles).
import type { ParticleStyle } from '../../aircraft/render/particles';
import { ForestClass, LandcoverClass, LanduseClass } from '../vector/classes';
import type { VectorTile } from '../vector/types';
import { rasterizeSources } from '../vector/raster';
import { keyOf, TileTracker, type LifeContext } from './context';
import { fireworksActive, heatingSmoke, pastureSeason } from './density';
import { MeshId } from './render/meshes';
import { hash01, hashInts, quatHPR } from './util';

export interface GroundSettings { enabled: boolean; cows: boolean; smoke: boolean; fireworks: boolean; cowDistance: number }

export const CHIMNEY_SMOKE: ParticleStyle = {
  name: 'lifeChimney', blend: 'alpha', life: [14, 22], size: [1.0, 1.6], sizeOverLife: [[0, 0.5], [1, 6]],
  colorOverLife: [[0, 0.55, 0.55, 0.56, 0], [0.08, 0.6, 0.6, 0.61, 0.35], [1, 0.65, 0.65, 0.66, 0]], emissive: 0, drag: 0.4, gravity: 0.35, wind: 1, spin: 0.15,
};
export const FIREWORK_SPARK: ParticleStyle = {
  name: 'lifeFirework', blend: 'additive', life: [1.4, 2.4], size: [1.4, 2.0], sizeOverLife: [[0, 1], [0.7, 0.8], [1, 0.2]],
  colorOverLife: [[0, 1, 1, 1, 1], [0.15, 1, 1, 1, 1], [1, 0.6, 0.4, 0.3, 0]], emissive: 220, drag: 0.9, gravity: -5, wind: 0.3, spin: 0,
};
export const FIREWORK_TRAIL: ParticleStyle = {
  name: 'lifeRocket', blend: 'additive', life: [0.4, 0.7], size: [0.6, 0.8], sizeOverLife: [[0, 1], [1, 0.3]],
  colorOverLife: [[0, 1, 0.75, 0.4, 1], [1, 0.8, 0.3, 0.1, 0]], emissive: 120, drag: 0.5, gravity: -2, wind: 0.2, spin: 0,
};
const FW_COLORS: [number, number, number][] = [[1, 0.15, 0.1], [1, 1, 1], [0.2, 1, 0.3], [0.3, 0.5, 1], [1, 0.8, 0.2], [1, 0.3, 0.8], [0.9, 0.5, 0.1]];

interface Cow { ax: number; az: number; seed: number; y: number; gx: number; gz: number; next: number }
interface Herd { x: number; z: number; y: number; n: number; seed: number; cows: Cow[] | null }
const COW_BROWN: [number, number, number] = [0.18, 0.1, 0.05], COW_BLACK: [number, number, number] = [0.05, 0.04, 0.035], COW_TAN: [number, number, number] = [0.55, 0.45, 0.32];

/**
 * Body attitude on a slope: terrain gradient (gx, gz) = d height / d x, d z (world), heading 0 = north / -z, clockwise.
 * pitch (nose up +) from the slope along the heading, roll (right wing down +) from the slope across it; limited to ±40°.
 */
export function slopeAttitude(hdg: number, gx: number, gz: number): { pitch: number; roll: number } {
  const along = gx * Math.sin(hdg) + gz * -Math.cos(hdg);
  const across = gx * Math.cos(hdg) + gz * Math.sin(hdg);
  const lim = 0.7;
  return { pitch: Math.max(-lim, Math.min(lim, Math.atan(along))), roll: Math.max(-lim, Math.min(lim, -Math.atan(across))) };
}
interface Chimney { x: number; y: number; z: number; seed: number; acc: number }
interface Show { x: number; y: number; z: number; seed: number; size: number }
interface Burst { t: number; x: number; y: number; z: number; c: number; n: number; launched: boolean }

const MASK = 48;
const _q = new Float32Array(4);
const _p = [0, 0, 0];
const _v = [0, 0, 0];

export class GroundLife {
  readonly settings: GroundSettings = { enabled: true, cows: true, smoke: true, fireworks: true, cowDistance: 1800 };
  private tracker = new TileTracker();
  readonly herds = new Map<number, Herd[] | null>();
  private pendingTiles: number[] = [];
  private cowSyncT = 0;
  private retries = new Map<number, number>();
  chimneys: Chimney[] = [];
  private shows: Show[] = [];
  private placeT = 0;
  private bursts: Burst[] = [];
  private lastClock = NaN;
  stats = { cows: 0, herds: 0, chimneys: 0, bursts: 0 };

  update(ctx: LifeContext) {
    if (!this.settings.enabled || !ctx.vector) return;
    if (this.settings.cows) this.cows(ctx);
    this.placeT -= ctx.dt;
    if (this.placeT <= 0) { this.placeT = 5; this.findPlaces(ctx); }
    if (this.settings.smoke) this.smoke(ctx);
    if (this.settings.fireworks) this.fireworks(ctx);
    this.lastClock = ctx.clock;
  }

  // ------------------------------------------------------------------ cows
  /**
   * Herd centres of one tile: random cells that are pasture (landcover grass; above the tree line also any open ground that is
   * not forest / water / building / urban / rock / ice / scree) on terrain gentler than ~32°. Returns null while the terrain is
   * not loaded yet (retry later).
   */
  buildHerds(ctx: LifeContext, t: VectorTile, k: number): Herd[] | null {
    const b = t.bounds;
    const o = { originX: t.originX, originZ: t.originZ };
    const grass = rasterizeSources([{ set: t.landcover, ...o, accept: (c) => c === LandcoverClass.GRASS || c === LandcoverClass.FARMLAND }], b.minX, b.minZ, b.maxX, b.maxZ, MASK);
    const blocked = new Uint8Array(MASK * MASK);
    rasterizeSources([
      { set: t.forest, ...o, accept: (c) => c === ForestClass.FOREST || c === ForestClass.LOOSE_FOREST || c === 0 },
      { set: t.water, ...o },
      { set: t.buildings, ...o },
      { set: t.landuse, ...o, accept: (c) => c !== LanduseClass.PARK && c !== LanduseClass.RECREATION },
      { set: t.landcover, ...o, accept: (c) => c === LandcoverClass.ICE || c === LandcoverClass.ROCK || c === LandcoverClass.SCREE || c === LandcoverClass.SAND || c === LandcoverClass.VINEYARD || c === LandcoverClass.ORCHARD || c === LandcoverClass.WETLAND },
    ], b.minX, b.minZ, b.maxX, b.maxZ, MASK, blocked);
    const herds: Herd[] = [];
    const w = b.maxX - b.minX, h = b.maxZ - b.minZ;
    for (let i = 0; i < 36 && herds.length < 6; i++) {
      const seed = hashInts(k % 2147483647, i, 3);
      const c = Math.floor(hash01(seed, 1) * MASK), r = Math.floor(hash01(seed, 2) * MASK);
      const cell = r * MASK + c;
      if (blocked[cell]) continue;
      const x = b.minX + ((c + 0.5) * w) / MASK, z = b.minZ + ((r + 0.5) * h) / MASK;
      const y = ctx.heightNow(x, z);
      if (y === null) return null;
      const isGrass = grass[cell] !== 0;
      // classified grass: valley pastures up to the alps; unclassified open ground only in the alpine belt
      if (y > 2400 || y < (isGrass ? 450 : 1100)) continue;
      const hx = ctx.heightNow(x + 12, z), hz = ctx.heightNow(x, z + 12);
      if (hx === null || hz === null) return null;
      if (Math.hypot(hx - y, hz - y) / 12 > 0.62) continue;
      herds.push({ x, z, y, n: 5 + (seed % 12), seed, cows: null });
    }
    return herds;
  }

  private cows(ctx: LifeContext) {
    const season = pastureSeason(ctx.day, ctx.hour);
    if (season <= 0.01 || ctx.zoom !== 14) { this.stats.cows = 0; return; }
    const cx = ctx.cam[0], cy = ctx.cam[1], cz = ctx.cam[2];
    const D = this.settings.cowDistance;
    this.cowSyncT -= ctx.dt;
    if (this.cowSyncT <= 0) {
      this.cowSyncT = 0.5;
      this.tracker.sync(ctx.vector!, cx, cz, D + 500, 14);
      for (const t of this.tracker.removed) this.herds.delete(keyOf(t));
      for (const t of this.tracker.added) { this.herds.set(keyOf(t), null); this.pendingTiles.push(keyOf(t)); }
      // after a jump drop queued work of tiles that are gone, nearest first
      this.pendingTiles = this.pendingTiles.filter((k) => this.tracker.tiles.has(k));
    }
    // build up to two tiles per frame (cheap 48² rasters)
    for (let n = 0; n < 2; n++) {
      const k = this.pendingTiles.shift();
      if (k === undefined) break;
      const t = this.tracker.tiles.get(k);
      if (!t) continue;
      const herds = this.buildHerds(ctx, t, k);
      if (herds === null) {
        const tries = (this.retries.get(k) ?? 0) + 1;
        this.retries.set(k, tries);
        if (tries < 200) this.pendingTiles.push(k); else this.herds.set(k, []);
        break;
      }
      this.retries.delete(k);
      this.herds.set(k, herds);
    }
    const B = ctx.meshes.batches[MeshId.COW];
    const T = ctx.clock;
    const env = ctx.frame.env as { snowLine?: number; snowAmount?: number } | undefined;
    const snowLine = env && (env.snowAmount ?? 0) > 0.3 ? (env.snowLine ?? 99999) : 99999;
    let n = 0, nh = 0;
    for (const hl of this.herds.values()) {
      if (!hl) continue;
      for (const h of hl) {
        if (h.y > snowLine - 80) continue;
        if ((h.x - cx) ** 2 + (h.z - cz) ** 2 > (D + 60) ** 2) continue;
        nh++;
        if (!h.cows) {
          h.cows = [];
          for (let i = 0; i < h.n; i++) {
            const seed = hashInts(h.seed, i);
            const a = hash01(seed, 1) * 6.283, r = 6 + 30 * Math.sqrt(hash01(seed, 2));
            h.cows.push({ ax: h.x + Math.cos(a) * r, az: h.z + Math.sin(a) * r, seed, y: NaN, gx: 0, gz: 0, next: 0 });
          }
        }
        for (let i = 0; i < h.cows.length; i++) {
          const cow = h.cows[i], seed = cow.seed;
          if (hash01(seed, 9) > season) continue;
          // slow grazing drift
          const x = cow.ax + Math.sin(T * 0.01 + i) * 1.5, z = cow.az + Math.cos(T * 0.012 + i) * 1.5;
          const rx = x - cx;
          const rz = z - cz;
          if (!ctx.visible(rx, cow.y - cy, rz, 3) && !Number.isNaN(cow.y)) continue;
          // every cow stands on the terrain at its own position; re-sampled every few seconds (heights are budgeted)
          if (T >= cow.next || Number.isNaN(cow.y)) {
            if (ctx.heightBudget >= 3) {
              const h0 = ctx.height(x, z), hx = ctx.height(x + 2.5, z), hz = ctx.height(x, z + 2.5);
              ctx.heightBudget -= 3;
              if (h0 !== null && hx !== null && hz !== null) {
                cow.y = h0; cow.gx = (hx - h0) / 2.5; cow.gz = (hz - h0) / 2.5;
                cow.next = T + 6 + 4 * hash01(seed, 11);
              }
            }
            if (Number.isNaN(cow.y)) continue;
          }
          const hdg = hash01(seed, 4) * 6.283 + Math.sin(T * 0.02 + i) * 0.6;
          const { pitch, roll } = slopeAttitude(hdg, cow.gx, cow.gz);
          quatHPR(_q, 0, hdg, pitch, roll);
          const brown = hash01(seed, 5);
          const col = brown < 0.6 ? COW_BROWN : brown < 0.85 ? COW_BLACK : COW_TAN;
          if (B.push(rx, cow.y - cy - 0.05, rz, 0.95 + 0.1 * hash01(seed, 6), _q, 0, col[0], col[1], col[2], 0, 0)) n++;
        }
      }
    }
    this.stats.cows = n; this.stats.herds = nh;
  }

  // ------------------------------------------------------------------ villages (smoke) and towns (fireworks)
  private findPlaces(ctx: LifeContext) {
    const cx = ctx.cam[0], cz = ctx.cam[2];
    const R = 16000;
    const ch: Chimney[] = [], shows: Show[] = [];
    for (const t of ctx.vector!.tilesInArea(cx - R, cz - R, cx + R, cz + R, ctx.zoom)) {
      const P = t.places;
      for (let i = 0; i < P.classes.length; i++) {
        const cls = P.classes[i];
        const x = t.originX + P.coords[2 * i], z = t.originZ + P.coords[2 * i + 1];
        const d = Math.hypot(x - cx, z - cz);
        const seed = hashInts(Math.round(x), Math.round(z), 21);
        if (cls >= 2 && cls <= 4 && d < 5000) {
          const nc = cls === 4 ? 1 : 3;
          for (let k = 0; k < nc; k++) {
            const s2 = hashInts(seed, k);
            const old = this.chimneys.find((c) => c.seed === s2);
            if (old) { ch.push(old); continue; }
            const px = x + (hash01(s2, 1) - 0.5) * 300, pz = z + (hash01(s2, 2) - 0.5) * 300;
            const h = ctx.heightNow(px, pz);
            if (h !== null) ch.push({ x: px, y: h + 9, z: pz, seed: s2, acc: 0 });
          }
        }
        if (cls >= 1 && cls <= 3 && d < 15000 && (cls < 3 || hash01(seed, 5) < 0.3)) {
          const old = this.shows.find((s) => s.seed === seed);
          if (old) { shows.push(old); continue; }
          const h = ctx.heightNow(x, z);
          if (h !== null) shows.push({ x, y: h, z, seed, size: cls === 1 ? 1.6 : cls === 2 ? 1.2 : 0.8 });
        }
      }
    }
    this.chimneys = ch.slice(0, 40);
    shows.sort((a, b) => Math.hypot(a.x - cx, a.z - cz) - Math.hypot(b.x - cx, b.z - cz));
    this.shows = shows.slice(0, 10);
  }

  private smoke(ctx: LifeContext) {
    const ps = ctx.particles;
    if (!ps) return;
    const p = heatingSmoke(ctx.day, ctx.hour, ctx.frame.env.snowLine);
    let n = 0;
    for (const c of this.chimneys) {
      if (hash01(c.seed, 7) > p) continue;
      n++;
      c.acc += ctx.dt;
      if (c.acc < 0.7) continue;
      c.acc = 0;
      _p[0] = c.x; _p[1] = c.y; _p[2] = c.z;
      _v[0] = 0; _v[1] = 1.2; _v[2] = 0;
      ps.emit(CHIMNEY_SMOKE, _p, _v);
    }
    this.stats.chimneys = n;
  }

  private fireworks(ctx: LifeContext) {
    const on = fireworksActive(ctx.day, ctx.hour);
    const ps = ctx.particles;
    if (!ps) return;
    const T = ctx.clock, T0 = Number.isNaN(this.lastClock) ? T : this.lastClock;
    if (on > 0 && T > T0) {
      // each show launches a rocket per 2.5 s slot with probability ~ on × size
      for (const s of this.shows) {
        const slot0 = Math.floor((T0 + hash01(s.seed) * 2.5) / 2.5), slot1 = Math.floor((T + hash01(s.seed) * 2.5) / 2.5);
        for (let k = slot0 + 1; k <= slot1; k++) {
          const seed = hashInts(s.seed, k);
          if (hash01(seed, 1) > on * Math.min(1, 0.45 * s.size)) continue;
          const x = s.x + (hash01(seed, 2) - 0.5) * 120, z = s.z + (hash01(seed, 3) - 0.5) * 120;
          const y = s.y + 120 + 120 * hash01(seed, 4) * s.size;
          this.bursts.push({ t: T + 2.2, x, y, z, c: hashInts(seed, 5) % FW_COLORS.length, n: Math.round(50 + 50 * s.size), launched: false });
          // rocket trail
          for (let i = 0; i < 10; i++) {
            const f = i / 10;
            _p[0] = x; _p[1] = s.y + 5 + (y - s.y) * f; _p[2] = z;
            _v[0] = 0; _v[1] = 4; _v[2] = 0;
            ps.emit(FIREWORK_TRAIL, _p, _v, { life: 0.3 + f * 2.2 });
          }
        }
      }
    }
    // bursts due
    for (let i = this.bursts.length - 1; i >= 0; i--) {
      const b = this.bursts[i];
      if (T < b.t) continue;
      const col = FW_COLORS[b.c];
      const speed = 22 + 10 * hash01(b.c, i);
      for (let k = 0; !b.launched && k < b.n; k++) {
        // uniform directions on a sphere
        const u = hash01(i, k, 1) * 2 - 1, a = hash01(i, k, 2) * 6.283, r = Math.sqrt(1 - u * u);
        _p[0] = b.x; _p[1] = b.y; _p[2] = b.z;
        _v[0] = r * Math.cos(a) * speed; _v[1] = u * speed; _v[2] = r * Math.sin(a) * speed;
        ps.emit(FIREWORK_SPARK, _p, _v, { tint: col });
      }
      b.launched = true;
      // flash light
      const rx = b.x - ctx.cam[0], ry = b.y - ctx.cam[1], rz = b.z - ctx.cam[2];
      ctx.sprites.light(rx, ry, rz, 30, col[0] * 20, col[1] * 20, col[2] * 20, 4);
      if (T > b.t + 0.15) this.bursts.splice(i, 1);
    }
    if (this.bursts.length > 200) this.bursts.splice(0, this.bursts.length - 200);
    this.stats.bursts = this.bursts.length;
  }

  dispose() { this.herds.clear(); this.chimneys = []; this.shows = []; this.bursts = []; }
}
