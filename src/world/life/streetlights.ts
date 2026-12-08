// Street lighting at night: lamps every ~35 m along roads inside residential / industrial / commercial landuse,
// clustered per tile into brighter merged points for distance LOD (towns glow from 30+ km with few sprites).
// Static GPU buffers per tile and LOD; switched on per lamp by a random threshold vs. the sun-driven level.
import { aabbInFrustum } from '../../core/math';
import { LanduseClass, RoadClass } from '../vector/classes';
import { rasterizeSources } from '../vector/raster';
import type { VectorTile } from '../vector/types';
import { keyOf, now, TileTracker, type LifeContext } from './context';
import { SPRITE_FLOATS, type StaticSprites } from './render/renderer';
import { CD_TO_RAD, LIFE_CD, unitLuminance } from './photometry';
import { hash01, hashInts } from './util';

const URBAN = (c: number) => c === LanduseClass.RESIDENTIAL || c === LanduseClass.INDUSTRIAL || c === LanduseClass.COMMERCIAL || c === LanduseClass.RETAIL || c === LanduseClass.RAILWAY;

/**
 * Lamp colours as linear radiance per unit (blackbody → sRGB → linear): high-pressure sodium ~2100 K (orange, main axes
 * and motorways), LED 3000 K (warm), LED 4000 K (neutral, modern quarters), LED 5000 K (cool white).
 */
export const LAMP_COLORS: [number, number, number][] = [[1.0, 0.36, 0.07], [1.0, 0.47, 0.17], [1.0, 0.64, 0.37], [1.0, 0.78, 0.58]];
/** Brightness trim per colour so that sodium (little green/blue) does not look dimmer than white LEDs. */
const LAMP_GAIN = [1.15, 1.0, 1.0, 1.0];
/** Ground spot per mast height (taller masts = brighter main roads): relative to LIFE_CD.roadSpot. */
export const spotGain = (mastHeight: number) => (mastHeight >= 9.5 ? 1.25 : mastHeight >= 8 ? 1.0 : mastHeight >= 6 ? 0.8 : 0.55);
/** Light spot on the road: length along the road and half-width fraction → ≈ 18 × 14 m soft ellipse. */
export const SPOT_LEN = 18;
export const SPOT_HALF_WIDTH = 0.4;

/** Lamp spacing (m), mounting height (m) and lateral offset from the road axis (m) per road class. */
export const LAMP_SPEC: Record<number, { spacing: number; height: number; side: number; near: number }> = {
  [RoadClass.MOTORWAY]: { spacing: 48, height: 11, side: 9, near: 450 },
  [RoadClass.TRUNK]: { spacing: 40, height: 10, side: 7.5, near: 400 },
  [RoadClass.PRIMARY]: { spacing: 34, height: 9.5, side: 6.5, near: 300 },
  [RoadClass.SECONDARY]: { spacing: 36, height: 8.5, side: 5.5, near: 150 },
  [RoadClass.TERTIARY]: { spacing: 38, height: 7.5, side: 4.8, near: 0 },
  [RoadClass.MINOR]: { spacing: 40, height: 6.5, side: 4.2, near: 0 },
  [RoadClass.SERVICE]: { spacing: 52, height: 5, side: 3.5, near: 0 },
  // lanes, pedestrian streets and quays of old towns / villages: lit inside settlements only
  [RoadClass.TRACK]: { spacing: 60, height: 5, side: 3, near: 0 },
  [RoadClass.FOOTWAY]: { spacing: 42, height: 4.5, side: 2, near: 0 },
};

/** Colour index of one road: main axes mostly sodium, quarters a per-street mix of LED temperatures (a whole street uses one type). */
export function lampColorIndex(cls: number, h: number, tileBias: number): number {
  if (cls <= RoadClass.PRIMARY) return h < 0.7 ? 0 : 2;
  if (cls === RoadClass.SECONDARY) return h < 0.25 ? 0 : h < 0.5 ? 1 : 2;
  const u = (h + tileBias * 0.6) % 1;
  return u < 0.12 ? 0 : u < 0.5 ? 1 : u < 0.85 ? 2 : 3;
}

