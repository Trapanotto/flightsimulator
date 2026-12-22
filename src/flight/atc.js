import { airports, weatherNames, pad } from './data.js'

/**
 * Synthetic Tower/Radio frequencies for all 9 Swiss airports in the simulator.
 * For simulation atmosphere only (not for real-world navigation).
 */
export const ATC_STATIONS = {
  LSZH: { name: 'Zürich', callsign: 'ZÜRICH TWR', freq: '118.100', rwy: '16' },
  LSZS: { name: 'Samedan', callsign: 'SAMEDAN INFO', freq: '135.325', rwy: '03' },
  LSMM: { name: 'Meiringen', callsign: 'MEIRINGEN TWR', freq: '122.100', rwy: '10' },
  LSGS: { name: 'Sion', callsign: 'SION TWR', freq: '118.275', rwy: '07' },
  LSZA: { name: 'Lugano', callsign: 'LUGANO TWR', freq: '119.250', rwy: '01' },
  LSZB: { name: 'Bern-Belp', callsign: 'BERN TWR', freq: '121.025', rwy: '14' },
  LSGG: { name: 'Genf', callsign: 'GENF TWR', freq: '118.700', rwy: '04' },
  LSZC: { name: 'Buochs', callsign: 'BUOCHS INFO', freq: '119.625', rwy: '06' },
  LSZR: { name: 'Altenrhein', callsign: 'ALTENRHEIN TWR', freq: '118.650', rwy: '10' },
}

const QNH_BY_WEATHER = [1024, 1020, 1015, 1008, 1013, 1002, 1009]
const M_TO_FT = 3.28083989501
const MS_TO_KT = 1.94384449244

/**
 * Build a synthetic ATIS readout for a Swiss airport based on current weather settings.
 * @param {string} code
 * @param {any} settings
 */
export function buildAtis(code, settings = {}) {
  const station = ATC_STATIONS[code] ?? ATC_STATIONS.LSZH
  const weatherIdx = Math.max(0, Math.min(weatherNames.length - 1, settings.weather ?? 0))
  const qnh = QNH_BY_WEATHER[weatherIdx] ?? 1013
  const axis = settings.live?.axis ?? [1, 0.17]
  const windMs = Math.abs(settings.wind ?? 0)
  const windKt = Math.round(windMs * MS_TO_KT)
  // Direction the wind blows FROM in degrees magnetic/true.
  const windRad = Math.atan2(-axis[0], axis[1])
  const windDir = windKt < 1 ? 0 : (Math.round(((windRad * 180) / Math.PI + 360) / 10) * 10) % 360
  const windText = windKt < 1 ? 'Wind ruhig' : `Wind ${pad(windDir)}° mit ${windKt} kt`
  const sky = weatherNames[weatherIdx]
  const text = `${station.name} ATIS · Piste ${station.rwy} · ${windText} · ${sky} · QNH ${qnh} hPa`
  return {
    code: code in ATC_STATIONS ? code : 'LSZH',
    freq: station.freq,
    station: station.callsign,
    qnh,
    windDir,
    windKt,
    sky,
    text,
  }
}

/**
 * Stateful synthetic ATC controller issuing German/Swiss tower clearances
 * across taxi, takeoff, airborne climb, approach, landing, go-around, and touchdown.
 */
export class AtcController {
  constructor() {
    /** @type {Array<{ time: number, freq: string, station: string, text: string, kind: string }>} */
    this.history = []
    /** @type {{ freq: string, station: string, text: string, until: number, kind: string } | null} */
    this.active = null
    this.phase = 'idle'
    this.lastEmitTime = -Infinity
    this.lastCode = 'LSZH'
    this.taxiCleared = false
    this.takeoffCleared = false
    this.approachCleared = false
    this.landingCleared = false
    this.wasLowApproach = false
  }

  reset() {
    this.history = []
    this.active = null
    this.phase = 'idle'
    this.lastEmitTime = -Infinity
    this.taxiCleared = false
    this.takeoffCleared = false
    this.approachCleared = false
    this.landingCleared = false
    this.wasLowApproach = false
  }

  /**
   * Resolve the closest airport code and horizontal distance (metres) to the aircraft.
   * @param {any} world
   * @param {any} f
   * @returns {{ code: string, distance: number }}
   */
  nearestStation(world, f) {
    if (world?.runway?.code && world.runway.code in ATC_STATIONS) {
      const rx = (f?.pos?.[0] ?? 0) - (world.runway.x ?? 0)
      const rz = (f?.pos?.[2] ?? 0) - (world.runway.z ?? 0)
      return { code: world.runway.code, distance: Math.hypot(rx, rz) }
    }
    const grid = world?.grid
    const pos = f?.pos ?? [0, 0, 0]
    let bestCode = 'LSZH'
    let bestDist = Infinity
    for (const [code, info] of Object.entries(airports)) {
      const lon = info[2]
      const lat = info[3]
      let dist = 120000
      if (grid?.pos) {
        const p = grid.pos(lon, lat, 0)
        dist = Math.hypot(pos[0] - p[0], pos[2] - p[2])
      }
      if (dist < bestDist) {
        bestDist = dist
        bestCode = code
      }
    }
    return { code: bestCode, distance: bestDist }
  }

