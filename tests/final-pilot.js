import { clamp, angle } from '../src/engine/math.js'
// Deterministic controller for integration tests. No teleportation or
// direct aircraft state changes. Uses the same control axes as a player.
export function flyFinal(f, strip, weather) {
  const { along, side } = strip.relative(f.pos[0], f.pos[2])
  const a = f.spec
  const heading = angle(strip.heading - f.heading)
  const drift = weather.wind * (-strip.dz + 0.17 * strip.dx)
  const crab = f.onGround ? 0 : -drift / Math.max(8, f.speed)
  const yaw = clamp((heading + crab - side * 0.012) * 6, -1, 1)
  if (f.onGround) return { yaw, trim: 0, roll: 0, pitch: 0, brake: 1, power: -1 }
  const aim = Math.min(315, strip.length * 0.18)
  const height = f.pos[1] - f.ground - a.clearance
  const path = (aim - along) * 0.058
  const speed = a.stall * 1.35
  const power = height < 12 ? -1 : clamp((speed - f.speed) * 0.3, -1, 1)
  const vs = height < 9 ? -1.22 : clamp((path - height) * 0.16 - 0.058 * f.speed, -6, 3)
  const acceleration = clamp((vs - f.vs) * 1.18, -4, 4)
  const q = Math.exp(-f.pos[1] / 9200) * (f.speed / a.stall) ** 2
  const pitch = clamp(
    (acceleration / f.speed + (2.7 * acceleration) / 9.81 / (4.25 * q)) / (0.29 * a.agility + 0.25),
    -1,
    1,
  )
  return { trim: 0, pitch, roll: clamp(-1.5 * f.roll, -1, 1), yaw, brake: 0, power }
}
