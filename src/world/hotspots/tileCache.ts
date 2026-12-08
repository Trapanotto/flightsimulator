// Persistent tile cache (Cache Storage API) with a size limit and LRU-style eviction.
// `cachedFetch` is a drop-in for `fetch(url, init)` for GET tile requests:
//  - hit  -> cached Response (no network)
//  - miss -> network fetch; only HTTP 200 responses are stored (403 "no tile", 429, 5xx are never cached)
//  - no `caches` / any cache error -> plain fetch; network errors and AbortSignal behave exactly like fetch.
// Cache Storage has no access times, so a small JSON index (url -> last use, size) lives in the same cache.

export const TILE_CACHE_PREFIX = 'fsim-tiles-';
export const TILE_CACHE_VERSION = 1;
export const TILE_CACHE_NAME = `${TILE_CACHE_PREFIX}v${TILE_CACHE_VERSION}`;
/** Synthetic key of the index entry (never fetched). */
const INDEX_KEY = 'https://fsim-tile-cache.invalid/index.json';
const DEFAULT_LIMIT_BYTES = 640 * 1024 * 1024;
/** Eviction target as a fraction of the limit (hysteresis so we do not evict on every write). */
const EVICT_TO = 0.85;
const UNKNOWN_SIZE = 150_000;
const INDEX_FLUSH_MS = 3000;

interface Entry { t: number; s: number }
interface State {
  cache: Cache;
  index: Map<string, Entry>;
  total: number;
  timer: ReturnType<typeof setTimeout> | null;
  dirty: boolean;
}

let statePromise: Promise<State | null> | null = null;
let limitBytes = DEFAULT_LIMIT_BYTES;

export function setTileCacheLimit(bytes: number) { limitBytes = Math.max(0, bytes); }
export function getTileCacheLimit() { return limitBytes; }

/** Forget the opened cache handle (tests / after clearing storage). Does not delete stored data. */
export function resetTileCacheState() {
  if (statePromise) void statePromise.then((s) => { if (s?.timer) clearTimeout(s.timer); });
  statePromise = null;
}

function abortError(signal: AbortSignal): unknown {
  const r = (signal as { reason?: unknown }).reason;
  return r ?? new DOMException('The operation was aborted.', 'AbortError');
}
function throwIfAborted(signal?: AbortSignal | null) { if (signal?.aborted) throw abortError(signal); }

function getState(): Promise<State | null> {
  if (!statePromise) statePromise = openState().catch(() => null);
  return statePromise;
}

async function openState(): Promise<State | null> {
  if (typeof caches === 'undefined' || !caches) return null;
  // drop older cache versions
  try {
    for (const k of await caches.keys()) if (k.startsWith(TILE_CACHE_PREFIX) && k !== TILE_CACHE_NAME) await caches.delete(k);
  } catch { /* ignore */ }
  const cache = await caches.open(TILE_CACHE_NAME);
  const index = new Map<string, Entry>();
  let total = 0;
  let loaded = false;
  try {
    const r = await cache.match(INDEX_KEY);
    if (r) {
      const j = (await r.json()) as Record<string, [number, number]>;
      for (const [u, v] of Object.entries(j)) { index.set(u, { t: v[0], s: v[1] }); total += v[1]; }
      loaded = true;
    }
  } catch { /* rebuild below */ }
  if (!loaded) {
    try {
      for (const req of await cache.keys()) {
        if (req.url === INDEX_KEY) continue;
        index.set(req.url, { t: 0, s: UNKNOWN_SIZE });
        total += UNKNOWN_SIZE;
      }
    } catch { /* empty index */ }
  }
  return { cache, index, total, timer: null, dirty: false };
}

function scheduleFlush(st: State) {
  st.dirty = true;
  if (st.timer) return;
  st.timer = setTimeout(() => { st.timer = null; void flush(st); }, INDEX_FLUSH_MS);
}

async function flush(st: State) {
  if (!st.dirty) return;
  st.dirty = false;
  const obj: Record<string, [number, number]> = {};
  for (const [u, e] of st.index) obj[u] = [e.t, e.s];
  try {
    await st.cache.put(INDEX_KEY, new Response(JSON.stringify(obj), { headers: { 'content-type': 'application/json' } }));
  } catch { /* index is best effort */ }
}

/** Write the index now (tests, page hide). */
export async function flushTileCacheIndex() {
  const st = await getState();
  if (!st) return;
  if (st.timer) { clearTimeout(st.timer); st.timer = null; }
  await flush(st);
}

async function evict(st: State, targetBytes: number) {
  if (st.total <= targetBytes) return;
  const order = [...st.index.entries()].sort((a, b) => a[1].t - b[1].t);
  for (const [u, e] of order) {
    if (st.total <= targetBytes) break;
    try { await st.cache.delete(u); } catch { /* ignore */ }
    st.index.delete(u);
    st.total -= e.s;
  }
  scheduleFlush(st);
}

async function store(st: State, url: string, res: Response) {
  const len = Number(res.headers.get('content-length'));
  const size = Number.isFinite(len) && len > 0 ? len : UNKNOWN_SIZE;
  try {
    await st.cache.put(url, res);
  } catch {
    // quota exceeded or aborted body: free space, never fail the caller
    await evict(st, limitBytes * 0.5).catch(() => {});
    return;
  }
  const old = st.index.get(url);
  if (old) st.total -= old.s;
  st.index.set(url, { t: Date.now(), s: size });
  st.total += size;
  scheduleFlush(st);
  if (st.total > limitBytes) await evict(st, limitBytes * EVICT_TO).catch(() => {});
}

/** True when the URL is known to be in the persistent cache (false without Cache Storage). */
export async function isTileCached(url: string): Promise<boolean> {
  const st = await getState();
  return !!st && st.index.has(url);
}

/** Current cache statistics (entries, approximate bytes). */
export async function tileCacheStats(): Promise<{ entries: number; bytes: number; available: boolean }> {
  const st = await getState();
  return st ? { entries: st.index.size, bytes: st.total, available: true } : { entries: 0, bytes: 0, available: false };
}

/** Delete the whole tile cache. */
export async function clearTileCache() {
  resetTileCacheState();
  try { if (typeof caches !== 'undefined') await caches.delete(TILE_CACHE_NAME); } catch { /* ignore */ }
}

export async function cachedFetch(url: string, init?: RequestInit): Promise<Response> {
  const signal = init?.signal;
  throwIfAborted(signal);
  const method = init?.method?.toUpperCase();
  if (method && method !== 'GET') return fetch(url, init);
  const st = await getState();
  if (!st) return fetch(url, init);

  let hit: Response | undefined;
  try { hit = await st.cache.match(url); } catch { hit = undefined; }
  throwIfAborted(signal);
  if (hit) {
    const e = st.index.get(url);
    if (e) { e.t = Date.now(); scheduleFlush(st); }
    else { st.index.set(url, { t: Date.now(), s: UNKNOWN_SIZE }); st.total += UNKNOWN_SIZE; }
    return hit;
  }

  const res = await fetch(url, init);
  if (res.status === 200) {
    let copy: Response | null = null;
    try { copy = res.clone(); } catch { /* body already used */ }
    if (copy) void store(st, url, copy);
  }
  return res;
}
