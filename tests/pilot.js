import { angle, clamp } from '../src/engine/math.js'
export function flightControls(f, c, cmd) {
  const { altitude, direction } = c.guidance(f)
  const delta = angle(direction - f.heading)
  const phi = clamp(delta * 2, -0.5, 0.5)
  const roll = clamp(1.8 * (phi - f.roll), -1, 1)
  if (c.index >= 3 && !f.gear) {
    cmd('gear')
    cmd('flaps')
    cmd('flaps')
    cmd('landing')
  }
  const speed = c.index < 3 ? 60 : 48
  const power = clamp((speed - f.speed) * 0.18, -1, 1)
  const vs = clamp((altitude - f.pos[1]) * 0.18 - (c.index >= 4 ? 2.8 : 0), -3.85, 8)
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
// Test-only input device for the accelerated browser test.
export function automaticInput(app, manual) {
  const f = app.flight,
    s = f.systems,
    c = app.circuit
  if (!c || s.parking || !s.running) return manual
  if (f.onGround)
    return f.touchdown
      ? { ...manual, power: -1, brake: 1 }
      : { ...manual, power: 1, pitch: +(f.speed > 43) }
  const cmd = (name) => s.operate(name, f)
  if (c.index === 0 && f.gear) {
    cmd('gear')
    while (f.flaps) cmd('flaps')
    if (s.landing) cmd('landing')
  }
  return flightControls(f, c, cmd)
}
