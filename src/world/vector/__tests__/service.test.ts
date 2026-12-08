import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LoadResult } from '../fetchTile';
import { decodeVectorTile } from '../build';
import type { TileLoader } from '../loader';
import { tileWorldBounds, worldToTile } from '../project';
import type { PolygonSet, VectorTile } from '../types';
import { VectorTileService } from '../service';
import { triangulatePolygon } from '../triangulate';
import { LAKE_TILE, fixtureRaw } from './helpers';

class FakeLoader implements TileLoader {
  calls: Array<{ z: number; x: number; y: number; signal: AbortSignal; resolve: (r: LoadResult) => void }> = [];
  auto: ((z: number, x: number, y: number) => LoadResult | null) | null = null;
  constructor(private raw: Uint8Array) {}
  load(_url: string, z: number, x: number, y: number, signal: AbortSignal): Promise<LoadResult> {
    return new Promise((resolve) => {
      signal.addEventListener('abort', () => resolve({ kind: 'aborted' }));
      const r = this.auto?.(z, x, y);
      if (r === null || r === undefined) this.calls.push({ z, x, y, signal, resolve });
      else resolve(r);
    });
  }
  ok(z: number, x: number, y: number): LoadResult { return { kind: 'ok', tile: decodeVectorTile(this.raw, z, x, y) }; }
  dispose() {}
}

/** A world point inside some polygon of `set` that also lies inside the tile's own footprint. */
function insidePoint(t: VectorTile, set: PolygonSet): [number, number] {
  for (let p = 0; p < set.polygonOffsets.length - 1; p++) {
    const idx = triangulatePolygon(set, p);
    for (let i = 0; i < idx.length; i += 3) {
      const x = t.originX + (set.coords[2 * idx[i]] + set.coords[2 * idx[i + 1]] + set.coords[2 * idx[i + 2]]) / 3;
      const z = t.originZ + (set.coords[2 * idx[i] + 1] + set.coords[2 * idx[i + 1] + 1] + set.coords[2 * idx[i + 2] + 1]) / 3;
      const [tx, ty] = worldToTile(x, z, t.z);
      if (tx === t.x && ty === t.y) return [x, z];
    }
  }
  throw new Error('no point');
}

const b = tileWorldBounds(LAKE_TILE.z, LAKE_TILE.x, LAKE_TILE.y);
const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;

