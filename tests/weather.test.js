import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lighting, valleyWeather } from '../src/engine/weather.js'

test('Talnebel richtet sich nach Tageszeit, Wind und lokalem Talniveau', () => {
  const fog = (hour, wind, altitude = 424) => valleyWeather(2, hour, altitude, 2480, wind).inversion
  assert.ok(fog(7, 1)[1] > 2 * fog(13, 1)[1])
  assert.ok(fog(7, 1)[1] > fog(7, 19)[1])
  assert.ok(Math.abs(fog(7, 1, 1707)[0] - fog(7, 1, 424)[0] - 1283) < 0.01)
})
test('Die tiefe Schicht bleibt unter der Hauptbasis, Klar deaktiviert Nebel und tiefe Schicht', () => {
  for (let weather = 0; weather <= 5; weather++)
    for (const baseShift of [-1900, -500, 0, 1100])
      for (const floor of [273, 424, 1707]) {
        const { fractus, inversion, cloudLayer } = lighting(
          { weather, hour: 7, quality: 1, wind: 8, baseShift },
          floor,
        )
        const [lo, hi, depth] = fractus
        assert.ok(lo < hi && hi < cloudLayer[0] && depth >= 0 && depth <= 1)
        if (!weather) {
          assert.equal(inversion[1], 0)
          assert.equal(depth, 0)
        }
      }
})
