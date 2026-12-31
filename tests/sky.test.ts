import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEG, length, type Vec3 } from '../src/core/math.ts'
import { Daylight, sunDirection } from '../src/render/sky.ts'

const sun = (hour: number) => sunDirection([0, 0, 0], hour)
const elevation = (hour: number) => Math.asin(sun(hour)[1]) / DEG
const day = new Daylight()
const light = (hour: number) => {
  day.update(sun(hour))
  const l = day.lighting
  return {
    ...l,
    sunColor: [...l.sunColor] as Vec3,
    skyUp: [...l.skyUp] as Vec3,
    skyDown: [...l.skyDown] as Vec3,
  }
}

test('sun follows the June sky over the Alps', () => {
  for (let h = 5; h <= 22; h += 0.5) assert.ok(Math.abs(length(sun(h)) - 1) < 1e-9)
  // Culmination 90 - 46.8 + 23.4 degrees shortly before half past one, due south (+z).
  assert.ok(Math.abs(elevation(13.48) - 66.6) < 0.2)
  assert.ok(sun(13.48)[2] > 0.39 && Math.abs(sun(13.48)[0]) < 0.01)
  assert.ok(sun(8)[0] > 0.7, 'east in the morning')
  assert.ok(sun(19)[0] < -0.7, 'west in the evening')
  // Geometric sunrise and sunset, without refraction.
  assert.ok(elevation(5.45) < 0 && elevation(5.75) > 0)
  assert.ok(elevation(21.2) > 0 && elevation(21.45) < 0)
})

test('noon light is bright and neutral, evening light warm and dimmer', () => {
  const noon = light(13)
  const evening = light(20.5)
  assert.ok(noon.sunColor.every((c) => c > 2.4 && c < 4))
  assert.ok(noon.sunColor[0] / noon.sunColor[2] < 1.3)
  assert.ok(evening.sunColor[0] / evening.sunColor[2] > 2)
  assert.ok(evening.sunColor[1] < noon.sunColor[1])
  assert.ok(noon.skyUp[2] > noon.skyUp[0] * 1.5, 'blue sky light')
  assert.equal(noon.daylight, 1)
})

test('lighting stays finite, non-negative and continuous all day', () => {
  let last = light(5)
  for (let h = 5.05; h <= 22; h += 0.05) {
    const l = light(h)
    for (const v of [l.exposure, l.daylight, ...l.sunColor, ...l.skyUp, ...l.skyDown])
      assert.ok(Number.isFinite(v) && v >= 0, `hour ${h}`)
    const ratio = l.exposure / last.exposure
    assert.ok(ratio > 0.6 && ratio < 1.65, `exposure jump at ${h}: ${ratio}`)
    last = l
  }
  assert.ok(light(22).exposure > light(13).exposure * 5)
  assert.ok(light(22).sunColor[0] < 0.01)
})
