import test from 'node:test'
import assert from 'node:assert/strict'
import { Flight } from '../src/flight/flight.js'
import { fleet } from '../src/flight/data.js'
import { RAD, angle } from '../src/engine/math.js'

const idle = { roll: 0, pitch: 0, trim: 0, brake: 0, power: 0, yaw: 0 }
function scenario(assist = true, start = 0) {
  const flight = new Flight(
    fleet.find((s) => s.id === 'sport'),
    { alt: 1500, heading: 350 },
    start,
  )
  const systems = flight.systems,
    sky = systems.c172,
    pilot = sky.pilot
  const settings = { weather: 0, assist, wind: 2 }
  const press = (id) => systems.operate('c172-' + id, flight)
  const step = (seconds, commands = idle, ground = 100) => {
    for (let i = 0; i < Math.round(120 * seconds); i++) flight.step(1 / 120, commands, settings, ground)
  }
  return { flight, systems, sky, pilot, step, press }
}
for (const assist of [true, false]) {
  test(
    'C172 · Kurswechsel über Nord, Höhenfang in beiden Richtungen · Flughelfer ' +
      (assist ? 'ein' : 'aus'),
    () => {
      const { flight: f, sky, pilot, step, press } = scenario(assist)
      step(1)
      const heading = f.heading
      press('sync')
      assert.equal(sky.hdg, 350)
      press('ap')
      press('track')
      for (let i = 0; i < 9; i++) press('hdg-plus')
      assert.equal(heading, f.heading)
      step(1)
      assert.ok(f.roll > 0 && f.roll < 0.45)
      step(59)
      assert.ok(Math.abs(angle(f.heading - 35 * RAD)) < RAD)
      assert.ok(Math.abs(f.pos[1] - 1500) < 1)
      for (let i = 0; i < 4; i++) press('level-plus')
      press('arm')
      assert.equal(pilot.selected, 5300)
      assert.ok(pilot.armed && pilot.vs === 400)
      // The autopilot flies pitch only. The pilot adds power for the climb.
      const cruise = f.throttle
      f.throttle = 1
      step(100)
      f.throttle = cruise
      assert.ok(pilot.enabled && !pilot.armed && pilot.mode === 'ALT')
      assert.ok(Math.abs(f.pos[1] * 3.28084 - 5300) < 5)
      for (let i = 0; i < 7; i++) press('level-minus')
      press('arm')
      assert.ok(pilot.armed && pilot.vs === -500)
      step(100)
      assert.ok(Math.abs(f.pos[1] * 3.28084 - 4600) < 5)
      assert.ok(pilot.enabled && !pilot.armed && pilot.mode === 'ALT')
      assert.equal(f.throttle, cruise)
      step(0.25, { ...idle, pitch: 0.9 })
      assert.ok(!pilot.enabled && f.systems.pitch > 0.65)
      assert.match(pilot.takeAlert(), /Manuelle Steuerung/)
      assert.equal(pilot.takeAlert(), '')
    },
  )
}
test('C172 · Bodenverriegelung, Unterspannung, Kontrollverlust und Bodenabstand', () => {
  assert.match(scenario(true, 1).press('ap'), /Boden/)
  for (const action of ['avionics', 'terrain', 'stall', 'trim']) {
    const { pilot, flight, step, systems, press } = scenario()
    press('ap')
    if (action === 'avionics') systems.operate('avionics', flight)
    if (action === 'stall') flight.stall = true
    if (action === 'trim') press('trim-plus')
    step(0.1, idle, action === 'terrain' ? 1450 : 100)
    assert.ok(!pilot.enabled && pilot.flash > 0)
    assert.match(pilot.takeAlert(), /Autopilot aus/)
  }
})
test('C172 · Manuelle Steigrate und unabhängige Höhenvorwahl', () => {
  const { pilot, press, step, flight } = scenario()
  press('ap')
  press('vertical')
  press('rate-plus')
  press('rate-plus')
  press('level-minus')
  step(15)
  assert.ok(Math.abs(flight.vs * 196.85 - 200) < 15 && pilot.mode === 'VS' && !pilot.armed)
  press('hold')
  const h = flight.pos[1]
  step(30)
  assert.ok(Math.abs(flight.pos[1] - h) < 0.5)
  press('ap')
  assert.ok(!pilot.enabled && !pilot.takeAlert())
})
test('C172 · Codeübernahme erst bei vier Ziffern, Zeitablauf und Lampentest', () => {
  const { sky, step, press, systems, flight } = scenario()
  press('code-3')
  step(8.2)
  assert.equal(sky.entry, '')
  assert.equal(sky.code, '7000')
  press('timer')
  press('test')
  for (const n of '012') press('code-' + n)
  assert.equal(sky.code, '7000')
  press('code-6')
  step(1)
  assert.ok(sky.lampTest > 0 && sky.timer > 0.99)
  press('timer')
  step(2)
  assert.ok(sky.lampTest === 0 && sky.timer < 1.01)
  assert.equal(sky.code, '0126')
  press('timer')
  assert.equal(sky.timer, 0)
  press('code-2')
  systems.operate('avionics', flight)
  step(0.1)
  assert.equal(sky.entry, '')
})
test('Mausrad greift nur über Reglern der C172 und CJ4', () => {
  const { systems: s } = scenario()
  assert.equal(s.wheelAction('c172-baro-minus', -100), 'c172-baro-plus')
  assert.equal(s.wheelAction('c172-com-plus', 21), 'c172-com-minus')
  assert.equal(s.wheelAction('cj4-hdg-minus', -21), null)
  assert.equal(s.wheelAction('c172-arm', 1), null)
  assert.equal(s.wheelAction(null, -1), null)
  const jet = new Flight(
    fleet.find((a) => a.id === 'jet'),
    { alt: 1500, heading: 270 },
  )
  assert.equal(jet.systems.wheelAction('cj4-hdg-minus', -50), 'cj4-hdg-plus')
})
