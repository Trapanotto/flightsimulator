import { basis, angle, add, cross, mul, norm, clamp, damp } from '../engine/math.js'
import { rigidFlight } from './rigid-flight.js'

const g = 9.81
const rotate = (a, b, t) => add(mul(a, Math.cos(t)), mul(b, Math.sin(t)))
// Integrate an orthonormal wind frame. The velocity, lift and lateral axes
// remain continuous through vertical flight. Euler angles are readouts only.
export function aerobatics(f, dt, input, assist, turbulence) {
  if (!assist) return rigidFlight(f, dt, input, turbulence)
  // Turning assistance on in a slip must not align the nose with the
  // velocity vector in a single frame. First let the tail restore alignment.
  if (f.dynamics && (f.stall || Math.abs(f.beta) > 0.008 || Math.abs(f.yawRate) > 0.146)) {
    const roll = clamp(-f.roll * 0.31 - f.rollRate * 0.24, -0.79, 0.79)
    const yaw = clamp(f.beta * 0.94 - f.yawRate * 0.55, -0.78, 0.78)
    const pitch = f.stall ? -Math.sign(f.alpha) * 0.087 : 0
    return rigidFlight(
      f,
      dt,
      {
        ...input,
        roll: Math.abs(input.roll) > 0.025 ? input.roll : roll,
        pitch: Math.abs(input.pitch) > 0.025 ? input.pitch : pitch,
        yaw: Math.abs(input.yaw) > 0.06 ? input.yaw : yaw,
      },
      turbulence,
    )
  }
  f.dynamics = null
  f.beta = f.yawRate = 0
  const a = f.spec
  const b = f.path ?? basis(f.heading, f.gamma, f.roll)
  const v = Math.max(4, f.speed)
  const rho = Math.exp(-Math.max(0, f.pos[1]) / 9200)
  const q = rho * (v / a.stall) ** 2
  const authority = clamp(v / (a.stall * 1.12), 0.06, 1)
  const trimLift = assist && Math.abs(input.pitch) < 0.18 ? b.u[1] : 1
  const flap = f.systems.flapPosition * 0.165
  const neutral = clamp((trimLift / Math.max(0.55, q) - 0.24 - flap) / 4.25, -0.137, 0.155)
  const aerobatic = ['extra', 'bi'].includes(a.id)
  const limit = aerobatic ? (a.id === 'extra' ? 8 : 6.2) : a.id === 'liner' ? 2.65 : 4.3
  const rollCommand = input.roll * a.agility * authority * (aerobatic ? 1.38 : 1)
  let righting = 0
  if (assist && Math.abs(input.roll) < 0.025 && Math.abs(input.pitch) < 0.18)
    righting = clamp(-f.roll * 1.24, -1.55, 1.55)
  f.rollRate = damp(f.rollRate, rollCommand + righting + turbulence, 5.1, dt)
  const bank = rotate(b.r, b.u, -f.rollRate * dt)
  const up = norm(cross(bank, b.f))
  const target = neutral + f.trim + input.pitch * (aerobatic ? 0.202 : 0.166) * authority
  const previous = f.alpha
  f.alpha = damp(previous, clamp(target, assist ? -0.201 : -0.31, assist ? 0.208 : 0.34), 3.9, dt)
  f.stall = Math.abs(f.alpha) > 0.218
  const separation = clamp((Math.abs(f.alpha) - 0.211) / 0.12)
  const cl = clamp((0.24 + 4.25 * f.alpha + flap) * (1 - 0.74 * separation), -1.04, 1.32)
  f.load = clamp(q * cl, -limit * 0.58, limit)
  // Project gravity onto all three moving axes, including inverted flight.
  const pitchRate = (g * (f.load - up[1])) / v
  const yawRate = input.yaw * 0.31 * authority - (g * bank[1]) / v
  const direction = norm(add(b.f, add(mul(up, dt * pitchRate), mul(bank, dt * yawRate))))
  const r = norm(cross(direction, up)),
    u = norm(cross(r, direction))
  f.path = { f: direction, r, u }
  f.pitchRate = pitchRate + (f.alpha - previous) / dt
  const nose = rotate(direction, u, f.alpha)
  const roof = norm(cross(r, nose))
  f.attitude = { r, u: roof, f: nose }
  f.heading = angle(Math.atan2(nose[0], -nose[2]))
  f.roll = Math.atan2(-r[1], roof[1])
  f.pitch = Math.asin(clamp(nose[1], -1, 1))
  f.gamma = Math.asin(clamp(direction[1], -1, 1))
  const drive = a.thrust * f.systems.power * rho ** 0.55 * clamp(1.26 - (0.65 * v) / a.cruise, 0.2, 1.2)
  const ref = ((0.84 * a.cruise) / a.stall) ** 2
  const drag0 =
    a.id === 'sail' ? 0.0058 : Math.max(0.011, ((a.thrust * 0.61 * 0.715) / g - 0.062 / ref) / ref)
  const drag =
    g *
    (q *
      (drag0 +
        flap * 0.039 +
        (a.retract ? f.gearPos * 0.009 : 0) +
        separation * 0.23 +
        input.brake * 0.048) +
      ((a.id === 'sail' ? 0.027 : 0.062) * f.load ** 2) / Math.max(0.16, q))
  f.speed = clamp(f.speed + dt * (drive - drag - g * direction[1]), 3, a.cruise * 1.62)
  f.vs = f.speed * direction[1] + turbulence * 3
}

// A horizon-seeking chase camera. Project the previous right axis onto
// the new image plane to avoid a 180 degree camera cut at the loop apex.
export function follow(previous, dir, dt) {
  const forward = previous ? norm(add(previous.f, mul(dir.f, Math.expm1(dt * 7)))) : dir.f
  const old = previous?.r ?? dir.r
  const up = norm(cross(old, forward))
  const r = norm(cross(forward, up))
  // Wing height is continuous through inverted flight and the ±π roll wrap.
  // Let the camera lean a little into turns. Fade levelling near vertical,
  // where the projected horizon becomes ambiguous, and limit recovery speed.
  const bank = Math.atan2(-r[1], up[1])
  const lean = -0.31 * dir.r[1]
  const horizon = clamp(2 * Math.hypot(forward[0], forward[2]))
  const correction = clamp((bank - lean) * -Math.expm1(-5 * dt * horizon), -2.4 * dt, 2.4 * dt)
  const right = rotate(r, up, correction)
  return { f: forward, r: right, u: norm(cross(right, forward)) }
}
