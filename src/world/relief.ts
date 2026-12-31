import type { Vec3 } from '../core/math.ts'
import {
  createProgram,
  createTexture2D,
  fullscreenVS,
  UNIT,
  type GL,
  type Program,
} from '../render/gl.ts'
import { tileOrigin, tileSize } from '../core/geo.ts'

/** A height block as the relief map needs it: parent tile and layer in the height array. */
export interface ReliefBlock {
  z: number
  x: number
  y: number
  layer: number
}

const groundVS = `
uniform vec4 uRect; // corner and size in map units, w = layer
out vec2 vAt;
void main() {
  vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vAt = c * 256.0;
  gl_Position = vec4((uRect.xy + c * uRect.z) * 2.0 - 1.0, 0.0, 1.0);
}`
const groundFS = `
uniform sampler2DArray uHeights;
uniform vec4 uRect;
in vec2 vAt;
out vec4 color;
float h(ivec2 p) { return texelFetch(uHeights, ivec3(p, int(uRect.w)), 0).r; }
void main() {
  ivec2 i = min(ivec2(vAt), ivec2(255));
  vec2 f = vAt - vec2(i);
  color = vec4(mix(mix(h(i), h(i + ivec2(1, 0)), f.x), mix(h(i + ivec2(0, 1)), h(i + ivec2(1, 1)), f.x), f.y), 0.0, 0.0, 1.0);
}`
// Doubling march: after n passes g holds max(h(p + k d) - k drop) for k = 1..2^n.
const marchFS = `
uniform sampler2D uMap;
uniform vec4 uStep; // offset in uv, height drop, first pass
in vec2 vUv;
out vec4 color;
void main() {
  vec2 here = texture(uMap, vUv).rg;
  vec2 p = vUv + uStep.xy;
  vec2 there = texture(uMap, p).rg;
  bool inside = all(greaterThanEqual(p, vec2(0.0))) && all(lessThanEqual(p, vec2(1.0)));
  float far = inside ? (uStep.w > 0.5 ? there.r : there.g) - uStep.z : -9000.0;
  color = vec4(here.r, uStep.w > 0.5 ? far : max(here.g, far), 0.0, 1.0);
}`

/** Largest height difference that casts shadows. */
const MAX_RELIEF = 4300
/** Lit ground stays this far above the ceiling, matching the soft edge in terrainShadow. */
const BIAS = 30

