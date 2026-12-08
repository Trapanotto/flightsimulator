// Minimal glTF 2.0 (GLB) reader: JSON + BIN chunks, node transforms, accessors, KHR_draco_mesh_compression refs.
/* eslint-disable @typescript-eslint/no-explicit-any */

export interface Glb {
  json: any;
  bin: Uint8Array | null;
}

const COMPONENT_BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

export function parseGlb(input: Uint8Array): Glb {
  const dv = new DataView(input.buffer, input.byteOffset, input.byteLength);
  if (input.byteLength < 20 || dv.getUint32(0, true) !== 0x46546c67) throw new Error('glb: bad magic');
  const version = dv.getUint32(4, true);
  if (version !== 2) throw new Error(`glb: unsupported version ${version}`);
  const total = Math.min(dv.getUint32(8, true), input.byteLength);
  let off = 12, json: any = null, bin: Uint8Array | null = null;
  while (off + 8 <= total) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
    const start = off + 8;
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(input.subarray(start, start + len)));
    else if (type === 0x004e4942 && !bin) bin = input.subarray(start, start + len);
    off = start + ((len + 3) & ~3);
  }
  if (!json) throw new Error('glb: no JSON chunk');
  return { json, bin };
}

/** Column-major 4x4 local matrix of a glTF node (double precision). */
export function nodeMatrix(node: any, out = new Float64Array(16)): Float64Array {
  if (node.matrix) { for (let i = 0; i < 16; i++) out[i] = node.matrix[i]; return out; }
  const t = node.translation ?? [0, 0, 0], q = node.rotation ?? [0, 0, 0, 1], s = node.scale ?? [1, 1, 1];
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
  out[0] = (1 - (yy + zz)) * s[0]; out[1] = (xy + wz) * s[0]; out[2] = (xz - wy) * s[0]; out[3] = 0;
  out[4] = (xy - wz) * s[1]; out[5] = (1 - (xx + zz)) * s[1]; out[6] = (yz + wx) * s[1]; out[7] = 0;
  out[8] = (xz + wy) * s[2]; out[9] = (yz - wx) * s[2]; out[10] = (1 - (xx + yy)) * s[2]; out[11] = 0;
  out[12] = t[0]; out[13] = t[1]; out[14] = t[2]; out[15] = 1;
  return out;
}

export function mat4Mul64(out: Float64Array, a: Float64Array, b: Float64Array) {
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return out;
}

export interface MeshInstance { mesh: number; matrix: Float64Array }

/** Flatten the default scene into (mesh, world matrix) pairs. */
export function collectMeshInstances(json: any): MeshInstance[] {
  const out: MeshInstance[] = [];
  const nodes: any[] = json.nodes ?? [];
  const roots: number[] = json.scenes?.[json.scene ?? 0]?.nodes ?? nodes.map((_: any, i: number) => i).filter((i: number) => !nodes.some((n) => n.children?.includes(i)));
  const identity = new Float64Array(16); identity[0] = identity[5] = identity[10] = identity[15] = 1;
  const stack: { n: number; m: Float64Array }[] = roots.map((n) => ({ n, m: identity }));
  let guard = 0;
  while (stack.length && guard++ < 100000) {
    const { n, m } = stack.pop()!;
    const node = nodes[n];
    if (!node) continue;
    const world = mat4Mul64(new Float64Array(16), m, nodeMatrix(node));
    if (node.mesh !== undefined) out.push({ mesh: node.mesh, matrix: world });
    for (const c of node.children ?? []) stack.push({ n: c, m: world });
  }
  return out;
}

export interface AccessorData {
  /** Tightly packed, converted to float32 (normalized ints are de-normalized) unless `raw` requested. */
  data: Float32Array | Uint32Array;
  count: number;
  components: number;
}

/** bytes of a bufferView inside the BIN chunk. */
export function bufferViewBytes(g: Glb, index: number): Uint8Array {
  const bv = g.json.bufferViews?.[index];
  if (!bv) throw new Error(`gltf: missing bufferView ${index}`);
  if (!g.bin) throw new Error('gltf: no BIN chunk');
  return g.bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
}

/** Read an accessor (no sparse support). Indices -> Uint32Array, everything else -> Float32Array. */
export function readAccessor(g: Glb, index: number, asIndices = false): AccessorData {
  const acc = g.json.accessors?.[index];
  if (!acc) throw new Error(`gltf: missing accessor ${index}`);
  if (acc.bufferView === undefined) throw new Error(`gltf: accessor ${index} has no bufferView (Draco or sparse)`);
  const comps = TYPE_COMPONENTS[acc.type];
  const cb = COMPONENT_BYTES[acc.componentType];
  if (!comps || !cb) throw new Error('gltf: bad accessor type');
  const bv = g.json.bufferViews[acc.bufferView];
  const bytes = bufferViewBytes(g, acc.bufferView);
  const stride = bv.byteStride && bv.byteStride > 0 ? bv.byteStride : comps * cb;
  const base = acc.byteOffset ?? 0;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count: number = acc.count;
  const out = asIndices ? new Uint32Array(count * comps) : new Float32Array(count * comps);
  const norm = !!acc.normalized;
  for (let i = 0; i < count; i++) {
    for (let c = 0; c < comps; c++) {
      const o = base + i * stride + c * cb;
      let v: number;
      switch (acc.componentType) {
        case 5126: v = dv.getFloat32(o, true); break;
        case 5125: v = dv.getUint32(o, true); break;
        case 5123: v = dv.getUint16(o, true); if (norm) v /= 65535; break;
        case 5122: v = dv.getInt16(o, true); if (norm) v = Math.max(v / 32767, -1); break;
        case 5121: v = dv.getUint8(o); if (norm) v /= 255; break;
        default: v = dv.getInt8(o); if (norm) v = Math.max(v / 127, -1); break;
      }
      out[i * comps + c] = v;
    }
  }
  return { data: out, count, components: comps };
}

export interface PrimitiveRef {
  mode: number;
  /** baseColorFactor (linear RGBA) of the material, default white. */
  color: [number, number, number, number];
  doubleSided: boolean;
  draco: { bufferView: number; attributes: Record<string, number> } | null;
  attributes: Record<string, number>;
  indices: number | undefined;
}

export function primitivesOfMesh(json: any, meshIndex: number): PrimitiveRef[] {
  const mesh = json.meshes?.[meshIndex];
  if (!mesh) return [];
  return (mesh.primitives ?? []).map((p: any): PrimitiveRef => {
    const mat = p.material !== undefined ? json.materials?.[p.material] : undefined;
    const c = mat?.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1];
    return {
      mode: p.mode ?? 4,
      color: [c[0], c[1], c[2], c[3]],
      doubleSided: !!mat?.doubleSided,
      draco: p.extensions?.KHR_draco_mesh_compression ?? null,
      attributes: p.attributes ?? {},
      indices: p.indices,
    };
  });
}
