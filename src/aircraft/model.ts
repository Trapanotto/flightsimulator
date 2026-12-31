import type {
  AircraftId,
  AircraftSpec,
  FlightState,
  FrameState,
  Ground,
  Quality,
} from '../core/contracts.ts'
import {
  clamp,
  damp,
  DEG,
  normalize,
  quatMul,
  rotate,
  smoothstep,
  unrotate,
  type Quat,
  type Vec3,
} from '../core/math.ts'
import { createProgram, type GL, type Program } from '../render/gl.ts'
import { PART, PARTS, STRIDE, type MeshData } from './layout.ts'
import { bodyVS, depthFS, glassFS, glowFS, glowVS, groundFS, groundVS, paintFS } from './shaders.ts'
import { aircraft } from './specs.ts'
import workerUrl from './worker.ts?worker&url'

type AircraftView = 'outside' | 'cockpit'

const DETAIL = [0.9, 1.2, 1.7, 2.3]
const MAP = [256, 512, 1024, 1024]
const PATCH = 20
/** Ground shadow only below this height. */
const SHADOW_AGL = 150

interface Look {
  /** Centre of the self-shadow volume along the body axis. */
  middle: number
  /** Dial centre and radius, end of the airspeed scale in km/h. */
  panel: Vec3
  speed: number
  hair: number
  disc: readonly [number, number, number, number] | null
  blades: number
  /** Angle of the parked tail wheel aircraft and its main wheel contact point. */
  sit: number
  wheel: Vec3
  /** Position, size, red, green, blue, intensity, kind: 0 steady, 1 strobe, 2 beacon, 3 landing light. */
  lights: readonly (readonly [number, number, number, number, number, number, number, number, number])[]
}
const looks: Record<AircraftId, Look> = {
  trainer: {
    middle: 1.6,
    panel: [-0.2, 0.33, 0.068],
    speed: 320,
    hair: 0.7,
    disc: [0, 0.05, -2.2, 0.97],
    blades: 2,
    sit: 0,
    wheel: [0, 0, 0],
    lights: [
      [-5.54, 1.145, 0.02, 0.45, 1, 0.03, 0.02, 0.8, 0],
      [5.54, 1.145, 0.02, 0.45, 0.02, 1, 0.25, 0.8, 0],
      [0, 0.3, 5.4, 0.35, 1, 0.9, 0.75, 0.6, 0],
      [0, 1.82, 5.18, 0.7, 1, 0.05, 0.02, 1.2, 2],
      [-5.52, 1.17, 0.12, 1.1, 0.9, 0.95, 1, 2, 1],
      [5.52, 1.17, 0.12, 1.1, 0.9, 0.95, 1, 2, 1],
      [-3, 1.02, -0.46, 0.7, 1, 0.93, 0.8, 1.3, 3],
    ],
  },
  aero: {
    middle: 1.05,
    panel: [0, 0.39, 0.066],
    speed: 480,
    hair: 0.78,
    disc: [0, 0.08, -2.22, 1.02],
    blades: 3,
    sit: 8.6 * DEG,
    wheel: [0, -1.2, -0.84],
    lights: [
      [-4.04, -0.1, -0.02, 0.4, 1, 0.03, 0.02, 0.8, 0],
      [4.04, -0.1, -0.02, 0.4, 0.02, 1, 0.25, 0.8, 0],
      [0, 0.62, 4.66, 0.3, 1, 0.9, 0.75, 0.6, 0],
      [-4.03, -0.08, 0.08, 1, 0.9, 0.95, 1, 2, 1],
      [4.03, -0.08, 0.08, 1, 0.9, 0.95, 1, 2, 1],
    ],
  },
  jet: {
    middle: 0.05,
    panel: [-0.275, 0.375, 0.066],
    speed: 960,
    hair: 0.73,
    disc: null,
    blades: 0,
    sit: 0,
    wheel: [0, 0, 0],
    lights: [
      [-7.76, 0.15, 0.55, 0.6, 1, 0.03, 0.02, 0.8, 0],
      [7.76, 0.15, 0.55, 0.6, 0.02, 1, 0.25, 0.8, 0],
      [0, 0.77, 7.74, 0.45, 1, 0.9, 0.75, 0.6, 0],
      [0, 3.17, 7.3, 0.9, 1, 0.05, 0.02, 1.2, 2],
      [-7.76, 0.17, 0.7, 1.5, 0.9, 0.95, 1, 2, 1],
      [7.76, 0.17, 0.7, 1.5, 0.9, 0.95, 1, 2, 1],
      [0, -0.72, -6.3, 0.8, 1, 0.95, 0.85, 1.5, 3],
    ],
  },
}

