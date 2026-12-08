// b3dm -> GPU-ready mesh data, entirely on the CPU (runs in the decode worker, unit-tested under node).
//
// Pipeline per tile:
//   parse b3dm -> GLB -> for every mesh instance/primitive: Draco decode (or plain accessors)
//   -> node matrix -> glTF Y-up to 3D-Tiles Z-up (x, y, z) -> (x, -z, y) -> + RTC_CENTER -> ECEF
//   -> ecefToWorld (double precision, per vertex) -> per-building stats via _BATCHID
//   -> flat / crease-angle normals computed in WORLD space -> per-vertex facade attributes.
//
// Vertex layout (32 bytes):
//   0  float32x3  position, relative to the per-tile double origin (world metres)
//   12 snorm8x4   normal (xyz), w = "urbanness" 0..1 of the building (neighbourhood footprint density, see urbanness())
//   16 float32x4  ext. Buildings: walls (A = coordinate along the wall tangent, B = height above building base),
//                 roofs (A = coordinate across the slope, B = coordinate along the slope), z = building hash 0..1,
//                 w = building height.   Infrastructure: rgb = linear base colour, w = height above base.
import { ecefToWorld } from '../../core/geo';
import { parseB3dm } from './b3dm';
import { decodeDracoPrimitive, type DecodedPrimitive } from './draco';
import { collectMeshInstances, parseGlb, primitivesOfMesh, readAccessor, bufferViewBytes } from './gltf';

export const VERTEX_STRIDE = 32;

export interface TileGeometry {
  /** Interleaved vertex data (VERTEX_STRIDE bytes per vertex). */
  vertexData: ArrayBuffer;
  /** Uint16Array or Uint32Array depending on vertexCount. */
  indexData: Uint16Array | Uint32Array;
  vertexCount: number;
  triangleCount: number;
  /** Double-precision tile origin (world metres); vertex positions are relative to it. */
  origin: [number, number, number];
  /** World AABB of the geometry. */
  min: [number, number, number];
  max: [number, number, number];
  buildingCount: number;
  rtcCenter: [number, number, number] | null;
}

export interface TileGeometryOptions {
  /** Infrastructure layer (bridges, cable cars): use material colours, no facade attributes. */
  infra?: boolean;
  /** Faces whose normals differ by less than this (radians) share a vertex/smooth normal. Default 12 deg. */
  creaseAngle?: number;
}

type DracoModule = unknown;

function decodePrimitive(mod: DracoModule | null, g: ReturnType<typeof parseGlb>, p: ReturnType<typeof primitivesOfMesh>[number]): DecodedPrimitive | null {
  if (p.mode !== 4) return null; // triangles only
  if (p.draco) {
    if (!mod) throw new Error('Draco decoder not available');
    return decodeDracoPrimitive(mod, bufferViewBytes(g, p.draco.bufferView), p.draco.attributes);
  }
  if (p.attributes.POSITION === undefined) return null;
  const pos = readAccessor(g, p.attributes.POSITION);
  const nor = p.attributes.NORMAL !== undefined ? readAccessor(g, p.attributes.NORMAL) : null;
  const bid = p.attributes._BATCHID !== undefined ? readAccessor(g, p.attributes._BATCHID) : null;
  let indices: Uint32Array;
  if (p.indices !== undefined) indices = readAccessor(g, p.indices, true).data as Uint32Array;
  else { indices = new Uint32Array(pos.count); for (let i = 0; i < indices.length; i++) indices[i] = i; }
  return { positions: pos.data as Float32Array, normals: nor ? (nor.data as Float32Array) : null, batchIds: bid ? (bid.data as Float32Array) : null, indices };
}

/** Stable pseudo random 0..1 from two integers. */
export function hash01(a: number, b: number): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Per-building "urbanness" 0..1 from the footprint coverage of the surrounding buildings (grid of 40 m cells, 3x3 window)
 * plus a bonus for tall buildings. Drives shop fronts / old-town facades in the shader. Pure function (unit tested).
 * `bmin`/`bmax` are per batch (x,y,z triples, +Infinity / -Infinity for unused ids).
 */
