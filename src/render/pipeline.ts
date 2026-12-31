import type { FrameState, Quality } from '../core/contracts.ts'
import { tonemapGLSL } from './atmosphere.ts'
import type { Clouds } from './clouds.ts'
import { frameGLSL } from './frame.ts'
import { createProgram, createTexture2D, fullscreenVS, type GL, type Program } from './gl.ts'

const LEVELS = 6

const downFS = `
uniform sampler2D uSource;
uniform vec3 uTexel; // half texel of the target, first level
in vec2 vUv;
out vec4 o;
vec4 tap(vec2 d) {
  vec3 c = textureLod(uSource, vUv + d * uTexel.xy, 0.0).rgb;
  // Weighting by brightness keeps single hot pixels from flickering.
  float w = uTexel.z > 0.5 ? 1.0 / (1.0 + max(c.r, max(c.g, c.b))) : 1.0;
  return vec4(c, 1.0) * w;
}
void main() {
  vec4 s = tap(vec2(0.0)) * 4.0 + tap(vec2(-1.0)) + tap(vec2(1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0));
  o = vec4(s.rgb / s.w, 1.0);
}`
const upFS = `
uniform sampler2D uSource;
uniform vec3 uTexel;
in vec2 vUv;
out vec4 o;
vec3 tap(float x, float y) { return textureLod(uSource, vUv + vec2(x, y) * uTexel.xy, 0.0).rgb; }
void main() {
  vec3 c = tap(-2.0, 0.0) + tap(2.0, 0.0) + tap(0.0, -2.0) + tap(0.0, 2.0)
    + 2.0 * (tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0));
  o = vec4(c / 12.0, 1.0);
}`
const finalFS =
  frameGLSL +
  tonemapGLSL +
  `
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec2 uMix; // bloom, sharpening
in vec2 vUv;
out vec4 o;
void main() {
  // The canvas keeps its size, the scene may be smaller.
  vec2 t = uViewport.zw;
  vec3 c = textureLod(uScene, vUv, 0.0).rgb;
  if (uMix.y > 0.0) {
    vec3 n = textureLod(uScene, vUv + vec2(0.0, t.y), 0.0).rgb, s = textureLod(uScene, vUv - vec2(0.0, t.y), 0.0).rgb;
    vec3 e = textureLod(uScene, vUv + vec2(t.x, 0.0), 0.0).rgb, w = textureLod(uScene, vUv - vec2(t.x, 0.0), 0.0).rgb;
    c = clamp(c + (c - 0.25 * (n + s + e + w)) * uMix.y, min(c, min(min(n, s), min(e, w))), max(c, max(max(n, s), max(e, w))));
  }
  if (uMix.x > 0.0) c = mix(c, textureLod(uBloom, vUv, 0.0).rgb, uMix.x);
  vec2 v = vUv - 0.5;
  c *= uSunColor.w * (1.0 - 0.38 * dot(v, v));
  c = tonemap(c);
  float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  o = vec4(c + (noise - 0.5) / 255.0, 1.0);
}`

/** Canvas size for a page size, and the factor by which it stays below the display's pixels. */
export function renderSize(
  q: Quality,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  scale: number,
) {
  const full = Math.max(1, cssWidth * dpr * cssHeight * dpr)
  const factor = Math.min(1, Math.sqrt(q.maxPixels / full)) * scale
  const limit = 4096 / Math.max(cssWidth * dpr, cssHeight * dpr, 1)
  const k = dpr * Math.min(factor, limit)
  const edge = (css: number) => Math.max(16, Math.round(css * k))
  return { w: edge(cssWidth), h: edge(cssHeight), factor }
}

interface Target {
  texture: WebGLTexture
  fbo: WebGLFramebuffer
  w: number
  h: number
}

