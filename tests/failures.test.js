import assert from 'node:assert/strict'
import test from 'node:test'
import { FAILURE_DEFS, FailureManager } from '../src/flight/failures.js'
import { Flight } from '../src/flight/flight.js'
import { AtcController } from '../src/flight/atc.js'
import { fleet } from '../src/flight/data.js'

const byId = (id) => fleet.find((a) => a.id === id)
const airborne = (id) => new Flight(byId(id), { heading: 0, alt: 1600 }, 0)

test('Failures · applicability respects glider and fixed-gear aircraft', () => {
  const sail = airborne('sail')
  const c172 = airborne('sport')
  const tbm = airborne('falcon')

  assert.equal(sail.failures.applicable('engine', sail), false)
  assert.equal(sail.failures.applicable('birdstrike', sail), false)
  assert.equal(sail.failures.applicable('electrical', sail), true)
  assert.equal(sail.failures.applicable('pitot', sail), true)

  assert.equal(c172.failures.applicable('gear', c172), false)
  assert.equal(c172.failures.applicable('engine', c172), true)

  for (const id of Object.keys(FAILURE_DEFS)) {
    assert.equal(tbm.failures.applicable(id, tbm), true, `TBM should support ${id}`)
  }
})

test('Failures · engine, birdstrike, pitot, gear, hydraulic, and electrical effects work and clear cleanly', () => {
  const f = airborne('falcon')
  const input = { power: 0, brake: 0, pitch: 0.5, yaw: 0, roll: 0.5, trim: 0 }

  // Pitot icing freezes indicated airspeed even if true airspeed changes.
  const initialIas = f.indicated
  assert.ok(f.failures.trigger('pitot', f, 1))
  f.speed += 35
  assert.equal(f.indicated, initialIas)
  f.failures.clear('pitot', f)
  assert.ok(f.indicated > initialIas)

  // Gear jam prevents gear cycling.
  assert.ok(f.failures.trigger('gear', f, 2))
  assert.ok(f.systems.operate('gear', f).includes('klemmt'))
  f.failures.clear('gear', f)
  assert.equal(f.gearJammed, false)

  // Hydraulic failure jams flaps and reduces roll/pitch authority.
  f.systems.roll = 1
  f.systems.pitch = 1
  assert.ok(f.failures.trigger('hydraulic', f, 3))
  assert.ok(f.systems.operate('flaps', f).includes('blockiert'))
  f.failures.step(1 / 60, f, {}, 3.1)
  assert.ok(f.systems.roll < 0.7 && f.systems.pitch < 0.7)
  f.failures.clear('hydraulic', f)
  assert.equal(f.flapsJammed, false)

  // Electrical failure turns off avionics; clearing restores them when master is on.
  assert.ok(f.failures.trigger('electrical', f, 4))
  assert.equal(f.systems.avionics, false)
  f.failures.clear('electrical', f)
  assert.equal(f.systems.avionics, true)

  // Birdstrike sets shake impulse and caps power <= 35% throttle.
  f.throttle = 1
  f.systems.power = 1
  assert.ok(f.failures.trigger('birdstrike', f, 5))
  assert.equal(f.shakeImpulse, 1)
  f.failures.step(0.1, f, {}, 5.1)
  assert.ok(f.systems.power <= 0.35 + 1e-6)
  assert.ok(f.shakeImpulse < 1)

  // Engine failure kills engine and zeroes power.
  assert.ok(f.failures.trigger('engine', f, 6))
  assert.equal(f.systems.engine, 'off')
  assert.equal(f.systems.power, 0)
  f.step(1 / 60, input, { weather: 0, assist: true, wind: 0 }, 424)
  assert.equal(f.systems.power, 0)

  // Warning sorts ahead of caution and consumeEvents drains once.
  const list = f.failures.activeList()
  assert.equal(list[0].severity, 'warning')
  assert.equal(f.failures.consumeEvents().length, 2)
  assert.equal(f.failures.consumeEvents().length, 0)

  f.failures.clearAll(f)
  assert.equal(f.failures.activeList().length, 0)
  assert.equal(f.shakeImpulse, 0)
})

test('Failures · random scheduler respects off mode and triggers in intense mode', () => {
  const f = airborne('falcon')
  f.pos[1] = 700
  f.ground = 424
  const fm = new FailureManager()

  // Mode off never triggers even with rand() returning 0.
  fm.step(0.5, f, { failureMode: 'off' }, 50, () => 0)
  assert.equal(fm.activeList().length, 0)

  // Intense mode triggers when rand() is tiny and time >= nextCheck.
  fm.step(0.5, f, { failureMode: 'intense' }, 50, () => 0.0001)
  assert.equal(fm.activeList().length, 1)
})

test('ATC · emergency() issues prioritized MAYDAY and PAN-PAN clearances', () => {
  const atc = new AtcController()
  const f = airborne('falcon')
  f.pos = [0, 1200, -5000]
  const world = {
    runway: { code: 'LSZH', x: 0, z: 0 },
    grid: { pos: () => [0, 0, 0] },
  }
  const mayday = atc.emergency(f, world, FAILURE_DEFS.engine, 12)
  assert.equal(mayday?.kind, 'emergency')
  assert.ok(mayday.text.includes('MAYDAY'))
  assert.ok(mayday.text.includes('Zürich'))
  assert.ok(mayday.text.includes('5.0 km'))

  const pan = atc.emergency(f, world, FAILURE_DEFS.pitot, 20)
  assert.ok(pan?.text.includes('PAN-PAN'))
})
