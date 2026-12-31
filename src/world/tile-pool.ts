/** Numeric key of a tile, unique for z <= 31 and x, y < 2^18. */
export const tileKey = (z: number, x: number, y: number) => (z * 262144 + x) * 262144 + y

export interface PoolEntry {
  key: number
  layer: number
  /** Frame number of the last use. */
  used: number
}

/** Fixed number of texture layers, handed out least recently used first. */
export class TilePool<T extends PoolEntry> {
  readonly map = new Map<number, T>()
  readonly size: number
  /** Entries used in the current frame. */
  busy = 0
  private readonly slots: (T | null)[]
  private filled = 0
  constructor(size: number) {
    this.size = size
    this.slots = new Array<T | null>(size).fill(null)
  }
  get(key: number): T | undefined {
    return this.map.get(key)
  }
  begin() {
    this.busy = 0
  }
  touch(entry: T, frame: number) {
    if (entry.used === frame) return
    entry.used = frame
    this.busy++
  }
  /** Layer for a new tile or -1 when every layer was needed since frame `keep`. Evicts the old owner. */
  allocate(keep: number): number {
    if (this.filled < this.size) return this.filled++
    let oldest = -1
    let used = keep
    for (let i = 0; i < this.size; i++) {
      const s = this.slots[i]
      if (!s) return i
      if (s.used < used) {
        used = s.used
        oldest = i
      }
    }
    if (oldest >= 0) {
      this.map.delete(this.slots[oldest]!.key)
      this.slots[oldest] = null
    }
    return oldest
  }
  insert(entry: T) {
    this.slots[entry.layer] = entry
    this.map.set(entry.key, entry)
  }
}

/** Height blocks: the 257 x 257 samples of a parent tile's four children. */
export const SIDE = 257
/** Rows of parent samples outside each edge that are sent along for seamless normals. */
export const APRON = 3
const PAD = 2 * APRON
const WIDE = SIDE + 2 * PAD
/** Min/max cells per block edge. */
export const CELLS = 16

const inner = (i: number) => (i < 0 ? 0 : i > SIDE - 1 ? SIDE - 1 : i)

/**
 * Block with a border. apron: north, south, west, east; each APRON rows of 129 parent samples
 * at 1, 2, 3 parent steps outside the edge.
 */
export function padBlock(grid: Float32Array, apron: Float32Array): Float32Array {
  const p = new Float32Array(WIDE * WIDE)
  for (let j = 0; j < WIDE; j++) {
    const row = inner(j - PAD) * SIDE
    for (let i = 0; i < WIDE; i++) p[j * WIDE + i] = grid[row + inner(i - PAD)]
  }
  for (let side = 0; side < 4; side++) {
    const along = side < 2 ? 1 : WIDE
    const out = (side & 1 ? 1 : -1) * (side < 2 ? WIDE : 1)
    const edge = side & 1 ? PAD + SIDE - 1 : PAD
    const base = side < 2 ? edge * WIDE + PAD : PAD * WIDE + edge
    for (let k = 0; k < SIDE; k++) {
      const at = base + k * along
      const a = k >> 1
      const b = (k + 1) >> 1
      let last = p[at]
      for (let r = 0; r < APRON; r++) {
        const o = (side * APRON + r) * 129
        const h = (apron[o + a] + apron[o + b]) / 2
        p[at + (2 * r + 1) * out] = (last + h) / 2
        p[at + (2 * r + 2) * out] = h
        last = h
      }
    }
  }
  return p
}

/** Cuts a block (and its border) out of the 513 x 385 root grid. */
export function padRoot(root: Float32Array, x0: number, y0: number) {
  const grid = new Float32Array(SIDE * SIDE)
  const pad = new Float32Array(WIDE * WIDE)
  const cut = (out: Float32Array, n: number, o: number) => {
    for (let j = 0; j < n; j++) {
      const y = Math.min(384, Math.max(0, y0 + j - o))
      for (let i = 0; i < n; i++)
        out[j * n + i] = root[y * 513 + Math.min(512, Math.max(0, x0 + i - o))]
    }
  }
  cut(grid, SIDE, 0)
  cut(pad, WIDE, PAD)
  return { grid, pad }
}

