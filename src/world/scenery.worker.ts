// Turns one z14 vector tile into building meshes and tree instances off the main thread.
// Heights of the ground are unknown here: buildings and trees are seated by scenery.ts.
import { tileOrigin } from '../core/geo.ts'
import { clamp } from '../core/math.ts'
import { runways } from '../core/places.ts'
import {
  CELLS,
  PAD,
  TILE_M,
  TILE_Z,
  TREE_BYTES,
  VERTEX_BYTES,
  type TileRequest,
  type TileResult,
  type WorkerMessage,
  type WorkerReply,
} from './scenery-format.ts'
import { decodeTile, ringArea, type MvtFeature, type Tag } from './mvt.ts'

const UNIT = TILE_M / 4096
const MASK = 1024
const MASK_M = TILE_M / MASK

export interface Photo {
  size: number
  data: Uint8ClampedArray
}

export const hash2 = (x: number, y: number) => {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const pack = (r: number, g: number, b: number) =>
  (Math.round(clamp(r, 0, 255)) << 16) |
  (Math.round(clamp(g, 0, 255)) << 8) |
  Math.round(clamp(b, 0, 255))

/** Mean photo colour of a square of (2r+1)^2 pixels around a position in metres. */
function samplePhoto(photo: Photo, x: number, z: number, r: number, out: number[]) {
  const s = photo.size / TILE_M
  const px = Math.floor(x * s)
  const pz = Math.floor(z * s)
  let n = 0
  out[0] = out[1] = out[2] = 0
  for (let j = Math.max(0, pz - r); j <= Math.min(photo.size - 1, pz + r); j++)
    for (let i = Math.max(0, px - r); i <= Math.min(photo.size - 1, px + r); i++) {
      const o = (j * photo.size + i) * 4
      out[0] += photo.data[o]
      out[1] += photo.data[o + 1]
      out[2] += photo.data[o + 2]
      n++
    }
  if (!n) return false
  for (let i = 0; i < 3; i++) out[i] /= n
  // White is "no data" outside the image coverage.
  return out[0] + out[1] + out[2] < 750 && out[0] + out[1] + out[2] > 6
}

// --- Polygons ---------------------------------------------------------------

/** Drops duplicate and nearly collinear points. */
function simplify(p: number[], tolerance: number) {
  let out = p
  for (let pass = 0; pass < 2; pass++) {
    const src = out
    const n = src.length
    if (n <= 6) return src
    out = []
    for (let i = 0; i < n; i += 2) {
      const a = out.length ? out.length - 2 : -1
      const ax = a < 0 ? src[n - 2] : out[a]
      const az = a < 0 ? src[n - 1] : out[a + 1]
      const bx = src[(i + 2) % n]
      const bz = src[(i + 3) % n]
      const l = Math.hypot(bx - ax, bz - az)
      const cross = (src[i] - ax) * (bz - az) - (src[i + 1] - az) * (bx - ax)
      if (l > 0 && Math.abs(cross) / l < tolerance && out.length + (n - i) / 2 > 6) continue
      out.push(src[i], src[i + 1])
    }
  }
  return out
}

const inTriangle = (
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
) =>
  (bx - ax) * (pz - az) - (bz - az) * (px - ax) >= 0 &&
  (cx - bx) * (pz - bz) - (cz - bz) * (px - bx) >= 0 &&
  (ax - cx) * (pz - cz) - (az - cz) * (px - cx) >= 0

/**
 * Ear clipping of an outer ring (positive area) with holes (negative area).
 * Returns indices into the concatenated point list of all rings.
 */
export function triangulate(rings: readonly number[][]): number[] {
  const p = rings.length === 1 ? rings[0] : rings.flat()
  let loop = Array.from({ length: rings[0].length / 2 }, (_, i) => i)
  const holes: number[][] = []
  let base = loop.length
  for (const h of rings.slice(1)) {
    holes.push(Array.from({ length: h.length / 2 }, (_, i) => base + i))
    base += h.length / 2
  }
  // Join holes from right to left through the shortest free bridge.
  const right = (h: number[]) => h.reduce((m, i) => (p[i * 2] > p[m * 2] ? i : m))
  holes.sort((a, b) => p[right(b) * 2] - p[right(a) * 2])
  const crosses = (a: number, b: number, c: number, d: number) => {
    const o = (i: number, j: number, k: number) =>
      (p[j * 2] - p[i * 2]) * (p[k * 2 + 1] - p[i * 2 + 1]) -
      (p[j * 2 + 1] - p[i * 2 + 1]) * (p[k * 2] - p[i * 2])
    return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0
  }
  for (const h of holes) {
    const from = right(h)
    const order = loop
      .map((v, i) => [(p[v * 2] - p[from * 2]) ** 2 + (p[v * 2 + 1] - p[from * 2 + 1]) ** 2, i])
      .sort((a, b) => a[0] - b[0])
    let at = order[0][1]
    for (const [, i] of order.slice(0, 40)) {
      if (!loop.some((v, k) => crosses(from, loop[i], v, loop[(k + 1) % loop.length]))) {
        at = i
        break
      }
    }
    const s = h.indexOf(from)
    loop = [...loop.slice(0, at + 1), ...h.slice(s), ...h.slice(0, s + 1), ...loop.slice(at)]
  }
  const out: number[] = []
  let guard = loop.length * 2
  let i = 0
  while (loop.length > 3 && guard > 0) {
    const n = loop.length
    const a = loop[(i + n - 1) % n]
    const b = loop[i % n]
    const c = loop[(i + 1) % n]
    const ax = p[a * 2],
      az = p[a * 2 + 1],
      bx = p[b * 2],
      bz = p[b * 2 + 1],
      cx = p[c * 2],
      cz = p[c * 2 + 1]
    const area = (bx - ax) * (cz - az) - (bz - az) * (cx - ax)
    let ear = area > 0
    if (ear)
      for (const v of loop) {
        const x = p[v * 2]
        const z = p[v * 2 + 1]
        if ((x === ax && z === az) || (x === bx && z === bz) || (x === cx && z === cz)) continue
        if (inTriangle(x, z, ax, az, bx, bz, cx, cz)) {
          ear = false
          break
        }
      }
    if (ear || Math.abs(area) < 1e-9) {
      if (ear) out.push(a, b, c)
      loop.splice(i % n, 1)
      guard = loop.length * 2
      i = i % n
    } else {
      i = (i + 1) % n
      guard--
    }
  }
  if (loop.length === 3) out.push(loop[0], loop[1], loop[2])
  return out
}

/** Moves every edge inwards by d metres (outwards when negative); null when the shape collapses. */
export function inset(p: readonly number[], d: number): number[] | null {
  const n = p.length
  const out: number[] = []
  for (let i = 0; i < n; i += 2) {
    const x = p[i],
      z = p[i + 1]
    let ax = x - p[(i + n - 2) % n],
      az = z - p[(i + n - 1) % n]
    let bx = p[(i + 2) % n] - x,
      bz = p[(i + 3) % n] - z
    const la = Math.hypot(ax, az) || 1
    const lb = Math.hypot(bx, bz) || 1
    ax /= la
    az /= la
    bx /= lb
    bz /= lb
    const k = 1 + ax * bx + az * bz
    if (k < 0.3) return null
    out.push(x - ((az + bz) / k) * d, z + ((ax + bx) / k) * d)
  }
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n
    if ((out[j] - out[i]) * (p[j] - p[i]) + (out[j + 1] - out[i + 1]) * (p[j + 1] - p[i + 1]) < 0)
      return null
  }
  return out
}

