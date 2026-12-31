// Elevation codec. Single source of truth for public/h, used by scripts/bake_heights.ts,
// the terrain worker and the tests. All inputs are already inflated.
//
// Heights are integers in 1/64 m while coding, so encoder and decoder agree bit by bit.
// A refine file adds the odd samples of the 257 x 257 grid as residuals to a four-point
// cubic prediction. Quantisation follows the local relief of the parent samples: fine in
// flat ground and on water, coarse in steep ground. For samples on a tile edge both the
// prediction and the quantiser depend on samples of that edge only, so neighbours decode
// identical edges. Where a neighbour has no file, the edge is plain linear interpolation.
//
// Refine file: u8 flags (1 shore, 2 fixes, 4/8/16/32 linear north/east/south/west edge),
//   u8 finest quantiser, u8 coarsest quantiser (in 1/16 m), u8 relief shift,
//   [shore: 257^2 bytes], [fixes], low bytes (3 * 128 * 128 + 256), u16 escapes.
// Fixes are exact samples (runways): u16 count, then six byte planes: 24-bit index steps, 24-bit heights.
// Root file: u8 quantiser (1/64 m), u8 0, fixes, low byte plane, high byte plane.

export const TILE = 129
const SIDE = 257
const UNIT = 64
const ROOT_W = 513
const ROOT_H = 385
const NONE = -0x80000000
/** Quantiser on water, in 1/64 m. */
const WATER_Q = 2

/** One stored shore unit in metres: 1 for the finest two parent levels (z 11, 12), doubling upwards. */
export const shoreScale = (parentZ: number) => 2 ** Math.max(0, 11 - parentZ)

export const zigzag = (v: number) => (v << 1) ^ (v >> 31)
const unzigzag = (v: number) => (v >>> 1) ^ -(v & 1)

/** Median edge detector: a planar predictor that respects steps. */
export function med(w: number, n: number, nw: number) {
  const lo = w < n ? w : n
  const hi = w < n ? n : w
  return nw >= hi ? lo : nw <= lo ? hi : w + n - nw
}

export interface Relief {
  /** Finest and coarsest quantiser in 1/16 m, and shift from relief to quantiser. */
  fine: number
  coarse: number
  shift: number
}

/**
 * Fills the odd samples of g (257 x 257, 1/64 m). `sample` receives the grid index, the prediction
 * and the quantiser and returns the height. Shared by encoder and decoder.
 */
export function refine(
  g: Int32Array,
  shore: Int8Array | null,
  linear: number,
  p: Relief,
  sample: (i: number, predicted: number, q: number) => number,
) {
  const fine = p.fine * 4
  const coarse = p.coarse * 4
  const quantiser = (i: number, relief: number) => {
    if (shore !== null && shore[i] > 0) return WATER_Q
    const q = relief >> p.shift
    return q < fine ? fine : q > coarse ? coarse : q
  }
  // Mid-points of the parent edges, along rows (d = 1) and columns (d = 257).
  for (let pass = 0; pass < 2; pass++) {
    const d = pass ? SIDE : 1
    const across = pass ? 1 : SIDE
    const first = pass ? 32 : 4
    const last = pass ? 8 : 16
    for (let line = 0; line < SIDE; line += 2) {
      if ((line === 0 && linear & first) || (line === SIDE - 1 && linear & last)) continue
      for (let k = 1; k < SIDE; k += 2) {
        const i = line * across + k * d
        const b = g[i - d]
        const c = g[i + d]
        const a = k > 1 ? g[i - 3 * d] : 2 * b - c
        const e = k < SIDE - 2 ? g[i + 3 * d] : 2 * c - b
        g[i] = sample(i, (9 * (b + c) - a - e + 8) >> 4, quantiser(i, Math.abs(b - c)))
      }
    }
  }
  // Linear edges may end on 1/128 m; they are written by the caller, the cells need a value here.
  for (let k = 1; k < SIDE; k += 2) {
    const s = (SIDE - 1) * SIDE + k
    const w = k * SIDE
    const e = w + SIDE - 1
    if (linear & 4) g[k] = (g[k - 1] + g[k + 1]) >> 1
    if (linear & 16) g[s] = (g[s - 1] + g[s + 1]) >> 1
    if (linear & 32) g[w] = (g[w - SIDE] + g[w + SIDE]) >> 1
    if (linear & 8) g[e] = (g[e - SIDE] + g[e + SIDE]) >> 1
  }
  for (let y = 1; y < SIDE; y += 2) {
    for (let x = 1; x < SIDE; x += 2) {
      const i = y * SIDE + x
      const n = g[i - SIDE]
      const s = g[i + SIDE]
      const w = g[i - 1]
      const e = g[i + 1]
      const nw = g[i - SIDE - 1]
      const ne = g[i - SIDE + 1]
      const sw = g[i + SIDE - 1]
      const se = g[i + SIDE + 1]
      const relief = Math.max(n, s, w, e) - Math.min(n, s, w, e)
      g[i] = sample(i, (2 * (n + s + w + e) - (nw + ne + sw + se) + 2) >> 2, quantiser(i, relief))
    }
  }
}

/** Exact samples as [index, height] pairs in ascending order. */
function readFixes(v: DataView, at: number, target: Int32Array): number {
  const n = v.getUint16(at, true)
  at += 2
  let index = 0
  for (let k = 0; k < n; k++) {
    index += v.getUint8(at + k) | (v.getUint8(at + n + k) << 8) | (v.getUint8(at + 2 * n + k) << 16)
    target[index] =
      v.getUint8(at + 3 * n + k) | (v.getUint8(at + 4 * n + k) << 8) | (v.getInt8(at + 5 * n + k) << 16)
  }
  return at + 6 * n
}

