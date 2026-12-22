import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sampleView, historyWeight } from '../src/engine/camera-response.js'
import { cameraMatrix, basis, dot } from '../src/engine/math.js'

const view = cameraMatrix(basis(2.82, 0.38, 1.14))
const u = { eye: [312, 2832, -1590], time: 3.01, pulse: 0, lens: [1.18, 0.61], view }
const prev = { ...u, eye: [310, 2833, -1591], time: 3, key: 'sun' }

test('Acht Teilpixelpositionen verschieben weder Bildmitte noch Tiefenebene', () => {
  for (const viewport of [
    [3840, 2160],
    [800, 640],
    [1580, 870],
  ]) {
    const point = [351, -194, 1092]
    const project = (m) => [0, 1, 2].map((i) => dot([m[i], m[3 + i], m[6 + i]], point))
    const centre = project(view)
    const dx = [],
      dy = []
    for (let phase = 0; phase < 8; phase++) {
      const m = sampleView(view, u.lens, viewport, phase)
      const p = project(m)
      assert.equal(p[2], centre[2])
      for (let i = 0; i < 2; i++) {
        const shift = ((p[i] - centre[i]) / u.lens[i] / p[2]) * viewport[i] * 0.5
        assert.ok(Math.abs(shift) < 0.5)
        ;(i === 0 ? dx : dy).push(shift)
      }
      assert.deepEqual(sampleView(view, u.lens, viewport, phase + 8), m)
    }
    for (const values of [dx, dy]) {
      assert.equal(new Set(values).size, 8)
      assert.ok(Math.abs(values.reduce((a, b) => a + b)) < 1e-10)
    }
  }
})
test('Zeitfilter verwirft Bilder nach Kamera-, Wetter- oder Zeitwechsel', () => {
  assert.ok(historyWeight(prev, u, 'sun') > 0.7)
  assert.equal(historyWeight(null, u, 'sun'), 0)
  assert.equal(historyWeight(prev, u, 'rain'), 0)
  for (const change of [
    { eye: [-850, 0, 1000] },
    { time: 2 },
    { time: 4 },
    { pulse: 0.93 },
    { lens: [0.54, 0.32] },
    { view: cameraMatrix(basis(2.82, 0.38, 2.1)) },
  ]) {
    assert.equal(historyWeight(prev, { ...u, ...change }, 'sun'), 0)
  }
})
