import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Walk, accessible, aircraftWalk } from '../src/flight/walk.js'
import { Flight } from '../src/flight/flight.js'
import { fleet, places, launch } from '../src/flight/data.js'

test('Rundgang · aircraftWalk sperrt Rumpf/Flügel für alle 9 Muster und lässt Aussenstart frei', () => {
  for (const spec of fleet) {
    assert.equal(aircraftWalk(spec, 0, 0), false, `${spec.id} origin should be blocked`)
    const w = new Walk(spec)
    assert.equal(aircraftWalk(spec, w.x, w.z), true, `${spec.id} start point should be free`)
  }
  const liner = fleet.find((a) => a.id === 'liner')
  assert.equal(aircraftWalk(liner, 14, 0), false, 'A320 wing should be blocked')
  assert.equal(aircraftWalk(liner, 22, 0), true, 'outside A320 wingtip should be free')

  const heli = fleet.find((a) => a.id === 'heli')
  assert.equal(aircraftWalk(heli, 0, 5.5), false, 'H125 tail boom should be blocked')
  assert.equal(aircraftWalk(heli, 4, 0), true, 'beside H125 should be free')
})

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
