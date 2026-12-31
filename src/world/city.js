import { RoofDepth } from './roof-depth.js'
import { Districts } from './districts.js'
import { PhotoAtlas, photoGLSL } from './photo-atlas.js'
import { landscapeGLSL } from '../engine/landlight.js'
import { vegetation, forestShader } from './forest.js'
import { mesh, program, texture } from '../engine/gl.js'
import { UploadBudget } from '../engine/upload-budget.js'
import { spans, riverFrame } from './limmat.js'
import { bridgeGeometry } from './bridges.js'
import { Quays } from './quays.js'
import { solid } from './solid.js'
import { numerals } from './old-town.js'
import { request } from './world.js'
import { viewGLSL } from '../engine/sky-core.js'
import { materialsGLSL } from '../engine/materials.js'

import { clamp, dot, sub } from '../engine/math.js'
import { getQualityTier } from '../core/quality.js'

// Keep decoded tiles in the cache when turning, but reject their draw calls
// outside the current three-dimensional camera frustum.
function bound(tile, points, stride) {
  const lo = [Infinity, Infinity, Infinity],
    hi = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < points.length; i += stride)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], points[i + k])
      hi[k] = Math.max(hi[k], points[i + k])
    }
  tile.mid = lo.map((a, i) => (a + hi[i]) * 0.5)
  tile.radius = points.length ? Math.hypot(...sub(hi, lo)) * 0.5 + (stride === 4 ? 56 : 2) : 0
  return tile
}
function visible(tile, camera) {
  const r = tile.radius
  if (!r) return false
  const m = tile.mid,
    p = camera.pos,
    f = camera.f,
    right = camera.r,
    u = camera.u
  const rx = m[0] - p[0],
    ry = m[1] - p[1],
    rz = m[2] - p[2]
  const z = f[0] * rx + f[1] * ry + f[2] * rz
  if (z + r <= 0) return false
  const x = camera.tan * camera.aspect,
    y = camera.tan
  return (
    Math.abs(rx * right[0] + ry * right[1] + rz * right[2]) < z * x + r * Math.hypot(1, x) &&
    Math.abs(rx * u[0] + ry * u[1] + rz * u[2]) < z * y + r * Math.hypot(1, y)
  )
}
import { buildingVertex, buildingDepth, buildingFragment } from './facades.js'
import {
  ranges,
  limits,
  cityHeight,
  envelope,
  retarget,
  arrivalDuration,
  visibilityRange,
  updateRange,
  smooth,
} from './stream-city.js'
const rangeForBridges = (q) => Math.min(2600, ranges[q])
const vert = viewGLSL + buildingVertex
const frag = viewGLSL + landscapeGLSL + materialsGLSL + photoGLSL + buildingFragment

