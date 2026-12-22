import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localGrid } from '../src/engine/math.js'
import { airports } from '../src/flight/data.js'
import { localPosition } from '../src/world/apron.js'
import { runway } from '../src/world/runway.js'
import { FieldTraffic } from '../src/world/field-traffic.js'
import { airfieldSolids } from '../src/world/obstacles.js'
import { ServiceLoop } from '../src/world/crew-motion.js'

function setup(code) {
  const strip = runway(localGrid(...airports[code].slice(2, 4)), code)
  const traffic = new FieldTraffic(strip)
  const { layout, departure, alpine } = traffic
  const f = { time: 0, onGround: true, speed: 0 }
  const t = {
    arrival: alpine,
    approachingHold: true,
    miss: 0,
    holdAt: 10,
    s: 0,
    leftRunway: alpine,
    remaining: 112,
  }
  function position(a, b) {
    const [x, z] = localPosition(strip, a, b)
    f.pos = [x, 1.5, z]
  }
  position(traffic.entry, traffic.sign * (traffic.stopOffset + 8))
  traffic.update(f, t, true)
  function tick(dt = 0.05) {
    f.time += dt
    traffic.update(f, t, true)
  }
  function park() {
    const bay = layout.stands[0]
    position(bay.a, bay.b)
    Object.assign(t, { arrival: true, cleared: true, remaining: 0 })
  }
  return { strip, traffic, layout, departure, f, t, tick, position, park }
}
for (const code of ['LSZS', 'LSZH']) {
  test(code + ' · Gemeinsame Rollwege, Schleppstange, Start, Einrollen und Abstellen', () => {
    const { traffic, layout, departure, tick, park } = setup(code)
    const seen = new Set()
    let previous = null,
      climbing = false
    for (let n = 0; n < 11500; n++) {
      if ((n === 1600 && code === 'LSZS') || (n === 5500 && code === 'LSZH')) park()
      tick()
      const d = departure
      seen.add(d.stage)
      assert.ok(!traffic.crossing || !d.busy)
      if (previous) assert.ok(Math.hypot(previous.a - d.a, previous.b - d.b) <= 4.351)
      previous = { a: d.a, b: d.b }
      if (d.stage === 'pushback') {
        const { tug } = d
        assert.ok(Math.abs(Math.hypot(tug.a - d.a, tug.b - d.b) - d.tugGap) < 0.001)
        assert.ok(d.wheelTravel < 0)
      }
      if (d.stage === 'holding') {
        assert.ok(d.speed === 0 && d.b < -d.stopOffset - 8)
      }
      if (d.agl > 35) {
        assert.equal(d.gear, 0)
        climbing = true
      }
      assert.ok(Math.hypot(d.a - traffic.a, d.b - traffic.b) > 22)
    }
    assert.deepEqual(
      [...seen],
      ['parked', 'pushback', 'disconnect', 'taxi', 'holding', 'lineup', 'takeoff', 'climb', 'departed'],
    )
    assert.ok(climbing && traffic.parked && traffic.speed === 0 && !departure.visible)
    assert.equal(traffic.audioTargets([], () => 0).length, 0)
    const target = layout.stands[2]
    assert.ok(Math.hypot(traffic.a - target.a, traffic.b - target.b) < 0.001)
    assert.ok(Math.abs(traffic.yaw + Math.PI / 2) < 0.001)
    const road = new ServiceLoop(layout, true)
    for (let s = 0; s < road.length; s += 0.25) {
      const p = road.at(s)
      assert.ok(p.a - traffic.a > traffic.spec.span * 0.5 + 1.4)
    }
  })
  test(code + ' · Rollhalt vor belegter Piste und erneute Freigabe', () => {
    const { departure, traffic, position, park, tick, layout } = setup(code)
    tick(code === 'LSZS' ? 74 : 255)
    park()
    for (let n = 0; n < 4500 && departure.stage !== 'holding'; n++) tick()
    assert.equal(departure.stage, 'holding')
    position(layout.exits[2] + 122, 0)
    tick(18)
    assert.equal(departure.stage, 'holding')
    assert.ok(traffic.audioTargets([], () => 0).some((a) => a.id === departure.id))
    park()
    tick(4)
    assert.equal(departure.stage, 'lineup')
    tick(140)
    assert.ok(traffic.parked && !departure.visible)
  })
  test(code + ' · Pushback friert mit der Uhr ein und lässt sich abschalten', () => {
    const { traffic, f, t, park, tick } = setup(code)
    tick(code === 'LSZS' ? 74 : 255)
    park()
    tick(7)
    const dep = traffic.departure
    assert.equal(dep.stage, 'pushback')
    const pose = () => [dep.a, dep.b, dep.tug.a, dep.tug.b]
    const before = pose()
    tick(0)
    assert.deepEqual(pose(), before)
    assert.ok(dep.tugGap > dep.spec.length * 0.5 + 1.6)
    traffic.update(f, t, false)
    assert.ok(!traffic.crossing && !traffic.reserved && !traffic.visible)
    assert.equal(t.traffic, null)
    tick(260)
    assert.ok(traffic.departure.parked)
    assert.equal(traffic.audioTargets([], () => 0).length, 0)
  })
  test(code + ' · Kein unsichtbares Hindernis am frei gewordenen Stand 6', () => {
    const { traffic, strip, layout, park, tick } = setup(code)
    const world = { runway: strip, visibleSurface: () => ({ h: 0, z: 15 }) }
    const lights = { strip, plan: layout, equipment: {}, fieldTraffic: traffic }
    const bay = layout.stands[1]
    const [x, z] = localPosition(strip, bay.a, bay.b)
    const count = () => {
      const out = []
      airfieldSolids(out, world, lights, [x, 2, z], 2)
      return out.length
    }
    assert.ok(count() > 0)
    tick(245)
    park()
    tick(215)
    assert.equal(count(), 0)
  })
}
test('S2 · Bei langer Wartezeit rollen weder HB-MER noch HB-SUN in die stehende TBM', () => {
  const { traffic, departure, tick, t, park } = setup('LSZS')
  tick(390)
  assert.ok(!traffic.parked && traffic.stage === 'waiting' && !traffic.crossing)
  assert.ok(departure.parked && traffic.speed === 0)
  t.cleared = true
  tick(160)
  assert.equal(departure.stage, 'taxi')
  assert.equal(departure.speed, 0)
  assert.ok(!traffic.crossing && traffic.speed === 0)
  park()
  tick(120)
  assert.ok(traffic.parked && departure.agl > 100)
})
