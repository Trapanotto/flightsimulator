import assert from 'node:assert/strict'
import test from 'node:test'
import { fleet } from '../src/flight/data.js'
import { Flight } from '../src/flight/flight.js'
import { stepWheelForces } from '../src/flight/wheel-forces.js'

const byId = (id) => fleet.find((s) => s.id === id)
const baseState = (id, overrides = {}) => ({
  spec: byId(id),
  speed: 20,
  heading: 0,
  load: 0,
  yawRate: 0,
  wheelSlip: 0,
  systems: { parking: false },
  ...overrides,
})

test('WheelForces · static vertical load sums to aircraft weight minus lift', () => {
  const f = baseState('sport', { speed: 0, load: 0 })
  const res = stepWheelForces(f, 1 / 60, 0, 0, { weather: 0, wind: 0 })
  const sum = res.wheels.nose.load + res.wheels.left.load + res.wheels.right.load
  assert.ok(Math.abs(sum - 1) < 1e-6, `Expected sum ~1, got ${sum}`)
  assert.ok(Math.abs(res.wheels.left.load - res.wheels.right.load) < 1e-6)
  assert.ok(res.wheels.left.load > res.wheels.nose.load)

  const unloaded = baseState('sport', { speed: 24, load: 0.45 })
  const res2 = stepWheelForces(unloaded, 1 / 60, 0, 0, { weather: 0, wind: 0 })
  const sum2 = res2.wheels.nose.load + res2.wheels.left.load + res2.wheels.right.load
  assert.ok(Math.abs(sum2 - 0.55) < 1e-6, `Expected unloaded sum ~0.55, got ${sum2}`)
})

test('WheelForces · braking shifts load forward and respects Kamm grip circle', () => {
  const coast = stepWheelForces(baseState('falcon', { speed: 30 }), 1 / 60, 0, 0, {
    weather: 0,
    wind: 0,
  })
  const brake = stepWheelForces(baseState('falcon', { speed: 30 }), 1 / 60, 0, 1, {
    weather: 0,
    wind: 0,
  })
  assert.ok(brake.wheels.nose.load > coast.wheels.nose.load, 'nose loads up under braking')
  assert.ok(brake.brakeDecel > 4, 'hard dry braking produces substantial deceleration')
  // Full braking reduces lateral cornering authority via Kamm circle.
  const turnCoast = stepWheelForces(baseState('falcon', { speed: 30 }), 1 / 60, 0.35, 0, {
    weather: 0,
    wind: 0,
  })
  const turnBrake = stepWheelForces(baseState('falcon', { speed: 30 }), 1 / 60, 0.35, 1, {
    weather: 0,
    wind: 0,
  })
  assert.ok(Math.abs(turnBrake.yawRate) <= Math.abs(turnCoast.yawRate) + 1e-6)
})

test('WheelForces · crosswind induces weathervaning yaw into the wind', () => {
  const f = baseState('sport', { speed: 22, heading: 0 })
  // Positive wind axis[0]=1 blows toward +right (from the left); nose should yaw LEFT (negative).
  const res = stepWheelForces(f, 1 / 20, 0, 0, { weather: 0, wind: 14 })
  assert.ok(res.yawRate < 0, `expected negative weathervane yawRate, got ${res.yawRate}`)

  const resOpposite = stepWheelForces(baseState('sport', { speed: 22, heading: 0 }), 1 / 20, 0, 0, {
    weather: 0,
    wind: -14,
  })
  assert.ok(
    resOpposite.yawRate > 0,
    `expected positive weathervane yawRate, got ${resOpposite.yawRate}`,
  )
})

test('WheelForces · wet surface triggers speed-dependent hydroplaning grip loss', () => {
  const dry = stepWheelForces(baseState('sport', { speed: 36 }), 1 / 60, 0, 0.8, {
    weather: 0,
    wind: 0,
  })
  const wetSlow = stepWheelForces(baseState('sport', { speed: 10 }), 1 / 60, 0, 0.8, {
    weather: 3,
    wind: 0,
  })
  const wetFast = stepWheelForces(baseState('sport', { speed: 36 }), 1 / 60, 0, 0.8, {
    weather: 3,
    wind: 0,
  })
  assert.equal(dry.wheels.left.hydroplaning, 0)
  assert.equal(wetSlow.wheels.left.hydroplaning, 0)
  assert.ok(
    wetFast.wheels.left.hydroplaning > 0.3,
    `expected hydroplaning > 0.3, got ${wetFast.wheels.left.hydroplaning}`,
  )
  assert.ok(wetFast.wheels.left.grip < dry.wheels.left.grip * 0.5)
  assert.ok(wetFast.brakeDecel < dry.brakeDecel * 0.5)
})

test('WheelForces · lateral turn transfers vertical load to the outer wheel', () => {
  const rightTurn = stepWheelForces(baseState('twin', { speed: 18, yawRate: 0.28 }), 1 / 60, 0.28, 0, {
    weather: 0,
    wind: 0,
  })
  assert.ok(
    rightTurn.wheels.left.load > rightTurn.wheels.right.load,
    'outer (left) wheel loads up in right turn',
  )
  const leftTurn = stepWheelForces(baseState('twin', { speed: 18, yawRate: -0.28 }), 1 / 60, -0.28, 0, {
    weather: 0,
    wind: 0,
  })
  assert.ok(
    leftTurn.wheels.right.load > leftTurn.wheels.left.load,
    'outer (right) wheel loads up in left turn',
  )
})

test('Flight · integrates wheel-forces brakeDecel (hydroplaning) and H125 groundspeed landing check', () => {
  const dry = new Flight(byId('sport'), { alt: 424, heading: 0 }, 1)
  const wet = new Flight(byId('sport'), { alt: 424, heading: 0 }, 1)
  dry.speed = wet.speed = 34
  dry.systems.parking = wet.systems.parking = false
  const brakeIn = { power: -1, brake: 1, pitch: 0, yaw: 0, roll: 0, trim: 0 }
  for (let i = 0; i < 60; i++) {
    dry.step(1 / 60, brakeIn, { weather: 0, assist: false, wind: 0 }, 424)
    wet.step(1 / 60, brakeIn, { weather: 3, assist: false, wind: 0 }, 424)
  }
  assert.ok(dry.wheelBrakeDecel > 0 && wet.wheelBrakeDecel > 0)
  assert.ok(
    dry.speed < wet.speed,
    `dry ${dry.speed.toFixed(2)} should brake faster than wet ${wet.speed.toFixed(2)}`,
  )

  // H125 vertical landing in strong 16 m/s headwind survives (checked against groundspeed).
  const heli = new Flight(byId('heli'), { alt: 424 + byId('heli').clearance + 0.01, heading: 0 }, 0)
  heli.onGround = false
  heli.systems.fleet.vx = 0
  heli.systems.fleet.vz = 0
  heli.systems.fleet.forward = 0
  heli.systems.fleet.lateral = 0
  heli.systems.fleet.collective = 0.2
  heli.speed = 16 // airspeed in headwind
  heli.vs = -1.5
  heli.roll = 0
  heli.pitch = 0
  heli.ground = 424
  heli.step(
    1 / 60,
    { power: 0, brake: 0, pitch: 0, yaw: 0, roll: 0, trim: 0 },
    { weather: 0, assist: true, wind: 0 },
    424,
  )
  assert.equal(heli.crashed, false)
  assert.equal(heli.onGround, true)
})
