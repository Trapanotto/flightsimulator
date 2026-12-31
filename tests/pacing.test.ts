import assert from 'node:assert/strict'
import { test } from 'node:test'
import { QUALITY } from '../src/core/quality.ts'
import { Pacing } from '../src/render/pacing.ts'

/** Runs a display with vsync; cost(pacing) is the render time in ms. */
function run(p: Pacing, seconds: number, hz: number, cost: (p: Pacing) => number, noise = 0) {
  const changes: number[] = []
  const vsync = 1000 / hz
  let scale = p.scale
  let seed = 1
  for (let t = 0; t < seconds * 1000;) {
    seed = (seed * 16807) % 2147483647
    const work = cost(p) * (1 + noise * (seed / 2147483647 - 0.5))
    const dt = Math.max(1, Math.ceil(work / vsync - 1e-6)) * vsync
    p.frame(dt, true)
    t += dt
    if (p.scale !== scale) changes.push(t)
    scale = p.scale
  }
  return changes
}
const pixels = (ms: number) => (p: Pacing) => 2 + ms * p.scale ** 2

test('a fast device stays at full resolution', () => {
  for (const hz of [60, 90, 120]) {
    const p = new Pacing(QUALITY[2])
    assert.equal(run(p, 60, hz, pixels(5), 0.3).length, 0)
    assert.equal(p.scale, 1)
    assert.ok(Math.abs(p.refreshInterval - 1000 / hz) < 0.6)
  }
})

test('an overloaded device reaches 60 fps within three seconds and settles', () => {
  const p = new Pacing(QUALITY[2])
  run(p, 4, 60, pixels(28))
  assert.ok(p.scale <= 0.7, `scale ${p.scale}`)
  assert.equal(p.level, 0)
  // Attempts to go back up become rare.
  const changes = run(p, 300, 60, pixels(28))
  assert.ok(changes.length <= 12, `${changes.length} changes`)
  assert.ok(changes.filter((t) => t > 150000).length <= 4)
})

test('resolution returns once the load is gone', () => {
  const p = new Pacing(QUALITY[1])
  run(p, 5, 60, pixels(30))
  assert.ok(p.scale < 0.8)
  run(p, 120, 60, pixels(6))
  assert.equal(p.scale, 1)
})

test('hitches, stalls and hidden tabs are ignored', () => {
  const p = new Pacing(QUALITY[2])
  for (let i = 0; i < 4000; i++) p.frame(i % 50 === 0 ? 120 : 16.7, true)
  for (let i = 0; i < 20; i++) p.frame(900, false)
  for (let i = 0; i < 400; i++) p.frame(i < 3 ? 5000 : 16.7, true)
  assert.equal(p.scale, 1)
})

test('a 30 Hz cap is recognised and full resolution restored', () => {
  const p = new Pacing(QUALITY[1])
  run(p, 20, 30, () => 5)
  assert.equal(p.scale, 1)
  assert.equal(p.level, 0)
  assert.equal(p.suggestLowerTier, false)
  assert.equal(run(p, 60, 30, () => 5).length, 0)
  // Leaving low-power mode restores the 60 fps goal.
  run(p, 5, 60, () => 5)
  run(p, 5, 60, pixels(30))
  assert.ok(p.scale < 1)
})

test('hopeless load raises the emergency level and suggests a lower tier, except on tier 0', () => {
  const p = new Pacing(QUALITY[2])
  run(p, 20, 60, () => 60)
  assert.equal(p.scale, 0.5)
  assert.equal(p.level, 2)
  assert.equal(p.suggestLowerTier, true)
  const lowest = new Pacing(QUALITY[0])
  run(lowest, 20, 60, () => 60)
  assert.equal(lowest.suggestLowerTier, false)
})
