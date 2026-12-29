/**
 * Aircraft failure definitions and runtime manager.
 * Designed for emergency training and optional random in-flight events.
 */
export const FAILURE_DEFS = {
  engine: {
    id: 'engine',
    title: 'Triebwerksausfall',
    severity: 'warning',
    mayday: true,
    advice: 'Gleitzahl halten, nächsten Flugplatz anfliegen, Notlandung vorbereiten.',
  },
  birdstrike: {
    id: 'birdstrike',
    title: 'Vogelschlag',
    severity: 'warning',
    mayday: true,
    advice: 'Restschub prüfen, sofort Umkehr oder Notlandung am nächsten Platz.',
  },
  electrical: {
    id: 'electrical',
    title: 'Bordnetzausfall',
    severity: 'caution',
    mayday: false,
    advice: 'Avionik ausgefallen — Sichtflug fortsetzen und früh landen.',
  },
  gear: {
    id: 'gear',
    title: 'Fahrwerks-Störung',
    severity: 'caution',
    mayday: false,
    advice: 'Fahrwerk klemmt — Durchstarten oder flache Bauchlandung einleiten.',
  },
  hydraulic: {
    id: 'hydraulic',
    title: 'Hydraulikdruckverlust',
    severity: 'caution',
    mayday: false,
    advice: 'Steuerwirkung und Klappen reduziert — weiche Kurven, langer Endanflug.',
  },
  pitot: {
    id: 'pitot',
    title: 'Pitot-Vereisung',
    severity: 'caution',
    mayday: false,
    advice: 'Fahrtmesser eingefroren — nach Fluglage, Horizont und Leistung fliegen.',
  },
}

/** Mean seconds between random failures per mode (`0` disables random events). */
export const FAILURE_MODES = {
  off: 0,
  rare: 720,
  realistic: 300,
  intense: 120,
}

export class FailureManager {
  constructor() {
    /** @type {Map<string, { id: string, title: string, severity: string, mayday: boolean, advice: string, since: number }>} */
    this.active = new Map()
    /** @type {Array<{ id: string, title: string, severity: string, mayday: boolean, advice: string, since: number }>} */
    this.history = []
    /** @type {Array<{ id: string, title: string, severity: string, mayday: boolean, advice: string, since: number }>} */
    this.pending = []
    this.nextCheck = 25
  }

  /**
   * @param {string} id
   * @param {any} f
   */
  applicable(id, f) {
    if (!(id in FAILURE_DEFS) || !f?.spec) return false
    if ((id === 'engine' || id === 'birdstrike') && !f.spec.thrust) return false
    if (id === 'gear' && !f.spec.retract) return false
    return true
  }

  /**
   * @param {string} id
   * @param {any} f
   * @param {number} [now]
   */
  trigger(id, f, now = f?.time ?? 0) {
    if (!this.applicable(id, f) || this.active.has(id)) return null
    const def = FAILURE_DEFS[id]
    const entry = { ...def, since: now }
    this.active.set(id, entry)
    this.history.unshift(entry)
    if (this.history.length > 12) this.history.length = 12
    this.pending.push(entry)

    if (id === 'pitot') {
      f.pitotFrozen = f.indicated
    } else if (id === 'gear') {
      f.gearJammed = true
    } else if (id === 'hydraulic') {
      f.flapsJammed = true
    } else if (id === 'electrical') {
      if (f.systems) f.systems.avionics = false
    } else if (id === 'engine') {
      if (f.systems?.cj4?.engines?.[0]) {
        const e0 = f.systems.cj4.engines[0]
        e0.state = 'off'
        e0.fuel = false
        e0.power = 0
        e0.ff = 0
        e0.generating = false
        e0.n1 = 0
        e0.n2 = 0
        f.systems.cj4.sync(f.systems)
      } else if (f.systems?.fleet?.engines?.[0]) {
        const e0 = f.systems.fleet.engines[0]
        e0.state = 'OFF'
        e0.output = 0
        e0.flow = 0
        e0.shaft = 0
        f.systems.fleet.syncState?.(f.systems)
      } else if (f.systems) {
        f.systems.engine = 'off'
        f.systems.power = 0
        f.systems.spool = 0
      }
    } else if (id === 'birdstrike') {
      f.shakeImpulse = 1
    }
    return entry
  }