/** Registration and dial faces, white on black in one channel. */
function drawAtlas(speed: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 512
  const c = canvas.getContext('2d')!
  c.fillRect(0, 0, 1024, 512)
  c.fillStyle = c.strokeStyle = '#fff'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  const font = 'system-ui, "Helvetica Neue", Arial, sans-serif'
  c.font = `italic 700 168px ${font}`
  c.fillText('HB-TRP', 512, 84)
  const face = (
    cx: number,
    marks: number,
    minor: number,
    from: number,
    range: number,
    text: (i: number) => string,
    unit: string,
  ) => {
    for (let i = 0; i <= marks * minor; i++) {
      const a = from + (range * i) / (marks * minor)
      const major = i % minor === 0
      const [s, k] = [Math.sin(a), -Math.cos(a)]
      c.lineWidth = major ? 7 : 3
      c.beginPath()
      c.moveTo(cx + s * 166, 336 + k * 166)
      c.lineTo(cx + s * (major ? 140 : 150), 336 + k * (major ? 140 : 150))
      c.stroke()
      c.font = `600 40px ${font}`
      if (major) c.fillText(text(i / minor), cx + s * 108, 338 + k * 108)
    }
    c.font = `500 26px ${font}`
    c.fillText(unit, cx, 336 + 58)
  }
  const step = speed / 8
  face(176, 8, 4, -2.6, 5.2, (i) => String((i * step) / 10), 'km/h × 10')
  face(528, 10, 5, 0, 2 * Math.PI, (i) => (i < 10 ? String(i) : ''), 'm × 100')
  return canvas
}

export class AircraftModel {
  private readonly gl: GL
  private readonly spec: AircraftSpec
  private readonly look: Look
  private readonly tier: number
  private readonly paint: Program
  private readonly glass: Program
  private readonly depth: Program
  private readonly glow: Program
  private readonly shade: Program
  private readonly buffers: WebGLBuffer[]
  private readonly vao: WebGLVertexArrayObject
  private readonly empty: WebGLVertexArrayObject
  private readonly patchVao: WebGLVertexArrayObject
  private readonly atlas: WebGLTexture
  private readonly map: WebGLTexture
  private readonly fbo: WebGLFramebuffer
  private readonly mapSize: number
  private worker: Worker | null = null
  private mesh: MeshData | null = null
  private count = 0
  private disposed = false

  // Reused per frame.
  private readonly partQ = new Float32Array(PARTS * 4)
  private readonly partT = new Float32Array(PARTS * 4)
  private readonly bodyMap = new Float32Array(12)
  private readonly worldMap = new Float32Array(12)
  private readonly spots = new Float32Array(32)
  private readonly tints = new Float32Array(32)
  private readonly patch = new Float32Array((PATCH + 1) ** 2 * 3)
  private readonly rot: Quat = [0, 0, 0, 1]
  private readonly offset: Vec3 = [0, 0, 0]
  private radius = 1
  private mapFrame = -1
  private view: AircraftView = 'outside'
  private poseTime = -1
  private lastAngle = 0
  private rate = 100
  private sitting = 0

