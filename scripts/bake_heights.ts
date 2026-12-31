// Encoding stage of the elevation bake: node scripts/bake_heights.ts WORK_DIR
// Reads the rasters of bake_heights.py and writes public/h. Workers handle one root tile each.
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { constants, deflateRawSync, inflateRawSync } from 'node:zlib'
import * as codec from '../src/world/height-codec.ts'

const W = 16385
const S = 257
const UNIT = 64
const FINAL = join(fileURLToPath(import.meta.url), '../../public/h')
const OUT = FINAL + '.tmp'
const work = process.argv[2] ?? workerData.work
/** Smallest rms residual in metres that justifies a z12 file. */
const KEEP = 1.6
// Per parent level 8..12: finest and coarsest quantiser (1/16 m) and relief shift.
const RELIEF: codec.Relief[] = [
  { fine: 8, coarse: 32, shift: 6 },
  { fine: 6, coarse: 24, shift: 6 },
  { fine: 5, coarse: 20, shift: 5 },
  { fine: 6, coarse: 26, shift: 5 },
  { fine: 8, coarse: 46, shift: 4 },
]

function pack(b: Uint8Array) {
  const all = [constants.Z_DEFAULT_STRATEGY, constants.Z_FILTERED, constants.Z_HUFFMAN_ONLY].map(
    (strategy) => deflateRawSync(b, { level: 9, memLevel: 9, strategy }),
  )
  return all.reduce((a, c) => (c.length < a.length ? c : a))
}

function writeFixes(list: [number, number][]) {
  const n = list.length
  const b = new Uint8Array(2 + 6 * n)
  b[0] = n & 255
  b[1] = n >> 8
  let last = 0
  list.forEach(([i, h], k) => {
    const d = i - last
    last = i
    for (let p = 0; p < 3; p++) {
      b[2 + p * n + k] = d >> (8 * p)
      b[2 + (3 + p) * n + k] = h >> (8 * p)
    }
  })
  return b
}

function window<T extends Float32Array | Int16Array>(
  name: string,
  make: (b: ArrayBuffer) => T,
  bytes: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
) {
  const out = make(new ArrayBuffer(w * h * bytes))
  const raw = new Uint8Array(out.buffer)
  const fd = openSync(join(work, name), 'r')
  for (let y = 0; y < h; y++) readSync(fd, raw, y * w * bytes, w * bytes, ((y0 + y) * W + x0) * bytes)
  closeSync(fd)
  return out
}

function loadFixes() {
  const b = readFileSync(join(work, 'fixes.u32'))
  return new Uint32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))
}

function encodeRoot() {
  const w = 513
  const n = w * 385
  const fixed = new Set(loadFixes())
  const q = UNIT
  const low = new Uint8Array(n)
  const high = new Uint8Array(n)
  const k = new Int32Array(n)
  const list: [number, number][] = []
  for (let y = 0; y < 385; y++) {
    const row = window('heights.f32', (b) => new Float32Array(b), 4, 0, y * 32, W, 1)
    const shore = window('shore.i16', (b) => new Int16Array(b), 2, 0, y * 32, W, 1)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      const h = Math.round(row[x * 32] * UNIT)
      const west = x ? k[i - 1] : i ? k[i - w] : 0
      const north = y ? k[i - w] : west
      const nw = x && y ? k[i - w - 1] : north
      const p = codec.med(west, north, nw)
      k[i] = Math.round(h / q)
      const r = codec.zigzag(k[i] - p)
      low[i] = r
      high[i] = r >> 8
      if ((shore[x * 32] > 0 || fixed.has((y * W + x) * 32)) && k[i] * q !== h) list.push([i, h])
    }
  }
  const file = pack(Buffer.concat([new Uint8Array([q, 0]), writeFixes(list), low, high]))
  writeFileSync(join(OUT, 'root.bin'), file)
  console.log('root.bin', file.length, 'exact samples', list.length)
}

