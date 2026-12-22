import test from 'node:test'
import assert from 'node:assert/strict'
import { AircraftSystems } from '../src/aircraft/systems.js'
import { tbmControl, tbmKeys, leverPoint } from '../src/aircraft/tbm.js'
import { fleet } from '../src/flight/data.js'

function simulator(cold) {
  const s = new AircraftSystems(
    cold ? 3 : 1,
    fleet.find((x) => x.id === 'falcon'),
  )
  const f = { flaps: 0, throttle: 0, load: 0, onGround: true, gear: true, speed: 0 }
  const run = (seconds) => {
    for (let i = 0; i < 120 * seconds; i++) s.step(1 / 120, f, { yaw: 0, roll: 0, pitch: 0 })
  }
  const act = (id) => s.operate(id, f)
  return { s, f, t: s.tbm, run, act }
}
test('TBM · Anlasser, Batterielast und träge Propellerregelung sind gekoppelt', () => {
  const { f, t, run, act, s } = simulator(true)
  assert.equal(t.rpm, 0)
  assert.equal(tbmControl(730, 324, s), null)
  act('master')
  act('fuel')
  act('engine')
  run(1.8)
  assert.ok(t.amps < -100 && t.volts < 23 && !t.instruments)
  assert.ok(t.rpm > 0 && t.rpm < 820)
  run(3.8)
  assert.ok(t.amps > 0 && t.volts > 28 && t.generation)
  act('avionics')
  assert.ok(s.screens)
  f.throttle = 1
  run(0.1)
  assert.ok(t.rpm > 915 && t.rpm < 1600)
  const tank = s.tank
  run(5)
  assert.equal(Math.round(t.rpm), 1925)
  assert.ok(Math.abs(tank - s.tank - (5 * t.rate) / 3600) < 1e-7)
  assert.ok(leverPoint(1)[2] < leverPoint(0)[2])
  f.throttle = 0
  act('engine')
  run(0.25)
  assert.ok(t.rpm > 0 && !t.generation)
  run(5)
  assert.equal(t.rpm, 0)
})
test('TBM · Schnittstelle des Zentraldisplays und Ausfall der Versorgung', () => {
  const { s, t, run, act } = simulator(false)
  assert.equal(tbmControl(621, 140, s), null)
  for (const [x, page] of [
    [567, 'map'],
    [669, 'engine'],
    [875, 'check'],
    [772, 'electric'],
  ]) {
    act(tbmControl(x, 325, s))
    assert.equal(t.page, page)
  }
  assert.equal(tbmControl(925, 325, s), null)
  act(tbmControl(621, 140, s))
  run(2)
  assert.ok(t.amps < 0 && t.charge < 1 && s.screens)
  act('tbm-gen')
  run(1)
  assert.ok(t.generation && t.amps > 0)
  t.charge = 0.04
  act('tbm-gen')
  run(1)
  assert.ok(t.essential && !s.screens)
  assert.equal(tbmControl(540, 329, s), null)
})
test('TBM · Druckbegrenzung, Ausfall und Rückkehr der Klimaregelung', () => {
  const { s, f, t, run, act } = simulator(false)
  f.pos = [0, 8000, 0]
  f.onGround = false
  run(1)
  act(tbmControl(720, 326, s))
  assert.equal(t.page, 'air')
  for (const [x, y, w, h, id] of tbmKeys)
    assert.equal(tbmControl(515 + x + w / 2, 60 + y + h / 2, s), id)
  assert.ok(t.supply && t.cabin < 10000 && t.delta <= 6.20001 && t.delta > 5)
  const load = t.load
  act(s.wheelAction('tbm-temp-minus', -1))
  act('tbm-temp-plus')
  act('tbm-field-minus')
  run(0.1)
  assert.ok(t.load > load && t.setTemp === 23 && t.field === 1400)
  act('tbm-bleed')
  run(120)
  assert.ok(!t.supply && t.cabin > 10000 && t.cabinVS > 0 && t.temp < 15 && t.load < load)
  act('tbm-bleed')
  run(60)
  assert.ok(t.cabinVS < 0 && t.temp > 22.8)
  f.pos[1] = 400
  f.onGround = true
  run(1)
  assert.ok(t.delta < 0.01 && t.cabin <= 400 * 3.28084)
})
test('TBM · Entladene Batterie sperrt den Anlasser, andere Muster bleiben unabhängig', () => {
  const { t, act, run, s } = simulator(true)
  t.charge = 0.003
  act('master')
  act('fuel')
  run(0.5)
  assert.match(act('engine'), /Batteriespannung/)
  assert.equal(s.engine, 'off')
  for (const spec of fleet.filter((spec) => spec.id !== 'falcon')) {
    const other = new AircraftSystems(1, spec)
    assert.equal(tbmControl(622, 140, other), null)
    assert.equal(other.operate('tbm-gen', {}), '')
  }
})
