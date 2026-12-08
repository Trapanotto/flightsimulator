// Converts a decoded quantized-mesh tile into a GPU-ready, tile-local world mesh
// (flat LV95 world, see core/geo.ts) with world-space normals, skirts and a CPU
// height-lookup grid. Pure + worker-safe.
import { wgs84ToWorld } from '../../core/geo';
import { octDecode, QM_MAX, type QMMetadata, type QuantizedMesh } from './quantizedMesh';
import { nominalGeometricError, tileBounds, type AvailRect } from './tileMath';
import { buildTriGrid, locate, type TriGrid, type TriHit } from './triGrid';

/** Interleaved vertex layout: pos f32x3 | normal snorm8x4 (w: 0 surface, 127 skirt) | uv unorm16x2. */
export const VERTEX_STRIDE = 20;

export interface TileCpuData {
  /** Tile-local xyz of the surface vertices (no skirts). */
  pos: Float32Array;
  /** Surface triangles (no skirts). */
  idx: Uint16Array | Uint32Array;
  grid: TriGrid;
}

export interface TileMeshData {
  z: number; x: number; y: number;
  /** World position of the tile-local origin (double precision). */
  origin: [number, number, number];
  vertexData: ArrayBuffer;
  indexData: Uint16Array | Uint32Array;
  vertexCount: number;
  indexCount: number;
  /** Indices [0, surfaceIndexCount) are the surface, the rest skirts. */
  surfaceIndexCount: number;
  /** Local AABB of the surface. */
  bmin: [number, number, number];
  bmax: [number, number, number];
  minHeight: number;
  maxHeight: number;
  geometricError: number;
  leaf: boolean;
  /** available[i]: rects for level z+1+i (from the metadata extension). */
  available: AvailRect[][] | null;
  cpu: TileCpuData | null;
}

export interface BuildOptions {
  /** Replace the (very coarse, huge-triangle) source mesh by a regular N x N grid (for low levels). */
  resample?: number;
  /** Keep CPU data (positions, indices, lookup grid) for heightAt. */
  cpu?: boolean;
}

const D2R = Math.PI / 180;

/** Skirt depth (m) for a tile with the given geometric error. */
export const skirtHeight = (geomErr: number) => Math.max(3, Math.min(3000, geomErr * 2.5));

/**
 * Projection grid: world X/Z and meridian convergence sampled on a G x G lattice over
 * the tile, bilinearly interpolated per vertex (deterministic -> identical edge
 * vertices for neighbouring tiles of the same level).
 */
class ProjGrid {
  readonly X: Float64Array; readonly Z: Float64Array; readonly C: Float64Array;
  constructor(readonly g: number, readonly west: number, readonly south: number, readonly span: number) {
    const n = g * g;
    this.X = new Float64Array(n); this.Z = new Float64Array(n); this.C = new Float64Array(n);
    const p0 = [0, 0, 0], p1 = [0, 0, 0];
    for (let j = 0; j < g; j++) {
      const lat = south + (j / (g - 1)) * span;
      for (let i = 0; i < g; i++) {
        const lon = west + (i / (g - 1)) * span;
        wgs84ToWorld(lon, lat, 0, p0);
        wgs84ToWorld(lon, Math.min(89.999, lat + 1e-4), 0, p1);
        const k = j * g + i;
        this.X[k] = p0[0]; this.Z[k] = p0[2];
        // grid heading of true north (clockwise from grid north, radians)
        this.C[k] = Math.atan2(p1[0] - p0[0], -(p1[2] - p0[2]));
      }
    }
  }
  /** u, v in 0..1 -> out [X, Z, convergence]. */
  sample(u: number, v: number, out: Float64Array) {
    const g1 = this.g - 1;
    const fu = Math.min(Math.max(u, 0), 1) * g1, fv = Math.min(Math.max(v, 0), 1) * g1;
    const i = Math.min(g1 - 1, Math.floor(fu)), j = Math.min(g1 - 1, Math.floor(fv));
    const tu = fu - i, tv = fv - j;
    const k00 = j * this.g + i, k10 = k00 + 1, k01 = k00 + this.g, k11 = k01 + 1;
    const bl = (a: Float64Array) => {
      const x0 = a[k00] + (a[k10] - a[k00]) * tu, x1 = a[k01] + (a[k11] - a[k01]) * tu;
      return x0 + (x1 - x0) * tv;
    };
    out[0] = bl(this.X); out[1] = bl(this.Z); out[2] = bl(this.C);
    return out;
  }
}

