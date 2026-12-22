import { clamp, RAD } from '../engine/math.js'

const fields = [
  'temperature_2m',
  'relative_humidity_2m',
  'weather_code',
  'cloud_cover',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
  'precipitation',
  'snowfall',
  'visibility',
]
const minute = 60000
export function weatherURL(lon, lat) {
  const params = new URLSearchParams({
    latitude: lat.toFixed(2),
    longitude: lon.toFixed(2),
    current: fields.join(','),
    wind_speed_unit: 'ms',
    timezone: 'Europe/Zurich',
    forecast_days: '1',
  })
  return 'https://api.open-meteo.com/v1/forecast?' + params
}
export function observation({ current: c, elevation }) {
  if (
    !c ||
    !Number.isFinite(elevation) ||
    !fields.every((k) => Number.isFinite(c[k])) ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(c.time)
  )
    throw Error('Unvollständige Wetterdaten')
  const code = c.weather_code,
    thunder = code >= 95,
    snow = c.snowfall > 0 || (code >= 71 && code <= 77) || code === 85 || code === 86
  const wet = c.precipitation > 0 || code >= 51,
    fog = code === 45 || code === 48
  const cover = clamp(c.cloud_cover / 100)
  const weather = thunder ? 5 : wet ? 3 : fog || cover >= 0.6 ? 2 : cover > 0.08 ? 1 : 0
  const name = thunder
    ? 'Gewitter'
    : snow
      ? 'Schnee'
      : wet
        ? 'Regen'
        : fog
          ? 'Nebel'
          : ['Klar', 'Heiter', 'Bewölkt'][weather]
  const speed = clamp(c.wind_speed_10m, 0, 80),
    angle = c.wind_direction_10m * RAD
  // Meteorological bearings indicate the source. The simulator uses x east, z south.
  const axis = [-Math.sin(angle), Math.cos(angle)]
  return {
    name,
    weather,
    cover,
    snow,
    wind: speed,
    axis,
    direction: c.wind_direction_10m,
    gust: clamp((c.wind_gusts_10m - speed) / 12),
    temperature: c.temperature_2m,
    elevation,
    rain: wet ? clamp(0.18 + Math.sqrt(Math.max(0, c.precipitation)) * 0.68, 0.2, 1) : 0,
    visibility: clamp(c.visibility, 300, 70000),
    // Estimate the condensation level above the model's ground, never the aircraft.
    base: Math.max(500, elevation + clamp((100 - c.relative_humidity_2m) * 25, 120, 3600)),
    time: c.time.slice(11, 16),
  }
}
export class LiveWeather {
  constructor(settings, changed, send = (url, options) => fetch(url, options)) {
    this.settings = settings
    this.changed = changed
    this.send = send
    this.active = false
  }
  enable() {
    if (this.active) return
    const { weather, wind, baseShift, cloudDepth } = this.settings
    this.manual = { weather, wind, baseShift, cloudDepth }
    this.active = true
    this.last = 0
    this.next = 0
    this.failed = false
    this.position = null
  }
  disable() {
    if (!this.active) return
    this.active = false
    this.controller?.abort()
    this.controller = null
    Object.assign(this.settings, this.manual)
    delete this.settings.live
  }
  update(lon, lat, now = Date.now()) {
    if (!this.active || this.controller || now < this.next) return
    if (this.position) {
      const [x, y] = this.position
      if (now - this.last < 15 * minute && Math.hypot((lon - x) * 76000, (lat - y) * 111150) < 15000)
        return
    }
    return this.load(lon, lat, now)
  }
  async load(lon, lat, now) {
    const controller = (this.controller = new AbortController())
    this.changed()
    try {
      const response = await this.send(weatherURL(lon, lat), {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8500)]),
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      })
      if (!response.ok) throw Error('Wetterdienst ' + response.status)
      const live = observation(await response.json())
      if (controller.signal.aborted) return
      this.position = [lon, lat]
      this.last = now
      this.next = now + minute
      this.failed = false
      Object.assign(this.settings, {
        live,
        weather: live.weather,
        wind: live.wind,
        baseShift: 0,
        cloudDepth: 1,
      })
    } catch {
      if (controller.signal.aborted) return
      this.failed = true
      this.position = null
      this.next = now + 5 * minute
    } finally {
      if (this.controller === controller) {
        this.controller = null
        this.changed()
      }
    }
  }
  get status() {
    const live = this.settings.live
    if (!live)
      return this.failed ? 'Dienst nicht erreichbar · manuelles Wetter' : 'Wetter wird geladen …'
    return (
      (this.failed ? 'Letzter Stand · ' : '') +
      live.time +
      ' Uhr · ' +
      live.name +
      ' · ' +
      Math.round(live.temperature) +
      ' °C · ' +
      Math.round(live.direction) +
      '° / ' +
      Math.round(live.wind * 1.944) +
      ' kt'
    )
  }
}
