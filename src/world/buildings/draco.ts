// Draco mesh decoding on top of an already instantiated `draco3d` decoder module
// (works with both the node and the worker/browser instantiation, see dracoWorkerLoader.ts).
/* eslint-disable @typescript-eslint/no-explicit-any */

export interface DecodedPrimitive {
  /** x,y,z per vertex, glTF node-local space. */
  positions: Float32Array;
  normals: Float32Array | null;
  /** First component of _BATCHID per vertex (as float), or null. */
  batchIds: Float32Array | null;
  indices: Uint32Array;
}

function readAttribute(mod: any, decoder: any, mesh: any, uniqueId: number): { data: Float32Array; comps: number } | null {
  const attr = decoder.GetAttributeByUniqueId(mesh, uniqueId);
  if (!attr || (typeof attr.ptr === 'number' && attr.ptr === 0)) return null;
  const n: number = mesh.num_points();
  const comps: number = attr.num_components();
  const bytes = n * comps * 4;
  const ptr = mod._malloc(bytes);
  try {
    const ok = decoder.GetAttributeDataArrayForAllPoints(mesh, attr, mod.DT_FLOAT32, bytes, ptr);
    if (ok === false) throw new Error('draco: attribute decode failed');
    return { data: new Float32Array(mod.HEAPF32.buffer, ptr, n * comps).slice(), comps };
  } finally {
    mod._free(ptr);
  }
}

/** Decode one KHR_draco_mesh_compression buffer. `attrs` maps semantic -> Draco unique id. */
export function decodeDracoPrimitive(mod: any, bytes: Uint8Array, attrs: Record<string, number>): DecodedPrimitive {
  const decoder = new mod.Decoder();
  const buf = new mod.DecoderBuffer();
  const mesh = new mod.Mesh();
  try {
    buf.Init(bytes, bytes.byteLength);
    const st = decoder.DecodeBufferToMesh(buf, mesh);
    if (!st.ok() || mesh.ptr === 0) throw new Error('draco: ' + st.error_msg());
    const nFaces: number = mesh.num_faces();
    const nIdx = nFaces * 3;
    const ip = mod._malloc(nIdx * 4);
    let indices: Uint32Array;
    try {
      decoder.GetTrianglesUInt32Array(mesh, nIdx * 4, ip);
      indices = new Uint32Array(mod.HEAPU32.buffer, ip, nIdx).slice();
    } finally {
      mod._free(ip);
    }
    const pos = attrs.POSITION !== undefined ? readAttribute(mod, decoder, mesh, attrs.POSITION) : null;
    if (!pos || pos.comps !== 3) throw new Error('draco: no POSITION');
    const nor = attrs.NORMAL !== undefined ? readAttribute(mod, decoder, mesh, attrs.NORMAL) : null;
    const bid = attrs._BATCHID !== undefined ? readAttribute(mod, decoder, mesh, attrs._BATCHID) : null;
    let batchIds: Float32Array | null = null;
    if (bid) {
      if (bid.comps === 1) batchIds = bid.data;
      else { batchIds = new Float32Array(bid.data.length / bid.comps); for (let i = 0; i < batchIds.length; i++) batchIds[i] = bid.data[i * bid.comps]; }
    }
    return { positions: pos.data, normals: nor && nor.comps === 3 ? nor.data : null, batchIds, indices };
  } finally {
    mod.destroy(mesh);
    mod.destroy(buf);
    mod.destroy(decoder);
  }
}