/** ECEF normal -> world normal through the local ENU frame + meridian convergence. */
function ecefNormalToWorld(nx: number, ny: number, nz: number, lonDeg: number, latDeg: number, conv: number, out: Float64Array, o: number) {
  const lo = lonDeg * D2R, la = latDeg * D2R;
  const sl = Math.sin(lo), cl = Math.cos(lo), sp = Math.sin(la), cp = Math.cos(la);
  const e = -sl * nx + cl * ny;
  const n = -sp * cl * nx - sp * sl * ny + cp * nz;
  const u = cp * cl * nx + cp * sl * ny + sp * nz;
  // world: north = (sin c, 0, -cos c), east = (cos c, 0, sin c)
  const sc = Math.sin(conv), cc = Math.cos(conv);
  let wx = e * cc + n * sc, wy = u, wz = e * sc - n * cc;
  const l = Math.hypot(wx, wy, wz) || 1;
  wx /= l; wy /= l; wz /= l;
  out[o] = wx; out[o + 1] = wy; out[o + 2] = wz;
}

/**
 * Vertex normals weighted by the corner ANGLE of every incident triangle (not by area): the long needle triangles a
 * TIN produces along cliffs have tiny angles at their far vertices, so they no longer drag the normals of distant
 * vertices around (which showed up as huge shaded "spikes" in grazing light).
 */
export function geometryNormals(pos: Float64Array, idx: ArrayLike<number>, triCount: number, out: Float64Array) {
  out.fill(0);
  const ang = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
    const la = Math.hypot(ax, ay, az), lb = Math.hypot(bx, by, bz);
    if (la <= 0 || lb <= 0) return 0;
    return Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (la * lb))));
  };
  for (let t = 0; t < triCount; t++) {
    const a = idx[t * 3] * 3, b = idx[t * 3 + 1] * 3, c = idx[t * 3 + 2] * 3;
    const abx = pos[b] - pos[a], aby = pos[b + 1] - pos[a + 1], abz = pos[b + 2] - pos[a + 2];
    const acx = pos[c] - pos[a], acy = pos[c + 1] - pos[a + 1], acz = pos[c + 2] - pos[a + 2];
    const bcx = pos[c] - pos[b], bcy = pos[c + 1] - pos[b + 1], bcz = pos[c + 2] - pos[b + 2];
    let nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    const l = Math.hypot(nx, ny, nz);
    if (l <= 0) continue;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    nx /= l; ny /= l; nz /= l;
    const wa = ang(abx, aby, abz, acx, acy, acz);
    const wb = ang(-abx, -aby, -abz, bcx, bcy, bcz);
    const wc = Math.max(0, Math.PI - wa - wb);
    out[a] += nx * wa; out[a + 1] += ny * wa; out[a + 2] += nz * wa;
    out[b] += nx * wb; out[b + 1] += ny * wb; out[b + 2] += nz * wb;
    out[c] += nx * wc; out[c + 1] += ny * wc; out[c + 2] += nz * wc;
  }
  for (let i = 0; i < out.length; i += 3) {
    const l = Math.hypot(out[i], out[i + 1], out[i + 2]);
    if (l > 0) { out[i] /= l; out[i + 1] /= l; out[i + 2] /= l; } else { out[i] = 0; out[i + 1] = 1; out[i + 2] = 0; }
  }
}

/**
 * Smooth vertex normals over the mesh neighbourhood on steep ground: a TIN wall is a fan of near-vertical needle
 * triangles whose normals alternate, which shades as dense vertical "organ pipe" stripes. `iters` passes of
 * neighbour averaging, weighted by steepness (flat ground and tile-border vertices stay as they are, so
 * neighbouring tiles still agree along their edges).
 */
