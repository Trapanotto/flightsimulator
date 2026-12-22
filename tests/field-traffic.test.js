import test from 'node:test'
import assert from 'node:assert/strict'
import { localGrid } from '../src/engine/math.js'
import { fleet, launch, places } from '../src/flight/data.js'
import { runway } from '../src/world/runway.js'
import { Flight } from '../src/flight/flight.js'
import { Circuit } from '../src/flight/circuit.js'
import { TaxiRoute, atDistance } from '../src/flight/taxi.js'
import { localPosition } from '../src/world/apron.js'

const released = { brake: 0, power: 0, pitch: 0, yaw: 0, roll: 0, trim: 0 }
function scene(code) {
  const spot = launch(
    places.find((p) => p.airport === code),
    3,
  )
  const strip = runway(localGrid(spot.lon, spot.lat), code)
  const f = new Flight(fleet[0], spot, 3)
  const s = f.systems
  const circuit = new Circuit(strip, true)
  if (code === 'LSZS') {
    circuit.index = 5
    circuit.phase = 'inbound'
    circuit.result = { success: true }
    circuit.taxi = new TaxiRoute(strip, true, { along: 225 })
    s.wentFlying = true
  }
  const t = circuit.taxi
  const traffic = circuit.fieldTraffic
  const set = (a, b, dir) => {
    const [x, z] = localPosition(strip, a, b)
    f.pos = [x, spot.alt + f.spec.clearance, z]
    f.heading = strip.heading + dir
  }
  const point = atDistance(t.route, t.holdAt - 36)
  set(point.a, point.b, Math.atan2(point.db, point.da))
  const tick = (manual = released, enabled = true) => {
    f.step(1 / 120, t.control(f, manual), { weather: 0, assist: true, wind: 0 }, spot.alt)
    circuit.update(f, enabled)
  }
  for (const key of ['master', 'fuel', 'engine']) s.operate(key, f)
  for (let k = 0; k < 480; k++) tick(released, false)
  s.operate('parking', f)
  tick()
  assert.ok(traffic.reserved)
  assert.match(t.toggle(f), /Halt/)
  return { f, t, traffic, circuit, tick, strip, set }
}

for (const code of ['LSZS', 'LSZH']) {
  test(code + ' · KI landet, rollt ab und gibt den Halt frei', () => {
    const { t, f, traffic, circuit, tick } = scene(code)
    const stages = new Set()
    let armed = false,
      crossed = false,
      previous
    for (let i = 0; i < 120 * 170 && !f.crashed; i++) {
      tick()
      stages.add(traffic.stage)
      if (previous != null)
        assert.ok(Math.hypot(traffic.a - previous[0], traffic.b - previous[1]) < 0.64)
      previous = [traffic.a, traffic.b]
      if (t.holding && !armed) {
        assert.equal(traffic.stage, 'approach')
        assert.ok(f.speed < 0.02)
        assert.match(t.prompt(f)[0], /belegt/)
        assert.match(t.toggle(f), /wartet/)
        assert.ok(t.pending)
        armed = true
      }
      if (armed && traffic.reserved) {
        assert.ok(t.holding && t.pending && !t.cleared && f.speed < 0.02)
        assert.ok(t.s < t.holdAt)
      }
      if (armed && t.cleared && !crossed) {
        assert.ok(!traffic.reserved && t.assist)
        assert.ok(Math.abs(traffic.b) - traffic.spec.length / 2 > traffic.stopOffset)
        crossed = true
      }
      if (circuit.phase === 'parking' || circuit.phase === 'departure') break
    }
    assert.deepEqual([...stages].slice(0, 5), ['approach', 'flare', 'rollout', 'exit', 'taxi'])
    assert.ok(armed && crossed && !f.crashed && t.ready)
    assert.equal(circuit.phase, code === 'LSZS' ? 'parking' : 'departure')
  })
}
test('S2 · Warten hält auch bei manueller Leistung, Z und Bremse widerrufen die Vormerkung', () => {
  const { t, f, traffic, tick } = scene('LSZS')
  for (let i = 0; i < 120 * 35 && !t.holding; i++) tick()
  assert.ok(t.occupied && t.holding)
  const location = () => [f.pos[0], f.pos[2]]
  const pos = location()
  t.toggle(f)
  t.toggle(f)
  assert.ok(!t.pending)
  t.toggle(f)
  tick({ ...released, brake: 1 })
  assert.ok(!t.pending)
  for (let i = 0; i < 120 * 3; i++) tick({ ...released, power: 1 })
  assert.deepEqual(location(), pos)
  assert.ok(f.speed < 0.01 && traffic.reserved)
  for (let i = 0; i < 120 * 100 && t.occupied; i++) tick()
  assert.deepEqual(location(), pos)
  assert.ok(!t.occupied && !t.assist)
  t.toggle(f)
  assert.ok(t.assist && t.cleared)
})
test('S2 · Bei deaktiviertem Verkehr löst sich die Sperre ohne weiteren Anflug', () => {
  const { t, f, tick, traffic } = scene('LSZS')
  for (let i = 0; i < 120 * 35 && !t.holding; i++) tick()
  t.toggle(f)
  tick(released, false)
  assert.ok(!t.occupied && !traffic.visible)
  tick()
  assert.ok(t.assist && t.cleared && !traffic.reserved)
})
test('E1 · Vorzeitig belegte Piste führt zum Durchstarten', () => {
  const { f, t, traffic, set } = scene('LSZH')
  set(32, 0, 0)
  traffic.update(f, t, true)
  assert.equal(traffic.stage, 'goAround')
  assert.ok(!traffic.reserved)
  const altitude = traffic.agl
  f.time += 3
  traffic.update(f, t, true)
  assert.ok(Math.abs(traffic.agl - altitude - 15.4) < 0.001 && traffic.gear === 1)
  f.time += 1
  traffic.update(f, t, true)
  assert.ok(traffic.agl > altitude + 20 && traffic.gear < 1)
})
test('Zeitversatz · Freigabe nutzt Simulationszeit und die tatsächliche Heckposition', () => {
  for (const code of ['LSZH', 'LSZS']) {
    const { f, t, traffic } = scene(code)
    const original = [{ id: 'passing' }]
    f.time = traffic.start + traffic.flightTime
    traffic.update(f, t, true)
    assert.equal(traffic.agl, 0)
    assert.equal(traffic.stage, 'rollout')
    const active = traffic.audioTargets(original, () => f.ground)
    assert.equal(active.length, 2)
    assert.equal(active[1].id, 'arrival-' + code)
    assert.equal(original.length, 1)
    for (const dt of [-0.02, 0.02]) {
      f.time = traffic.start + traffic.releaseTime + dt
      traffic.update(f, t, true)
      const tail = Math.abs(traffic.b) - traffic.spec.length / 2
      assert.equal(traffic.reserved, dt < 0)
      assert.ok(Math.abs(tail - traffic.stopOffset - 4) < 0.2)
    }
    f.time += 320
    traffic.update(f, t, true)
    assert.ok(traffic.speed === 0 && !traffic.reserved && traffic.stage === 'waiting')
    assert.equal(
      traffic.audioTargets(original, () => f.ground),
      original,
    )
  }
})
