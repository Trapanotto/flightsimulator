// Runways: painted strips and lights. Everything on the asphalt is analytic in the
// fragment shader, box filtered over the pixel footprint so it never shimmers.
import type { FrameState, Ground, Quality, Runway } from '../core/contracts.ts'
import { clamp } from '../core/math.ts'
import { runways } from '../core/places.ts'
import { atmosphereGLSL } from '../render/atmosphere.ts'
import { createProgram, type GL, type Program } from '../render/gl.ts'

const RANGE = 32000
const MARGIN = 3
const STEP = 15
const ACROSS = 4

// Shifts along the view ray keep the picture and only win the depth test; the small
// lift covers terrain that is drawn coarser than heightAt() at a distance.
const PLACE = `
uniform vec3 uOrigin;
vec4 place(vec3 local, float lift, out vec3 rel) {
  rel = local + uOrigin;
  float d = length(rel);
  rel.y += lift + d * 0.0006;
  rel = curve(rel);
  return uViewProj * vec4(rel * 0.988, 1.0);
}
`
const stripVS =
  atmosphereGLSL +
  PLACE +
  `
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec2 aUv;
out vec3 vRel;
out vec2 vUv;
void main() {
  vUv = aUv;
  gl_Position = place(aPos, 0.04, vRel);
}`

const stripFS =
  atmosphereGLSL +
  `
uniform vec4 uRunway; // length, width, number at the start, number at the end
in vec3 vRel;
in vec2 vUv;
out vec4 fragColor;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
vec2 fw;
float span(float x, float a, float b, float w) {
  return (clamp(x + w * 0.5, a, b) - clamp(x - w * 0.5, a, b)) / w;
}
float box(vec2 p, vec2 a, vec2 b) { return span(p.x, a.x, b.x, fw.x) * span(p.y, a.y, b.y, fw.y); }
float ramp(float x, float duty) { return floor(x) * duty + min(fract(x), duty); }
float dashes(float x, float period, float duty, float w) {
  x /= period; w /= period;
  return (ramp(x + w * 0.5, duty) - ramp(x - w * 0.5, duty)) / w;
}
// Block digits, 3 m x 9 m, origin at the lower left, x up the runway.
float digit(vec2 p, int n) {
  int m = int[10](63, 6, 91, 79, 102, 109, 125, 7, 127, 111)[n];
  if (n == 1) p.y += 1.1;
  float c = 0.0;
  if ((m & 1) != 0) c += box(p, vec2(8.1, 0.0), vec2(9.0, 3.0));
  if ((m & 2) != 0) c += box(p, vec2(4.5, 2.1), vec2(9.0, 3.0));
  if ((m & 4) != 0) c += box(p, vec2(0.0, 2.1), vec2(4.5, 3.0));
  if ((m & 8) != 0) c += box(p, vec2(0.0, 0.0), vec2(0.9, 3.0));
  if ((m & 16) != 0) c += box(p, vec2(0.0, 0.0), vec2(4.5, 0.9));
  if ((m & 32) != 0) c += box(p, vec2(4.5, 0.0), vec2(9.0, 0.9));
  if ((m & 64) != 0) c += box(p, vec2(4.05, 0.0), vec2(4.95, 3.0));
  return min(c, 1.0);
}
void main() {
  float len = uRunway.x, half_ = uRunway.y * 0.5;
  fw = max(fwidth(vUv), vec2(1e-4));
  bool far = vUv.x > len * 0.5;
  // p.x metres from the nearer threshold, p.y metres to the right for someone landing there.
  vec2 p = far ? vec2(len - vUv.x, -vUv.y) : vUv;
  float a = abs(p.y);

  float big = noise(vUv * vec2(0.03, 0.11)), mid = noise(vUv * vec2(0.45, 0.9)), fine = noise(vUv * 5.0);
  float detail = clamp(1.0 - fw.x * 0.6, 0.0, 1.0);
  vec3 c = vec3(0.108, 0.109, 0.110) * (0.82 + 0.3 * big + 0.12 * mid);
  c *= 1.0 + (fine - 0.5) * 0.3 * detail;
  float grain = clamp(1.0 - max(fw.x, fw.y) * 22.0, 0.0, 1.0);
  if (grain > 0.0) c *= 1.0 + (noise(vUv * 38.0) + noise(vUv * 91.0) - 1.0) * 0.55 * grain;
  // Paving lanes and transverse joints
  c *= 1.0 - 0.14 * dashes(vUv.y + 0.1 + half_, 7.5, 0.03, fw.y) - 0.10 * dashes(vUv.x, 60.0, 0.004, fw.x);
  // Rubber in the touchdown zones
  float lanes = exp(-pow((a - 3.2) / 2.2, 2.0)) + 0.35 * exp(-pow(a / 6.0, 2.0));
  float zone = smoothstep(90.0, 260.0, p.x) * (1.0 - smoothstep(420.0, 900.0, p.x));
  float streak = 0.55 + 0.45 * noise(vUv * vec2(0.012, 2.4));
  float rubber = clamp(lanes * zone * streak, 0.0, 1.0);
  c = mix(c, vec3(0.022), rubber * 0.75);

  // Paint
  float bars = floor((half_ - 2.0) / 3.6);
  float m = span(p.x, 6.0, 36.0, fw.x) * dashes(a - 0.9, 3.6, 0.5, fw.y) * span(a, 0.9, 0.9 + bars * 3.6, fw.y);
  if (p.x > 40.0 && p.x < 66.0) {
    int n = int((far ? uRunway.w : uRunway.z) + 0.5);
    m += digit(p - vec2(48.0, -4.0), n / 10) + digit(p - vec2(48.0, 1.0), n % 10);
  }
  m += span(a, 0.0, 0.45, fw.y) * dashes(p.x - 72.0, 50.0, 0.6, fw.x) * step(72.0, p.x);
  float side = min(9.0, half_ * 0.42), wide = half_ > 21.0 ? 9.0 : 5.0;
  m += box(vec2(p.x, a), vec2(300.0, side), vec2(345.0, side + wide));
  float outer = side + wide;
  m += (span(p.x, 150.0, 172.5, fw.x)) * (span(a, outer - 1.8, outer, fw.y) + span(a, outer - 5.1, outer - 3.3, fw.y));
  m += (span(p.x, 450.0, 472.5, fw.x) + span(p.x, 600.0, 622.5, fw.x)) * span(a, outer - 1.8, outer, fw.y);
  m += span(a, half_ - 1.4, half_ - 0.5, fw.y);
  float wear = 1.0 - 0.35 * smoothstep(0.35, 0.9, mid) * detail - 0.55 * rubber;
  c = mix(c, vec3(0.62, 0.62, 0.59) * (0.9 + 0.1 * fine), min(m, 1.0) * wear * 0.92);

  // Low sun glances off the worn surface
  vec3 v = -normalize(vRel), h = normalize(v + uSun.xyz);
  float gloss = pow(max(h.y, 0.0), 60.0) * pow(1.0 - max(v.y, 0.0), 4.0) * (0.3 + rubber);
  vec3 light = uSunColor.rgb * max(uSun.y, 0.0) * sunlight(vRel);
  fragColor = finish(c * (light + ambient(vec3(0, 1, 0))) + light * gloss * 0.6, vRel);
  float edge = min(half_ + 2.4 + mid - abs(vUv.y), min(vUv.x, len - vUv.x) + 2.4);
  fragColor.a = clamp(edge / max(0.8, fw.y), 0.0, 1.0);
}`

