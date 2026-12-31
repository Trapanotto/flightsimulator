import type { FlightState } from '../core/contracts.ts'

/** Three digits, north is 000. */
export const headingText = (radians: number) => {
  const degrees = ((Math.round((radians * 180) / Math.PI) % 360) + 360) % 360
  return String(degrees).padStart(3, '0') + '°'
}
/** m:ss.t */
export const timeText = (seconds: number) => {
  const tenths = Math.floor(Math.max(0, seconds) * 10 + 1e-6)
  const rest = tenths % 600
  return `${Math.floor(tenths / 600)}:${String(Math.floor(rest / 10)).padStart(2, '0')}.${rest % 10}`
}
/** Fast sink with less than eight seconds to the ground below. Normal approaches stay silent. */
export const terrainAhead = (s: Pick<FlightState, 'agl' | 'verticalSpeed'>) =>
  s.verticalSpeed < -7 && s.agl < -s.verticalSpeed * 8

/** Thumb offset in pixels to a stick deflection and how far the base has to follow. */
export function stickVector(dx: number, dy: number, radius: number) {
  const length = Math.hypot(dx, dy)
  const k = length > radius ? radius / length : 1
  return { x: (dx * k) / radius, y: (dy * k) / radius, pullX: dx * (1 - k), pullY: dy * (1 - k) }
}