interface Box {
  cx: number
  cz: number
  /** Unit vector along the long side and the half extents. */
  ux: number
  uz: number
  long: number
  short: number
}
/** Smallest rectangle aligned with one of the edges. */
export function orientedBox(p: readonly number[]): Box {
  let best: Box | undefined
  const n = p.length
  for (let i = 0; i < n; i += 2) {
    let ux = p[(i + 2) % n] - p[i]
    let uz = p[(i + 3) % n] - p[i + 1]
    const l = Math.hypot(ux, uz)
    if (l < 0.5) continue
    ux /= l
    uz /= l
    let a0 = Infinity,
      a1 = -Infinity,
      b0 = Infinity,
      b1 = -Infinity
    for (let k = 0; k < n; k += 2) {
      const a = p[k] * ux + p[k + 1] * uz
      const b = -p[k] * uz + p[k + 1] * ux
      a0 = Math.min(a0, a)
      a1 = Math.max(a1, a)
      b0 = Math.min(b0, b)
      b1 = Math.max(b1, b)
    }
    const w = (a1 - a0) / 2
    const h = (b1 - b0) / 2
    if (best && w * h >= best.long * best.short * 0.999) continue
    const a = (a0 + a1) / 2
    const b = (b0 + b1) / 2
    const cx = a * ux - b * uz
    const cz = a * uz + b * ux
    best =
      w >= h ? { cx, cz, ux, uz, long: w, short: h } : { cx, cz, ux: -uz, uz: ux, long: h, short: w }
  }
  return best ?? { cx: p[0], cz: p[1], ux: 1, uz: 0, long: 1, short: 1 }
}

// --- Buildings --------------------------------------------------------------

class Mesh {
  count = 0
  indexCount = 0
  buffer = new ArrayBuffer(1 << 18)
  u16 = new Uint16Array(this.buffer)
  i8 = new Int8Array(this.buffer)
  i16 = new Int16Array(this.buffer)
  index = new Uint32Array(1 << 15)
  id = 0