// kind: 0 edge, 1 threshold (green from the approach side, red from behind), 2 approach, 3 PAPI
const lightVS =
  atmosphereGLSL +
  PLACE +
  `
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aLight; // direction of flight xz, kind, PAPI angle as tangent
out vec3 vColor;
void main() {
  vec3 rel;
  gl_Position = place(aPos, 0.4, rel);
  float d = length(rel);
  vec3 toCam = -rel / d;
  float along = -dot(toCam.xz, aLight.xy), kind = aLight.z;
  float night = 1.0 - smoothstep(-0.03, 0.3, uSun.y);
  float beam = 1.0, power = mix(0.07, 0.8, night);
  vec3 c = vec3(1.0, 0.80, 0.52);
  if (kind > 2.5) {
    float angle = toCam.y / max(length(toCam.xz), 1e-3);
    c = mix(vec3(1.0, 0.06, 0.03), vec3(1.0, 0.92, 0.80), smoothstep(-0.001, 0.001, angle - aLight.w));
    beam = smoothstep(0.75, 0.93, along);
    power = mix(0.9, 1.8, night);
  } else if (kind > 1.5) {
    c = vec3(1.0, 0.93, 0.82);
    beam = smoothstep(0.1, 0.8, along);
    power = mix(0.07, 1.2, night);
  } else if (kind > 0.5) {
    c = along > 0.0 ? vec3(0.08, 1.0, 0.42) : vec3(1.0, 0.07, 0.04);
  }
  float px = uViewport.y * (0.9 + 0.8 * night) / d;
  float size = clamp(px, mix(1.0, 1.5, night), mix(6.0, 20.0, night)) * 2.2;
  float far = min(1.0, px / 0.10) * exp(-d * mix(0.00004, 0.00016, uWeather4.w));
  gl_PointSize = size;
  vColor = c * (2.6 * power * beam * far / max(uSunColor.w, 0.02));
  if (power * beam * far < 0.004) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}`
