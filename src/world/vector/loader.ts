// Tile loaders: a Web Worker pool (browser) and an in-thread fallback (node / tests / no Worker support).
import { fetchAndDecode, type LoadResult } from './fetchTile';
import type { WorkerRequest, WorkerResponse } from './vector.worker';

export interface TileLoader {
  load(url: string, z: number, x: number, y: number, signal: AbortSignal): Promise<LoadResult>;
  dispose(): void;
}

export class InlineLoader implements TileLoader {
  constructor(private readonly fetchImpl: typeof fetch = (...a) => fetch(...a)) {}
  load(url: string, z: number, x: number, y: number, signal: AbortSignal): Promise<LoadResult> {
    return fetchAndDecode(url, z, x, y, signal, this.fetchImpl);
  }
  dispose() {}
}

interface Slot { worker: Worker; busy: number }

export class WorkerPoolLoader implements TileLoader {
  private slots: Slot[] = [];
  private pending = new Map<number, { slot: Slot; resolve: (r: LoadResult) => void }>();
  private nextId = 1;

  constructor(size = Math.max(1, Math.min(4, ((typeof navigator !== 'undefined' && navigator.hardwareConcurrency) || 4) - 1))) {
    for (let i = 0; i < size; i++) {
      const worker = new Worker(new URL('./vector.worker.ts', import.meta.url), { type: 'module' });
      const slot: Slot = { worker, busy: 0 };
      worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
        const p = this.pending.get(e.data.id);
        if (!p) return;
        this.pending.delete(e.data.id);
        slot.busy--;
        p.resolve(e.data.result);
      };
      worker.onerror = () => {
        // Fail everything routed to this worker as retryable; the worker object stays usable for new jobs.
        for (const [id, p] of this.pending) if (p.slot === slot) { this.pending.delete(id); slot.busy--; p.resolve({ kind: 'retry', status: 0 }); }
      };
      this.slots.push(slot);
    }
  }

  load(url: string, z: number, x: number, y: number, signal: AbortSignal): Promise<LoadResult> {
    if (signal.aborted) return Promise.resolve({ kind: 'aborted' });
    let slot = this.slots[0];
    for (const s of this.slots) if (s.busy < slot.busy) slot = s;
    const id = this.nextId++;
    return new Promise<LoadResult>((resolve) => {
      this.pending.set(id, { slot, resolve });
      slot.busy++;
      signal.addEventListener('abort', () => slot.worker.postMessage({ type: 'cancel', id } satisfies WorkerRequest), { once: true });
      slot.worker.postMessage({ type: 'load', id, url, z, x, y } satisfies WorkerRequest);
    });
  }

  dispose() {
    for (const s of this.slots) s.worker.terminate();
    for (const p of this.pending.values()) p.resolve({ kind: 'aborted' });
    this.pending.clear();
    this.slots = [];
  }
}

/** Worker pool when available, otherwise in-thread. */
export function createDefaultLoader(): TileLoader {
  if (typeof Worker !== 'undefined') {
    try { return new WorkerPoolLoader(); } catch { /* fall through */ }
  }
  return new InlineLoader();
}
