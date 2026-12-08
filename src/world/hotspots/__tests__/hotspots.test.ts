import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOTSPOTS, getHotspot, nearestHotspot } from '../hotspots';
import { HOTSPOT_TILE_BUDGET, planHotspot, planLevels, runPrefetch, tilesInCircle } from '../prefetch';
import { cachedFetch, flushTileCacheIndex, isTileCached, resetTileCacheState, setTileCacheLimit, TILE_CACHE_NAME } from '../tileCache';
import { imageryTileUrl, terrainTileUrl, tileAt, tileBounds } from '../../terrain/tileMath';

class MemCache {
  store = new Map<string, Response>();
  async match(k: string) { const r = this.store.get(k); return r ? r.clone() : undefined; }
  async put(k: string, r: Response) { this.store.set(k, new Response(await r.arrayBuffer(), { status: r.status, headers: r.headers })); }
  async delete(k: string) { return this.store.delete(k); }
  async keys() { return [...this.store.keys()].map((url) => ({ url }) as Request); }
}
function mockCaches() {
  const caches = new Map<string, MemCache>();
  const api = {
    open: async (n: string) => { if (!caches.has(n)) caches.set(n, new MemCache()); return caches.get(n)!; },
    keys: async () => [...caches.keys()],
    delete: async (n: string) => caches.delete(n),
  };
  vi.stubGlobal('caches', api);
  return caches;
}
const bytes = (n: number, status = 200) => new Response(new Uint8Array(n), { status, headers: { 'content-length': String(n) } });
const settle = () => new Promise((r) => setTimeout(r, 10));

describe('hotspots data', () => {
  it('has all required hotspots with sane values', () => {
    for (const id of ['lszh', 'lsgg', 'lszb', 'lsgs', 'lszs', 'lsza', 'lsme', 'lsmm', 'lsmp', 'eiger-jungfrau', 'matterhorn', 'lauterbrunnen', 'aletsch', 'luzern', 'thunersee', 'zuerich-stadt']) {
      const h = getHotspot(id)!;
      expect(h, id).toBeTruthy();
      expect(h.lon).toBeGreaterThan(5.9); expect(h.lon).toBeLessThan(10.6);
      expect(h.lat).toBeGreaterThan(45.7); expect(h.lat).toBeLessThan(47.9);
    }
    expect(new Set(HOTSPOTS.map((h) => h.id)).size).toBe(HOTSPOTS.length);
    expect(getHotspot('lszh')!.lat).toBeCloseTo(47.458, 2);
  });
  it('finds nearest hotspot', () => {
    expect(nearestHotspot(8.55, 47.46)?.id).toBe('lszh');
    expect(nearestHotspot(0, 0)).toBeNull();
  });
});

describe('tile lists', () => {
  it('terrain TMS: matterhorn tile and containment', () => {
    expect(tileAt(7.6586, 45.9766, 12)).toEqual([4270, 3094]);
    const t = tilesInCircle('tms', 12, 7.6586, 45.9766, 100)!;
    expect(t).toContainEqual([4270, 3094]);
  });
  it('imagery XYZ: Interlaken z17', () => {
    const t = tilesInCircle('xyz', 17, 7.85, 46.68, 50)!;
    expect(t).toContainEqual([68394, 46271]);
  });
  it('tiles intersect the circle and neighbours do not', () => {
    const lon = 8.55, lat = 47.46, r = 3000;
    const list = tilesInCircle('tms', 14, lon, lat, r)!;
    const mLon = 111320 * Math.cos(lat * Math.PI / 180);
    for (const [x, y] of list) {
      const b = tileBounds(14, x, y);
      const cx = Math.min(b.east, Math.max(b.west, lon)), cy = Math.min(b.north, Math.max(b.south, lat));
      expect(Math.hypot((cx - lon) * mLon, (cy - lat) * 111320)).toBeLessThanOrEqual(r);
    }
    expect(list.length).toBeGreaterThan(4);
  });
  it('counts grow with zoom and null on absurd bbox', () => {
    expect(tilesInCircle('xyz', 18, 8.5, 47.4, 3000)!.length).toBeGreaterThan(tilesInCircle('xyz', 16, 8.5, 47.4, 3000)!.length);
    expect(tilesInCircle('xyz', 22, 8.5, 47.4, 20000)).toBeNull();
  });
  it('uses the shared URL builders', () => {
    expect(terrainTileUrl('20250101/{z}/{x}/{y}.terrain?v=1', 'https://h/v1/', 12, 4270, 3094)).toBe('https://h/v1/20250101/12/4270/3094.terrain?v=1');
    expect(imageryTileUrl('https://w/{z}/{x}/{y}.jpeg', 1, 2, 3)).toBe('https://w/1/2/3.jpeg');
    const p = planHotspot(getHotspot('lszb')!);
    expect(p.tiles.find((t) => t.kind === 'terrain')!.url).toMatch(/^https:\/\/3d\.geo\.admin\.ch\/ch\.swisstopo\.terrain\.3d\/v1\/20250101\/\d+\/\d+\/\d+\.terrain/);
    expect(p.tiles.find((t) => t.kind === 'imagery')!.url).toMatch(/^https:\/\/wmts\.geo\.admin\.ch\/.*\/3857\/\d+\/\d+\/\d+\.jpeg$/);
  });
});

