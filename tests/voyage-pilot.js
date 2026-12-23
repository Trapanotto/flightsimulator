import { clamp, angle } from '../src/engine/math.js'
import { automaticInput } from './pilot.js'

// Test joystick for the TBM. All control inputs go through the regular actuators.
export function journeyInput(app, manual) {
  const c = app.circuit,
    f = app.flight,
    s = f.systems
  if (!c?.plan || !s.running || s.parking) return manual
  if (c.taxi) {
    if (c.taxi.arrival) {
      if (f.flaps) s.operate('flaps', f)
      if (s.landing) s.operate('landing', f)
      if (!c.taxi.assist && f.speed > 10) return { ...manual, power: -1, brake: 1 }
    }
    return manual
  }
  if (f.onGround) return automaticInput(app, manual)
  if (c.index === 0 && f.gear) {
    s.operate('gear', f)
    while (f.flaps) s.operate('flaps', f)
    if (s.landing) s.operate('landing', f)
  }
  const { direction, altitude, remaining, along } = c.guidance(f)
  const landing = remaining < 10800
  if (landing && !f.gear) {
    s.operate('gear', f)
    s.operate('flaps', f)
    s.operate('flaps', f)
    if (!s.landing) s.operate('landing', f)
  }
  const phi = clamp(angle(direction - f.heading) * 2, -0.52, 0.52)
  const roll = clamp(1.8 * (phi - f.roll), -1, 1)
  const speed = landing ? 48 : remaining < 33000 ? 68 : 86
  const power = clamp((speed - f.speed) * 0.18, -1, 1)
  // Continue to settle after the threshold. Its nominal elevation can be
  // several metres higher than the downhill part of the streamed runway.
  const vs =
    c.final && along > 20
      ? -1.84
      : clamp(
          (altitude - f.pos[1]) * 0.18 - (c.final && along < -430 ? 2.9 : 0),
          landing ? -3.85 : -7,
          9.3,
        )
  const acceleration = clamp((vs - f.vs) * 1.15, -5, 5)
  const q = Math.exp(-f.pos[1] / 9200) * (f.speed / f.spec.stall) ** 2
  const pitch = clamp(
    (acceleration / f.speed + (2.7 * (1 / Math.cos(f.roll) - 1 + acceleration / 9.81)) / (4.25 * q)) /
      0.75,
    -1,
    1,
  )
  return { pitch, roll, power, brake: 0, trim: 0, yaw: 0 }
}