/** Ground height and shadow ceiling around the camera, computed on the GPU over several frames. */
export class Relief {
  /** World box of the visible map; size 0 = nothing there yet. */
  readonly box = { x: 0, z: 0, size: 0 }
  private readonly gl: GL
  private readonly res: number
  private readonly edge: number
  private readonly ground: Program | null = null
  private readonly march: Program | null = null
  private readonly textures: WebGLTexture[] = []
  private readonly targets: WebGLFramebuffer[] = []
  private readonly vao: WebGLVertexArrayObject | null = null
  private readonly blank: WebGLTexture
  /** Index of the visible texture and of the one written last. */
  private front = 0
  private last = 1
  /** 0 = idle, 1 = ground pass due, n = march pass n - 1 is due. */
  private stage = 0
  private passes = 0
  private readonly next = { x: 0, z: 0, size: 0 }
  private readonly sun: Vec3 = [0, 0, 0]
  private readonly wantedSun: Vec3 = [0, 1, 0]
  private dirty = true
  private lastStart = -1e9
  constructor(gl: GL, res: number) {
    this.gl = gl
    this.res = res
    // 256 -> 60 km, 512 -> 72 km, 1024 -> 90 km.
    this.edge = res <= 256 ? 60000 : res <= 512 ? 72000 : 90000
    this.blank = createTexture2D(gl, 1, 1, { internal: gl.RG16F, format: gl.RG, type: gl.HALF_FLOAT })
    if (
      !res ||
      !(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'))
    )
      return
    this.vao = gl.createVertexArray()
    for (let i = 0; i < 3; i++) {
      const texture = createTexture2D(gl, res, res, {
        internal: gl.RG16F,
        format: gl.RG,
        type: gl.HALF_FLOAT,
      })
      const target = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, target)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
      this.textures.push(texture)
      this.targets.push(target)
    }
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    if (!ok) return
    this.ground = createProgram(gl, groundVS, groundFS)
    this.march = createProgram(gl, fullscreenVS, marchFS)
  }
  get enabled() {
    return this.march !== null
  }
  /** New heights arrived. */
  invalidate() {
    this.dirty = true
  }
  setSun(dir: Vec3) {
    this.wantedSun[0] = dir[0]
    this.wantedSun[1] = dir[1]
    this.wantedSun[2] = dir[2]
  }
  /** Runs at most two small passes. Leaves the default framebuffer bound and the viewport changed. */
  update(x: number, z: number, time: number, blocks: Iterable<ReliefBlock>, heights: WebGLTexture) {
    const { gl, ground, march, box, next, sun, wantedSun } = this
    if (!ground || !march || !ground.ready() || !march.ready()) return
    if (this.stage === 0) {
      const far =
        !box.size ||
        Math.max(Math.abs(x - box.x - box.size / 2), Math.abs(z - box.z - box.size / 2)) >
          box.size * 0.1
      const turned = sun[0] * wantedSun[0] + sun[1] * wantedSun[1] + sun[2] * wantedSun[2] < 0.99998
      const wait = time - this.lastStart
      if (!(far && wait > 0.3) && !(turned && wait > 0.1) && !(this.dirty && (wait > 2 || !box.size)))
        return
      this.begin(x, z, time)
    }
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)
    gl.disable(gl.SCISSOR_TEST)
    gl.viewport(0, 0, this.res, this.res)
    gl.bindVertexArray(this.vao)
    gl.activeTexture(gl.TEXTURE0)
    const texel = next.size / this.res
    if (this.stage === 1) {
      this.last = (this.front + 1) % 3
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets[this.last])
      gl.clearColor(0, 0, 0, 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, heights)
      ground.use()
      gl.uniform1i(ground.u('uHeights'), 0)
      // Coarse blocks first, finer ones on top.
      const list = [...blocks].sort((a, b) => a.z - b.z)
      for (const b of list) {
        const size = tileSize(b.z)
        if (b.z > 7 && size / 512 < texel / 4) continue
        const [bx, bz] = tileOrigin(b.z, b.x, b.y)
        if (
          bx > next.x + next.size ||
          bz > next.z + next.size ||
          bx + size < next.x ||
          bz + size < next.z
        )
          continue
        gl.uniform4f(
          ground.u('uRect'),
          (bx - next.x) / next.size,
          (bz - next.z) / next.size,
          size / next.size,
          b.layer,
        )
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      }
      this.stage = 2
    } else {
      march.use()
      gl.uniform1i(march.u('uMap'), 0)
      const flat = Math.hypot(sun[0], sun[2]) || 1e-4
      // One texel along the major axis per step keeps the interpolation sharp.
      const major = Math.max(Math.abs(sun[0]), Math.abs(sun[2])) || 1e-4
      const drop = (texel * Math.max(sun[1], flat * 0.01)) / major
      for (let n = 0; n < 2 && this.stage; n++) {
        const pass = this.stage - 2
        const k = pass === 0 ? 1 : 2 ** (pass - 1)
        const from = this.last
        const to = 3 - this.front - from
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.targets[to])
        gl.bindTexture(gl.TEXTURE_2D, this.textures[from])
        const lift = pass === 0 ? Math.max(0, BIAS - drop) : 0
        gl.uniform4f(
          march.u('uStep'),
          (sun[0] / major / this.res) * k,
          (sun[2] / major / this.res) * k,
          drop * k + lift,
          pass === 0 ? 1 : 0,
        )
        gl.drawArrays(gl.TRIANGLES, 0, 3)
        this.last = to
        this.stage++
        if (pass >= this.passes) {
          this.front = to
          box.x = next.x
          box.z = next.z
          box.size = next.size
          this.stage = 0
        }
      }
    }
    gl.bindVertexArray(null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  }
  private begin(x: number, z: number, time: number) {
    const { next, sun, wantedSun } = this
    const snap = (this.edge / this.res) * 8
    next.size = this.edge
    next.x = Math.round((x - this.edge / 2) / snap) * snap
    next.z = Math.round((z - this.edge / 2) / snap) * snap
    sun[0] = wantedSun[0]
    sun[1] = wantedSun[1]
    sun[2] = wantedSun[2]
    const reach = (MAX_RELIEF * Math.hypot(sun[0], sun[2])) / Math.max(sun[1], 0.02)
    const steps = Math.min(this.res, reach / (this.edge / this.res))
    this.passes = Math.max(1, Math.ceil(Math.log2(Math.max(2, steps))))
    this.dirty = false
    this.lastStart = time
    this.stage = 1
  }
  bind() {
    const { gl } = this
    gl.activeTexture(gl.TEXTURE0 + UNIT.relief)
    gl.bindTexture(gl.TEXTURE_2D, this.box.size ? this.textures[this.front] : this.blank)
  }
  dispose() {
    const { gl } = this
    for (const t of this.textures) gl.deleteTexture(t)
    for (const t of this.targets) gl.deleteFramebuffer(t)
    gl.deleteTexture(this.blank)
    gl.deleteVertexArray(this.vao)
    this.ground?.dispose()
    this.march?.dispose()
  }
}
