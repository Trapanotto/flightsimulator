import type { FrameState, Quality } from '../core/contracts.ts'
import { atmosphereGLSL, cloudSlabGLSL } from './atmosphere.ts'
import { createProgram, createTexture2D, fullscreenVS, type GL, type Program } from './gl.ts'
import { halfFloatTargets, noiseGLSL } from './noise.ts'

/** Geometry closer than this (the own aircraft) neither blocks nor receives clouds. */
const NEAR = 90

const noiseFS =
  noiseGLSL +
  `
uniform float uSlice;
in vec2 vUv;
out vec4 o;
void main() {
  vec3 p = vec3(vUv, uSlice);
  float perlin = 0.5 + 0.75 * (gradient(p * 4.0, 4) + 0.5 * gradient(p * 8.0, 8) + 0.25 * gradient(p * 16.0, 16));
  float billow = cells(p * 5.0, 5) * 0.6 + cells(p * 11.0, 11) * 0.28 + cells(p * 23.0, 23) * 0.12;
  float shape = clamp((perlin * 0.35 + billow * 0.75 - 0.3) * 1.5, 0.0, 1.0);
  float detail = cells(p * 9.0, 9) * 0.55 + cells(p * 18.0, 18) * 0.3;
#if FINE
  detail += cells(p * 37.0, 37) * 0.15;
#endif
  o = vec4(shape, clamp(detail * DETAIL - 0.25, 0.0, 1.0), 0.0, 1.0);
}`

