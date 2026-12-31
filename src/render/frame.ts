import type { FrameState } from '../core/contracts.ts'
import { FRAME_BINDING, type GL } from './gl.ts'

/**
 * Uniform block shared by all programs. Positions in shaders are
 * camera-relative ("rel"): world = rel + uCam.xyz (only for noise lookups).
 */
export const frameGLSL = `
layout(std140) uniform Frame {
  mat4 uViewProj;
  mat4 uInvViewProj;
  vec4 uCam;       // world position, w = time in s
  vec4 uSun;       // direction towards the sun, w = 0..1 daylight
  vec4 uSunColor;  // linear radiance of direct sunlight at the ground, w = exposure
  vec4 uSkyUp;     // ambient irradiance from above
  vec4 uSkyDown;   // ambient bounce from below
  vec4 uViewport;  // width, height, 1/width, 1/height
  vec4 uReliefBox; // rel.xz of the relief map's NW corner, 1/size, 1 = available
  vec4 uWeather4;  // cloud cover 0..1, cloud base m, cloud top m, haze 0..1
};
// Visual drop from earth curvature. Apply to every world vertex.
vec3 curve(vec3 rel) {
  rel.y -= dot(rel.xz, rel.xz) / (2.0 * 6371000.0);
  return rel;
}
`
export interface FrameLighting {
  daylight: number
  exposure: number
  sunColor: readonly [number, number, number]
  skyUp: readonly [number, number, number]
  skyDown: readonly [number, number, number]
  cloudCover: number
  cloudBase: number
  cloudTop: number
  haze: number
}

export class FrameBlock {
  private readonly data = new Float32Array(64)
  private readonly buffer: WebGLBuffer
  /** World x, z of the relief map corner, its edge in metres; size 0 = unavailable. */
  relief = { x: 0, z: 0, size: 0 }
  private readonly gl: GL
  constructor(gl: GL) {
    this.gl = gl
    this.buffer = gl.createBuffer()!
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.buffer)
    gl.bufferData(gl.UNIFORM_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW)
  }
  upload(f: FrameState, l: FrameLighting) {
    const d = this.data
    const { gl, relief } = this
    const p = f.camera.pos
    d.set(f.viewProj, 0)
    d.set(f.invViewProj, 16)
    let k = 32
    const put = (x: number, y: number, z: number, w: number) => {
      d[k] = x
      d[k + 1] = y
      d[k + 2] = z
      d[k + 3] = w
      k += 4
    }
    const color = (c: readonly number[], w: number) => put(c[0], c[1], c[2], w)
    put(p[0], p[1], p[2], f.time)
    color(f.sunDir, l.daylight)
    color(l.sunColor, l.exposure)
    color(l.skyUp, 0)
    color(l.skyDown, 0)
    put(f.width, f.height, 1 / f.width, 1 / f.height)
    put(relief.x - p[0], relief.z - p[2], relief.size ? 1 / relief.size : 0, relief.size ? 1 : 0)
    put(l.cloudCover, l.cloudBase, l.cloudTop, l.haze)
    gl.bindBufferBase(gl.UNIFORM_BUFFER, FRAME_BINDING, this.buffer)
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, d)
  }
  dispose() {
    this.gl.deleteBuffer(this.buffer)
  }
}
