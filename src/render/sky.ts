import type { FrameState, Quality } from '../core/contracts.ts'
import { clamp, DEG, dot, normalize, smoothstep, type Vec3 } from '../core/math.ts'
import { atmosphereGLSL, SKY_H, SKY_W } from './atmosphere.ts'
import type { Clouds } from './clouds.ts'
import type { FrameLighting } from './frame.ts'
import { createProgram, createTexture2D, fullscreenVS, type GL, type Program, UNIT } from './gl.ts'
import { halfFloatTargets, noiseGLSL } from './noise.ts'

// Atmosphere in kilometres. Transmittance and multiple scattering are tabulated once on
// the CPU, so lighting and the sky texture come from identical numbers.
const R = 6371
const DEPTH = 100
const RAYLEIGH: Vec3 = [5.802e-3, 13.558e-3, 33.1e-3]
const MIE = 2.6e-3
const MIE_EXT = 2.9e-3
const OZONE: Vec3 = [0.65e-3, 1.881e-3, 0.085e-3]
const H_RAY = 8
const H_MIE = 1.2
/** Solar irradiance / pi above the atmosphere, in the renderer's units. */
const SUN = 3.6
const T_W = 64
const T_H = 24
const M_W = 16
const M_H = 8
const HORIZON = Math.sqrt(DEPTH * (2 * R + DEPTH))

const ozoneAt = (h: number) => Math.max(0, 1 - Math.abs(h - 25) / 15)
const extinction = (h: number, i: number) =>
  RAYLEIGH[i] * Math.exp(-h / H_RAY) + MIE_EXT * Math.exp(-h / H_MIE) + OZONE[i] * ozoneAt(h)

/** Distance to the ground (hit) or to the top of the atmosphere. */
function rayLength(h: number, mu: number): { length: number; ground: boolean } {
  const b = (R + h) * mu
  const c = h * (2 * R + h)
  const disc = b * b - c
  if (mu < 0 && disc > 0) return { length: c / (Math.sqrt(disc) - b), ground: true }
  return { length: Math.sqrt(b * b + (DEPTH - h) * (2 * R + DEPTH + h)) - b, ground: false }
}
const heightAlong = (h: number, mu: number, t: number) => {
  const q = h * (2 * R + h) + 2 * (R + h) * mu * t + t * t
  return Math.max(0, q / (R + Math.sqrt(R * R + q)))
}
const planetShadow = (h: number, mu: number) => {
  const horizon = -Math.sqrt(h * (2 * R + h)) / (R + h)
  return smoothstep(horizon - 0.005, horizon + 0.005, mu)
}

