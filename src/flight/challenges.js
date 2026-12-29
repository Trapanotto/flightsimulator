import { clamp } from '../engine/math.js'

export const CHALLENGE_KEY = 'trapanotto-challenges-v1'

/**
 * Six curated Swiss alpine ring-slalom courses.
 * Coordinates are [lon, lat, altM] in WGS84 / metres MSL.
 */
export const CHALLENGES = [
  {
    id: 'lauterbrunnen',
    title: 'Lauterbrunnen-Canyon',
    region: 'Berner Oberland',
    desc: 'Tiefer Slalom von Interlaken südlich ins enge Lauterbrunnental.',
    airport: 'LSMM',
    aircraft: 'extra',
    weather: 1,
    hour: 16.5,
    wind: 2,
    radius: 46,
    gold: 65,
    silver: 88,
    bronze: 118,
    gates: [
      [7.866, 46.665, 920],
      [7.882, 46.642, 960],
      [7.896, 46.618, 1020],
      [7.904, 46.597, 1080],
      [7.907, 46.578, 1140],
      [7.904, 46.558, 1220],
      [7.898, 46.539, 1320],
    ],
  },
  {
    id: 'zurichsee',
    title: 'Zürichsee-Slalom',
    region: 'Zürich',
    desc: 'Präzisionskurs tief über dem Zürichsee bis vor die Altstadt.',
    airport: 'LSZH',
    aircraft: 'bi',
    weather: 0,
    hour: 17.5,
    wind: 1,
    radius: 48,
    gold: 72,
    silver: 96,
    bronze: 128,
    gates: [
      [8.562, 47.318, 520],
      [8.554, 47.33, 510],
      [8.56, 47.342, 525],
      [8.549, 47.352, 515],
      [8.545, 47.362, 535],
      [8.541, 47.372, 560],
      [8.538, 47.384, 590],
    ],
  },
  {
    id: 'engadin',
    title: 'Engadin-Sprint',
    region: 'Oberengadin',
    desc: 'Schneller Hochtalkurs von Samedan vorbei an St. Moritz und Silvaplana.',
    airport: 'LSZS',
    aircraft: 'falcon',
    weather: 1,
    hour: 8.5,
    wind: 2,
    radius: 52,
    gold: 76,
    silver: 102,
    bronze: 135,
    gates: [
      [9.866, 46.519, 1890],
      [9.846, 46.501, 1930],
      [9.825, 46.482, 1960],
      [9.804, 46.463, 1990],
      [9.782, 46.447, 2020],
      [9.756, 46.432, 2060],
      [9.726, 46.416, 2110],
    ],
  },
  {
    id: 'brienz',
    title: 'Brienzersee-Tiefflug',
    region: 'Berner Oberland',
    desc: 'Rasante Tiefflug-Linie über das türkisblaue Wasser Richtung Meiringen.',
    airport: 'LSMM',
    aircraft: 'extra',
    weather: 0,
    hour: 15,
    wind: 1,
    radius: 46,
    gold: 68,
    silver: 90,
    bronze: 122,
    gates: [
      [7.91, 46.706, 680],
      [7.932, 46.716, 665],
      [7.956, 46.724, 675],
      [7.982, 46.731, 660],
      [8.008, 46.738, 680],
      [8.036, 46.742, 710],
      [8.068, 46.743, 740],
    ],
  },
  {
    id: 'luzern',
    title: 'Vierwaldstättersee-Runde',
    region: 'Zentralschweiz',
    desc: 'Panoramabogen in der Skyhawk entlang von Bürgenstock und Seeufer.',
    airport: 'LSZC',
    aircraft: 'sport',
    weather: 1,
    hour: 13.5,
    wind: 2,
    radius: 54,
    gold: 98,
    silver: 128,
    bronze: 165,
    gates: [
      [8.32, 47.052, 690],
      [8.348, 47.036, 720],
      [8.374, 47.018, 760],
      [8.396, 47.002, 740],
      [8.414, 46.988, 710],
      [8.404, 46.976, 680],
      [8.39, 46.972, 650],
    ],
  },
  {
    id: 'gotthard',
    title: 'Gotthard-Passflug',
    region: 'Zentralschweiz / Tessin',
    desc: 'Hochalpiner Jet-Sprint mit der Citation CJ4 über den Gotthardpass.',
    airport: 'LSZC',
    aircraft: 'jet',
    weather: 4,
    hour: 14,
    wind: 4,
    radius: 62,
    gold: 64,
    silver: 86,
    bronze: 116,
    gates: [
      [8.565, 46.63, 2250],
      [8.562, 46.602, 2380],
      [8.561, 46.576, 2500],
      [8.564, 46.556, 2540],
      [8.578, 46.534, 2460],
      [8.598, 46.512, 2320],
    ],
  },
]

