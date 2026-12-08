// 3D Tiles 1.x tileset.json -> flat typed arrays (nodes in BFS order, children contiguous),
// with bounding volumes converted to WORLD axis-aligned boxes. Pure; runs in the worker.
import { ecefToWorld, wgs84ToWorld } from '../../core/geo';

export const enum ContentKind { None = 0, Tile = 1, Tileset = 2 }

export interface ParsedTileset {
  count: number;
  /** World AABB per node: [minX,minY,minZ] / [maxX,maxY,maxZ]. */
  bmin: Float64Array;
  bmax: Float64Array;
  geometricError: Float64Array;
  /** 1 = ADD, 0 = REPLACE (inherited from the parent when absent). */
  add: Uint8Array;
  childStart: Int32Array;
  childCount: Int32Array;
  contentKind: Uint8Array;
  /** Content URI as written in the tileset (resolve against the tileset URL), '' when none. */
  uri: string[];
  version: string;
}

const R2D = 180 / Math.PI;
const _w = new Float64Array(3);

/** Bounding volume (box | region | sphere) -> world AABB written to out[0..5] = min xyz, max xyz. */
export function boundingVolumeToWorldAABB(bv: { box?: number[]; region?: number[]; sphere?: number[] }, out: Float64Array | number[]): boolean {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  const acc = (w: ArrayLike<number>) => {
    if (w[0] < x0) x0 = w[0]; if (w[0] > x1) x1 = w[0];
    if (w[1] < y0) y0 = w[1]; if (w[1] > y1) y1 = w[1];
    if (w[2] < z0) z0 = w[2]; if (w[2] > z1) z1 = w[2];
  };
  if (bv.region) {
    const [west, south, east, north, hMin, hMax] = bv.region;
    // Horizontal conversion is independent of height (orthometric height passes through as world Y).
    const span = Math.max(east - west, north - south);
    const n = span < 0.0005 ? 1 : 2; // 2x2 or 3x3 sample grid
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= n; j++) {
        const lon = (west + ((east - west) * i) / n) * R2D, lat = (south + ((north - south) * j) / n) * R2D;
        wgs84ToWorld(lon, lat, 0, _w);
        x0 = Math.min(x0, _w[0]); x1 = Math.max(x1, _w[0]);
        z0 = Math.min(z0, _w[2]); z1 = Math.max(z1, _w[2]);
      }
    }
    y0 = hMin; y1 = hMax;
  } else if (bv.box && bv.box.length >= 12) {
    const b = bv.box;
    for (let sx = -1; sx <= 1; sx += 2) for (let sy = -1; sy <= 1; sy += 2) for (let sz = -1; sz <= 1; sz += 2) {
      ecefToWorld(
        b[0] + sx * b[3] + sy * b[6] + sz * b[9],
        b[1] + sx * b[4] + sy * b[7] + sz * b[10],
        b[2] + sx * b[5] + sy * b[8] + sz * b[11], _w);
      acc(_w);
    }
  } else if (bv.sphere && bv.sphere.length >= 4) {
    const s = bv.sphere;
    ecefToWorld(s[0], s[1], s[2], _w);
    x0 = _w[0] - s[3]; x1 = _w[0] + s[3]; y0 = _w[1] - s[3]; y1 = _w[1] + s[3]; z0 = _w[2] - s[3]; z1 = _w[2] + s[3];
  } else return false;
  out[0] = x0; out[1] = y0; out[2] = z0; out[3] = x1; out[4] = y1; out[5] = z1;
  return true;
}

function contentUri(n: any): string {
  const c = n?.content;
  if (!c) return '';
  return (c.uri ?? c.url ?? '') as string;
}
export function isTilesetUri(uri: string): boolean {
  const q = uri.indexOf('?');
  return (q >= 0 ? uri.slice(0, q) : uri).toLowerCase().endsWith('.json');
}

export function parseTileset(json: any): ParsedTileset {
  // BFS so that the children of one node are contiguous.
  const queue: { n: any; add: boolean }[] = [{ n: json.root, add: true }];
  const nodes: { n: any; add: boolean }[] = [];
  const cStart: number[] = [], cCount: number[] = [];
  for (let qi = 0; qi < queue.length; qi++) {
    const { n, add } = queue[qi];
    const a = n.refine ? String(n.refine).toUpperCase() !== 'REPLACE' : add;
    nodes.push({ n, add: a });
    const kids: any[] = Array.isArray(n.children) ? n.children : [];
    cStart.push(queue.length);
    cCount.push(kids.length);
    for (const k of kids) queue.push({ n: k, add: a });
  }
  const count = nodes.length;
  const r: ParsedTileset = {
    count,
    bmin: new Float64Array(count * 3), bmax: new Float64Array(count * 3),
    geometricError: new Float64Array(count), add: new Uint8Array(count),
    childStart: Int32Array.from(cStart), childCount: Int32Array.from(cCount),
    contentKind: new Uint8Array(count), uri: new Array<string>(count).fill(''),
    version: String(json.asset?.version ?? '1.0'),
  };
  const box = new Float64Array(6);
  for (let i = 0; i < count; i++) {
    const { n, add } = nodes[i];
    r.add[i] = add ? 1 : 0;
    r.geometricError[i] = Number(n.geometricError) || 0;
    if (!n.boundingVolume || !boundingVolumeToWorldAABB(n.boundingVolume, box)) {
      // unusable volume: inherit parent's (BFS order guarantees parents come first)
      box.fill(0); box[0] = box[1] = box[2] = -1e9; box[3] = box[4] = box[5] = 1e9;
    }
    r.bmin[i * 3] = box[0]; r.bmin[i * 3 + 1] = box[1]; r.bmin[i * 3 + 2] = box[2];
    r.bmax[i * 3] = box[3]; r.bmax[i * 3 + 1] = box[4]; r.bmax[i * 3 + 2] = box[5];
    const u = contentUri(n);
    if (u) { r.uri[i] = u; r.contentKind[i] = isTilesetUri(u) ? ContentKind.Tileset : ContentKind.Tile; }
  }
  return r;
}