class Air {
  /** RGBA tables, bottom row = sea level. */
  readonly transmittance = new Float32Array(T_W * T_H * 4)
  readonly scatter = new Float32Array(M_W * M_H * 4)
  constructor() {
    const T = this.transmittance
    for (let j = 0, o = 0; j < T_H; j++) {
      const rho = (HORIZON * j) / (T_H - 1)
      const h = (rho * rho) / (R + Math.sqrt(R * R + rho * rho))
      const min = DEPTH - h
      for (let i = 0; i < T_W; i++, o += 4) {
        const d = min + ((rho + HORIZON - min) * i) / (T_W - 1)
        const mu = d > 0 ? clamp((HORIZON * HORIZON - rho * rho - d * d) / (2 * (R + h) * d), -1, 1) : 1
        let r = 0
        let g = 0
        let b = 0
        const steps = 22
        for (let s = 0; s < steps; s++) {
          const u = (s + 0.5) / steps
          const y = heightAlong(h, mu, d * u * u)
          const w = (2 * u * d) / steps
          const ray = Math.exp(-y / H_RAY) * w
          const mie = Math.exp(-y / H_MIE) * w * MIE_EXT
          const o3 = ozoneAt(y) * w
          r += RAYLEIGH[0] * ray + mie + OZONE[0] * o3
          g += RAYLEIGH[1] * ray + mie + OZONE[1] * o3
          b += RAYLEIGH[2] * ray + mie + OZONE[2] * o3
        }
        T[o] = Math.exp(-r)
        T[o + 1] = Math.exp(-g)
        T[o + 2] = Math.exp(-b)
        T[o + 3] = 1
      }
    }
    // Second-order scattering summed to infinity (Hillaire 2020), isotropic.
    const M = this.scatter
    const sun: Vec3 = [0, 0, 0]
    const dirs = 12
    for (let j = 0, o = 0; j < M_H; j++) {
      const h = Math.max(0.01, DEPTH * (j / (M_H - 1)) ** 2)
      for (let i = 0; i < M_W; i++, o += 4) {
        const x = (2 * i) / (M_W - 1) - 1
        const muS = x * Math.abs(x)
        const sinS = Math.sqrt(1 - muS * muS)
        const lum: Vec3 = [0, 0, 0]
        const back: Vec3 = [0, 0, 0]
        for (let k = 0; k < dirs; k++) {
          const mu = 1 - (2 * k + 1) / dirs
          const az = k * 2.399963
          const cosV = mu * muS + Math.sqrt(1 - mu * mu) * sinS * Math.cos(az)
          const { length, ground } = rayLength(h, mu)
          const through: Vec3 = [1, 1, 1]
          const steps = 9
          for (let s = 0; s < steps; s++) {
            const u = (s + 0.5) / steps
            const t = length * u * u
            const dt = (2 * u * length) / steps
            const y = heightAlong(h, mu, t)
            const m = ((R + h) * muS + t * cosV) / (R + y)
            this.sunAt(sun, y, m)
            for (let c = 0; c < 3; c++) {
              const e = extinction(y, c)
              const sc = RAYLEIGH[c] * Math.exp(-y / H_RAY) + MIE * Math.exp(-y / H_MIE)
              const tr = Math.exp(-e * dt)
              const seg = e > 0 ? ((1 - tr) / e) * sc * through[c] : 0
              lum[c] += (seg * sun[c]) / (4 * Math.PI) / dirs
              back[c] += seg / dirs
              through[c] *= tr
            }
          }
          if (ground) {
            const m = ((R + h) * muS + length * cosV) / R
            this.sunAt(sun, 0, m)
            for (let c = 0; c < 3; c++)
              lum[c] += (through[c] * sun[c] * Math.max(0, m) * 0.25) / Math.PI / dirs
          }
        }
        for (let c = 0; c < 3; c++) M[o + c] = lum[c] / (1 - Math.min(back[c], 0.95))
        M[o + 3] = 1
      }
    }
  }
  private readonly tmp: Vec3 = [0, 0, 0]
  /** Fraction of sunlight arriving at height h (km), including the planet's shadow. */
  sunAt(out: Vec3, h: number, mu: number): Vec3 {
    const rho = Math.sqrt(h * (2 * R + h))
    const min = DEPTH - h
    const b = (R + h) * mu
    const d = Math.sqrt(Math.max(0, b * b + (DEPTH - h) * (2 * R + DEPTH + h))) - b
    table(out, this.transmittance, T_W, T_H, (d - min) / (rho + HORIZON - min), rho / HORIZON)
    const s = planetShadow(h, mu)
    out[0] *= s
    out[1] *= s
    out[2] *= s
    return out
  }
  /** Sky radiance for unit solar irradiance, same integral as the sky shader. */
  sky(out: Vec3, h: number, mu: number, muS: number, cosV: number): Vec3 {
    const { length, ground } = rayLength(h, mu)
    const through: Vec3 = [1, 1, 1]
    const sun = this.tmp
    const multi: Vec3 = [0, 0, 0]
    const pr = (3 / (16 * Math.PI)) * (1 + cosV * cosV)
    const pm = miePhase(cosV)
    out.fill(0)
    const steps = 16
    for (let s = 0; s < steps; s++) {
      const u = (s + 0.5) / steps
      const t = length * u * u
      const dt = (2 * u * length) / steps
      const y = heightAlong(h, mu, t)
      const m = ((R + h) * muS + t * cosV) / (R + y)
      this.sunAt(sun, y, m)
      table(
        multi,
        this.scatter,
        M_W,
        M_H,
        0.5 + 0.5 * Math.sign(m) * Math.sqrt(Math.abs(m)),
        Math.sqrt(y / DEPTH),
      )
      const ray = Math.exp(-y / H_RAY)
      const mie = Math.exp(-y / H_MIE) * MIE
      for (let c = 0; c < 3; c++) {
        const e = extinction(y, c)
        const tr = Math.exp(-e * dt)
        const src = RAYLEIGH[c] * ray * (pr * sun[c] + multi[c]) + mie * (pm * sun[c] + multi[c])
        out[c] += through[c] * src * (e > 0 ? (1 - tr) / e : dt)
        through[c] *= tr
      }
    }
    if (ground) {
      const m = ((R + h) * muS + length * cosV) / R
      this.sunAt(sun, 0, m)
      for (let c = 0; c < 3; c++) out[c] += (through[c] * sun[c] * Math.max(0, m) * 0.12) / Math.PI
    }
    return out
  }
}
const G = 0.78
const miePhase = (c: number) => (1 - G * G) / (4 * Math.PI * (1 + G * G - 2 * G * c) ** 1.5)