  /**
   * @param {string} code
   * @param {string} text
   * @param {string} kind
   * @param {number} now
   * @param {number} [duration=7]
   */
  emit(code, text, kind, now, duration = 7) {
    const station = ATC_STATIONS[code] ?? ATC_STATIONS.LSZH
    const msg = {
      time: now,
      freq: station.freq,
      station: station.callsign,
      text,
      kind,
    }
    this.history.unshift(msg)
    if (this.history.length > 6) this.history.length = 6
    this.active = { ...msg, until: now + duration }
    this.lastEmitTime = now
    this.lastCode = code
    return msg
  }

  /**
   * Update automatic ATC phase transitions. Returns newly emitted message or `null`.
   * @param {any} f
   * @param {any} settings
   * @param {any} world
   * @param {number} [now]
   */
  update(f, settings = {}, world = null, now = f?.time ?? 0) {
    if (this.active && now >= this.active.until) this.active = null
    if (!f || f.crashed || settings.atc === false) return null
    if (f.systems && f.systems.master === false) return null

    const { code, distance } = this.nearestStation(world, f)
    const st = ATC_STATIONS[code] ?? ATC_STATIONS.LSZH
    const reg = f.spec?.reg ?? 'HB-SIM'
    const aglFt = Math.max(
      0,
      ((f.pos?.[1] ?? 0) - (f.ground ?? 0) - (f.spec?.clearance ?? 0)) * M_TO_FT,
    )
    const speed = f.speed ?? 0
    const vs = f.vs ?? 0

    if (f.onGround) {
      if (this.phase === 'approach' || this.phase === 'airborne') {
        this.phase = 'landed'
        this.approachCleared = false
        this.landingCleared = false
        this.wasLowApproach = false
        return this.emit(
          code,
          `${reg}, willkommen in ${st.name}. Piste nach Möglichkeit verlassen und zum Vorfeld rollen.`,
          'landed',
          now,
        )
      }
      if (!this.taxiCleared && speed > 1.2 && speed < 14) {
        this.taxiCleared = true
        this.phase = 'taxi'
        return this.emit(code, `${reg}, Rollen zu Piste ${st.rwy} freigegeben.`, 'taxi', now)
      }
      if (!this.takeoffCleared && speed >= 14 && (f.throttle ?? 0) > 0.45) {
        this.takeoffCleared = true
        this.phase = 'takeoff'
        const atis = buildAtis(code, settings)
        return this.emit(
          code,
          `${reg}, Startfreigabe Piste ${st.rwy}. QNH ${atis.qnh}, ${atis.windKt < 1 ? 'Wind ruhig' : `Wind ${pad(atis.windDir)}° ${atis.windKt} kt`}.`,
          'takeoff',
          now,
        )
      }
      return null
    }

    // Airborne phase transitions.
    if (
      this.phase === 'takeoff' ||
      this.phase === 'idle' ||
      this.phase === 'taxi' ||
      this.phase === 'landed'
    ) {
      if (aglFt > 700 && vs > 0.8 && now - this.lastEmitTime > 3) {
        this.phase = 'airborne'
        this.taxiCleared = false
        this.takeoffCleared = false
        return this.emit(
          code,
          `${reg}, Radarkontakt. Steigen nach eigenem Ermessen, guten Flug.`,
          'airborne',
          now,
        )
      }
    }

    // Go-around detected if climbing strongly out of a low approach.
    if (
      this.wasLowApproach &&
      aglFt < 800 &&
      vs > 2.2 &&
      (f.throttle ?? 0) > 0.7 &&
      now - this.lastEmitTime > 5
    ) {
      this.wasLowApproach = false
      this.landingCleared = false
      this.phase = 'airborne'
      return this.emit(
        code,
        `${reg}, Durchstarten bestätigt. Steigen und auf Platzrunde zurückkehren.`,
        'goaround',
        now,
      )
    }

    // Approach & landing clearance near destination airport.
    if (distance < 12000 && aglFt < 3500 && vs < -0.5) {
      if (!this.approachCleared) {
        this.approachCleared = true
        this.phase = 'approach'
        const atis = buildAtis(code, settings)
        return this.emit(
          code,
          `${reg}, Anflug Piste ${st.rwy} fortsetzen. QNH ${atis.qnh}, Wind ${atis.windKt < 1 ? 'ruhig' : `${pad(atis.windDir)}° ${atis.windKt} kt`}.`,
          'approach',
          now,
        )
      }
      if (!this.landingCleared && distance < 5200 && aglFt < 1400 && now - this.lastEmitTime > 4) {
        this.landingCleared = true
        this.wasLowApproach = true
        return this.emit(code, `${reg}, Landefreigabe Piste ${st.rwy}.`, 'landing', now)
      }
    }

    return null
  }

  /**
   * Manual pilot radio request (`F6`): returns current ATIS + situational clearance immediately.
   * @param {any} f
   * @param {any} settings
   * @param {any} world
   * @param {number} [now]
   */
  request(f, settings = {}, world = null, now = f?.time ?? 0) {
    if (!f || settings.atc === false) return null
    const { code } = this.nearestStation(world, f)
    const atis = buildAtis(code, settings)
    const st = ATC_STATIONS[code] ?? ATC_STATIONS.LSZH
    const reg = f.spec?.reg ?? 'HB-SIM'
    const cue = f.onGround
      ? `Rollen/Start Piste ${st.rwy} bereit.`
      : (f.vs ?? 0) < -0.5
        ? `Anflug Piste ${st.rwy} frei.`
        : `Verkehrsmeldung klar.`
    return this.emit(code, `${reg} · ${atis.text} · ${cue}`, 'atis', now, 9)
  }
}
