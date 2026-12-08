// Web Worker: b3dm decode (Draco WASM + world conversion + normals) and tileset.json flattening.
import { getDracoModule } from './dracoWorkerLoader';
import { buildTileGeometry, type TileGeometry } from './tileGeometry';
import { parseTileset, type ParsedTileset } from './tileset';

export type WorkerRequest =
  | { kind: 'tile'; id: number; buf: ArrayBuffer; infra: boolean }
  | { kind: 'tileset'; id: number; buf: ArrayBuffer };
export type WorkerResponse =
  | { id: number; ok: true; kind: 'tile'; geo: TileGeometry }
  | { id: number; ok: true; kind: 'tileset'; ts: ParsedTileset }
  | { id: number; ok: false; error: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (ev: MessageEvent<WorkerRequest>) => {
  const r = ev.data;
  try {
    if (r.kind === 'tile') {
      const mod = await getDracoModule();
      const geo = buildTileGeometry(r.buf, mod, { infra: r.infra });
      const msg: WorkerResponse = { id: r.id, ok: true, kind: 'tile', geo };
      ctx.postMessage(msg, [geo.vertexData, geo.indexData.buffer]);
    } else {
      const json = JSON.parse(new TextDecoder().decode(r.buf));
      const ts = parseTileset(json);
      const msg: WorkerResponse = { id: r.id, ok: true, kind: 'tileset', ts };
      ctx.postMessage(msg, [ts.bmin.buffer, ts.bmax.buffer, ts.geometricError.buffer, ts.add.buffer, ts.childStart.buffer, ts.childCount.buffer, ts.contentKind.buffer]);
    }
  } catch (e) {
    const msg: WorkerResponse = { id: r.id, ok: false, error: String((e as Error)?.message ?? e) };
    ctx.postMessage(msg);
  }
};