export interface StreetLightSettings {
  enabled: boolean;
  /** Radius around the camera (m) for z14 data; coarse (z12) mode uses coarseRadius. */
  radius: number;
  coarseRadius: number;
  /** Spacing multiplier on LAMP_SPEC. */
  spacing: number;
  /** LOD distances: individual lamps below lod0, road-section clusters of ~4 lamps below lod1, ~14 lamps beyond. */
  lod0: number;
  lod1: number;
  /** Radiance of one lamp head sprite (engine units; cd/m² × CD_TO_RAD). */
  intensity: number;
  /** Luminance (cd/m²) at the centre of a lamp's light spot on the road. */
  roadSpotCd: number;
  /** Ground light spots under lamps and window glow are drawn closer than this (m). */
  poolDistance: number;
  /** Instance budget per tile (lamps). */
  maxLampsPerTile: number;
}

/** Floats per lamp record: x, z, colour, threshold, line, seq, height, road dir x, road dir z, axis x, axis z. */
const LS = 11;
const GRID = 21;

interface TileLights {
  tile: VectorTile;
  key: number;
  state: 'mask' | 'heights' | 'build' | 'ready';
  mask: Uint8Array | null;
  /** Lamp world positions x,z (tile-local floats) + colour index + threshold. */
  lamps: Float32Array | null;
  nLamps: number;
  grid: Float32Array;
  gridNext: number;
  gridDist: number;
  lod: (StaticSprites | null)[];
  /** Ground light spots (near field only, built lazily). */
  near: StaticSprites | null;
  nearState: 0 | 1 | 2;
  nearBuf: Float32Array | null;
  nearN: number;
  nearIdx: number;
  nearPhase: 0 | 1;
  minY: number;
  maxY: number;
  empty: boolean;
}

const MASK = 96;

/**
 * Settlement mask of a tile (MASK² cells): urban landuse polygons plus the building footprints dilated by 2 cells (≈ 50 m, closes
 * quays, bridge heads and lanes between houses that the landuse polygons miss). Alpine villages often have no landuse polygons
 * at all: where the landuse covers < 12 % of the tile the mask is also completed with discs around village / hamlet / town points.
 */
export function buildUrbanMask(t: VectorTile): Uint8Array {
  const b = t.bounds;
  const m = rasterizeSources([{ set: t.landuse, originX: t.originX, originZ: t.originZ, accept: URBAN }], b.minX, b.minZ, b.maxX, b.maxZ, MASK);
  let n = 0;
  for (let i = 0; i < m.length; i++) if (m[i]) n++;
  const sparse = n < MASK * MASK * 0.12;
  const bm = rasterizeSources([{ set: t.buildings, originX: t.originX, originZ: t.originZ }], b.minX, b.minZ, b.maxX, b.maxZ, MASK);
  // dilate twice (3x3)
  let src = bm;
  for (let it = 0; it < 2; it++) {
    const dst = new Uint8Array(MASK * MASK);
    for (let r = 0; r < MASK; r++) for (let c = 0; c < MASK; c++) {
      if (!src[r * MASK + c]) continue;
      for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
        const rr = r + dr, cc = c + dc;
        if (rr >= 0 && cc >= 0 && rr < MASK && cc < MASK) dst[rr * MASK + cc] = 255;
      }
    }
    src = dst;
  }
  for (let i = 0; i < m.length; i++) if (src[i]) m[i] = 255;
  if (!sparse) return m;
  // discs around settlement points (city 1200 m, town 800, village 300, hamlet 120)
  const P = t.places, R = [0, 1200, 800, 300, 120];
  const px = (b.maxX - b.minX) / MASK, pz = (b.maxZ - b.minZ) / MASK;
  for (let i = 0; i < P.classes.length; i++) {
    const rad = R[P.classes[i]] ?? 0;
    if (!rad) continue;
    const x = t.originX + P.coords[2 * i], z = t.originZ + P.coords[2 * i + 1];
    const c0 = Math.floor((x - rad - b.minX) / px), c1 = Math.floor((x + rad - b.minX) / px), r0 = Math.floor((z - rad - b.minZ) / pz), r1 = Math.floor((z + rad - b.minZ) / pz);
    for (let r = Math.max(0, r0); r <= Math.min(MASK - 1, r1); r++) for (let c = Math.max(0, c0); c <= Math.min(MASK - 1, c1); c++) {
      const dx = b.minX + (c + 0.5) * px - x, dz = b.minZ + (r + 0.5) * pz - z;
      if (dx * dx + dz * dz <= rad * rad) m[r * MASK + c] = 255;
    }
  }
  return m;
}