  /** y in metres above the anchor, 0 = foundation; u = window cells, undefined on roofs. */
  vertex(x: number, y: number, z: number, nx: number, nz: number, u?: number) {
    const o = this.count * VERTEX_BYTES
    if (o + VERTEX_BYTES > this.buffer.byteLength) {
      const old = this.i8
      this.buffer = new ArrayBuffer(this.buffer.byteLength * 2)
      this.u16 = new Uint16Array(this.buffer)
      this.i8 = new Int8Array(this.buffer)
      this.i16 = new Int16Array(this.buffer)
      this.i8.set(old)
    }
    const h = o >> 1
    const q = 65535 / (TILE_M + 2 * PAD)
    this.u16[h] = clamp(Math.round((x + PAD) * q), 0, 65535)
    this.u16[h + 1] = clamp(Math.round((z + PAD) * q), 0, 65535)
    this.u16[h + 2] = clamp(Math.round(y * 100), 0, 65535)
    this.u16[h + 3] = this.id
    this.i8[o + 8] = Math.round(nx * 127)
    this.i8[o + 9] = Math.round(nz * 127)
    this.i16[h + 5] = u === undefined ? -32768 : Math.min(32767, Math.round(u * 128))
    return this.count++
  }
  triangle(a: number, b: number, c: number) {
    if (this.indexCount + 3 > this.index.length) {
      const old = this.index
      this.index = new Uint32Array(old.length * 2)
      this.index.set(old)
    }
    this.index[this.indexCount++] = a
    this.index[this.indexCount++] = b
    this.index[this.indexCount++] = c
  }
  /** Flat face from x, y, z triples; the normal is flipped upwards. */
  face(...p: number[]) {
    const ax = p[3] - p[0],
      ay = p[4] - p[1],
      az = p[5] - p[2]
    const bx = p[6] - p[0],
      by = p[7] - p[1],
      bz = p[8] - p[2]
    let nx = ay * bz - az * by
    const ny = az * bx - ax * bz
    let nz = ax * by - ay * bx
    const l = (Math.hypot(nx, ny, nz) || 1) * (ny < 0 ? -1 : 1)
    nx /= l
    nz /= l
    const first = this.count
    for (let i = 0; i < p.length; i += 3) this.vertex(p[i], p[i + 1], p[i + 2], nx, nz)
    for (let i = 2; i < p.length / 3; i++) this.triangle(first, first + i - 1, first + i)
  }
  flat(rings: readonly number[][], y: number) {
    const first = this.count
    for (const r of rings) for (let i = 0; i < r.length; i += 2) this.vertex(r[i], y, r[i + 1], 0, 0)
    const t = triangulate(rings)
    for (let i = 0; i < t.length; i += 3)
      this.triangle(first + t[i], first + t[i + 1], first + t[i + 2])
  }
  walls(ring: readonly number[], top: number, windows: boolean) {
    const n = ring.length
    for (let i = 0; i < n; i += 2) {
      const ax = ring[i],
        az = ring[i + 1],
        bx = ring[(i + 2) % n],
        bz = ring[(i + 3) % n]
      const l = Math.hypot(bx - ax, bz - az)
      if (l < 0.1) continue
      const nx = (bz - az) / l
      const nz = (ax - bx) / l
      const cells = windows ? Math.floor((l - 1) / 2.7) : 0
      const pad = cells > 0 ? (0.5 * cells) / (l - 1) : 0
      const u1 = cells > 0 ? cells + pad : 0
      const a = this.vertex(ax, 0, az, nx, nz, -pad)
      this.vertex(bx, 0, bz, nx, nz, u1)
      this.vertex(bx, top, bz, nx, nz, u1)
      this.vertex(ax, top, az, nx, nz, -pad)
      this.triangle(a, a + 1, a + 2)
      this.triangle(a, a + 2, a + 3)
    }
  }
}

const PLASTER = [
  [236, 231, 219],
  [228, 218, 196],
  [240, 236, 228],
  [222, 208, 178],
  [214, 206, 194],
  [232, 214, 184],
  [225, 196, 160],
  [204, 200, 192],
  [230, 222, 206],
  [216, 186, 158],
  [198, 190, 172],
  [238, 228, 204],
]
const TIMBER = [
  [140, 116, 92],
  [124, 104, 84],
  [156, 130, 102],
  [108, 94, 80],
  [146, 130, 110],
]
const ROOFS = [
  [132, 98, 84],
  [120, 90, 78],
  [106, 88, 80],
  [96, 91, 88],
  [114, 109, 104],
  [138, 106, 88],
]

interface Footprint {
  rings: number[][]
  box: Box
  area: number
  size: number
  height: number
  kind: string
  clipped: boolean
  seed: number
}