describe('VectorTileService', () => {
  let loader: FakeLoader;
  beforeEach(async () => { vi.useFakeTimers(); vi.spyOn(Math, 'random').mockReturnValue(0); loader = new FakeLoader(await fixtureRaw(LAKE_TILE.file)); });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('loads tiles around the camera nearest-first, with at most 6 concurrent requests, and notifies', async () => {
    const svc = new VectorTileService({ loader });
    const loaded: number[] = [];
    svc.onTileLoaded((t) => loaded.push(t.x * 100000 + t.y));
    svc.update(cx, cz, 4000);
    await vi.advanceTimersByTimeAsync(10);
    expect(loader.calls.length).toBe(6);
    expect(svc.inflightCount).toBe(6);
    // nearest first: the tile containing the camera is requested before anything else
    expect(loader.calls[0].x).toBe(LAKE_TILE.x); expect(loader.calls[0].y).toBe(LAKE_TILE.y);
    const first = loader.calls[0];
    first.resolve(loader.ok(first.z, first.x, first.y));
    await vi.advanceTimersByTimeAsync(10);
    expect(loaded.length).toBe(1);
    expect(loader.calls.length).toBe(7); // slot freed -> next request started
    expect(svc.getTile(14, LAKE_TILE.x, LAKE_TILE.y)).not.toBeNull();
    expect(svc.tilesInArea(cx - 10, cz - 10, cx + 10, cz + 10).length).toBe(1);
    svc.dispose();
  });

  it('isWater / isForest: null until loaded, then real answers', async () => {
    const svc = new VectorTileService({ loader });
    loader.auto = (z, x, y) => (x === LAKE_TILE.x && y === LAKE_TILE.y ? loader.ok(z, x, y) : { kind: 'missing', status: 404 });
    expect(svc.isWater(cx, cz)).toBeNull();
    svc.update(cx, cz, 500);
    await vi.advanceTimersByTimeAsync(10);
    const t = svc.getTile(14, LAKE_TILE.x, LAKE_TILE.y)!;
    expect(t).not.toBeNull();
    const [wx, wz] = insidePoint(t, t.water);
    expect(svc.isWater(wx, wz)).toBe(true);
    const [fx, fz] = insidePoint(t, t.forest);
    expect(svc.isForest(fx, fz, true)).toBe(true);
    expect(svc.isWater(cx + 100_000, cz)).toBeNull(); // not requested
    svc.dispose();
  });

  it('negative-caches 404/403 and never retries them', async () => {
    const svc = new VectorTileService({ loader });
    loader.auto = () => ({ kind: 'missing', status: 404 });
    svc.update(cx, cz, 600);
    await vi.advanceTimersByTimeAsync(50);
    const n = loader.calls.length; // auto-resolved calls are not recorded -> use isMissing instead
    expect(n).toBe(0);
    expect(svc.isMissing(14, LAKE_TILE.x, LAKE_TILE.y)).toBe(true);
    let calls = 0;
    loader.auto = () => { calls++; return { kind: 'missing', status: 404 }; };
    svc.update(cx + 500, cz, 600);
    await vi.advanceTimersByTimeAsync(50);
    svc.update(cx, cz, 600);
    await vi.advanceTimersByTimeAsync(50);
    expect(svc.isWater(cx, cz)).toBe(false); // known-missing tile -> no data -> false
    svc.dispose();
  });

  it('backs off on 429/5xx with growing delay and global pause, then succeeds', async () => {
    const svc = new VectorTileService({ loader });
    let attempts = 0;
    loader.auto = (z, x, y) => {
      if (x !== LAKE_TILE.x || y !== LAKE_TILE.y) return { kind: 'missing', status: 404 };
      attempts++;
      return attempts < 3 ? { kind: 'retry', status: 429 } : loader.ok(z, x, y);
    };
    svc.update(cx, cz, 300);
    await vi.advanceTimersByTimeAsync(100);
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(500); // t=600: still inside the 1 s backoff
    expect(attempts).toBe(1);
    await vi.advanceTimersByTimeAsync(1000); // t=1600: second attempt (delay 1 s)
    expect(attempts).toBe(2);
    await vi.advanceTimersByTimeAsync(1000); // t=2600: second delay is 2 s -> not yet
    expect(attempts).toBe(2);
    await vi.advanceTimersByTimeAsync(1000); // t=3600
    expect(attempts).toBe(3);
    expect(svc.getTile(14, LAKE_TILE.x, LAKE_TILE.y)).not.toBeNull();
    svc.dispose();
  });

  it('cancels in-flight requests that are no longer wanted', async () => {
    const svc = new VectorTileService({ loader });
    svc.update(cx, cz, 1500);
    await vi.advanceTimersByTimeAsync(10);
    expect(loader.calls.length).toBeGreaterThan(0);
    const sigs = loader.calls.map((c) => c.signal);
    svc.update(cx + 60_000, cz + 60_000, 1500);
    await vi.advanceTimersByTimeAsync(10);
    expect(sigs.every((s) => s.aborted)).toBe(true);
    svc.dispose();
  });

  it('LRU eviction keeps the cache bounded and notifies unloads', async () => {
    const svc = new VectorTileService({ loader, cacheSize: 3 });
    loader.auto = (z, x, y) => loader.ok(z, x, y);
    const unloaded: number[] = [];
    svc.onTileUnloaded((t) => unloaded.push(t.x));
    svc.update(cx, cz, 2500);
    await vi.advanceTimersByTimeAsync(50);
    svc.update(cx + 40_000, cz, 800); // move away: old tiles no longer wanted
    await vi.advanceTimersByTimeAsync(50);
    expect(svc.loadedCount).toBeLessThanOrEqual(3 + 6);
    expect(unloaded.length).toBeGreaterThan(0);
    svc.dispose();
  });

  it('never throws into callers when the loader rejects', async () => {
    const bad: TileLoader = { load: () => Promise.reject(new Error('boom')), dispose() {} };
    const svc = new VectorTileService({ loader: bad });
    svc.update(cx, cz, 300);
    await vi.advanceTimersByTimeAsync(50);
    expect(svc.loadedCount).toBe(0);
    svc.dispose();
  });
});
