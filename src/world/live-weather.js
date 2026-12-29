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
const extraFields = [
  'pressure_msl',
  'cloud_cover_low',
  'cloud_cover_mid',
  'cloud_cover_high',
  'wind_speed_80m',
  'wind_direction_80m',
]
const allFields = [...fields, ...extraFields].join(',')
const minute = 60000
const MS_TO_KT = 1.94384449244

export function weatherURL(lon, lat) {
  const params = new URLSearchParams({
    latitude: lat.toFixed(2),
    longitude: lon.toFixed(2),
    current: allFields,
    wind_speed_unit: 'ms',
    timezone: 'Europe/Zurich',
    forecast_days: '1',
  })
  return 'https://api.open-meteo.com/v1/forecast?' + params
}

/**
 * Build a single Open-Meteo multi-location URL for multiple Swiss airports.
 * @param {Array<[number, number]>} coords `[lon, lat]` pairs
 */
export function batchWeatherURL(coords) {
  const lats = coords.map(([, lat]) => lat.toFixed(2)).join(',')
  const lons = coords.map(([lon]) => lon.toFixed(2)).join(',')
  const params = new URLSearchParams({
    latitude: lats,
    longitude: lons,
    current: allFields,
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
  const humidity = clamp(c.relative_humidity_2m, 1, 100)
  const T = c.temperature_2m
  const a = 17.625,
    b = 243.04
  const gamma = Math.log(humidity / 100) + (a * T) / (b + T)
  const dewPoint = Math.round(((b * gamma) / (a - gamma)) * 10) / 10
  const qnh = Number.isFinite(c.pressure_msl) ? Math.round(clamp(c.pressure_msl, 940, 1060)) : null
  const freezingLevelM = Math.round(elevation + Math.max(0, T) / 0.0065)
  const pressAltFt = elevation * 3.28084 + (1013.25 - (qnh ?? 1013.25)) * 27
  const isaTemp = 15 - (elevation / 1000) * 6.5
  const densityAltitudeFt = Math.round(pressAltFt + 120 * (T - isaTemp))
  const icingRisk =
    wet && T <= 1 && T >= -10
      ? 'moderate'
      : (wet || cover >= 0.6) && T <= 2 && T >= -15
        ? 'light'
        : 'none'
  const layers = {
    low: Number.isFinite(c.cloud_cover_low) ? clamp(c.cloud_cover_low / 100) : cover,
    mid: Number.isFinite(c.cloud_cover_mid) ? clamp(c.cloud_cover_mid / 100) : cover * 0.6,
    high: Number.isFinite(c.cloud_cover_high) ? clamp(c.cloud_cover_high / 100) : cover * 0.3,
  }
  const wind80 = Number.isFinite(c.wind_speed_80m) ? clamp(c.wind_speed_80m, 0, 95) : speed
  const dir80 = Number.isFinite(c.wind_direction_80m) ? c.wind_direction_80m : c.wind_direction_10m
  const time = c.time.slice(11, 16)
  const hh = Number(time.slice(0, 2))
  const mm = Number(time.slice(3, 5))
  const localHour = Number.isFinite(hh) && Number.isFinite(mm) ? hh + mm / 60 : 12
  return {
    name,
    weather,
    cover,
    snow,
    wind: speed,
    axis,
    direction: c.wind_direction_10m,
    gust: clamp((c.wind_gusts_10m - speed) / 12),
    temperature: T,
    humidity,
    dewPoint,
    qnh,
    freezingLevelM,
    densityAltitudeFt,
    icingRisk,
    layers,
    wind80,
    dir80,
    elevation,
    rain: wet ? clamp(0.18 + Math.sqrt(Math.max(0, c.precipitation)) * 0.68, 0.2, 1) : 0,
    visibility: clamp(c.visibility, 300, 70000),
    // Estimate the condensation level above the model's ground, never the aircraft.
    base: Math.max(500, elevation + clamp((100 - c.relative_humidity_2m) * 25, 120, 3600)),
    time,
    localHour,
  }
}

function fmtMetarTemp(t) {
  const n = Math.round(t)
  const abs = String(Math.abs(n)).padStart(2, '0')
  return n < 0 ? 'M' + abs : abs
}

/**
 * Format a simulated Swiss-style METAR line from a live weather observation.
 * @param {string} code
 * @param {any} live
 */
export function formatMetar(code, live) {
  const station = (code || 'LSZH').toUpperCase().slice(0, 4)
  const timeTok = String(live?.time ?? '12:00').replace(':', '') + 'Z'
  const windKt = Math.round((live?.wind ?? 0) * MS_TO_KT)
  const gustKt = Math.round(((live?.wind ?? 0) + (live?.gust ?? 0) * 12) * MS_TO_KT)
  let windTok = '00000KT'
  if (windKt >= 1) {
    const dir = (Math.round((live?.direction ?? 0) / 10) * 10) % 360 || 360
    const gustPart = gustKt >= windKt + 5 ? 'G' + String(gustKt).padStart(2, '0') : ''
    windTok = `${String(dir).padStart(3, '0')}${String(windKt).padStart(2, '0')}${gustPart}KT`
  }
  const vis = live?.visibility ?? 10000
  const visTok = vis >= 9999 ? '9999' : String(Math.round(vis / 100) * 100).padStart(4, '0')
  const wxTok =
    live?.weather === 5
      ? 'TSRA'
      : live?.snow
        ? 'SN'
        : (live?.rain ?? 0) > 0
          ? 'RA'
          : vis < 1000
            ? 'FG'
            : ''
  const cover = live?.cover ?? 0
  const baseFt = Math.max(100, ((live?.base ?? 1000) - (live?.elevation ?? 0)) * 3.28084)
  const baseH = String(Math.max(1, Math.round(baseFt / 100))).padStart(3, '0')
  const skyTok =
    cover < 0.08
      ? 'SKC'
      : (cover < 0.25 ? 'FEW' : cover < 0.5 ? 'SCT' : cover < 0.88 ? 'BKN' : 'OVC') + baseH
  const tempTok = `${fmtMetarTemp(live?.temperature ?? 15)}/${fmtMetarTemp(live?.dewPoint ?? live?.temperature ?? 10)}`
  const qnhTok = 'Q' + String(live?.qnh ?? 1013).padStart(4, '0')
  return [station, timeTok, windTok, visTok, wxTok, skyTok, tempTok, qnhTok].filter(Boolean).join(' ')
}

/**
 * Compute altitude-adjusted wind with 80 m blend and gentle Ekman veering aloft.
 * @param {any} live
 * @param {number} altitudeM
 */
export function windAtAltitude(live, altitudeM) {
  const s0 = live?.wind ?? 0
  const d0 = live?.direction ?? 0
  const agl = Math.max(0, altitudeM - (live?.elevation ?? 0))
  const s80 = live?.wind80 ?? s0
  const d80 = live?.dir80 ?? d0
  const lowT = clamp(agl / 150, 0, 1)
  const dDelta = ((d80 - d0 + 540) % 360) - 180
  let speed = s0 + (s80 - s0) * lowT
  let direction = (d0 + dDelta * lowT + 360) % 360
  if (agl > 150) {
    const aloftT = clamp((agl - 150) / 2350, 0, 1)
    speed = clamp(speed * (1 + 0.42 * aloftT), 0, 85)
    direction = (direction + 14 * aloftT + 360) % 360
  }
  const rad = direction * RAD
  return { speed, direction, axis: [-Math.sin(rad), Math.cos(rad)] }
}

/**
 * Smoothly interpolate between two live observations using smoothstep and shortest-arc wind bearing.
 * @param {any} from
 * @param {any} to
 * @param {number} t
 */
export function blendLive(from, to, t) {
  const u = clamp(t, 0, 1)
  const s = u * u * (3 - 2 * u)
  const lerp = (a, b) => a + (b - a) * s
  const dDelta = (((to.direction ?? 0) - (from.direction ?? 0) + 540) % 360) - 180
  const direction = ((from.direction ?? 0) + dDelta * s + 360) % 360
  const rad = direction * RAD
  const pick = s >= 0.5 ? to : from
  const qnh =
    Number.isFinite(from.qnh) && Number.isFinite(to.qnh)
      ? Math.round(lerp(from.qnh, to.qnh))
      : (to.qnh ?? from.qnh ?? null)
  return {
    ...pick,
    cover: lerp(from.cover ?? 0, to.cover ?? 0),
    wind: lerp(from.wind ?? 0, to.wind ?? 0),
    gust: lerp(from.gust ?? 0, to.gust ?? 0),
    rain: lerp(from.rain ?? 0, to.rain ?? 0),
    visibility: lerp(from.visibility ?? 10000, to.visibility ?? 10000),
    base: lerp(from.base ?? 1500, to.base ?? 1500),
    temperature: lerp(from.temperature ?? 15, to.temperature ?? 15),
    dewPoint: lerp(from.dewPoint ?? 10, to.dewPoint ?? 10),
    freezingLevelM: Math.round(lerp(from.freezingLevelM ?? 2000, to.freezingLevelM ?? 2000)),
    densityAltitudeFt: Math.round(lerp(from.densityAltitudeFt ?? 1500, to.densityAltitudeFt ?? 1500)),
    qnh,
    direction,
    axis: [-Math.sin(rad), Math.cos(rad)],
  }
}

export class LiveWeather {
  /**
   * @param {any} settings
   * @param {() => void} changed
   * @param {(url: string, options?: any) => Promise<Response>} [send]
   */
  constructor(settings, changed, send = (url, options) => fetch(url, options)) {
    this.settings = settings
    this.changed = changed
    this.send = send
    this.active = false
    /** @type {any} */
    this.manual = null
    /** @type {AbortController | null} */
    this.controller = null
    this.last = 0
    this.next = 0
    this.failed = false
    /** @type {[number, number] | null} */
    this.position = null
    /** @type {{ from: any, to: any, start: number, duration: number } | null} */
    this.transition = null
    /** @type {{ time: number, items: any[] } | null} */
    this.swissCache = null
    this.swissLoading = false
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
    this.transition = null
  }
  disable() {
    if (!this.active) return
    this.active = false
    this.controller?.abort()
    this.controller = null
    this.transition = null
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
  refresh(lon, lat, now = Date.now()) {
    if (!this.active || this.controller) return
    this.next = 0
    return this.load(lon, lat, now)
  }
  tick(now = Date.now()) {
    if (!this.active || !this.transition) return
    const { from, to, start, duration } = this.transition
    const t = (now - start) / duration
    if (t >= 1) {
      this.settings.live = to
      this.settings.wind = to.wind
      this.settings.weather = to.weather
      this.transition = null
      return
    }
    const blended = blendLive(from, to, t)
    this.settings.live = blended
    this.settings.wind = blended.wind
  }
  syncClock() {
    const h = this.settings.live?.localHour
    if (!Number.isFinite(h)) return false
    this.settings.hour = Math.round(h * 4) / 4
    this.changed()
    return true
  }
  async loadSwissAirports(airportsMap, now = Date.now()) {
    if (this.swissCache && now - this.swissCache.time < 5 * minute) {
      return this.swissCache.items
    }
    const entries = Object.entries(airportsMap)
    /** @type {Array<[number, number]>} */
    const coords = entries.map(([, a]) => [a[2], a[3]])
    this.swissLoading = true
    try {
      const response = await this.send(batchWeatherURL(coords), {
        signal: AbortSignal.timeout(8500),
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
      })
      if (!response.ok) throw Error('Wetterdienst ' + response.status)
      const json = await response.json()
      const list = Array.isArray(json) ? json : [json]
      const items = []
      for (let i = 0; i < entries.length && i < list.length; i++) {
        const entry = entries[i]
        if (!entry) continue
        const [code, info] = entry
        const obs = observation(list[i])
        items.push({
          ...obs,
          weatherName: obs.name,
          code,
          name: info[0],
          rwy: info[1],
          metar: formatMetar(code, obs),
        })
      }
      this.swissCache = { time: now, items }
      return items
    } finally {
      this.swissLoading = false
    }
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
      const prev = this.settings.live
      if (prev) {
        this.transition = { from: prev, to: live, start: now, duration: 12000 }
        Object.assign(this.settings, {
          weather: live.weather,
          baseShift: 0,
          cloudDepth: 1,
        })
      } else {
        this.transition = null
        Object.assign(this.settings, {
          live,
          weather: live.weather,
          wind: live.wind,
          baseShift: 0,
          cloudDepth: 1,
        })
      }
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
      ' kt' +
      (live.qnh ? ' · QNH ' + live.qnh : '')
    )
  }
}
