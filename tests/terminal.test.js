import test from 'node:test'
import assert from 'node:assert/strict'
import { localGrid } from '../src/engine/math.js'
import { runway } from '../src/world/runway.js'
import { airports } from '../src/flight/data.js'
import { apronPlan, apronStart, localPosition } from '../src/world/apron.js'
import { guidance } from '../src/world/crew-motion.js'
import { dockMessage, terminals, terminalSolids } from '../src/world/airport-terminal.js'
import { airfieldSolids } from '../src/world/obstacles.js'

for (const code of ['LSZH', 'LSZS']) {
  const s = runway(localGrid(...airports[code].slice(2, 4)), code)
  const p = apronPlan(s),
    gate = apronStart(code)
  const term = terminals[code]
  test(code + ' · Einparktafel und Einweiser benutzen denselben Zielpunkt', () => {
    for (const [distance, side, inbound, mode, label] of [
      [7, 0, false, 'idle', code],
      [18, 3, true, 'left', '18 m'],
      [42, -2, true, 'right', '42 m'],
      [3.26, 0.8, true, 'ahead', '3.3 m'],
      [0.93, 0, true, 'stop', 'STOP'],
      [-4, 0, true, 'stop', 'STOP'],
    ]) {
      const plane = { a: gate.along + side, b: gate.side + distance, inbound }
      const guide = guidance(code, plane, 9)
      assert.deepEqual(dockMessage(code, guide), [p.stands[0].label, label, mode])
    }
  })
  test(code + ' · Windmast, Kanzel und Hangar bleiben ausserhalb der Rollwege', () => {
    const world = { runway: s, visibleSurface: () => ({ h: term.elevation, z: 13 }) }
    const lounge = { strip: s, active: true, base: term.elevation }
    const lights = { strip: s, plan: p, equipment: { lounge } }
    const found = (a, b, h) => {
      const [x, z] = localPosition(s, a, b),
        out = []
      airfieldSolids(out, world, lights, [x, term.elevation + h, z], 2)
      return out.map((t) => t.name)
    }
    const [tx, tz, th, tr] = term.tower
    assert.ok(found(gate.along + tx, term.side + tz, th + 0.5 * tr).includes('Kanzel'))
    const [name, gx, gz] = terminalSolids(code)[0]
    assert.ok(found(gate.along + gx, term.side + gz, 4).includes(name))
    assert.deepEqual(found(gate.along, gate.side, 1), [])
    lounge.active = false
    assert.deepEqual(found(gate.along + gx, term.side + gz, 4), [])
    assert.equal(p.windsocks.length, 3)
    for (const { a, b } of p.windsocks) {
      assert.ok(Math.abs(b) > s.width / 2 + 20)
      assert.ok(Math.abs(b - p.lane) > p.half + 18)
      assert.ok(p.exits.every((x) => Math.abs(a - x) > 40))
      assert.ok(found(a, b, 3).includes('Windsackmast'))
    }
  })
  test(code + ' · Jede Haltelinie besitzt versenkte rote Leuchten und zwei Warnlichtpaare', () => {
    const groups = code === 'LSZS' ? 5 : 4
    const bars = p.lights.filter((l) => l.kind === 13)
    assert.equal(bars.length, groups * (2 * Math.floor(p.half / 3) + 1))
    for (const light of bars) {
      assert.equal(Math.abs(light.b), s.width / 2 + p.half + 5)
      assert.ok(light.height <= 0.1)
    }
    for (const kind of [14, 15])
      assert.equal(p.lights.filter((l) => l.kind === kind).length, groups * 2)
  })
}