function readFootprints(f: MvtFeature, tx: number, ty: number, minSize: number, out: Footprint[]) {
  let current: Footprint | undefined
  for (const part of f.parts) {
    if (part.length < 6) continue
    const outer = ringArea(part) > 0
    const ring = simplify(
      part.map((v) => v * UNIT),
      minSize > 5 ? 0.6 : 0.22,
    )
    if (!outer) {
      if (current && -ringArea(ring) > 8) current.rings.push(ring)
      continue
    }
    current = undefined
    const area = ringArea(ring)
    if (area < Math.max(8, minSize * minSize)) continue
    const box = orientedBox(ring)
    // Neighbouring tiles overlap by 16 units; every building belongs to one tile only.
    if (box.cx < 0 || box.cz < 0 || box.cx >= TILE_M || box.cz >= TILE_M) continue
    const clipped = part.some((v) => v <= -16 || v >= 4112)
    const seed = hash2(tx * 4096 + Math.round(box.cx / UNIT), ty * 4096 + Math.round(box.cz / UNIT))
    const height = clamp(Number(f.tags.render_height) || 6 + seed * 3, 2.5, 180)
    current = {
      rings: [ring],
      box,
      area,
      size: Math.sqrt(area),
      height,
      kind: String(f.tags.class ?? ''),
      clipped,
      seed,
    }
    out.push(current)
  }
}

function extrude(m: Mesh, b: Footprint) {
  const { rings, box, area, kind, seed } = b
  let h = b.height
  const { cx, cz, ux, uz, long, short } = box
  const at = (a: number, s: number, y: number) => [cx + ux * a - uz * s, y, cz + uz * a + ux * s]
  const fill = area / (4 * long * short)
  const windows = !/roof|greenhouse|storage|chimney|covered/.test(kind) && area > 28
  const sacred = kind === 'place_of_worship' || kind === 'tower'
  const plain = rings.length === 1 && !b.clipped
  const walls = (top: number) => {
    for (const r of rings) m.walls(r, top, windows && !(sacred && area < 120))
  }

  if (sacred && plain && area < 170 && h > 18 && fill > 0.7) {
    const eaves = h * 0.6
    walls(eaves)
    const o = 0.5
    for (const [a0, s0, a1, s1] of [
      [-1, -1, 1, -1],
      [1, -1, 1, 1],
      [1, 1, -1, 1],
      [-1, 1, -1, -1],
    ])
      m.face(
        ...at(a0 * (long + o), s0 * (short + o), eaves),
        ...at(a1 * (long + o), s1 * (short + o), eaves),
        ...at(0, 0, h * 1.04),
      )
    return
  }
  const pitched =
    !b.clipped &&
    !/roof|greenhouse|storage|chimney|skyscraper|construction/.test(kind) &&
    h > 3.5 &&
    short > 1.6 &&
    h < 34 &&
    (sacred || (area < 40 ? seed < 0.5 : area < 1100 && seed < 0.93))
  // Storeys end below the eaves so that windows are never cut.
  const storeys = (y: number) => {
    const n = Math.round((y - 0.5) / 2.9)
    return n > 0 ? n * 2.9 + 0.5 : y
  }
  if (pitched && plain && fill > 0.86 && short < 11) {
    const slope = sacred ? 1.1 : 0.5 + 0.35 * hash2(seed * 1e6, 3)
    const rise = Math.min(short * slope, h * 0.55)
    const eaves = Math.max(2.3, storeys(h - rise))
    h = eaves + rise
    const o = area < 40 ? 0.25 : 0.7
    const low = eaves - (o * rise) / short
    const hip = !sacred && long < short * 1.9 ? (seed * 7) % 1 < 0.35 : (seed * 7) % 1 < 0.2
    walls(eaves)
    const s = short + o
    const e = long + o
    if (hip) {
      const r = Math.max(0.05, long - short)
      const top = at(-r, 0, h)
      const end = at(r, 0, h)
      m.face(...at(-e, -s, low), ...at(e, -s, low), ...end, ...top)
      m.face(...at(e, s, low), ...at(-e, s, low), ...top, ...end)
      m.face(...at(e, -s, low), ...at(e, s, low), ...end)
      m.face(...at(-e, s, low), ...at(-e, -s, low), ...top)
      return
    }
    m.face(...at(-e, -s, low), ...at(e, -s, low), ...at(e, 0, h), ...at(-e, 0, h))
    m.face(...at(e, s, low), ...at(-e, s, low), ...at(-e, 0, h), ...at(e, 0, h))
    for (const side of [-1, 1]) {
      const a = m.count
      const cells = short > 3 ? 0.5 : 0
      for (const [q, y, u] of [
        [-short, eaves, 0],
        [short, eaves, 2 * cells],
        [0, h, cells],
      ]) {
        const p = at(side * long, q, y)
        m.vertex(p[0], p[1], p[2], ux * side, uz * side, u)
      }
      m.triangle(a, a + 1, a + 2)
    }
    return
  }
  if (pitched) {
    // Hip or mansard roof with a flat crown for everything that is not a rectangle.
    for (const d of [Math.min(short * 0.72, 5.5), Math.min(short * 0.4, 3), 1.2]) {
      const inner = rings.map((r) => inset(r, d))
      const outer = rings.map((r) => inset(r, -0.45))
      if (inner.some((r) => !r) || outer.some((r) => !r) || ringArea(inner[0]!) < 1) continue
      const rise = Math.min(d * 0.75, h * 0.4)
      const eaves = Math.max(2.3, storeys(h - rise))
      const low = eaves - 0.3
      walls(eaves)
      for (let k = 0; k < rings.length; k++) {
        const o = outer[k]!
        const i = inner[k]!
        const n = o.length
        for (let j = 0; j < n; j += 2) {
          const q = (j + 2) % n
          const crown = eaves + rise
          m.face(o[j], low, o[j + 1], o[q], low, o[q + 1], i[q], crown, i[q + 1], i[j], crown, i[j + 1])
        }
      }
      m.flat(inner as number[][], eaves + rise)
      return
    }
  }
  if (h > 6) h = storeys(h) + 0.6
  walls(h)
  m.flat(rings, h)
}

