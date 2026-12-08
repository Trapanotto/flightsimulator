import type { TileGeometry } from './tileGeometry';
import type { ParsedTileset } from './tileset';
import type { WorkerRequest, WorkerResponse } from './buildings.worker';

interface Job { resolve: (v: any) => void; reject: (e: Error) => void; worker: number }

export class BuildingsWorkerPool {
  private workers: Worker[] = [];
  private busy: number[] = [];
  private jobs = new Map<number, Job>();
  private nextId = 1;

  constructor(size = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 2))) {
    for (let i = 0; i < size; i++) {
      const w = new Worker(new URL('./buildings.worker.ts', import.meta.url), { type: 'module', name: `buildings-${i}` });
      w.onmessage = (ev: MessageEvent<WorkerResponse>) => this.onMessage(ev.data);
      w.onerror = (ev) => {
        ev.preventDefault();
        for (const [id, j] of this.jobs) if (j.worker === i) { this.jobs.delete(id); this.busy[i]--; j.reject(new Error('worker error: ' + ev.message)); }
      };
      this.workers.push(w);
      this.busy.push(0);
    }
  }

  get pending() { return this.jobs.size; }

  private post<T>(msg: (id: number) => WorkerRequest, buf: ArrayBuffer): Promise<T> {
    let wi = 0;
    for (let i = 1; i < this.workers.length; i++) if (this.busy[i] < this.busy[wi]) wi = i;
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.jobs.set(id, { resolve, reject, worker: wi });
      this.busy[wi]++;
      this.workers[wi].postMessage(msg(id), [buf]);
    });
  }

  decodeTile(buf: ArrayBuffer, infra: boolean): Promise<TileGeometry> {
    return this.post<TileGeometry>((id) => ({ kind: 'tile', id, buf, infra }), buf);
  }
  parseTileset(buf: ArrayBuffer): Promise<ParsedTileset> {
    return this.post<ParsedTileset>((id) => ({ kind: 'tileset', id, buf }), buf);
  }

  private onMessage(r: WorkerResponse) {
    const j = this.jobs.get(r.id);
    if (!j) return;
    this.jobs.delete(r.id);
    this.busy[j.worker]--;
    if (!r.ok) j.reject(new Error(r.error));
    else j.resolve(r.kind === 'tile' ? r.geo : r.ts);
  }

  dispose() {
    for (const w of this.workers) w.terminate();
    for (const j of this.jobs.values()) j.reject(new Error('disposed'));
    this.jobs.clear();
  }
}
