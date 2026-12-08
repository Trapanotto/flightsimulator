// Tile lists and throttled prefetching of a hotspot's terrain + imagery tiles into the tile cache.
import { lonToMercX, mercYToLat } from '../../core/geo';
import {
  DEFAULT_TERRAIN_TEMPLATE, imageryTileUrl, SWISSIMAGE_URL, TERRAIN_LAYER_URL, terrainTileUrl, tileAt, tileBounds,
} from '../terrain/tileMath';
import type { Hotspot } from './hotspots';
import { cachedFetch, isTileCached } from './tileCache';

export const MAX_PARALLEL = 6;
/** Total tile budget per hotspot (terrain + imagery). */
export const HOTSPOT_TILE_BUDGET = 1500;
/** Share of the budget for terrain tiles (they are 5-20x larger than JPEGs). */
export const TERRAIN_BUDGET_SHARE = 0.27;
export const TERRAIN_MIN_ZOOM = 9;
export const IMAGERY_MIN_ZOOM = 11;
/** Never enumerate more tiles than this per level while probing (treated as "too many"). */
const ENUM_LIMIT = 20_000;

export type TileKind = 'terrain' | 'imagery';
export interface TileRef { kind: TileKind; z: number; x: number; y: number; url: string }
export interface LevelPlan { z: number; radiusM: number; count: number }

const M_PER_DEG = 111_320;

/** Tile x/y index ranges of a circle's bounding box (inclusive). */
function bboxRange(scheme: 'tms' | 'xyz', z: number, lon: number, lat: number, rM: number) {
  const dLat = rM / M_PER_DEG;
  const dLon = rM / (M_PER_DEG * Math.cos((lat * Math.PI) / 180));
  if (scheme === 'tms') {
    const [x0, y0] = tileAt(lon - dLon, lat - dLat, z);
    const [x1, y1] = tileAt(lon + dLon, lat + dLat, z);
    return { x0, x1, y0, y1 };
  }
  const n = 2 ** z;
  const merc = (la: number) => { const s = Math.sin((la * Math.PI) / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
  const cl = (v: number) => Math.min(n - 1, Math.max(0, Math.floor(v * n)));
  return { x0: cl(lonToMercX(lon - dLon)), x1: cl(lonToMercX(lon + dLon)), y0: cl(merc(lat + dLat)), y1: cl(merc(lat - dLat)) };
}

/** Geographic bounds of an XYZ (3857) tile. */
function xyzBounds(z: number, x: number, y: number) {
  const n = 2 ** z;
  return { west: (x / n) * 360 - 180, east: ((x + 1) / n) * 360 - 180, north: mercYToLat(y / n), south: mercYToLat((y + 1) / n) };
}

/**
 * Tiles (x, y) of level z that intersect the circle (lon, lat, radiusM).
 * scheme 'tms' = geographic TMS terrain pyramid (y from south); 'xyz' = Web-Mercator WMTS (y from north).
 * Returns null when the bounding box exceeds `limit` tiles (too many to be useful).
 */
export function tilesInCircle(scheme: 'tms' | 'xyz', z: number, lon: number, lat: number, radiusM: number, limit = ENUM_LIMIT): Array<[number, number]> | null {
  const { x0, x1, y0, y1 } = bboxRange(scheme, z, lon, lat, radiusM);
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > limit) return null;
  const mLon = M_PER_DEG * Math.cos((lat * Math.PI) / 180);
  const out: Array<[number, number]> = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const b = scheme === 'tms' ? tileBounds(z, x, y) : xyzBounds(z, x, y);
      const cx = Math.min(b.east, Math.max(b.west, lon)), cy = Math.min(b.north, Math.max(b.south, lat));
      if (Math.hypot((cx - lon) * mLon, (cy - lat) * M_PER_DEG) <= radiusM) out.push([x, y]);
    }
  }
  return out;
}

/**
 * Choose zoom levels (and, for the finest one, a shrunken radius) so that the total stays within `budget`.
 * Levels are taken from minZoom upward with the full radius while they fit; the first level that does not
 * fit is covered with the largest radius (>= 25 % of the full one) that still fits, then planning stops.
 */
