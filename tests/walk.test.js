import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Walk, accessible } from '../src/flight/walk.js'
import { Flight } from '../src/flight/flight.js'
import { fleet, places, launch } from '../src/flight/data.js'

test('Rundgang · Propeller, Flügel und Rumpf begrenzen die Bewegung', () => {
  const w = new Walk()
  assert.ok(accessible(w.x, w.z))
  for (const [x, z] of [
    [0, 0],
    [0, 4],
    [1.5, -4.6],
    [5, -0.6],
    [25, 0],
  ])
    assert.ok(!accessible(x, z))
  const keys = new Set(['KeyW', 'ShiftLeft'])
  for (let n = 0; n < 400; n++) {
    w.move(keys, w.startYaw, 1 / 60)
    assert.ok(accessible(w.x, w.z))
  }
  const f = new Flight(fleet[0], launch(places[2], 3), 3)
  const camera = w.camera(f, { elevation: () => ({ h: 427 }) }, 0, 0, 1, 1.6)
  assert.ok(Math.abs(camera.pos[1] - 428.66) < 0.03)
  assert.equal(f.speed, 0)
  assert.equal(f.throttle, 0)
  assert.ok(f.systems.parking)
})