  /** onFail: the mesh could not be built, usually because its code did not arrive. */
  constructor(gl: GL, quality: Quality, id: AircraftId, onFail: () => void) {
    this.gl = gl
    this.spec = aircraft.find((a) => a.id === id)!
    this.look = looks[id]
    this.tier = quality.tier
    const high = quality.tier >= 2
    const defines = {
      SELF: high,
      DETAIL: high,
      WINDOWS: high,
      TINT: id === 'trainer' ? 0.18 : id === 'aero' ? 0.14 : 0.5,
    }
    this.paint = createProgram(gl, bodyVS, paintFS(id), defines)
    this.glass = createProgram(gl, bodyVS, glassFS(id), defines)
    this.depth = createProgram(gl, bodyVS, depthFS(id), { ...defines, DEPTH: true })
    this.glow = createProgram(gl, glowVS, glowFS)
    this.shade = createProgram(gl, groundVS, groundFS)

    this.vao = gl.createVertexArray()!
    this.empty = gl.createVertexArray()!
    this.patchVao = gl.createVertexArray()!
    this.buffers = [0, 1, 2, 3].map(() => gl.createBuffer()!)
    this.setupPatch()

    this.atlas = gl.createTexture()!
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.atlas)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, drawAtlas(this.look.speed))
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    const aniso = high && gl.getExtension('EXT_texture_filter_anisotropic')
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8)

    this.mapSize = MAP[quality.tier]
    this.map = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.map)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, this.mapSize, this.mapSize)
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE],
      [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL],
    ])
      gl.texParameteri(gl.TEXTURE_2D, k, v)
    this.fbo = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.map, 0)
    gl.drawBuffers([gl.NONE])
    gl.readBuffer(gl.NONE)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)

    this.build(id, DETAIL[quality.tier], onFail)
  }

  private build(id: AircraftId, detail: number, onFail: () => void) {
    const fallback = async () => {
      this.worker?.terminate()
      this.worker = null
      await import(/* @vite-ignore */ workerUrl)
      const { buildAircraft } = globalThis as unknown as {
        buildAircraft: (id: AircraftId, detail: number) => MeshData
      }
      this.upload(buildAircraft(id, detail))
    }
    const plan = () => void fallback().catch(() => this.disposed || onFail())
    try {
      const worker = new Worker(workerUrl, { type: 'module' })
      this.worker = worker
      worker.onmessage = (e: MessageEvent<MeshData>) => {
        worker.terminate()
        this.worker = null
        this.upload(e.data)
      }
      worker.onerror = plan
      worker.postMessage({ id, detail })
    } catch {
      plan()
    }
  }

  private upload(mesh: MeshData) {
    if (this.disposed) return
    const { gl } = this
    gl.bindVertexArray(this.vao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[0])
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers[1])
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW)
    for (let i = 0; i < 3; i++) gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, STRIDE, 0)
    gl.vertexAttribPointer(1, 4, gl.SHORT, true, STRIDE, 12)
    gl.vertexAttribIPointer(2, 4, gl.UNSIGNED_BYTE, STRIDE, 20)
    gl.bindVertexArray(null)
    this.count = mesh.indices.length
    // The arrays now live on the GPU only.
    this.mesh = { ...mesh, vertices: new ArrayBuffer(0), indices: new Uint16Array(0) }
  }

  private setupPatch() {
    const { gl } = this
    const index: number[] = []
    for (let j = 0; j < PATCH; j++)
      for (let i = 0; i < PATCH; i++) {
        const a = j * (PATCH + 1) + i
        index.push(a, a + 1, a + PATCH + 1, a + 1, a + PATCH + 2, a + PATCH + 1)
      }
    gl.bindVertexArray(this.patchVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[2])
    gl.bufferData(gl.ARRAY_BUFFER, this.patch.byteLength, gl.DYNAMIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.buffers[3])
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW)
    gl.bindVertexArray(null)
  }

  ready(): boolean {
    return !!this.mesh && this.paint.ready()
  }

  /** Animates the parts once per frame. */
  private pose(frame: FrameState, state: FlightState, view: AircraftView, propAngle: number) {
    if (this.poseTime === frame.time && this.view === view) return this.place(frame, state)
    this.poseTime = frame.time
    this.view = view
    const { partQ, partT, look, spec } = this
    const turned = propAngle - this.lastAngle
    this.lastAngle = propAngle
    // A standing angle means pause: keep the blur.
    if (frame.dt > 0 && turned > 0) this.rate += (turned / frame.dt - this.rate) * 0.2
    for (let i = 0; i < PARTS; i++) {
      partQ.fill(0, i * 4, i * 4 + 3)
      partQ[i * 4 + 3] = 1
      partT.fill(0, i * 4, i * 4 + 3)
      partT[i * 4 + 3] = 1
    }
    const { aileron, elevator, rudder } = state.surfaces
    this.turn(PART.aileronL, clamp(aileron, -1, 1) * 20 * DEG)
    this.turn(PART.aileronR, -clamp(aileron, -1, 1) * 20 * DEG)
    this.turn(PART.elevator, -clamp(elevator, -1, 1) * 22 * DEG)
    this.turn(PART.rudder, clamp(rudder, -1, 1) * 24 * DEG)
    this.turn(PART.flapL, state.flaps * 32 * DEG)
    this.turn(PART.flapR, state.flaps * 32 * DEG)
    if (spec.retractable) {
      const up = 1 - clamp(state.gear, 0, 1)
      this.turn(PART.gearL, up * 88 * DEG)
      this.turn(PART.gearR, -up * 88 * DEG)
      this.turn(PART.gearN, up * 96 * DEG)
      if (up > 0.97) for (const p of [PART.gearN, PART.gearL, PART.gearR]) partT[p * 4 + 3] = 0
    }
    if (look.disc) {
      const p = PART.prop * 4
      const q = PART.blades * 4
      partQ[p + 2] = Math.sin(-propAngle / 2)
      partQ[p + 3] = Math.cos(-propAngle / 2)
      // Rotation about the propeller axis instead of the origin.
      const y = look.disc[1]
      partT[p] = y * Math.sin(-propAngle)
      partT[p + 1] = y * (1 - Math.cos(propAngle))
      partQ.copyWithin(q, p, p + 4)
      partT.copyWithin(q, p, p + 3)
      // The blurred disc takes over from the blades.
      if (this.rate > 42) partT[q + 3] = 0
    }
    partT[(view === 'cockpit' ? PART.outside : PART.inside) * 4 + 3] = view === 'cockpit' ? 0 : 1
    const sit =
      look.sit && state.onGround && !state.crashed && view === 'outside'
        ? smoothstep(26, 12, state.airspeed)
        : 0
    this.sitting += (sit - this.sitting) * damp(2.5, frame.dt)
    this.place(frame, state)
  }

  private place(frame: FrameState, state: FlightState) {
    const { rot, offset, look } = this
    const eye = frame.camera.pos
    for (let i = 0; i < 4; i++) rot[i] = state.rot[i]
    for (let i = 0; i < 3; i++) offset[i] = state.pos[i] - eye[i]
    const a = this.sitting * look.sit
    if (a < 1e-4 || this.view === 'cockpit') return
    // A tail wheel aircraft rests nose-high about its main wheels.
    const before = rotate([0, 0, 0], rot, look.wheel)
    quatMul(rot, rot, [Math.sin(a / 2), 0, 0, Math.cos(a / 2)])
    const after = rotate([0, 0, 0], rot, look.wheel)
    for (let i = 0; i < 3; i++) offset[i] += before[i] - after[i]
  }

  private turn(part: number, angle: number) {
    const hinge = this.mesh?.hinges[part]
    if (!hinge) return
    const { axis, origin } = hinge
    const s = Math.sin(angle / 2)
    const q: Quat = [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)]
    this.partQ.set(q, part * 4)
    const r = rotate([0, 0, 0], q, origin)
    for (let i = 0; i < 3; i++) this.partT[part * 4 + i] = origin[i] - r[i]
  }

  private aimMap(sun: Vec3) {
    const { spec, look, rot, view, bodyMap, worldMap } = this
    const inside = view === 'cockpit'
    const full = Math.max(spec.span, spec.length) * 0.53
    const radius = (this.radius = inside ? 1.5 : full)
    const s: Vec3 = [...sun]
    const r: Vec3 = normalize(Math.abs(s[1]) > 0.99 ? [1, 0, 0] : [s[2], 0, -s[0]])
    const u: Vec3 = [s[1] * r[2] - s[2] * r[1], s[2] * r[0] - s[0] * r[2], s[0] * r[1] - s[1] * r[0]]
    const c: Vec3 = inside ? [0, spec.eye[1] - 0.2, spec.eye[2] - 0.3] : [0, 0.3, look.middle]
    const axes: [Vec3, number][] = [
      [r, 0.5 / radius],
      [u, 0.5 / radius],
      [s, -0.5 / (full * 1.3)],
    ]
    const w = rotate([0, 0, 0], rot, c)
    axes.forEach(([axis, k], i) => {
      const b = unrotate([0, 0, 0], rot, axis)
      bodyMap.set(
        [b[0] * k, b[1] * k, b[2] * k, 0.5 - (b[0] * c[0] + b[1] * c[1] + b[2] * c[2]) * k],
        i * 4,
      )
      worldMap.set(
        [
          axis[0] * k,
          axis[1] * k,
          axis[2] * k,
          0.5 - (axis[0] * w[0] + axis[1] * w[1] + axis[2] * w[2]) * k,
        ],
        i * 4,
      )
    })
  }

  private body(program: Program) {
    const { gl } = this
    program.use()
    gl.uniform4fv(program.u('uPartQ'), this.partQ)
    gl.uniform4fv(program.u('uPartT'), this.partT)
    gl.uniform4fv(program.u('uShadowMap'), this.bodyMap)
    gl.uniform4fv(program.u('uRot'), this.rot)
    gl.uniform3fv(program.u('uPos'), this.offset)
    gl.uniform1f(program.u('uInside'), this.view === 'cockpit' ? 1 : 0)
    gl.uniform1i(program.u('uAtlas'), 0)
    gl.uniform1i(program.u('uMap'), 1)
  }
  private bindTextures() {
    const { gl } = this
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.map)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.atlas)
  }

  /**
   * Renders the small shadow map. Call before the scene target is bound: it
   * leaves its own framebuffer and viewport behind. Optional; without it only
   * the contact shadow remains.
   */
  prepare(frame: FrameState, state: FlightState, view: AircraftView, propAngle: number) {
    if (!this.ready() || !this.depth.ready() || frame.sunDir[1] < -0.03) return
    if (this.tier < 2 && (view === 'cockpit' || state.agl > SHADOW_AGL)) return
    const { gl } = this
    this.pose(frame, state, view, propAngle)
    this.aimMap(frame.sunDir)
    this.mapFrame = frame.time
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.viewport(0, 0, this.mapSize, this.mapSize)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.POLYGON_OFFSET_FILL)
    gl.polygonOffset(2, 4)
    this.body(this.depth)
    gl.bindVertexArray(this.vao)
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0)
    gl.bindVertexArray(null)
    gl.disable(gl.POLYGON_OFFSET_FILL)
  }

  /** Opaque parts, one draw call. Best before the terrain. */
  draw(frame: FrameState, state: FlightState, view: AircraftView, propAngle: number): void {
    if (!this.ready()) return
    const { gl, paint, look, spec } = this
    this.pose(frame, state, view, propAngle)
    this.body(paint)
    this.bindTextures()
    gl.uniform3f(paint.u('uMapInfo'), 1 / this.mapSize, this.mapFrame === frame.time ? 1 : 0, 0)
    gl.uniform1f(paint.u('uGear'), spec.retractable ? smoothstep(0.05, 0.3, state.gear) : 0)
    gl.uniform4f(paint.u('uPanel'), look.panel[0], look.panel[1], look.panel[2], look.hair)
    const altitude = Math.max(0, state.pos[1])
    gl.uniform4f(
      paint.u('uDials'),
      -2.6 + 5.2 * clamp((state.airspeed * 3.6) / look.speed, 0, 1.03),
      (altitude / 1000) * 2 * Math.PI,
      (altitude / 10000) * 2 * Math.PI,
      state.pitch,
    )
    gl.uniform2f(paint.u('uBank'), Math.sin(state.bank), Math.cos(state.bank))
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)
    gl.depthMask(true)
    // The cockpit always wins against the scene.
    if (view === 'cockpit') gl.depthRange(0, 0.02)
    gl.bindVertexArray(this.vao)
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0)
    gl.bindVertexArray(null)
    gl.depthRange(0, 1)
  }

  /** Glass, propeller disc and lights. Call after terrain, sky and scenery. */
  drawGlass(frame: FrameState): void {
    const { gl, glass, glow, look, view, mesh } = this
    if (!mesh || this.poseTime !== frame.time) return
    const inside = view === 'cockpit'
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE)
    gl.depthMask(false)
    if (inside) gl.depthRange(0, 0.02)
    this.bindTextures()
    const disc = () => {
      if (!look.disc || !glow.ready()) return
      const alpha = smoothstep(18, 45, this.rate)
      if (alpha <= 0) return
      glow.use()
      gl.bindVertexArray(this.empty)
      this.setGlow(inside)
      gl.uniform1f(glow.u('uDisc'), 1)
      gl.uniform3f(glow.u('uBlades'), look.blades, (frame.time * 7) % (2 * Math.PI), alpha)
      this.spots.set(look.disc, 0)
      gl.uniform4fv(glow.u('uSpot'), this.spots)
      gl.drawArrays(gl.TRIANGLES, 0, 6)
    }
    // Farther layer first.
    const nose = unrotate([0, 0, 0], this.rot, this.offset)[2] < 2
    if (nose || inside) disc()
    if (glass.ready()) {
      this.body(glass)
      gl.uniform3f(glass.u('uMapInfo'), 1 / this.mapSize, this.mapFrame === frame.time ? 1 : 0, 0)
      gl.enable(gl.CULL_FACE)
      gl.cullFace(inside ? gl.FRONT : gl.BACK)
      gl.bindVertexArray(this.vao)
      gl.drawElements(gl.TRIANGLES, mesh.glazing[1], gl.UNSIGNED_SHORT, mesh.glazing[0] * 2)
      gl.disable(gl.CULL_FACE)
    }
    if (!nose && !inside) disc()
    if (!inside && glow.ready()) this.drawLights(frame)
    gl.bindVertexArray(null)
    gl.depthRange(0, 1)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
  }

  private setGlow(inside: boolean) {
    const { gl, glow } = this
    gl.uniform4fv(glow.u('uRot'), this.rot)
    gl.uniform3fv(glow.u('uPos'), this.offset)
    gl.uniform1f(glow.u('uInside'), inside ? 1 : 0)
  }

  private drawLights(frame: FrameState) {
    const { gl, glow, look, spots, tints } = this
    // Bright in the dark, discreet in daylight.
    const dark = 1 - smoothstep(-0.08, 0.22, frame.sunDir[1])
    const toEye = unrotate([0, 0, 0], this.rot, this.offset)
    const beat = frame.time % 1.3
    const strobe = beat < 0.05 || (beat > 0.13 && beat < 0.18) ? 1 : 0
    const beacon = Math.max(0, Math.sin(frame.time * 4.4)) ** 6
    look.lights.forEach(([x, y, z, size, r, g, b, power, kind], i) => {
      let k = power * (0.35 + 0.65 * dark)
      if (kind === 1) k *= strobe
      else if (kind === 2) k *= beacon
      else if (kind === 3) {
        // Seen from ahead only.
        const d = Math.hypot(x + toEye[0], y + toEye[1], z + toEye[2])
        k *= smoothstep(0.3, 0.95, (z + toEye[2]) / d)
        if (this.spec.retractable)
          k *= this.partT[PART.gearN * 4 + 3] * this.partQ[PART.gearN * 4 + 3] ** 8
      }
      spots.set([x, y, z, size * (0.55 + 0.45 * dark)], i * 4)
      tints.set([r, g, b, k], i * 4)
    })
    glow.use()
    gl.bindVertexArray(this.empty)
    this.setGlow(false)
    gl.uniform1f(glow.u('uDisc'), 0)
    gl.uniform4fv(glow.u('uSpot'), spots)
    gl.uniform4fv(glow.u('uTint'), tints)
    gl.drawArrays(gl.TRIANGLES, 0, look.lights.length * 6)
  }

  /** Silhouette and contact shadow on the ground. Call after the terrain, before trees and sky. */
  drawShadow(frame: FrameState, state: FlightState, ground: Ground): void {
    if (state.agl > SHADOW_AGL || this.view === 'cockpit' || !this.ready() || !this.shade.ready())
      return
    const { gl, shade, spec, patch, offset } = this
    const sun = frame.sunDir
    const mapped = this.mapFrame === frame.time && sun[1] > 0.04
    const [px, py, pz] = state.pos
    // Where the shadow of the centre meets the ground.
    let t = 0
    if (mapped)
      for (let i = 0; i < 4; i++)
        t = clamp((py - ground.heightAt(px - sun[0] * t, pz - sun[2] * t)) / sun[1], 0, 1500)
    const contact = 0.62 * smoothstep(9, 0.5, state.agl - spec.gearHeight)
    const strength = mapped
      ? 0.62 * smoothstep(0.04, 0.16, sun[1]) * smoothstep(SHADOW_AGL, SHADOW_AGL * 0.7, state.agl)
      : 0
    if (contact <= 0 && strength <= 0) return
    const flat = Math.hypot(sun[0], sun[2]) || 1
    const ax = sun[0] / flat
    const az = sun[2] / flat
    const half = this.radius * 1.08
    const long = mapped ? Math.min(half / Math.max(sun[1], 0.12), half * 5) : half
    const eye = frame.camera.pos
    // Includes the point below the aircraft while the contact shadow is visible.
    const back = contact > 0 ? Math.max(long, t * flat + half) : long
    for (let j = 0, o = 0; j <= PATCH; j++)
      for (let i = 0; i <= PATCH; i++, o += 3) {
        const u = (i / PATCH) * 2 * half - half
        const v = (j / PATCH) * (back + long) - long
        const x = px - sun[0] * t + ax * v - az * u
        const z = pz - sun[2] * t + az * v + ax * u
        patch[o] = x - eye[0]
        patch[o + 1] = ground.heightAt(x, z) + 0.02 - eye[1]
        patch[o + 2] = z - eye[2]
      }
    const nose = rotate([0, 0, 0], this.rot, [0, 0, -1])
    const l = Math.hypot(nose[0], nose[2]) || 1
    shade.use()
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, this.map)
    gl.uniform1i(shade.u('uMap'), 1)
    gl.uniform4fv(shade.u('uLight'), this.worldMap)
    gl.uniform3fv(shade.u('uPos'), offset)
    // Penumbra of the sun disc plus a little scattering.
    gl.uniform4f(
      shade.u('uSoft'),
      (0.06 + t * 0.012) / (2 * this.radius),
      strength,
      contact,
      spec.span / 2,
    )
    gl.uniform4f(shade.u('uFlat'), nose[0] / l, nose[2] / l, 0, spec.length)
    gl.bindVertexArray(this.patchVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffers[2])
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, patch)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE)
    gl.disable(gl.CULL_FACE)
    gl.depthMask(false)
    gl.drawElements(gl.TRIANGLES, PATCH * PATCH * 6, gl.UNSIGNED_SHORT, 0)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(null)
  }

  dispose() {
    const { gl } = this
    this.disposed = true
    this.worker?.terminate()
    this.mesh = null
    for (const p of [this.paint, this.glass, this.depth, this.glow, this.shade]) p.dispose()
    for (const b of this.buffers) gl.deleteBuffer(b)
    for (const v of [this.vao, this.empty, this.patchVao]) gl.deleteVertexArray(v)
    gl.deleteTexture(this.atlas)
    gl.deleteTexture(this.map)
    gl.deleteFramebuffer(this.fbo)
  }
}
