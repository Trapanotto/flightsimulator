import { airports, weatherNames, pad } from './data.js'
import { seaLevelPressure } from './pressure.js'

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

const M_TO_FT = 3.28083989501
const MS_TO_KT = 1.94384449244

/**
 * Compute headwind and crosswind components relative to a runway heading.
 * Consistent with `flight.js` and `buildAtis` where `windX = wind * axis[0]`,
 * `windZ = wind * axis[1]` represent the wind velocity vector (blowing TO).
 * @param {number} rwyHeadingDeg
 * @param {any} settings
 * @returns {{ headwindKt: number, crosswindKt: number, side: '' | 'rechts' | 'links' }}
 */
export function runwayWindComponent(rwyHeadingDeg, settings = {}) {
  const rad = (rwyHeadingDeg * Math.PI) / 180
  const axis = settings.live?.axis ?? [1, 0.17]
  const wind = Number(settings.wind ?? 0)
  const windX = wind * axis[0]
  const windZ = wind * axis[1]
  // Runway forward unit vector (sin, -cos) and right unit vector (cos, sin).
  const headwind = -(windX * Math.sin(rad) + windZ * -Math.cos(rad)) * MS_TO_KT
  const crosswind = -(windX * Math.cos(rad) + windZ * Math.sin(rad)) * MS_TO_KT
  const crosswindKt = Math.round(Math.abs(crosswind))
  return {
    headwindKt: Math.round(headwind),
    crosswindKt,
    side: crosswindKt < 1 ? '' : crosswind > 0 ? 'rechts' : 'links',
  }
}

/**
 * Find the closest airborne traffic target within advisory range and vertical window.
 * @param {any} f
 * @param {any[]} targets
 * @param {number} [maxDistM=6500]
 * @param {number} [maxVertFt=1500]
 * @returns {{ id: string, name: string, clock: number, distNm: number, relFt: number, relText: string } | null}
 */
export function findTrafficAdvisory(f, targets, maxDistM = 6500, maxVertFt = 1500) {
  if (!f?.pos || !Array.isArray(targets) || targets.length === 0) return null
  /** @type {{ t: any, dx: number, dz: number, dist: number, relFt: number } | null} */
  let best = null
  let bestDist = Infinity
  for (const t of targets) {
    if (!t?.pos || t.pos.length < 3) continue
    const dx = t.pos[0] - f.pos[0]
    const dz = t.pos[2] - f.pos[2]
    const dist = Math.hypot(dx, dz)
    if (dist < 50 || dist > maxDistM) continue
    const relFt = Math.round((t.pos[1] - f.pos[1]) * M_TO_FT)
    if (Math.abs(relFt) > maxVertFt) continue
    if (dist < bestDist) {
      bestDist = dist
      best = { t, dx, dz, dist, relFt }
    }
  }
  if (!best) return null
  const bearing = Math.atan2(best.dx, -best.dz)
  const relRad = bearing - (f.heading ?? 0)
  const relDeg = ((((relRad * 180) / Math.PI) % 360) + 360) % 360
  const clock = Math.round(relDeg / 30) % 12 || 12
  const distNm = Math.max(0.1, Math.round((best.dist / 1852) * 10) / 10)
  const relText =
    Math.abs(best.relFt) < 150
      ? 'gleiche Höhe'
      : `${Math.round(Math.abs(best.relFt) / 100) * 100} ft ${best.relFt > 0 ? 'höher' : 'tiefer'}`
  return {
    id: best.t.id ?? 'traffic',
    name: best.t.spec?.name ?? '',
    clock,
    distNm,
    relFt: best.relFt,
    relText,
  }
}

/**
 * Build a synthetic ATIS readout for a Swiss airport based on current weather settings.
 * @param {string} code
 * @param {any} settings
 */