/**
 * Perceptual lift for sparse settlements: a few lamps on a dark mountain night would vanish at distance, while a city tile
 * (hundreds+ of lamps) stays physically calibrated. 4× for tiny villages, 1× from ~900 lamps per tile (small-town density).
 */
export function villageBoost(nLamps: number): number {
  const t = Math.min(1, Math.max(0, (nLamps - 150) / 750));
  return 1 + 3 * (1 - t * t * (3 - 2 * t));
}

export class StreetLights {
  readonly settings: StreetLightSettings = { enabled: true, radius: 12000, coarseRadius: 40000, spacing: 1, lod0: 3500, lod1: 12000, intensity: LIFE_CD.lampHead * CD_TO_RAD, roadSpotCd: LIFE_CD.roadSpot, poolDistance: 1300, maxLampsPerTile: 9000 };
  private tracker = new TileTracker();
  private tiles = new Map<number, TileLights>();
  private queue: TileLights[] = [];
  private syncT = 0;
  readonly drawList: StaticSprites[] = [];
  private scratch = new Float32Array(SPRITE_FLOATS * 1024);
  stats = { tiles: 0, lamps: 0, drawn: 0 };

  update(ctx: LifeContext) {
    this.drawList.length = 0;
    const st = this.settings;
    if (!st.enabled || !ctx.vector) return;
    const cx = ctx.cam[0], cz = ctx.cam[2];
    this.syncT -= ctx.dt;
    if (this.syncT <= 0) {
      this.syncT = 0.5;
      this.tracker.sync(ctx.vector, cx, cz, ctx.zoom === 14 ? st.radius : st.coarseRadius, ctx.zoom);
      for (const t of this.tracker.removed) this.drop(keyOf(t));
      for (const t of this.tracker.added) {
        const tl: TileLights = { tile: t, key: keyOf(t), state: 'mask', mask: null, lamps: null, nLamps: 0, grid: new Float32Array(GRID * GRID), gridNext: 0, gridDist: Infinity, lod: [null, null, null], near: null, nearState: 0, nearBuf: null, nearN: 0, nearIdx: 0, nearPhase: 0, minY: 0, maxY: 0, empty: false };
        this.tiles.set(tl.key, tl);
        this.queue.push(tl);
      }
      this.queue.sort((a, b) => this.dist(a, cx, cz) - this.dist(b, cx, cz));
    }
    // ---- time-sliced build
    let first = true;
    while (this.queue.length && (first || now() < ctx.deadline)) {
      first = false;
      const tl = this.queue[0];
      if (this.tiles.get(tl.key) !== tl) { this.queue.shift(); continue; }
      if (!this.step(tl, ctx)) break; // waiting for terrain budget
      if (tl.state === 'ready') this.queue.shift();
    }
    if (ctx.lights <= 0.001) return;
    // ---- draw selection
    const cy = ctx.cam[1];
    let drawn = 0;
    const planes = ctx.frame.camera.planes;
    for (const tl of this.tiles.values()) {
      if (tl.state !== 'ready' || tl.empty) continue;
      const d = this.dist(tl, cx, cz);
      // refine heights when the camera came close to a tile whose terrain was sampled from far away
      if (tl.tile.z === 14 && d < st.lod0 && tl.gridDist > st.lod0 * 2.5 && !this.queue.includes(tl)) { tl.state = 'heights'; tl.gridNext = 0; this.queue.unshift(tl); }
      const lodI = tl.tile.z === 14 ? (d < st.lod0 ? 0 : d < st.lod1 ? 1 : 2) : 2;
      const b = tl.tile.bounds;
      if (!aabbInFrustum(planes, b.minX - cx, tl.minY - cy - 50, b.minZ - cz, b.maxX - cx, tl.maxY - cy + 50, b.maxZ - cz)) continue;
      const s = tl.lod[lodI];
      if (s) { this.drawList.push(s); drawn += s.count; }
      // near field: light spots on the road + window glow
      if (d < st.poolDistance && tl.tile.z === 14 && tl.nLamps > 0) {
        this.stepNear(tl, ctx);
        if (tl.near) { this.drawList.push(tl.near); drawn += tl.near.count; }
      }
    }
    this.stats.tiles = this.tiles.size; this.stats.drawn = drawn;
  }

