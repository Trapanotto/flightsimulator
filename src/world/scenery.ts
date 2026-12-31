// Buildings and trees around the camera, streamed from the swisstopo base map.
// The worker builds geometry; this side seats it on the ground, uploads and draws.
import type { FrameState, Ground, Quality } from '../core/contracts.ts'
import { tileOrigin, worldToTile } from '../core/geo.ts'
import { clamp, damp } from '../core/math.ts'
import { createProgram, type GL, type Program } from '../render/gl.ts'
import { buildingFS, buildingVS, treeFS, treeVS } from './scenery-shaders.ts'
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

const SPAN = TILE_M + 2 * PAD
const NEAR_BYTES = 20
const TREE_LINE = 2100
/** Per tier: tree spacing m, near mesh range m, near mesh limit, metres of range per metre of house, requests in flight. */
const TIERS = [
  { spacing: 16, near: 0, nearMax: 0, reach: 90, parallel: 1, seats: 500, chunk: 1 << 17 },
  { spacing: 13, near: 140, nearMax: 500, reach: 60, parallel: 2, seats: 700, chunk: 1 << 17 },
  { spacing: 9.5, near: 280, nearMax: 3000, reach: 260, parallel: 3, seats: 1500, chunk: 1 << 19 },
  { spacing: 7.5, near: 380, nearMax: 7000, reach: 520, parallel: 4, seats: 2500, chunk: 3 << 18 },
] as const

interface Tile {
  key: string
  x: number
  y: number
  ox: number
  oz: number
  detail: boolean
  data: TileResult
  /** Upload progress in bytes, then seating progress in objects. */
  uploaded: number
  seated: number
  level: number
  ready: boolean
  grow: number
  minY: number
  maxY: number
  houses: number
  treeCount: number
  table: Float32Array
  treeY: Uint16Array
  vao: WebGLVertexArrayObject
  treeVao: WebGLVertexArrayObject
  buffers: WebGLBuffer[]
  texture: WebGLTexture | null
  bytes: number
  distance: number
}
interface Pending {
  id: number
  key: string
  detail: boolean
  since: number
}

export class Scenery {
  readonly stats = {
    tiles: 0,
    loading: 0,
    draws: 0,
    triangles: 0,
    houses: 0,
    trees: 0,
    nearTrees: 0,
    bytes: 0,
  }
  private readonly gl: GL
  private readonly quality: Quality
  private readonly ground: Ground
  private readonly tier: (typeof TIERS)[number]
  private readonly worker: Worker
  private readonly house: Program
  private readonly farTree: Program
  private readonly nearTree: Program
  private readonly tiles = new Map<string, Tile>()
  private readonly pending = new Map<string, Pending>()
  /** Earliest time for the next attempt; Infinity = there is nothing. */
  private readonly retry = new Map<string, { at: number; wait: number }>()
  private readonly planes = new Float32Array(20)
  private readonly sorted: Tile[] = []
  private readonly mesh: { vertices: WebGLBuffer; indices: WebGLBuffer; ranges: [number, number][] }
  private readonly nearVao: WebGLVertexArrayObject
  private readonly nearBuffer: WebGLBuffer
  private readonly nearData: ArrayBuffer
  private readonly nearF32: Float32Array
  private readonly nearU32: Uint32Array
  private nearCount: [number, number] = [0, 0]
  private nearRange = 0
  private nearAt = [Infinity, 0, 0]
  private nearDirty = true
  private nextId = 1
  /** Failures in a row and the time until which nothing is requested. */
  private fails = 0
  private quietUntil = 0
  private tick = 0
  private pressure = 1
  private pressureTarget = 1