const marchFS =
  atmosphereGLSL +
  cloudSlabGLSL +
  `
uniform sampler2D uDepth;
uniform sampler3D uNoise;
uniform float uFrame;
uniform vec2 uJitter; // sub-texel offset in clip space, resolved by the temporal pass
in vec2 vUv;
layout(location = 0) out vec4 oColor; // premultiplied radiance, transmittance
layout(location = 1) out vec4 oDist;  // cloud distance km, scene distance km
// Negative results tell how far outside the cumulus field the point is.
float density(vec3 p, float h, float lod, bool fine) {
  vec2 f = cloudFieldLod(p.xz, max(lod - 0.5, 0.0));
  if (f.x <= 0.0) return f.x;
  f.x = min(f.x, 1.0);
  float y = (h - uWeather4.y) / (uWeather4.z - uWeather4.y);
  float top = (0.3 + 0.7 * f.y) * (0.35 + 0.65 * f.x);
  y /= top;
  if (y <= 0.0 || y >= 1.0) return 0.0;
  float body = f.x * smoothstep(0.0, 0.1, y) * (1.0 - y * y * y);
  vec3 q = vec3(p.x, h * 1.15, p.z) / 3600.0 + uCam.w * vec3(-0.0018, -0.0006, 0.0008);
  float d = min(body * 1.5, 1.0) - (1.0 - textureLod(uNoise, q, lod).r) * 0.7;
  if (fine && d > 0.0 && d < 0.6) {
    float e = textureLod(uNoise, q * 4.3, lod + 1.0).g;
    d -= (1.0 - e) * 0.42 * (1.0 - d * 1.667);
  }
  return clamp(d * (2.6 + 2.0 * y), 0.0, 1.0);
}
float hg(float g, float c) { return (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5); }
void main() {
  vec4 far = uInvViewProj * vec4(vUv * 2.0 - 1.0 + uJitter, 1.0, 1.0);
  vec3 d = normalize(far.xyz / far.w);
  float scene = 1e6;
#ifdef HDR
  float z = texelFetch(uDepth, ivec2(vUv * uViewport.xy), 0).r;
  if (z < 1.0) {
    vec4 w = uInvViewProj * vec4(vec3(vUv, z) * 2.0 - 1.0, 1.0);
    scene = length(w.xyz / w.w);
    if (scene < ${NEAR}.0) scene = 1e6;
  }
#endif
  oColor = vec4(0.0, 0.0, 0.0, 1.0);
  oDist = vec4(60.0, scene * 0.001, 0.0, 1.0);
  vec2 s = cloudSlab(d);
  s.y = min(min(s.y, scene), 70000.0);
  if (s.y <= s.x) return;
  oDist.r = (s.x + min(s.y - s.x, 1500.0) * 0.5) * 0.001;
  // Steps grow with distance; outside the clouds the field tells how far it is safe to leap.
  float leap = 330.0 / max(length(d.xz), 0.02);
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * uFrame, vec2(0.06711056, 0.00583715))));
  float r = s.x + jitter * (s.x + 1300.0) * PACE;
  float k = dot(d.xz, d.xz) / (2.0 * 6371000.0);
  float mu = dot(d, uSun.xyz);
  // Two lobes, softened for each order of scattering; units: uSunColor is irradiance / pi.
  vec3 phase = 0.25 * vec3(
    mix(hg(-0.25, mu), hg(0.72, mu), 0.62) + 0.35 * hg(0.93, mu),
    mix(hg(-0.12, mu), hg(0.4, mu), 0.62),
    mix(1.0, hg(0.2, mu), 0.6));
  float T = 1.0, mean = 0.0, fine = 1.0;
  vec3 L = vec3(0.0);
  vec3 sunStep = vec3(uSun.x, max(uSun.y, 0.03), uSun.z);
  for (int i = 0; i < STEPS; i++) {
    if (r > s.y) break;
    float dt = (r + 1300.0) * PACE * (1.0 + r * 0.00003) * fine, here = r;
    float h = uCam.y + (d.y + k * r) * r;
    vec3 p = vec3(uCam.x + d.x * r, h, uCam.z + d.z * r);
    float lod = clamp(log2(r * 0.00007), 0.0, 4.0);
    float den = density(p, h, lod, true);
    // Entering a cloud: go back and approach its surface with short steps.
    if (den > 0.0 && fine == 1.0) {
      fine = 0.25;
      r = max(r - dt * 3.0 * fine, s.x);
      continue;
    }
    r += max(dt, -den * leap);
    if (den <= 0.0) {
      fine = min(fine * 1.6, 1.0);
      continue;
    }
    float tau = 0.0, len = 270.0 / float(LIGHT), at = 0.0;
    for (int j = 0; j < LIGHT; j++) {
      vec3 q = p + sunStep * (at + len * 0.5);
      tau += max(density(q, q.y, lod + 0.5 * float(j) * 0.7, j < 2), 0.0) * len;
      at += len;
      len *= 1.9;
    }
    tau *= SIGMA;
    float y = clamp((h - uWeather4.y) / (uWeather4.z - uWeather4.y), 0.0, 1.0);
    float powder = mix(1.0 - 0.75 * exp(-den * 9.0 - tau * 0.7), 1.0, clamp(mu * 0.6 + 0.4, 0.0, 1.0));
    float sun = phase.x * exp(-tau) + phase.y * 0.72 * exp(-tau * 0.32) + phase.z * 0.6 * exp(-tau * 0.09);
    vec3 S = uSunColor.rgb * sun * 3.14159 * powder * 0.62
      + mix(uSkyDown.rgb * 0.8 + uSkyUp.rgb * 0.25, uSkyUp.rgb * 0.95, y) * (0.55 + 0.45 * exp(-den * 2.0));
    float tr = exp(-den * SIGMA * dt);
    float part = T * (1.0 - tr);
    L += S * part;
    mean += part * here;
    T *= tr;
    if (T < 0.012) { T = 0.0; break; }
  }
  if (T > 0.997) return;
  mean /= max(1.0 - T, 1e-4);
  vec3 rel = d * mean, air = airTransmittance(rel);
  float fade = smoothstep(70000.0, 52000.0, mean);
  L = L * air + airLight(d) * (1.0 - air) * (1.0 - T);
  oColor = vec4(min(L * fade, 60.0), mix(1.0, T, fade));
  oDist.r = mean * 0.001;
}`

