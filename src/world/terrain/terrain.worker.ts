// Web Worker: quantized-mesh decode + world conversion + skirts + lookup grid.
import { decodeQuantizedMesh } from './quantizedMesh';
import { buildTileMesh, type TileMeshData } from './tileMesh';

export interface DecodeRequest { id: number; buf: ArrayBuffer; z: number; x: number; y: number; resample: number; cpu: boolean }
export type DecodeResponse = { id: number; ok: true; mesh: TileMeshData } | { id: number; ok: false; error: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (ev: MessageEvent<DecodeRequest>) => {
  const r = ev.data;
  try {
    const qm = decodeQuantizedMesh(r.buf);
    const mesh = buildTileMesh(qm, r.z, r.x, r.y, { resample: r.resample || undefined, cpu: r.cpu });
    const transfer: Transferable[] = [mesh.vertexData, mesh.indexData.buffer];
    if (mesh.cpu) transfer.push(mesh.cpu.pos.buffer, mesh.cpu.idx.buffer, mesh.cpu.grid.cellStart.buffer, mesh.cpu.grid.tris.buffer);
    const msg: DecodeResponse = { id: r.id, ok: true, mesh };
    ctx.postMessage(msg, transfer);
  } catch (e) {
    const msg: DecodeResponse = { id: r.id, ok: false, error: String((e as Error)?.message ?? e) };
    ctx.postMessage(msg);
  }
};