export function smoothSteepNormals(idx: ArrayLike<number>, triCount: number, n: Float64Array, border: Uint8Array, iters = 2) {
  const nv = n.length / 3;
  const acc = new Float64Array(n.length), cnt = new Float64Array(nv);
  for (let it = 0; it < iters; it++) {
    acc.fill(0); cnt.fill(0);
    for (let t = 0; t < triCount; t++) {
      const a = idx[t * 3], b = idx[t * 3 + 1], c = idx[t * 3 + 2];
      // every corner gets the sum of all three (incl. itself): same average up to a self weight, no allocations
      const sx = n[a * 3] + n[b * 3] + n[c * 3], sy = n[a * 3 + 1] + n[b * 3 + 1] + n[c * 3 + 1], sz = n[a * 3 + 2] + n[b * 3 + 2] + n[c * 3 + 2];
      acc[a * 3] += sx; acc[a * 3 + 1] += sy; acc[a * 3 + 2] += sz; cnt[a] += 3;
      acc[b * 3] += sx; acc[b * 3 + 1] += sy; acc[b * 3 + 2] += sz; cnt[b] += 3;
      acc[c * 3] += sx; acc[c * 3 + 1] += sy; acc[c * 3 + 2] += sz; cnt[c] += 3;
    }
    for (let i = 0; i < nv; i++) {
      if (border[i] || !cnt[i]) continue;
      const ny = n[i * 3 + 1];
      const w = Math.min(1, Math.max(0, (0.92 - ny) / 0.3)) * 0.85;   // 0 below ~23 deg, full above ~45 deg
      if (w <= 0) continue;
      let x = n[i * 3] * (1 - w) + (acc[i * 3] / cnt[i]) * w;
      let y = ny * (1 - w) + (acc[i * 3 + 1] / cnt[i]) * w;
      let z = n[i * 3 + 2] * (1 - w) + (acc[i * 3 + 2] / cnt[i]) * w;
      const l = Math.hypot(x, y, z) || 1;
      x /= l; y /= l; z /= l;
      n[i * 3] = x; n[i * 3 + 1] = y; n[i * 3 + 2] = z;
    }
  }
}