function runWorker() {
  const [rx, ry] = workerData.root as [number, number]
  const N = 4097
  const x0 = rx * 4096
  const y0 = ry * 4096
  const heights = window('heights.f32', (b) => new Float32Array(b), 4, x0, y0, N, N)
  const shores = window('shore.i16', (b) => new Int16Array(b), 2, x0, y0, N, N)
  const fixed = new Uint8Array(N * N)
  for (const i of loadFixes()) {
    const x = (i % W) - x0
    const y = Math.floor(i / W) - y0
    if (x >= 0 && y >= 0 && x < N && y < N) fixed[y * N + x] = 1
  }

  // Phase 1: how much would each z12 file add to plain interpolation?
  const rms = new Float32Array(256)
  for (let t = 0; t < 256; t++) {
    const o = (t >> 4) * 256 * N + (t & 15) * 256
    let sum = 0
    for (let y = 0; y < 256; y++) {
      for (let x = 0; x < 256; x++) {
        const i = o + y * N + x
        const a = y & 1 ? N : 0
        const b = x & 1
        const e =
          heights[i] -
          (heights[i - a - b] + heights[i - a + b] + heights[i + a - b] + heights[i + a + b]) / 4
        sum += e * e
      }
    }
    rms[t] = Math.sqrt(sum / 49152)
  }
  parentPort!.postMessage({ rms })
  parentPort!.once('message', (files: Uint8Array) => {
    const final = new Float32Array(N * N)
    const codes: [number, number, number, number][] = []
    const stats: { z: number; bytes: number; sum: number; max: number }[] = []

    function encode(level: number, tx: number, ty: number, parent: Float32Array): number {
      const z = level + 8
      const step = 16 >> level
      const span = 256 * step
      const fx = rx * 2 ** level + tx
      const fy = ry * 2 ** level + ty
      const has = (x: number, y: number) =>
        level < 4 || x < 0 || y < 0 || x >= 64 || y >= 48 || files[y * 64 + x] > 0
      const at = (i: number) => (ty * span + Math.floor(i / S) * step) * N + tx * span + (i % S) * step
      let grid: Float32Array
      if (!has(fx, fy)) grid = codec.predict(parent)
      else {
        const scale = codec.shoreScale(z) * 10
        let shore: Int8Array | null = new Int8Array(S * S)
        let near = false
        for (let i = 0; i < shore.length; i++) {
          const d = shores[at(i)]
          const v = Math.round(d / scale)
          shore[i] = d > 0 ? Math.max(1, Math.min(127, v)) : Math.min(-1, Math.max(-127, v))
          if (shore[i] > -127) near = true
        }
        if (!near) shore = null
        let flags = shore ? 1 : 0
        if (!has(fx, fy - 1)) flags |= 4
        if (!has(fx + 1, fy)) flags |= 8
        if (!has(fx, fy + 1)) flags |= 16
        if (!has(fx - 1, fy)) flags |= 32
        const g = new Int32Array(S * S)
        for (let y = 0; y < 129; y++)
          for (let x = 0; x < 129; x++) g[2 * (y * S + x)] = Math.round(parent[y * 129 + x] * UNIT)
        const fixes: [number, number][] = []
        for (let i = 0; i < g.length; i++) {
          const x = i % S
          const y = (i - x) / S
          if ((x | y) & 1 && fixed[at(i)]) fixes.push([i, Math.round(heights[at(i)] * UNIT)])
        }
        if (fixes.length) flags |= 2
        const exact = new Map(fixes)
        const low = new Uint8Array(codec.SAMPLES)
        const escapes: number[] = []
        let n = 0
        const p = RELIEF[level]
        codec.refine(g, shore, flags, p, (i, predicted, q) => {
          const fix = exact.get(i)
          if (fix !== undefined) {
            low[n++] = 0
            return fix
          }
          const d = Math.round(heights[at(i)] * UNIT) - predicted
          const k = Math.sign(d) * Math.floor(Math.abs(d) / q + (q > 2 ? 0.42 : 0.5))
          const r = codec.zigzag(k)
          if (r < 255) low[n++] = r
          else {
            if (r > 65535) throw Error('residual overflow')
            low[n++] = 255
            escapes.push(r & 255, r >> 8)
          }
          return predicted + k * q
        })
        const parts = [new Uint8Array([flags, p.fine, p.coarse, p.shift])]
        if (shore) {
          const b = new Uint8Array(S * S)
          for (let i = 0; i < b.length; i++) {
            const x = i % S
            const w = x ? shore[i - 1] : i ? shore[i - S] : 0
            const nn = i >= S ? shore[i - S] : w
            b[i] = shore[i] - codec.med(w, nn, x && i >= S ? shore[i - S - 1] : nn)
          }
          parts.push(b)
        }
        if (fixes.length) parts.push(writeFixes(fixes))
        parts.push(low, new Uint8Array(escapes))
        const raw = new Uint8Array(Buffer.concat(parts))
        grid = codec.decodeRefine(raw.buffer, parent).grid
        const file = pack(raw)
        const dir = join(OUT, `${z}/${(132 << level) + fx}`)
        mkdirSync(dir, { recursive: true })
        writeFileSync(join(dir, `${(89 << level) + fy}.bin`), file)
        let sum = 0
        let max = 0
        for (let i = 0; i < grid.length; i++) {
          const e = Math.abs(grid[i] - heights[at(i)])
          sum += e * e
          if (e > max) max = e
        }
        stats.push({ z, bytes: file.length, sum: sum / grid.length, max })
      }
      if (level === 4) {
        for (let i = 0; i < grid.length; i++) final[at(i)] = grid[i]
      } else {
        for (let c = 0; c < 4; c++) {
          const sub = new Float32Array(129 * 129)
          for (let y = 0; y < 129; y++)
            for (let x = 0; x < 129; x++)
              sub[y * 129 + x] = grid[(y + (c >> 1) * 128) * S + x + (c & 1) * 128]
          worst[level] = Math.max(
            worst[level],
            encode(level + 1, tx * 2 + (c & 1), ty * 2 + (c >> 1), sub),
          )
        }
      }
      // Deviation of the parent mesh from everything below it.
      let error = level < 4 ? worst[level] : 0
      if (level < 4) worst[level] = 0
      const cell = step * 2
      for (let y = 0; y < span + 1; y++) {
        const j = Math.min(127, Math.floor(y / cell))
        const v = y / cell - j
        for (let x = 0; x < span + 1; x++) {
          const i = Math.min(127, Math.floor(x / cell))
          const u = x / cell - i
          const k = j * 129 + i
          const a = parent[k] + (parent[k + 1] - parent[k]) * u
          const b = parent[k + 129] + (parent[k + 130] - parent[k + 129]) * u
          const e = Math.abs(a + (b - a) * v - final[(ty * span + y) * N + tx * span + x])
          if (e > error) error = e
        }
      }
      if (has(fx, fy)) codes.push([level, fx, fy, codec.errorCode(error)])
      return error
    }
    const worst = [0, 0, 0, 0, 0]
    const root = codec.decodeRoot(workerData.rootRaw)
    const parent = new Float32Array(129 * 129)
    for (let y = 0; y < 129; y++)
      for (let x = 0; x < 129; x++) parent[y * 129 + x] = root[(ry * 128 + y) * 513 + rx * 128 + x]
    encode(0, 0, 0, parent)
    parentPort!.postMessage({ codes, stats })
    parentPort!.close()
  })
}