describe('budget', () => {
  it('every hotspot stays within the budget, has no duplicates and is ordered coarse to fine', () => {
    for (const h of HOTSPOTS) {
      const p = planHotspot(h);
      expect(p.tiles.length, h.id).toBeLessThanOrEqual(HOTSPOT_TILE_BUDGET);
      expect(p.tiles.length, h.id).toBeGreaterThan(50);
      expect(new Set(p.tiles.map((t) => t.url)).size).toBe(p.tiles.length);
      expect(p.terrainCount + p.imageryCount).toBe(p.tiles.length);
      expect(p.terrainLevels.every((l) => l.z <= h.terrainMaxZoom)).toBe(true);
      expect(p.imageryLevels.every((l) => l.z <= h.imageryMaxZoom)).toBe(true);
    }
  });
  it('small budget lowers zoom, big radius lowers zoom', () => {
    const h = getHotspot('lszh')!;
    const hi = planHotspot(h, { budget: 1500 }), lo = planHotspot(h, { budget: 200 });
    expect(lo.tiles.length).toBeLessThanOrEqual(200);
    expect(Math.max(...lo.imageryLevels.map((l) => l.z))).toBeLessThan(Math.max(...hi.imageryLevels.map((l) => l.z)));
    const big = planLevels('xyz', 11, 18, 7.9, 46.5, 12000, 1000), small = planLevels('xyz', 11, 18, 7.9, 46.5, 2000, 1000);
    expect(big.at(-1)!.z).toBeLessThan(small.at(-1)!.z);
    expect(planHotspot(h, { budget: 0 }).tiles.length).toBe(0);
  });
});