const DEG = 180 / Math.PI

/**
 * @param {{ gold: number, silver: number, bronze: number }} course
 * @param {number} netTime
 * @returns {'gold' | 'silver' | 'bronze' | 'finished'}
 */
export function medalFor(course, netTime, missed = 0, total = 0) {
  if (total > 0 && (missed >= total || missed > Math.floor(total / 2))) return 'finished'
  if (netTime <= course.gold && missed === 0) return 'gold'
  if (netTime <= course.silver) return 'silver'
  if (netTime <= course.bronze) return 'bronze'
  return 'finished'
}

/**
 * @param {string} medal
 */
export function medalRank(medal) {
  if (medal === 'gold') return 3
  if (medal === 'silver') return 2
  if (medal === 'bronze') return 1
  return 0
}

/**
 * Compute an airborne starting spot aligned ~620 m before Gate 0.
 * @param {any} course
 */
export function challengeStartSpot(course) {
  const g0 = course.gates[0]
  const g1 = course.gates[1] ?? g0
  const latRad = (g0[1] * Math.PI) / 180
  const mPerLon = 111320 * Math.cos(latRad)
  const mPerLat = 111150
  const dx = (g1[0] - g0[0]) * mPerLon
  const dz = -(g1[1] - g0[1]) * mPerLat
  const len = Math.hypot(dx, dz) || 1
  const nx = dx / len
  const nz = dz / len
  const backM = 620
  const lon = g0[0] - (nx * backM) / mPerLon
  const lat = g0[1] + (nz * backM) / mPerLat
  const heading = (Math.atan2(nx, -nz) * DEG + 360) % 360
  return {
    name: course.title,
    region: course.region,
    lon,
    lat,
    alt: g0[2] + 25,
    heading,
    airport: course.airport,
  }
}

export class ChallengeRecords {
  /** @param {any} [storage] */
  constructor(storage) {
    this.storage = storage
    /** @type {Record<string, { bestTime: number, medal: string, attempts: number, bestAccuracy: number, splits?: number[], byAircraft?: Record<string, any> }>} */
    this.data = {}
    this.memoryOnly = false
    try {
      const store = this.storage ?? globalThis.localStorage
      const raw = store?.getItem?.(CHALLENGE_KEY)
      const parsed = raw ? JSON.parse(raw) : null
      if (parsed && typeof parsed === 'object') {
        for (const c of CHALLENGES) {
          const r = parsed[c.id]
          if (
            r &&
            Number.isFinite(r.bestTime) &&
            r.bestTime > 0 &&
            typeof r.medal === 'string' &&
            Number.isInteger(r.attempts) &&
            r.attempts >= 1 &&
            Number.isFinite(r.bestAccuracy)
          ) {
            this.data[c.id] = {
              bestTime: r.bestTime,
              medal: r.medal,
              attempts: r.attempts,
              bestAccuracy: clamp(r.bestAccuracy, 0, 100),
              ...(Array.isArray(r.splits) ? { splits: r.splits.filter(Number.isFinite) } : {}),
              ...(r.byAircraft && typeof r.byAircraft === 'object'
                ? {
                    byAircraft: Object.fromEntries(
                      Object.entries(r.byAircraft).filter(
                        ([, v]) =>
                          v &&
                          Number.isFinite(v.bestTime) &&
                          v.bestTime > 0 &&
                          typeof v.medal === 'string' &&
                          Number.isInteger(v.attempts) &&
                          v.attempts >= 1 &&
                          Number.isFinite(v.bestAccuracy),
                      ),
                    ),
                  }
                : {}),
            }
          }
        }
      }
    } catch {}
  }

  /** @param {string} id */
  get(id) {
    return this.data[id] ?? null
  }

  /**
   * @param {string} id
   * @param {string} aircraftId
   */
  getForAircraft(id, aircraftId) {
    const entry = this.data[id]
    if (!entry) return null
    if (entry.byAircraft?.[aircraftId]) return entry.byAircraft[aircraftId]
    const course = CHALLENGES.find((c) => c.id === id)
    return course && course.aircraft === aircraftId ? entry : null
  }

