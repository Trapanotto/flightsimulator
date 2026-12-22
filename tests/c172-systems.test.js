import test from 'node:test'
import assert from 'node:assert/strict'
import { fleet, places } from '../src/flight/data.js'
import { Flight } from '../src/flight/flight.js'
import { AircraftSystems } from '../src/aircraft/systems.js'
import { targets, at, pick172 } from '../src/aircraft/c172-layout.js'
import { c172Hints } from '../src/aircraft/c172-systems.js'
import { sub, RAD } from '../src/engine/math.js'

const spec = fleet.find((a) => a.id === 'sport')
function panel(start = 3) {
  const f = new Flight(spec, places[0], start),
    s = f.systems
  const act = (id) => s.operate(id, f)
  const step = (t, hz = 120) => {
    for (let i = 0; i < Math.round(t * hz); i++) s.step(1 / hz, f, { pitch: 0, roll: 0, yaw: 0 })
  }
  return { f, s, a: s.c172, act, step }
}
test('C172 · Kaltstart, Anlassen, Messgeräte, Abstellen', () => {
  const { f, s, a, act, step } = panel()
  assert.ok(!a.alt && !s.running && !a.rpm && !s.screens)
  assert.match(act('engine'), /Batterie/)
  act('master')
  assert.ok(a.alt)
  assert.match(act('engine'), /Kraftstoff/)
  act('fuel')
  act('engine')
  act('avionics')
  step(0.65)
  assert.equal(s.engine, 'starting')
  assert.ok(a.amps < -100 && a.volts < 21 && !s.screens && a.rpm > 180 && a.rpm < 500)
  step(5)
  assert.ok(
    s.running &&
      s.screens &&
      a.generation &&
      a.rpm > 680 &&
      a.rpm < 700 &&
      a.volts > 28 &&
      a.oilPressure > 50 &&
      a.vacuum > 0.8,
  )
  f.throttle = 1
  step(0.08)
  assert.ok(a.rpm > 700 && a.rpm < 1500)
  step(3)
  assert.ok(a.rpm > 2400)
  assert.match(act('engine'), /Leerlauf/)
  f.throttle = 0
  act('engine')
  step(0.3)
  assert.ok(!a.generation && a.rpm > 0 && a.amps < 0)
  act('fuel')
  act('master')
  step(15)
  assert.ok(!a.rpm && !a.alt && !a.generation && !s.screens && a.vacuum < 0.2 && a.oilPressure < 1)
})
test('C172 · Bordspannung, elektrische Verbraucher und Startverriegelung', () => {
  const { s, a, step, act } = panel(1)
  act('c172-alt')
  step(2)
  const amps = a.amps
  act('c172-pitot')
  step(2)
  assert.equal(a.amps, amps - 9)
  assert.ok(a.charge < 1 && !a.generation && s.screens)
  a.charge = 0.002
  step(1)
  assert.ok(!s.screens && a.volts < 1 && s.running)
  act('c172-alt')
  step(1)
  assert.ok(a.volts > 28 && s.screens)
  const cold = panel()
  cold.act('master')
  cold.act('fuel')
  cold.a.charge = 0.01
  assert.match(cold.act('engine'), /Batteriespannung/)
})
test('C172 · COM / NAV in ganzzahligen Schritten und fiktive Schwellenstation', () => {
  const { f, a, act } = panel(0)
  const north = { x: 0, z: -18520 }
  assert.equal(a.receiver(f, north).distance, 10)
  assert.ok(a.receiver(f, north).to && a.receiver(f, north).on)
  assert.ok(!a.receiver(f, { x: 0, z: 18520 }).to)
  assert.ok(!a.receiver(f, { x: 0, z: 180000 }).on)
  act('c172-obs-plus')
  assert.ok(Math.abs(a.receiver(f, north).deflection + 0.5) < 1e-10)
  act('c172-nav-swap')
  assert.ok(!a.receiver(f, north).on)
  act('c172-nav-swap')
  assert.ok(a.receiver(f, north).on)
  a.com[1] = 118000
  act('c172-com-minus')
  assert.equal(a.com[1], 136975)
  act('c172-com-plus')
  act('c172-com-swap')
  assert.equal(a.com[0], 118000)
  act('c172-nav-plus')
  assert.equal(a.nav[1], 112400)
  act('avionics')
  assert.match(act('c172-nav-plus'), /Strom/)
  assert.equal(a.nav[1], 112400)
})
test('C172 · Mechanische Einstellung, Kurskreisel und verzögerter Steigmesser', () => {
  const { f, a, act, step } = panel(0)
  act('c172-hdg-minus')
  act('c172-baro-plus')
  assert.equal(a.hdg, 355)
  assert.equal(a.altitude(4200), 4227)
  for (let k = 0; k < 50; k++) act('c172-trim-plus')
  assert.equal(f.trim, 0.15)
  a.gyroHeading = 359 * RAD
  f.heading = RAD
  f.vs = 5
  step(0.1)
  assert.ok(a.gyroHeading > 359 * RAD && a.gyroHeading < 361 * RAD)
  assert.ok(a.vertical < 200 && a.vertical > 50)
  step(6)
  assert.ok(Math.abs(a.vertical - 984.25) < 1)
})
test('C172 · Wendezeiger folgt einem Drei-Grad-Kreis über die ±180°-Grenze', () => {
  for (const hz of [60, 120, 240]) {
    const { f, a, step } = panel(0)
    for (let i = 0; i < hz * 2; i++) {
      const heading = (177 + (3 * i) / hz) * RAD
      f.heading = Math.atan2(Math.sin(heading), Math.cos(heading))
      step(1 / hz, hz)
    }
    assert.ok(Math.abs(a.turnRate / RAD - 3) < 0.001)
  }
})
test('C172 · Alle 50 Ziele bleiben beim Sitzversatz und verschiedener Hebelstellung treffbar', () => {
  for (const start of [0, 1, 3]) {
    const { f, s } = panel(start)
    const hit = targets(s, f.throttle)
    assert.equal(new Set(hit.map((t) => t[3])).size, 50)
    for (const head of [
      [0, 0, 0],
      [0.075, -0.047, -0.075],
      [-0.08, 0.056, 0.137],
    ])
      for (const [x, y, z, id] of hit) {
        const ray = sub(at(x, y, z), head)
        assert.equal(pick172(head, ray, s, f.throttle), id)
        if (id.startsWith('c172-')) assert.ok(c172Hints[id])
      }
  }
})
test('C172 · Tankwahl erhält die Bilanz und stoppt bei leerem Einzeltank', () => {
  const s = new AircraftSystems(
    1,
    fleet.find((a) => a.id === 'sport'),
  )
  const a = s.c172
  const f = {
    systems: s,
    throttle: 1,
    speed: 0,
    flaps: 0,
    pitch: 0,
    roll: 0,
    heading: 0,
    vs: 0,
    rollRate: 0,
    onGround: true,
    load: 0,
  }
  const run = (frames) => {
    for (let k = 0; k < frames; k++) s.step(1 / 60, f, { roll: 0, yaw: 0, pitch: 0 })
  }
  s.tank = 0.1
  s.operate('c172-feed-left', f)
  run(60)
  assert.ok(a.quantity(s, -1) < 0.04 && Math.abs(a.quantity(s, 1) - 0.05) < 1e-10)
  s.operate('c172-feed-both', f)
  run(60)
  const remaining = a.quantity(s, -1)
  assert.ok(Math.abs(a.quantity(s) - (0.1 - s.flow / 1800)) < 1e-9)
  s.operate('c172-feed-right', f)
  run(600)
  assert.ok(!s.running && s.power === 0 && a.flow === 0)
  assert.ok(Math.abs(remaining - s.tank) < 1e-8 && a.quantity(s) < 1e-8)
})
test('C172 · Bedienelemente greifen ausschliesslich auf die Skyhawk zu', () => {
  for (const a of fleet.filter((a) => a.id !== 'sport')) {
    const s = new AircraftSystems(1, a)
    assert.equal(s.c172, undefined)
    for (const id of Object.keys(c172Hints)) assert.equal(s.operate(id, {}), '')
  }
})