function table(out: Vec3, data: Float32Array, w: number, h: number, u: number, v: number) {
  const x = clamp(u, 0, 1) * (w - 1)
  const y = clamp(v, 0, 1) * (h - 1)
  const i = Math.min(w - 2, Math.floor(x))
  const j = Math.min(h - 2, Math.floor(y))
  const fx = x - i
  const fy = y - j
  const a = (j * w + i) * 4
  const b = a + w * 4
  for (let c = 0; c < 3; c++)
    out[c] =
      (data[a + c] * (1 - fx) + data[a + 4 + c] * fx) * (1 - fy) +
      (data[b + c] * (1 - fx) + data[b + 4 + c] * fx) * fy
}

/** Sun direction on 20 June at 46.8 N, 8.2 E for local summer time (UTC+2). */
export function sunDirection(out: Vec3, hour: number): Vec3 {
  const hourAngle = (hour - 2 + 8.2 / 15 - 0.025 - 12) * 15 * DEG
  const dec = 23.43 * DEG
  const lat = 46.8 * DEG
  out[0] = -Math.cos(dec) * Math.sin(hourAngle)
  out[1] = Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(hourAngle)
  out[2] = -(Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(hourAngle))
  return normalize(out)
}

const lum = (v: Vec3) => dot(v, [0.2126, 0.7152, 0.0722])

type Mutable<T> = {
  -readonly [K in keyof T]: T[K] extends readonly [number, number, number] ? Vec3 : T[K]
}

