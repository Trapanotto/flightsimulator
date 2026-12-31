import type { FrameState, Ground, LoadProgress, Quality } from '../core/contracts.ts'
import {
  BOUNDS,
  ROOT_NX,
  ROOT_NY,
  ROOT_X0,
  ROOT_Y0,
  ROOT_Z,
  tileOrigin,
  tileSize,
  worldToTile,
} from '../core/geo.ts'
import { clamp, type Vec3 } from '../core/math.ts'
import { createProgram, type GL, type Program } from '../render/gl.ts'
import { parseIndex, shoreScale, type HeightIndex } from './height-codec.ts'
import { Relief } from './relief.ts'
import { FLOATS, NOISE_PERIOD, terrainFS, terrainVS } from './terrain-shaders.ts'
import type { BlockData, WorkerReply, WorkerRequest } from './terrain.worker.ts'
import { APRON, bilinear, CELLS, SIDE, tileKey, TilePool, type PoolEntry } from './tile-pool.ts'

const IMAGES = 'https://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/'
/** Coarser pictures come from the overview. */
const MIN_IMAGE_Z = 10
const MIPS = 7
const MAX_NODES = 800
const FADE = 0.35
/** Share of tiles with a sharp picture that ends the wait for the first frame early. */
const FIRST_SHARE = 0.4
/** The camera is snapped to 1/1024 tile of this zoom (0.2 m) for exact float32 vertex positions. */
const SNAP_Z = 17
/** Zoom of the root blocks (parents of the root tiles). */
const TOP = ROOT_Z - 1

/** Samples of the four children of tile z/x/y, one layer in the height and surface arrays. */
interface Block extends PoolEntry, BlockData {
  z: number
  x: number
  y: number
  shoreUnit: number
}
interface Picture extends PoolEntry {
  z: number
  x: number
  y: number
  born: number
}
interface Node {
  z: number
  x: number
  y: number
  ox: number
  oz: number
  size: number
  key: number
  kids: Node[] | null
  /** Zoom and key of the height block with the detail this node deserves. */
  bz: number
  bkey: number
  block: Block
  /** Block of the parent node: the surface to morph to. */
  coarse: Block
  bounded: Block | null
  low: number
  high: number
  picture: Picture | null
  backdrop: Picture | null
  noPicture: boolean
  born: number
  /** Frames in which the node was visited, drawn as a leaf, and split. */
  seen: number
  drawn: number
  split: number
}
interface HeightWish {
  key: number
  z: number
  x: number
  y: number
  priority: number
  frame: number
  /** The parent grid is known, so the file can be decoded. */
  decodable: boolean
  state: 'new' | 'fetching' | 'decoding'
}
interface PictureJob {
  key: number
  z: number
  x: number
  y: number
  frame: number
  worker: Worker
}

interface TerrainStats {
  nodes: number
  triangles: number
  blocks: number
  images: number
  /** Milliseconds of the last LOD selection and upload step. */
  selectMs: number
  uploadMs: number
  /** Current split distance in node sizes. */
  lod: number
  pendingImages: number
  pendingHeights: number
}

export class Terrain implements Ground {
  readonly relief: { x: number; z: number; size: number }
  readonly stats: TerrainStats = {
    nodes: 0,
    triangles: 0,
    blocks: 0,
    images: 0,
    selectMs: 0,
    uploadMs: 0,
    lod: 0,
    pendingImages: 0,
    pendingHeights: 0,
  }
  private readonly gl: GL
  private readonly q: Quality
  private readonly program: Program
  private readonly reliefMap: Relief
  private readonly base: string
  private readonly workers: Worker[] = []
  private readonly blocks: TilePool<Block>
  private readonly pictures: TilePool<Picture>
  private readonly heightTex: WebGLTexture
  private readonly surfaceTex: WebGLTexture
  private readonly imageTex: WebGLTexture
  private readonly stagingTex: WebGLTexture
  private readonly staging: WebGLFramebuffer[] = []
  private overviewTex: WebGLTexture | null = null
  private detailTex: WebGLTexture | null = null
  private readonly vao: WebGLVertexArrayObject
  private readonly buffers: WebGLBuffer[] = []
  private readonly instanceBuffer: WebGLBuffer
  private readonly instances = new Float32Array(MAX_NODES * FLOATS)
  private readonly indexCount: number
  private readonly nodeTarget: number
  /** Asked once: every query waits for the whole GPU queue. */
  private maxAnisotropy = 0
  private readonly bias: number
  /** Split distance in node sizes, steered to stay within the budget. */
  private lod = 2.4
  private count = 0
  /** Cached pictures outside the view, and whether the pool has room for more. */
  private kept = 0
  private roomy = true
  private satisfied = 0
  private frame = 0
  private time = 0
  private readonly roots: Node[] = []
  private index: HeightIndex | null = null
  private readonly missing = new Set<number>()
  private readonly noPictures = new Set<number>()
  private readonly wishes = new Map<number, HeightWish>()
  private readonly jobs = new Map<number, PictureJob>()
  private readonly wantNodes: Node[] = []
  private readonly wantScores: number[] = []
  private readonly newBlocks: { wish: HeightWish; data: BlockData }[] = []
  private readonly newImages: { job: PictureJob; bitmap: ImageBitmap }[] = []
  private readonly newStrips: ImageBitmap[] = []
  private stripsDone = 0
  private overviewSettled = false
  private overviewFade = 0
  private readonly planes = new Float32Array(24)
  private readonly cam: Vec3 = [0, 2000, 0]
  private readonly look: Vec3 = [0, 0, -1]
  /** Snapped camera in tiles of SNAP_Z, and the snapping offset in metres. */
  private readonly snapped: [number, number] = [0, 0]
  private readonly shift: [number, number] = [0, 0]
  private readonly focus: [number, number] = [0, 0]
  private readonly last: Vec3 = [0, 0, 0]
  private readonly speed: [number, number] = [0, 0]
  private imagePause = 0
  private heightPause = 0
  private imageFails = 0
  private heightFails = 0
  private startFails = 0
  private readonly started = performance.now()
  private isReady = false
  /** Most pictures of the first view have arrived; uploads are generous until then. */
  filled = false
  /** Time at which the ground at the focus was detailed enough, for a bounded wait. */
  private groundAt = Infinity
  private lastBlock: Block | null = null
  private disposed = false

