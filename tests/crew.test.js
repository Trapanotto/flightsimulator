import test from 'node:test'
import assert from 'node:assert/strict'
import { apronStart, apronPlan, localPosition } from '../src/world/apron.js'
import { airports } from '../src/flight/data.js'
import { runway } from '../src/world/runway.js'
import { basis, localGrid } from '../src/engine/math.js'
import { GroundServices, aircraftNearStand, guidance, peopleAt } from '../src/world/crew-motion.js'
import { jointCount, pose } from '../src/world/crew-model.js'

for (const code of ['LSZH', 'LSZS']) {
  const s = runway(localGrid(...airports[code].slice(2, 4)), code)
  const plan = apronPlan(s),
    start = apronStart(code)
  const pilot = (dx, dz, incoming = true, h = 1.72) => {
    const [x, z] = localPosition(s, start.along + dx, start.side + dz)
    const [rx, , rz] = basis(s.heading + Math.PI * (incoming ? -0.5 : 0.5)).r
    return aircraftNearStand(s, { aircraft: [x, h, z], contactFrame: [rx, rz, 1.074] }, 0)
  }
  test(code + ' · Einweiser reagiert nur beim Einrollen auf den Standplatz', () => {
    const mode = (...args) => guidance(code, pilot(...args), 0.21).mode
    assert.equal(mode(0, 0, false), 'idle')
    assert.equal(mode(0, 10, true, 30), 'idle')
    assert.equal(mode(-3, 15), 'right')
    assert.equal(mode(3, 15), 'left')
    assert.equal(mode(0, 15), 'ahead')
    assert.equal(mode(0, 0), 'stop')
    const stop = guidance(code, pilot(0, 0), 1.2)
    assert.ok(start.side - stop.b > 9.5 && Math.abs(start.along - stop.a) < 3.5)
    const retreat = guidance(code, pilot(0, -60), 1.2)
    assert.ok(retreat.b < stop.b && stop.b - retreat.b <= 3.81)
    const actor = peopleAt(plan, stop, 1, 1)[0],
      matrix = pose(actor, new Float32Array(16 * jointCount))
    assert.ok(matrix.every(Number.isFinite))
    // Hands remain separate. The wand tips cross over the head on stop.
    const tip = (i) => matrix[i * 16 + 12] + matrix[i * 16 + 4] * 0.54
    assert.ok(tip(4) > 0 && tip(10) < 0)
    assert.ok(matrix[4 * 16 + 13] > 1.85)
  })
  test(code + ' · Anhänger folgen dem Schleppfahrzeug und bleiben vom Stand frei', () => {
    const sim = new GroundServices(plan),
      plane = pilot(0, 0),
      guide = guidance(code, plane, 0)
    for (let d = 0; d < sim.loop.length; d += 0.23) {
      const units = sim.loop.consist(d)
      for (const [i, p] of units.entries()) {
        if (i) {
          const separation = Math.hypot(p.a - units[i - 1].a, p.b - units[i - 1].b)
          assert.ok(separation > 3.14 && separation < 3.46)
        }
        assert.ok(Math.hypot(plane.a - p.a, plane.b - p.b) > 11.4)
        assert.ok(p.a - plane.a > 12, 'Die gesamte Anfahrt zum Standplatz bleibt frei')
        assert.ok(Math.hypot(guide.a - p.a, guide.b - p.b) > 4.5)
      }
    }
  })
  test(code + ' · Schlepper bremst vor stehender TBM und fährt nach der Freigabe weiter', () => {
    const sim = new GroundServices(plan),
      train = sim.trains[0]
    const target = sim.loop.at(train.d + 25)
    const plane = { ...pilot(0, 0), a: target.a, b: target.b }
    let moved = 0
    for (let i = 0; i < 700; i++) {
      sim.step(i / 60, plane)
      const unit = train.units[0]
      assert.ok(Math.hypot(unit.a - target.a, unit.b - target.b) > plane.radius + 1.5)
      moved += train.speed / 60
    }
    assert.ok(train.waiting && train.speed < 0.05 && moved > 5)
    for (let i = 700; i < 945; i++) sim.step(i / 60, null)
    assert.ok(!train.waiting && train.speed > 4)
  })
}
