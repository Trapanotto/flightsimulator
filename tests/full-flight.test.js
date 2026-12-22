import test from 'node:test'
import assert from 'node:assert/strict'
import { localGrid } from '../src/engine/math.js'
import { runway } from '../src/world/runway.js'
import { Flight } from '../src/flight/flight.js'
import { Circuit } from '../src/flight/circuit.js'
import { apronStart, localPosition } from '../src/world/apron.js'
import { TaxiRoute, atDistance } from '../src/flight/taxi.js'
import { fleet, places, launch } from '../src/flight/data.js'
import { fullPilot } from './full-pilot.js'

function start() {
  const spot = launch(
    places.find((p) => p.name === 'Zürich'),
    3,
  )
  const strip = runway(localGrid(spot.lon, spot.lat), 'LSZH')
  const f = new Flight(fleet[0], spot, 3)
  const a = apronStart('LSZH'),
    [x, z] = localPosition(strip, a.along, a.side)
  f.pos = [x, f.pos[1], z]
  f.heading = strip.heading + a.turn
  return { flight: f, circuit: new Circuit(strip, true) }
}
const manual = { power: 0, brake: 0, roll: 0, pitch: 0, trim: 0, yaw: 0 }
test('Rollhilfe lässt beim manuellen Lenken keinen Beschleunigungsschub stehen', () => {
  const { flight: f, circuit: c } = start()
  const t = c.taxi
  for (const key of ['master', 'fuel', 'engine']) f.systems.operate(key, f)
  const tick = (axes = manual) => {
    f.step(1 / 120, t.control(f, axes), { weather: 1, assist: true, wind: 0 }, 424)
    c.update(f)
  }
  for (let i = 0; i < 480; i++) tick()
  f.systems.operate('parking', f)
  t.toggle(f)
  for (let i = 0; i < 120 * 80 && f.throttle < 0.451; i++) tick()
  assert.ok(f.throttle > 0.45)
  tick({ ...manual, yaw: 0.32 })
  assert.ok(!t.assist && f.systems.yaw > 0)
  t.toggle(f)
  assert.equal(t.assist, true)
  tick({ ...manual, yaw: 0.2 })
  for (let i = 0; i < 200; i++) tick()
  assert.equal(f.throttle, 0)
  tick({ ...manual, power: 1 })
  assert.ok(f.throttle > 0)
  t.toggle(f)
  t.disengage(true)
  assert.equal(t.control(f, manual).power, 0)
})
test('E5 · Rollhilfe hält vor E1, richtet aus und parkt nach der Regenrunde', () => {
  const app = start(),
    { flight: f, circuit: c } = app
  const cmd = (key) => f.systems.operate(key, f)
  const pilot = fullPilot(true)
  const tick = (axes = manual) => {
    const control = c.taxi?.control(f, axes) ?? axes
    f.step(1 / 120, pilot.input(app, control), { weather: 3, assist: true, wind: 0 }, 424)
    c.update(f)
  }
  for (const key of ['master', 'fuel', 'engine']) cmd(key)
  for (let i = 0; i < 480; i++) tick()
  assert.match(c.taxi.toggle(f), /Parkbremse/)
  for (const key of ['avionics', 'nav', 'landing', 'flaps', 'parking']) cmd(key)
  for (const name of ['yaw', 'power', 'brake', 'pitch', 'roll']) {
    c.taxi.toggle(f)
    assert.equal(c.taxi.assist, true)
    tick({ ...manual, [name]: 1 })
    assert.equal(c.taxi.assist, false)
  }
  c.taxi.toggle(f)
  let hold = false,
    returned = false
  for (let i = 0; i < 120 * 1400 && !f.crashed; i++) {
    tick()
    if (c.taxi?.holding && !hold) {
      assert.ok(f.speed < 0.02 && f.onGround)
      const { along, side } = c.strip.relative(f.pos[0], f.pos[2])
      assert.ok(Math.abs(along - c.taxi.layout.exits[0]) < 1 && -side > c.strip.width / 2 + 18)
      hold = true
      c.taxi.toggle(f)
    }
    if (c.taxi?.arrival && f.speed <= 10 && !returned) {
      returned = true
      c.taxi.toggle(f)
      assert.ok(c.taxi.assist)
    }
    if (c.phase === 'parking' && !c.taxi.assist) break
  }
  assert.ok(
    hold && returned && c.result?.success && c.taxi?.ready && f.speed < 0.03,
    JSON.stringify({
      hold,
      returned,
      phase: c.phase,
      pos: c.strip.relative(f.pos[0], f.pos[2]),
      v: f.speed,
      miss: c.taxi?.miss,
      d: c.taxi?.distance,
      error: c.taxi?.error,
    }),
  )
  assert.ok(c.taxi.distance < 2 && pilot.metrics().maxIn < 2 && pilot.metrics().maxOut < 2)
})
for (const weather of [0, 3])
  test('E5 · Durchgängige Platzrunde ' + (weather ? 'bei Regen' : 'bei klarem Himmel'), (t) => {
    const app = start(),
      { flight: f, circuit: c } = app
    const cmd = (key) => f.systems.operate(key, f)
    const pilot = fullPilot()
    function tick() {
      f.step(1 / 120, pilot.input(app, manual), { weather, assist: true, wind: 0 }, 424)
      c.update(f)
    }
    for (const key of ['master', 'fuel', 'engine']) cmd(key)
    for (let i = 0; i < 480; i++) tick()
    for (const key of ['avionics', 'nav', 'landing', 'flaps', 'parking']) cmd(key)
    for (let i = 0; i < 120 * 1600 && !f.crashed; i++) {
      tick()
      if (c.phase === 'parking' && f.speed < 0.04 && f.throttle < 0.01) break
    }
    const metrics = pilot.metrics()
    t.diagnostic(
      JSON.stringify({
        metrics,
        phase: c.phase,
        t: f.time,
        f: f.speed,
        loc: c.strip.relative(f.pos[0], f.pos[2]),
        distance: c.taxi?.distance,
      }),
    )
    assert.ok(!f.crashed && c.result?.success)
    assert.ok(c.taxi?.ready && !c.finished && f.onGround)
    assert.ok(metrics.maxOut < 2 && metrics.maxIn < 6)
    assert.deepEqual(metrics.stages, [
      'outbound',
      'departure',
      ...Array.from({ length: 6 }, (_, i) => 'flying' + i),
      'inbound',
      'parking',
    ])
    for (const key of ['parking', 'avionics', 'engine', 'fuel', 'master']) cmd(key)
    for (let i = 0; i < 450; i++) tick()
    assert.ok(
      c.finished && c.record.airborne > 200 && c.record.return > 500 && c.record.departure > 2100,
    )
    assert.ok(c.record.parking < 2 && c.record.total > 18000 && c.record.fuel > 1)
  })