function buildingColors(
  b: Footprint,
  photo: Photo | null,
  alpine: boolean,
  out: Float32Array,
  at: number,
) {
  const { cx, cz, ux, uz, long, short } = b.box
  const c = [0, 0, 0]
  const sum = [0, 0, 0]
  let n = 0
  if (photo)
    for (const [a, s] of [
      [-0.5, -0.4],
      [0.5, -0.4],
      [0, 0],
      [-0.5, 0.4],
      [0.5, 0.4],
    ]) {
      const x = cx + ux * a * long - uz * s * short
      const z = cz + uz * a * long + ux * s * short
      if (!samplePhoto(photo, x, z, photo.size > 600 && b.size > 9 ? 1 : 0, c)) continue
      for (let i = 0; i < 3; i++) sum[i] += c[i]
      n++
    }
  const pick = hash2(b.seed * 1e7, 1)
  let roof = ROOFS[Math.floor(pick * ROOFS.length)]
  if (n) {
    roof = sum.map((v) => v / n)
    // Trees leaning over the footprint: not a roof colour.
    if (roof[1] > roof[0] * 1.06 && roof[1] > roof[2] * 1.1)
      roof = roof.map((v, i) => (v + ROOFS[2][i]) / 2)
    // The picture has bluish shadows; roofs are lit by our own sun.
    const l = roof[0] * 0.3 + roof[1] * 0.6 + roof[2] * 0.1 || 1
    const lift = l < 95 ? (95 + l) / (2 * l) : 1
    const blue = clamp((roof[2] - roof[0]) / 30 + 0.35, 0, 1)
    roof = [1.05, 0.99, 0.94].map((tone, i) => {
      const warm = roof[i] + (l * tone - roof[i]) * blue
      return (l + (warm - l) * 1.25) * lift
    })
  } else if (b.size > 22) roof = [128, 126, 122]
  out[at] = pack(roof[0], roof[1], roof[2])
  const wood = b.size < 17 && b.height < 13 && pick < (alpine ? 0.34 : 0.05)
  const set = wood ? TIMBER : PLASTER
  let wall = set[Math.floor(hash2(b.seed * 1e7, 2) * set.length)]
  if (b.kind === 'skyscraper' || (b.size > 32 && b.height > 9 && pick < 0.6))
    wall = [166 + pick * 50, 165 + pick * 48, 160 + pick * 46]
  if (b.kind === 'greenhouse') wall = [190, 205, 205]
  const tone = 0.9 + 0.16 * hash2(b.seed * 1e7, 4)
  out[at + 1] = pack(wall[0] * tone, wall[1] * tone, wall[2] * tone) * (wood && b.size > 7 ? -1 : 1)
}

// --- Forests ----------------------------------------------------------------

