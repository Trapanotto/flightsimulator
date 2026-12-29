import { clamp } from '../engine/math.js'

// Engine and drag figures behind the published climb, cruise and take-off
// numbers in poh-calibration.js. Everything is per kilogram of the default
// loading: `power` in W/kg at the propeller, `static` thrust in m/s².
// Drag coefficients refer to the clean stall speed, where lift equals weight.
export const engines = {
  falcon: { static: 2.88, power: 162, critical: 0.43, cd0: 0.0119, induced: 0.077, windmill: 0.009 },
  sport: { static: 1.98, power: 111, cd0: 0.0212, induced: 0.085, windmill: 0.0139 },
  jet: { static: 3.9, fade: 0.0035, lapse: 0.41, cd0: 0.0177, induced: 0.082 },
  twin: { static: 3.66, power: 200, critical: 0.48, cd0: 0.0225, induced: 0.062, windmill: 0.006 },
  liner: { static: 3.4, fade: 0.0068, lapse: 0.414, cd0: 0.0218, induced: 0.06 },
  bi: { static: 4.94, power: 235, cd0: 0.0336, induced: 0.13, windmill: 0.0039 },
  extra: { static: 4.85, power: 260, cd0: 0.0211, induced: 0.1, windmill: 0.0034 },
  sail: { static: 0, cd0: 0.0058, induced: 0.027 },
}
// Approach speed over the clean stall. Without flaps it needs more margin.
export const approach = (spec) => spec.stall * (['sail', 'bi', 'extra'].includes(spec.id) ? 1.36 : 1.22)
/**
 * @param {number} altitude
 * @param {any} [live]
 */
export const density = (altitude, live = null) => {
  const isa = Math.exp(-Math.max(0, altitude) / 9200)
  if (!live || !Number.isFinite(live.temperature)) return isa
  const isaT = 15 - (Math.max(0, altitude) / 1000) * 6.5
  const oat = live.temperature - (altitude - (live.elevation ?? 0)) * 0.0065
  const pRatio = (live.qnh ?? 1013.25) / 1013.25
  const tRatio = (isaT + 273.15) / clamp(oat + 273.15, 200, 340)
  return clamp(isa * pRatio * tRatio, 0.05, 1.25)
}

// A propeller turns shaft power into thrust, so thrust falls with airspeed.
// Turboprops are flat-rated up to a critical density. Piston engines lose
// power from sea level. At idle the propeller of either windmills and brakes.
// Jet thrust fades with speed and follows a power of the density.
export function thrust(spec, power, speed, rho) {
  const e = engines[spec.id]
  if (!e?.static) return 0
  if (e.fade != null) return (e.static * power * rho ** e.lapse) / (1 + e.fade * speed)
  const lapse = e.critical ? Math.min(1, rho / e.critical) : Math.max(0, 1.132 * rho - 0.132)
  const pull = (e.power * power * lapse) / Math.cbrt(speed ** 3 + (e.power / e.static) ** 3)
  const idle = 1 - clamp(power / 0.2)
  return pull - 9.81 * idle * (e.windmill ?? 0) * rho * (speed / spec.stall) ** 2
}
// Lever position for steady flight along a path, used for flights that
// begin in the air and for the fuel estimate.
export function levelThrottle(spec, speed, altitude, { gamma = 0, flap = 0, gear = 0 } = {}) {
  const e = engines[spec.id]
  if (!e?.static) return 0
  const rho = density(altitude)
  const q = rho * (speed / spec.stall) ** 2
  const drag = 9.81 * (q * (e.cd0 + flap * 0.0061 + gear * 0.009) + e.induced / q + Math.sin(gamma))
  return clamp(drag / thrust(spec, 1, speed, rho), 0.05, 1)
}