export function decodeRoot(b: ArrayBuffer): Float32Array {
  const n = ROOT_W * ROOT_H
  const v = new DataView(b)
  const q = v.getUint8(0)
  const fixes = new Int32Array(n).fill(NONE)
  const at = readFixes(v, 2, fixes)
  const low = new Uint8Array(b, at, n)
  const high = new Uint8Array(b, at + n, n)
  const k = new Int32Array(n)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const x = i % ROOT_W
    const w = x ? k[i - 1] : i ? k[i - ROOT_W] : 0
    const north = i >= ROOT_W ? k[i - ROOT_W] : w
    const nw = x && i >= ROOT_W ? k[i - ROOT_W - 1] : north
    k[i] = med(w, north, nw) + unzigzag(low[i] | (high[i] << 8))
    out[i] = (fixes[i] === NONE ? k[i] * q : fixes[i]) / UNIT
  }
  return out
}

/** Bilinear refinement, the content of a tile without a file. */
export function predict(parent: Float32Array): Float32Array {
  const g = new Float32Array(SIDE * SIDE)
  for (let y = 0; y < TILE; y++) {
    const row = 2 * y * SIDE
    for (let x = 0; x < TILE; x++) g[row + 2 * x] = parent[y * TILE + x]
    for (let x = 1; x < SIDE; x += 2) g[row + x] = (g[row + x - 1] + g[row + x + 1]) / 2
  }
  for (let y = 1; y < SIDE; y += 2) {
    const row = y * SIDE
    for (let x = 0; x < SIDE; x++) g[row + x] = (g[row + x - SIDE] + g[row + x + SIDE]) / 2
  }
  return g
}

/**
 * Refines a parent tile to 257 x 257. shore: signed distance to the lake shore in units of
 * shoreScale(parentZ) metres, > 0 exactly on water, null = the whole tile is land.
 */
export function decodeRefine(
  b: ArrayBuffer,
  parent: Float32Array,
): { grid: Float32Array; shore: Int8Array | null } {
  const v = new DataView(b)
  const bytes = new Uint8Array(b)
  const flags = bytes[0]
  let at = 4
  let shore: Int8Array | null = null
  if (flags & 1) {
    shore = new Int8Array(SIDE * SIDE)
    for (let i = 0; i < shore.length; i++) {
      const x = i % SIDE
      const w = x ? shore[i - 1] : i ? shore[i - SIDE] : 0
      const n = i >= SIDE ? shore[i - SIDE] : w
      const nw = x && i >= SIDE ? shore[i - SIDE - 1] : n
      shore[i] = med(w, n, nw) + bytes[at++]
    }
  }
  let fixes: Int32Array | null = null
  if (flags & 2) {
    fixes = new Int32Array(SIDE * SIDE).fill(NONE)
    at = readFixes(v, at, fixes)
  }
  const g = new Int32Array(SIDE * SIDE)
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) g[2 * (y * SIDE + x)] = Math.round(parent[y * TILE + x] * UNIT)
  }
  let escape = at + SAMPLES
  refine(g, shore, flags, { fine: bytes[1], coarse: bytes[2], shift: bytes[3] }, (i, predicted, q) => {
    let r = bytes[at++]
    if (r === 255) {
      r = bytes[escape] | (bytes[escape + 1] << 8)
      escape += 2
    }
    return fixes !== null && fixes[i] !== NONE ? fixes[i] : predicted + unzigzag(r) * q
  })
  const grid = new Float32Array(SIDE * SIDE)
  for (let i = 0; i < grid.length; i++) grid[i] = g[i] / UNIT
  for (let k = 1; k < SIDE; k += 2) {
    const s = (SIDE - 1) * SIDE + k
    const w = k * SIDE
    const e = w + SIDE - 1
    if (flags & 4) grid[k] = (grid[k - 1] + grid[k + 1]) / 2
    if (flags & 16) grid[s] = (grid[s - 1] + grid[s + 1]) / 2
    if (flags & 32) grid[w] = (grid[w - SIDE] + grid[w + SIDE]) / 2
    if (flags & 8) grid[e] = (grid[e - SIDE] + grid[e + SIDE]) / 2
  }
  return { grid, shore }
}
/** Residual bytes of a refine file; samples on linear edges leave unused zeros at the end. */
export const SAMPLES = 3 * 128 * 128 + 256

export interface HeightIndex {
  /** Parent tile coordinates. */
  has(z: number, x: number, y: number): boolean
  /** Upper bound in metres of the deviation of this tile's 129 x 129 mesh from all its descendants. */
  error(z: number, x: number, y: number): number
}

/** Index file: one byte per parent tile, z 8..12, row by row. 0 = no file, else log-coded error. */
export const errorCode = (metres: number) =>
  Math.min(255, Math.max(1, Math.ceil(Math.log2(Math.max(metres, 0.25) * 4) * 16) + 1))

export function parseIndex(b: ArrayBuffer): HeightIndex {
  const bytes = new Uint8Array(b)
  const start = [0, 12, 60, 252, 1020]
  const at = (z: number, x: number, y: number) => {
    const n = 4 << (z - 8)
    const c = x - (132 << (z - 8))
    const r = y - (89 << (z - 8))
    if (z < 8 || z > 12 || c < 0 || r < 0 || c >= n || r >= (n / 4) * 3) return 0
    return bytes[start[z - 8] + r * n + c]
  }
  return {
    has: (z, x, y) => at(z, x, y) > 0,
    error: (z, x, y) => {
      const e = at(z, x, y)
      return e ? 0.25 * 2 ** ((e - 1) / 16) : 0.25
    },
  }
}