export function planLevels(scheme: 'tms' | 'xyz', minZoom: number, maxZoom: number, lon: number, lat: number, radiusM: number, budget: number): LevelPlan[] {
  const plan: LevelPlan[] = [];
  let used = 0;
  for (let z = minZoom; z <= maxZoom; z++) {
    const full = tilesInCircle(scheme, z, lon, lat, radiusM, ENUM_LIMIT)?.length ?? Infinity;
    if (used + full <= budget) { plan.push({ z, radiusM, count: full }); used += full; continue; }
    const room = budget - used;
    let lo = radiusM * 0.25, hi = radiusM, best: LevelPlan | null = null;
    for (let i = 0; i < 12 && room > 0; i++) {
      const mid = (lo + hi) / 2;
      const c = tilesInCircle(scheme, z, lon, lat, mid, ENUM_LIMIT)?.length ?? Infinity;
      if (c <= room) { best = { z, radiusM: mid, count: c }; lo = mid; } else hi = mid;
    }
    if (!best) { // even 25 % did not fit; try exactly that as a last resort
      const c = tilesInCircle(scheme, z, lon, lat, radiusM * 0.25, ENUM_LIMIT)?.length ?? Infinity;
      if (c > 0 && c <= room) best = { z, radiusM: radiusM * 0.25, count: c };
    }
    if (best && best.count > 0) plan.push(best);
    break;
  }
  return plan;
}

export interface PlanOptions {
  /** Total budget (terrain + imagery). */
  budget?: number;
  terrainTemplate?: string;
  /** Base for a relative terrain template (directory of layer.json). */
  terrainBase?: string;
  imageryTemplate?: string;
}

export interface HotspotPlan {
  hotspot: Hotspot;
  terrainLevels: LevelPlan[];
  imageryLevels: LevelPlan[];
  /** All tiles, coarse to fine and near-centre first. */
  tiles: TileRef[];
  terrainCount: number;
  imageryCount: number;
}

const layerBase = TERRAIN_LAYER_URL.slice(0, TERRAIN_LAYER_URL.lastIndexOf('/') + 1);

/** Tile lists for a hotspot, reusing the URL builders of the terrain/imagery sources. */
export function planHotspot(h: Hotspot, opts: PlanOptions = {}): HotspotPlan {
  const budget = Math.max(0, opts.budget ?? HOTSPOT_TILE_BUDGET);
  const tBudget = Math.round(budget * TERRAIN_BUDGET_SHARE);
  const iBudget = budget - tBudget;
  const tTemplate = opts.terrainTemplate ?? DEFAULT_TERRAIN_TEMPLATE;
  const tBase = opts.terrainBase ?? layerBase;
  const iTemplate = opts.imageryTemplate ?? SWISSIMAGE_URL;

  const terrainLevels = planLevels('tms', TERRAIN_MIN_ZOOM, h.terrainMaxZoom, h.lon, h.lat, h.radiusM, tBudget);
  const imageryLevels = planLevels('xyz', IMAGERY_MIN_ZOOM, h.imageryMaxZoom, h.lon, h.lat, h.radiusM, iBudget);

  const mLon = M_PER_DEG * Math.cos((h.lat * Math.PI) / 180);
  const keyed: Array<{ rank: number; d: number; ref: TileRef }> = [];
  for (const L of terrainLevels) {
    for (const [x, y] of tilesInCircle('tms', L.z, h.lon, h.lat, L.radiusM) ?? []) {
      const b = tileBounds(L.z, x, y);
      const d = Math.hypot(((b.west + b.east) / 2 - h.lon) * mLon, ((b.south + b.north) / 2 - h.lat) * M_PER_DEG);
      keyed.push({ rank: L.z, d, ref: { kind: 'terrain', z: L.z, x, y, url: terrainTileUrl(tTemplate, tBase, L.z, x, y) } });
    }
  }
  for (const L of imageryLevels) {
    for (const [x, y] of tilesInCircle('xyz', L.z, h.lon, h.lat, L.radiusM) ?? []) {
      const b = xyzBounds(L.z, x, y);
      const d = Math.hypot(((b.west + b.east) / 2 - h.lon) * mLon, ((b.south + b.north) / 2 - h.lat) * M_PER_DEG);
      // imagery z is about terrain z + 2 for the same ground resolution
      keyed.push({ rank: L.z - 2, d, ref: { kind: 'imagery', z: L.z, x, y, url: imageryTileUrl(iTemplate, L.z, x, y) } });
    }
  }
  keyed.sort((a, b) => a.rank - b.rank || a.d - b.d);
  const tiles = keyed.map((k) => k.ref);
  const terrainCount = terrainLevels.reduce((s, l) => s + l.count, 0);
  const imageryCount = imageryLevels.reduce((s, l) => s + l.count, 0);
  return { hotspot: h, terrainLevels, imageryLevels, tiles, terrainCount, imageryCount };
}