export class Pipeline {
  private readonly gl: GL
  private readonly canvas: HTMLCanvasElement
  private readonly quality: Quality
  private readonly programs: Program[] = []
  private readonly vao: WebGLVertexArrayObject
  private readonly format: { internal: number; format: number; type: number }
  private readonly samples: number
  private sharpen = 0
  /** Pixels of the scene; the canvas can be larger. */
  sizeW = 0
  sizeH = 0
  private msaaFbo: WebGLFramebuffer | null = null
  private buffers: WebGLRenderbuffer[] = []
  private resolveFbo: WebGLFramebuffer | null = null
  /** Colour only, so that passes may read the depth texture. */
  private scene: Target | null = null
  private depth: WebGLTexture | null = null
  private bloom: Target[] = []

  constructor(gl: GL, canvas: HTMLCanvasElement, quality: Quality) {
    this.gl = gl
    this.canvas = canvas
    this.quality = quality
    this.vao = gl.createVertexArray()!
    const float = gl.getExtension('EXT_color_buffer_float')
    const half = float || gl.getExtension('EXT_color_buffer_half_float')
    this.format = half
      ? { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT }
      : { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE }
    this.samples = 0
    if (!quality.hdr) return
    const possible = gl.getInternalformatParameter(
      gl.RENDERBUFFER,
      this.format.internal,
      gl.SAMPLES,
    ) as Int32Array
    this.samples = Math.min(quality.msaa, possible?.length ? possible[0] : 0)
    this.programs.push(createProgram(gl, fullscreenVS, finalFS))
    if (quality.bloom && half)
      this.programs.push(createProgram(gl, fullscreenVS, downFS), createProgram(gl, fullscreenVS, upFS))
  }

  ready(): boolean {
    return this.programs.every((p) => p.ready())
  }

  /** The resolved scene depth, valid inside end(); null without HDR. */
  get depthTexture(): WebGLTexture | null {
    return this.depth
  }

  /** Cheap to call every frame; reallocates only when the pixel size really changes. */
  resize(cssWidth: number, cssHeight: number, dpr: number, scale: number) {
    const { w, h, factor } = renderSize(this.quality, cssWidth, cssHeight, dpr, scale)
    // Resizing the canvas makes the page wait for the GPU, so with own targets it keeps its size.
    const { hdr } = this.quality
    const out = hdr ? renderSize(this.quality, cssWidth, cssHeight, dpr, 1) : { w, h }
    this.sharpen = factor < 0.97 ? Math.min(0.5, 0.25 + (1 - factor) * 0.5) : 0.12
    if (w === this.sizeW && h === this.sizeH) return
    this.sizeW = w
    this.sizeH = h
    // Setting the size reallocates the drawing buffer even when it stays the same.
    if (this.canvas.width !== out.w) this.canvas.width = out.w
    if (this.canvas.height !== out.h) this.canvas.height = out.h
    if (hdr) this.allocate(w, h)
  }