  constructor(gl: GL, quality: Quality, ground: Ground) {
    this.gl = gl
    this.quality = quality
    this.ground = ground
    this.tier = TIERS[quality.tier]
    const detail = quality.tier > 1 ? 1 : 0
    this.house = createProgram(gl, buildingVS, buildingFS)
    this.farTree = createProgram(gl, treeVS, treeFS, { DETAIL: detail })
    this.nearTree = createProgram(gl, treeVS, treeFS, { DETAIL: detail, NEAR: 1 })
    this.mesh = createTreeMeshes(gl)
    this.nearData = new ArrayBuffer(Math.max(1, this.tier.nearMax) * NEAR_BYTES)
    this.nearF32 = new Float32Array(this.nearData)
    this.nearU32 = new Uint32Array(this.nearData)
    this.nearBuffer = gl.createBuffer()!
    this.nearVao = this.treeArray()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.nearBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.nearData.byteLength, gl.DYNAMIC_DRAW)
    gl.bindVertexArray(null)
    this.worker = new Worker(new URL('./scenery.worker.ts', import.meta.url), { type: 'module' })
    this.worker.onmessage = (e: MessageEvent<WorkerReply>) => this.receive(e.data)
  }

  /** 0 = full range, 1 and 2 shorten the ranges smoothly. */
  setPressure(level: 0 | 1 | 2) {
    this.pressureTarget = [1, 0.7, 0.45][level]
  }

  update(frame: FrameState) {
    const [cx, cy, cz] = frame.camera.pos
    this.pressure += (this.pressureTarget - this.pressure) * damp(1.2, frame.dt)
    if (this.tick++ % 10 === 0) this.select(cx, cy, cz)
    for (const t of this.tiles.values())
      if (t.ready && t.grow < 1) t.grow = Math.min(1, t.grow + frame.dt / 1.4)
    this.work()
    const n = this.nearAt
    const moved = Math.hypot(cx - n[0], cy - n[1], cz - n[2])
    if (this.tier.nearMax && (moved > 24 || (this.nearDirty && this.tick % 20 === 0)))
      this.gather(cx, cy, cz)
  }

  // --- Streaming ------------------------------------------------------------

  private select(cx: number, cy: number, cz: number) {
    const { treeRange, buildingRange } = this.quality
    const range = Math.max(treeRange, buildingRange) * this.pressure
    const detailRange = Math.max(treeRange, buildingRange * 0.45) * this.pressure
    const ground = this.ground.heightAt(cx, cz)
    const up = Math.max(0, cy - ground - 100)
    const [fx, fy] = worldToTile(TILE_Z, cx, cz)
    const far = (x: number, y: number) => {
      const dx = Math.max(x - fx, fx - x - 1, 0) * TILE_M
      const dy = Math.max(y - fy, fy - y - 1, 0) * TILE_M
      return Math.hypot(dx, dy, up)
    }
    const now = performance.now()
    for (const t of this.tiles.values()) {
      t.distance = far(t.x, t.y)
      if (t.distance > range * 1.15 + 300) this.drop(t)
    }
    for (const p of this.pending.values()) {
      const [x, y] = p.key.split('/').map(Number)
      if (far(x, y) > range * 1.15 + 300 || now - p.since > 40000) {
        this.post({ cancel: p.id })
        this.pending.delete(p.key)
        this.retry.set(p.key, { at: now + 3000, wait: 3000 })
      }
    }
    let best = ''
    let bestDistance = Infinity
    let bestDetail = false
    if (now > this.quietUntil && this.pending.size < this.tier.parallel && this.building.length < 4) {
      const r = Math.ceil(range / TILE_M)
      for (let y = Math.floor(fy) - r; y <= fy + r; y++)
        for (let x = Math.floor(fx) - r; x <= fx + r; x++) {
          const d = far(x, y)
          if (d > range || d >= bestDistance) continue
          const key = x + '/' + y
          const have = this.tiles.get(key)
          const detail = d < detailRange
          if (have && (have.detail || !detail || !have.ready)) continue
          if (this.building.some((t) => t.key === key)) continue
          if (this.pending.has(key) || (this.retry.get(key)?.at ?? 0) > now) continue
          best = key
          bestDistance = d
          bestDetail = detail
        }
    }
    if (best) this.request(best, bestDetail, now)
    this.stats.loading = this.pending.size
    this.stats.tiles = this.tiles.size
  }

  private request(key: string, detail: boolean, now: number) {
    const { quality, tier } = this
    const [x, y] = key.split('/').map(Number)
    const id = this.nextId++
    this.pending.set(key, { id, key, detail, since: now })
    const small = detail ? (quality.tier > 1 ? 3 : 8) : (0.42 * quality.buildingRange) / tier.reach
    this.post({
      id,
      x,
      y,
      minSize: small,
      spacing: detail && quality.treeRange > 0 ? tier.spacing : 0,
      imageZ: Math.min(quality.maxImageZ, detail && quality.tier > 1 ? 16 : 15),
    } satisfies TileRequest)
  }

  private post(message: WorkerMessage) {
    this.worker.postMessage(message)
  }

  private receive(r: WorkerReply) {
    let entry: Pending | undefined
    for (const p of this.pending.values()) if (p.id === r.id) entry = p
    if (!entry) return
    const { key } = entry
    this.pending.delete(key)
    if ('missing' in r) {
      if (r.missing) this.fails = 0
      else this.quietUntil = performance.now() + Math.min(30000, 500 * 2 ** this.fails++)
      const wait = Math.min(60000, (this.retry.get(key)?.wait ?? 1500) * 2)
      this.retry.set(key, { at: r.missing ? Infinity : performance.now() + wait, wait })
      return
    }
    this.fails = 0
    this.retry.delete(key)
    this.create(key, entry.detail, r)
  }

  /** The tile being prepared; it replaces an existing coarser one only when finished. */
  private building: Tile[] = []

  private create(key: string, detail: boolean, data: TileResult) {
    const { gl } = this
    const [x, y] = key.split('/').map(Number)
    const [ox, oz] = tileOrigin(TILE_Z, x, y)
    const houses = data.boxes.length / 8
    const treeCount = data.trees.length / TREE_BYTES
    const buffers = [0, 1, 2, 3].map(() => gl.createBuffer()!)
    const vao = gl.createVertexArray()!
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers[0])
    gl.bufferData(gl.ARRAY_BUFFER, data.vertices.byteLength, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.enableVertexAttribArray(1)
    gl.enableVertexAttribArray(2)
    gl.vertexAttribIPointer(0, 4, gl.UNSIGNED_SHORT, VERTEX_BYTES, 0)
    gl.vertexAttribPointer(1, 2, gl.BYTE, true, VERTEX_BYTES, 8)
    gl.vertexAttribPointer(2, 1, gl.SHORT, false, VERTEX_BYTES, 10)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers[1])
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices.byteLength, gl.STATIC_DRAW)
    const treeVao = this.treeArray()
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers[2])
    gl.bufferData(gl.ARRAY_BUFFER, data.trees.byteLength, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers[3])
    gl.bufferData(gl.ARRAY_BUFFER, treeCount * 2, gl.STATIC_DRAW)
    gl.bindVertexArray(null)
    const rows = Math.ceil(houses / 256)
    let texture: WebGLTexture | null = null
    if (rows) {
      texture = gl.createTexture()
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 256, rows)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    }
    const bytes =
      data.vertices.byteLength +
      data.indices.byteLength +
      data.trees.byteLength +
      treeCount * 2 +
      rows * 4096
    this.stats.bytes += bytes
    this.building.push({
      key,
      x,
      y,
      ox,
      oz,
      detail,
      data,
      houses,
      treeCount,
      vao,
      treeVao,
      buffers,
      texture,
      bytes,
      uploaded: 0,
      seated: 0,
      level: -1,
      ready: false,
      grow: 0,
      minY: Infinity,
      maxY: -Infinity,
      table: new Float32Array(rows * 1024),
      treeY: new Uint16Array(treeCount),
      distance: 0,
    })
  }

  /** One bounded step per frame: an upload chunk or a batch of ground lookups. */
  private work() {
    const t = this.building[0]
    if (t) {
      const range = Math.max(this.quality.treeRange, this.quality.buildingRange)
      const [cx, , cz] = this.nearAt
      if (
        Number.isFinite(cx) &&
        Math.hypot(t.ox + TILE_M / 2 - cx, t.oz + TILE_M / 2 - cz) > range * 1.3 + 2 * TILE_M
      ) {
        this.building.shift()
        this.free(t)
        return
      }
      if (this.upload(t)) return
      if (t.data.vertices.length) {
        // On the GPU now; only the lookup tables stay in memory.
        t.data.vertices = new Uint8Array(0)
        t.data.indices = new Uint32Array(0)
        t.uploaded = Infinity
      }
      if (!t.seated) {
        const level = this.ground.levelAt(t.ox + TILE_M / 2, t.oz + TILE_M / 2)
        if (level < 0) {
          // No ground yet: let another tile go first.
          this.building.push(this.building.shift()!)
          return
        }
        t.level = level
      }
      if (this.seat(t)) return
      this.building.shift()
      const old = this.tiles.get(t.key)
      if (old) {
        t.grow = old.grow
        this.drop(old)
      }
      if (t.minY > t.maxY) t.minY = t.maxY = 0
      t.ready = true
      this.tiles.set(t.key, t)
      this.nearDirty = true
      return
    }
    // Finer elevation arrived: put everything back on the ground.
    for (const r of this.tiles.values()) {
      if (r.seated < 0) {
        if (!this.seat(r)) this.nearDirty = true
        return
      }
    }
    if (this.tick % 8) return
    for (const r of this.tiles.values()) {
      const level = this.ground.levelAt(r.ox + TILE_M / 2, r.oz + TILE_M / 2)
      if (level > r.level) {
        r.level = level
        r.seated = -1
        return
      }
    }
  }

  private upload(t: Tile): boolean {
    const { gl } = this
    let offset = t.uploaded
    if (offset === Infinity) return false
    const parts = [t.data.vertices, new Uint8Array(t.data.indices.buffer), t.data.trees]
    for (let i = 0; i < 3; i++) {
      const p = parts[i]
      if (offset < p.length) {
        const n = Math.min(this.tier.chunk, p.length - offset)
        // The index buffer goes through a neutral target, it belongs to the VAO.
        gl.bindVertexArray(i === 1 ? t.vao : null)
        const target = i === 1 ? gl.ELEMENT_ARRAY_BUFFER : gl.ARRAY_BUFFER
        gl.bindBuffer(target, t.buffers[i])
        gl.bufferSubData(target, offset, p, offset, n)
        gl.bindVertexArray(null)
        t.uploaded += n
        return true
      }
      offset -= p.length
    }
    return false
  }

  /** Looks up ground heights for the next batch; false when the tile is complete. */
  private seat(t: Tile): boolean {
    const { gl, ground } = this
    const { boxes, colors, trees } = t.data
    let i = Math.max(0, t.seated)
    let budget: number = this.tier.seats
    const end = t.houses + t.treeCount
    if (i < t.houses) {
      for (; i < t.houses && budget > 0; i++, budget -= 5) {
        const o = i * 8
        const x = t.ox + boxes[o]
        const z = t.oz + boxes[o + 1]
        const lx = boxes[o + 2],
          lz = boxes[o + 3],
          sx = boxes[o + 4],
          sz = boxes[o + 5]
        const h = ground.heightAt(x, z)
        const low = Math.min(
          h,
          ground.heightAt(x + lx + sx, z + lz + sz),
          ground.heightAt(x + lx - sx, z + lz - sz),
          ground.heightAt(x - lx + sx, z - lz + sz),
          ground.heightAt(x - lx - sx, z - lz - sz),
        )
        const drop = clamp(Math.round((h - low + 0.8) * 10), 0, 1023)
        t.table[i * 4] = h
        t.table[i * 4 + 1] = drop + 1024 * Math.min(4000, Math.ceil(boxes[o + 6]))
        t.table[i * 4 + 2] = colors[i * 2]
        t.table[i * 4 + 3] = colors[i * 2 + 1]
        t.minY = Math.min(t.minY, low)
        t.maxY = Math.max(t.maxY, h + 40)
      }
      if (i >= t.houses) {
        gl.activeTexture(gl.TEXTURE0)
        gl.bindTexture(gl.TEXTURE_2D, t.texture)
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, t.table.length / 1024, gl.RGBA, gl.FLOAT, t.table)
      }
    } else if (i < end) {
      const u16 = new Uint16Array(trees.buffer)
      const first = i - t.houses
      const last = Math.min(t.treeCount, first + budget)
      const q = SPAN / 65535
      for (let k = first; k < last; k++) {
        const o = k * TREE_BYTES
        const x = t.ox - PAD + u16[o / 2] * q
        const z = t.oz - PAD + u16[o / 2 + 1] * q
        const h = ground.heightAt(x, z)
        const spread = trees[o + 11] / 255
        // Beech and maple in the valleys, spruce and larch above.
        const leafy = trees[o + 6] / 255 > 0.42 + clamp((h - 450) / 1300, 0, 1) * 0.7 + spread * 0.12
        const none = h > TREE_LINE - 260 * spread * spread || h < 1 || ground.waterAt(x, z)
        t.treeY[k] = none ? 0 : Math.floor(clamp(h, 1, 4000) * 8) * 2 + (leafy ? 1 : 0)
        if (!none) {
          t.minY = Math.min(t.minY, h)
          t.maxY = Math.max(t.maxY, h + 35)
        }
      }
      gl.bindVertexArray(null)
      gl.bindBuffer(gl.ARRAY_BUFFER, t.buffers[3])
      gl.bufferSubData(gl.ARRAY_BUFFER, first * 2, t.treeY, first, last - first)
      i = t.houses + last
    }
    t.seated = i
    return i < end
  }

  private drop(t: Tile) {
    this.tiles.delete(t.key)
    this.nearDirty = true
    this.free(t)
  }
  private free(t: Tile) {
    const { gl } = this
    for (const b of t.buffers) gl.deleteBuffer(b)
    gl.deleteVertexArray(t.vao)
    gl.deleteVertexArray(t.treeVao)
    gl.deleteTexture(t.texture)
    this.stats.bytes -= t.bytes
  }

  // --- Trees around the camera ----------------------------------------------

  /** Copies the trees within the near range into one buffer: conifers from the front, broadleaf from the back. */
  private gather(cx: number, cy: number, cz: number) {
    const { nearF32: f, nearU32: u, tier } = this
    this.nearAt[0] = cx
    this.nearAt[1] = cy
    this.nearAt[2] = cz
    this.nearDirty = false
    const max = tier.nearMax
    const cell = TILE_M / CELLS
    let range = tier.near * this.pressure
    let front = 0
    let back = max
    for (let attempt = 0; attempt < 4; attempt++) {
      front = 0
      back = max
      let full = false
      const reach = range + 26
      for (const t of this.tiles.values()) {
        if (full || !t.treeCount) continue
        const lx = cx - t.ox
        const lz = cz - t.oz
        const x0 = Math.max(0, Math.floor((lx - reach) / cell)),
          x1 = Math.min(CELLS - 1, Math.floor((lx + reach) / cell))
        const z0 = Math.max(0, Math.floor((lz - reach) / cell)),
          z1 = Math.min(CELLS - 1, Math.floor((lz + reach) / cell))
        if (x1 < x0 || z1 < z0) continue
        const { cellStart, cellTrees, trees } = t.data
        const u16 = new Uint16Array(trees.buffer)
        const u32 = new Uint32Array(trees.buffer)
        const q = SPAN / 65535
        for (let z = z0; z <= z1 && !full; z++)
          for (let x = x0; x <= x1 && !full; x++) {
            const c = z * CELLS + x
            for (let i = cellStart[c]; i < cellStart[c + 1]; i++) {
              const k = cellTrees[i]
              const y = t.treeY[k]
              if (!y) continue
              const px = u16[k * 6] * q - PAD - lx
              const pz = u16[k * 6 + 1] * q - PAD - lz
              const py = y / 16 - cy
              if (px * px + pz * pz + py * py > reach * reach) continue
              if (front >= back) {
                full = true
                break
              }
              const o = (y & 1 ? --back : front++) * 5
              f[o] = px
              f[o + 1] = pz
              f[o + 2] = y
              u[o + 3] = u32[k * 3 + 1]
              u[o + 4] = u32[k * 3 + 2]
            }
          }
      }
      if (!full) break
      range *= 0.8
    }
    this.nearRange = range
    this.nearCount = [front, max - back]
    this.stats.nearTrees = front + max - back
    const { gl } = this
    gl.bindVertexArray(null)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.nearBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.nearData.byteLength, gl.DYNAMIC_DRAW)
    if (front) gl.bufferSubData(gl.ARRAY_BUFFER, 0, f, 0, front * 5)
    if (back < max) gl.bufferSubData(gl.ARRAY_BUFFER, back * NEAR_BYTES, f, back * 5)
  }

  private treeArray() {
    const { gl } = this
    const vao = gl.createVertexArray()!
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.mesh.indices)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.mesh.vertices)
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0)
    for (let i = 0; i < 5; i++) {
      gl.enableVertexAttribArray(i)
      if (i) gl.vertexAttribDivisor(i, 1)
    }
    return vao
  }

  // --- Drawing --------------------------------------------------------------

  draw(frame: FrameState) {
    const { gl, stats, quality, tier, sorted } = this
    stats.draws = stats.triangles = stats.houses = stats.trees = 0
    if (!this.tiles.size) return
    const [cx, cy, cz] = frame.camera.pos
    frustum(this.planes, frame.viewProj)
    sorted.length = 0
    for (const t of this.tiles.values()) {
      const dy = Math.max(cy - t.maxY, t.minY - cy, 0)
      t.distance = Math.hypot(
        Math.max(t.ox - cx, cx - t.ox - TILE_M, 0),
        dy,
        Math.max(t.oz - cz, cz - t.oz - TILE_M, 0),
      )
      if (this.visible(t.ox - cx, t.minY - cy, t.oz - cz, TILE_M, t.maxY - t.minY)) sorted.push(t)
    }
    sorted.sort((a, b) => a.distance - b.distance)
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)

    const range = quality.buildingRange * this.pressure
    const reach = tier.reach * this.pressure
    if (range > 0 && this.house.ready()) {
      const p = this.house
      p.use()
      gl.uniform1i(p.u('uTable'), 0)
      gl.activeTexture(gl.TEXTURE0)
      for (const t of sorted) {
        if (!t.houses || t.distance > range) continue
        stats.houses += t.houses
        gl.bindTexture(gl.TEXTURE_2D, t.texture)
        gl.uniform4f(p.u('uOrigin'), t.ox - PAD - cx, -cy, t.oz - PAD - cz, SPAN)
        gl.uniform4f(p.u('uRange'), range, reach, ease(t.grow), 0)
        gl.bindVertexArray(t.vao)
        for (let k = 0; k < 4; k++) {
          const d = this.quadrant(t, k, cx, cy, cz)
          if (d > range) continue
          // Everything smaller has already sunk into the ground at this distance.
          const first = t.data.indexStart[k]
          const n = t.data.indexEnd[k * 64 + clamp(Math.floor(d / reach) - 1, 0, 63)] - first
          if (n <= 0) continue
          gl.drawElements(gl.TRIANGLES, n, gl.UNSIGNED_INT, first * 4)
          stats.draws++
          stats.triangles += n / 3
        }
      }
    }

    const treeRange = quality.treeRange * this.pressure
    if (treeRange > 0 && this.farTree.ready() && this.nearTree.ready()) {
      const { ranges } = this.mesh
      const near = this.nearCount
      const [nx, , nz] = this.nearAt
      if (near[0] + near[1]) {
        const p = this.nearTree
        p.use()
        gl.uniform4f(p.u('uOrigin'), nx - cx, -cy, nz - cz, 1)
        gl.uniform4f(p.u('uRange'), treeRange, this.nearRange, 1, 0)
        gl.bindVertexArray(this.nearVao)
        gl.bindBuffer(gl.ARRAY_BUFFER, this.nearBuffer)
        for (let k = 0; k < 2; k++) {
          if (!near[k]) continue
          const o = k ? (tier.nearMax - near[1]) * NEAR_BYTES : 0
          gl.vertexAttribPointer(1, 2, gl.FLOAT, false, NEAR_BYTES, o)
          gl.vertexAttribPointer(2, 1, gl.FLOAT, false, NEAR_BYTES, o + 8)
          gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, NEAR_BYTES, o + 12)
          gl.vertexAttribPointer(4, 4, gl.UNSIGNED_BYTE, true, NEAR_BYTES, o + 16)
          this.instanced(ranges[k], near[k])
        }
      }
      const p = this.farTree
      p.use()
      for (const t of sorted) {
        if (!t.treeCount || t.distance > treeRange) continue
        gl.uniform4f(p.u('uOrigin'), t.ox - PAD - cx, -cy, t.oz - PAD - cz, SPAN)
        gl.uniform4f(p.u('uRange'), treeRange, this.nearRange, ease(t.grow), 0)
        gl.bindVertexArray(t.treeVao)
        for (let k = 0; k < 4; k++) {
          const first = t.data.quadrants[k]
          const d = this.quadrant(t, k, cx, cy, cz)
          if (d > treeRange) continue
          const count = Math.ceil((t.data.quadrants[k + 1] - first) * clamp(1.31 - d / treeRange, 0, 1))
          if (!count) continue
          gl.bindBuffer(gl.ARRAY_BUFFER, t.buffers[2])
          const o = first * TREE_BYTES
          gl.vertexAttribPointer(1, 2, gl.UNSIGNED_SHORT, true, TREE_BYTES, o)
          gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, TREE_BYTES, o + 4)
          gl.vertexAttribPointer(4, 4, gl.UNSIGNED_BYTE, true, TREE_BYTES, o + 8)
          gl.bindBuffer(gl.ARRAY_BUFFER, t.buffers[3])
          gl.vertexAttribPointer(2, 1, gl.UNSIGNED_SHORT, false, 2, first * 2)
          this.instanced(
            ranges[d < (quality.tier > 2 ? 1000 : quality.tier > 1 ? 700 : 200) ? 2 : 3],
            count,
          )
          stats.trees += count
        }
      }
    }
    gl.bindVertexArray(null)
  }

  private instanced(range: [number, number], count: number) {
    const { gl } = this
    gl.drawElementsInstanced(gl.TRIANGLES, range[1], gl.UNSIGNED_SHORT, range[0] * 2, count)
    this.stats.draws++
    this.stats.triangles += (range[1] / 3) * count
  }

  /** Distance to a quarter of a tile, Infinity when it is outside the view. */
  private quadrant(t: Tile, k: number, cx: number, cy: number, cz: number) {
    const half = TILE_M / 2
    const x = t.ox - cx + (k & 1 ? half : 0)
    const z = t.oz - cz + (k & 2 ? half : 0)
    // Large buildings reach across the border.
    if (!this.visible(x - 60, t.minY - cy, z - 60, half + 120, t.maxY - t.minY)) return Infinity
    return Math.hypot(
      Math.max(x, -x - half, 0),
      Math.max(cy - t.maxY, t.minY - cy, 0),
      Math.max(z, -z - half, 0),
    )
  }

  private visible(x: number, y: number, z: number, size: number, height: number) {
    const p = this.planes
    for (let i = 0; i < 20; i += 4)
      if (
        p[i] * (p[i] > 0 ? x + size : x) +
          p[i + 1] * (p[i + 1] > 0 ? y + height : y - 10) +
          p[i + 2] * (p[i + 2] > 0 ? z + size : z) +
          p[i + 3] <
        0
      )
        return false
    return true
  }

  dispose() {
    const { gl } = this
    this.worker.terminate()
    for (const t of [...this.tiles.values(), ...this.building]) this.free(t)
    this.tiles.clear()
    this.building.length = 0
    this.pending.clear()
    for (const p of [this.house, this.farTree, this.nearTree]) p.dispose()
    gl.deleteVertexArray(this.nearVao)
    for (const b of [this.nearBuffer, this.mesh.vertices, this.mesh.indices]) gl.deleteBuffer(b)
  }
}