const lightFS =
  atmosphereGLSL +
  `
in vec3 vColor;
out vec4 fragColor;
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float r = dot(q, q);
  float g = exp(-r * 9.0) + 0.16 * exp(-r * 3.0) * (1.0 - r);
  if (r > 1.0) discard;
  fragColor = vec4(encode(vColor * g).rgb, 0.0);
}`

interface Field {
  runway: Runway
  level: number
  /** Origin of the local vertex frame. */
  ox: number
  oz: number
  lights: number
}

const reciprocal = (n: number) => ((n + 17) % 36) + 1

export class RunwayRenderer {
  private readonly gl: GL
  private readonly ground: Ground
  private readonly strip: Program
  private readonly lamp: Program
  private readonly fields: Field[]
  private readonly stripVao: WebGLVertexArrayObject
  private readonly lightVao: WebGLVertexArrayObject
  private readonly stripBuffer: WebGLBuffer
  private readonly lightBuffer: WebGLBuffer
  private readonly indexBuffer: WebGLBuffer
  private readonly rows: number
  private readonly slots: number
  private readonly stripData: Float32Array
  private readonly lightData: Float32Array
  private check = 0

  constructor(gl: GL, _quality: Quality, ground: Ground) {
    this.gl = gl
    this.ground = ground
    this.strip = createProgram(gl, stripVS, stripFS)
    this.lamp = createProgram(gl, lightVS, lightFS)
    const longest = Math.max(...runways.map((r) => r.length))
    this.rows = Math.ceil((longest + 2 * MARGIN) / STEP) + 1
    this.slots = 2 * Math.ceil(longest / 60) + 2 + 2 * 60
    this.fields = runways.map((runway) => ({
      runway,
      level: -1,
      ox: (runway.start[0] + runway.end[0]) / 2,
      oz: (runway.start[1] + runway.end[1]) / 2,
      lights: 0,
    }))
    const verts = this.rows * (ACROSS + 1)
    this.stripData = new Float32Array(verts * 5)
    this.lightData = new Float32Array(this.slots * 7)
    this.stripVao = gl.createVertexArray()!
    this.lightVao = gl.createVertexArray()!
    this.stripBuffer = gl.createBuffer()!
    this.lightBuffer = gl.createBuffer()!
    this.indexBuffer = gl.createBuffer()!
    const index = new Uint16Array((this.rows - 1) * ACROSS * 6)
    let k = 0
    for (let j = 0; j < this.rows - 1; j++)
      for (let i = 0; i < ACROSS; i++) {
        const a = j * (ACROSS + 1) + i
        const b = a + ACROSS + 1
        index.set([a, a + 1, b, b, a + 1, b + 1], k)
        k += 6
      }
    gl.bindVertexArray(this.stripVao)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.stripBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.stripData.byteLength * this.fields.length, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.enableVertexAttribArray(1)
    gl.bindVertexArray(this.lightVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lightBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, this.lightData.byteLength * this.fields.length, gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.enableVertexAttribArray(1)
    gl.bindVertexArray(null)
  }

  draw(frame: FrameState) {
    const { gl } = this
    const [cx, cy, cz] = frame.camera.pos
    let bound = 0
    const probe = this.check++ % 15 === 0
    for (let i = 0; i < this.fields.length; i++) {
      const f = this.fields[i]
      if (Math.hypot(f.ox - cx, f.oz - cz) > RANGE) continue
      if (probe) {
        const level = this.ground.levelAt(f.ox, f.oz)
        if (level > f.level) {
          this.build(i, f)
          f.level = level
        }
      }
      if (f.level < 0 || !this.strip.ready()) continue
      if (!bound) {
        this.strip.use()
        gl.bindVertexArray(this.stripVao)
        gl.bindBuffer(gl.ARRAY_BUFFER, this.stripBuffer)
        gl.enable(gl.DEPTH_TEST)
        gl.disable(gl.CULL_FACE)
        gl.enable(gl.BLEND)
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE)
        gl.enable(gl.POLYGON_OFFSET_FILL)
        gl.polygonOffset(-2, -8)
      }
      bound++
      const n = parseInt(f.runway.number)
      const base = i * this.stripData.byteLength
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, base)
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, base + 12)
      gl.uniform3f(this.strip.u('uOrigin'), f.ox - cx, -cy, f.oz - cz)
      gl.uniform4f(this.strip.u('uRunway'), f.runway.length, f.runway.width, n, reciprocal(n))
      gl.drawElements(gl.TRIANGLES, (this.rows - 1) * ACROSS * 6, gl.UNSIGNED_SHORT, 0)
    }
    if (!bound) return
    gl.disable(gl.POLYGON_OFFSET_FILL)
    if (this.lamp.ready()) {
      this.lamp.use()
      gl.bindVertexArray(this.lightVao)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.lightBuffer)
      gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE)
      gl.depthMask(false)
      for (let i = 0; i < this.fields.length; i++) {
        const f = this.fields[i]
        if (!f.lights || Math.hypot(f.ox - cx, f.oz - cz) > RANGE) continue
        const base = i * this.lightData.byteLength
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, base)
        gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, base + 12)
        gl.uniform3f(this.lamp.u('uOrigin'), f.ox - cx, -cy, f.oz - cz)
        gl.drawArrays(gl.POINTS, 0, f.lights)
      }
      gl.depthMask(true)
    }
    gl.disable(gl.BLEND)
    gl.bindVertexArray(null)
  }

  private build(slot: number, f: Field) {
    const { gl, ground, rows, stripData: s, lightData: l } = this
    const { runway: r, ox, oz } = f
    const dx = (r.end[0] - r.start[0]) / r.length
    const dz = (r.end[1] - r.start[1]) / r.length
    // Local position of u metres along and v metres right of the runway.
    const px = (u: number, v: number) => r.start[0] + dx * u - dz * v
    const pz = (u: number, v: number) => r.start[1] + dz * u + dx * v
    const half = r.width / 2 + MARGIN
    let k = 0
    for (let j = 0; j < rows; j++) {
      const u = Math.min(j * STEP - MARGIN, r.length + MARGIN)
      for (let i = 0; i <= ACROSS; i++) {
        const v = (i / ACROSS) * 2 * half - half
        const x = px(u, v)
        const z = pz(u, v)
        s[k++] = x - ox
        s[k++] = ground.heightAt(x, z)
        s[k++] = z - oz
        s[k++] = u
        s[k++] = v
      }
    }
    k = 0
    const light = (u: number, v: number, dir: number, kind: number, angle = 0) => {
      if (k + 7 > l.length) return
      const x = px(u, v)
      const z = pz(u, v)
      l.set([x - ox, ground.heightAt(x, z), z - oz, dx * dir, dz * dir, kind, angle], k)
      k += 7
    }
    const edge = r.width / 2 + 1.5
    const gaps = Math.round(r.length / 60)
    for (let i = 0; i <= gaps; i++)
      for (const side of [-1, 1]) light((i / gaps) * r.length, side * edge, 1, 0)
    for (const dir of [1, -1]) {
      const at = (d: number) => (dir > 0 ? d : r.length - d)
      const bar = Math.floor(edge / 3)
      for (let i = -bar; i <= bar; i++) light(at(-2), i * 3, dir, 1)
      for (let d = 60; d <= 720; d += 60) for (const v of [-1.5, 1.5]) light(at(-d), v, dir, 2)
      for (const v of [-13.5, -10.5, -7.5, 7.5, 10.5, 13.5]) light(at(-300), v, dir, 2)
      const start = clamp(r.length * 0.2, 240, 330)
      for (let i = 0; i < 4; i++)
        light(
          at(start),
          -dir * (edge + 13.5 + i * 9),
          dir,
          3,
          Math.tan(((3.5 - i / 3) * Math.PI) / 180),
        )
    }
    f.lights = k / 7
    gl.bindBuffer(gl.ARRAY_BUFFER, this.stripBuffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, slot * s.byteLength, s)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.lightBuffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, slot * l.byteLength, l, 0, k)
  }

  dispose() {
    const { gl } = this
    this.strip.dispose()
    this.lamp.dispose()
    gl.deleteVertexArray(this.stripVao)
    gl.deleteVertexArray(this.lightVao)
    for (const b of [this.stripBuffer, this.lightBuffer, this.indexBuffer]) gl.deleteBuffer(b)
  }
}
