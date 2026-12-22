import test from 'node:test'
import assert from 'node:assert/strict'
import { LiveWeather, observation, weatherURL } from '../src/world/live-weather.js'
import { lighting, weatherAt } from '../src/engine/weather.js'

const current = {
  time: '2026-12-13T12:15',
  temperature_2m: -2,
  cloud_cover: 92,
  relative_humidity_2m: 97,
  visibility: 3600,
  precipitation: 0.32,
  snowfall: 0.23,
  weather_code: 73,
  wind_speed_10m: 6,
  wind_direction_10m: 270,
  wind_gusts_10m: 13,
}
const report = { elevation: 585, current }
const manual = { weather: 1, wind: 2, hour: 12, quality: 1, baseShift: 200, cloudDepth: 1.3 }
test('Livewetter · Flugposition, Windrichtung und Szene', () => {
  const params = new URL(weatherURL(7.864, 46.679)).searchParams
  assert.equal(params.get('latitude'), '46.68')
  assert.equal(params.get('longitude'), '7.86')
  assert.equal(params.get('wind_speed_unit'), 'ms')
  assert.throws(() => observation({ ...report, current: { ...current, visibility: null } }))
  const live = observation(report)
  assert.equal(live.name, 'Schnee')
  assert.equal(live.axis[0], 1)
  assert.ok(Math.abs(live.axis[1]) < 1e-10)
  const settings = { ...manual, live, wind: live.wind, weather: live.weather }
  const sky = lighting(settings)
  const air = weatherAt(settings, [1, 2400, 35], 2)
  assert.equal(sky.visibility, 3600)
  assert.equal(sky.snow, 1)
  assert.equal(sky.cover, 0.92)
  assert.equal(air.rain, sky.rain)
  assert.equal(air.gust, 7 / 12)
  assert.equal(air.wind, 6)
})
test('Livewetter · nur auf Wunsch, Intervall, Bewegung, Ausfall und manuelle Rückkehr', async () => {
  const settings = { ...manual }
  let calls = 0
  const service = new LiveWeather(
    settings,
    () => {},
    async () => {
      calls++
      if (calls === 4) throw Error('offline')
      return Response.json(report)
    },
  )
  const at = (minute, lon = 8) => service.update(lon, 47, minute * 60000)
  await at(0)
  assert.equal(calls, 0)
  service.enable()
  await at(1)
  await at(1.5, 8.4)
  await at(15)
  assert.equal(calls, 1)
  await at(16)
  await at(17, 8.4)
  assert.equal(calls, 3)
  await at(32, 8.4)
  await at(36)
  assert.equal(calls, 4)
  assert.match(service.status, /Letzter Stand.*Schnee/)
  await at(37)
  assert.equal(calls, 5)
  settings.hour = 22
  service.disable()
  assert.deepEqual(settings, { ...manual, hour: 22 })
})
test('Livewetter · verspätete Antwort überschreibt keine manuellen Einstellungen', async () => {
  const settings = { ...manual }
  let release
  const service = new LiveWeather(
    settings,
    () => {},
    () =>
      new Promise((resolve) => {
        release = resolve
      }),
  )
  service.enable()
  const pending = service.update(8, 47, 1000)
  service.disable()
  release(Response.json(report))
  await pending
  assert.deepEqual(settings, manual)
})
