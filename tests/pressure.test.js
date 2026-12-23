import test from 'node:test'
import assert from 'node:assert/strict'
import { Flight } from '../src/flight/flight.js'
import { fleet, places, launch } from '../src/flight/data.js'
import { buildAtis } from '../src/flight/atc.js'

const idle = { roll: 0, pitch: 0, yaw: 0, trim: 0, brake: 0, power: 0 }
const M = 3.28084
function parked(id, start, weather) {
  const spot = launch(
    places.find((p) => p.name === 'Zürich'),
    start,
  )
  const f = new Flight(
    fleet.find((a) => a.id === id),
    spot,
    start,
  )
  const step = (seconds, w = weather) => {
    for (let i = 0; i < seconds * 120; i++)
      f.step(1 / 120, idle, { assist: true, wind: 0, weather: w }, spot.alt)
  }
  step(0.5)
  const gauge = f.systems.c172 ?? f.systems.cj4
  return { f, gauge, step, error: () => gauge.altitude(f.pos[1] * M) - f.pos[1] * M }
}
for (const id of ['sport', 'jet'])
  test(id + ' · QNH vom Tower ergibt bei jedem Wetter die Platzhöhe', () => {
    for (let weather = 0; weather < 7; weather++) {
      const { qnh } = buildAtis('LSZH', { weather })
      const ready = parked(id, 1, weather)
      assert.equal(ready.gauge.baro, qnh)
      assert.ok(Math.abs(ready.error()) < 0.01)
      // After a cold start the standard setting stays until the pilot turns the knob.
      const cold = parked(id, 3, weather)
      assert.equal(cold.gauge.baro, 1013)
      assert.ok(Math.abs(cold.error() - 27 * (1013 - qnh)) < 0.01)
      cold.gauge.baro = qnh
      assert.ok(Math.abs(cold.error()) < 0.01)
    }
  })
test('Wetterwechsel · der Höhenmesser läuft langsam weg, bis das neue QNH eingestellt ist', () => {
  const { gauge, step, error } = parked('sport', 1, 0)
  step(1, 5)
  assert.ok(error() > 5 && error() < 60)
  step(150, 5)
  assert.equal(gauge.baro, 1024)
  assert.ok(Math.abs(error() - 27 * 22) < 1)
  gauge.baro = buildAtis('LSZH', { weather: 5 }).qnh
  assert.ok(Math.abs(error()) < 1)
})