/** RGBA8 per sample: normal x, normal z, shore distance + 128, openness (0.5 = flat). */
export function buildSurface(p: Float32Array, spacing: number, shore: Int8Array | null): Uint8Array {
  const out = new Uint8Array(SIDE * SIDE * 4)
  const last = SIDE - 1
  for (let j = 0; j < SIDE; j++) {
    for (let i = 0; i < SIDE; i++) {
      const c = (j + PAD) * WIDE + i + PAD
      let gx: number
      let gz: number
      // On the block edge only parent samples count, so both neighbours get the same normal.
      if (i === 0 || i === last) {
        const o = j & 1 ? WIDE : 0
        gx = (p[c + 2 - o] + p[c + 2 + o] - p[c - 2 - o] - p[c - 2 + o]) / 8
      } else gx = (p[c + 1] - p[c - 1]) / 2
      if (j === 0 || j === last) {
        const o = i & 1
        gz = (p[c + 2 * WIDE - o] + p[c + 2 * WIDE + o] - p[c - 2 * WIDE - o] - p[c - 2 * WIDE + o]) / 8
      } else gz = (p[c + WIDE] - p[c - WIDE]) / 2
      // Math.hypot is several times slower.
      const l = Math.sqrt(gx * gx + gz * gz + spacing * spacing)
      const h = p[c]
      const near = (p[c - 2] + p[c + 2] + p[c - 2 * WIDE] + p[c + 2 * WIDE]) / 4 - h
      const far = (p[c - 6] + p[c + 6] + p[c - 6 * WIDE] + p[c + 6 * WIDE]) / 4 - h
      const open = 0.5 - (near * 0.35 + far * 0.22) / spacing
      const k = (j * SIDE + i) * 4
      out[k] = 127.5 - (gx / l) * 127.5 + 0.5
      out[k + 1] = 127.5 - (gz / l) * 127.5 + 0.5
      out[k + 2] = shore ? shore[j * SIDE + i] + 128 : 0
      out[k + 3] = Math.min(1, Math.max(0, open)) * 255
    }
  }
  return out
}

/** Minimum and maximum height of 16 x 16 cells. */
export function buildCells(grid: Float32Array): Float32Array {
  const cells = new Float32Array(CELLS * CELLS * 2)
  const n = (SIDE - 1) / CELLS
  for (let y = 0; y < CELLS; y++) {
    for (let x = 0; x < CELLS; x++) {
      let lo = Infinity
      let hi = -Infinity
      for (let j = y * n; j <= (y + 1) * n; j++) {
        for (let i = x * n; i <= (x + 1) * n; i++) {
          const h = grid[j * SIDE + i]
          if (h < lo) lo = h
          if (h > hi) hi = h
        }
      }
      cells[(y * CELLS + x) * 2] = lo
      cells[(y * CELLS + x) * 2 + 1] = hi
    }
  }
  return cells
}

/** Bilinear height at fractional sample coordinates of a 257 x 257 grid. */
export function bilinear(g: Float32Array, u: number, v: number): number {
  const i = Math.min(SIDE - 2, Math.max(0, Math.floor(u)))
  const j = Math.min(SIDE - 2, Math.max(0, Math.floor(v)))
  const a = u - i
  const b = v - j
  const k = j * SIDE + i
  return (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + SIDE] * (1 - a) + g[k + SIDE + 1] * a) * b
}

/** Tileable noise: slope x, slope y, smooth value noise, ridged noise. */
export function detailNoise(size: number): Uint8Array {
  const height = new Float32Array(size * size)
  const ridge = new Float32Array(size * size)
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let cells = 4, amp = 0.5; cells <= size / 4; cells *= 2, amp *= 0.55) {
    const lattice = Float32Array.from({ length: cells * cells }, random)
    const step = cells / size
    for (let y = 0; y < size; y++) {
      const v = y * step
      const j = Math.floor(v)
      const b = (v - j) ** 2 * (3 - 2 * (v - j))
      const r0 = j * cells
      const r1 = ((j + 1) % cells) * cells
      for (let x = 0; x < size; x++) {
        const u = x * step
        const i = Math.floor(u)
        const a = (u - i) ** 2 * (3 - 2 * (u - i))
        const i1 = (i + 1) % cells
        const n =
          (lattice[r0 + i] * (1 - a) + lattice[r0 + i1] * a) * (1 - b) +
          (lattice[r1 + i] * (1 - a) + lattice[r1 + i1] * a) * b
        height[y * size + x] += n * amp
        ridge[y * size + x] += Math.abs(2 * n - 1) * amp
      }
    }
  }
  const out = new Uint8Array(size * size * 4)
  const m = size - 1
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = (i: number, j: number) =>
        height[(j & m) * size + (i & m)] - ridge[(j & m) * size + (i & m)] * 0.6
      const k = y * size + x
      out[k * 4] = Math.min(255, Math.max(0, 128 + (at(x - 1, y) - at(x + 1, y)) * 700))
      out[k * 4 + 1] = Math.min(255, Math.max(0, 128 + (at(x, y - 1) - at(x, y + 1)) * 700))
      out[k * 4 + 2] = Math.min(255, Math.max(0, (height[k] - 0.55) * 380 + 128))
      out[k * 4 + 3] = Math.min(255, Math.max(0, ridge[k] * 300))
    }
  }
  return out
}
