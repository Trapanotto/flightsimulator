// Tile coordinates (Web Mercator XYZ tile, extent units) -> world metres (LV95-based, x east / z south).
// Accuracy strategy: the exact (mercator -> lon/lat -> wgs84ToWorld) transform is evaluated on a
// (N+1)x(N+1) grid over the tile; points inside a grid cell are bilinearly interpolated in tile space.
// Mercator -> LV95 is smooth, so the residual error is far below 0.2 m (verified in tests).
import { lonLatToTile, mercXToLon, mercYToLat, wgs84ToWorld, worldToWgs84 } from '../../core/geo';

export class TileProjector {
  readonly n: number;
  /** Grid of exact world positions, row-major over tile v (rows) and u (cols): [x,z] pairs. */
  private readonly gx: Float64Array;
  private readonly gz: Float64Array;
  /** Output of the last `apply` call (world metres). */
  wx = 0;
  wz = 0;

  constructor(readonly z: number, readonly x: number, readonly y: number, readonly extent = 4096, grid = 8) {
    const n = (this.n = grid);
    this.gx = new Float64Array((n + 1) * (n + 1));
    this.gz = new Float64Array((n + 1) * (n + 1));
    const tiles = 2 ** z;
    const tmp = [0, 0, 0];
    for (let j = 0; j <= n; j++) {
      const lat = mercYToLat((y + j / n) / tiles);
      for (let i = 0; i <= n; i++) {
        const lon = mercXToLon((x + i / n) / tiles);
        wgs84ToWorld(lon, lat, 0, tmp);
        this.gx[j * (n + 1) + i] = tmp[0];
        this.gz[j * (n + 1) + i] = tmp[2];
      }
    }
  }

  /** Project tile-space (tx,ty) (may lie in the buffer outside 0..extent); writes `wx`,`wz`. */
  apply(tx: number, ty: number): void {
    const n = this.n, e = this.extent;
    const u = (tx / e) * n, v = (ty / e) * n;
    let i = Math.floor(u), j = Math.floor(v);
    if (i < 0) i = 0; else if (i > n - 1) i = n - 1;
    if (j < 0) j = 0; else if (j > n - 1) j = n - 1;
    const fu = u - i, fv = v - j;
    const s = n + 1;
    const a = j * s + i, b = a + 1, c = a + s, d = c + 1;
    const w00 = (1 - fu) * (1 - fv), w10 = fu * (1 - fv), w01 = (1 - fu) * fv, w11 = fu * fv;
    this.wx = this.gx[a] * w00 + this.gx[b] * w10 + this.gx[c] * w01 + this.gx[d] * w11;
    this.wz = this.gz[a] * w00 + this.gz[b] * w10 + this.gz[c] * w01 + this.gz[d] * w11;
  }

  /** Exact (slow) transform for tests. */
  static exact(z: number, x: number, y: number, extent: number, tx: number, ty: number): [number, number] {
    const tiles = 2 ** z;
    const o = wgs84ToWorld(mercXToLon((x + tx / extent) / tiles), mercYToLat((y + ty / extent) / tiles), 0);
    return [o[0], o[2]];
  }

  /** World corners [NW, NE, SE, SW] as x,z pairs. */
  corners(): Float64Array {
    const n = this.n, s = n + 1;
    const idx = [0, n, n * s + n, n * s];
    const out = new Float64Array(8);
    idx.forEach((k, q) => { out[2 * q] = this.gx[k]; out[2 * q + 1] = this.gz[k]; });
    return out;
  }
}

/** Cheap exact tile footprint: AABB of the 4 corners in world metres. */
export function tileWorldBounds(z: number, x: number, y: number): { minX: number; minZ: number; maxX: number; maxZ: number } {
  const tiles = 2 ** z;
  const tmp = [0, 0, 0];
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (let j = 0; j <= 1; j++) for (let i = 0; i <= 1; i++) {
    wgs84ToWorld(mercXToLon((x + i) / tiles), mercYToLat((y + j) / tiles), 0, tmp);
    if (tmp[0] < minX) minX = tmp[0]; if (tmp[0] > maxX) maxX = tmp[0];
    if (tmp[2] < minZ) minZ = tmp[2]; if (tmp[2] > maxZ) maxZ = tmp[2];
  }
  return { minX, minZ, maxX, maxZ };
}

/** XYZ tile (at zoom z) containing the world point. */
export function worldToTile(wx: number, wz: number, z: number): [number, number] {
  const [lon, lat] = worldToWgs84(wx, 0, wz);
  return lonLatToTile(lon, lat, z);
}
