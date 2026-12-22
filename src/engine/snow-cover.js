// Visual, accelerated settling model. Heights are tied to the weather
// observation or preset, never the aircraft or the current terrain LOD.
import { clamp } from './math.js'

export function snowClimate({ weather = 1, hour = 14, baseShift = 0, live }) {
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
  return [clamp(level, -250, 3700), clamp(layer), clamp(precip), Number(weather === 6 && !live)]
}

export class SnowCover {
  step(grid, settings, time) {
    const target = snowClimate(settings)
    if (this.grid !== grid || !this.state || time < this.time) this.state = target
    else {
      const seconds = Math.max(0, time - this.time)
      const accumulating = this.state[1] < target[1]
      // Larger drifts linger after a front moves through. The wet sheen
      // responds first while the edge of the snowpack retreats gradually.
      const tau = [this.state[0] > target[0] ? 15 : 56, accumulating ? 19 : 73, 6, 13]
      for (let i = 0; i < 4; i++)
        this.state[i] += (target[i] - this.state[i]) * (1 - Math.exp(-seconds / tau[i]))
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
