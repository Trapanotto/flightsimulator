// Small pool of decode workers. Jobs are dispatched to the least-busy worker.
import type { DecodeRequest, DecodeResponse } from './terrain.worker';
import type { TileMeshData } from './tileMesh';

interface Job { resolve: (m: TileMeshData) => void; reject: (e: Error) => void; worker: number }

export class DecodePool {
  private workers: Worker[] = [];
  private busy: number[] = [];
  private jobs = new Map<number, Job>();
  private nextId = 1;

  constructor(size = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 4) - 1))) {
    for (let i = 0; i < size; i++) {
      const w = new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module', name: `terrain-decode-${i}` });
      w.onmessage = (ev: MessageEvent<DecodeResponse>) => this.onMessage(ev.data);
      w.onerror = (ev) => {
        ev.preventDefault();
        // fail every job of this worker (it may be dead)
        for (const [id, j] of this.jobs) if (j.worker === i) { this.jobs.delete(id); this.busy[i]--; j.reject(new Error('worker error: ' + ev.message)); }
      };
      this.workers.push(w);
      this.busy.push(0);
    }
  }

  get pending() { return this.jobs.size; }

  decode(buf: ArrayBuffer, z: number, x: number, y: number, resample: number, cpu: boolean): Promise<TileMeshData> {
    let wi = 0;
    for (let i = 1; i < this.workers.length; i++) if (this.busy[i] < this.busy[wi]) wi = i;
    const id = this.nextId++;
    return new Promise<TileMeshData>((resolve, reject) => {
      this.jobs.set(id, { resolve, reject, worker: wi });
      this.busy[wi]++;
      const msg: DecodeRequest = { id, buf, z, x, y, resample, cpu };
      this.workers[wi].postMessage(msg, [buf]);
    });
  }

  private onMessage(r: DecodeResponse) {
    const j = this.jobs.get(r.id);
    if (!j) return;
    this.jobs.delete(r.id);
    this.busy[j.worker]--;
    if (r.ok) j.resolve(r.mesh); else j.reject(new Error(r.error));
  }

  dispose() {
    for (const w of this.workers) w.terminate();
    for (const j of this.jobs.values()) j.reject(new Error('disposed'));
    this.jobs.clear();
  }
}
