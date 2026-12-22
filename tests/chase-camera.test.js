import { test } from 'node:test'
import assert from 'node:assert/strict'
import { follow } from '../src/flight/aerobatics.js'
import { basis, dot, RAD } from '../src/engine/math.js'

test('Verfolgerkamera neigt sich in Kurven und bleibt bei einer vollen Rolle nahe am Horizont', () => {
  for (const hz of [30, 60, 144]) {
    for (const sign of [-1, 1]) {
      let cam = basis(0)
      for (let i = 1; i <= 2 * hz; i++) {
        const roll = (sign * Math.PI * i) / hz
        const next = follow(cam, basis(0, 0, roll), 1 / hz)
        assert.ok(Math.abs(next.r[1]) < Math.sin(18 * RAD))
        assert.ok(dot(cam.r, next.r) > Math.cos(2.4 / hz))
        if (i === hz / 2) assert.ok(-sign * next.r[1] > 0.12)
        cam = next
      }
      for (let i = 0; i < hz; i++) cam = follow(cam, basis(0), 1 / hz)
      assert.ok(Math.abs(cam.r[1]) < 0.003)
    }
  }
})

test('Verfolgerkamera folgt einem Looping ohne Schnitt am Scheitelpunkt und ruht in der Pause', () => {
  const dt = 1 / 60
  let cam = basis(2.64)
  for (let i = 1; i <= 360; i++) {
    const dir = basis(2.64, i * RAD)
    const next = follow(cam, dir, dt)
    assert.ok(dot(next.f, dir.f) > 0.98)
    assert.ok(dot(cam.u, next.u) > Math.cos(4 * dt))
    assert.ok(Math.abs(dot(next.r, next.f)) < 1e-9)
    const paused = follow(next, dir, 0)
    assert.ok(dot(paused.u, next.u) > 1 - 1e-9)
    cam = next
  }
})
