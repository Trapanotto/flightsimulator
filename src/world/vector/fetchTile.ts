// Fetch + gunzip + decode + build one tile. Shared by the worker and the in-thread fallback. Never throws.
import { decodeVectorTile } from './build';
import { maybeGunzip } from './gzip';
import type { VectorTile } from './types';

export type LoadResult =
  | { kind: 'ok'; tile: VectorTile }
  | { kind: 'missing'; status: number }
  | { kind: 'retry'; status: number; retryAfterMs?: number }
  | { kind: 'aborted' };

export const DEFAULT_TILE_URL = 'https://vectortiles.geo.admin.ch/tiles/ch.swisstopo.base.vt/v1.0.0/{z}/{x}/{y}.pbf';

export function tileUrl(template: string, z: number, x: number, y: number): string {
  return template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
}

export async function fetchAndDecode(url: string, z: number, x: number, y: number, signal?: AbortSignal, fetchImpl: typeof fetch = fetch): Promise<LoadResult> {
  try {
    const res = await fetchImpl(url, { signal, mode: 'cors', credentials: 'omit' });
    if (res.status === 403 || res.status === 404 || res.status === 204) return { kind: 'missing', status: res.status };
    if (!res.ok) {
      const ra = Number(res.headers.get('retry-after'));
      return { kind: 'retry', status: res.status, retryAfterMs: ra > 0 ? ra * 1000 : undefined };
    }
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length === 0) return { kind: 'missing', status: 204 };
    // Browsers strip Content-Encoding: gzip themselves; if the body still starts with 1f 8b, inflate it.
    const raw = await maybeGunzip(buf);
    return { kind: 'ok', tile: decodeVectorTile(raw, z, x, y) };
  } catch (e) {
    if (signal?.aborted || (e as Error)?.name === 'AbortError') return { kind: 'aborted' };
    return { kind: 'retry', status: 0 }; // network error / decode error
  }
}
