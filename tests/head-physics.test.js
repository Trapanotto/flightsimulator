import assert from 'node:assert/strict'
import test from 'node:test'
import { HeadPhysics } from '../src/flight/head-physics.js'

test('HeadPhysics · disabled mode returns zero offset and pitch', () => {
  const hp = new HeadPhysics()
  const f = { load: 4, roll: 0.8, speed: 50, onGround: false, stall: true, shakeImpulse: 1 }
  const out = hp.step(1 / 60, f, { headShake: false }, 0)
  assert.deepEqual(out, { offset: [0, 0, 0], pitch: 0 })
})

test('HeadPhysics · positive G-load sags downward within safe clamp bounds', () => {
  const hp = new HeadPhysics()
  const f = { load: 3.5, roll: 0.4, speed: 70, onGround: false }
  let res
  for (let i = 0; i < 90; i++) res = hp.step(1 / 60, f, { headShake: true }, 0)
  assert.ok(res.offset[1] < -0.008 && res.offset[1] >= -0.032)
  assert.ok(res.offset[0] > 0 && res.offset[0] <= 0.025)
  assert.ok(res.pitch < 0)
})

test('HeadPhysics · touchdown impulse spikes downward and settles back cleanly', () => {
  const hp = new HeadPhysics()
  const td = { vs: -2.8, time: 1 }
  const f = { load: 1, roll: 0, speed: 30, onGround: true, touchdown: td }
  const peak = hp.step(1 / 60, f, { headShake: true }, 0)
  assert.ok(peak.offset[1] < 0)

  let minY = peak.offset[1]
  for (let i = 0; i < 15; i++) {
    const cur = hp.step(1 / 60, f, { headShake: true }, 0)
    minY = Math.min(minY, cur.offset[1])
  }
  assert.ok(minY < -0.005 && minY >= -0.032)

  // Settles back near neutral when stopped on ground.
  f.speed = 0
  let settled
  for (let i = 0; i < 120; i++) settled = hp.step(1 / 60, f, { headShake: true }, 0)
  assert.ok(Math.abs(settled.offset[1]) < 0.002)
})

test('HeadPhysics · instrument focus attenuates motion and stays bounded at 20 fps and 144 fps', () => {
  const a = new HeadPhysics()
  const b = new HeadPhysics()
  const f = { load: 2.5, roll: 0.5, speed: 60, onGround: false, stall: true, shakeImpulse: 1 }
  let normal
  let focused
  for (let i = 0; i < 20; i++) {
    normal = a.step(0.05, f, { headShake: true, airMass: { gust: 1 } }, 0)
    focused = b.step(0.05, f, { headShake: true, airMass: { gust: 1 } }, 1)
  }
  assert.ok(Math.abs(focused.offset[1]) <= Math.abs(normal.offset[1]) * 0.2 + 1e-6)
  assert.ok(Math.abs(normal.offset[0]) <= 0.025)
  assert.ok(Math.abs(normal.offset[1]) <= 0.032)
  assert.ok(Math.abs(normal.offset[2]) <= 0.018)

  const fast = new HeadPhysics()
  for (let i = 0; i < 200; i++) {
    const cur = fast.step(1 / 144, f, { headShake: true, airMass: { gust: 1 } }, 0)
    assert.ok(cur.offset.every(Number.isFinite) && Number.isFinite(cur.pitch))
  }
})

test('HeadPhysics · longitudinal accel/brake, sideslip lateral lean, and pre-stall buffet', () => {
  const accel = new HeadPhysics()
  const brake = new HeadPhysics()
  let aRes
  let bRes
  for (let i = 0; i < 40; i++) {
    aRes = accel.step(
      1 / 60,
      { load: 1, roll: 0, speed: i * 0.25, onGround: true },
      { headShake: true },
      0,
    )
    bRes = brake.step(
      1 / 60,
      { load: 1, roll: 0, speed: 40 - i * 0.25, onGround: true },
      { headShake: true },
      0,
    )
  }
  assert.ok(aRes.offset[2] < 0, `accel should lean back, got ${aRes.offset[2]}`)
  assert.ok(bRes.offset[2] > 0, `brake should lean forward, got ${bRes.offset[2]}`)

  const slip = new HeadPhysics()
  let sRes
  for (let i = 0; i < 40; i++) {
    sRes = slip.step(
      1 / 60,
      { load: 1, roll: 0, beta: 0.35, speed: 50, onGround: false },
      { headShake: true },
      0,
    )
  }
  assert.ok(sRes.offset[0] > 0.002)

  const pre = new HeadPhysics()
  let peakPre = 0
  for (let i = 0; i < 30; i++) {
    const pRes = pre.step(
      1 / 60,
      { load: 1, roll: 0, alpha: 0.22, speed: 40, onGround: false },
      { headShake: true },
      0,
    )
    peakPre = Math.max(peakPre, Math.hypot(...pRes.offset))
  }
  assert.ok(peakPre > 0.0005, `expected pre-stall buffet, got ${peakPre}`)
})