  /** onDead: without its worker the terrain never appears. */
  constructor(gl: GL, quality: Quality, onDead: () => void) {
    this.gl = gl
    this.q = quality
    this.bias = quality.tier === 0 ? 2 : 1
    const defines = { TIER: quality.tier, REFLECTIONS: quality.reflections }
    this.program = createProgram(gl, terrainVS, terrainFS, defines)
    this.reliefMap = new Relief(gl, quality.reliefSize)
    this.relief = this.reliefMap.box
    const triangles = [150e3, 420e3, 1.2e6, 2.45e6][quality.tier]
    const g = quality.gridSize
    this.indexCount = (g * g + 4 * g) * 6
    this.nodeTarget = Math.min(
      quality.imageLayers * 0.6,
      (triangles * 3) / this.indexCount,
      MAX_NODES - 50,
    )

    const maxLayers = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS) as number
    // A block holds four tiles.
    this.blocks = new TilePool(Math.min(maxLayers, Math.ceil(quality.heightLayers / 4) + 10))
    this.pictures = new TilePool(Math.min(maxLayers, quality.imageLayers))
    this.heightTex = this.array(gl.R32F, SIDE, this.blocks.size, 1, gl.NEAREST)
    this.surfaceTex = this.array(gl.RGBA8, SIDE, this.blocks.size, 1, gl.LINEAR)
    this.imageTex = this.array(gl.SRGB8_ALPHA8, 256, this.pictures.size, MIPS, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    // Marks the levels as initialised. The browser would otherwise clear every layer of every level
    // one by one at the first upload, which takes up to 0.7 s.
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
    this.anisotropy(gl.TEXTURE_2D_ARRAY, quality.tier === 0 ? 2 : quality.tier === 1 ? 4 : 8)
    this.stagingTex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.stagingTex)
    gl.texStorage2D(gl.TEXTURE_2D, MIPS, gl.SRGB8_ALPHA8, 256, 256)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    for (let level = 0; level < MIPS; level++) {
      const target = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, target)
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        this.stagingTex,
        level,
      )
      this.staging.push(target)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)

    this.vao = gl.createVertexArray()!
    this.instanceBuffer = gl.createBuffer()!
    this.buildPatch(g)

    this.base = new URL(import.meta.env.BASE_URL, document.baseURI).href
    const n = (navigator.hardwareConcurrency || 4) >= 8 ? 2 : 1
    for (let i = 0; i < n; i++) {
      const w = new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' })
      w.onmessage = (e: MessageEvent<WorkerReply>) => this.receive(e.data)
      w.onerror = () => this.roots.length || onDead()
      this.workers.push(w)
    }
    addEventListener('online', this.online)
    void this.loadRoot()
    void this.loadOverview()
    // Runs after the root blocks; until then the ground has no fine structure.
    if (quality.tier > 0) this.addDetail(1, new Uint8Array([128, 128, 128, 115]))
  }

  private readonly online = () => {
    this.imagePause = this.heightPause = this.imageFails = this.heightFails = 0
  }

  /** The page preloads these files, and only a fetch from the page itself can use that. */
  private async file(name: string) {
    const r = await fetch(this.base + name)
    if (!r.ok) throw new Error(name + ' ' + r.status)
    return r
  }
  private async loadRoot() {
    try {
      const [root, index] = await Promise.all(
        ['h/root.bin', 'h/index.bin'].map(async (name) => (await this.file(name)).arrayBuffer()),
      )
      if (this.disposed) return
      const detail = this.q.tier > 0 ? 256 : 0
      this.send(this.workers[0], { t: 'root', root, index, detail }, [root, index])
    } catch {
      this.retry(() => this.loadRoot())
    }
  }
  private async loadOverview() {
    try {
      // Not blob(): Chromium fails on that for preloaded files.
      const file = await (await this.file('overview.webp')).arrayBuffer()
      // The last worker, so that the picture does not hold up the heights.
      if (this.disposed) return
      this.send(this.workers[this.workers.length - 1], { t: 'overview', file }, [file])
    } catch {
      // Without it the scene starts anyway, with the finer pictures only.
      this.overviewSettled = true
      this.retry(() => this.loadOverview())
    }
  }
  private retry(again: () => void) {
    setTimeout(() => !this.disposed && again(), Math.min(15000, 800 * 2 ** this.startFails++))
  }
  private send(w: Worker, m: WorkerRequest, transfer: Transferable[] = []) {
    w.postMessage(m, transfer)
  }

  private array(internal: number, size: number, layers: number, levels: number, filter: number) {
    const { gl } = this
    const t = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t)
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, levels, internal, size, size, layers)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, filter)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return t
  }
  private anisotropy(target: number, amount: number) {
    const ext = this.gl.getExtension('EXT_texture_filter_anisotropic')
    if (!ext) return
    this.maxAnisotropy ||= this.gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number
    this.gl.texParameterf(
      target,
      ext.TEXTURE_MAX_ANISOTROPY_EXT,
      Math.max(1, Math.min(amount, this.maxAnisotropy)),
    )
  }

  /** Grid with a skirt; vertices are x, y, skirt. */
  private buildPatch(g: number) {
    const { gl } = this
    const row = g + 1
    const verts = new Uint8Array((row * row + 4 * row) * 4)
    let v = 0
    const vertex = (x: number, y: number, skirt: number) => {
      verts.set([x, y, skirt, 0], v * 4)
      return v++
    }
    for (let y = 0; y < row; y++) for (let x = 0; x < row; x++) vertex(x, y, 0)
    const index = new Uint16Array(this.indexCount)
    let k = 0
    // Narrow columns keep the vertex cache warm.
    for (let x0 = 0; x0 < g; x0 += 8) {
      for (let y = 0; y < g; y++) {
        for (let x = x0; x < x0 + 8; x++) {
          const a = y * row + x
          index.set([a, a + row, a + 1, a + 1, a + row, a + row + 1], k)
          k += 6
        }
      }
    }
    for (let side = 0; side < 4; side++) {
      for (let i = 0; i <= g; i++) {
        const x = side < 2 ? i : side === 2 ? 0 : g
        const y = side < 2 ? (side ? g : 0) : i
        const low = vertex(x, y, 1)
        if (!i) continue
        const top = y * row + x
        const before = side < 2 ? top - 1 : top - row
        // Outward facing for north/east and south/west respectively.
        const flip = side === 1 || side === 2
        index.set(
          flip ? [before, low - 1, top, top, low - 1, low] : [before, top, low - 1, top, low, low - 1],
          k,
        )
        k += 6
      }
    }
    gl.bindVertexArray(this.vao)
    const vb = gl.createBuffer()!
    const ib = gl.createBuffer()!
    this.buffers.push(vb, ib, this.instanceBuffer)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, vb)
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 4, gl.UNSIGNED_BYTE, false, 4, 0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.instances.byteLength, gl.DYNAMIC_DRAW)
    for (let i = 0; i < 7; i++) {
      gl.enableVertexAttribArray(i + 1)
      gl.vertexAttribPointer(i + 1, i < 6 ? 4 : 2, gl.FLOAT, false, FLOATS * 4, i * 16)
      gl.vertexAttribDivisor(i + 1, 1)
    }
    gl.bindVertexArray(null)
  }

  // ---------------------------------------------------------------- loading

  private receive(m: WorkerReply) {
    if (this.disposed) return
    if (m.t === 'root') {
      if (this.roots.length) return
      this.index = parseIndex(m.index)
      m.blocks.forEach((data, i) =>
        this.addBlock(TOP, (ROOT_X0 >> 1) + (i & 1), (ROOT_Y0 >> 1) + (i >> 1), data),
      )
      for (let y = 0; y < ROOT_NY; y++)
        for (let x = 0; x < ROOT_NX; x++)
          this.roots.push(this.createNode(ROOT_Z, ROOT_X0 + x, ROOT_Y0 + y, null))
    } else if (m.t === 'height') {
      const wish = this.wishes.get(m.key)
      this.heightFails = 0
      if (wish) this.newBlocks.push({ wish, data: m.block })
    } else if (m.t === 'image') {
      const job = this.jobs.get(m.key)
      this.imageFails = 0
      if (job) this.newImages.push({ job, bitmap: m.bitmap })
      else m.bitmap.close()
    } else if (m.t === 'overview') {
      this.newStrips.push(...m.strips)
    } else if (m.t === 'detail') {
      this.addDetail(m.size, m.data)
    } else if (m.what === 'image') {
      this.jobs.delete(m.key)
      if (m.gone) this.noPictures.add(m.key)
      // Parallel requests fail together: that is one outage, not many.
      else if (this.time >= this.imagePause)
        this.imagePause = this.time + Math.min(30, 0.5 * 2 ** this.imageFails++)
    } else if (m.what === 'height') {
      this.wishes.delete(m.key)
      if (m.gone) this.missing.add(m.key)
      else if (this.time >= this.heightPause)
        this.heightPause = this.time + Math.min(20, 0.5 * 2 ** this.heightFails++)
    } else if (m.what === 'overview') this.overviewSettled = true
    else this.retry(() => this.loadRoot())
  }

  private addBlock(z: number, x: number, y: number, data: BlockData) {
    const { gl } = this
    // The top blocks are never evicted.
    const layer = this.blocks.allocate(this.frame - 1)
    if (layer < 0) return
    const block: Block = {
      ...data,
      z,
      x,
      y,
      key: tileKey(z, x, y),
      layer,
      used: z === TOP ? Infinity : this.frame,
      shoreUnit: shoreScale(z),
    }
    gl.activeTexture(gl.TEXTURE0)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.heightTex)
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, layer, SIDE, SIDE, 1, gl.RED, gl.FLOAT, data.grid)
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.surfaceTex)
    gl.texSubImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      0,
      0,
      layer,
      SIDE,
      SIDE,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      data.surface,
    )
    // Only the GPU needs the surface map.
    block.surface = NOTHING
    this.blocks.insert(block)
    this.lastBlock = null
    this.reliefMap.invalidate()
  }

  private addDetail(size: number, data: Uint8Array) {
    const { gl } = this
    gl.deleteTexture(this.detailTex)
    this.detailTex = gl.createTexture()!
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.detailTex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    this.anisotropy(gl.TEXTURE_2D, this.q.tier === 1 ? 2 : 4)
  }

  private addStrip(bitmap: ImageBitmap) {
    const { gl } = this
    const w = bitmap.width
    gl.activeTexture(gl.TEXTURE0)
    if (!this.overviewTex) {
      this.overviewTex = gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, this.overviewTex)
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.SRGB8_ALPHA8, w * 4, w * 3)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    } else gl.bindTexture(gl.TEXTURE_2D, this.overviewTex)
    const i = this.stripsDone++
    gl.texSubImage2D(gl.TEXTURE_2D, 0, (i % 4) * w, (i >> 2) * w, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
    bitmap.close()
    if (this.stripsDone === 12) this.overviewSettled = true
  }

  private addImage(job: PictureJob, bitmap: ImageBitmap) {
    const { gl } = this
    const layer = this.pictures.allocate(this.frame - 1)
    if (layer >= 0) {
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.stagingTex)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
      gl.generateMipmap(gl.TEXTURE_2D)
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.imageTex)
      for (let level = 0; level < MIPS; level++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.staging[level])
        gl.copyTexSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, layer, 0, 0, 256 >> level, 256 >> level)
      }
      this.pictures.insert({
        key: job.key,
        z: job.z,
        x: job.x,
        y: job.y,
        layer,
        used: this.frame,
        born: this.time,
      })
    }
    bitmap.close()
  }

  /** A few uploads per frame within a time budget; generous until the first view has its pictures. */
  private upload() {
    const t0 = performance.now()
    const budget = this.filled ? (this.q.tier < 2 ? 1.5 : 2.5) : this.isReady ? 4 : 8
    let images = 0
    const most = this.filled ? [2, 3, 5, 6][this.q.tier] : this.isReady ? 8 : 24
    do {
      const strip = this.newStrips.shift()
      if (strip) {
        this.addStrip(strip)
        continue
      }
      const b = this.newBlocks.shift()
      if (b) {
        const { wish } = b
        this.wishes.delete(wish.key)
        if (!this.blocks.get(wish.key)) this.addBlock(wish.z, wish.x, wish.y, b.data)
        continue
      }
      const i = this.newImages.shift()
      if (!i) break
      this.jobs.delete(i.job.key)
      // The wish may be stale by now.
      if (this.frame - i.job.frame > 30 || this.pictures.get(i.job.key)) i.bitmap.close()
      else this.addImage(i.job, i.bitmap)
      images++
    } while (performance.now() - t0 < budget && images < most)
    if (images) this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null)
    this.stats.uploadMs = performance.now() - t0
  }

  /** True when block z/x/y is loaded or does not exist; otherwise asks for it and its ancestors. */
  private ensure(z: number, x: number, y: number, priority: number): boolean {
    if (z <= TOP) return this.roots.length > 0
    const key = tileKey(z, x, y)
    const block = this.blocks.get(key)
    if (block) {
      this.blocks.touch(block, this.frame)
      return true
    }
    if (this.absent(z, x, y)) return this.ensure(z - 1, x >> 1, y >> 1, priority)
    const decodable = this.ensure(z - 1, x >> 1, y >> 1, priority)
    let w = this.wishes.get(key)
    if (!w) {
      w = { key, z, x, y, priority, frame: this.frame, decodable, state: 'new' }
      this.wishes.set(key, w)
    }
    w.priority = w.frame === this.frame ? Math.min(w.priority, priority) : priority
    w.frame = this.frame
    w.decodable = decodable
    return false
  }

  private absent(z: number, x: number, y: number) {
    return (!!this.index && !this.index.has(z, x, y)) || this.missing.has(tileKey(z, x, y))
  }
  /** The parent of a wish is loaded, or the nearest one that exists. */
  private hasParent({ z, x, y }: HeightWish) {
    do {
      z--
      x >>= 1
      y >>= 1
    } while (z > TOP && this.absent(z, x, y))
    return this.blocks.get(tileKey(z, x, y)) !== undefined
  }

  private sendHeights() {
    let busy = 0
    for (const w of this.wishes.values()) {
      const age = this.frame - w.frame
      // Nobody asks again for a tile left behind, so its parent is looked up here.
      if (w.state === 'fetching' && (w.decodable ||= this.hasParent(w))) this.decode(w)
      if (w.state === 'fetching' && age > 60) {
        this.send(this.worker(w.key), { t: 'drop', key: w.key })
        this.wishes.delete(w.key)
      } else if (w.state !== 'new') busy++
      else if (age > 20) this.wishes.delete(w.key)
    }
    if (this.time < this.heightPause) return
    const slots = this.q.tier === 0 ? 5 : 8
    while (busy < slots) {
      let best: HeightWish | null = null
      for (const w of this.wishes.values()) {
        if (w.state === 'new' && (!best || w.priority + w.z * 0.01 < best.priority + best.z * 0.01))
          best = w
      }
      if (!best) return
      best.state = 'fetching'
      this.send(this.worker(best.key), { t: 'prefetch', key: best.key, url: this.heightUrl(best) })
      if (best.decodable) this.decode(best)
      busy++
    }
  }
  private readonly worker = (key: number) => this.workers[key % this.workers.length]
  private heightUrl = (w: HeightWish) => `${this.base}h/${w.z}/${w.x}/${w.y}.bin`

  private decode(w: HeightWish) {
    w.state = 'decoding'
    const parent = new Float32Array(129 * 129)
    const { z, x, y } = w
    const from = this.blocks.get(tileKey(z - 1, x >> 1, y >> 1))
    if (from) {
      const at = (y & 1) * 128 * SIDE + (x & 1) * 128
      for (let j = 0; j < 129; j++)
        parent.set(from.grid.subarray(at + j * SIDE, at + j * SIDE + 129), j * 129)
    } else {
      for (let j = 0, k = 0; j < 129; j++)
        for (let i = 0; i < 129; i++) parent[k++] = this.sample(z - 1, z, x + i / 128, y + j / 128)
    }
    const apron = new Float32Array(4 * APRON * 129)
    for (let side = 0, k = 0; side < 4; side++) {
      for (let r = 1; r <= APRON; r++) {
        const across = side & 1 ? 1 + r / 128 : -r / 128
        for (let i = 0; i < 129; i++) {
          const along = i / 128
          apron[k++] =
            side < 2
              ? this.sample(z - 1, z, x + along, y + across)
              : this.sample(z - 1, z, x + across, y + along)
        }
      }
    }
    const spacing = tileSize(z) / 256
    this.send(
      this.worker(w.key),
      { t: 'height', key: w.key, url: this.heightUrl(w), z, spacing, parent, apron },
      [parent.buffer, apron.buffer],
    )
  }

  private sendImages() {
    const { jobs, wantNodes, wantScores } = this
    for (const j of jobs.values()) {
      if (this.frame - j.frame > 20 && this.frame - j.frame < 1e6) {
        this.send(j.worker, { t: 'abort', key: j.key })
        // Decoded pictures in the upload queue are dropped there.
        if (!this.newImages.some((i) => i.job === j)) jobs.delete(j.key)
      }
    }
    if (this.time < this.imagePause) return
    const slots = this.imageFails ? 2 : this.q.tier === 0 ? 8 : 12
    // Leave room in the pool for what is on screen.
    let free = this.pictures.size - this.pictures.busy - jobs.size
    while (jobs.size < slots && free-- > 0) {
      let best = -1
      let score = Infinity
      for (let i = 0; i < wantScores.length; i++) {
        if (wantScores[i] < score) {
          score = wantScores[i]
          best = i
        }
      }
      if (best < 0) return
      wantScores[best] = Infinity
      const { key, z, x, y } = wantNodes[best]
      if (jobs.has(key)) continue
      const worker = this.workers[jobs.size % this.workers.length]
      jobs.set(key, { key, z, x, y, frame: this.frame, worker })
      this.send(worker, { t: 'image', key, url: `${IMAGES}${z}/${x}/${y}.jpeg` })
    }
  }

  // ---------------------------------------------------------------- selection

  private createNode(z: number, x: number, y: number, parent: Node | null): Node {
    const [ox, oz] = tileOrigin(z, x, y)
    const key = tileKey(z, x, y)
    const bz = clamp(Math.min(z - this.bias, this.q.maxHeightZ) - 1, TOP, 12)
    const top = this.blocks.get(tileKey(TOP, x >> (z - TOP), y >> (z - TOP)))!
    return {
      z,
      x,
      y,
      ox,
      oz,
      key,
      bz,
      size: tileSize(z),
      kids: null,
      bkey: tileKey(bz, x >> (z - bz), y >> (z - bz)),
      block: parent ? parent.block : top,
      coarse: parent ? parent.block : top,
      bounded: null,
      low: 0,
      high: 0,
      picture: null,
      backdrop: null,
      noPicture:
        z < MIN_IMAGE_Z ||
        (z > MIN_IMAGE_Z && parent !== null && parent.noPicture) ||
        this.noPictures.has(key),
      born: -1,
      seen: this.frame,
      drawn: -9,
      split: -9,
    }
  }

  private bound(n: Node) {
    const b = n.block
    if (n.bounded === b) return
    n.bounded = b
    const d = n.z - b.z
    // Position of the node in units of cells.
    const s = CELLS / 2 ** d
    const u = (n.x - b.x * 2 ** d) * s
    const v = (n.y - b.y * 2 ** d) * s
    let low = Infinity
    let high = -Infinity
    for (let j = Math.floor(v); j < v + s; j++) {
      for (let i = Math.floor(u); i < u + s; i++) {
        const k = (j * CELLS + i) * 2
        if (b.cells[k] < low) low = b.cells[k]
        if (b.cells[k + 1] > high) high = b.cells[k + 1]
      }
    }
    const z = b.z + 1
    const e =
      this.index && z <= 12 && z <= n.z ? this.index.error(z, n.x >> (n.z - z), n.y >> (n.z - z)) : 0
    n.low = low - e
    n.high = high + e
  }

  /** 0 = outside, 1 = partly, 2 = completely inside the view. */
  private inView(n: Node, near: number): number {
    const { planes, cam } = this
    const x0 = n.ox - cam[0]
    const z0 = n.oz - cam[2]
    const s = n.size
    const farther = near + s * 1.5
    const y0 = n.low - cam[1] - (farther * farther) / 12742000 - Math.min(s * 0.05, 500)
    const y1 = n.high - cam[1] - (near * near) / 12742000
    let all = 2
    for (let i = 0; i < 24; i += 4) {
      const a = planes[i]
      const b = planes[i + 1]
      const c = planes[i + 2]
      const d = planes[i + 3]
      const most = a * (a > 0 ? x0 + s : x0) + b * (b > 0 ? y1 : y0) + c * (c > 0 ? z0 + s : z0) + d
      if (most < 0) return 0
      const least = a * (a > 0 ? x0 : x0 + s) + b * (b > 0 ? y0 : y1) + c * (c > 0 ? z0 : z0 + s) + d
      if (least < 0) all = 1
    }
    return all
  }

  private visit(n: Node, parent: Node | null, inside: number) {
    const { frame, cam } = this
    n.seen = frame
    let block = this.blocks.get(n.bkey)
    if (block) this.blocks.touch(block, frame)
    else block = parent ? parent.block : n.block
    n.block = block
    n.coarse = parent ? parent.block : block
    this.bound(n)
    const dx = Math.max(n.ox - cam[0], 0, cam[0] - n.ox - n.size)
    const dz = Math.max(n.oz - cam[2], 0, cam[2] - n.oz - n.size)
    const dy = Math.max(n.low - cam[1], 0, cam[1] - n.high)
    const flat = Math.sqrt(dx * dx + dz * dz)
    const dist = Math.sqrt(flat * flat + dy * dy)
    if (dist > this.q.viewDistance * 1.05) return
    if (inside === 1) inside = this.inView(n, flat)

    // Pictures: own one if loaded, else the best ancestor.
    let own: Picture | undefined
    if (!n.noPicture) {
      own = this.pictures.get(n.key)
      if (own) {
        // Surroundings stay cached but give way to what is on screen.
        if (inside) this.pictures.touch(own, frame)
        else if (own.used < frame - 3) own.used = frame - 3
        if (!inside) this.kept++
      } else if (this.noPictures.has(n.key)) n.noPicture = true
      else {
        const job = this.jobs.get(n.key)
        if (job) job.frame = frame
        else if (inside || this.roomy) {
          const mx = n.ox + n.size / 2 - cam[0]
          const mz = n.oz + n.size / 2 - cam[2]
          const ahead = (mx * this.look[0] + mz * this.look[2]) / (Math.hypot(mx, mz) + n.size)
          this.wantNodes.push(n)
          this.wantScores.push(
            n.z * 1.2 + Math.min(4, dist / n.size) * 0.8 - ahead * 0.8 + (inside ? 0 : 5),
          )
        }
      }
    }
    n.picture = own ?? (parent ? parent.picture : null)
    n.backdrop = own ? (parent ? parent.picture : null) : parent ? parent.backdrop : null

    // Outside the view only the surroundings are kept warm, with less detail.
    const range = this.lod * n.size * (inside ? 1 : 0.35)
    if (dist < range && n.z < this.q.maxImageZ) {
      const bz = clamp(Math.min(n.z + 1 - this.bias, this.q.maxHeightZ) - 1, TOP, 12)
      const d = n.z - bz
      if (this.ensure(bz, n.x >> d, n.y >> d, dist / n.size + (inside ? 0 : 3))) {
        const z = n.z + 1
        const kids = (n.kids ??= [
          this.createNode(z, n.x * 2, n.y * 2, n),
          this.createNode(z, n.x * 2 + 1, n.y * 2, n),
          this.createNode(z, n.x * 2, n.y * 2 + 1, n),
          this.createNode(z, n.x * 2 + 1, n.y * 2 + 1, n),
        ])
        // Data arrived late: grow the new detail out of the shape shown so far.
        if (n.drawn >= frame - 2) for (const k of kids) k.born = this.time
        n.split = frame
        // Near to far for early depth rejection.
        const first = (cam[0] > n.ox + n.size / 2 ? 1 : 0) | (cam[2] > n.oz + n.size / 2 ? 2 : 0)
        this.visit(kids[first], n, inside)
        this.visit(kids[first ^ 1], n, inside)
        this.visit(kids[first ^ 2], n, inside)
        this.visit(kids[first ^ 3], n, inside)
        return
      }
    } else if (n.kids && frame - n.split > 900) n.kids = null
    if (inside) this.emit(n)
  }

  private emit(n: Node) {
    if (this.count >= MAX_NODES) return
    const { instances: d, time } = this
    n.drawn = this.frame
    let k = this.count++ * FLOATS
    const scale = 2 ** (n.z - SNAP_Z)
    d[k++] = n.x - this.snapped[0] * scale
    d[k++] = n.y - this.snapped[1] * scale
    d[k++] = n.size
    d[k++] = n.born < 0 ? 0 : Math.max(0, 1 - (time - n.born) / 0.6)
    k = this.window(k, n, n.block, 256)
    // Same block as the parent: nothing to blend.
    k = this.window(k, n, n.coarse === n.block ? null : n.coarse, 256)
    k = this.window(k, n, n.picture, 1)
    k = this.window(k, n, n.backdrop, 1)
    const p = n.picture
    d[k++] = p ? clamp((time - p.born) / FADE, 0, 1) : 1
    d[k++] = p && p.z === n.z ? 1 : 0
    d[k++] = n.block.shoreUnit
    d[k++] = n.coarse.shoreUnit
    d[k++] = n.ox - Math.floor(n.ox / NOISE_PERIOD) * NOISE_PERIOD
    d[k++] = n.oz - Math.floor(n.oz / NOISE_PERIOD) * NOISE_PERIOD
    if (n.noPicture || (p && p.z >= n.z - 1)) this.satisfied++
  }
  /** Layer, scale and offset of the node inside a coarser tile. */
  private window(
    k: number,
    n: Node,
    t: { layer: number; z: number; x: number; y: number } | null,
    span: number,
  ) {
    const d = this.instances
    if (!t) {
      d[k] = -1
      d[k + 1] = d[k + 2] = d[k + 3] = 0
      return k + 4
    }
    const s = 2 ** (t.z - n.z)
    d[k] = t.layer
    d[k + 1] = s * span
    d[k + 2] = (n.x * s - t.x) * span
    d[k + 3] = (n.y * s - t.y) * span
    return k + 4
  }

  private readPlanes(m: Float32Array) {
    const { planes } = this
    for (let i = 0; i < 6; i++) {
      const row = i >> 1
      const sign = i & 1 ? -1 : 1
      for (let c = 0; c < 4; c++) planes[i * 4 + c] = m[c * 4 + 3] + sign * m[c * 4 + row]
    }
  }

  setFocus(x: number, z: number) {
    this.focus[0] = x
    this.focus[1] = z
    this.isReady = this.filled = false
    this.groundAt = Infinity
    this.speed[0] = this.speed[1] = 0
    this.keepNear(x, z, -5)
    this.sendHeights()
  }
  private keepNear(x: number, z: number, priority: number) {
    const [tx, ty] = worldToTile(
      this.q.maxHeightZ - 1,
      clamp(x, BOUNDS[0], BOUNDS[2] - 1),
      clamp(z, BOUNDS[1], BOUNDS[3] - 1),
    )
    return this.ensure(this.q.maxHeightZ - 1, Math.floor(tx), Math.floor(ty), priority)
  }

  /**
   * Call once per frame before the main pass; leaves the default framebuffer bound.
   * render = false only loads: no draw calls while programs are still being linked.
   */
  update(f: FrameState, render = true) {
    const { cam, look, q, stats } = this
    this.frame++
    this.time = (performance.now() - this.started) / 1000
    const p = f.camera.pos
    const r = f.camera.rot
    if (f.dt > 0) {
      const vx = (p[0] - this.last[0]) / f.dt
      const vz = (p[2] - this.last[2]) / f.dt
      const teleport = Math.hypot(vx, vz) > 2000
      this.speed[0] = teleport ? 0 : this.speed[0] * 0.9 + vx * 0.1
      this.speed[1] = teleport ? 0 : this.speed[1] * 0.9 + vz * 0.1
    }
    for (let i = 0; i < 3; i++) this.last[i] = cam[i] = p[i]
    look[0] = -2 * (r[0] * r[2] + r[3] * r[1])
    look[2] = -(1 - 2 * (r[0] * r[0] + r[1] * r[1]))
    const tile = worldToTile(SNAP_Z, p[0], p[2])
    for (let i = 0; i < 2; i++) {
      this.snapped[i] = Math.round(tile[i] * 1024) / 1024
      this.shift[i] = (this.snapped[i] - tile[i]) * tileSize(SNAP_Z)
    }
    this.readPlanes(f.viewProj)
    this.upload()

    const t0 = performance.now()
    this.blocks.begin()
    this.wantNodes.length = this.wantScores.length = 0
    this.roomy = this.pictures.busy + this.kept < this.pictures.size * 0.9
    this.pictures.begin()
    this.count = this.satisfied = this.kept = 0
    this.keepNear(p[0], p[2], -2)
    this.keepNear(p[0] + this.speed[0] * 6, p[2] + this.speed[1] * 6, -1)
    for (const n of this.roots) this.visit(n, null, 1)
    this.sendHeights()
    this.sendImages()

    // Detail follows the resolution of the picture tiles, limited by the pools and the triangle budget.
    const focal =
      (Math.abs(f.viewProj[1]) + Math.abs(f.viewProj[5]) + Math.abs(f.viewProj[9])) * 0.5 * f.height
    const ideal = clamp((focal / 256) * Math.sqrt(2.2 / q.terrainError), 1.9, 6)
    const load = Math.max(
      this.count / this.nodeTarget,
      this.pictures.busy / (this.pictures.size * 0.85),
    )
    if (load > 1) this.lod *= load > 1.15 ? 0.97 : 0.995
    else if (load < 0.9) this.lod *= 1.004
    this.lod = clamp(this.lod, 1.7, ideal)
    stats.selectMs = performance.now() - t0
    stats.nodes = this.count
    stats.triangles = (this.count * this.indexCount) / 3
    stats.blocks = this.blocks.map.size
    stats.images = this.pictures.map.size
    stats.lod = this.lod
    stats.pendingImages = this.jobs.size
    stats.pendingHeights = this.wishes.size
    if (this.stripsDone === 12)
      this.overviewFade = Math.min(1, this.overviewFade + (this.isReady ? f.dt / FADE : 1))
    this.checkReady()
    if (this.roots.length && render)
      this.reliefMap.update(p[0], p[2], this.time, this.blocks.map.values(), this.heightTex)
  }

  // ---------------------------------------------------------------- drawing

  draw() {
    const { gl, program, count, cam } = this
    if (!count || !program.ready()) return
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.instances.byteLength, gl.DYNAMIC_DRAW)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.instances, 0, count * FLOATS)
    program.use()
    const bind = (unit: number, name: string, target: number, texture: WebGLTexture | null) => {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(target, texture)
      gl.uniform1i(program.u(name), unit)
    }
    bind(0, 'uHeights', gl.TEXTURE_2D_ARRAY, this.heightTex)
    bind(1, 'uSurfaces', gl.TEXTURE_2D_ARRAY, this.surfaceTex)
    bind(2, 'uImages', gl.TEXTURE_2D_ARRAY, this.imageTex)
    bind(3, 'uOverview', gl.TEXTURE_2D, this.overviewTex ?? this.stagingTex)
    if (this.detailTex) bind(4, 'uDetail', gl.TEXTURE_2D, this.detailTex)
    this.bindRelief()
    const K = this.lod
    // The end of a range must be fully morphed; its start must lie beyond the edge of the finer neighbour.
    const start = clamp(1 + 1.42 / K, 1.5, 1.82)
    gl.uniform3f(program.u('uLod'), this.q.gridSize, 1.98 * K, 1 / ((1.98 - start) * K))
    gl.uniform2f(program.u('uShift'), this.shift[0], this.shift[1])
    gl.uniform4f(
      program.u('uOverviewBox'),
      BOUNDS[0] - cam[0],
      BOUNDS[1] - cam[2],
      1 / (BOUNDS[2] - BOUNDS[0]),
      1 / (BOUNDS[3] - BOUNDS[1]),
    )
    gl.uniform1f(program.u('uHasOverview'), this.overviewFade)
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.enable(gl.CULL_FACE)
    gl.cullFace(gl.BACK)
    gl.bindVertexArray(this.vao)
    gl.drawElementsInstanced(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_SHORT, 0, count)
    gl.bindVertexArray(null)
  }

  updateRelief(sunDir: Vec3) {
    this.reliefMap.setSun(sunDir)
  }
  bindRelief() {
    this.reliefMap.bind()
  }

  // ---------------------------------------------------------------- ground queries

  /** Height at tile coordinates of zoom z from blocks no deeper than zMax. */
  private sample(zMax: number, z: number, tx: number, ty: number): number {
    const n = 2 ** (z - ROOT_Z)
    tx = clamp(tx, ROOT_X0 * n, (ROOT_X0 + ROOT_NX) * n - 1e-6)
    ty = clamp(ty, ROOT_Y0 * n, (ROOT_Y0 + ROOT_NY) * n - 1e-6)
    const memo = this.lastBlock
    for (let b = zMax; b >= TOP; b--) {
      const s = 2 ** (b - z)
      const u = tx * s
      const v = ty * s
      const x = Math.floor(u)
      const y = Math.floor(v)
      const block =
        memo && memo.z === b && memo.x === x && memo.y === y ? memo : this.blocks.get(tileKey(b, x, y))
      if (!block) continue
      this.lastBlock = block
      return bilinear(block.grid, (u - x) * 256, (v - y) * 256)
    }
    return 0
  }
  private blockAt(x: number, z: number): Block | null {
    const [tx, ty] = worldToTile(12, x, z)
    for (let b = this.q.maxHeightZ - 1; b >= TOP; b--) {
      const s = 2 ** (b - 12)
      const block = this.blocks.get(tileKey(b, Math.floor(tx * s), Math.floor(ty * s)))
      if (block) return block
    }
    return null
  }
  heightAt(x: number, z: number): number {
    const [tx, ty] = worldToTile(
      12,
      clamp(x, BOUNDS[0], BOUNDS[2] - 1),
      clamp(z, BOUNDS[1], BOUNDS[3] - 1),
    )
    const h = this.sample(this.q.maxHeightZ - 1, 12, tx, ty)
    return Number.isFinite(h) ? h : 0
  }
  waterAt(x: number, z: number): boolean {
    const b = this.blockAt(x, z)
    if (!b?.shore) return false
    const [tx, ty] = worldToTile(b.z, x, z)
    const i = clamp(Math.round((tx - b.x) * 256), 0, 256)
    const j = clamp(Math.round((ty - b.y) * 256), 0, 256)
    return b.shore[j * SIDE + i] > 0
  }
  levelAt(x: number, z: number): number {
    const b = this.blockAt(x, z)
    return b ? b.z + 1 : -1
  }

  /** Mountains with their overview colours are a picture already; the rest sharpens while it fades in. */
  private checkReady() {
    if ((this.filled && this.isReady) || !this.roots.length) return
    const { time } = this
    const [x, z] = this.focus
    this.keepNear(x, z, -5)
    const share = this.count ? this.satisfied / this.count : 0
    if (this.groundAt === Infinity && this.levelAt(x, z) >= 11) this.groundAt = time
    const waited = time - this.groundAt
    this.filled ||= share > 0.6 || waited > 6
    if (this.isReady || !this.program.ready() || !this.count) return
    const settled = this.overviewSettled && (!this.reliefMap.enabled || this.relief.size > 0)
    this.isReady = (settled && waited >= 0 && (share > FIRST_SHARE || waited > 0.6)) || time > 12
  }
  progress(): LoadProgress {
    if (this.isReady) return { value: 1, ready: true }
    const [x, z] = this.focus
    const depth = this.roots.length
      ? clamp((this.levelAt(x, z) - 7) / (this.q.maxHeightZ - 7), 0, 1)
      : 0
    const pictures = this.count ? this.satisfied / this.count : 0
    const value =
      (this.roots.length ? 0.25 : 0) +
      depth * 0.3 +
      (this.overviewSettled ? 0.15 : 0) +
      Math.min(1, pictures / FIRST_SHARE) * 0.3
    return { value: Math.min(0.99, value), ready: false }
  }

  dispose() {
    const { gl } = this
    this.disposed = true
    removeEventListener('online', this.online)
    for (const w of this.workers) w.terminate()
    for (const i of this.newImages) i.bitmap.close()
    for (const s of this.newStrips) s.close()
    for (const t of [
      this.heightTex,
      this.surfaceTex,
      this.imageTex,
      this.stagingTex,
      this.overviewTex,
      this.detailTex,
    ])
      gl.deleteTexture(t)
    for (const s of this.staging) gl.deleteFramebuffer(s)
    for (const b of this.buffers) gl.deleteBuffer(b)
    gl.deleteVertexArray(this.vao)
    this.program.dispose()
    this.reliefMap.dispose()
  }
}
const NOTHING = new Uint8Array(0)