  private dist(tl: TileLights, x: number, z: number) {
    const b = tl.tile.bounds;
    const dx = Math.max(b.minX - x, 0, x - b.maxX), dz = Math.max(b.minZ - z, 0, z - b.maxZ);
    return Math.hypot(dx, dz);
  }

  /** One build step. Returns false when blocked (terrain not loaded / no budget). */
  private step(tl: TileLights, ctx: LifeContext): boolean {
    const t = tl.tile, b = t.bounds;
    if (tl.state === 'mask') {
      tl.mask = buildUrbanMask(t);
      let any = false;
      for (let i = 0; i < tl.mask.length; i++) if (tl.mask[i]) { any = true; break; }
      if (!any) { tl.empty = true; tl.state = 'ready'; tl.mask = null; return true; }
      this.genLamps(tl);
      tl.state = 'heights';
      return true;
    }
    if (tl.state === 'heights') {
      const n = GRID * GRID;
      while (tl.gridNext < n) {
        if (ctx.heightBudget <= 0) return false;
        const i = tl.gridNext % GRID, j = Math.floor(tl.gridNext / GRID);
        const x = b.minX + ((b.maxX - b.minX) * i) / (GRID - 1), z = b.minZ + ((b.maxZ - b.minZ) * j) / (GRID - 1);
        const h = ctx.height(x, z);
        ctx.heightBudget--;
        if (h === null) return false;
        tl.grid[tl.gridNext++] = h;
      }
      tl.gridDist = this.dist(tl, ctx.cam[0], ctx.cam[2]);
      tl.state = 'build';
      return true;
    }
    if (tl.state === 'build') {
      this.buildBuffers(tl, ctx);
      tl.state = 'ready';
      return true;
    }
    return true;
  }

  private heightAt(tl: TileLights, x: number, z: number) {
    const b = tl.tile.bounds;
    const u = Math.min(GRID - 1.001, Math.max(0, ((x - b.minX) / (b.maxX - b.minX)) * (GRID - 1)));
    const v = Math.min(GRID - 1.001, Math.max(0, ((z - b.minZ) / (b.maxZ - b.minZ)) * (GRID - 1)));
    const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
    const g = tl.grid;
    const a = g[j * GRID + i], c = g[j * GRID + i + 1], d = g[(j + 1) * GRID + i], e = g[(j + 1) * GRID + i + 1];
    return (a * (1 - fu) + c * fu) * (1 - fv) + (d * (1 - fu) + e * fu) * fv;
  }

  private inMask(tl: TileLights, x: number, z: number) {
    const b = tl.tile.bounds;
    const c = Math.floor(((x - b.minX) / (b.maxX - b.minX)) * MASK), r = Math.floor(((z - b.minZ) / (b.maxZ - b.minZ)) * MASK);
    if (c < 0 || r < 0 || c >= MASK || r >= MASK) return false;
    return tl.mask![r * MASK + c] !== 0;
  }