export function urbanness(bmin: ArrayLike<number>, bmax: ArrayLike<number>, nb: number): Float32Array {
  const CELL = 40;
  const key = (ix: number, iz: number) => (ix + 20000) * 40000 + (iz + 20000);
  const area = new Map<number, number>();
  const cx = new Float64Array(nb), cz = new Float64Array(nb), ar = new Float64Array(nb);
  for (let b = 0; b < nb; b++) {
    if (bmin[b * 3] === Infinity) continue;
    const dx = bmax[b * 3] - bmin[b * 3], dz = bmax[b * 3 + 2] - bmin[b * 3 + 2];
    cx[b] = (bmin[b * 3] + bmax[b * 3]) * 0.5; cz[b] = (bmin[b * 3 + 2] + bmax[b * 3 + 2]) * 0.5;
    ar[b] = dx * dz * 0.7;                                   // bbox overestimates L / U shaped footprints
    const k = key(Math.floor(cx[b] / CELL), Math.floor(cz[b] / CELL));
    area.set(k, (area.get(k) ?? 0) + ar[b]);
  }
  const out = new Float32Array(nb);
  const win = (3 * CELL) * (3 * CELL);
  for (let b = 0; b < nb; b++) {
    if (bmin[b * 3] === Infinity) continue;
    const ix = Math.floor(cx[b] / CELL), iz = Math.floor(cz[b] / CELL);
    let sum = 0;
    for (let a = -1; a <= 1; a++) for (let c = -1; c <= 1; c++) sum += area.get(key(ix + a, iz + c)) ?? 0;
    const cover = sum / win;
    const H = bmax[b * 3 + 1] - bmin[b * 3 + 1];
    let u = Math.min(1, Math.max(0, (cover - 0.08) / 0.24));
    u = u * u * (3 - 2 * u);
    u = Math.min(1, u + 0.25 * Math.min(1, Math.max(0, (H - 18) / 20)));
    out[b] = u;
  }
  return out;
}