/** Even-odd scanline fill of a polygon given in metres. */
function fillMask(mask: Uint8Array, parts: readonly number[][], scale: number, value: number) {
  let y0 = Infinity
  let y1 = -Infinity
  for (const p of parts)
    for (let i = 1; i < p.length; i += 2) {
      y0 = Math.min(y0, p[i])
      y1 = Math.max(y1, p[i])
    }
  const xs: number[] = []
  for (
    let j = Math.max(0, Math.floor(y0 * scale));
    j <= Math.min(MASK - 1, Math.floor(y1 * scale));
    j++
  ) {
    const y = (j + 0.5) / scale
    xs.length = 0
    for (const p of parts)
      for (let i = 0, k = p.length - 2; i < p.length; k = i, i += 2)
        if (p[i + 1] > y !== p[k + 1] > y)
          xs.push(p[i] + ((y - p[i + 1]) / (p[k + 1] - p[i + 1])) * (p[k] - p[i]))
    if (xs.length > 2) xs.sort((a, b) => a - b)
    else if (xs[0] > xs[1]) xs.reverse()
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const a = clamp(Math.round(xs[i] * scale), 0, MASK)
      const b = clamp(Math.round(xs[i + 1] * scale), 0, MASK)
      mask.fill(value, j * MASK + a, j * MASK + b)
    }
  }
}
function strokeMask(mask: Uint8Array, p: readonly number[], radius: number, value: number) {
  const s = UNIT / MASK_M
  const r = radius / MASK_M
  for (let i = 0; i + 3 < p.length; i += 2) {
    const ax = p[i] * s,
      ay = p[i + 1] * s,
      bx = p[i + 2] * s,
      by = p[i + 3] * s
    const n = Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(1, r)) || 1
    for (let k = 0; k <= n; k++) {
      const x = ax + ((bx - ax) * k) / n
      const y = ay + ((by - ay) * k) / n
      for (let v = Math.max(0, Math.round(y - r)); v <= Math.min(MASK - 1, y + r); v++)
        for (let u = Math.max(0, Math.round(x - r)); u <= Math.min(MASK - 1, x + r); u++)
          mask[v * MASK + u] = value
    }
  }
}

/** Metres to the nearest runway centre line, extended by 300 m at both ends, minus half its width. */
function runwayDistance(near: typeof runways, x: number, z: number) {
  let best = Infinity
  for (const r of near) {
    const dx = (r.end[0] - r.start[0]) / r.length
    const dz = (r.end[1] - r.start[1]) / r.length
    const t = clamp((x - r.start[0]) * dx + (z - r.start[1]) * dz, -300, r.length + 300)
    best = Math.min(best, Math.hypot(x - r.start[0] - dx * t, z - r.start[1] - dz * t) - r.width / 2)
  }
  return best
}

const OPEN = 0
const FOREST = 1
const LOOSE = 2
const SCRUB = 3
const BLOCKED = 9

const ROADS: Record<string, number> = {
  primary: 6,
  secondary: 5,
  tertiary: 4.5,
  minor: 3.5,
  track: 2.5,
  rail: 5,
  motorway: 14,
  trunk: 9,
}

