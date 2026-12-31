import test from 'node:test'
import assert from 'node:assert/strict'
import { toSelection, toSettings } from '../src/ui/settings.ts'
import { headingText, stickVector, terrainAhead, timeText } from '../src/ui/format.ts'
import {
  bell,
  chirp,
  crash,
  fan,
  motor,
  noiseLoop,
  piston,
  splash,
  thump,
  type Render,
} from '../src/audio/synth.ts'

test('damaged stored values become valid settings', () => {
  for (const bad of [
    null,
    7,
    'x',
    [],
    { graphics: 9, sound: 'yes', place: 'atlantis', time: 3, mode: {} },
  ]) {
    assert.deepEqual(toSettings(bad), {
      graphics: 'auto',
      sound: true,
      tilt: false,
      invert: false,
      swap: false,
    })
    assert.deepEqual(toSelection(bad), {
      place: 'jungfrau',
      aircraft: 'trainer',
      time: 'day',
      mode: 'free',
    })
  }
  assert.equal(toSettings({ graphics: 0 }).graphics, 0)
  assert.equal(toSelection({ place: 'lugano', aircraft: 'jet' }).place, 'lugano')
})

test('headings and times are formatted', () => {
  assert.equal(headingText(0), '000°')
  assert.equal(headingText(Math.PI * 2 - 0.0001), '000°')
  assert.equal(headingText(-Math.PI / 2), '270°')
  assert.equal(timeText(0), '0:00.0')
  assert.equal(timeText(59.99), '0:59.9')
  assert.equal(timeText(125.3), '2:05.3')
})

test('terrain warning spares a normal approach', () => {
  assert.equal(terrainAhead({ agl: 30, verticalSpeed: -3 }), false)
  assert.equal(terrainAhead({ agl: 100, verticalSpeed: -20 }), true)
  assert.equal(terrainAhead({ agl: 900, verticalSpeed: -20 }), false)
})

test('the stick stays in the unit circle and pulls its base along', () => {
  const v = stickVector(0, 120, 60)
  assert.deepEqual([v.x, v.y, v.pullX, v.pullY], [0, 1, 0, 60])
  assert.equal(stickVector(30, 0, 60).x, 0.5)
})

const finish = (job: Render) => {
  for (;;) {
    const r = job.next()
    if (r.done) return r.value
  }
}
const base = { rpm: 2400, blades: 2, cycles: 12, seed: 1 }
const loops: Record<string, () => Render> = {
  four: () => piston({ ...base, cylinders: 4, load: 0.1 }),
  six: () => piston({ ...base, cylinders: 6, load: 1 }),
  wind: () => noiseLoop(1, 90, 5000, 1, 0.3),
  buffet: () => noiseLoop(1, 17, 75, 2),
  fan: () => fan(1, 122, 22, 3),
}
const shots: Record<string, () => Render> = {
  chirp,
  thump,
  crash,
  splash,
  bell,
  motor: () => motor(0.5, 100),
}

for (const [name, make] of Object.entries({ ...loops, ...shots }))
  test(`sound ${name}: no clipping, no offset, no click`, () => {
    const x = finish(make())
    let peak = 0
    let sum = 0
    let step = 0
    for (let i = 0; i < x.length; i++) {
      assert.ok(Number.isFinite(x[i]))
      peak = Math.max(peak, Math.abs(x[i]))
      sum += x[i]
      if (i) step = Math.max(step, Math.abs(x[i] - x[i - 1]))
    }
    assert.ok(peak > 0.1 && peak <= 0.951, `peak ${peak}`)
    assert.ok(Math.abs(sum / x.length) < 1e-3)
    // The jump from the last to the first sample is no larger than jumps inside the loop.
    assert.ok(Math.abs(x[0] - x[x.length - 1]) <= step)
    if (name in shots) assert.ok(Math.abs(x[0]) < 0.01 && Math.abs(x[x.length - 1]) < 0.01)
  })