/** Lighting of the scene for a sun direction. Pure CPU code, no GL. */
export class Daylight {
  readonly air = new Air()
  readonly lighting: Mutable<FrameLighting> = {
    daylight: 1,
    exposure: 1,
    sunColor: [3, 2.9, 2.7],
    skyUp: [0.2, 0.3, 0.5],
    skyDown: [0.1, 0.1, 0.1],
    cloudCover: 0.35,
    cloudBase: 2900,
    cloudTop: 4300,
    haze: 0.12,
  }
  update(sun: Vec3) {
    const l = this.lighting
    const { air } = this
    // Colour of the light on the summits; the relief map darkens the valleys.
    air.sunAt(l.sunColor, 2.6, sun[1])
    // The last rays are pure red; a touch of scattered light keeps greens and snow readable.
    const pale = 0.35 * (1 - smoothstep(0, 0.09, sun[1]))
    const grey = pale * lum(l.sunColor)
    for (let c = 0; c < 3; c++) l.sunColor[c] = (l.sunColor[c] * (1 - pale) + grey) * SUN
    // Irradiance from cosine-distributed directions over half the dome (it is symmetric).
    const up = l.skyUp
    up.fill(0)
    const L: Vec3 = [0, 0, 0]
    const sinS = Math.sqrt(1 - sun[1] * sun[1])
    for (let i = 0; i < 4; i++) {
      const mu = Math.sqrt((i + 0.5) / 4)
      for (let j = 0; j < 4; j++) {
        const cosV = mu * sun[1] + Math.sqrt(1 - mu * mu) * sinS * Math.cos(((j + 0.5) / 4) * Math.PI)
        air.sky(L, 1.8, mu, sun[1], cosV)
        for (let c = 0; c < 3; c++) up[c] += (L[c] * SUN * Math.PI) / 16
      }
    }
    const direct = Math.max(0, sun[1])
    // Shade is not lit by the blue sky alone, sunny slopes around add neutral light.
    // It weighs more when the sun is low and the valleys lie in shadow.
    const neutral = lum(up)
    const fill = 1 + 0.6 * (1 - smoothstep(0.08, 0.45, sun[1]))
    const tint: Vec3 = [1.03, 1.1, 1.03]
    const bounce: Vec3 = [0.12, 0.125, 0.1]
    const cloud = l.cloudCover * 0.12
    const night: Vec3 = [0.00025, 0.0004, 0.0008]
    for (let c = 0; c < 3; c++) {
      up[c] =
        (0.65 * up[c] + 0.35 * neutral) * fill * tint[c] +
        (cloud + 0.035) * l.sunColor[c] * direct +
        night[c]
      l.skyDown[c] = bounce[c] * (l.sunColor[c] * direct + up[c]) + 0.22 * up[c]
    }
    // The eye adapts, but not completely: evenings stay darker than noon.
    const scene = lum(l.sunColor) * (0.12 + 0.88 * direct) + lum(up)
    l.exposure = 1.8 * Math.pow(scene + 0.001, -0.6)
    l.haze = 0.12 + 0.1 * (1 - smoothstep(0.08, 0.4, sun[1]))
    l.daylight = smoothstep(-0.1, 0.06, sun[1])
  }
}

const skyViewFS = `
uniform sampler2D uTransmittance;
uniform sampler2D uMulti;
uniform vec3 uView; // height km, sun elevation (sine), 0
in vec2 vUv;
out vec4 o;
const float R = ${R}.0, D = ${DEPTH}.0, H = ${HORIZON};
const float PI = 3.14159265;
vec3 sunAt(float h, float mu) {
  float rho = sqrt(h * (2.0 * R + h)), b = (R + h) * mu, lo = D - h;
  float d = sqrt(max(0.0, b * b + (D - h) * (2.0 * R + D + h))) - b;
  vec2 uv = vec2((d - lo) / (rho + H - lo), rho / H);
  const vec2 size = vec2(${T_W}.0, ${T_H}.0);
  float horizon = -rho / (R + h);
  return textureLod(uTransmittance, (clamp(uv, 0.0, 1.0) * (size - 1.0) + 0.5) / size, 0.0).rgb
    * smoothstep(horizon - 0.005, horizon + 0.005, mu);
}
void main() {
  const vec2 size = vec2(${SKY_W}.0, ${SKY_H}.0);
  vec2 q = (gl_FragCoord.xy - 0.5) / (size - 1.0);
  float cosAz = 1.0 - 2.0 * q.x * q.x, s = 2.0 * q.y - 1.0;
  float mu = clamp(s * abs(s), -1.0, 1.0);
  float h = uView.x, muS = uView.y;
  float cosV = mu * muS + sqrt(1.0 - mu * mu) * sqrt(1.0 - muS * muS) * cosAz;
  float b = (R + h) * mu, c = h * (2.0 * R + h), disc = b * b - c;
  bool ground = mu < 0.0 && disc > 0.0;
  float len = ground ? c / (sqrt(disc) - b) : sqrt(b * b + (D - h) * (2.0 * R + D + h)) - b;
  float pr = 3.0 / (16.0 * PI) * (1.0 + cosV * cosV);
  const float g = ${G};
  float pm = (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * cosV, 1.5));
  vec3 L = vec3(0.0), T = vec3(1.0);
  const float N = 36.0;
  for (float i = 0.5; i < N; i++) {
    float u = i / N, t = len * u * u, dt = 2.0 * u * len / N;
    float w = c + 2.0 * b * t + t * t;
    float y = max(0.0, w / (R + sqrt(R * R + w)));
    float m = ((R + h) * muS + t * cosV) / (R + y);
    vec3 sun = sunAt(y, m);
    vec2 muv = vec2(0.5 + 0.5 * sign(m) * sqrt(abs(m)), sqrt(y / D));
    vec3 multi = textureLod(uMulti, (muv * vec2(${M_W - 1}.0, ${M_H - 1}.0) + 0.5) / vec2(${M_W}.0, ${M_H}.0), 0.0).rgb;
    vec3 ray = vec3(${RAYLEIGH}) * exp(-y / ${H_RAY}.0);
    float mie = exp(-y / ${H_MIE});
    vec3 e = ray + ${MIE_EXT} * mie + vec3(${OZONE}) * max(0.0, 1.0 - abs(y - 25.0) / 15.0) + 1e-9;
    vec3 tr = exp(-e * dt);
    L += T * (ray * (pr * sun + multi) + ${MIE} * mie * (pm * sun + multi)) * (1.0 - tr) / e;
    T *= tr;
  }
  if (ground) {
    float m = ((R + h) * muS + len * cosV) / R;
    L += T * sunAt(0.0, m) * max(m, 0.0) * 0.12 / PI;
  }
  L = L * ${(SUN * Math.PI).toFixed(4)} + vec3(0.0002, 0.0004, 0.0009);
  o = vec4(sqrt(L), 1.0);
}`