export function buildTileMesh(qm: QuantizedMesh, z: number, x: number, y: number, opts: BuildOptions = {}): TileMeshData {
  const b = tileBounds(z, x, y);
  const span = b.east - b.west;
  const meta: QMMetadata = qm.metadata ?? {};
  const geometricError = typeof meta.geometricerror === 'number' && meta.geometricerror > 0 ? meta.geometricerror : nominalGeometricError(z);
  const minH = qm.header.minHeight, maxH = qm.header.maxHeight;
  const hScale = (maxH - minH) / QM_MAX;

  // ---- source mesh in (U, V, H) + world normals (ENU-rotated oct normals)
  const n0 = qm.vertexCount;
  const srcTri = qm.indices.length / 3;
  const pg = new ProjGrid(opts.resample ? Math.max(17, opts.resample) : 17, b.west, b.south, span);
  const tmp = new Float64Array(3);
  const srcN = new Float64Array(n0 * 3);
  const ecef = [0, 0, 0];
  if (qm.octNormals) {
    for (let i = 0; i < n0; i++) {
      octDecode(qm.octNormals[i * 2], qm.octNormals[i * 2 + 1], ecef);
      const U = qm.u[i] / QM_MAX, V = qm.v[i] / QM_MAX;
      pg.sample(U, V, tmp);
      ecefNormalToWorld(ecef[0], ecef[1], ecef[2], b.west + U * span, b.south + V * span, tmp[2], srcN, i * 3);
    }
  } else {
    const wp = new Float64Array(n0 * 3);
    for (let i = 0; i < n0; i++) {
      pg.sample(qm.u[i] / QM_MAX, qm.v[i] / QM_MAX, tmp);
      wp[i * 3] = tmp[0]; wp[i * 3 + 1] = minH + qm.h[i] * hScale; wp[i * 3 + 2] = tmp[1];
    }
    geometryNormals(wp, qm.indices, srcTri, srcN);
  }
  {
    // the server's oct normals are per-vertex TIN normals as well and stripe the same way on walls
    const border = new Uint8Array(n0);
    for (const e of [qm.west, qm.south, qm.east, qm.north]) for (let i = 0; i < e.length; i++) border[e[i]] = 1;
    smoothSteepNormals(qm.indices, srcTri, srcN, border, 8);
  }

  // ---- surface vertices (original or resampled)
  let nv: number;
  let U: Float64Array, V: Float64Array, H: Float64Array, N: Float64Array;
  let surfIdx: Uint16Array | Uint32Array;
  let edges: [Uint32Array, Uint32Array, Uint32Array, Uint32Array]; // W S E N
  if (opts.resample) {
    const g = opts.resample;
    nv = g * g;
    U = new Float64Array(nv); V = new Float64Array(nv); H = new Float64Array(nv); N = new Float64Array(nv * 3);
    const uv = new Float64Array(n0 * 2);
    for (let i = 0; i < n0; i++) { uv[i * 2] = qm.u[i] / QM_MAX; uv[i * 2 + 1] = qm.v[i] / QM_MAX; }
    const sg = buildTriGrid(uv, 2, 0, 1, qm.indices, srcTri);
    const hit: TriHit = { tri: 0, w0: 0, w1: 0, w2: 0 };
    for (let j = 0; j < g; j++) for (let i = 0; i < g; i++) {
      const k = j * g + i;
      const uu = i / (g - 1), vv = j / (g - 1);
      U[k] = uu; V[k] = vv;
      if (locate(sg, uv, 2, 0, 1, qm.indices, uu, vv, hit)) {
        const a = qm.indices[hit.tri * 3], bb = qm.indices[hit.tri * 3 + 1], c = qm.indices[hit.tri * 3 + 2];
        H[k] = minH + (qm.h[a] * hit.w0 + qm.h[bb] * hit.w1 + qm.h[c] * hit.w2) * hScale;
        let nx = 0, ny = 0, nz = 0;
        for (const [vi, w] of [[a, hit.w0], [bb, hit.w1], [c, hit.w2]] as const) { nx += srcN[vi * 3] * w; ny += srcN[vi * 3 + 1] * w; nz += srcN[vi * 3 + 2] * w; }
        const l = Math.hypot(nx, ny, nz) || 1;
        N[k * 3] = nx / l; N[k * 3 + 1] = ny / l; N[k * 3 + 2] = nz / l;
      } else {
        H[k] = minH; N[k * 3 + 1] = 1;
      }
    }
    const tc = (g - 1) * (g - 1) * 2;
    surfIdx = new Uint16Array(tc * 3);
    let o = 0;
    for (let j = 0; j < g - 1; j++) for (let i = 0; i < g - 1; i++) {
      const k = j * g + i; // CCW in (u east, v north)
      surfIdx[o++] = k; surfIdx[o++] = k + 1; surfIdx[o++] = k + g + 1;
      surfIdx[o++] = k; surfIdx[o++] = k + g + 1; surfIdx[o++] = k + g;
    }
    const W = new Uint32Array(g), S = new Uint32Array(g), E = new Uint32Array(g), Nn = new Uint32Array(g);
    for (let t = 0; t < g; t++) { W[t] = t * g; E[t] = t * g + g - 1; S[t] = t; Nn[t] = (g - 1) * g + t; }
    edges = [W, S, E, Nn];
  } else {
    nv = n0;
    U = new Float64Array(nv); V = new Float64Array(nv); H = new Float64Array(nv); N = srcN;
    for (let i = 0; i < nv; i++) { U[i] = qm.u[i] / QM_MAX; V[i] = qm.v[i] / QM_MAX; H[i] = minH + qm.h[i] * hScale; }
    surfIdx = qm.indices;
    edges = [qm.west, qm.south, qm.east, qm.north];
  }

  // ---- world positions relative to the tile origin
  pg.sample(0.5, 0.5, tmp);
  const origin: [number, number, number] = [tmp[0], (minH + maxH) * 0.5, tmp[1]];
  const P = new Float64Array(nv * 3);
  const bmin: [number, number, number] = [Infinity, Infinity, Infinity], bmax: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < nv; i++) {
    pg.sample(U[i], V[i], tmp);
    const px = tmp[0] - origin[0], py = H[i] - origin[1], pz = tmp[1] - origin[2];
    P[i * 3] = px; P[i * 3 + 1] = py; P[i * 3 + 2] = pz;
    if (px < bmin[0]) bmin[0] = px; if (px > bmax[0]) bmax[0] = px;
    if (py < bmin[1]) bmin[1] = py; if (py > bmax[1]) bmax[1] = py;
    if (pz < bmin[2]) bmin[2] = pz; if (pz > bmax[2]) bmax[2] = pz;
  }
  if (nv === 0) { bmin.fill(0); bmax.fill(0); }

  // ---- skirts
  const skirtH = skirtHeight(geometricError);
  const sorted = edges.map((e, k) => {
    const a = Array.from(e);
    const key = k === 0 || k === 2 ? V : U; // W/E sorted by v, S/N by u
    a.sort((p, q) => key[p] - key[q]);
    return a;
  });
  let skirtVerts = 0, skirtTris = 0;
  for (const e of sorted) { skirtVerts += e.length; skirtTris += Math.max(0, e.length - 1) * 2; }
  const total = nv + skirtVerts;
  const surfIC = surfIdx.length;
  const ic = surfIC + skirtTris * 3;
  const indexData = total > 65535 ? new Uint32Array(ic) : new Uint16Array(ic);
  indexData.set(surfIdx);
  const outward = [[-1, 0], [0, 1], [1, 0], [0, -1]]; // W S E N in world (x, z)
  const skirtSrc = new Uint32Array(skirtVerts);
  let sv = nv, io = surfIC;
  for (let k = 0; k < 4; k++) {
    const e = sorted[k];
    const base = sv;
    for (let t = 0; t < e.length; t++) skirtSrc[sv++ - nv] = e[t];
    for (let t = 0; t + 1 < e.length; t++) {
      const a = e[t], bb = e[t + 1], a2 = base + t, b2 = base + t + 1;
      // normal of (a, b, b') = cross(b - a, b' - a); b' = b - (0, skirtH, 0)
      const ex = P[bb * 3] - P[a * 3], ez = P[bb * 3 + 2] - P[a * 3 + 2];
      // cross((ex, ey, ez), (ex, ey - s, ez)) -> x = ey*ez - ez*(ey - s) = ez*s ; z = ex*(ey - s) - ey*ex = -ex*s
      const nx = ez, nz = -ex;
      const flip = nx * outward[k][0] + nz * outward[k][1] < 0;
      if (!flip) {
        indexData[io++] = a; indexData[io++] = bb; indexData[io++] = b2;
        indexData[io++] = a; indexData[io++] = b2; indexData[io++] = a2;
      } else {
        indexData[io++] = a; indexData[io++] = b2; indexData[io++] = bb;
        indexData[io++] = a; indexData[io++] = a2; indexData[io++] = b2;
      }
    }
  }

  // ---- interleave
  const vertexData = new ArrayBuffer(total * VERTEX_STRIDE);
  const f32 = new Float32Array(vertexData), i8 = new Int8Array(vertexData), u16 = new Uint16Array(vertexData);
  const put = (dst: number, src: number, dy: number, skirt: boolean) => {
    const fo = (dst * VERTEX_STRIDE) >> 2;
    f32[fo] = P[src * 3]; f32[fo + 1] = P[src * 3 + 1] - dy; f32[fo + 2] = P[src * 3 + 2];
    const bo = dst * VERTEX_STRIDE + 12;
    i8[bo] = Math.round(N[src * 3] * 127); i8[bo + 1] = Math.round(N[src * 3 + 1] * 127); i8[bo + 2] = Math.round(N[src * 3 + 2] * 127);
    i8[bo + 3] = skirt ? 127 : 0;
    const uo = (dst * VERTEX_STRIDE + 16) >> 1;
    u16[uo] = Math.round(Math.min(1, Math.max(0, U[src])) * 65535);
    u16[uo + 1] = Math.round(Math.min(1, Math.max(0, V[src])) * 65535);
  };
  for (let i = 0; i < nv; i++) put(i, i, 0, false);
  for (let s = 0; s < skirtVerts; s++) put(nv + s, skirtSrc[s], skirtH, true);

  let cpu: TileCpuData | null = null;
  if (opts.cpu) {
    const pos = new Float32Array(P);
    const idx = surfIdx === qm.indices ? surfIdx.slice() : surfIdx;
    cpu = { pos, idx, grid: buildTriGrid(pos, 3, 0, 2, idx, idx.length / 3) };
  }

  return {
    z, x, y, origin, vertexData, indexData, vertexCount: total, indexCount: ic, surfaceIndexCount: surfIC,
    bmin, bmax, minHeight: minH, maxHeight: maxH, geometricError, leaf: !!meta.leaf,
    available: Array.isArray(meta.available) ? meta.available : null, cpu,
  };
}

/** Height (world Y) of the cpu mesh at tile-local (lx, lz), or null when outside. */
export function cpuHeightLocal(cpu: TileCpuData, lx: number, lz: number, hit: TriHit): boolean {
  return locate(cpu.grid, cpu.pos, 3, 0, 2, cpu.idx, lx, lz, hit);
}