  /** True when an urban cell lies within `rad` metres of (x, z) (9-point probe). */
  private nearMask(tl: TileLights, x: number, z: number, rad: number) {
    if (this.inMask(tl, x, z)) return true;
    if (rad <= 0) return false;
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      if (this.inMask(tl, x + Math.cos(a) * rad, z + Math.sin(a) * rad)) return true;
    }
    return false;
  }

  /**
   * Lamps along every lit road, spaced and coloured per road class. Main roads are lit in and near urban areas (motorway
   * 450 m, trunk 400 m, primary 300 m, secondary 150 m margin), the rest only inside urban landuse. Also collects window
   * glow points from building polygons.
   */
  genLamps(tl: TileLights) {
    const t = tl.tile, s = t.roads, spMul = this.settings.spacing * (t.z === 14 ? 1 : 3.5);
    const out: number[] = [];
    const colorBias = hash01(tl.key % 2147483647, 5);
    const n = s.lineOffsets.length - 1;
    const cap = this.settings.maxLampsPerTile * LS;
    for (let li = 0; li < n && out.length < cap; li++) {
      const cls = s.classes[li];
      const spec = LAMP_SPEC[cls];
      if (!spec || (s.flags[li] & 1)) continue; // not lit class / tunnel
      const v0 = s.lineOffsets[li], v1 = s.lineOffsets[li + 1];
      const sp = spec.spacing * spMul;
      const near = (s.flags[li] & 2) ? Math.max(spec.near, 500) : spec.near; // bridges / quay roads over water are lit when a settlement is close
      const ci = lampColorIndex(cls, hash01(li, tl.key % 1000003, 9), colorBias);
      let carry = hash01(li, tl.key % 1000003) * sp;
      let seq = 0;
      for (let v = v0; v < v1 - 1; v++) {
        const ax = s.coords[2 * v], az = s.coords[2 * v + 1], bx = s.coords[2 * v + 2], bz = s.coords[2 * v + 3];
        const L = Math.hypot(bx - ax, bz - az);
        if (L < 1e-3) continue;
        const dx = (bx - ax) / L, dz = (bz - az) / L;
        const nx = -dz, nz = dx;
        let d = carry;
        while (d < L) {
          const f = d / L;
          const sgn = (seq & 1) ? 1 : -1;
          const axx = ax + (bx - ax) * f, azz = az + (bz - az) * f;
          const x = axx + nx * spec.side * sgn, z = azz + nz * spec.side * sgn;
          if (this.nearMask(tl, t.originX + x, t.originZ + z, near)) {
            const hh = hashInts(li, v, seq, tl.key % 2147483647);
            out.push(x, z, ci, ((hh >>> 16) & 0xffff) / 65536, li, seq, spec.height, dx, dz, axx, azz);
            seq++;
          }
          d += sp;
        }
        carry = d - L;
      }
    }
    tl.lamps = Float32Array.from(out);
    tl.nLamps = out.length / LS;
  }

  private buildBuffers(tl: TileLights, ctx: LifeContext) {
    const t = tl.tile, I = this.settings.intensity;
    const gl = ctx.frame.gl;
    for (const s of tl.lod) ctx.spriteRenderer.deleteStatic(s);
    tl.lod = [null, null, null];
    let minY = Infinity, maxY = -Infinity;
    for (const h of tl.grid) { if (h < minY) minY = h; if (h > maxY) maxY = h; }
    tl.minY = minY; tl.maxY = maxY + 45;
    if (t.z === 14 && tl.lamps && tl.nLamps) {
      // LOD 0: individual lamps (cut-off luminaires: a little dimmer seen from straight above), LOD 1/2: road-section clusters
      const L = tl.lamps, n = tl.nLamps;
      const boost = villageBoost(n);
      const buf = this.ensure(n);
      for (let k = 0; k < n; k++) {
        const o = k * LS;
        const ci = L[o + 2] | 0, c = LAMP_COLORS[ci], g = LAMP_GAIN[ci] * I * boost;
        const y = this.heightAt(tl, t.originX + L[o], t.originZ + L[o + 1]) + L[o + 6];
        writeLamp(buf, k, L[o], y, L[o + 1], 0.12, c[0] * g, c[1] * g, c[2] * g, 1.3, L[o + 3], true);
      }
      tl.lod[0] = ctx.spriteRenderer.createStatic(gl, buf, n, t.originX, 0, t.originZ);
      tl.lod[1] = this.clusters(tl, ctx, 4, boost);
      tl.lod[2] = this.clusters(tl, ctx, 14, boost);
    } else if (t.z !== 14 && tl.lamps && tl.nLamps >= 3) {
      tl.lod[2] = this.clusters(tl, ctx, 3, villageBoost(tl.nLamps));
    } else if (tl.mask) {
      // no road data: synthesise jittered clusters from the urban mask directly (≈ one lamp per 900 m² of urban area)
      tl.lod[2] = this.maskClusters(tl, ctx, 450);
    }
    tl.empty = !tl.lod[0] && !tl.lod[1] && !tl.lod[2];
    this.stats.lamps += tl.nLamps;
    tl.mask = null;
  }

  /** Clusters of `group` consecutive lamps of the same road: bright points that follow the street axes (no regular grid). */
  private clusters(tl: TileLights, ctx: LifeContext, group: number, boost = 1): StaticSprites | null {
    const L = tl.lamps!, n = tl.nLamps, I = this.settings.intensity * boost;
    const acc = new Map<number, number[]>();
    for (let k = 0; k < n; k++) {
      const o = k * LS;
      const key = L[o + 4] * 65536 + Math.floor(L[o + 5] / group);
      let a = acc.get(key);
      if (!a) { a = [0, 0, 0, 0, 0, 0, 0]; acc.set(key, a); }
      const ci = L[o + 2] | 0, c = LAMP_COLORS[ci], g = LAMP_GAIN[ci];
      a[0] += L[o]; a[1] += L[o + 1]; a[2] += c[0] * g; a[3] += c[1] * g; a[4] += c[2] * g; a[5]++; a[6] += L[o + 3];
    }
    return this.emitClusters(tl, ctx, acc, I);
  }

  private maskClusters(tl: TileLights, ctx: LifeContext, cell: number): StaticSprites | null {
    const t = tl.tile, b = t.bounds, m = tl.mask!;
    const px = (b.maxX - b.minX) / MASK, pz = (b.maxZ - b.minZ) / MASK;
    const perPix = (px * pz) / 900;
    const acc = new Map<number, number[]>();
    for (let r = 0; r < MASK; r++) for (let c = 0; c < MASK; c++) {
      if (!m[r * MASK + c]) continue;
      // jittered positions + hashed colour so the clusters do not form a regular lattice
      const hj = hashInts(r, c, tl.key % 100003);
      const x = b.minX + (c + 0.2 + 0.6 * ((hj & 255) / 255)) * px - t.originX, z = b.minZ + (r + 0.2 + 0.6 * (((hj >>> 8) & 255) / 255)) * pz - t.originZ;
      const key = Math.floor(x / cell) * 65536 + Math.floor(z / cell);
      let a = acc.get(key);
      if (!a) { a = [0, 0, 0, 0, 0, 0, 0]; acc.set(key, a); }
      const col = LAMP_COLORS[1 + (((hj >>> 16) & 255) % 3)];
      a[0] += x * perPix; a[1] += z * perPix; a[2] += col[0] * perPix; a[3] += col[1] * perPix; a[4] += col[2] * perPix; a[5] += perPix; a[6] += 0.5 * perPix;
    }
    return this.emitClusters(tl, ctx, acc, this.settings.intensity);
  }

  /** Merged lamps: physical area grows with the lamp count, radiance stays that of one lamp (energy ∝ count, size capped in px by the sprite shader). */
  private emitClusters(tl: TileLights, ctx: LifeContext, acc: Map<number, number[]>, I: number): StaticSprites | null {
    const t = tl.tile;
    const buf = this.ensure(acc.size);
    let k = 0;
    for (const a of acc.values()) {
      const cnt = a[5];
      if (cnt < 0.5) continue;
      const x = a[0] / cnt, z = a[1] / cnt;
      const y = this.heightAt(tl, t.originX + x, t.originZ + z) + 9;
      writeLamp(buf, k++, x, y, z, Math.min(4, 0.12 * Math.sqrt(cnt)), (a[2] / cnt) * I, (a[3] / cnt) * I, (a[4] / cnt) * I, 1.3, a[6] / cnt, false);
    }
    return ctx.spriteRenderer.createStatic(ctx.frame.gl, buf, k, t.originX, 0, t.originZ);
  }

  /**
   * Near field of a tile: a soft light spot on the road under every lamp (≈ 18 × 14 m ellipse along the road, centre
   * luminance `roadSpotCd`, tilted with the terrain slope, same switch threshold as the lamp). Built lazily and
   * incrementally (two terrain heights per lamp) once the camera is close. The spots are horizontal quads on the ground
   * and depth tested, so facades and walls hide them.
   */
  private stepNear(tl: TileLights, ctx: LifeContext) {
    if (tl.nearState === 2) return;
    const t = tl.tile;
    const nl = tl.nLamps;
    if (tl.nearState === 0) {
      tl.nearBuf = new Float32Array(nl * SPRITE_FLOATS);
      tl.nearN = 0; tl.nearIdx = 0; tl.nearPhase = 0; tl.nearState = 1;
    }
    const buf = tl.nearBuf!;
    const L = tl.lamps;
    let work = 0;
    while (work < 120 && tl.nearState === 1) {
      if (!L || tl.nearIdx >= nl) { tl.nearState = 2; break; }
      const o = tl.nearIdx * LS;
      const ci = L[o + 2] | 0;
      const ax = L[o + 9], az = L[o + 10], dx = L[o + 7], dz = L[o + 8];
      const x0 = ax - dx * SPOT_LEN * 0.5, z0 = az - dz * SPOT_LEN * 0.5, x1 = ax + dx * SPOT_LEN * 0.5, z1 = az + dz * SPOT_LEN * 0.5;
      let y0 = ctx.heightNow(t.originX + x0, t.originZ + z0), y1 = ctx.heightNow(t.originX + x1, t.originZ + z1);
      if (y0 === null) y0 = this.heightAt(tl, t.originX + x0, t.originZ + z0);
      if (y1 === null) y1 = this.heightAt(tl, t.originX + x1, t.originZ + z1);
      const col = unitLuminance(LAMP_COLORS[ci]);
      const g = this.settings.roadSpotCd * spotGain(L[o + 6]) * CD_TO_RAD;
      const o2 = tl.nearN * SPRITE_FLOATS;
      buf[o2] = x0; buf[o2 + 1] = y0; buf[o2 + 2] = z0; buf[o2 + 3] = SPOT_LEN;
      buf[o2 + 4] = col[0] * g; buf[o2 + 5] = col[1] * g; buf[o2 + 6] = col[2] * g; buf[o2 + 7] = 0;
      buf[o2 + 8] = dx; buf[o2 + 9] = (y1 - y0) / SPOT_LEN; buf[o2 + 10] = dz; buf[o2 + 11] = SPOT_HALF_WIDTH;
      buf[o2 + 12] = 1; buf[o2 + 13] = L[o + 3] * 0.999; buf[o2 + 14] = 1; buf[o2 + 15] = 0;
      tl.nearN++; tl.nearIdx++; work++;
    }
    if (tl.nearState === 2 && tl.nearN > 0) tl.near = ctx.spriteRenderer.createStatic(ctx.frame.gl, buf, tl.nearN, t.originX, 0, t.originZ);
    if (tl.nearState === 2) tl.nearBuf = null;
  }

  private ensure(n: number) {
    if (this.scratch.length < n * SPRITE_FLOATS) this.scratch = new Float32Array(Math.max(n * SPRITE_FLOATS, this.scratch.length * 2));
    return this.scratch;
  }

  private drop(key: number) {
    const tl = this.tiles.get(key);
    if (!tl) return;
    this.tiles.delete(key);
    for (const s of tl.lod) this.pendingDelete.push(s);
    this.pendingDelete.push(tl.near);
  }
  /** Static buffers to delete (needs the renderer; flushed by the owner). */
  readonly pendingDelete: (StaticSprites | null)[] = [];

  dispose() { for (const tl of this.tiles.values()) { for (const s of tl.lod) this.pendingDelete.push(s); this.pendingDelete.push(tl.near); } this.tiles.clear(); this.queue.length = 0; }
}

function writeLamp(buf: Float32Array, k: number, x: number, y: number, z: number, radius: number, r: number, g: number, b: number, minPx: number, threshold: number, shielded: boolean) {
  const o = k * SPRITE_FLOATS;
  buf[o] = x; buf[o + 1] = y; buf[o + 2] = z; buf[o + 3] = radius;
  buf[o + 4] = r; buf[o + 5] = g; buf[o + 6] = b; buf[o + 7] = minPx;
  // individual luminaires are cut off towards the sky: brightest from the side / below, 55 % seen from straight above
  buf[o + 8] = 0; buf[o + 9] = -1; buf[o + 10] = 0; buf[o + 11] = shielded ? 0.8 : 0;
  buf[o + 12] = 0; buf[o + 13] = threshold * 0.999; buf[o + 14] = shielded ? 0.55 : 1; buf[o + 15] = 0;
}