export function buildTile(bytes: Uint8Array, q: TileRequest, photo: Photo | null): TileResult {
  const roads = q.spacing > 0
  const layers = decodeTile(
    bytes,
    roads ? ['building', 'landcover', 'landcover_pt', 'transportation', 'water'] : ['building'],
    (layer: string, tags: Record<string, Tag>) =>
      layer === 'landcover'
        ? tags.class === 'wood'
        : layer === 'landcover_pt'
          ? tags.class === 'tree'
          : layer === 'transportation'
            ? String(tags.class) in ROADS && tags.brunnel !== 'tunnel'
            : true,
  )
  const features = (name: string) => layers.find((l) => l.name === name)?.features ?? []
  const [ox, oz] = tileOrigin(TILE_Z, q.x, q.y)
  const near = runways.filter(
    (r) =>
      Math.hypot(
        (r.start[0] + r.end[0]) / 2 - ox - TILE_M / 2,
        (r.start[1] + r.end[1]) / 2 - oz - TILE_M / 2,
      ) <
      r.length / 2 + TILE_M + 600,
  )

  // Buildings by quadrant, largest first
  let list: Footprint[] = []
  for (const f of features('building')) readFootprints(f, q.x, q.y, q.minSize, list)
  if (near.length)
    list = list.filter((b) => runwayDistance(near, ox + b.box.cx, oz + b.box.cz) > 20 + b.box.long)
  const quarter = (x: number, z: number) => (x >= TILE_M / 2 ? 1 : 0) + (z >= TILE_M / 2 ? 2 : 0)
  list.sort((a, b) => quarter(a.box.cx, a.box.cz) - quarter(b.box.cx, b.box.cz) || b.size - a.size)
  list.length = Math.min(list.length, 65535)
  const mesh = new Mesh()
  const boxes = new Float32Array(list.length * 8)
  const colors = new Float32Array(list.length * 2)
  const indexEnd = new Uint32Array(256)
  const indexStart = [0, 0, 0, 0]
  let quadrantNow = -1
  const alpine = oz > -17000
  list.forEach((b, i) => {
    mesh.id = i
    const at = quarter(b.box.cx, b.box.cz)
    while (quadrantNow < at)
      indexEnd.fill((indexStart[++quadrantNow] = mesh.indexCount), quadrantNow * 64)
    extrude(mesh, b)
    const { cx, cz, ux, uz, long, short } = b.box
    boxes.set([cx, cz, ux * long, uz * long, -uz * short, ux * short, b.size, 0], i * 8)
    buildingColors(b, photo, alpine, colors, i * 2)
    for (let s = Math.min(63, Math.floor(b.size)); s >= 0; s--) indexEnd[at * 64 + s] = mesh.indexCount
  })

  const trees = q.spacing > 0 ? plantTrees() : null
  return {
    id: q.id,
    vertices: new Uint8Array(mesh.buffer.slice(0, mesh.count * VERTEX_BYTES)),
    indices: mesh.index.slice(0, mesh.indexCount),
    indexStart,
    indexEnd,
    boxes,
    colors,
    trees: trees?.data ?? new Uint8Array(0),
    quadrants: trees?.quadrants ?? [0, 0, 0, 0, 0],
    cellTrees: trees?.cellTrees ?? new Uint32Array(0),
    cellStart: trees?.cellStart ?? new Uint32Array(CELLS * CELLS + 1),
  }

  function plantTrees() {
    const mask = new Uint8Array(MASK * MASK)
    for (const f of features('landcover')) {
      const kind =
        f.tags.subclass === 'loose_forest' ? LOOSE : f.tags.subclass === 'scrub' ? SCRUB : FOREST
      fillMask(mask, f.parts, MASK / 4096, kind)
    }
    for (const f of features('transportation'))
      for (const p of f.parts) strokeMask(mask, p, ROADS[String(f.tags.class)], BLOCKED)
    for (const f of features('water')) fillMask(mask, f.parts, MASK / 4096, BLOCKED)
    for (const b of list) fillMask(mask, b.rings, 1 / MASK_M, BLOCKED)

    // x, z, height, bias, colour per tree
    const t: number[] = []
    const c = [0, 0, 0]
    const add = (x: number, z: number, height: number, bias: number) => {
      if (near.length && runwayDistance(near, ox + x, oz + z) < 150) return
      if (!photo || !samplePhoto(photo, x, z, 1, c)) {
        c[0] = 58
        c[1] = 74
        c[2] = 46
      }
      // Street or roof under the crown: fall back to a leaf colour.
      const green = clamp((c[1] - Math.max(c[0], c[2] + 6)) / 12, 0, 1)
      c[0] += (68 - c[0]) * (1 - green) * 0.75
      c[1] += (86 - c[1]) * (1 - green) * 0.75
      c[2] += (50 - c[2]) * (1 - green) * 0.75
      // Yellowish and bright crowns are broadleaf trees, bluish dark ones conifers.
      const warm = clamp((c[1] - c[2] - 12) / 30, -0.5, 0.5) + clamp((c[1] - 75) / 90, -0.4, 0.4)
      t.push(x, z, height, clamp(bias + warm * 0.4, 0, 1), c[0], c[1], c[2])
    }
    const step = q.spacing
    const gx = Math.floor(ox / step)
    const gz = Math.floor(oz / step)
    const n = Math.ceil(TILE_M / step) + 1
    for (let j = 0; j <= n; j++)
      for (let i = 0; i <= n; i++) {
        const r = hash2(gx + i, gz + j)
        const x = (gx + i + 0.1 + 0.8 * r) * step - ox
        const z = (gz + j + 0.1 + 0.8 * hash2(gz + j, gx + i + 77)) * step - oz
        if (x < 0 || z < 0 || x >= TILE_M || z >= TILE_M) continue
        const m = mask[Math.floor(z / MASK_M) * MASK + Math.floor(x / MASK_M)]
        if (m === OPEN || m === BLOCKED) continue
        const d = hash2(gx + i + 9000, gz + j)
        if (m === LOOSE && d > 0.45) continue
        // Stands of similar trees
        const stand = hash2(Math.floor((ox + x) / 130 + r), Math.floor((oz + z) / 130 + r))
        const height = m === SCRUB ? 2.5 + 3 * d : m === LOOSE ? 10 + 12 * d : 16 + 9 * d + 7 * stand
        add(x, z, height, m === SCRUB ? 0.75 : 0.2 + 0.6 * stand)
      }
    for (const f of features('landcover_pt')) {
      const x = f.parts[0][0] * UNIT
      const z = f.parts[0][1] * UNIT
      if (x < 0 || z < 0 || x >= TILE_M || z >= TILE_M) continue
      const h = hash2(Math.round((ox + x) * 2), Math.round((oz + z) * 2))
      // Thin out on weak devices together with the forest.
      if (h > 12 / step) continue
      add(x, z, 6 + 10 * hash2(h * 1e6, 5) ** 1.4, 0.72 + 0.2 * h)
    }

    const count = t.length / 7
    const quadrant = (i: number) => quarter(t[i * 7], t[i * 7 + 1])
    const key = new Float64Array(count)
    for (let i = 0; i < count; i++) key[i] = quadrant(i) + hash2(i, 4711)
    const order = Uint32Array.from({ length: count }, (_, i) => i).sort((a, b) => key[a] - key[b])
    const quadrants = [0, 0, 0, 0, 0]
    for (let i = 0; i < count; i++) quadrants[quadrant(i) + 1]++
    for (let i = 0; i < 4; i++) quadrants[i + 1] += quadrants[i]
    const data = new Uint8Array(count * TREE_BYTES)
    const u16 = new Uint16Array(data.buffer)
    const cellStart = new Uint32Array(CELLS * CELLS + 1)
    const cell = new Uint16Array(count)
    const scale = 65535 / (TILE_M + 2 * PAD)
    for (let k = 0; k < count; k++) {
      const i = order[k] * 7
      const o = k * TREE_BYTES
      const qd = quadrant(order[k])
      u16[o / 2] = Math.round((t[i] + PAD) * scale)
      u16[o / 2 + 1] = Math.round((t[i + 1] + PAD) * scale)
      data[o + 4] = clamp(Math.round(t[i + 2] * 6), 1, 255)
      data[o + 5] = hash2(k, 5) * 256
      data[o + 6] = t[i + 3] * 255
      data[o + 7] = ((k - quadrants[qd]) / Math.max(1, quadrants[qd + 1] - quadrants[qd])) * 255
      data[o + 8] = t[i + 4]
      data[o + 9] = t[i + 5]
      data[o + 10] = t[i + 6]
      data[o + 11] = hash2(k, 6) * 256
      cell[k] = Math.floor((t[i + 1] / TILE_M) * CELLS) * CELLS + Math.floor((t[i] / TILE_M) * CELLS)
      cellStart[cell[k] + 1]++
    }
    for (let i = 0; i < CELLS * CELLS; i++) cellStart[i + 1] += cellStart[i]
    const fill = cellStart.slice()
    const cellTrees = new Uint32Array(count)
    for (let k = 0; k < count; k++) cellTrees[fill[cell[k]]++] = k
    return { data, quadrants, cellTrees, cellStart }
  }
}