describe('cachedFetch', () => {
  beforeEach(() => { resetTileCacheState(); setTileCacheLimit(10_000_000); });
  afterEach(() => { vi.unstubAllGlobals(); resetTileCacheState(); });

  it('falls back to plain fetch without caches', async () => {
    vi.stubGlobal('caches', undefined);
    const f = vi.fn(async () => bytes(5));
    vi.stubGlobal('fetch', f);
    const r = await cachedFetch('https://x/1', { mode: 'cors' });
    expect(r.status).toBe(200);
    expect(f).toHaveBeenCalledTimes(1);
    expect(await isTileCached('https://x/1')).toBe(false);
  });

  it('falls back when caches.open throws', async () => {
    vi.stubGlobal('caches', { keys: async () => [], delete: async () => true, open: async () => { throw new Error('denied'); } });
    const f = vi.fn(async () => bytes(5));
    vi.stubGlobal('fetch', f);
    expect((await cachedFetch('https://x/1')).status).toBe(200);
  });

  it('stores 200, serves hits without network', async () => {
    const c = mockCaches();
    const f = vi.fn(async () => bytes(100));
    vi.stubGlobal('fetch', f);
    await (await cachedFetch('https://x/a')).arrayBuffer();
    await settle();
    expect(c.get(TILE_CACHE_NAME)!.store.has('https://x/a')).toBe(true);
    const r = await cachedFetch('https://x/a');
    expect(r.status).toBe(200);
    expect((await r.arrayBuffer()).byteLength).toBe(100);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('never caches 403 / 429 / 500 and passes them through', async () => {
    const c = mockCaches();
    for (const s of [403, 404, 429, 500]) {
      vi.stubGlobal('fetch', vi.fn(async () => bytes(3, s)));
      const r = await cachedFetch(`https://x/${s}`);
      expect(r.status).toBe(s);
    }
    await settle();
    expect([...c.get(TILE_CACHE_NAME)!.store.keys()]).toEqual([]);
  });

  it('propagates network errors and aborts', async () => {
    mockCaches();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('network'); }));
    await expect(cachedFetch('https://x/e')).rejects.toThrow('network');
    const ac = new AbortController(); ac.abort();
    const f = vi.fn(async () => bytes(1));
    vi.stubGlobal('fetch', f);
    await expect(cachedFetch('https://x/z', { signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(f).not.toHaveBeenCalled();
    // abort during the network phase is surfaced by fetch itself
    const ac2 = new AbortController();
    vi.stubGlobal('fetch', vi.fn((_u: string, i: RequestInit) => new Promise((_r, rej) => i.signal!.addEventListener('abort', () => rej(new DOMException('x', 'AbortError'))))));
    const p = cachedFetch('https://x/y', { signal: ac2.signal });
    await settle(); ac2.abort();
    await expect(p).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('evicts least recently used entries over the limit and persists the index', async () => {
    const c = mockCaches();
    setTileCacheLimit(1000);
    vi.stubGlobal('fetch', vi.fn(async () => bytes(400)));
    for (const k of ['a', 'b']) { await (await cachedFetch(`https://x/${k}`)).arrayBuffer(); await settle(); await new Promise((r) => setTimeout(r, 5)); }
    await (await cachedFetch('https://x/a')).arrayBuffer(); // touch a -> b is now oldest
    await new Promise((r) => setTimeout(r, 5));
    await (await cachedFetch('https://x/c')).arrayBuffer(); await settle(); await settle();
    const keys = [...c.get(TILE_CACHE_NAME)!.store.keys()].filter((k) => !k.includes('.invalid'));
    expect(keys).not.toContain('https://x/b');
    expect(keys).toContain('https://x/a');
    expect(keys).toContain('https://x/c');
    await flushTileCacheIndex();
    expect([...c.get(TILE_CACHE_NAME)!.store.keys()].some((k) => k.includes('.invalid'))).toBe(true);
  });

  it('removes older cache versions', async () => {
    const c = mockCaches();
    await caches.open('fsim-tiles-v0');
    vi.stubGlobal('fetch', vi.fn(async () => bytes(1)));
    await cachedFetch('https://x/v');
    expect(c.has('fsim-tiles-v0')).toBe(false);
  });
});

describe('runPrefetch', () => {
  const plan = () => planHotspot(getHotspot('lsgs')!, { budget: 60 });
  const deps = { sleep: async () => {}, isCached: async () => false };

  it('fetches every tile, max 6 parallel, reports progress', async () => {
    const p = plan();
    let active = 0, peak = 0;
    const fetchTile = vi.fn(async () => { active++; peak = Math.max(peak, active); await Promise.resolve(); await Promise.resolve(); active--; return bytes(2); });
    const seen: number[] = [];
    const r = await runPrefetch(p, { ...deps, fetchTile }, undefined, (x) => seen.push(x.done));
    expect(fetchTile).toHaveBeenCalledTimes(p.tiles.length);
    expect(peak).toBeLessThanOrEqual(6);
    expect(peak).toBeGreaterThan(1);
    expect(r).toMatchObject({ done: p.tiles.length, total: p.tiles.length, state: 'done', failed: 0 });
    expect(seen.at(-1)).toBe(p.tiles.length);
  });

  it('counts 403 as missing, skips cached, retries 5xx then fails', async () => {
    const p = plan();
    const urls = p.tiles.map((t) => t.url);
    const fetchTile = vi.fn(async (u: string) => (u === urls[0] ? bytes(1, 403) : u === urls[1] ? bytes(1, 500) : bytes(1)));
    const r = await runPrefetch(p, { ...deps, fetchTile, isCached: async (u) => u === urls[2] }, undefined);
    expect(r.missing).toBe(1);
    expect(r.cached).toBe(1);
    expect(r.failed).toBe(1);
    expect(r.done).toBe(p.tiles.length);
    expect(fetchTile.mock.calls.filter((c) => c[0] === urls[1]).length).toBe(3);
  });

  it('holds while not allowed and stops on abort', async () => {
    const p = plan();
    const fetchTile = vi.fn(async () => bytes(1));
    const ac = new AbortController();
    let polls = 0;
    const r = await runPrefetch(p, { ...deps, fetchTile, allowed: () => 0, sleep: async () => { if (++polls > 20) ac.abort(); } }, ac.signal);
    expect(fetchTile).not.toHaveBeenCalled();
    expect(r.state).toBe('cancelled');
  });

  it('respects reduced concurrency', async () => {
    const p = plan();
    let active = 0, peak = 0;
    const fetchTile = vi.fn(async () => { active++; peak = Math.max(peak, active); await Promise.resolve(); active--; return bytes(1); });
    await runPrefetch(p, { ...deps, fetchTile, allowed: () => 2 });
    expect(peak).toBeLessThanOrEqual(2);
  });
});
