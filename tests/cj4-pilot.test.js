import test from 'node:test'
import assert from 'node:assert/strict'
import { Flight } from '../src/flight/flight.js'
import { fleet } from '../src/flight/data.js'
import { angle, RAD } from '../src/engine/math.js'

const idle = { roll: 0, pitch: 0, yaw: 0, power: 0, trim: 0, brake: 0 }
function trip(assist = true, start = 0) {
  const f = new Flight(
    fleet.find((a) => a.id === 'jet'),
    { alt: 1500, heading: 350 },
    start,
  )
  const s = f.systems
  const settings = { assist, weather: 0, wind: 2 }
  const act = (id) => s.operate('cj4-' + id, f)
  const run = (seconds, input = idle) => {
    for (let i = 0; i < 120 * seconds; i++) f.step(1 / 120, input, settings, 100)
  }
  return { f, s, p: s.cj4.pilot, act, run }
}
for (const assist of [true, false])
  test(
    'CJ4 · Flugführung, Kurs über Nord und Höhenfang · Flughelfer ' + (assist ? 'ein' : 'aus'),
    () => {
      const { f, s, p, act, run } = trip(assist)
      run(1)
      const cruise = f.throttle
      act('sync')
      act('fd')
      act('track')
      for (let i = 0; i < 9; i++) act('hdg-plus')
      run(1)
      assert.ok(p.director && !p.enabled && p.rollBar > 0.75 && s.roll === 0)
      act('ap')
      run(85)
      assert.ok(Math.abs(angle(f.heading - 35 * RAD)) < RAD)
      act('alt-plus')
      act('arm')
      assert.ok(p.armed && p.vs === 1400)
      run(70)
      assert.ok(!p.armed && Math.abs(f.pos[1] * 3.28084 - s.cj4.alt) < 5)
      act('alt-minus')
      act('alt-minus')
      act('arm')
      act(s.wheelAction('cj4-rate-plus', 20).slice(4))
      assert.ok(p.vs === -1300 && p.armed)
      run(100)
      assert.ok(p.enabled && p.mode === 'ALT' && !p.armed)
      assert.ok(Math.abs(f.pos[1] * 3.28084 - s.cj4.alt) < 5)
      assert.equal(f.throttle, cruise)
      run(0.25, { ...idle, roll: 1 })
      assert.ok(!p.enabled && !p.director && s.roll > 0.6)
      assert.match(p.takeAlert(), /Manuelle Steuerung/)
      assert.equal(p.takeAlert(), '')
    },
  )
test('CJ4 · Landeverriegelung und Stromverlust löschen die Flugführung', () => {
  assert.match(trip(true, 1).act('ap'), /Boden/)
  const { f, s, p, act, run } = trip()
  act('ap')
  act('ap')
  assert.ok(!p.enabled && p.director)
  act('ap')
  s.operate('avionics', f)
  run(0.1)
  assert.ok(!p.enabled && !p.director)
  assert.match(p.takeAlert(), /Avionik/)
})
