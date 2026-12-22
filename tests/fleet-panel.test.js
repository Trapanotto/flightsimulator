import test from 'node:test'
import assert from 'node:assert/strict'
import { fleet } from '../src/flight/data.js'
import { Flight } from '../src/flight/flight.js'
import {
  at,
  fleetPanel,
  fleetLens,
  fleetControls,
  hardware,
  pickFleet,
  powerGrip,
} from '../src/aircraft/fleet-panel.js'
import { basis, dot, sub } from '../src/engine/math.js'

for (const spec of fleet.filter((spec) => fleetPanel(spec.id))) {
  test(spec.id + ' · Schalter und Drehknöpfe aus drei Sitzpositionen erreichbar', () => {
    const f = new Flight(spec, { alt: 2400, heading: 37 })
    const p = fleetPanel(spec.id)
    const buttons = fleetControls(f)
    assert.equal(buttons.filter((b) => b.id.startsWith('fleet-')).length, 12)
    assert.equal(new Set(buttons.map((b) => b.id)).size, buttons.length)
    for (const b of buttons) {
      for (const head of [
        [0, 0, 0],
        [0.16, -0.082, -0.147],
        [-0.17, 0.1, 0.15],
      ]) {
        const point = at(p, b.x, b.y, 0.008)
        assert.equal(pickFleet(head, sub(point, head), f), b.id)
        if (b.rail || b.rotary) {
          const { point: grip, radius } = hardware(p, b)
          grip[1] += b.rotary ? 0 : b.active ? radius : -radius
          grip[2] += radius * (b.rotary ? 0.78 : 1.49)
          assert.equal(pickFleet(head, sub(grip, head), f), b.id)
        }
        if (head[0] === 0) {
          for (const aspect of [4 / 3, 16 / 9, 21 / 9]) {
            const lens = fleetLens(p, aspect, 1),
              cam = basis(lens.yaw, lens.pitch)
            const z = dot(cam.f, point) * lens.tan
            assert.ok(
              z > 0 && Math.abs(dot(cam.r, point)) < z * aspect && Math.abs(dot(cam.u, point)) < z,
              b.id,
            )
          }
        }
      }
    }
    if (f.systems.capacity)
      for (const power of [0, 0.5, 1]) {
        f.throttle = power
        assert.equal(pickFleet([0, 0, 0], powerGrip(p, power), f), 'powerLever')
      }
  })
}
