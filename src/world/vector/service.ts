// VectorTileService: streaming, caching and querying of swisstopo vector tiles. No rendering.
import { ForestClass, WaterClass } from './classes';
import { DEFAULT_TILE_URL, tileUrl, type LoadResult } from './fetchTile';
import { pointInPolygonSet } from './geom';
import { createDefaultLoader, type TileLoader } from './loader';
import { tileWorldBounds, worldToTile } from './project';
import type { LayerSelector } from './raster';
import { rasterizeMaskWorld } from './raster';
import type { VectorTile } from './types';

export interface VectorServiceOptions {
  /** Data zoom used when none is given (default 14; 12 for coarse far queries). */
  zoom?: number;
  urlTemplate?: string;
  /** Max decoded tiles kept (default 400). Tiles currently wanted are never evicted. */
  cacheSize?: number;
  maxConcurrent?: number;
  loader?: TileLoader;
  /** Clock override for tests (ms). */
  now?: () => number;
}

interface Bounds { minX: number; minZ: number; maxX: number; maxZ: number }
interface Inflight { ctrl: AbortController }
interface Fail { count: number; until: number }

const MAX_RETRIES = 6;
const key = (z: number, x: number, y: number) => z * 4294967296 + x * 32768 + y;

export class VectorTileService {
  zoom: number;
  readonly maxConcurrent: number;
  readonly cacheSize: number;
  private readonly template: string;
  private readonly loader: TileLoader;
  private readonly now: () => number;

  private tiles = new Map<number, VectorTile>(); // insertion order = LRU order (oldest first)
  private missing = new Map<number, number>(); // key -> negative-cache expiry (Infinity for 403/404)
  private inflight = new Map<number, Inflight>();
  private fails = new Map<number, Fail>();
  private wanted = new Map<number, { z: number; x: number; y: number; prio: number }>();
  private extra = new Map<number, { z: number; x: number; y: number; prio: number; expires: number }>();
  private boundsCache = new Map<number, Bounds>();
  private globalPauseUntil = 0;
  private pumpTimer: ReturnType<typeof setTimeout> | null = null;
  private loadedCbs = new Set<(t: VectorTile) => void>();
  private unloadedCbs = new Set<(t: VectorTile) => void>();
  private lastUpdate = { x: NaN, z: NaN, r: NaN, zoom: NaN };
  private disposed = false;
  private lastLookup: { key: number; tile: VectorTile | null } | null = null;

  constructor(opts: VectorServiceOptions = {}) {
    this.zoom = opts.zoom ?? 14;
    this.template = opts.urlTemplate ?? DEFAULT_TILE_URL;
    this.cacheSize = opts.cacheSize ?? 400;
    this.maxConcurrent = opts.maxConcurrent ?? 6;
    this.loader = opts.loader ?? createDefaultLoader();
    this.now = opts.now ?? (() => Date.now());
  }

  // ------------------------------------------------------------------ subscriptions
  /** Called on the main thread whenever a tile finished loading. Returns an unsubscribe function. */
  onTileLoaded(cb: (t: VectorTile) => void): () => void { this.loadedCbs.add(cb); return () => this.loadedCbs.delete(cb); }
  /** Called when a tile is evicted from the cache (free GPU resources built from it). */
  onTileUnloaded(cb: (t: VectorTile) => void): () => void { this.unloadedCbs.add(cb); return () => this.unloadedCbs.delete(cb); }

  // ------------------------------------------------------------------ tile access
  /** Loaded tile or null (also null for tiles that do not exist). Refreshes LRU position. */
  getTile(z: number, x: number, y: number): VectorTile | null {
    const k = key(z, x, y);
    const t = this.tiles.get(k);
    if (!t) return null;
    this.tiles.delete(k); this.tiles.set(k, t);
    return t;
  }
  /** True once a tile is known not to exist (HTTP 403/404). */
  isMissing(z: number, x: number, y: number): boolean {
    const e = this.missing.get(key(z, x, y));
    return e !== undefined && e > this.now();
  }
  get loadedCount() { return this.tiles.size; }
  get inflightCount() { return this.inflight.size; }
  get pendingCount() { return this.wantedList().filter((w) => !this.tiles.has(key(w.z, w.x, w.y)) && !this.isMissing(w.z, w.x, w.y)).length; }

