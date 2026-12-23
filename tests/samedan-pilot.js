import { fullPilot } from './full-pilot.js'
import { clamp } from '../src/engine/math.js'

// Test joystick only. Preserve the normal six phases and all game controls.
// Round out over the sloping 03 using the current radio height.
export function samedanPilot() {
  const device = fullPilot(true)
  return {
    metrics: device.metrics,
    input(app, manual) {
      const axes = device.input(app, manual)
      const f = app.flight
      if (app.circuit?.index !== 5 || f.onGround) return axes
      const agl = f.pos[1] - f.ground - f.spec.clearance
      if (agl > 9) return axes
      const downward = clamp((f.ground - app.circuit.target.alt) * 0.23, 0, 1.35)
      const sink = clamp(1.15 + 0.26 * agl + downward, 1.15, 3.5)
      const accel = clamp((-sink - f.vs) * 1.15, -4, 4)
      const q = Math.exp(-f.pos[1] / 9200) * (f.speed / f.spec.stall) ** 2
      const pitch = clamp(
        (accel / f.speed + (2.7 * (1 / Math.cos(f.roll) - 1 + accel / 9.81)) / (4.25 * q)) / 0.75,
        -1,
        1,
      )
      return { ...axes, pitch }
    },
  }
}
