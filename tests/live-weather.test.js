import test from 'node:test'
import assert from 'node:assert/strict'
import {
  LiveWeather,
  batchWeatherURL,
  blendLive,
  formatMetar,
  observation,
  weatherURL,
  windAtAltitude,
} from '../src/world/live-weather.js'
import { lighting, valleyWeather, weatherAt } from '../src/engine/weather.js'
import { density } from '../src/flight/performance.js'
import { seaLevelPressure } from '../src/flight/pressure.js'
import { buildAtis } from '../src/flight/atc.js'
import { localGrid } from '../src/engine/math.js'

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

test('Livewetter 2.0 · QNH, Taupunkt, 0°-Grenze, Icing, METAR und Höhenwind', () => {
  const full = {
    elevation: 424,
    current: {
      ...current,
      pressure_msl: 1004.2,
      cloud_cover_low: 80,
      cloud_cover_mid: 60,
      cloud_cover_high: 20,
      wind_speed_80m: 9.5,
      wind_direction_80m: 285,
    },
  }
  const obs = observation(full)
  assert.equal(obs.qnh, 1004)
  assert.ok(obs.dewPoint <= obs.temperature && obs.dewPoint > -5)
  assert.equal(obs.freezingLevelM, 424)
  assert.equal(obs.icingRisk, 'moderate')
  assert.equal(obs.layers.low, 0.8)
  assert.equal(obs.wind80, 9.5)
  assert.equal(obs.localHour, 12.25)

  const metar = formatMetar('LSZH', obs)
  assert.match(metar, /^LSZH 131115Z 27012G\d\dKT 3600 SN OVC\d{3} M02\/M02 Q1004$/)
  const summerObs = observation({
    elevation: 424,
    current: { ...full.current, time: '2026-07-15T14:30' },
  })
  assert.equal(summerObs.utcTime, '151230')
  assert.match(formatMetar('LSZH', summerObs), /^LSZH 151230Z /)

  // Altitude wind shear blends surface -> 80m -> aloft veering.
  const low = windAtAltitude(obs, 424)
  const mid = windAtAltitude(obs, 574)
  const high = windAtAltitude(obs, 2924)
  assert.ok(Math.abs(low.speed - 6) < 1e-6)
  assert.ok(Math.abs(mid.speed - 9.5) < 1e-6)
  assert.ok(high.speed > mid.speed)

  // Real QNH flows into seaLevelPressure and ATIS.
  assert.equal(seaLevelPressure(3, obs), 1004)
  const atis = buildAtis('LSZH', { weather: 3, wind: 6, live: obs })
  assert.equal(atis.qnh, 1004)
  assert.match(atis.text, /QNH 1004 hPa/)

  // Grid-enabled weatherAt applies altitude wind & freezing-level snow.
  const grid = localGrid(8.53, 47.47)
  const rainObs = observation({
    elevation: 424,
    current: { ...full.current, temperature_2m: 6, snowfall: 0, weather_code: 61 },
  })
  const aloft = weatherAt({ weather: 3, wind: 6, live: rainObs }, [0, 2200, 0], 0, grid)
  assert.ok(aloft.wind > 9)
  assert.equal(aloft.snow, true)
  assert.ok(Array.isArray(aloft.axis) && aloft.axis.length === 2)
})

test('Livewetter 2.0 · weiches Überblenden, Batch-URL, 9-Platz-Cache und Uhrzeitsync', async () => {
  const from = observation({
    elevation: 424,
    current: { ...current, wind_direction_10m: 350, pressure_msl: 1008 },
  })
  const to = observation({
    elevation: 424,
    current: { ...current, wind_direction_10m: 10, wind_speed_10m: 10, pressure_msl: 1020 },
  })
  const mid = blendLive(from, to, 0.5)
  assert.ok(
    mid.direction < 5 || mid.direction > 355,
    `shortest arc should pass through 0°, got ${mid.direction}`,
  )
  assert.equal(mid.qnh, 1014)
  assert.ok(Math.abs(mid.wind - 8) < 0.05)
  assert.equal(mid.blending, true)
  assert.ok(mid.layers && Number.isFinite(mid.wind80) && Number.isFinite(mid.dir80))

  const url = batchWeatherURL([
    [8.53, 47.47],
    [9.88, 46.53],
  ])
  assert.match(url, /latitude=47\.47%2C46\.53/)
  assert.match(url, /pressure_msl/)

  const settings = { ...manual }
  let calls = 0
  const service = new LiveWeather(
    settings,
    () => {},
    async (reqUrl) => {
      calls++
      if (reqUrl.includes('47.47%2C46.53')) return Response.json([report, report])
      return Response.json(
        calls === 1
          ? { elevation: 424, current: { ...current, pressure_msl: 1008 } }
          : { elevation: 424, current: { ...current, pressure_msl: 1020, wind_speed_10m: 10 } },
      )
    },
  )
  service.enable()
  await service.update(8.5, 47.4, 1000)
  assert.equal(settings.live.qnh, 1008)
  assert.equal(service.syncClock(), true)
  assert.equal(settings.hour, 12.25)

  // Refresh starts a smooth 12 s transition.
  await service.refresh(8.5, 47.4, 2000)
  assert.ok(service.transition)
  service.tick(8000)
  assert.equal(settings.live.qnh, 1014)
  service.tick(15000)
  assert.equal(settings.live.qnh, 1020)
  assert.equal(service.transition, null)

  // 9-airport batch cache avoids redundant requests within 5 minutes.
  const map = { LSZH: ['Zürich', '16', 8.53, 47.47], LSZS: ['Samedan', '03', 9.88, 46.53] }
  const first = await service.loadSwissAirports(map, 20000)
  const beforeCalls = calls
  const second = await service.loadSwissAirports(map, 60000)
  assert.equal(first.length, 2)
  assert.equal(second.length, 2)
  assert.equal(calls, beforeCalls)
  assert.match(first[0].metar, /^LSZH /)
})

test('Livewetter 2.0 · Dichtehöhe (Hot & High), Taupunkt-Talnebel und 3-Schicht-Wolkenhöhe', () => {
  const isa = density(1707)
  const hotAndHigh = density(1707, { temperature: 28, elevation: 1707, qnh: 995 })
  const coldHighQnh = density(1707, { temperature: -12, elevation: 1707, qnh: 1030 })
  assert.ok(hotAndHigh < isa * 0.92, `expected thinner air: ${hotAndHigh} vs ${isa}`)
  assert.ok(coldHighQnh > isa * 1.05, `expected denser air: ${coldHighQnh} vs ${isa}`)

  const humid = valleyWeather(1, 6.6, 500, 1200, 1, {
    temperature: 8,
    dewPoint: 7.8,
    rain: 0,
    cover: 0.2,
    layers: { low: 0.65, mid: 0.1, high: 0 },
  })
  const dry = valleyWeather(1, 6.6, 500, 1200, 1, {
    temperature: 18,
    dewPoint: 2,
    rain: 0,
    cover: 0.1,
    layers: { low: 0.05, mid: 0, high: 0 },
  })
  assert.ok(humid.inversion[1] > dry.inversion[1] * 2)

  const shallow = lighting({
    ...manual,
    live: {
      ...observation(report),
      layers: { low: 0.8, mid: 0.1, high: 0 },
    },
  })
  const deep = lighting({
    ...manual,
    live: {
      ...observation(report),
      layers: { low: 0.8, mid: 0.9, high: 0.95 },
    },
  })
  assert.ok(deep.cloudLayer[1] > shallow.cloudLayer[1])
})
