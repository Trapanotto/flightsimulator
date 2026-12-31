import { mesh, program } from '../engine/gl.js'
import { UploadBudget } from '../engine/upload-budget.js'
import { request } from './world.js'
import { viewGLSL } from '../engine/sky-core.js'
import { cityHorizon, districtLimits, districts, StreamPace } from './district-grid.js'
import { speciesGLSL } from './forest-species.js'
import { photoGLSL } from './photo-atlas.js'
import { smooth, envelope, retarget } from './stream-city.js'
import {
  terrainPlan,
  terrainHeights,
  roofPlan,
  roofMask,
  shellVertex,
  shellFragment,
  copseVertex,
  copseFragment,
} from './district-shaders.js'

function treesGPU(gl, trees) {
  const buffer = gl.createBuffer(),
    vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, trees, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 4, gl.SHORT, false, 8, 0)
  gl.vertexAttribDivisor(0, 1)
  gl.bindVertexArray(null)
  return {
    draw() {
      gl.bindVertexArray(vao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, trees.length / 4)
    },
    dispose() {
      gl.deleteBuffer(buffer)
      gl.deleteVertexArray(vao)
    },
  }
}
export class Districts {
  constructor(gl, lowPower = false) {
    this.gl = gl
    this.lowPower = lowPower
    this.terrain = program(gl, terrainPlan, terrainHeights)
    this.roofs = program(gl, roofPlan, roofMask)
    this.trees = program(gl, viewGLSL + speciesGLSL + copseVertex, viewGLSL + copseFragment)
    this.shells = program(gl, viewGLSL + photoGLSL + shellVertex, viewGLSL + shellFragment)
    this.frame = gl.createFramebuffer()
    this.atlasTex = gl.createTexture()
    this.tiles = new Map()
    this.pending = new Map()
    this.failed = new Map()
    this.pace = new StreamPace()
    this.queue = []
    this.uploads = new UploadBudget()
    this.next = 0
    this.clock = 0
    this.rendered = 0
    this.received = 0
    this._targets = new Set()
    this._clear4 = new Float32Array(4)
    this._off2 = new Float32Array(2)
    this._obs4 = new Float32Array(4)
    this._rev2 = new Float32Array(2)
    this._rng2 = new Float32Array(2)
    this._terrainU = { atlas: null }
    this._roofsU = { atlas: null, observer: this._obs4 }
    this._shellU = {}
    this._treeU = {}
    this._copses = []
  }
  clear() {
    this.active = false
    this.worker?.terminate()
    this.worker = null
    for (const { ctrl } of this.pending.values()) ctrl.abort()
    this.pending.clear()
    for (const t of this.tiles.values()) {
      t.gpu?.dispose()
      t.plants?.dispose()
    }
    this.tiles.clear()
    this.failed.clear()
    this.uploads.clear()
    this.queue = []
    this.rendered = this.received = this.next = 0
    this.atlas = null
  }
  retain(now) {
    for (const t of this.tiles.values()) if (t.fade > 0.91) retarget(t, true, now)
  }
  pump() {
    while (
      this.worker &&
      this.queue.length &&
      this.pending.size < (this.tiles.size > 5 && this.loadingNear ? 1 : this.pace.workers)
    ) {
      const tile = this.queue.shift(),
        { key, url } = tile
      if (this.tiles.has(key) || this.pending.has(key) || this.failed.get(key) > performance.now())
        continue
      const ctrl = new AbortController(),
        start = performance.now()
      this.pending.set(key, { tile, ctrl })
      request(url, ctrl.signal, tile.score < 1550 ? 'high' : 'low')
        .then((r) => r.arrayBuffer())
        .then((buffer) => {
          if (ctrl.signal.aborted) return
          this.pace.record(performance.now() - start, buffer.byteLength)
          this.received += buffer.byteLength
          this.worker.postMessage({ key, buffer }, [buffer])
        })
        .catch(() => {
          if (ctrl.signal.aborted) return
          this.pending.delete(key)
          this.failed.set(key, performance.now() + 42000)
          this.pump()
        })
    }
  }
  receive({ data }) {
    const { key, count, vertices, indices, stops, error } = data
    const task = this.pending.get(key)
    if (!task) return
    this.pending.delete(key)
    if (error) {
      this.failed.set(key, performance.now() + 120000)
      console.warn('Gebäudegrundrisse', error)
    } else {
      const trees = data.trees
      const tile = task.tile
      const prio = tile.score ?? 10
      this.uploads.push(
        prio,
        () => {
          if (!this.worker || this.tiles.has(key)) return
          const gpu = count ? mesh(this.gl, vertices, indices, [4, 2]) : null
          const plants = trees.length ? treesGPU(this.gl, trees) : null
          this.tiles.set(key, {
            ...tile,
            plants,
            gpu,
            count,
            stops,
            changed: this.clock,
            last: this.clock,
            start: 0,
            wanted: true,
            fade: 0,
          })
        },
        undefined,
        key,
      )
    }
    this.pump()
  }
  prepare(world, cam, q, agl, motion, clock, detail) {
    this.clock = clock
    this.rendered = 0
    this.uploads.drain(2.0, false, 2)
    this.loadingNear = detail.size < 55
    this.active = false
    if (this.disabled || !world.ready || agl > 5920) {
      this.queue.length = 0
      return
    }
    if (!this.worker) {
      this.worker = new Worker(new URL('./district.worker.js', import.meta.url), { type: 'module' })
      this.worker.onmessage = (e) => this.receive(e)
      this.worker.onerror = (e) => {
        console.warn('Fernansicht', e.message)
        this.disabled = true
        this.clear()
        e.preventDefault()
      }
    }
    if (clock >= this.next || this.quality !== q) {
      this.next = clock + 470
      this.quality = q
      this.queue = districts(world.grid, cam, q, motion)
      const targets = this._targets
      targets.clear()
      for (let i = 0; i < this.queue.length; i++) targets.add(this.queue[i].key)
      for (const [key, t] of this.tiles) retarget(t, targets.has(key), clock)
      this.pump()
    }
    const height = 1 - smooth((agl - 3250) / 2400)
    for (const [key, t] of this.tiles) {
      const alpha = envelope(t, clock)
      t.fade += Math.max(-0.055, Math.min(0.055, alpha * height - t.fade))
      if (
        !t.wanted &&
        !alpha &&
        !t.fade &&
        (clock - t.last > 25000 || this.tiles.size > districtLimits[q] + 10)
      ) {
        t.gpu?.dispose()
        t.plants?.dispose()
        this.tiles.delete(key)
      } else if ((t.gpu || (q && t.plants)) && t.fade > 0.001) this.active = true
    }
    if (this.active) this.plan(world, cam, q, detail)
  }
  plan(world, cam, q, detail) {
    const gl = this.gl
    const maxTex =
      (typeof gl.getParameter === 'function' && Number(gl.getParameter(gl.MAX_TEXTURE_SIZE))) || 4096
    const qi = q === 3 ? 3 : q === 2 ? 2 : q === 1 ? 1 : 0
    const size = Math.min(maxTex, qi === 0 && this.lowPower ? 768 : [1280, 2048, 3072, 4096][qi]),
      radius = cityHorizon[qi] + 600
    const unit = (2 * radius) / size
    const snap = (x) => Math.round(x / unit) * unit
    const [x, , z] = cam.pos
    if (
      this.atlas &&
      this.size === size &&
      this.clock - this.lastPlan < 90 &&
      Math.hypot(x - this.atlas[0], z - this.atlas[1]) < 197
    )
      return
    const reuse =
      this.atlas &&
      this.size === size &&
      Math.hypot(x - this.atlas[0], z - this.atlas[1]) < 197 &&
      this.clock - this.lastPlan < 300
    const previous = reuse ? this.observer : [x, z]
    this.observer = [x, z]
    const atlas = (this.atlas = [snap(x), snap(z), 1 / radius])
    this.lastPlan = this.clock
    gl.activeTexture(gl.TEXTURE0 + 17)
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
    if (size !== this.size) {
      this.size = size
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.atlasTex, 0)
    }
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.viewport(0, 0, size, size)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.DITHER)
    gl.disable(gl.BLEND)
    gl.clearBufferfv(gl.COLOR, 0, this._clear4)
    const terrainU = this._terrainU
    terrainU.atlas = atlas
    this.terrain.use(terrainU)
    const off2 = this._off2
    for (const t of world.casters) {
      if (t.x0 > x + radius || t.x0 + t.w < x - radius || t.z0 > z + radius || t.z0 + t.h < z - radius)
        continue
      off2[0] = t.x0
      off2[1] = t.z0
      this.terrain.set('offset', off2)
      t.gpu.draw(0, t.terrain.count)
    }
    gl.enable(gl.BLEND)
    gl.blendEquation(gl.MAX)
    gl.colorMask(false, false, true, true)
    const obs = this._obs4
    obs[0] = x
    obs[1] = z
    obs[2] = previous[0]
    obs[3] = previous[1]
    const roofsU = this._roofsU
    roofsU.atlas = atlas
    this.roofs.use(roofsU)
    const rev2 = this._rev2
    const rng2 = this._rng2
    for (const t of detail.values()) {
      if (t.trees || !t.range || (t.reveal <= 0.002 && !t.oldReveal)) continue
      rev2[0] = t.reveal
      rev2[1] = reuse ? (t.oldReveal ?? 0) : t.reveal
      rng2[0] = t.range
      rng2[1] = t.oldRange ?? t.range
      this.roofs.set('reveal', rev2)
      this.roofs.set('urbanRange', rng2)
      t.oldReveal = t.reveal
      t.oldRange = t.range
      t.draw()
    }
    gl.colorMask(true, true, true, true)
    gl.blendEquation(gl.FUNC_ADD)
    gl.disable(gl.BLEND)
    gl.enable(gl.DITHER)
    gl.enable(gl.DEPTH_TEST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.bindVertexArray(null)
    gl.activeTexture(gl.TEXTURE0 + 17)
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex)
    gl.activeTexture(gl.TEXTURE0)
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
  }
  draw(cam, u, q) {
    if (!this.active || !this.atlas) return
    const gl = this.gl,
      qi = q === 3 ? 3 : q === 2 ? 2 : q === 1 ? 1 : 0,
      shader = this.shells,
      horizon = cityHorizon[qi],
      // Beyond these shares only the larger buildings remain.
      [middle, coarse] = [
        [0.25, 0.55],
        [0.45, 0.74],
        [0.52, 0.79],
        [0.58, 0.84],
      ][qi]
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.enable(gl.POLYGON_OFFSET_FILL)
    gl.polygonOffset(0.75, 9)
    const shellU = Object.assign(this._shellU, u)
    shellU.atlas = this.atlas
    shellU.atlasTex = 17
    shellU.horizon = horizon
    shellU.atlasMix = Math.min(1, (this.clock - this.lastPlan) / 90)
    shader.use(shellU)
    const copses = this._copses
    copses.length = 0
    const cone = Math.cos(Math.atan(Math.hypot(cam.tan * cam.aspect, cam.tan)))
    for (const t of this.tiles.values()) {
      if (t.fade < 0.002) continue
      const [x, z, w, h] = t.rect
      const dx = x + w * 0.5 - cam.pos[0],
        dz = z + h * 0.5 - cam.pos[2]
      const distance = Math.hypot(dx, dz),
        near = Math.max(0, distance - t.radius)
      if (
        near >= horizon ||
        cam.f[0] * dx + cam.f[2] * dz + t.radius + Math.abs(cam.f[1]) * Math.max(1200, cam.pos[1]) <
          distance * cone
      )
        continue
      if (q && t.plants && near < horizon * 0.835) copses.push(t)
      if (!t.gpu) continue
      const count = t.stops[near > horizon * coarse ? 0 : near > horizon * middle ? 1 : 2]
      if (!count) continue
      shader.set('district', t.rect)
      shader.set('fade', t.fade)
      t.gpu.draw(0, count)
      this.rendered += count / 3
    }
    gl.disable(gl.POLYGON_OFFSET_FILL)
    if (copses.length) {
      const treeU = Object.assign(this._treeU, u)
      treeU.atlas = this.atlas
      treeU.atlasTex = 17
      treeU.horizon = horizon
      this.trees.use(treeU)
      for (const t of copses) {
        this.trees.set('district', t.rect)
        this.trees.set('fade', t.fade)
        t.plants.draw()
      }
      copses.length = 0
    }
    gl.disable(gl.BLEND)
  }
}