  /** Loaded tiles whose footprint intersects the world rectangle. */
  tilesInArea(minX: number, minZ: number, maxX: number, maxZ: number, zoom = this.zoom): VectorTile[] {
    const out: VectorTile[] = [];
    for (const t of this.tiles.values()) {
      if (t.z !== zoom) continue;
      const b = t.bounds;
      if (b.maxX < minX || b.minX > maxX || b.maxZ < minZ || b.minZ > maxZ) continue;
      out.push(t);
    }
    return out;
  }

  /** XYZ tile indices (nearest first) at `zoom` whose footprint intersects the world rectangle. */
  tileKeysForArea(minX: number, minZ: number, maxX: number, maxZ: number, zoom = this.zoom, maxTiles = 600): Array<{ z: number; x: number; y: number; prio: number }> {
    const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const xs = [minX, cx, maxX], zs = [minZ, cz, maxZ];
    for (const px of xs) for (const pz of zs) {
      const [tx, ty] = worldToTile(px, pz, zoom);
      if (tx < x0) x0 = tx; if (tx > x1) x1 = tx; if (ty < y0) y0 = ty; if (ty > y1) y1 = ty;
    }
    const n = 2 ** zoom;
    x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(n - 1, x1 + 1); y1 = Math.min(n - 1, y1 + 1);
    const out: Array<{ z: number; x: number; y: number; prio: number }> = [];
    for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) {
      const b = this.boundsOf(zoom, tx, ty);
      if (b.maxX < minX || b.minX > maxX || b.maxZ < minZ || b.minZ > maxZ) continue;
      const mx = (b.minX + b.maxX) / 2 - cx, mz = (b.minZ + b.maxZ) / 2 - cz;
      out.push({ z: zoom, x: tx, y: ty, prio: Math.hypot(mx, mz) });
    }
    out.sort((a, b) => a.prio - b.prio);
    if (out.length > maxTiles) out.length = maxTiles;
    return out;
  }

  private boundsOf(z: number, x: number, y: number): Bounds {
    const k = key(z, x, y);
    let b = this.boundsCache.get(k);
    if (!b) {
      b = tileWorldBounds(z, x, y);
      if (this.boundsCache.size > 4000) this.boundsCache.clear();
      this.boundsCache.set(k, b);
    }
    return b;
  }

  // ------------------------------------------------------------------ requests
  /**
   * Ask for all tiles intersecting a world rectangle (additive, nearest to the rectangle centre first).
   * Requests stay alive for ~5 s; call again to keep them (or use `update`). Returns the number of tiles still missing.
   * `prioOffset` (m) is added to the distance-based priority so background requests queue behind camera tiles.
   */
  requestArea(minX: number, minZ: number, maxX: number, maxZ: number, zoom = this.zoom, prioOffset = 0): number {
    const expires = this.now() + 5000;
    let pending = 0;
    for (const t of this.tileKeysForArea(minX, minZ, maxX, maxZ, zoom)) {
      const k = key(t.z, t.x, t.y);
      // never demote an existing, more urgent request for the same tile
      const prev = this.extra.get(k);
      const prio = t.prio + prioOffset;
      this.extra.set(k, { ...t, prio: prev && prev.expires > this.now() ? Math.min(prev.prio, prio) : prio, expires });
      if (!this.tiles.has(k) && !this.isMissing(t.z, t.x, t.y)) pending++;
    }
    this.schedulePump(0);
    return pending;
  }

  /**
   * Convenience: keep all tiles within `radius` metres of the camera loaded, nearest first; requests for
   * tiles that fell out of range are cancelled. Cheap to call every frame (recomputes when the camera moved > 40 m).
   */
  update(cameraX: number, cameraZ: number, radius: number, zoom = this.zoom): void {
    if (this.disposed) return;
    const lu = this.lastUpdate;
    if (zoom === lu.zoom && radius === lu.r && Math.hypot(cameraX - lu.x, cameraZ - lu.z) < 40) return;
    this.lastUpdate = { x: cameraX, z: cameraZ, r: radius, zoom };
    const list = this.tileKeysForArea(cameraX - radius, cameraZ - radius, cameraX + radius, cameraZ + radius, zoom);
    this.wanted.clear();
    for (const t of list) {
      // circle test on the tile AABB
      const b = this.boundsOf(t.z, t.x, t.y);
      const dx = Math.max(b.minX - cameraX, 0, cameraX - b.maxX), dz = Math.max(b.minZ - cameraZ, 0, cameraZ - b.maxZ);
      if (dx * dx + dz * dz > radius * radius) continue;
      this.wanted.set(key(t.z, t.x, t.y), { ...t, prio: Math.hypot((b.minX + b.maxX) / 2 - cameraX, (b.minZ + b.maxZ) / 2 - cameraZ) });
    }
    // cancel in-flight requests nobody wants any more
    for (const [k, f] of this.inflight) if (!this.isWanted(k)) f.ctrl.abort();
    this.schedulePump(0);
  }

  private isWanted(k: number) { return this.wanted.has(k) || (this.extra.get(k)?.expires ?? 0) > this.now(); }
  private wantedList() {
    const t = this.now();
    const out = [...this.wanted.values()];
    for (const [k, e] of this.extra) { if (e.expires <= t) this.extra.delete(k); else if (!this.wanted.has(k)) out.push(e); }
    return out;
  }

  // ------------------------------------------------------------------ pump
  private schedulePump(delay: number) {
    if (this.disposed) return;
    if (this.pumpTimer !== null) { if (delay > 0) return; clearTimeout(this.pumpTimer); }
    this.pumpTimer = setTimeout(() => { this.pumpTimer = null; this.pump(); }, delay);
  }

  private pump() {
    if (this.disposed) return;
    const t = this.now();
    if (t < this.globalPauseUntil) { this.schedulePump(this.globalPauseUntil - t + 5); return; }
    const todo = this.wantedList().filter((w) => {
      const k = key(w.z, w.x, w.y);
      if (this.tiles.has(k) || this.inflight.has(k) || this.isMissing(w.z, w.x, w.y)) return false;
      const f = this.fails.get(k);
      return !f || f.until <= t;
    });
    todo.sort((a, b) => a.prio - b.prio);
    for (const w of todo) {
      if (this.inflight.size >= this.maxConcurrent) break;
      this.start(w.z, w.x, w.y);
    }
    // wake up when the earliest backoff expires
    let next = Infinity;
    for (const f of this.fails.values()) if (f.until > t && f.until < next) next = f.until;
    if (next < Infinity && todo.length) this.schedulePump(next - t + 5);
  }

  private start(z: number, x: number, y: number) {
    const k = key(z, x, y);
    const ctrl = new AbortController();
    this.inflight.set(k, { ctrl });
    const url = tileUrl(this.template, z, x, y);
    let p: Promise<LoadResult>;
    try { p = this.loader.load(url, z, x, y, ctrl.signal); } catch { p = Promise.resolve<LoadResult>({ kind: 'retry', status: 0 }); }
    p.catch((): LoadResult => ({ kind: 'retry', status: 0 })).then((res) => {
      if (this.inflight.get(k)?.ctrl !== ctrl) return;
      this.inflight.delete(k);
      if (this.disposed) return;
      switch (res.kind) {
        case 'ok': this.fails.delete(k); this.store(res.tile); break;
        case 'missing': this.missing.set(k, Infinity); break;
        case 'aborted': break;
        case 'retry': this.fail(k, res.status, res.retryAfterMs); break;
      }
      this.pump();
    });
  }

  private fail(k: number, status: number, retryAfterMs?: number) {
    const f = this.fails.get(k) ?? { count: 0, until: 0 };
    f.count++;
    if (f.count > MAX_RETRIES) { this.missing.set(k, this.now() + 5 * 60_000); this.fails.delete(k); return; }
    const base = Math.min(64_000, 1000 * 2 ** (f.count - 1));
    const delay = Math.max(retryAfterMs ?? 0, base * (1 + Math.random() * 0.25));
    f.until = this.now() + delay;
    this.fails.set(k, f);
    if (status === 429) this.globalPauseUntil = Math.max(this.globalPauseUntil, this.now() + delay);
  }

  private store(tile: VectorTile) {
    const k = key(tile.z, tile.x, tile.y);
    this.tiles.set(k, tile);
    this.boundsCache.set(k, tile.bounds);
    this.lastLookup = null;
    this.evict();
    for (const cb of this.loadedCbs) { try { cb(tile); } catch (e) { console.error(e); } }
  }

  private evict() {
    if (this.tiles.size <= this.cacheSize) return;
    for (const [k, t] of this.tiles) {
      if (this.tiles.size <= this.cacheSize) break;
      if (this.isWanted(k)) continue;
      this.tiles.delete(k);
      this.lastLookup = null;
      for (const cb of this.unloadedCbs) { try { cb(t); } catch (e) { console.error(e); } }
    }
  }

  // ------------------------------------------------------------------ point queries
  /** Loaded tile at `zoom` (default service zoom, falling back to z12/z14) containing the world point, or null. */
  tileAt(x: number, z: number, zoom?: number): VectorTile | null {
    const zooms = zoom !== undefined ? [zoom] : this.zoom === 14 ? [14, 12] : [this.zoom, 14];
    for (const zz of zooms) {
      const [tx, ty] = worldToTile(x, z, zz);
      const t = this.getTile(zz, tx, ty);
      if (t) return t;
    }
    return null;
  }

  /** Cached variant for per-frame bulk queries (many points in the same tile). */
  private tileAtCached(x: number, z: number): VectorTile | null {
    const l = this.lastLookup;
    if (l?.tile) {
      const b = l.tile.bounds;
      // inside the inscribed safe box of the tile footprint (conservative: shrink by 2%)
      const mx = (b.maxX - b.minX) * 0.02, mz = (b.maxZ - b.minZ) * 0.02;
      if (x > b.minX + mx && x < b.maxX - mx && z > b.minZ + mz && z < b.maxZ - mz && insideQuad(l.tile.corners, x, z)) return l.tile;
    }
    const t = this.tileAt(x, z);
    this.lastLookup = { key: 0, tile: t };
    return t;
  }

  /** true/false if the covering tile is loaded; null if not loaded yet (false if the tile does not exist). Swimming pools are ignored. */
  isWater(x: number, z: number): boolean | null {
    const t = this.tileAtCached(x, z);
    if (!t) return this.missingAt(x, z) ? false : null;
    return pointInPolygonSet(t.water, t.originX, t.originZ, x, z, (c) => c !== WaterClass.POOL);
  }

  /** Forest at the point (dense + loose forest; `includeShrub` adds woody_plant/scrub). null if the tile is not loaded. */
  isForest(x: number, z: number, includeShrub = false): boolean | null {
    const t = this.tileAtCached(x, z);
    if (!t) return this.missingAt(x, z) ? false : null;
    return pointInPolygonSet(t.forest, t.originX, t.originZ, x, z, includeShrub ? undefined : (c) => c === ForestClass.FOREST || c === ForestClass.LOOSE_FOREST || c === 0);
  }

  private missingAt(x: number, z: number): boolean {
    const [tx, ty] = worldToTile(x, z, this.zoom);
    return this.isMissing(this.zoom, tx, ty);
  }

  /** Axis-aligned world-space mask from all loaded tiles of `zoom` (see raster.ts for layout). */
  rasterizeMaskWorld(minX: number, minZ: number, maxX: number, maxZ: number, size: number, layer: LayerSelector | LayerSelector[], zoom = this.zoom): Uint8Array {
    return rasterizeMaskWorld(this.tilesInArea(minX, minZ, maxX, maxZ, zoom), minX, minZ, maxX, maxZ, size, layer);
  }

  dispose() {
    this.disposed = true;
    if (this.pumpTimer !== null) clearTimeout(this.pumpTimer);
    for (const f of this.inflight.values()) f.ctrl.abort();
    this.inflight.clear();
    this.loader.dispose();
    this.tiles.clear(); this.wanted.clear(); this.extra.clear();
  }
}

function insideQuad(c: Float64Array, x: number, z: number): boolean {
  let pos = 0, neg = 0;
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) & 3;
    const cr = (c[2 * j] - c[2 * i]) * (z - c[2 * i + 1]) - (c[2 * j + 1] - c[2 * i + 1]) * (x - c[2 * i]);
    if (cr > 0) pos++; else if (cr < 0) neg++;
  }
  return pos === 0 || neg === 0;
}
