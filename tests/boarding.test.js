import assert from 'node:assert/strict'
import test from 'node:test'
import { Boarding, boardingCamera, moveHatch, toggleHatch } from '../src/flight/boarding.js'
import { Flight } from '../src/flight/flight.js'
import { basis } from '../src/engine/math.js'
import { fleet, launch, places } from '../src/flight/data.js'
const make = () => new Flight(fleet[0], launch(places[2], 3), 3)
function travel(f, from, to, rate = 60) {
  const path = new Boarding(f, from, to, from?.startYaw || 0, 0, 1)
  let pos = null
  for (let i = 0; i < rate * 14 && !path.done; i++) {
    const frame = path.step(f, 1 / rate)
    const camera = boardingCamera(f, basis(f.heading), frame, 1.6)
    assert.ok(camera.pos.every(Number.isFinite))
    if (pos) assert.ok(Math.hypot(...camera.pos.map((x, j) => x - pos[j])) < 6 / rate)
    if (frame[0] < -0.51 && frame[0] > -0.74) assert.ok(f.hatch > 0.85)
    pos = camera.pos
  }
  assert.ok(path.done)
  return path.target
}
test('TBM · mehrere Bildraten, geöffnete Tür an der Schwelle, zurück zum Pilotensitz', () => {
  for (const rate of [24, 60, 144]) {
    const f = make()
    const walk = travel(f, null, 'walk', rate)
    assert.equal(f.hatch, 1)
    assert.equal(walk.kind, 'walk')
    toggleHatch(f)
    for (let i = 0; i < rate; i++) moveHatch(f, 1 / rate)
    assert.equal(f.hatch, 0)
    const cabin = travel(f, walk, 'cabin', rate)
    assert.equal(cabin.kind, 'cabin')
    assert.equal(travel(f, cabin, 'seat', rate), null)
    assert.equal(f.hatch, 0)
    assert.ok(f.systems.parking)
    assert.equal(f.systems.engine, 'off')
  }
})
test('TBM · Kabinenwechsel im Flug öffnet die Tür nicht', () => {
  const f = new Flight(fleet[0], launch(places[2], 0), 0)
  const cabin = travel(f, null, 'cabin')
  assert.equal(f.hatch, 0)
  travel(f, cabin, 'seat')
  assert.equal(f.hatch, 0)
})