const weatherFS =
  noiseGLSL +
  `
in vec2 vUv;
out vec4 o;
float fbm(vec2 p, int period, int octaves, float z) {
  float a = 0.5, n = 0.0;
  for (int i = 0; i < octaves; i++) {
    n += a * gradient(vec3(p * float(period), z), period);
    period *= 2; a *= 0.52; z += 3.7;
  }
  return n;
}
void main() {
  vec2 p = vUv;
  vec2 warp = vec2(fbm(p, 6, 3, 0.5), fbm(p, 6, 3, 9.5)) * 0.035;
  float field = 0.5 + 0.7 * fbm(p + warp, 4, 3, 2.5);
  float puff = cells(vec3((p + warp) * 14.0, 0.5), 14) * 0.6 + cells(vec3((p + warp * 0.5) * 31.0, 0.5), 31) * 0.27
    + cells(vec3(p * 67.0, 0.5), 67) * 0.13;
  // Roughly uniform distribution, so the threshold in cloudField equals the cover.
  float r = smoothstep(0.22, 0.98, field * 0.62 + puff * 0.55);
  float tall = clamp(0.5 + 1.1 * fbm(p, 5, 3, 20.5), 0.0, 1.0);
  vec2 q = p + vec2(fbm(p, 3, 4, 31.5), fbm(p, 3, 4, 41.5)) * 0.16;
  float cirrus = 0.0, a = 0.5;
  int period = 5;
  for (int i = 0; i < 5; i++) {
    cirrus += a * gradient(vec3(q.x * float(period), q.y * float(period * 4), float(i) * 2.3 + 0.5), ivec3(period, period * 4, 64));
    period *= 2; a *= 0.56;
  }
  cirrus = clamp(0.5 + cirrus * 1.2, 0.0, 1.0);
  float detail = cells(vec3(p * 90.0, 0.5), 90) * 0.6 + cells(vec3(p * 170.0, 0.5), 170) * 0.4;
  o = vec4(r, tall, cirrus, detail);
}`

const domeVS =
  atmosphereGLSL +
  `
out vec3 vDir;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0;
  gl_Position = vec4(p, 1.0, 1.0);
  vec4 a = uInvViewProj * vec4(p, 0.9, 1.0);
  vDir = a.xyz / a.w;
}`

const ditherGLSL = `
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`

