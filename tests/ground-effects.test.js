import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fleet, places } from '../src/flight/data.js'
import { Flight } from '../src/flight/flight.js'
import {
  GroundWake,
  contacts,
  particleAt,
  mist,
  drop,
  dust,
  smoke,
  hardSurface,
} from '../src/engine/ground-wake.js'
import { runway } from '../src/world/runway.js'
import { localGrid } from '../src/engine/math.js'
import { localPosition } from '../src/world/apron.js'

function testRoll(id = 'falcon', wet = false) {
  const f = new Flight(
    fleet.find((a) => a.id === id),
    places[2],
    1,
  )
  const wake = new GroundWake(),
    world = { runway: { relative: () => ({ inside: true }) }, visibleSurface: () => ({ h: 410 }) }
  const settings = { weather: wet ? 3 : 1, quality: 1, wind: 2 }
  f.pos = [0, 410 + f.spec.clearance, 0]
  f.ground = 410
  f.speed = id === 'heli' ? 0 : 39
  f.heading = 0
  function tick(n = 1) {
    f.pos[2] -= (f.speed * n) / 120
    f.time += n / 120
    wake.update(f, world, settings, 'flight')
  }
  wake.update(f, world, settings, 'flight')
  return { f, wake, world, settings, tick }
}
test('Die Radspuren folgen den realen Achsabständen der neun Aussenmodelle', () => {
  for (const a of fleet) {
    const points = contacts(a)
    assert.equal(points.length, { heli: 0, sail: 1, liner: 6 }[a.id] ?? 3)
    assert.ok(points.every((p) => p.radius > 0 && Number.isFinite(p.aft)))
    assert.ok(Math.abs(points.reduce((t, p) => t + p.side, 0)) < 0.001)
  }
  const strip = runway(localGrid(8.535, 47.405), 'LSZH')
  assert.ok(hardSurface(strip, ...localPosition(strip, 115, 0)))
  assert.ok(hardSurface(strip, ...localPosition(strip, 160, -204)))
  assert.ok(!hardSurface(strip, ...localPosition(strip, 250, -95)))
})
test('Rauch und trockene Gummispuren entstehen nur beim Hochdrehen der Haupträder', () => {
  const { f, wake, tick } = testRoll()
  tick(12)
  assert.equal(wake.parts.length, 0)
  f.touchdown = { time: f.time, vs: -2.4 }
  tick(25)
  assert.ok(wake.samples.length > 12)
  assert.ok(wake.samples.every((p) => p.kind === smoke))
  assert.deepEqual(new Set(wake.tracks.map((t) => t.a.x)), new Set([-1.56, 1.56]))
  assert.ok(wake.tracks[0].alpha0 > wake.tracks.at(-1).alpha1)
  const lengths = wake.tracks.map((t) => t.b.z)
  assert.ok(Math.max(...lengths) - Math.min(...lengths) < 8)
  const count = wake.tracks.length
  for (let i = 0; i < 5; i++) tick(120)
  assert.equal(wake.parts.length, 0)
  assert.equal(wake.tracks.length, count)
})
test('Landung mit bereits drehenden Reifen und Landung im Gras hinterlassen keine schwarzen Striche', () => {
  for (const paved of [true, false]) {
    const { f, wake, tick, world } = testRoll()
    world.runway.relative = () => ({ inside: paved })
    f.wheelSpeed = paved ? f.speed / f.wheelRadius : 0
    tick()
    f.touchdown = { time: f.time, vs: -2 }
    tick(21)
    assert.equal(wake.tracks.length, 0)
    assert.equal(wake.parts.length > 0, !paved)
    if (!paved) assert.ok(wake.samples.every((p) => p.kind === dust))
  }
})
test('Gischt ist zeitstabil, wird vom Wind verweht und endet bei abgehobenen Rädern', () => {
  for (const step of [1, 4, 12]) {
    const { wake, f, tick, settings, world } = testRoll('falcon', true)
    for (let i = 0; i < 120; i += step) tick(step)
    const spray = wake.parts.find((p) => p.kind === mist)
    assert.ok(spray)
    assert.ok(wake.parts.some((p) => p.kind === drop))
    assert.equal(wake.tracks.length, 357)
    assert.ok(wake.tracks.every((t) => t.wet))
    const x1 = particleAt(spray, spray.born + 0.13, 0).x
    const x2 = particleAt(spray, spray.born + 0.13, 9).x
    assert.ok(x2 > x1)
    const count = wake.parts.length
    wake.update(f, world, settings, 'paused')
    assert.equal(wake.parts.length, count)
    f.onGround = false
    tick(165)
    assert.equal(wake.tracks.length, 0)
    assert.equal(wake.parts.length, 0)
  }
})
test('H125 verwirbelt Wasser ohne Reifenspuren und ohne Abwind bei abgestelltem Rotor', () => {
  const { wake, f, tick } = testRoll('heli', true)
  f.throttle = 0.57
  f.systems.spool = 0
  tick(30)
  assert.equal(wake.parts.length, 0)
  f.systems.spool = 1
  tick(30)
  assert.ok(wake.parts.length > 5)
  assert.equal(wake.tracks.length, 0)
  f.pos[1] += 20
  f.onGround = false
  tick(180)
  assert.equal(wake.parts.length, 0)
})
test('Stillstand, eingefahrene Räder und Aufprall unterbrechen die Emission', () => {
  const { wake, f, tick } = testRoll('liner', true)
  f.gearPos = 0.21
  tick(20)
  assert.equal(wake.parts.length, 0)
  f.speed = 0
  f.gearPos = 1
  tick(24)
  assert.equal(wake.parts.length, 0)
  f.speed = 69
  tick(120)
  assert.ok(wake.parts.length > 0 && wake.parts.length <= 1690)
  f.crashed = true
  tick()
  assert.equal(wake.parts.length + wake.tracks.length, 0)
})
