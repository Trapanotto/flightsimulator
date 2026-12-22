import { angle, clamp } from '../src/engine/math.js'
import { atDistance } from '../src/flight/taxi.js'
import { automaticInput } from './pilot.js'

// Virtual test joystick. The same aircraft, switches, control rate limits,
// gear checks and friction model as in an interactive flight remain active.
export function fullPilot(useHelper = false) {
  let outbound,
    linedUp = false,
    maxOut = 0,
    maxIn = 0,
    worstSpeed = 0
  const stages = new Set()
  const step = (app, manual) => {
    const c = app.circuit,
      f = app.flight,
      s = f.systems
    if (!c?.full || !f.onGround || s.parking || !s.running) return automaticInput(app, manual)
    if (useHelper && !c.taxi) return automaticInput(app, manual)
    if (!outbound) outbound = c.taxi
    if (!c.result && linedUp) return automaticInput(app, manual)
    const t = c.result ? c.taxi : outbound
    if (!t) return { ...manual, power: -1, brake: 1 }
    if (t !== c.taxi) t.update(f)
    const { along, side } = c.strip.relative(f.pos[0], f.pos[2])
    if (t.arrival) {
      maxIn = Math.max(maxIn, t.miss)
      if (s.landing) s.operate('landing', f)
      if (f.flaps) s.operate('flaps', f)
    } else maxOut = Math.max(maxOut, t.miss)
    if (t.s > 200 && !t.arrival) worstSpeed = Math.max(worstSpeed, f.speed)
    if (useHelper) {
      if (t.arrival && !t.assist && f.speed > 10) return { ...manual, power: -1, brake: 1 }
      return manual
    }
    const next = atDistance(t.route, t.s + Math.max(5.8, Math.min(23, f.speed * 1.42)))
    const e = angle(c.strip.heading + Math.atan2(next.b - side, next.a - along) - f.heading)
    let target = clamp(3.5 + 0.068 * (t.turnDistance - 43), 3.5, 9)
    if (!t.arrival && t.distance < 4) {
      linedUp = true
      return automaticInput(app, manual)
    }
    if (t.arrival && t.remaining < 26) target = clamp((t.remaining - 1) * 0.26, 0.72, 1.75)
    const stop = t.arrival && t.distance < 1.7
    const power = stop ? 0 : clamp(0.031 + (target - f.speed) * 0.21, 0, 0.52)
    const brake = stop ? 1 : clamp((f.speed - target - 0.36) * 0.52)
    const yaw = stop ? 0 : clamp(e * 2.65, -1, 1)
    return { ...manual, power: clamp((power - f.throttle) * 10, -1, 1), brake, yaw }
  }
  return {
    input(app, manual) {
      const c = app.circuit
      if (c) stages.add(c.phase === 'flying' ? c.phase + c.index : c.phase)
      return step(app, manual)
    },
    metrics() {
      return { maxIn, maxOut, worstSpeed, stages: [...stages] }
    },
  }
}