// ------------------------------------------------------------------ prefetching

export interface PrefetchProgress {
  id: string;
  name: string;
  done: number;
  total: number;
  /** Already in the cache when visited. */
  cached: number;
  /** HTTP 403/404: tile does not exist (not cached, not retried). */
  missing: number;
  /** Errors after retries. */
  failed: number;
  state: 'running' | 'done' | 'cancelled';
}

export interface PrefetchDeps {
  fetchTile?: (url: string, init?: RequestInit) => Promise<Response>;
  isCached?: (url: string) => Promise<boolean>;
  /** How many requests may run right now (0 = hold). Polled; capped at MAX_PARALLEL. */
  allowed?: () => number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  /** Poll interval while held (ms). */
  holdMs?: number;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const MAX_ATTEMPTS = 3;

/** Download all tiles of a plan through the cache. Resolves when finished or aborted. */
export async function runPrefetch(plan: HotspotPlan, deps: PrefetchDeps = {}, signal?: AbortSignal, onProgress?: (p: PrefetchProgress) => void): Promise<PrefetchProgress> {
  const fetchTile = deps.fetchTile ?? cachedFetch;
  const isCached = deps.isCached ?? isTileCached;
  const allowed = deps.allowed ?? (() => MAX_PARALLEL);
  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? (() => Date.now());
  const holdMs = deps.holdMs ?? 250;

  const prog: PrefetchProgress = { id: plan.hotspot.id, name: plan.hotspot.name, done: 0, total: plan.tiles.length, cached: 0, missing: 0, failed: 0, state: 'running' };
  const queue = plan.tiles.map((t) => ({ t, attempts: 0 }));
  let inflight = 0;
  let hostBackoffUntil = 0;
  let hostAttempts = 0;
  const emit = () => onProgress?.(prog);
  emit();

  const worker = async (idx: number) => {
    while (!signal?.aborted) {
      if (!queue.length) { if (inflight === 0) return; await sleep(50); continue; }
      if (idx >= Math.min(MAX_PARALLEL, allowed()) || now() < hostBackoffUntil) { await sleep(holdMs); continue; }
      const job = queue.shift()!;
      inflight++;
      try {
        if (await isCached(job.t.url)) { prog.cached++; prog.done++; continue; }
        const res = await fetchTile(job.t.url, { signal, mode: 'cors', credentials: 'omit' });
        if (res.status === 429 || res.status >= 500) {
          try { await res.body?.cancel(); } catch { /* ignore */ }
          if (res.status === 429) { hostAttempts++; hostBackoffUntil = now() + Math.min(64, 2 ** hostAttempts) * 1000 * (0.75 + Math.random() * 0.5); }
          if (++job.attempts < MAX_ATTEMPTS) queue.push(job); else { prog.failed++; prog.done++; }
        } else if (!res.ok) {
          prog.missing++; prog.done++;
        } else {
          await res.arrayBuffer(); // drain so the cache copy completes
          hostAttempts = 0;
          prog.done++;
        }
      } catch {
        if (signal?.aborted) return;
        if (++job.attempts < MAX_ATTEMPTS) queue.push(job); else { prog.failed++; prog.done++; }
      } finally {
        inflight--;
        emit();
      }
    }
  };

  await Promise.all(Array.from({ length: MAX_PARALLEL }, (_, i) => worker(i)));
  prog.state = signal?.aborted ? 'cancelled' : 'done';
  emit();
  return prog;
}
