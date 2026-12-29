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

test('Failures · belly landing, tick-rate-independent hydraulic, twin OEI, and C172 pitot heat', () => {
  const input = { power: 0, brake: 0, pitch: 1, yaw: 0, roll: 1, trim: 0 }

  // Soft belly landing with jammed gear survives; hard belly landing crashes.
  const softBelly = airborne('falcon')
  softBelly.failures.trigger('gear', softBelly, 1)
  softBelly.gear = false
  softBelly.gearPos = 0.2
  softBelly.ground = 424
  softBelly.pos[1] = 424 + softBelly.spec.clearance - 0.1
  softBelly.vs = -1.8
  softBelly.roll = 0.04
  softBelly.pitch = 0.03
  softBelly.speed = 42
  softBelly.step(
    1 / 60,
    { power: 0, brake: 0, pitch: 0, yaw: 0, roll: 0, trim: 0 },
    { weather: 0, assist: true, wind: 0 },
    424,
  )
  assert.equal(softBelly.crashed, false)
  assert.equal(softBelly.onGround, true)

  const hardBelly = airborne('falcon')
  hardBelly.failures.trigger('gear', hardBelly, 1)
  hardBelly.gearPos = 0.2
  hardBelly.ground = 424
  hardBelly.pos[1] = 424 + hardBelly.spec.clearance - 0.1
  hardBelly.vs = -4.0
  hardBelly.step(
    1 / 60,
    { power: 0, brake: 0, pitch: 0, yaw: 0, roll: 0, trim: 0 },
    { weather: 0, assist: true, wind: 0 },
    424,
  )
  assert.equal(hardBelly.crashed, true)

  // Hydraulic failure stays capped at ~0.62/0.65 even over many 120 Hz steps (no decay to 0.15).
  const hyd = airborne('falcon')
  hyd.failures.trigger('hydraulic', hyd, 1)
  for (let i = 0; i < 120; i++) {
    hyd.step(1 / 120, input, { weather: 0, assist: true, wind: 0 }, 424)
  }
  assert.ok(hyd.systems.roll > 0.5 && hyd.systems.roll <= 0.62 + 1e-6, `roll=${hyd.systems.roll}`)
  assert.ok(hyd.systems.pitch > 0.5 && hyd.systems.pitch <= 0.65 + 1e-6, `pitch=${hyd.systems.pitch}`)

  // CJ4 OEI kills only engine 0; engine 1 keeps generating thrust.
  const cj4 = airborne('jet')
  cj4.throttle = 0.8
  cj4.failures.trigger('engine', cj4, 1)
  for (let i = 0; i < 30; i++) {
    cj4.step(
      1 / 60,
      { power: 0, brake: 0, pitch: 0, yaw: 0, roll: 0, trim: 0 },
      { weather: 0, assist: true, wind: 0 },
      424,
    )
  }
  assert.equal(cj4.systems.cj4.engines[0].power, 0)
  assert.ok(cj4.systems.cj4.engines[1].power > 0.1)
  assert.ok(cj4.systems.power > 0.05)

  // C172 pitot heat clears pitot icing failure.
  const c172 = airborne('sport')
  c172.systems.master = true
  c172.failures.trigger('pitot', c172, 1)
  assert.ok(c172.pitotFrozen != null)
  c172.systems.c172.pitot = false
  const msg = c172.systems.c172.operate('c172-pitot', c172.systems, c172)
  assert.ok(msg.includes('enteist'))
  assert.equal(c172.pitotFrozen, null)
})

test('Envelope protection · emits OVERSPEED and OVER-G callouts and triggers hydraulic failure on sustained overload', () => {
  const zeroIn = { power: 0, brake: 0, pitch: 0, yaw: 0, roll: 0, trim: 0 }

  // Overspeed callout (> 1.05 * limit indicated).
  const fast = airborne('falcon')
  fast.speed = fast.spec.limit * 1.4
  fast.step(1 / 60, zeroIn, { weather: 0, assist: true, wind: 0 }, 424)
  assert.equal(fast.callout?.text, 'OVERSPEED')
  assert.equal(fast.callout?.priority, 3)

  // Over-G callout + sustained overload (> 1.35 * gLimit for > 2.2s) triggers hydraulic failure.
  const heavy = airborne('liner')
  const pullIn = { power: 0, brake: 0, pitch: 1, yaw: 0, roll: 0, trim: 0 }
  for (let i = 0; i < 160; i++) {
    // Steady 5.3 G (> 1.35 * 3.8 = 5.13 G) without stalling or overspeeding.
    heavy.speed = heavy.spec.limit
    heavy.pos[1] = 1600
    heavy.ground = 424
    heavy.pitch = 0.2
    heavy.gamma = 0
    heavy.step(1 / 60, pullIn, { weather: 0, assist: true, wind: 0 }, 424)
  }
  assert.equal(heavy.callout?.text, 'OVER-G')
  assert.equal(heavy.callout?.priority, 3)
  assert.ok(heavy.failures.active.has('hydraulic'))
})
