// HotspotSystem: prefetches detail tiles of hotspots into the persistent tile cache.
// Automatic: the hotspot of the start position and the hotspot nearest to the aircraft.
// Wiring: engine.add(new HotspotSystem()) (after TerrainSystem and FlightSimSystem; service key 'hotspots').
import { worldToWgs84 } from '../../core/geo';
import type { Engine } from '../../engine/engine';
import type { FrameState, System } from '../../engine/types';
import { PLAYER_SERVICE, type PlayerService } from '../../sim/types';
import { DEFAULT_TERRAIN_TEMPLATE, TERRAIN_LAYER_URL } from '../terrain/tileMath';
import { getHotspot, HOTSPOTS, nearestHotspot, type Hotspot } from './hotspots';
import { MAX_PARALLEL, planHotspot, runPrefetch, type PrefetchProgress } from './prefetch';

export { cachedFetch, clearTileCache, tileCacheStats } from './tileCache';
export { HOTSPOTS, getHotspot, nearestHotspot } from './hotspots';
export type { Hotspot } from './hotspots';
export type { PrefetchProgress } from './prefetch';

export const HOTSPOT_SERVICE = 'hotspots';

export interface HotspotService {
  list(): readonly Hotspot[];
  /** Progress of the running job (name, done, total), or null when idle. */
  readonly progress: PrefetchProgress | null;
  /** Progress/result of the last job of a hotspot in this session. */
  getProgress(id: string): PrefetchProgress | undefined;
  /** Queue a hotspot (resolves when finished or cancelled; instantly if already done this session). */
  prefetch(id: string): Promise<PrefetchProgress | undefined>;
  /** Abort the running job and drop the queue. */
  cancel(): void;
}

interface TerrainLoad { stats?: { pendingRequests?: number; pendingDecodes?: number } }
interface Job { h: Hotspot; resolve: (p: PrefetchProgress | undefined) => void; auto: boolean }

const CHECK_MS = 1000;
/** Streaming load (pending requests) below which prefetching may use a few slots while flying. */
const LOW_LOAD = 2;
const FLYING_SLOTS = 2;

export class HotspotSystem implements System, HotspotService {
  readonly name = 'hotspots';
  private engine!: Engine;
  private results = new Map<string, PrefetchProgress>();
  private queue: Job[] = [];
  private current: { job: Job; ac: AbortController } | null = null;
  private lastCheck = 0;
  private lastNearest: string | null = null;
  private terrainTemplate = DEFAULT_TERRAIN_TEMPLATE;
  private templateReady: Promise<void> = Promise.resolve();
  private disposed = false;
  progress: PrefetchProgress | null = null;

  init(engine: Engine) {
    this.engine = engine;
    engine.services.set(HOTSPOT_SERVICE, this);
    this.templateReady = this.resolveTemplate();
  }

  /** Same layer.json lookup as TerrainSystem so cache keys match its tile URLs. */
  private async resolveTemplate() {
    try {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 4000);
      const res = await fetch(TERRAIN_LAYER_URL, { signal: ac.signal, mode: 'cors', credentials: 'omit' });
      clearTimeout(timer);
      if (!res.ok) return;
      const j = (await res.json()) as { tiles?: string[]; version?: string };
      const t = j.tiles?.[0];
      if (typeof t === 'string' && t.includes('{z}')) this.terrainTemplate = t.replace('{version}', j.version ?? '1');
    } catch { /* keep default */ }
  }

  list() { return HOTSPOTS; }
  getProgress(id: string) { return this.results.get(id); }

  update(_frame: FrameState) {
    const t = performance.now();
    if (t - this.lastCheck < CHECK_MS) return;
    this.lastCheck = t;
    const player = this.engine.services.get(PLAYER_SERVICE) as PlayerService | undefined;
    const p = player?.state?.position;
    if (!p || !Number.isFinite(p[0])) return;
    const [lon, lat] = worldToWgs84(p[0], p[1], p[2]);
    const h = nearestHotspot(lon, lat);
    if (!h || h.id === this.lastNearest) return;
    this.lastNearest = h.id; // first hit = hotspot of the start position
    void this.enqueue(h, true);
  }

  prefetch(id: string): Promise<PrefetchProgress | undefined> {
    const h = getHotspot(id);
    if (!h) return Promise.resolve(undefined);
    return this.enqueue(h, false);
  }

  cancel() {
    for (const j of this.queue) j.resolve(this.results.get(j.h.id));
    this.queue = [];
    this.current?.ac.abort();
  }

  private enqueue(h: Hotspot, auto: boolean): Promise<PrefetchProgress | undefined> {
    const prev = this.results.get(h.id);
    if (prev?.state === 'done') return Promise.resolve(prev);
    if (this.current?.job.h.id === h.id) return new Promise((r) => { const j = this.current!.job, o = j.resolve; j.resolve = (v) => { o(v); r(v); }; });
    const queued = this.queue.find((j) => j.h.id === h.id);
    if (queued) { queued.auto = queued.auto && auto; return new Promise((r) => { const o = queued.resolve; queued.resolve = (v) => { o(v); r(v); }; }); }
    if (auto) { // only the newest automatic request stays queued
      this.queue = this.queue.filter((j) => { if (j.auto) { j.resolve(undefined); return false; } return true; });
    }
    return new Promise((resolve) => {
      this.queue.push({ h, resolve, auto });
      void this.pump();
    });
  }

  private async pump() {
    if (this.current || this.disposed) return;
    const job = this.queue.shift();
    if (!job) return;
    const ac = new AbortController();
    this.current = { job, ac };
    let result: PrefetchProgress | undefined;
    try {
      await this.templateReady;
      const plan = planHotspot(job.h, { terrainTemplate: this.terrainTemplate });
      result = await runPrefetch(plan, { allowed: () => this.allowedSlots() }, ac.signal, (pr) => { this.progress = { ...pr }; this.results.set(pr.id, this.progress); });
    } catch { /* never break the sim because of a prefetch */ }
    this.current = null;
    this.progress = null;
    job.resolve(result);
    void this.pump();
  }

  /** Full speed while paused/in a menu, a couple of slots when streaming is quiet, otherwise hold. */
  private allowedSlots(): number {
    const e = this.engine;
    if (!e || e.paused) return MAX_PARALLEL;
    const s = (e.terrain as unknown as TerrainLoad | null)?.stats;
    if (!s) return MAX_PARALLEL; // no terrain streaming running
    const load = (s.pendingRequests ?? 0) + (s.pendingDecodes ?? 0);
    return load <= LOW_LOAD ? FLYING_SLOTS : 0;
  }

  dispose() {
    this.disposed = true;
    this.cancel();
    if (this.engine?.services.get(HOTSPOT_SERVICE) === this) this.engine.services.delete(HOTSPOT_SERVICE);
  }
}
