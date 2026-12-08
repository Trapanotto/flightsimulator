// Web Worker: fetch, gunzip, decode MVT and convert to world coordinates off the main thread.
import { fetchAndDecode, type LoadResult } from './fetchTile';
import { collectTransferables } from './types';

export type WorkerRequest =
  | { type: 'load'; id: number; url: string; z: number; x: number; y: number }
  | { type: 'cancel'; id: number };
export interface WorkerResponse { id: number; result: LoadResult }

const ctx = self as unknown as { postMessage(m: unknown, transfer?: Transferable[]): void; onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null };
const controllers = new Map<number, AbortController>();

ctx.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const m = e.data;
  if (m.type === 'cancel') { controllers.get(m.id)?.abort(); return; }
  const ac = new AbortController();
  controllers.set(m.id, ac);
  const result = await fetchAndDecode(m.url, m.z, m.x, m.y, ac.signal);
  controllers.delete(m.id);
  const msg: WorkerResponse = { id: m.id, result };
  ctx.postMessage(msg, result.kind === 'ok' ? collectTransferables(result.tile) : []);
};