async function main() {
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(OUT, { recursive: true })
  encodeRoot()
  const raw = inflateRawSync(readFileSync(join(OUT, 'root.bin')))
  const rootRaw = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)
  const cover = readFileSync(join(work, 'cover.u8'))
  const files = new Uint8Array(64 * 48)
  const index = new Uint8Array(1020 + 64 * 48)
  const start = [0, 12, 60, 252, 1020]
  type Stat = { z: number; bytes: number; sum: number; max: number }
  const stats: Stat[] = []
  const jobs = Array.from({ length: 12 }, (_, i) => [i % 4, Math.floor(i / 4)])
  const waiting: (() => void)[] = []
  let measured = 0
  // The second phase needs the file list of all root tiles, so everyone waits for the first one.
  const slots = { free: 5, queue: [] as (() => void)[] }
  const take = () =>
    slots.free > 0 ? (slots.free--, Promise.resolve()) : new Promise<void>((r) => slots.queue.push(r))
  const give = () => {
    const next = slots.queue.shift()
    if (next) next()
    else slots.free++
  }
  await Promise.all(
    jobs.map(async (root) => {
      await take()
      const start1 = () =>
        new Worker(fileURLToPath(import.meta.url), { workerData: { work, root, rootRaw } })
      let w = start1()
      const { rms } = await new Promise<{ rms: Float32Array }>((ok, bad) =>
        w.once('message', ok).once('error', bad),
      )
      await w.terminate()
      give()
      for (let t = 0; t < 256; t++) {
        const i = (root[1] * 16 + (t >> 4)) * 64 + root[0] * 16 + (t & 15)
        files[i] = cover[i] > 1 || (cover[i] === 1 && rms[t] > KEEP) ? 1 : 0
      }
      if (++measured === 12) waiting.forEach((f) => f())
      else await new Promise<void>((r) => waiting.push(r))
      await take()
      w = start1()
      await new Promise((ok, bad) => w.once('message', ok).once('error', bad))
      const done = new Promise<{ codes: number[][]; stats: Stat[] }>((ok, bad) =>
        w.once('message', ok).once('error', bad),
      )
      w.postMessage(files)
      const r = await done
      for (const [level, x, y, code] of r.codes) index[start[level] + y * (4 << level) + x] = code
      stats.push(...r.stats)
      give()
    }),
  )
  writeFileSync(join(OUT, 'index.bin'), pack(index))
  let total = statSync(join(OUT, 'root.bin')).size
  for (let z = 8; z <= 12; z++) {
    const s = stats.filter((v) => v.z === z)
    const b = s.map((v) => v.bytes).sort((a, c) => a - c)
    const sum = b.reduce((a, c) => a + c, 0)
    total += sum
    const rms = Math.sqrt(s.reduce((a, c) => a + c.sum, 0) / s.length)
    const max = Math.max(...s.map((v) => v.max))
    console.log(
      `z${z}: ${b.length} files, ${(sum / 1e6).toFixed(2)} MB, median ${b[b.length >> 1]}, max ${b.at(-1)}, rms ${rms.toFixed(2)} m, max ${max.toFixed(1)} m`,
    )
  }
  rmSync(FINAL, { recursive: true, force: true })
  renameSync(OUT, FINAL)
  console.log(`total ${(total / 1e6).toFixed(2)} MB`)
}

if (isMainThread) await main()
else runWorker()
