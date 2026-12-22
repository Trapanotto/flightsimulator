import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localGrid } from '../src/engine/math.js'
import { frontField, frontMotion, weatherAt } from '../src/engine/weather-front.js'
import { atlasCentre, atlasSize, atlasSpan } from '../src/engine/front-atlas.js'
import { valleyFloor } from '../src/engine/valley-floor.js'
import { lighting } from '../src/engine/weather.js'

const grid = localGrid(7.929, 46.714)
const weather = { hour: 7.15, weather: 6, quality: 1, wind: 3 }
function axis(a, b) {
  return [(a - 0.26 * b) / 1.0676, (b + 0.26 * a) / 1.0676]
}

test('Langstrecke · die Front wiederholt sich auf keiner Achse nach 36 km', () => {
  for (const [da, db] of [
    [36000, 0],
    [0, 36000],
    [36000, 36000],
  ]) {
    let count = 0,
      difference = 0
    for (let a = -145000; a <= 145000; a += 2351) {
      for (let b = -90000; b <= 90000; b += 1877) {
        const value = frontField(...axis(a, b)),
          comparison = frontField(...axis(a + da, b + db))
        difference += Math.abs(value.rain - comparison.rain)
        count++
      }
    }
    assert.ok(difference / count > 0.025)
  }
  for (let i = -8; i <= 8; i++) {
    const boundary = 44500 * (i + 0.5)
    for (let b = -70000; b <= 70000; b += 3023) {
      const left = frontField(...axis(boundary - 0.1, b)),
        right = frontField(...axis(boundary + 0.1, b))
      for (const key of ['cloud', 'rain', 'wet', 'fog'])
        assert.ok(Math.abs(left[key] - right[key]) < 0.002)
    }
  }
})

test('Wettertextur · durchgehende Abdeckung mit stabilen Pixelzentren auf 430 km', () => {
  let prior = null,
    count = 0
  const pixel = atlasSpan / atlasSize
  for (let m = -210000; m <= 220000; m += 485) {
    const pos = [m, 4291, 38540 * Math.sin(m * 0.000017)]
    const motion = frontMotion(weather, m / 160 + 1500)
    const origin = atlasCentre(pos, motion, prior)
    const x = pos[0] - motion[0],
      z = pos[2] - motion[1]
    const delta = Math.max(Math.abs(x + 0.26 * z - origin[0]), Math.abs(z - 0.26 * x - origin[1]))
    assert.ok(delta + 60000 <= atlasSpan / 2)
    if (origin !== prior && prior) {
      count++
      for (let k = 0; k < 2; k++) assert.ok(Number.isInteger((origin[k] - prior[k]) / (128 * pixel)))
    }
    prior = origin
  }
  assert.ok(count > 15 && count < 70, count)
})

test('Nebel · der gleiche Talgrund ist unabhängig von Startort und Flughöhe', () => {
  const alt = (lon, lat) => valleyFloor(grid, grid.pos(lon, lat, 5400))
  const other = localGrid(9.807, 46.468)
  assert.ok(Math.abs(alt(7.929, 46.714) - 564) < 4)
  assert.ok(alt(8.5467, 47.35482) < 460)
  assert.ok(alt(9.807, 46.468) > 1650)
  assert.ok(alt(8.9, 46) < 320)
  assert.ok(Math.abs(valleyFloor(other, [0, 30, 0]) - alt(9.807, 46.468)) < 0.001)
  const atStart = { ...weather, frontOffset: 0 }
  assert.ok(
    weatherAt(atStart, [0, 1750, 0], 0, other).fog >
      weatherAt(atStart, [0, 1750, 0], 0, grid).fog + 0.5,
  )
})

test('Dämmerung · Sonne bleibt beim Übergang zum Mond hinter dem richtigen Horizont', () => {
  const sky = (hour) => lighting({ ...weather, weather: 1, hour }).sunset
  assert.ok(sky(5.75)[0] > 0 && sky(20.25)[0] < 0)
  assert.ok(sky(5.75)[1] < 0 && sky(19.5)[1] > 0)
  assert.ok(sky(20)[3] > 0.96 && sky(14)[3] < 0.01)
  for (let h = 0; h <= 24; h += 0.1) assert.ok(sky(h).every(Number.isFinite))
})