const temporalFS =
  atmosphereGLSL +
  `
uniform sampler2D uNow;
uniform sampler2D uDist;
uniform sampler2D uHistory;
uniform mat4 uPrevViewProj;
uniform vec4 uShift; // camera movement plus wind since the last frame, w = history valid
in vec2 vUv;
out vec4 o;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy), hi = textureSize(uNow, 0) - 1;
  vec4 now = texelFetch(uNow, c, 0), m1 = now, m2 = now * now;
  float dist = texelFetch(uDist, c, 0).r;
  for (int i = 0; i < 9; i++) {
    if (i == 4) continue;
    ivec2 q = clamp(c + ivec2(i % 3 - 1, i / 3 - 1), ivec2(0), hi);
    vec4 v = texelFetch(uNow, q, 0);
    m1 += v; m2 += v * v;
    dist = min(dist, texelFetch(uDist, q, 0).r);
  }
  m1 /= 9.0;
  // Trade a little detail for a calm, soft picture.
#ifdef HDR
  now = mix(now, m1, 0.4);
#else
  now = mix(now, m1, 0.5);
#endif
  vec4 dev = sqrt(max(m2 / 9.0 - m1 * m1, 0.0)) * 1.4 + 0.004;
  vec4 far = uInvViewProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec4 prev = uPrevViewProj * vec4(normalize(far.xyz / far.w) * dist * 1000.0 + uShift.xyz, 1.0);
  vec2 uv = prev.xy / prev.w * 0.5 + 0.5;
  if (uShift.w < 0.5 || prev.w <= 0.0 || any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) {
    o = mix(now, m1, 0.6);
    return;
  }
  vec4 old = clamp(textureLod(uHistory, uv, 0.0), m1 - dev, m1 + dev);
#ifdef HDR
  o = mix(old, now, 0.08);
#else
  o = mix(old, now, 0.07);
#endif
}`

// Upsampling that only mixes cloud texels whose scene distance matches the full-resolution pixel.
const compositeFS =
  atmosphereGLSL +
  `
uniform sampler2D uDepth;
uniform sampler2D uCloud;
uniform sampler2D uDist;
uniform float uFade;
in vec2 vUv;
out vec4 o;
void main() {
  float z = texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r, scene = 1e3;
  if (z < 1.0) {
    vec4 w = uInvViewProj * vec4(vec3(vUv, z) * 2.0 - 1.0, 1.0);
    scene = length(w.xyz / w.w) * 0.001;
    if (scene < ${NEAR / 1000}) discard;
  }
  vec2 size = vec2(textureSize(uCloud, 0)), p = vUv * size - 0.5, f = fract(p);
  ivec2 b = ivec2(floor(p)), hi = ivec2(size) - 1;
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = 0; i < 4; i++) {
    ivec2 k = ivec2(i & 1, i >> 1), q = clamp(b + k, ivec2(0), hi);
    vec2 w2 = mix(1.0 - f, f, vec2(k));
    float gap = abs(log2(texelFetch(uDist, q, 0).g / scene));
    float w = (w2.x * w2.y + 0.002) / (0.02 + gap * gap * 4.0);
    vec4 c = texelFetch(uCloud, q, 0);
    // Bright rims would otherwise show the low-resolution grid after tone mapping.
    w /= 1.0 + uSunColor.w * max(c.r, max(c.g, c.b));
    sum += c * w;
    total += w;
  }
  o = mix(vec4(0.0, 0.0, 0.0, 1.0), sum / total, uFade);
  if (o.a > 0.999) discard;
}`

// Tiers 0 and 1: no scene depth to read, so each pixel is depth tested at the cloud's distance.
const layerFS =
  atmosphereGLSL +
  `
uniform sampler2D uCloud;
uniform sampler2D uDist;
uniform float uFade;
in vec2 vUv;
out vec4 o;
void main() {
  vec4 c = texture(uCloud, vUv);
  float alpha = 1.0 - c.a;
  if (alpha < 0.006) discard;
  o = vec4(encode(c.rgb / alpha).rgb, alpha * uFade);
  // The distances jitter from texel to texel; averaged, clouds meet a ridge in a smooth line.
  vec2 texel = 1.5 / vec2(textureSize(uDist, 0));
  float dist = 0.0;
  for (int i = 0; i < 9; i++)
    dist += texture(uDist, vUv + vec2(i % 3 - 1, i / 3 - 1) * texel).r;
  vec4 far = uInvViewProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec4 clip = uViewProj * vec4(normalize(far.xyz / far.w) * dist * 111.1, 1.0);
  gl_FragDepth = clamp(clip.z / clip.w * 0.5 + 0.5, 0.0, 1.0);
}`

/**
 * Ray-marched cumulus. Tiers 2 and 3: Pipeline.end() calls draw(). Without HDR, Sky owns an
 * instance and uses prepare() before and drawLayer() after the opaque geometry.
 */
