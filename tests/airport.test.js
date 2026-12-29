import test from 'node:test'
import assert from 'node:assert/strict'
import { localGrid } from '../src/engine/math.js'
import { runway } from '../src/world/runway.js'
import { airports } from '../src/flight/data.js'
import { apronPlan, apronStart, localPosition, crossings, runwayWindsocks } from '../src/world/apron.js'

for (const code of ['LSZH', 'LSZS'])
  test(code + ' · Vorfeld, Rollwege, Haltepunkte und Standplatz', () => {
    const s = runway(localGrid(airports[code][2], airports[code][3]), code)
    const plan = apronPlan(s)
    assert.equal(plan.stands.length, 4)
    assert.equal(plan.masts.length, 3)
    for (const a of plan.exits) assert.ok(crossings(s, a, plan.lane))
    const start = apronStart(code)
    const { along, side, inside } = s.relative(...localPosition(s, start.along, start.side))
    assert.ok(!inside && Math.abs(start.along - along) < 1e-7 && Math.abs(start.side - side) < 1e-7)
    assert.ok(Math.abs(plan.stands[0].b - side) < 1 && start.turn === Math.PI / 2)
    assert.ok(plan.lights.length > 110)
    for (const light of plan.lights) {
      assert.ok(Math.abs(light.b) > s.width / 2)
      assert.ok(Number.isFinite(light.height + light.kind + light.a))
    }
  })
test('Andere Plätze behalten ihre bestehende Startposition', () => {
  assert.equal(apronStart('LSMM'), null)
  assert.equal(apronPlan({ code: 'LSMM' }), null)
  const socks = runwayWindsocks(runway(localGrid(airports.LSGG[2], airports.LSGG[3]), 'LSGG'))
  assert.equal(socks.length, 2)
  assert.ok(socks.every((m) => Number.isFinite(m.a) && Math.abs(m.b) > 15))
})