test('Am Vorfeld abheben oder auf der Piste abstellen kann die Rückkehr nicht ersetzen', () => {
  const { circuit: c, flight: f } = start()
  f.onGround = false
  c.update(f)
  assert.ok(c.result.early && !c.result.success)
  const app = start(),
    s = app.circuit
  s.taxi = null
  s.index = 5
  f.onGround = true
  f.touchdown = { x: 0, z: 0, vs: -0.9, time: 14 }
  f.systems.wentFlying = true
  s.update(f)
  s.update(f)
  assert.ok(s.result.success && !s.finished)
  assert.equal(s.checklist(f).title, 'Zurück zum Stand')
})
test('Rollkarte · E3 verpasst, Wechsel auf E4, lange Landung und Routenenden', () => {
  const { flight: f, circuit: c } = start()
  const r = new TaxiRoute(c.strip, true, { along: 400, side: 0 })
  assert.equal(r.exit, 2)
  r.update(f, { along: 1425, side: 0 })
  assert.equal(r.exit, 3)
  r.update(f, { along: 1990, side: 0 })
  assert.ok(r.reverse)
  for (const t of [r, c.taxi]) {
    const p = atDistance(t.route, t.route.length)
    assert.ok(Math.hypot(p.a - t.end.a, p.b - t.end.b) < 0.001)
    for (let i = 0; i < t.route.length; i += 0.3) {
      const p = atDistance(t.route, i),
        q = atDistance(t.route, i + 0.3)
      assert.ok(Math.hypot(p.a - q.a, p.b - q.b) < 0.301)
    }
  }
})