  /**
   * @param {any} course
   * @param {{ netTime: number, medal: string, accuracy: number, splits?: number[] }} result
   * @param {string} [aircraftId]
   */
  record(course, result, aircraftId = course?.aircraft) {
    if (!course?.id || !result || !(result.netTime > 0)) return null
    const classKey = aircraftId || course.aircraft
    const oldRoot = this.data[course.id] ?? null
    const oldCls = oldRoot?.byAircraft?.[classKey] ?? (classKey === course.aircraft ? oldRoot : null)
    const isNewBest = !oldCls || result.netTime < oldCls.bestTime
    const nextSplits = Array.isArray(result.splits)
      ? isNewBest || !Array.isArray(oldCls?.splits)
        ? result.splits.slice()
        : oldCls.splits
      : oldCls?.splits
    const nextCls = {
      bestTime: oldCls ? Math.min(oldCls.bestTime, result.netTime) : result.netTime,
      medal: oldCls && medalRank(oldCls.medal) > medalRank(result.medal) ? oldCls.medal : result.medal,
      attempts: (oldCls?.attempts ?? 0) + 1,
      bestAccuracy: oldCls
        ? Math.max(oldCls.bestAccuracy, Math.round(result.accuracy))
        : Math.round(result.accuracy),
      ...(Array.isArray(nextSplits) ? { splits: nextSplits } : {}),
    }
    const byAircraft = { ...(oldRoot?.byAircraft ?? {}), [classKey]: nextCls }
    if (!oldRoot || classKey === course.aircraft) {
      this.data[course.id] = { ...nextCls, byAircraft }
    } else {
      this.data[course.id] = { ...oldRoot, byAircraft }
    }
    try {
      const store = this.storage ?? globalThis.localStorage
      store?.setItem?.(CHALLENGE_KEY, JSON.stringify(this.data))
      this.memoryOnly = false
    } catch {
      this.memoryOnly = true
    }
    return { ...nextCls, isNewBest, previousBest: oldCls?.bestTime ?? null }
  }

  summary() {
    let completed = 0
    let gold = 0
    let silver = 0
    let bronze = 0
    for (const c of CHALLENGES) {
      const r = this.data[c.id]
      if (!r) continue
      completed++
      if (r.medal === 'gold') gold++
      else if (r.medal === 'silver') silver++
      else if (r.medal === 'bronze') bronze++
    }
    return { completed, total: CHALLENGES.length, gold, silver, bronze }
  }
}