const domeFS =
  atmosphereGLSL +
  noiseGLSL +
  ditherGLSL +
  `
in vec3 vDir;
out vec4 o;
void main() {
  vec3 d = normalize(vDir);
  vec3 c = skyRadiance(d);
  float mu = dot(d, uSun.xyz);
  float low = smoothstep(-0.02, 0.02, d.y);
  // Thin cirrus far above, lit from below when the sun is low.
  if (d.y > 0.0) {
    float t = (10500.0 - uCam.y) / (d.y + 0.045);
    if (t > 0.0) {
      vec2 p = (d.xz * t + uCam.xz + uCam.w * vec2(-14.0, 4.0)) / 95000.0;
      vec4 w = texture(uWeather, p);
      float veil = smoothstep(0.5, 0.95, w.b) * smoothstep(0.3, 0.75, w.g) * smoothstep(0.0, 0.18, d.y);
      float forward = 0.10 + 0.5 * pow(max(mu, 0.0), 8.0);
      c += veil * (uSunColor.rgb * forward + uSkyUp.rgb * 0.35) * 0.55;
    }
  }
  float night = 1.0 - smoothstep(0.02, 0.5, uSun.w);
  if (night > 0.0 && d.y > 0.0) {
    vec3 g = d * 190.0;
    ivec3 cell = ivec3(floor(g));
    vec3 h = hash3(cell + 512, 4096);
    float size = h.x * h.x;
    float r = length(g - vec3(cell) - 0.25 - 0.5 * hash3(cell + 900, 4096));
    float twinkle = 0.75 + 0.25 * sin(uCam.w * (2.0 + 4.0 * h.y) + h.z * 40.0);
    float star = step(0.985, h.z) * smoothstep(0.20, 0.0, r) * (0.15 + size) * twinkle;
    c += night * smoothstep(0.05, 0.5, d.y) * star * 0.035 * mix(vec3(1.0, 0.8, 0.6), vec3(0.7, 0.85, 1.0), h.y);
  }
  // Aureole and disc. The disc is slightly enlarged and softly limited.
  float a2 = max(2.0 - 2.0 * mu, 0.0);
  vec3 sun = uSunColor.rgb * low;
  c += sun * (0.0022 / (a2 + 0.0035) + 0.00004 / (a2 + 0.00004) * 0.6);
  c += sun * 26.0 * smoothstep(0.0000620, 0.0000420, a2);
  o = encode(c);
#ifndef HDR
  o.rgb += (ign(gl_FragCoord.xy) - 0.5) / 255.0;
#endif
}`

