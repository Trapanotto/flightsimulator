import { clamp, RAD } from './math.js'

/**
 * Sample altitude-adjusted wind speed, direction and unit axis from a live observation.
 * @param {any} live
 * @param {number} altitudeM
 */
export function windAtAltitude(live, altitudeM) {
  const s0 = live?.wind ?? 0
  const d0 = live?.direction ?? 0
  const agl = Math.max(0, altitudeM - (live?.elevation ?? 0))
  const s80 = live?.wind80 ?? s0
  const d80 = live?.dir80 ?? d0
  const lowT = clamp(agl / 150, 0, 1)
  const dDelta = ((d80 - d0 + 540) % 360) - 180
  let speed = s0 + (s80 - s0) * lowT
  let direction = (d0 + dDelta * lowT + 360) % 360
  if (agl > 150) {
    const aloftT = clamp((agl - 150) / 2350, 0, 1)
    speed = clamp(speed * (1 + 0.42 * aloftT), 0, 85)
    direction = (direction + 14 * aloftT + 360) % 360
  }
  const rad = direction * RAD
  return { speed, direction, axis: [-Math.sin(rad), Math.cos(rad)] }
}
