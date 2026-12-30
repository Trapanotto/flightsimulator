// Visual, accelerated settling model. Heights are tied to the weather
// observation or preset, never the aircraft or the current terrain LOD.
import { clamp } from './math.js'

/**
 * @param {any} settings
 * @param {number[] | Float32Array | null} [out]
 */
export function snowClimate({ weather = 1, hour = 14, baseShift = 0, live }, out = null) {
  const afternoon = Math.cos(((hour - 15) * Math.PI) / 12)
  const local = Number.isFinite(live?.temperature) && Number.isFinite(live?.elevation)
  const precip = live?.rain ?? [0, 0, 0, 1, 0, 1, 0.7][weather] ?? 0
  let level, layer
  if (local) {
    level = live.elevation + (live.temperature - 1.1) * 148
    if (live.snow) level = Math.min(level, live.elevation - 93)
    layer = live.snow
      ? 0.84 + 0.16 * precip
      : Math.max(0.55 * precip, 0.43 * clamp((4 - live.temperature) / 6))
  } else {
    level =
      ([3010, 2700, 2370, 1570, 2540, 1910, 1760][weather] ?? 2700) + 0.6 * baseShift + 132 * afternoon
    layer = ([0.05, 0.14, 0.39, 0.91, 0.23, 0.78, 0.77][weather] ?? 0.14) * (0.93 - 0.07 * afternoon)
  }
  const c0 = clamp(level, -250, 3700)
  const c1 = clamp(layer)
  const c2 = clamp(precip)
  const c3 = Number(weather === 6 && !live)
  if (out) {
    out[0] = c0
    out[1] = c1
    out[2] = c2
    out[3] = c3
    return out
  }
  return [c0, c1, c2, c3]
}

export class SnowCover {
  constructor() {
    this._target = [0, 0, 0, 0]
    this._state = [0, 0, 0, 0]
    this.grid = null
    /** @type {number[] | null} */
    this.state = null
    this.time = 0
  }
  step(grid, settings, time) {
    const target = this._target
    snowClimate(settings, target)
    if (this.grid !== grid || !this.state || time < this.time) {
      const s = this._state
      s[0] = target[0]
      s[1] = target[1]
      s[2] = target[2]
      s[3] = target[3]
      this.state = s
    } else {
      const seconds = Math.max(0, time - this.time)
      const s = this.state
      const tau0 = s[0] > target[0] ? 15 : 56
      const tau1 = s[1] < target[1] ? 19 : 73
      s[0] += (target[0] - s[0]) * (1 - Math.exp(-seconds / tau0))
      s[1] += (target[1] - s[1]) * (1 - Math.exp(-seconds / tau1))
      s[2] += (target[2] - s[2]) * (1 - Math.exp(-seconds / 6))
      s[3] += (target[3] - s[3]) * (1 - Math.exp(-seconds / 13))
    }
    this.grid = grid
    this.time = time
    return this.state
  }
}

export const snowGLSL = `
uniform vec4 snowState;
float settledSnow(vec3 point,float wet){
  float height=smoothstep(-169.,346.,point.y-snowState.x);
  float moving=mix(1.,.52+.48*wet,snowState.w);
  return snowState.y*height*moving;
}
`
