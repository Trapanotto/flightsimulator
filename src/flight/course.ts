// The ring course of a place: race logic plus drawing as camera-facing ribbons with a bright core and soft halo.
import type { AircraftSpec, FlightState, FrameState, Ground } from '../core/contracts.ts'
import { lonLatToWorld } from '../core/geo.ts'
import { DEG } from '../core/math.ts'
import type { Place } from '../core/places.ts'
import { atmosphereGLSL } from '../render/atmosphere.ts'
import { createProgram } from '../render/gl.ts'
import type { GL, Program } from '../render/gl.ts'
import { Race } from './race.ts'
import type { RaceEvent } from './race.ts'

const MAX = 12
const SEGMENTS = 96

const vertex =
  atmosphereGLSL +
  `
uniform vec4 uRing[${MAX}];  // rel centre, radius
uniform vec4 uStyle[${MAX}]; // direction xz, direction y, opacity
uniform vec2 uKind[${MAX}];  // highlight, missed
out vec3 vRel;
out vec4 vData; // across -1..1, highlight, opacity, core width
out vec2 vArc;  // angle, missed
void main() {
  vec4 ring = uRing[gl_InstanceID];
  vec4 style = uStyle[gl_InstanceID];
  vec3 n = vec3(style.x, style.z, style.y);
  vec3 a = normalize(cross(n, vec3(0.0, 1.0, 0.0)));
  vec3 b = cross(a, n);
  float angle = float(gl_VertexID >> 1) * ${((2 * Math.PI) / SEGMENTS).toFixed(8)};
  float side = float(gl_VertexID & 1) * 2.0 - 1.0;
  vec3 radial = cos(angle) * a + sin(angle) * b;
  vec3 tangent = cos(angle) * b - sin(angle) * a;
  vec3 p = ring.xyz + radial * ring.w;
  float dist = max(length(p), 1.0);
  // World size of one pixel at the ring, from the vertical projection scale.
  float scale = length(vec3(uViewProj[0].y, uViewProj[1].y, uViewProj[2].y));
  float pixel = dist * 2.0 * uViewport.w / scale;
  float highlight = uKind[gl_InstanceID].x;
  float core = max(ring.w * mix(0.010, 0.018, highlight), pixel * mix(0.7, 1.1, highlight));
  float halo = max(core * 6.0, pixel * 6.0);
  vec3 across = cross(tangent, p / dist);
  across /= max(length(across), 0.05);
  p += across * side * halo;
  vRel = curve(p);
  vData = vec4(side, highlight, style.w, core / halo);
  vArc = vec2(angle, uKind[gl_InstanceID].y);
  gl_Position = uViewProj * vec4(vRel, 1.0);
}`
const fragment =
  atmosphereGLSL +
  `
in vec3 vRel;
in vec4 vData;
in vec2 vArc;
out vec4 outColor;
void main() {
  float d = abs(vData.x);
  float aa = fwidth(vData.x);
  float core = 1.0 - smoothstep(vData.w - aa, vData.w + aa, d);
  float halo = exp(-d * d * 7.0) * (1.0 - smoothstep(0.7, 1.0, d));
  float shimmer = 0.85 + 0.15 * sin(vArc.x * 3.0 - uCam.w * 2.5);
  vec3 tint = mix(vec3(0.75, 0.88, 1.0), vec3(1.0, 0.36, 0.04), vData.y);
  tint = mix(tint, vec3(1.0, 0.08, 0.05), vArc.y);
  float light = mix(0.35, 1.0, clamp(uSun.w, 0.0, 1.0));
  vec3 hot = mix(tint, vec3(1.0), mix(0.5, 0.12, vData.y)) * mix(1.5, 2.8, vData.y);
  float glow = halo * mix(0.10, 0.42, vData.y) * shimmer;
  float alpha = clamp(max(core * mix(0.85, 1.0, vData.y), glow), 0.0, 1.0) * vData.z;
  vec3 color = mix(tint * mix(0.9, 1.8, vData.y), hot, core) * light;
  outColor = vec4(finish(color, vRel).rgb * alpha, alpha);
}`

export class Course {
  readonly race: Race
  /** For the HUD: rings done, total, time in seconds. */
  readonly progress = { index: 0, count: 0, time: 0 }
  private readonly gl: GL
  private readonly program: Program
  private readonly vao: WebGLVertexArrayObject
  private readonly ring = new Float32Array(MAX * 4)
  private readonly style = new Float32Array(MAX * 4)
  private readonly kind = new Float32Array(MAX * 2)

  /** The path search runs in slices inside update(); rings appear about half a second later. */
  constructor(gl: GL, place: Place, spec: AircraftSpec, ground: Ground, from?: FlightState) {
    this.gl = gl
    const [x, z] = lonLatToWorld(place.lon, place.lat)
    const start = from
      ? { x: from.pos[0], z: from.pos[2], alt: from.pos[1], heading: from.heading }
      : { x, z, alt: place.alt, heading: place.heading * DEG }
    this.race = new Race(place.id, start, spec, ground, true)
    this.program = createProgram(gl, vertex, fragment)
    this.vao = gl.createVertexArray()!
  }

  ready() {
    return this.program.ready()
  }

  /** Once per frame after Flight.step. */
  update(dt: number, state: FlightState): RaceEvent | null {
    const { race, progress } = this
    const event = race.update(dt, state)
    progress.index = race.next
    progress.count = race.rings.length
    progress.time = race.time
    return event
  }

  /** Blended, depth-tested, no depth write: call after opaque geometry, sky and clouds. */
  draw(frame: FrameState) {
    const course = this.race
    if (!course.rings.length || !this.program.ready()) return
    const { gl, program, ring, style, kind } = this
    const cam = frame.camera.pos
    let n = 0
    // Far to near, so that near halos blend over distant rings.
    for (let i = Math.min(course.rings.length, MAX) - 1; i >= 0; i--) {
      const r = course.rings[i]
      let opacity = 1
      let grow = 1
      if (r.hit >= 0) {
        const t = (course.clock - r.hit) / 0.7
        if (t > 1) continue
        opacity = (1 - t) * (1 - t)
        if (!r.missed) grow = 1 + t * 0.5
      } else {
        opacity = i === course.next ? 1 : Math.max(0.35, 0.9 - (i - course.next) * 0.12)
        if (i === course.next) grow = 1 + 0.012 * Math.sin(course.clock * 3)
      }
      ring[n * 4] = r.pos[0] - cam[0]
      ring[n * 4 + 1] = r.pos[1] - cam[1]
      ring[n * 4 + 2] = r.pos[2] - cam[2]
      ring[n * 4 + 3] = r.radius * grow
      style[n * 4] = r.dir[0]
      style[n * 4 + 1] = r.dir[2]
      style[n * 4 + 2] = r.dir[1]
      style[n * 4 + 3] = opacity
      kind[n * 2] = i <= course.next ? 1 : 0
      kind[n * 2 + 1] = r.missed ? 1 : 0
      n++
    }
    if (!n) return
    program.use()
    gl.uniform4fv(program.u('uRing'), ring)
    gl.uniform4fv(program.u('uStyle'), style)
    gl.uniform2fv(program.u('uKind'), kind)
    gl.bindVertexArray(this.vao)
    gl.enable(gl.DEPTH_TEST)
    gl.depthMask(false)
    gl.disable(gl.CULL_FACE)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, (SEGMENTS + 1) * 2, n)
    gl.disable(gl.BLEND)
    gl.depthMask(true)
    gl.bindVertexArray(null)
  }

  dispose() {
    this.program.dispose()
    this.gl.deleteVertexArray(this.vao)
  }
}