// --- Worker plumbing --------------------------------------------------------

const VECTOR = 'https://vectortiles0.geo.admin.ch/tiles/ch.swisstopo.base.vt/v1.0.0/'
const IMAGE = 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/'

/** Mosaic of the aerial image; null when the browser or the network cannot deliver it. */
async function loadPhoto(q: TileRequest, signal: AbortSignal): Promise<Photo | null> {
  if (typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') return null
  const n = 2 ** (q.imageZ - TILE_Z)
  const size = 256 * n
  try {
    const ctx = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true })
    if (!ctx) return null
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, size, size)
    let good = 0
    await Promise.all(
      Array.from({ length: n * n }, async (_, k) => {
        const i = k % n
        const j = (k - i) / n
        try {
          const r = await fetch(`${IMAGE}${q.imageZ}/${q.x * n + i}/${q.y * n + j}.jpeg`, { signal })
          if (!r.ok) return
          const bitmap = await createImageBitmap(await r.blob())
          ctx.drawImage(bitmap, i * 256, j * 256)
          bitmap.close()
          good++
        } catch {
          // A missing image only costs colour.
        }
      }),
    )
    return good ? { size, data: ctx.getImageData(0, 0, size, size).data } : null
  } catch {
    return null
  }
}

interface Scope {
  onmessage: ((e: MessageEvent<WorkerMessage>) => void) | null
  postMessage(message: WorkerReply, transfer?: Transferable[]): void
}
if (typeof document === 'undefined' && 'WorkerGlobalScope' in globalThis) {
  const scope = globalThis as unknown as Scope
  const running = new Map<number, AbortController>()
  scope.onmessage = async ({ data: q }) => {
    if ('cancel' in q) {
      running.get(q.cancel)?.abort()
      return
    }
    const abort = new AbortController()
    running.set(q.id, abort)
    try {
      const picture = loadPhoto(q, abort.signal)
      const response = await fetch(`${VECTOR}${TILE_Z}/${q.x}/${q.y}.pbf`, { signal: abort.signal })
      const bytes = response.ok ? new Uint8Array(await response.arrayBuffer()) : null
      // Colours are worth a short wait, not an empty landscape.
      const photo = bytes
        ? await Promise.race([picture, new Promise<null>((r) => setTimeout(r, 5000, null))])
        : null
      if (abort.signal.aborted) throw 0
      // Abroad there are no tiles; that is final, everything else is worth a retry.
      if (response.status === 403 || response.status === 404 || response.status === 204)
        scope.postMessage({ id: q.id, missing: true })
      else if (!bytes) throw 0
      else {
        const r = buildTile(bytes, q, photo)
        const parts = [
          r.vertices,
          r.indices,
          r.indexEnd,
          r.boxes,
          r.colors,
          r.trees,
          r.cellTrees,
          r.cellStart,
        ]
        scope.postMessage(
          r,
          parts.map((p) => p.buffer),
        )
      }
    } catch {
      scope.postMessage({ id: q.id, missing: false })
    } finally {
      running.delete(q.id)
    }
  }
}