const ease = (t: number) => t * t * (3 - 2 * t)

/** Left, right, bottom, top and near planes of a camera-relative view-projection. */
function frustum(out: Float32Array, m: Float32Array) {
  for (let i = 0; i < 5; i++) {
    const axis = i >> 1
    const sign = i & 1 ? -1 : 1
    for (let k = 0; k < 4; k++) out[i * 4 + k] = m[k * 4 + 3] + sign * m[k * 4 + axis]
  }
}

/** Near conifer, near broadleaf, 15 and 4 triangle distance shapes in one buffer. */
function createTreeMeshes(gl: GL) {
  const v: number[] = []
  const index: number[] = []
  const ranges: [number, number][] = []
  let start = 0
  const add = (x: number, y: number, z: number, shade: number) => v.push(x, y, z, shade) / 4 - 1
  const close = () => {
    ranges.push([start, index.length - start])
    start = index.length
  }
  const trunk = (r: number, top: number) => {
    const a = v.length / 4
    for (let i = 0; i < 3; i++) {
      const t = (i / 3) * Math.PI * 2
      add(Math.cos(t) * r, -0.05, Math.sin(t) * r, -1)
    }
    const tip = add(0, top, 0, -1)
    for (let i = 0; i < 3; i++) index.push(a + i, a + ((i + 1) % 3), tip)
  }

  // Spruce: skirts of drooping, uneven branches
  const skirts = 6
  for (let s = 0; s < skirts; s++) {
    const t = s / skirts
    const bottom = 0.1 + 0.8 * t
    const outer = 1.05 * (1 - t) ** 0.85 + 0.03
    const tip = add(0, Math.min(1, bottom + 0.3 - 0.06 * t), 0, 0.35 + 0.65 * t)
    const spikes = s < 3 ? 7 : 5
    const ring: number[] = []
    for (let i = 0; i < spikes * 2; i++) {
      const a = ((i + s * 0.77) / (spikes * 2)) * Math.PI * 2
      const out = i % 2 === 0
      const wild = Math.sin(i * 12.9 + s * 78.2) * 0.13
      const r = outer * (out ? 1 + wild : 0.56)
      ring.push(
        add(
          Math.cos(a) * r,
          bottom + (out ? -0.03 : 0.035) + wild * 0.08,
          Math.sin(a) * r,
          out ? 1 : 0.3,
        ),
      )
    }
    ring.forEach((a, i) => index.push(tip, a, ring[(i + 1) % ring.length]))
  }
  trunk(0.09, 0.3)
  close()

  // Broadleaf: a lumpy crown from rings around a sphere
  const rows = 6
  const cols = 9
  const crown: number[][] = []
  for (let j = 0; j <= rows; j++) {
    const phi = (j / rows) * Math.PI
    const row: number[] = []
    const n = j === 0 || j === rows ? 1 : cols
    for (let i = 0; i < n; i++) {
      const a = ((i + (j % 2) * 0.5) / cols) * Math.PI * 2
      const lump = 1 + 0.15 * Math.sin(i * 2.8 + j * 4.1) + 0.08 * Math.sin(i * 11.7 + j * 3.3)
      const r = Math.sin(phi) * lump * (1.06 - 0.1 * Math.cos(phi))
      row.push(
        add(
          Math.cos(a) * r,
          0.58 + Math.cos(phi) * 0.42 * lump,
          Math.sin(a) * r,
          0.25 + 0.75 * (1 - j / rows) ** 0.6,
        ),
      )
    }
    crown.push(row)
  }
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const a = crown[j],
        b = crown[j + 1]
      const shift = j % 2
      const p = a[i % a.length],
        q = a[(i + 1) % a.length]
      const r = b[(i + shift) % b.length],
        s = b[(i + shift + (shift ? 0 : 1)) % b.length]
      if (shift) {
        // Lower ring starts half a step earlier
        const r0 = b[i % b.length],
          r1 = b[(i + 1) % b.length]
        if (b.length > 1) index.push(p, r0, r1)
        if (a.length > 1) index.push(p, r1, q)
        else index.push(p, r0, r1)
      } else {
        if (a.length > 1) index.push(p, r, q)
        if (b.length > 1) index.push(a.length > 1 ? q : p, r, s)
      }
    }
  trunk(0.07, 0.4)
  close()

  // Distance shapes: x and z on the unit circle, y selects a point of the profile in the shader
  const shape = (n: number, steps: [number, number][]) => {
    const tip = add(0, 0, 0, 1)
    let last: number[] = []
    for (const [profile, shade] of steps) {
      const ring = Array.from({ length: n }, (_, i) => {
        const a = ((i + (profile === 2 ? 0.5 : 0)) / n) * Math.PI * 2
        return add(Math.cos(a), profile, Math.sin(a), shade)
      })
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n
        if (!last.length) index.push(tip, ring[i], ring[j])
        else index.push(last[i], ring[i], last[j], last[j], ring[i], ring[j])
      }
      last = ring
    }
    close()
  }
  shape(5, [
    [1, 0.75],
    [2, 0.2],
  ])
  shape(4, [[3, 0.3]])

  const vertices = gl.createBuffer()!
  const indices = gl.createBuffer()!
  gl.bindVertexArray(null)
  gl.bindBuffer(gl.ARRAY_BUFFER, vertices)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(v), gl.STATIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW)
  return { vertices, indices, ranges }
}
