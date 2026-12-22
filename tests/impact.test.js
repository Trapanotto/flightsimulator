import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Impact, impactType, strike } from '../src/flight/impact.js'
import { Flight } from '../src/flight/flight.js'
import { Shape } from '../src/aircraft/aircraft.js'
import { fleet, places } from '../src/flight/data.js'
import { dot, sub, orient } from '../src/engine/math.js'

const flat = () => 420
test('Flügelkontakt vor dem Rumpf und bei Schräglage', () => {
  for (const a of fleet) {
    const f = new Flight(a, places[0])
    f.pos[1] = 420 + a.clearance + 0.25
    assert.equal(strike(f, flat), null)
    f.roll = Math.PI * 0.5
    assert.equal(strike(f, flat).name, 'rechts')
    f.roll *= -1
    assert.equal(strike(f, flat).name, 'links')
    f.roll = 0
    f.pitch = -Math.PI * 0.5
    assert.equal(strike(f, flat).name, 'Nase')
  }
})
test('Belastung bezieht sich auf die Hangnormale', () => {
  const f = new Flight(fleet[0], places[0])
  f.heading = 0
  f.speed = 54
  f.vs = -2
  assert.equal(impactType(f, flat, 0).level, 0)
  const uphill = (p) => 420 - 0.61 * p[2]
  const h = impactType(f, uphill, 0)
  assert.ok(h.normal > 29 && h.level === 2)
  assert.ok(impactType(f, (p) => 420 + 0.61 * p[2], 0).normal === 0)
})
// A small airframe fixture with the game's actual 12-float vertex layout.
function wreck(spec, vs = -48, wind = 0, tank = null) {
  const f = new Flight(spec, places[0])
  if (tank != null) f.systems.tank = tank
  f.vs = vs
  f.ground = 420
  f.pos[1] = 420 + spec.clearance
  f.speed = 54
  const body = new Shape(),
    gear = new Shape(),
    rotor = new Shape()
  body.oval([0, 0, 0], [0.7, 0.83, spec.length * 0.49], [0.3, 0.25, 0.24], 26)
  body.oval([0, 0, 0], [spec.span * 0.49, 0.17, 0.64], [0.9, 0.27, 0.15], 34)
  return new Impact(f, { geometry: { body, gear, rotor }, pivots: [] }, flat, { wind, weather: 0 })
}
test('Strukturbruch, fallende Bauteile und Rauch bei starkem Aufschlag', () => {
  const w = wreck(fleet[0])
  assert.equal(w.fire, true)
  assert.ok(w.pieces.length >= 6)
  assert.ok(w.particles.some((p) => p.kind === 2))
  const start = w.core.pos.slice()
  for (let i = 0; i < 600; i++) w.step(1 / 120)
  assert.ok(w.particles.some((p) => p.kind === 3))
  assert.ok(Math.hypot(...sub(start, w.core.pos)) > 2)
  assert.ok(Math.hypot(...w.core.v) < 0.5)
  for (const p of w.pieces) {
    assert.ok(p.pos.every(Number.isFinite))
    assert.ok(Math.abs(dot(p.dir.u, p.dir.f)) < 1e-5)
    for (const v of p.hull) assert.ok(p.pos[1] + orient(p.dir, v)[1] > 419.99)
  }
})
test('Kein Treibstoffbrand beim Segler oder bei sanfter Bauchlandung', () => {
  const w = wreck(fleet[0], -2)
  assert.equal(w.fire, false)
  assert.equal(w.pieces.length, 1)
  assert.equal(wreck(fleet.find((a) => a.id === 'sail')).fire, false)
  const empty = wreck(fleet[0], -48, 0, 0)
  assert.equal(empty.fire, false)
  assert.equal(empty.ball, undefined)
})

test('Der Feuerball wächst am Aufschlagort, steigt mit dem Wind auf und lässt einen kleineren Brand am Wrack zurück', () => {
  const impact = wreck(fleet[0])
  const windy = wreck(fleet[0], -48, 10)
  const initial = impact.ball
  const flash = impact.flash
  assert.ok(wreck(fleet[0], -48, 0, 25).radius < impact.radius)
  for (let i = 0; i < 120; i++) {
    impact.step(1 / 120)
    windy.step(1 / 120)
  }
  assert.ok(impact.ball[3] > initial[3] * 5)
  assert.ok(impact.ball[1] > initial[1] + 3)
  assert.ok(windy.ball[0] > impact.ball[0] + 3)
  assert.ok(impact.flash < flash * 0.01)
  assert.ok(impact.glow > impact.flash)
  assert.ok(Math.hypot(...sub(impact.ball, impact.core.pos)) > 2)
  const camera = impact.camera(16 / 9)
  for (const point of [impact.ball, impact.core.pos]) {
    const relative = sub(point, camera.pos)
    const depth = dot(camera.f, relative)
    assert.ok(Math.abs(dot(camera.u, relative)) < camera.tan * depth)
    assert.ok(Math.abs(dot(camera.r, relative)) < camera.tan * camera.aspect * depth)
  }
})