  /**
   * @param {string} id
   * @param {any} f
   */
  clear(id, f) {
    if (!this.active.has(id)) return
    this.active.delete(id)
    this.pending = this.pending.filter((e) => e.id !== id)
    if (!f) return
    if (id === 'pitot') f.pitotFrozen = null
    if (id === 'gear') f.gearJammed = false
    if (id === 'hydraulic') {
      f.flapsJammed = false
      if (f.systems?.fleet && 'hyd' in f.systems.fleet && f.systems.master) {
        f.systems.fleet.hyd = true
      }
    }
    if (id === 'electrical' && f.systems?.master) f.systems.avionics = true
    if (id === 'engine' && f.systems?.cj4?.engines?.[0]) f.systems.cj4.engines[0].fuel = true
  }

  /**
   * @param {any} f
   */
  clearAll(f) {
    for (const id of [...this.active.keys()]) this.clear(id, f)
    this.pending.length = 0
    if (f) f.shakeImpulse = 0
  }

  consumeEvents() {
    if (!this.pending.length) return []
    const out = this.pending.slice()
    this.pending.length = 0
    return out
  }

  activeList() {
    return [...this.active.values()].sort((a, b) =>
      a.severity === b.severity ? b.since - a.since : a.severity === 'warning' ? -1 : 1,
    )
  }

  /**
   * Advance failure effects and optional random failure scheduling.
   * @param {number} dt
   * @param {any} f
   * @param {any} [settings]
   * @param {number} [now]
   * @param {() => number} [rand]
   */
  step(dt, f, settings = {}, now = f?.time ?? 0, rand = Math.random) {
    if (!f) return
    if (f.shakeImpulse > 0) f.shakeImpulse = Math.max(0, f.shakeImpulse - dt * 1.4)

    if (this.active.has('engine') && f.systems) {
      if (f.systems.cj4?.engines?.[0]) {
        const e0 = f.systems.cj4.engines[0]
        e0.state = 'off'
        e0.fuel = false
        e0.power = 0
        e0.ff = 0
        e0.generating = false
        e0.n1 = Math.max(0, (e0.n1 ?? 0) - dt * 25)
        e0.n2 = Math.max(0, (e0.n2 ?? 0) - dt * 20)
        f.systems.cj4.sync(f.systems)
      } else if (f.systems.fleet?.engines?.[0]) {
        const e0 = f.systems.fleet.engines[0]
        e0.state = 'OFF'
        e0.output = 0
        e0.flow = 0
        e0.shaft = Math.max(0, (e0.shaft ?? 0) - dt / 6)
        e0.n1 = Math.max(0, (e0.n1 ?? 0) - dt * 25)
        f.systems.fleet.syncState?.(f.systems)
        const e1 = f.systems.fleet.engines[1]
        if (e1) f.systems.power = ((e0.output ?? 0) + (e1.output ?? 0)) * 0.5
      } else {
        f.systems.engine = 'off'
        f.systems.power = 0
        f.systems.spool = Math.max(0, (f.systems.spool ?? 0) - dt * 0.6)
      }
    }
    if (this.active.has('birdstrike') && f.systems) {
      f.systems.power = Math.min(f.systems.power ?? 0, 0.35 * (f.throttle ?? 0))
    }
    if (this.active.has('hydraulic')) {
      if (f.systems) {
        f.systems.roll = Math.max(-0.62, Math.min(0.62, f.systems.roll ?? 0))
        f.systems.pitch = Math.max(-0.65, Math.min(0.65, f.systems.pitch ?? 0))
        if (f.systems.fleet && 'hyd' in f.systems.fleet) f.systems.fleet.hyd = false
      }
      f.flapsJammed = true
    }
    if (
      this.active.has('pitot') &&
      ((f.systems?.c172?.pitot && f.systems.master) ||
        (f.systems?.fleet?.ice && f.systems.fleet.powered))
    ) {
      this.clear('pitot', f)
    }
    if (this.active.has('electrical') && f.systems) {
      f.systems.avionics = false
    }
    if (this.active.has('gear')) {
      f.gearJammed = true
    }

    const mode = settings?.failureMode ?? 'off'
    const mean = FAILURE_MODES[mode] ?? 0
    if (
      mean > 0 &&
      !f.onGround &&
      !f.crashed &&
      dt > 0 &&
      now >= this.nextCheck &&
      this.active.size < 2
    ) {
      if (rand() < dt / mean) {
        const agl = (f.pos?.[1] ?? 0) - (f.ground ?? 0)
        const pool = Object.keys(FAILURE_DEFS).filter(
          (id) => this.applicable(id, f) && !this.active.has(id) && (id !== 'birdstrike' || agl < 800),
        )
        if (pool.length) {
          const idx = Math.min(pool.length - 1, Math.floor(rand() * pool.length))
          const chosen = pool[idx]
          if (chosen) {
            this.trigger(chosen, f, now)
            this.nextCheck = now + Math.max(35, mean * 0.4)
          }
        }
      }
    }
  }
}