  private allocate(w: number, h: number) {
    const { gl } = this
    this.free()
    gl.activeTexture(gl.TEXTURE0)
    this.scene = this.target(w, h, gl.LINEAR)
    this.depth = createTexture2D(gl, w, h, {
      internal: gl.DEPTH_COMPONENT24,
      format: gl.DEPTH_COMPONENT,
      type: gl.UNSIGNED_INT,
      filter: gl.NEAREST,
    })
    this.resolveFbo = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.resolveFbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.scene.texture, 0)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.depth, 0)
    if (this.samples > 1) {
      this.msaaFbo = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaaFbo)
      for (const [format, attachment] of [
        [this.format.internal, gl.COLOR_ATTACHMENT0],
        [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT],
      ]) {
        const buffer = gl.createRenderbuffer()!
        gl.bindRenderbuffer(gl.RENDERBUFFER, buffer)
        gl.renderbufferStorageMultisample(gl.RENDERBUFFER, this.samples, format, w, h)
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, attachment, gl.RENDERBUFFER, buffer)
        this.buffers.push(buffer)
      }
    }
    if (this.programs.length > 1)
      for (let i = 1; i <= LEVELS; i++) {
        const bw = w >> i
        const bh = h >> i
        if (bw < 4 || bh < 4) break
        this.bloom.push(this.target(bw, bh, gl.LINEAR))
      }
  }

  private target(w: number, h: number, filter: number): Target {
    const { gl } = this
    const texture = createTexture2D(gl, w, h, { ...this.format, filter })
    const fbo = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    return { texture, fbo, w, h }
  }

  /** Binds and clears the scene target. Depth test LEQUAL and depth writes are on afterwards. */
  begin() {
    const { gl } = this
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.quality.hdr ? (this.msaaFbo ?? this.resolveFbo) : null)
    gl.viewport(0, 0, this.sizeW, this.sizeH)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.depthMask(true)
    gl.colorMask(true, true, true, true)
    gl.disable(gl.BLEND)
    gl.clearColor(0, 0, 0, 1)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
  }

  end(frame: FrameState, clouds: Clouds | null) {
    const { gl, scene, sizeW: w, sizeH: h } = this
    if (!this.quality.hdr || !scene) return
    if (this.msaaFbo) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaaFbo)
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.resolveFbo)
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST)
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT])
    }
    clouds?.draw(frame, this.depth, scene.fbo)
    const [final, down, up] = this.programs
    if (!final.ready()) return
    gl.bindVertexArray(this.vao)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)
    gl.activeTexture(gl.TEXTURE0)
    const { bloom } = this
    const glow = bloom.length > 1 && down.ready() && up.ready()
    if (glow) {
      down.use()
      let source = scene
      for (let i = 0; i < bloom.length; i++) {
        this.pass(down, source, bloom[i], 0.5 / bloom[i].w, 0.5 / bloom[i].h, i ? 0 : 1)
        source = bloom[i]
      }
      up.use()
      gl.enable(gl.BLEND)
      // Each coarser level counts slightly more than the finer one; the sum stays normalised.
      gl.blendColor(0, 0, 0, 0.6)
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA)
      for (let i = bloom.length - 1; i > 0; i--)
        this.pass(up, bloom[i], bloom[i - 1], 0.5 / bloom[i].w, 0.5 / bloom[i].h, 0)
      gl.disable(gl.BLEND)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, this.canvas.width, this.canvas.height)
    final.use()
    gl.bindTexture(gl.TEXTURE_2D, scene.texture)
    if (glow) {
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, bloom[0].texture)
      gl.activeTexture(gl.TEXTURE0)
    }
    gl.uniform1i(final.u('uScene'), 0)
    gl.uniform1i(final.u('uBloom'), 1)
    gl.uniform2f(final.u('uMix'), glow ? 0.07 : 0, this.sharpen)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindVertexArray(null)
    gl.enable(gl.DEPTH_TEST)
  }

  private pass(program: Program, from: Target, to: Target, x: number, y: number, first: number) {
    const { gl } = this
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.fbo)
    gl.viewport(0, 0, to.w, to.h)
    gl.bindTexture(gl.TEXTURE_2D, from.texture)
    gl.uniform1i(program.u('uSource'), 0)
    gl.uniform3f(program.u('uTexel'), x, y, first)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  private free() {
    const { gl } = this
    for (const t of [this.scene, ...this.bloom]) {
      if (!t) continue
      gl.deleteTexture(t.texture)
      gl.deleteFramebuffer(t.fbo)
    }
    for (const b of this.buffers) gl.deleteRenderbuffer(b)
    gl.deleteTexture(this.depth)
    gl.deleteFramebuffer(this.resolveFbo)
    gl.deleteFramebuffer(this.msaaFbo)
    this.bloom = []
    this.buffers = []
    this.scene = this.depth = this.resolveFbo = this.msaaFbo = null
  }

  dispose() {
    this.free()
    for (const p of this.programs) p.dispose()
    this.gl.deleteVertexArray(this.vao)
  }
}
