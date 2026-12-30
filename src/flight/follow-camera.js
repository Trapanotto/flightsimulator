import { add, clamp, cross, mul, norm } from '../engine/math.js'

const rotate = (a, b, t) => add(mul(a, Math.cos(t)), mul(b, Math.sin(t)))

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