export function buildAtis(code, settings = {}) {
  const station = ATC_STATIONS[code] ?? ATC_STATIONS.LSZH
  const weatherIdx = Math.max(0, Math.min(weatherNames.length - 1, settings.weather ?? 0))
  const qnh = seaLevelPressure(weatherIdx, settings.live)
  const axis = settings.live?.axis ?? [1, 0.17]
  const windMs = Math.abs(settings.wind ?? 0)
  const windKt = Math.round(windMs * MS_TO_KT)
  // Direction the wind blows FROM in degrees magnetic/true.
  const windRad = Math.atan2(-axis[0], axis[1])
  const windDir = windKt < 1 ? 0 : (Math.round(((windRad * 180) / Math.PI + 360) / 10) * 10) % 360
  const windText = windKt < 1 ? 'Wind ruhig' : `Wind ${pad(windDir)}° mit ${windKt} kt`
  const sky = weatherNames[weatherIdx]
  const livePart = settings.live
    ? ` · Sicht ${(settings.live.visibility / 1000).toFixed(1)} km · ${Math.round(settings.live.temperature)}°C`
    : ''
  const text = `${station.name} ATIS · Piste ${station.rwy} · ${windText} · ${sky}${livePart} · QNH ${qnh} hPa`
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
    this.lastTrafficAdvisoryTime = -Infinity
    this.lastTrafficId = null
    this.holdIssued = false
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
    this.lastTrafficAdvisoryTime = -Infinity
    this.lastTrafficId = null
    this.holdIssued = false
  }

  /**
   * Look up static station metadata by ICAO code (falls back to LSZH).
   * @param {string} code
   */
  station(code) {
    return ATC_STATIONS[code] ?? ATC_STATIONS.LSZH
  }
  /**
   * Resolve the closest airport code and horizontal distance (metres) to the aircraft.
   * @param {any} world
   * @param {any} f
   * @returns {{ code: string, distance: number }}
   */
  nearestStation(world, f) {
    const pos = f?.pos ?? [0, 0, 0]
    let bestCode = 'LSZH'
    let bestDist = Infinity
    if (world?.runway?.code && world.runway.code in ATC_STATIONS) {
      bestCode = world.runway.code
      bestDist = Math.hypot(pos[0] - (world.runway.x ?? 0), pos[2] - (world.runway.z ?? 0))
    }
    const grid = world?.grid
    if (grid?.pos) {
      for (const [code, info] of Object.entries(airports)) {
        if (!(code in ATC_STATIONS)) continue
        const p = grid.pos(info[2], info[3], 0)
        const dist = Math.hypot(pos[0] - p[0], pos[2] - p[2])
        if (dist < bestDist - 1) {
          bestDist = dist
          bestCode = code
        }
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
   * @param {any} [trafficContext=null]
   */
  update(f, settings = {}, world = null, now = f?.time ?? 0, trafficContext = null) {
    if (this.active && now >= this.active.until) this.active = null
    if (!f || f.crashed || settings.atc === false) return null
    if (f.systems && (f.systems.master === false || f.systems.avionics === false)) return null

    const { code, distance } = this.nearestStation(world, f)
    const st = ATC_STATIONS[code] ?? ATC_STATIONS.LSZH
    const reg = f.spec?.reg ?? 'HB-SIM'
    const aglFt = Math.max(
      0,
      ((f.pos?.[1] ?? 0) - (f.ground ?? 0) - (f.spec?.clearance ?? 0)) * M_TO_FT,
    )
    const speed = f.speed ?? 0
    const vs = f.vs ?? 0
    const runwayBusy = Boolean(
      trafficContext?.runwayBusy ||
      trafficContext?.fieldTraffic?.reserved ||
      trafficContext?.fieldTraffic?.crossing,
    )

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
      if (!runwayBusy) this.holdIssued = false
      if (runwayBusy && !this.takeoffCleared && speed > 1.2) {
        if (!this.holdIssued) {
          this.holdIssued = true
          return this.emit(
            code,
            `${reg}, vor Piste ${st.rwy} warten — Piste durch Verkehr belegt.`,
            'hold',
            now,
          )
        }
        return null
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
        const rw = runwayWindComponent(Number(airports[code]?.[4] ?? Number(st.rwy) * 10), settings)
        const xwind = rw.crosswindKt >= 4 ? `, Seitenwind ${rw.crosswindKt} kt von ${rw.side}` : ''
        return this.emit(
          code,
          `${reg}, Anflug Piste ${st.rwy} fortsetzen. QNH ${atis.qnh}, Wind ${atis.windKt < 1 ? 'ruhig' : `${pad(atis.windDir)}° ${atis.windKt} kt`}${xwind}.`,
          'approach',
          now,
        )
      }
      if (!this.landingCleared && distance < 5200 && aglFt < 1400 && now - this.lastEmitTime > 4) {
        if (runwayBusy) {
          return this.emit(
            code,
            `${reg}, Piste ${st.rwy} belegt — Anflug abbrechen und durchstarten.`,
            'goaround',
            now,
          )
        }
        this.landingCleared = true
        this.wasLowApproach = true
        return this.emit(code, `${reg}, Landefreigabe Piste ${st.rwy}.`, 'landing', now)
      }
    }

    // Airborne proximity traffic advisory with cooldown to avoid radio chatter spam.
    if (
      aglFt > 250 &&
      trafficContext?.targets?.length &&
      now - this.lastTrafficAdvisoryTime > 25 &&
      now - this.lastEmitTime > 5
    ) {
      const adv = findTrafficAdvisory(f, trafficContext.targets)
      if (adv && (adv.id !== this.lastTrafficId || now - this.lastTrafficAdvisoryTime > 45)) {
        this.lastTrafficAdvisoryTime = now
        this.lastTrafficId = adv.id
        return this.emit(
          code,
          `${reg}, Verkehr auf ${adv.clock} Uhr, ${adv.distNm.toFixed(1)} NM, ${adv.relText}${adv.name ? ` (${adv.name})` : ''}.`,
          'traffic',
          now,
        )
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
   * @param {any} [trafficContext=null]
   */
  request(f, settings = {}, world = null, now = f?.time ?? 0, trafficContext = null) {
    if (!f || settings.atc === false) return null
    if (f.systems && (f.systems.master === false || f.systems.avionics === false)) return null
    const { code } = this.nearestStation(world, f)
    const atis = buildAtis(code, settings)
    const st = ATC_STATIONS[code] ?? ATC_STATIONS.LSZH
    const reg = f.spec?.reg ?? 'HB-SIM'
    const runwayBusy = Boolean(
      trafficContext?.runwayBusy ||
      trafficContext?.fieldTraffic?.reserved ||
      trafficContext?.fieldTraffic?.crossing,
    )
    const adv = findTrafficAdvisory(f, trafficContext?.targets)
    const cue = runwayBusy
      ? `Piste ${st.rwy} derzeit belegt — warten.`
      : adv
        ? `Verkehr auf ${adv.clock} Uhr, ${adv.distNm.toFixed(1)} NM.`
        : f.onGround
          ? `Rollen/Start Piste ${st.rwy} bereit.`
          : (f.vs ?? 0) < -0.5
            ? `Anflug Piste ${st.rwy} frei.`
            : `Verkehrsmeldung klar.`
    return this.emit(code, `${reg} · ${atis.text} · ${cue}`, 'atis', now, 9)
  }

  /**
   * Emit a prioritized MAYDAY / PAN-PAN emergency response with vector to nearest airport.
   * @param {any} f
   * @param {any} world
   * @param {{ title: string, mayday?: boolean }} event
   * @param {number} [now]
   */
  emergency(f, world, event, now = f?.time ?? 0) {
    if (!f || !event) return null
    const { code, distance } = this.nearestStation(world, f)
    const st = ATC_STATIONS[code] ?? ATC_STATIONS.LSZH
    const reg = f.spec?.reg ?? 'HB-SIM'
    const pos = f.pos ?? [0, 0, 0]
    let tx = 0
    let tz = 0
    if (world?.runway?.code === code) {
      tx = world.runway.x ?? 0
      tz = world.runway.z ?? 0
    } else if (world?.grid?.pos && airports[code]) {
      const p = world.grid.pos(airports[code][2], airports[code][3], 0)
      tx = p[0]
      tz = p[2]
    }
    const brg = Math.round(((Math.atan2(tx - pos[0], -(tz - pos[2])) * 180) / Math.PI + 360) % 360)
    const tag = event.mayday ? 'MAYDAY' : 'PAN-PAN'
    return this.emit(
      code,
      `${tag} bestätigt, ${reg} — ${event.title}. Piste ${st.rwy} in ${st.name} priorisiert, Kurs ${pad(brg)}°, ${(distance / 1000).toFixed(1)} km.`,
      'emergency',
      now,
      11,
    )
  }

  /**
   * Handle an interactive pilot radio action from the ATC menu (`atis`,
   * `clearance`, `goaround`, `divert`, `mayday`).
   * @param {'atis' | 'clearance' | 'goaround' | 'divert' | 'mayday'} action
   * @param {any} f
   * @param {any} settings
   * @param {any} world
   * @param {number} [now]
   * @param {any} [trafficContext=null]
   */
  pilotAction(action, f, settings = {}, world = null, now = f?.time ?? 0, trafficContext = null) {
    if (!f || settings.atc === false) return null
    if (f.systems && (f.systems.master === false || f.systems.avionics === false)) return null
    if (action === 'atis') return this.request(f, settings, world, now, trafficContext)
    if (action === 'mayday') {
      return this.emergency(f, world, { title: 'Piloten-Notruf', mayday: true }, now)
    }

    const { code } = this.nearestStation(world, f)
    const st = ATC_STATIONS[code] ?? ATC_STATIONS.LSZH
    const reg = f.spec?.reg ?? 'HB-SIM'
    const atis = buildAtis(code, settings)
    const runwayBusy = Boolean(
      trafficContext?.runwayBusy ||
      trafficContext?.fieldTraffic?.reserved ||
      trafficContext?.fieldTraffic?.crossing,
    )

    if (action === 'goaround') {
      this.approachCleared = false
      this.landingCleared = false
      this.wasLowApproach = false
      this.phase = 'airborne'
      return this.emit(
        code,
        `${reg}, Durchstarten bestätigt. Auf Sicherheitshöhe steigen und auf Platzrunde zurückkehren.`,
        'goaround',
        now,
        8,
      )
    }

    if (action === 'clearance') {
      if (runwayBusy) {
        this.holdIssued = true
        return this.emit(
          code,
          `${reg}, warten — Piste ${st.rwy} in ${st.name} derzeit durch Verkehr belegt.`,
          'hold',
          now,
          8,
        )
      }
      const rw = runwayWindComponent(Number(airports[code]?.[4] ?? Number(st.rwy) * 10), settings)
      const xwind = rw.crosswindKt >= 4 ? `, Seitenwind ${rw.crosswindKt} kt von ${rw.side}` : ''
      if (f.onGround) {
        this.takeoffCleared = true
        this.phase = 'takeoff'
        return this.emit(
          code,
          `${reg}, Startfreigabe Piste ${st.rwy}. QNH ${atis.qnh}, ${atis.windKt < 1 ? 'Wind ruhig' : `Wind ${pad(atis.windDir)}° ${atis.windKt} kt`}${xwind}.`,
          'takeoff',
          now,
          8,
        )
      }
      this.approachCleared = true
      this.landingCleared = true
      this.wasLowApproach = true
      this.phase = 'approach'
      return this.emit(
        code,
        `${reg}, Landefreigabe Piste ${st.rwy}. QNH ${atis.qnh}, ${atis.windKt < 1 ? 'Wind ruhig' : `Wind ${pad(atis.windDir)}° ${atis.windKt} kt`}${xwind}.`,
        'landing',
        now,
        8,
      )
    }

    if (action === 'divert') {
      const pos = f.pos ?? [0, 0, 0]
      let altCode = ''
      let altDist = Infinity
      let altX = 0
      let altZ = 0
      const grid = world?.grid
      for (const [candidate, info] of Object.entries(airports)) {
        if (candidate === code || !(candidate in ATC_STATIONS)) continue
        const p = grid?.pos ? grid.pos(info[2], info[3], 0) : [0, 0, 0]
        const dist = Math.hypot(pos[0] - p[0], pos[2] - p[2])
        if (dist < altDist) {
          altDist = dist
          altCode = candidate
          altX = p[0]
          altZ = p[2]
        }
      }
      if (!altCode) return null
      const altSt = ATC_STATIONS[altCode]
      const altAtis = buildAtis(altCode, settings)
      const brg = Math.round(
        ((Math.atan2(altX - pos[0], -(altZ - pos[2])) * 180) / Math.PI + 360) % 360,
      )
      return this.emit(
        code,
        `${reg}, Ausweichplatz ${altSt.name} (${altCode}), Kurs ${pad(brg)}°, ${(altDist / 1000).toFixed(1)} km · Piste ${altSt.rwy} · QNH ${altAtis.qnh} hPa.`,
        'divert',
        now,
        10,
      )
    }

    return null
  }
}