export class Clouds {
  private readonly gl: GL
  private readonly scale: number
  private readonly supported: boolean
  private readonly flat: boolean
  /** Edge of the noise volume. */
  private readonly size: number
  private readonly programs: Program[] = []
  private readonly noise: WebGLTexture
  private readonly noiseFbo: WebGLFramebuffer
  private readonly vao: WebGLVertexArrayObject
  private slice = 0
  private width = 0
  private height = 0
  /** march colour, march distances, history A, history B */
  private textures: WebGLTexture[] = []
  private fbos: WebGLFramebuffer[] = []
  private flip = 0
  private count = 0
  private fade = 0
  private valid = false
  private readonly prevViewProj = new Float32Array(16)
  private readonly prevCam = new Float64Array(4)
  constructor(gl: GL, quality: Quality) {
    this.gl = gl
    this.flat = !quality.hdr
    this.size = this.flat ? 64 : 128
    this.scale = this.flat ? 4 - quality.tier : quality.cloudScale
    this.supported = halfFloatTargets(gl)
    this.noise = gl.createTexture()!
    this.noiseFbo = gl.createFramebuffer()!
    this.vao = gl.createVertexArray()!
    if (!this.supported) return
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_3D, this.noise)
    gl.texStorage3D(gl.TEXTURE_3D, 6, gl.RG8, this.size, this.size, this.size)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.REPEAT)
    this.programs = [
      createProgram(gl, fullscreenVS, noiseFS, {
        FINE: this.flat ? 0 : 1,
        DETAIL: this.flat ? 1.55 : 1.35,
      }),
      createProgram(gl, fullscreenVS, marchFS, {
        STEPS: [48, 64, 100, 160][quality.tier],
        PACE: [0.06, 0.05, 0.04, 0.03][quality.tier],
        SIGMA: this.flat ? 0.022 : 0.032,
        LIGHT: [3, 4, 5, 6][quality.tier],
      }),
      createProgram(gl, fullscreenVS, temporalFS),
      createProgram(gl, fullscreenVS, this.flat ? layerFS : compositeFS),
    ]
  }
  /** True once the shaders are linked; draw() then builds the noise over some frames and fades in. */
  ready(): boolean {
    return this.supported && this.programs.every((p) => p.ready())
  }
  private buildNoise() {
    const { gl } = this
    const [program] = this.programs
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.noiseFbo)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_3D, null)
    gl.viewport(0, 0, this.size, this.size)
    program.use()
    for (let i = 0; i < 3 && this.slice < this.size; i++, this.slice++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.noise, 0, this.slice)
      gl.uniform1f(program.u('uSlice'), (this.slice + 0.5) / this.size)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    if (this.slice === this.size) {
      gl.bindTexture(gl.TEXTURE_3D, this.noise)
      gl.generateMipmap(gl.TEXTURE_3D)
    }
  }
  private free() {
    for (const t of this.textures) this.gl.deleteTexture(t)
    for (const f of this.fbos) this.gl.deleteFramebuffer(f)
    this.textures = []
    this.fbos = []
  }
  private allocate(w: number, h: number) {
    const { gl } = this
    this.free()
    this.width = w
    this.height = h
    this.valid = false
    gl.activeTexture(gl.TEXTURE0)
    const color = { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT }
    const dist = { internal: gl.RG16F, format: gl.RG, type: gl.HALF_FLOAT }
    this.textures = [color, dist, color, color].map((o) => createTexture2D(gl, w, h, o))
    for (const list of [[0, 1], [2], [3]]) {
      const fbo = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
      list.forEach((t, i) =>
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0 + i,
          gl.TEXTURE_2D,
          this.textures[t],
          0,
        ),
      )
      gl.drawBuffers(list.map((_, i) => gl.COLOR_ATTACHMENT0 + i))
      this.fbos.push(fbo)
    }
  }
  private texture(unit: number, texture: WebGLTexture) {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit)
    this.gl.bindTexture(this.gl.TEXTURE_2D, texture)
  }
  /** Blends the clouds over `target` (null = canvas), using the resolved scene depth. */
  draw(frame: FrameState, depthTexture: WebGLTexture | null, target: WebGLFramebuffer | null = null) {
    const { gl } = this
    if (!depthTexture || !this.ready()) return
    gl.bindVertexArray(this.vao)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)
    if (this.slice < this.size) this.buildNoise()
    else {
      this.march(frame, depthTexture)
      this.composite(frame, depthTexture, target)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target)
    gl.viewport(0, 0, frame.width, frame.height)
  }
  /** Offscreen part for the layer; call before the scene is drawn, with the Frame block uploaded. */
  prepare(frame: FrameState) {
    const { gl } = this
    if (!this.ready()) return
    gl.bindVertexArray(this.vao)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)
    if (this.slice < this.size) this.buildNoise()
    else this.march(frame, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.enable(gl.DEPTH_TEST)
  }
  /** Blends the layer into the current framebuffer, depth tested. */
  drawLayer(frame: FrameState) {
    const { gl } = this
    if (!this.valid) return
    const layer = this.programs[3]
    layer.use()
    this.texture(2, this.textures[1])
    this.texture(3, this.textures[2 + this.flip])
    gl.uniform1i(layer.u('uDist'), 2)
    gl.uniform1i(layer.u('uCloud'), 3)
    gl.uniform1f(layer.u('uFade'), this.fade)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.disable(gl.BLEND)
    gl.activeTexture(gl.TEXTURE0)
  }
  private march(frame: FrameState, depthTexture: WebGLTexture | null) {
    const { gl } = this
    const [, march, temporal] = this.programs
    const w = Math.ceil(frame.width / this.scale)
    const h = Math.ceil(frame.height / this.scale)
    if (w !== this.width || h !== this.height) this.allocate(w, h)
    this.fade = Math.min(1, this.fade + frame.dt * 0.8)
    this.count = (this.count + 1) % 64
    gl.viewport(0, 0, w, h)

    march.use()
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[0])
    if (depthTexture) this.texture(0, depthTexture)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_3D, this.noise)
    gl.uniform1i(march.u('uDepth'), 0)
    gl.uniform1i(march.u('uNoise'), 1)
    gl.uniform1f(march.u('uFrame'), this.count)
    // R2 sequence, one texel wide (two units of clip space per width).
    const jx = ((this.count * 0.7548777) % 1) - 0.5
    const jy = ((this.count * 0.5698403) % 1) - 0.5
    gl.uniform2f(march.u('uJitter'), (jx * 2) / w, (jy * 2) / h)
    gl.drawArrays(gl.TRIANGLES, 0, 3)

    const read = 2 + this.flip
    const write = 3 - this.flip
    this.flip = 1 - this.flip
    const [x, y, z] = frame.camera.pos
    const p = this.prevCam
    const dt = frame.time - p[3]
    const dx = x - p[0]
    const dy = y - p[1]
    const dz = z - p[2]
    // Teleports and pauses invalidate the history.
    if (Math.hypot(dx, dy, dz) > 400 || Math.abs(dt) > 1) this.valid = false
    temporal.use()
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbos[write - 1])
    this.texture(0, this.textures[0])
    this.texture(2, this.textures[1])
    this.texture(3, this.textures[read])
    gl.uniform1i(temporal.u('uNow'), 0)
    gl.uniform1i(temporal.u('uDist'), 2)
    gl.uniform1i(temporal.u('uHistory'), 3)
    gl.uniformMatrix4fv(temporal.u('uPrevViewProj'), false, this.prevViewProj)
    gl.uniform4f(temporal.u('uShift'), dx - 7 * dt, dy, dz + 3 * dt, this.valid ? 1 : 0)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    this.prevViewProj.set(frame.viewProj)
    p[0] = x
    p[1] = y
    p[2] = z
    p[3] = frame.time
    this.valid = true
  }
  private composite(frame: FrameState, depthTexture: WebGLTexture, target: WebGLFramebuffer | null) {
    const { gl } = this
    const composite = this.programs[3]
    composite.use()
    gl.bindFramebuffer(gl.FRAMEBUFFER, target)
    gl.viewport(0, 0, frame.width, frame.height)
    this.texture(0, depthTexture)
    this.texture(3, this.textures[2 + this.flip])
    gl.uniform1i(composite.u('uDepth'), 0)
    gl.uniform1i(composite.u('uDist'), 2)
    gl.uniform1i(composite.u('uCloud'), 3)
    gl.uniform1f(composite.u('uFade'), this.fade)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.SRC_ALPHA)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.disable(gl.BLEND)
    gl.activeTexture(gl.TEXTURE0)
  }
  dispose() {
    const { gl } = this
    this.free()
    for (const p of this.programs) p.dispose()
    gl.deleteTexture(this.noise)
    gl.deleteFramebuffer(this.noiseFbo)
    gl.deleteVertexArray(this.vao)
  }
}