export class Buildings {
  constructor(gl, lowPower = false) {
    this.gl = gl
    this.lowPower = lowPower
    this.dials = texture(gl, numerals())
    this.photos = new PhotoAtlas(gl)
    this.distant = new Districts(gl, lowPower)
    this.roofDepth = new RoofDepth(gl)
    this.shader = program(gl, vert, frag)
    this.depth = program(gl, vert, viewGLSL + buildingDepth)
    this.forest = forestShader(gl)
    this.bridges = []
    this.tiles = new Map()
    this.inflight = new Map()
    this.failed = new Map()
    this.id = 0
    this.transitioning = false
    this.clock = 0
    this.prev = performance.now()
    this.queue = []
    this.next = 0
    this.quays = null
    this.uploads = new UploadBudget()
    /** @type {Array<{ worker: Worker, load: number, jobs: Map<string, number> }>} */
    this.workers = []
    this.workerFailures = 0
    this._houses = []
    this._trees = []
    this._fading = []
    this._solid = []
    this._solidWhole = []
    this._solidDetail = []
    this._single = [null]
    this._configured = new Set()
    this._drawUniforms = {}
  }
  get worker() {
    return this.workers[0]?.worker ?? null
  }
  createWorkerSlot(index) {
    const worker = new Worker(new URL('./city.worker.js', import.meta.url), { type: 'module' })
    /** @type {{ worker: Worker, load: number, jobs: Map<string, number> }} */
    const slot = { worker, load: 0, jobs: new Map() }
    worker.onmessage = (e) => {
      const url = e.data?.url
      if (url && slot.jobs.delete(url)) slot.load = Math.max(0, slot.load - 1)
      this.receive(e.data)
    }
    worker.onerror = (e) => {
      e.preventDefault()
      this.workerFailures++
      console.warn('Gebäude-Worker neu gestartet:', e.message)
      const now = performance.now()
      for (const [jobUrl, jobId] of slot.jobs) {
        if (jobId === this.id) {
          this.inflight.delete(jobUrl)
          this.failed.set(jobUrl, now + 30000)
        }
      }
      slot.jobs.clear()
      slot.load = 0
      try {
        slot.worker.terminate()
      } catch {}
      if (this.workerFailures > 6) {
        this.disabled = true
        this.clear()
        return
      }
      if (this.workers[index] === slot) {
        this.workers[index] = this.createWorkerSlot(index)
        if (index === 0) this.next = 0
      }
    }
    return slot
  }
  clear() {
    for (const tile of this.structures()) tile.dispose()
    this.bridges = []
    this.tiles.clear()
    this.transitioning = false
    this.distant.clear()
    this.photos.clear()
    this.failed.clear()
    this.grid = null
    this.scan = null
    this.edge = 0
    for (const ctrl of this.inflight.values()) ctrl.abort()
    this.inflight.clear()
    this.queue = []
    this.next = 0
    this.quays = null
    this.uploads.clear()
    this.id++
    for (const slot of this.workers) {
      slot.jobs.clear()
      try {
        slot.worker.terminate()
      } catch {}
    }
    this.workers = []
  }
  receive(m) {
    if (m.id !== this.id) return
    const { url } = m
    if (m.list) {
      this.edge = m.edge
      this.urgent = new Set(
        m.list.filter((t) => t.dist < 480 && !t.url.endsWith('.i3dm')).map((t) => t.url),
      )
      this.queue = m.list.map((t) => t.url)
      const keep = new Set(this.queue),
        now = this.clock
      for (const [key, t] of this.tiles) retarget(t, keep.has(key), now)
      this.pump()
      return
    }
    this.inflight.delete(url)
    if (m.error) {
      console.warn('Gebäudekachel:', m.error)
      this.failed.set(url, performance.now() + 120000)
    } else if (m.manifest) this.next = 0
    else {
      const id = this.id
      const priority = this.urgent?.has(url) ? 0 : m.instances ? 5 : 2
      this.uploads.push(
        priority,
        () => {
          if (id !== this.id) return
          const tile = m.instances
            ? bound(vegetation(this.gl, m.instances), m.instances, 4)
            : bound(mesh(this.gl, m.vertices, m.indices, [3, 4, 3]), m.vertices, 10)
          const now = this.clock
          const distance =
            tile.radius && this.viewPosition
              ? Math.max(0, Math.hypot(...sub(tile.mid, this.viewPosition)) - tile.radius)
              : Infinity
          this.tiles.set(
            url,
            Object.assign(tile, {
              changed: now,
              last: now,
              wanted: true,
              start: 0,
              reveal: 0,
              intro: m.instances ? 1380 : arrivalDuration(distance, this.scan?.motion[2] ?? 0),
              buildings: m.count || 0,
              collider: m.collider,
            }),
          )
        },
        undefined,
        url,
      )
    }
    this.pump()
  }
  pump() {
    while (
      this.queue.length &&
      this.inflight.size < (this.urgent?.has(this.queue[0]) ? 5 : this.distant.pace.detail) &&
      this.worker
    ) {
      const url = this.queue.shift()
      if (this.inflight.has(url) || this.tiles.has(url) || this.failed.get(url) > performance.now())
        continue
      const ctrl = new AbortController(),
        id = this.id
      this.inflight.set(url, ctrl)
      request(url, ctrl.signal, this.urgent.has(url) ? 'high' : 'auto')
        .then((r) => r.arrayBuffer())
        .then((buffer) => {
          if (this.id !== id || !this.workers.length) return
          let slot = this.workers[0]
          if (!url.endsWith('.json') && this.workers.length > 1) {
            slot = this.workers[1]
            for (let i = 2; i < this.workers.length; i++) {
              if (this.workers[i].load < slot.load) slot = this.workers[i]
            }
          }
          slot.load++
          slot.jobs.set(url, id)
          slot.worker.postMessage({ id, url, buffer, grid: this.grid }, [buffer])
        })
        .catch(() => {
          if (this.id !== id) return
          this.inflight.delete(url)
          this.failed.set(url, performance.now() + 45000)
          this.pump()
        })
    }
  }
  *structures() {
    yield* this.tiles.values()
    yield* this.bridges
  }
  prepare(world, cam, settings, agl, motion) {
    this.transitioning = false
    this.viewPosition = cam.pos
    this.hour = settings.hour
    this.options = settings
    if (settings.buildings && world.blocked) return
    if (!settings.buildings || this.disabled) {
      if (this.worker || this.distant.worker) this.clear()
      return
    }
    const instant = performance.now()
    // A GPU stall or a background tab must not skip the entire fade.
    this.clock += Math.min(instant - this.prev, 70)
    this.prev = instant
    const qTier = getQualityTier(settings.quality)
    this.uploads.drain(qTier.cityUploadMs, !settings.buildings || agl > 3100, qTier.cityUploadCost)
    const now = this.clock
    if (agl > 3100) {
      this.queue.length = 0
      for (const t of this.structures()) t.reveal = 0
      this.distant.prepare(world, cam, settings.quality, agl, motion, now, this.tiles)
      return
    }
    if (!this.workers.length) {
      const { lat, lon, east, north } = world.grid
      this.grid = { lat, lon, east, north }
      const cores = navigator.hardwareConcurrency || 4
      const count = cores <= 4 || settings.quality === 0 ? 1 : clamp(Math.floor(cores / 3), 1, 3)
      this.workers = Array.from({ length: count }, (_, i) => this.createWorkerSlot(i))
    }
    const q = settings.quality
    const turned = this.scan && dot(cam.f, this.scan.forward) < 0.57
    if (turned || instant > this.next || this.quality !== q) {
      this.quality = q
      this.next = instant + 390
      const [lon, lat] = world.grid.geo(cam.pos)
      const scan = {
        lon,
        lat,
        motion,
        quality: settings.quality,
        forward: cam.f,
      }
      // On a fast look behind, refresh the retention window for the city we
      // just left, including tiles already displaced by forward motion.
      if (turned) {
        for (const t of this.tiles.values()) if (t.reveal > 0.91) retarget(t, true, now)
        this.distant.retain(now)
      }
      this.scan = scan
      this.workers[0]?.worker.postMessage({ scan, id: this.id })
    }

    const altitude = cityHeight(agl)
    if (!this.bridges.length) {
      this.shore = riverFrame(world.grid)
      const { x, z } = this.shore
      if (Math.hypot(cam.pos[0] - x, cam.pos[2] - z) < rangeForBridges(q) + 400) {
        this.quays ??= new Quays(this.gl)
        this.bridges = spans.map((span) => {
          const { vertices, indices } = bridgeGeometry(world.grid, span)
          return Object.assign(bound(mesh(this.gl, vertices, indices, [3, 4, 3]), vertices, 10), {
            name: span.name,
            collider: solid(vertices, indices),
            reveal: 0,
            changed: now,
            wanted: true,
            start: 0,
          })
        })
      }
    }
    for (const bridge of this.bridges) {
      bridge.range = rangeForBridges(q)
      const target = altitude * envelope(bridge, now)
      bridge.reveal += Math.max(-0.08, Math.min(0.08, target - bridge.reveal))
    }

    const qi = qTier.id
    const budget = limits[qi][0] + limits[qi][1] + qTier.cityExtraBudget
    for (const [key, tile] of this.tiles) {
      const amount = envelope(tile, now)
      if (!tile.wanted && !amount && (now - tile.last > 30000 || this.tiles.size > budget)) {
        tile.dispose()
        this.tiles.delete(key)
        continue
      }
      const target = amount * altitude
      const maxStep = tile.intro > 1460 ? 0.041 : 0.08
      tile.reveal += Math.max(-maxStep, Math.min(maxStep, target - tile.reveal))
      if (!tile.trees && tile.radius) {
        if (
          tile.reveal > 0.003 &&
          tile.reveal < 0.997 &&
          Math.hypot(...sub(tile.mid, cam.pos)) - tile.radius < 780
        )
          this.transitioning = true
        const aim = visibilityRange(
          this.scan,
          tile.mid[0] - cam.pos[0],
          tile.mid[2] - cam.pos[2],
          this.edge,
        )
        updateRange(tile, aim, now)
      }
    }
    this.distant.prepare(world, cam, q, agl, motion, now, this.tiles)
    this.photos.prepare(world, cam, q, this.lowPower)
    // Timber chalets are typical of the Bernese Oberland and the Valais.
    // Houses in the Engadin have thick, pale rendered walls.
    const [lon] = world.grid.geo(cam.pos)
    this.timber = 1 - 0.86 * smooth((lon - 9.35) / 0.25)
  }
  draw(cam, uniforms, q, mirror = false, target = null) {
    const u = this._drawUniforms
    Object.assign(u, uniforms, this.photos.uniforms)
    u.timberShare = this.timber ?? 1
    uniforms = u
    const houses = this._houses
    const trees = this._trees
    houses.length = 0
    trees.length = 0
    const qTier = getQualityTier(q)
    const range = qTier.cityRange
    for (const tile of this.structures()) {
      if (tile.reveal <= 0.003 || !visible(tile, cam)) continue
      const dist = Math.hypot(tile.mid[0] - cam.pos[0], tile.mid[2] - cam.pos[2]) - tile.radius
      if (dist > (tile.trees ? range * (mirror ? 0.42 : 0.69) : tile.range)) continue
      if (!tile.trees) houses.push(tile)
      else if (q) trees.push(tile)
    }
    const separate = !mirror && houses.length > 0 && this.distant.active && this.roofDepth.begin(target)
    if (!mirror) this.distant.draw(cam, uniforms, q)
    if (separate) this.roofDepth.restore(target)
    if (!houses.length && !trees.length) return
    const gl = this.gl
    if (houses.length > 0) {
      gl.activeTexture(gl.TEXTURE0 + 20)
      gl.bindTexture(gl.TEXTURE_2D, this.dials)
      gl.activeTexture(gl.TEXTURE0)
    }
    // Resolve the front surface first. Blending every wall separately would
    // expose rear facades through roofs and make dense blocks pop in faster.
    const configured = this._configured
    configured.clear()
    const draw = (shader, tiles) => {
      if (configured.has(shader)) shader.use()
      else {
        configured.add(shader)
        shader.use(uniforms)
        shader.set('civilHour', this.hour)
        shader.set('numerals', 20)
        shader.set('clipLevel', mirror ? uniforms.level - 0.1 : -12000)
      }
      for (const tile of tiles) {
        shader.set('urbanRange', tile.range)
        shader.set('reveal', tile.reveal)
        tile.draw()
      }
    }

    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    // A fading tile must not erase the solid facade behind it in the depth pass.
    // Resolve solid colour first and keep the shared depth for both passes.
    const resolve = (tiles, solid = false) => {
      if (!tiles.length) return
      if (solid) {
        draw(this.shader, tiles)
        return
      }
      gl.colorMask(false, false, false, false)
      draw(this.depth, tiles)
      gl.colorMask(true, true, true, true)
      gl.depthFunc(gl.EQUAL)
      draw(this.shader, tiles)
      gl.depthFunc(gl.LESS)
    }
    const fading = this._fading
    const solid = this._solid
    fading.length = 0
    solid.length = 0
    for (let i = 0; i < houses.length; i++) {
      const t = houses[i]
      if (t.reveal < 0.995) fading.push(t)
      else solid.push(t)
    }
    if (q) resolve(solid)
    else {
      // Light setting: complete tiles go front to back without a depth pass,
      // which would draw each of their triangles twice.
      const away = (t) => Math.hypot(t.mid[0] - cam.pos[0], t.mid[2] - cam.pos[2])
      const whole = this._solidWhole
      const detail = this._solidDetail
      whole.length = 0
      detail.length = 0
      for (let i = 0; i < solid.length; i++) {
        const t = solid[i]
        if (away(t) + t.radius < t.range * 0.65) whole.push(t)
        else detail.push(t)
      }
      whole.sort((a, b) => away(a) - away(b))
      resolve(whole, true)
      resolve(detail)
    }
    if (this.bridges.length && houses.some((t) => this.bridges.includes(t)))
      this.quays.render(this.shore, cam, uniforms, this.options, this.bridges[0].reveal, mirror)
    if (trees.length) {
      this.forest.use(uniforms)
      this.forest.set('urbanRange', range * 0.69)
      // Ripples hide single boughs: the reflection only needs closed crowns.
      const detailRange = mirror ? 1 : qTier.id >= 2 ? qTier.cityDetailRange : this.lowPower ? 240 : 365
      this.forest.set('detailRange', detailRange)
      for (const tile of trees) {
        const far =
          mirror ||
          Math.hypot(tile.mid[0] - cam.pos[0], tile.mid[1] - cam.pos[1], tile.mid[2] - cam.pos[2]) -
            tile.radius >
            detailRange
        this.forest.set('reveal', tile.reveal)
        tile.draw(far, cam, range * (mirror ? 0.42 : 0.69), detailRange)
      }
    }
    // Keep riverside pedestrians and trees in the underlay as well.
    // Fading neighbours have different arrival times. Composite far to near
    // so that each tile sees the already blended colour behind it. The depth
    // pass within a tile still rejects all but its foremost wall per pixel.
    if (fading.length) {
      fading.sort((a, b) => dot(b.mid, cam.f) - dot(a.mid, cam.f))
      const single = this._single
      for (const tile of fading) {
        single[0] = tile
        resolve(single)
      }
      single[0] = null
    }
    if (separate) this.roofDepth.merge()
    gl.disable(gl.BLEND)
  }
}