export function buildTileGeometry(input: ArrayBuffer | Uint8Array, dracoModule: DracoModule | null, opts: TileGeometryOptions = {}): TileGeometry {
  const b3 = parseB3dm(input);
  const rtc = b3.featureTable.RTC_CENTER ?? null;
  const g = parseGlb(b3.glb);
  const instances = collectMeshInstances(g.json);

  // ---- 1. decode + transform all primitives into one world-space soup (doubles)
  let nv = 0, ni = 0;
  const parts: { pos: Float64Array; bid: Int32Array; idx: Uint32Array; color: [number, number, number, number] }[] = [];
  const w = [0, 0, 0] as number[];
  for (const inst of instances) {
    const m = inst.matrix;
    for (const p of primitivesOfMesh(g.json, inst.mesh)) {
      const d = decodePrimitive(dracoModule, g, p);
      if (!d) continue;
      const n = d.positions.length / 3;
      const pos = new Float64Array(n * 3);
      const bid = new Int32Array(n);
      for (let i = 0; i < n; i++) {
        const x = d.positions[i * 3], y = d.positions[i * 3 + 1], z = d.positions[i * 3 + 2];
        const gx = m[0] * x + m[4] * y + m[8] * z + m[12];
        const gy = m[1] * x + m[5] * y + m[9] * z + m[13];
        const gz = m[2] * x + m[6] * y + m[10] * z + m[14];
        // glTF Y-up -> 3D Tiles Z-up: (x, y, z) -> (x, -z, y), then RTC
        const ex = gx + (rtc ? rtc[0] : 0), ey = -gz + (rtc ? rtc[1] : 0), ez = gy + (rtc ? rtc[2] : 0);
        ecefToWorld(ex, ey, ez, w);
        pos[i * 3] = w[0]; pos[i * 3 + 1] = w[1]; pos[i * 3 + 2] = w[2];
        bid[i] = d.batchIds ? Math.round(d.batchIds[i]) : 0;
      }
      parts.push({ pos, bid, idx: d.indices, color: p.color });
      nv += n; ni += d.indices.length;
    }
  }
  if (nv === 0 || ni === 0) throw new Error('tile has no triangle geometry');

  const P = new Float64Array(nv * 3);
  const B = new Int32Array(nv);
  const C = opts.infra ? new Float32Array(nv * 3) : null;
  const I = new Uint32Array(ni);
  {
    let vo = 0, io = 0;
    for (const part of parts) {
      P.set(part.pos, vo * 3);
      B.set(part.bid, vo);
      if (C) for (let i = 0; i < part.pos.length / 3; i++) { C[(vo + i) * 3] = part.color[0]; C[(vo + i) * 3 + 1] = part.color[1]; C[(vo + i) * 3 + 2] = part.color[2]; }
      for (let i = 0; i < part.idx.length; i++) I[io + i] = part.idx[i] + vo;
      vo += part.pos.length / 3; io += part.idx.length;
    }
  }

  // ---- 2. per-building statistics (batch id -> bbox)
  let maxBatch = 0;
  for (let i = 0; i < nv; i++) if (B[i] > maxBatch) maxBatch = B[i];
  const nb = Math.min(maxBatch + 1, 1 << 20);
  const bMin = new Float64Array(nb * 3).fill(Infinity), bMax = new Float64Array(nb * 3).fill(-Infinity);
  for (let i = 0; i < nv; i++) {
    const b = Math.min(B[i], nb - 1);
    for (let k = 0; k < 3; k++) {
      const v = P[i * 3 + k];
      if (v < bMin[b * 3 + k]) bMin[b * 3 + k] = v;
      if (v > bMax[b * 3 + k]) bMax[b * 3 + k] = v;
    }
  }
  let buildingCount = 0;
  const bHash = new Float32Array(nb);
  for (let b = 0; b < nb; b++) {
    if (bMin[b * 3] === Infinity) continue;
    buildingCount++;
    bHash[b] = hash01(Math.floor((bMin[b * 3] + bMax[b * 3]) * 0.5), Math.floor((bMin[b * 3 + 2] + bMax[b * 3 + 2]) * 0.5));
  }

  const urban = opts.infra ? null : urbanness(bMin, bMax, nb);

  // ---- 3. triangles: face normals in world space, crease-angle vertex splitting
  const triCount = (ni / 3) | 0;
  const cosCrease = Math.cos(opts.creaseAngle ?? (12 * Math.PI) / 180);
  const maxOut = triCount * 3;
  const outOrig = new Int32Array(maxOut);
  const outNext = new Int32Array(maxOut); // linked list of variants per original vertex
  const head = new Int32Array(nv).fill(-1);
  const nAcc = new Float64Array(maxOut * 3);
  const outIdx = new Uint32Array(triCount * 3);
  let outCount = 0, outTris = 0;
  for (let t = 0; t < triCount; t++) {
    const a = I[t * 3], b = I[t * 3 + 1], c = I[t * 3 + 2];
    const ux = P[b * 3] - P[a * 3], uy = P[b * 3 + 1] - P[a * 3 + 1], uz = P[b * 3 + 2] - P[a * 3 + 2];
    const vx = P[c * 3] - P[a * 3], vy = P[c * 3 + 1] - P[a * 3 + 1], vz = P[c * 3 + 2] - P[a * 3 + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const area2 = Math.hypot(nx, ny, nz);
    if (area2 < 1e-9) continue; // degenerate
    const inv = 1 / area2;
    const fx = nx * inv, fy = ny * inv, fz = nz * inv;
    nx = fx * area2; ny = fy * area2; nz = fz * area2;
    for (let k = 0; k < 3; k++) {
      const v = k === 0 ? a : k === 1 ? b : c;
      let o = head[v];
      while (o >= 0) {
        const l = Math.hypot(nAcc[o * 3], nAcc[o * 3 + 1], nAcc[o * 3 + 2]) || 1;
        if ((nAcc[o * 3] * fx + nAcc[o * 3 + 1] * fy + nAcc[o * 3 + 2] * fz) / l >= cosCrease) break;
        o = outNext[o];
      }
      if (o < 0) { o = outCount++; outOrig[o] = v; outNext[o] = head[v]; head[v] = o; }
      nAcc[o * 3] += nx; nAcc[o * 3 + 1] += ny; nAcc[o * 3 + 2] += nz;
      outIdx[outTris * 3 + k] = o;
    }
    outTris++;
  }
  if (outTris === 0) throw new Error('tile has only degenerate triangles');

  // ---- 4. tile origin + bounds
  const mn: [number, number, number] = [Infinity, Infinity, Infinity], mx: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let o = 0; o < outCount; o++) {
    const v = outOrig[o];
    for (let k = 0; k < 3; k++) { const x = P[v * 3 + k]; if (x < mn[k]) mn[k] = x; if (x > mx[k]) mx[k] = x; }
  }
  const origin: [number, number, number] = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];

  // ---- 5. vertex buffer
  const buf = new ArrayBuffer(outCount * VERTEX_STRIDE);
  const f32 = new Float32Array(buf), i8 = new Int8Array(buf);
  const F = VERTEX_STRIDE / 4;
  for (let o = 0; o < outCount; o++) {
    const v = outOrig[o];
    const px = P[v * 3], py = P[v * 3 + 1], pz = P[v * 3 + 2];
    let nx = nAcc[o * 3], ny = nAcc[o * 3 + 1], nz = nAcc[o * 3 + 2];
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl; ny /= nl; nz /= nl;
    f32[o * F] = px - origin[0]; f32[o * F + 1] = py - origin[1]; f32[o * F + 2] = pz - origin[2];
    i8[o * VERTEX_STRIDE + 12] = Math.round(nx * 127); i8[o * VERTEX_STRIDE + 13] = Math.round(ny * 127);
    i8[o * VERTEX_STRIDE + 14] = Math.round(nz * 127);
    const b = Math.min(B[v], nb - 1);
    i8[o * VERTEX_STRIDE + 15] = urban ? Math.round(urban[b] * 127) : 0;
    const baseY = bMin[b * 3 + 1];
    const H = bMax[b * 3 + 1] - baseY;
    const h = py - baseY;
    if (C) {
      f32[o * F + 4] = C[v * 3]; f32[o * F + 5] = C[v * 3 + 1]; f32[o * F + 6] = C[v * 3 + 2]; f32[o * F + 7] = h;
      continue;
    }
    const bx = bMin[b * 3], bz = bMin[b * 3 + 2];
    const rx = px - bx, rz = pz - bz;
    let A: number, Bc: number;
    const lh = Math.hypot(nx, nz);
    if (ny > 0.4) {
      // roof: A = across slope, B = along slope (downhill)
      if (lh < 0.03) { A = rz; Bc = rx; }
      else {
        const gx = nx * ny, gy = -(nx * nx + nz * nz), gz = nz * ny;
        const gl = Math.hypot(gx, gy, gz);
        Bc = (rx * gx + h * gy + rz * gz) / gl;
        A = (-rx * nz + rz * nx) / lh;
      }
    } else {
      // wall: A along the horizontal tangent, B height above base
      const tx = lh > 1e-6 ? nz / lh : 1, tz = lh > 1e-6 ? -nx / lh : 0;
      A = rx * tx + rz * tz; Bc = h;
    }
    f32[o * F + 4] = A; f32[o * F + 5] = Bc; f32[o * F + 6] = bHash[b]; f32[o * F + 7] = H;
  }

  const indexData: Uint16Array | Uint32Array = outCount < 65536 ? new Uint16Array(outIdx.subarray(0, outTris * 3)) : outIdx.slice(0, outTris * 3);
  return { vertexData: buf, indexData, vertexCount: outCount, triangleCount: outTris, origin, min: mn, max: mx, buildingCount, rtcCenter: rtc ? [rtc[0], rtc[1], rtc[2]] : null };
}