export class ChallengeSession {
  /**
   * @param {any} course
   * @param {any} grid
   * @param {number[] | null} [bestSplits=null]
   */
  constructor(course, grid, bestSplits = null) {
    this.course = course
    this.grid = grid
    /** @type {Array<{ pos: number[], nx: number, nz: number, heading: number, radius: number, state: 'active' | 'next' | 'passed' | 'missed', passedAt: number }>} */
    this.gates = []
    const pts = course.gates.map(([lon, lat, alt]) => {
      const p = grid?.pos ? grid.pos(lon, lat, alt) : [lon, alt, lat]
      return [p[0], alt, p[2]]
    })
    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i]
      const prev = pts[i - 1]
      const next = pts[i + 1]
      const ref = next ?? cur
      const base = next ? cur : (prev ?? cur)
      const dx = ref[0] - base[0]
      const dz = ref[2] - base[2]
      const len = Math.hypot(dx, dz) || 1
      const nx = dx / len
      const nz = dz / len
      this.gates.push({
        pos: cur,
        nx,
        nz,
        heading: Math.atan2(nx, -nz),
        radius: course.radius ?? 48,
        state: i === 0 ? 'active' : 'next',
        passedAt: -1,
      })
    }
    this.index = 0
    this.elapsed = 0
    this.bonusSec = 0
    this.penaltySec = 0
    this.bullseyes = 0
    this.passed = 0
    this.missed = 0
    this.accuracySum = 0
    this.finished = false
    /** @type {number[] | null} */
    this.prevPos = null
    /** @type {{ text: string, kind: string, until: number } | null} */
    this.banner = null
    /** @type {any} */
    this.result = null
    /** @type {number[] | null} */
    this.bestSplits = Array.isArray(bestSplits) ? bestSplits : null
    /** @type {number[]} */
    this.splits = []
    /** @type {number | null} */
    this.lastDelta = null
  }

  get netTime() {
    return Math.max(0.1, this.elapsed - this.bonusSec + this.penaltySec)
  }

  /**
   * @param {number} dt
   * @param {any} f
   * @param {number} [now]
   */
  update(dt, f, now = f?.time ?? this.elapsed) {
    if (this.banner && now >= this.banner.until) this.banner = null
    if (this.finished || !f?.pos) return null
    if (dt > 0) this.elapsed += dt
    const g = this.gates[this.index]
    if (!g) return null

    const px = f.pos[0]
    const py = f.pos[1]
    const pz = f.pos[2]
    const dx = px - g.pos[0]
    const dy = py - g.pos[1]
    const dz = pz - g.pos[2]
    const curDot = dx * g.nx + dz * g.nz
    let prevDot = curDot
    if (this.prevPos) {
      prevDot = (this.prevPos[0] - g.pos[0]) * g.nx + (this.prevPos[2] - g.pos[2]) * g.nz
    }
    const radialX = dx - curDot * g.nx
    const radialZ = dz - curDot * g.nz
    const radial = Math.hypot(radialX, dy, radialZ)
    const dist3d = Math.hypot(dx, dy, dz)

    if (!this.prevPos) this.prevPos = [px, py, pz]
    else {
      this.prevPos[0] = px
      this.prevPos[1] = py
      this.prevPos[2] = pz
    }

    const crossed = prevDot < 0 && curDot >= 0 && radial <= g.radius * 1.18
    const inside = dist3d <= g.radius * 0.85 && radial <= g.radius * 1.18
    if (crossed || inside) {
      g.state = 'passed'
      g.passedAt = now
      this.passed++
      const acc = clamp(1 - radial / g.radius, 0, 1)
      this.accuracySum += acc
      const bullseye = radial <= g.radius * 0.4
      if (bullseye) {
        this.bullseyes++
        this.bonusSec += 1.0
      }
      const gateIdx = this.index
      this.splits.push(this.netTime)
      let deltaTxt = ''
      if (this.bestSplits && typeof this.bestSplits[gateIdx] === 'number') {
        const delta = this.netTime - this.bestSplits[gateIdx]
        this.lastDelta = delta
        deltaTxt = `  (${delta <= 0 ? '−' : '+'}${Math.abs(delta).toFixed(1)} s)`
      }
      this.index++
      const next = this.gates[this.index]
      if (next) next.state = 'active'
      else return this.finalize(now)
      const kind = bullseye ? 'bullseye' : 'pass'
      this.banner = {
        text: (bullseye ? 'BULLSEYE  −1.0 s' : `TOR ${this.index} / ${this.gates.length}`) + deltaTxt,
        kind,
        until: now + 2.2,
      }
      return { kind, gate: this.index, bullseye, accuracy: Math.round(acc * 100) }
    }

    if (curDot > 320) {
      g.state = 'missed'
      g.passedAt = now
      this.missed++
      this.penaltySec += 5.0
      const gateIdx = this.index
      this.splits.push(this.netTime)
      let deltaTxt = ''
      if (this.bestSplits && typeof this.bestSplits[gateIdx] === 'number') {
        const delta = this.netTime - this.bestSplits[gateIdx]
        this.lastDelta = delta
        deltaTxt = `  (${delta <= 0 ? '−' : '+'}${Math.abs(delta).toFixed(1)} s)`
      }
      this.index++
      const next = this.gates[this.index]
      if (next) next.state = 'active'
      else return this.finalize(now)
      this.banner = {
        text: `TOR ${this.index} VERPASST  +5.0 s` + deltaTxt,
        kind: 'miss',
        until: now + 2.5,
      }
      return { kind: 'miss', gate: this.index }
    }

    return null
  }

  /** @param {number} now */
  finalize(now) {
    this.finished = true
    const netTime = this.netTime
    const medal = medalFor(this.course, netTime, this.missed, this.gates.length)
    const accuracy = this.passed > 0 ? Math.round((this.accuracySum / this.passed) * 100) : 0
    this.result = {
      courseId: this.course.id,
      rawTime: this.elapsed,
      bonusSec: this.bonusSec,
      penaltySec: this.penaltySec,
      netTime,
      passed: this.passed,
      missed: this.missed,
      bullseyes: this.bullseyes,
      splits: this.splits.slice(),
      total: this.gates.length,
      accuracy,
      medal,
      finishedAt: now,
    }
    this.banner = { text: 'ZIEL ERREICHT', kind: 'finish', until: now + 3.5 }
    return { kind: 'finish', result: this.result }
  }

  /** @param {any} f */
  guidance(f) {
    const g = this.gates[this.index]
    if (!g || !f?.pos) {
      return {
        index: this.index,
        total: this.gates.length,
        distance: 0,
        bearingDeg: 0,
        altDeltaM: 0,
        netTime: this.netTime,
        nextGate: null,
      }
    }
    const dx = g.pos[0] - f.pos[0]
    const dz = g.pos[2] - f.pos[2]
    const distance = Math.hypot(dx, dz)
    const bearingDeg = (Math.atan2(dx, -dz) * DEG + 360) % 360
    const altDeltaM = Math.round(g.pos[1] - f.pos[1])
    return {
      index: this.index,
      total: this.gates.length,
      distance,
      bearingDeg,
      altDeltaM,
      netTime: this.netTime,
      nextGate: g,
    }
  }
}
