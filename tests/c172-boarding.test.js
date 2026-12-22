import test from 'node:test'
import assert from 'node:assert/strict'
import { Flight } from '../src/flight/flight.js'
import { Boarding, boardingCamera, moveHatch, toggleHatch } from '../src/flight/boarding.js'
import { fleet, launch, places } from '../src/flight/data.js'
import { basis, sub, angle } from '../src/engine/math.js'
import { acousticScene } from '../src/audio/acoustic-scene.js'
import { skyhawkWalk } from '../src/flight/walk.js'
import { skySeat } from '../src/aircraft/c172-cabin.js'
import { station172, skin172 } from '../src/aircraft/c172-airframe.js'

const flight = (start = 3) =>
  new Flight(
    fleet.find((a) => a.id === 'sport'),
    launch(places[0], start),
    start,
  )

function follow(f, source, to, hz, initial = null) {
  const path = new Boarding(f, source, to, source?.startYaw ?? 0, source?.startTilt ?? 0, 1, initial)
  const attitude = basis(f.heading),
    dt = 1 / hz
  let prev = path.current,
    acoustic = null,
    steps = 0
  for (let i = 0; !path.done && i < hz * 18; i++) {
    const p = path.step(f, dt)
    const cam = boardingCamera(f, attitude, p, 1.6)
    const { state, next } = acousticScene(
      f,
      { wind: 0, weather: 0 },
      3,
      { kind: 'walk', transfer: path },
      cam,
      null,
      0,
      acoustic,
    )
    acoustic = next
    steps += state.events.filter((e) => e.type === 'step').length
    assert.ok(p.every(Number.isFinite) && cam.pos.every(Number.isFinite))
    assert.ok(Math.hypot(...sub(p, prev)) < 5.2 * dt)
    assert.ok(Math.abs(angle(p[3] - prev[3])) < 8 * dt)
    if (Math.abs(p[0] + 0.631) < 0.086) {
      assert.ok(f.hatch > 0.96)
      assert.ok(p[1] > 0.21 && p[1] < 0.93)
      assert.ok(p[2] > -1.91 && p[2] < -1.19)
    }
    if (!f.onGround) assert.equal(f.hatch, 0)
    prev = p
  }
  assert.ok(path.done)
  if (to === 'seat') assert.ok(Math.hypot(...sub(prev, skySeat)) < 1e-8)
  if (to === 'walk' || source?.kind === 'walk') assert.equal(steps, 1)
  else assert.equal(steps, 0)
  return path.target
}
test('Skyhawk · Durchgang in beiden Richtungen bei 24, 60 und 144 Bildern pro Sekunde', () => {
  for (const hz of [24, 60, 144]) {
    const f = flight()
    const walk = follow(f, null, 'walk', hz, [...skySeat, 0.113, -0.438, 0.414])
    assert.equal(walk.kind, 'walk')
    assert.equal(f.hatch, 1)
    assert.ok(skyhawkWalk(walk.x, walk.z))
    assert.match(toggleHatch(f), /Pilotentür/)
    for (let k = 0; k < hz; k++) moveHatch(f, 1 / hz)
    assert.equal(f.hatch, 0)
    const cabin = follow(f, walk, 'cabin', hz)
    assert.equal(cabin.kind, 'cabin')
    assert.equal(f.hatch, 0)
    const outside = follow(f, cabin, 'walk', hz)
    assert.equal(f.hatch, 1)
    assert.equal(follow(f, outside, 'seat', hz), null)
    assert.equal(f.hatch, 0)
    assert.ok(!f.systems.running && f.systems.parking)
  }
})
test('Skyhawk · im Flug bleibt die Tür zu, der Gang schliesst beide Sitzreihen ein', () => {
  const f = flight(0),
    cabin = follow(f, null, 'cabin', 60)
  const extremes = []
  for (const key of ['KeyW', 'KeyS']) {
    for (let i = 0; i < 210; i++) cabin.move(new Set([key, 'KeyD']), 0, 1 / 60)
    extremes.push(cabin.z)
    assert.ok(Math.abs(cabin.x) < 0.2)
    assert.ok(cabin.eye - cabin.height * 0.43 < 0.92)
  }
  assert.ok(extremes[1] - extremes[0] > 1.1)
  follow(f, cabin, 'seat', 60)
  assert.ok(f.systems.running && f.systems.screens)
})
test('Skyhawk · Aussenkontur und Rundgang passen zu Pilotensitz, Tür, Fahrwerk und Streben', () => {
  const [x, y, z] = skySeat
  const [, , bottom, roof] = station172(z)
  assert.ok(roof - y > 0.26 && bottom < -0.31)
  assert.ok(skin172(z, y) > Math.abs(x) + 0.26)
  for (const p of [
    [-0.8, -1.5],
    [-1.48, -1.82],
    [0.5, -3.83],
    [-1.22, 0.31],
    [1.61, -0.79],
  ])
    assert.equal(skyhawkWalk(...p), false)
  for (const p of [
    [-2, -1.58],
    [-4, -0.97],
    [3, 0.92],
  ])
    assert.equal(skyhawkWalk(...p), true)
})
