import test from 'node:test'
import assert from 'node:assert/strict'
import { Flight } from '../src/flight/flight.js'
import { fleet } from '../src/flight/data.js'
import { warningTop } from '../src/ui/hud.js'

const still = { yaw: 0, roll: 0, pitch: 0, trim: 0, power: 0, brake: 0 }
const dt = 1 / 120
const byId = (id) => fleet.find((a) => a.id === id)
// The runway points west. `axis` gives the direction the wind blows to.
const air = (wind, axis, assist = false) => ({ assist, wind, weather: 0, live: { axis } })

function follow(f, input, settings, seconds, done) {
  let previous,
    last,
    jump = 0
  for (let i = 0; i < seconds / dt && !done(f); i++) {
    const from = f.pos.slice()
    f.step(dt, input(f), settings, 0)
    const velocity = [(f.pos[0] - from[0]) / dt, (f.pos[2] - from[2]) / dt]
    if (previous)
      jump = Math.max(jump, Math.hypot(velocity[0] - previous[0], velocity[1] - previous[1]))
    if (last !== undefined) jump = Math.max(jump, Math.abs(f.airspeed - last))
    previous = velocity
    last = f.airspeed
  }
  return { jump, velocity: previous }
}
function takeoff(id, settings) {
  const spec = byId(id)
  const f = new Flight(spec, { alt: 0, heading: -90 }, 1)
  let roll
  const { jump } = follow(
    f,
    () => ({ ...still, power: 1, pitch: f.airspeed > spec.stall * 1.06 ? 0.6 : 0 }),
    settings,
    60,
    () => {
      if (!f.onGround) roll ??= Math.hypot(f.pos[0], f.pos[2])
      return f.pos[1] > 40
    },
  )
  assert.ok(roll && !f.crashed)
  return { roll, jump }
}

test('Headwind shortens and tailwind lengthens the take-off roll', () => {
  for (const assist of [false, true])
    for (const id of ['sport', 'falcon', 'jet']) {
      const calm = takeoff(id, air(0, [1, 0], assist)).roll
      assert.ok(takeoff(id, air(10, [1, 0], assist)).roll < calm * 0.75, id)
      assert.ok(takeoff(id, air(10, [-1, 0], assist)).roll > calm * 1.3, id)
    }
})

test('Speed and ground track stay continuous at liftoff', () => {
  for (const assist of [false, true])
    for (const axis of [
      [1, 0],
      [-1, 0],
      [0, 1],
    ])
      assert.ok(takeoff('sport', air(10, axis, assist)).jump < 0.2, String(axis))
  const f = new Flight(byId('heli'), { alt: 0, heading: -90 }, 1)
  const { jump } = follow(
    f,
    () => ({ ...still, power: 1 }),
    air(10, [0, 1]),
    30,
    () => f.pos[1] > 12,
  )
  assert.ok(!f.onGround && jump < 0.3, 'heli ' + jump)
})

test('Airspeed carries over from flight to the landing roll', () => {
  const spec = byId('sport')
  const f = new Flight(spec, { alt: 0, heading: -90 }, 2)
  f.pos = [0, spec.clearance + 0.4, 0]
  f.speed = spec.stall * 1.15
  f.gamma = -0.02
  f.heading = -Math.PI / 2
  let before
  follow(
    f,
    () => still,
    air(8, [1, 0]),
    10,
    () => {
      if (!f.onGround) before = f.airspeed
      return f.onGround
    },
  )
  assert.ok(f.onGround && !f.crashed)
  assert.ok(Math.abs(f.speed - (before - 8)) < 0.4)
  f.step(dt, still, air(8, [1, 0]), 0)
  assert.ok(Math.abs(f.airspeed - before) < 0.5)
})

test('A parked aircraft shows the headwind and stays put', () => {
  const f = new Flight(byId('sport'), { alt: 0, heading: -90 }, 1)
  follow(
    f,
    () => ({ ...still, brake: 1 }),
    air(12, [1, 0]),
    5,
    () => false,
  )
  assert.ok(Math.hypot(f.pos[0], f.pos[2]) < 0.01)
  assert.equal(f.speed, 0)
  assert.ok(Math.abs(f.airspeed - 12) < 0.01)
})

test('Warnings start below page elements that cover the top centre', () => {
  const bar = { top: 99, bottom: 145, height: 46 }
  assert.equal(warningTop([], 1, 900), 90)
  assert.equal(warningTop([{ top: 0, bottom: 0, height: 0 }], 1, 900), 90)
  assert.equal(warningTop([bar], 1, 900), 153)
  assert.equal(warningTop([bar], 1.25, 900), 124)
  assert.equal(warningTop([{ top: 850, bottom: 890, height: 40 }], 1, 900), 90)
})
