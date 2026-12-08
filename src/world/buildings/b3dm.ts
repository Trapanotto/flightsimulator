// Batched 3D Model (b3dm) container parsing. Spec: 3D Tiles 1.0 "Batched 3D Model".
// Header (28 bytes, little endian): magic "b3dm", version, byteLength, ftJSON, ftBin, btJSON, btBin.

export interface B3dm {
  version: number;
  featureTable: { BATCH_LENGTH?: number; RTC_CENTER?: [number, number, number]; [k: string]: unknown };
  /** Raw feature-table binary (may be empty). */
  featureTableBinary: Uint8Array;
  /** Batch table JSON (one array entry per batch id), `{}` when absent. */
  batchTable: Record<string, unknown>;
  batchTableBinary: Uint8Array;
  /** The embedded GLB (view into the input buffer). */
  glb: Uint8Array;
}

const dec = new TextDecoder('utf-8');

function parseJson(bytes: Uint8Array, what: string): Record<string, unknown> {
  if (bytes.byteLength === 0) return {};
  try {
    return JSON.parse(dec.decode(bytes)) as Record<string, unknown>;
  } catch (e) {
    throw new Error(`b3dm: invalid ${what} JSON: ${(e as Error).message}`);
  }
}

export function parseB3dm(input: ArrayBuffer | Uint8Array): B3dm {
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (u8.byteLength < 28) throw new Error('b3dm: too short');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const magic = String.fromCharCode(u8[0], u8[1], u8[2], u8[3]);
  if (magic !== 'b3dm') throw new Error(`b3dm: bad magic "${magic}"`);
  const version = dv.getUint32(4, true);
  const byteLength = Math.min(dv.getUint32(8, true), u8.byteLength);
  let ftJson = dv.getUint32(12, true), ftBin = dv.getUint32(16, true);
  let btJson = dv.getUint32(20, true), btBin = dv.getUint32(24, true);
  let off = 28;
  if (version !== 1) throw new Error(`b3dm: unsupported version ${version}`);
  // Legacy header variants (version 1 with batchLength in place of the json lengths) are not supported.
  if (btJson > 0 && ftJson > 0x10000000) throw new Error('b3dm: legacy header not supported');
  if (off + ftJson + ftBin + btJson + btBin > byteLength) throw new Error('b3dm: section sizes exceed byteLength');
  const featureTable = parseJson(u8.subarray(off, off + ftJson), 'feature table') as B3dm['featureTable']; off += ftJson;
  const featureTableBinary = u8.subarray(off, off + ftBin); off += ftBin;
  const batchTable = parseJson(u8.subarray(off, off + btJson), 'batch table'); off += btJson;
  const batchTableBinary = u8.subarray(off, off + btBin); off += btBin;
  // The GLB must be 8-byte aligned in the spec; tolerate writers that did not pad: look for "glTF".
  let g = off;
  if (!(u8[g] === 0x67 && u8[g + 1] === 0x6c && u8[g + 2] === 0x54 && u8[g + 3] === 0x46)) {
    for (let i = 0; i < 8 && g + 4 <= byteLength; i++, g++) {
      if (u8[g] === 0x67 && u8[g + 1] === 0x6c && u8[g + 2] === 0x54 && u8[g + 3] === 0x46) break;
    }
  }
  ftJson = btJson = ftBin = btBin = 0;
  const glb = u8.subarray(g, byteLength);
  if (glb.byteLength < 12) throw new Error('b3dm: missing glb payload');
  return { version, featureTable, featureTableBinary, batchTable, batchTableBinary, glb };
}