export class Sky {
  readonly sunDir: Vec3 = [0, 1, 0]
  private readonly gl: GL
  private readonly day = new Daylight()
  private readonly view: Program
  private readonly weather: Program
  private readonly dome: Program
  /** Low-resolution cumulus for the tiers without post processing, set after the start. */
  layer: Clouds | null = null
  private pending: FrameState | null = null
  private readonly vao: WebGLVertexArrayObject
  private readonly fbo: WebGLFramebuffer
  private readonly textures: WebGLTexture[]
  private weatherDone = false
  private lastSun = 9
  private lastHeight = -1
  constructor(gl: GL, _quality: Quality) {
    this.gl = gl
    const half = halfFloatTargets(gl)
    this.view = createProgram(gl, fullscreenVS, skyViewFS)
    this.weather = createProgram(gl, fullscreenVS, weatherFS)
    this.dome = createProgram(gl, domeVS, domeFS)
    this.vao = gl.createVertexArray()!
    this.fbo = gl.createFramebuffer()!
    const { RGBA, FLOAT, LINEAR, RGBA16F } = gl
    const lut = { internal: RGBA16F, format: RGBA, type: FLOAT, filter: LINEAR }
    gl.activeTexture(gl.TEXTURE0)
    // Without float targets the square-root encoding still fits ten bits.
    const sky = createTexture2D(
      gl,
      SKY_W,
      SKY_H,
      half
        ? { internal: RGBA16F, format: RGBA, type: gl.HALF_FLOAT }
        : { internal: gl.RGB10_A2, format: RGBA, type: gl.UNSIGNED_INT_2_10_10_10_REV },
    )
    const weather = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, weather)
    gl.texStorage2D(gl.TEXTURE_2D, 10, gl.RGBA8, 512, 512)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    const { air } = this.day
    this.textures = [
      sky,
      weather,
      createTexture2D(gl, T_W, T_H, { ...lut, data: air.transmittance }),
      createTexture2D(gl, M_W, M_H, { ...lut, data: air.scatter }),
    ]
    this.setTime(10)
  }
  get lighting(): FrameLighting {
    return this.day.lighting
  }
  setTime(hour: number) {
    sunDirection(this.sunDir, clamp(hour, 5, 22))
    this.day.update(this.sunDir)
  }
  ready(): boolean {
    return this.view.ready() && this.weather.ready() && this.dome.ready()
  }
  /** Call once per frame before anything is drawn; changes the framebuffer only when work is due. */
  update(frame: FrameState) {
    const { gl } = this
    if (this.layer && this.weatherDone) this.pending = frame
    const h = Math.max(20, frame.camera.pos[1])
    const viewDue =
      Math.abs(this.sunDir[1] - this.lastSun) > 0.0008 || Math.abs(h - this.lastHeight) > 40 + h * 0.02
    if ((!viewDue && this.weatherDone) || !this.view.ready() || !this.weather.ready()) return
    gl.bindVertexArray(this.vao)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    if (viewDue) {
      this.lastSun = this.sunDir[1]
      this.lastHeight = h
      this.target(this.textures[0], SKY_W, SKY_H)
      this.view.use()
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.textures[3])
      gl.activeTexture(gl.TEXTURE0 + UNIT.transmittance)
      gl.bindTexture(gl.TEXTURE_2D, this.textures[2])
      gl.uniform1i(this.view.u('uMulti'), 0)
      gl.uniform3f(this.view.u('uView'), h / 1000, this.sunDir[1], 0)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    if (!this.weatherDone) {
      this.weatherDone = true
      this.target(this.textures[1], 512, 512)
      this.weather.use()
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, this.textures[1])
      gl.generateMipmap(gl.TEXTURE_2D)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.enable(gl.DEPTH_TEST)
  }
  private target(texture: WebGLTexture, w: number, h: number) {
    const { gl } = this
    // Never sample the texture being rendered.
    gl.activeTexture(gl.TEXTURE0 + (texture === this.textures[0] ? UNIT.sky : UNIT.weather))
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    gl.viewport(0, 0, w, h)
  }
  /**
   * Binds the shared textures. Call after FrameBlock.upload() and before Pipeline.begin():
   * on tiers 0 and 1 the cloud layer is marched here, into its own small target.
   */
  bind() {
    const { gl, textures } = this
    const units = [UNIT.sky, UNIT.weather, UNIT.transmittance]
    for (let i = 0; i < 3; i++) {
      gl.activeTexture(gl.TEXTURE0 + units[i])
      gl.bindTexture(gl.TEXTURE_2D, textures[i])
    }
    if (this.pending && this.lighting.cloudCover > 0.02) this.layer?.prepare(this.pending)
    this.pending = null
    gl.activeTexture(gl.TEXTURE0)
  }
  /** Draw after all opaque geometry. Leaves depth test on (LEQUAL), depth writes on, blending off. */
  draw(frame: FrameState) {
    const { gl } = this
    if (!this.ready()) return
    gl.bindVertexArray(this.vao)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LEQUAL)
    gl.depthMask(false)
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)
    this.dome.use()
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    if (this.lighting.cloudCover > 0.02) this.layer?.drawLayer(frame)
    gl.depthMask(true)
    gl.bindVertexArray(null)
  }
  dispose() {
    const { gl } = this
    for (const p of [this.view, this.weather, this.dome]) p.dispose()
    this.layer?.dispose()
    for (const t of this.textures) gl.deleteTexture(t)
    gl.deleteFramebuffer(this.fbo)
    gl.deleteVertexArray(this.vao)
  }
}
