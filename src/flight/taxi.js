import { apronFor, apronStart } from '../world/apron.js'
import { angle, clamp } from '../engine/math.js'

// Game paths in runway coordinates [along, side]. A circular fillet replaces
// each right angle. Distances, turn prompts, map and world arrows all use this
// same measured path. Automatic ground control requires explicit opt-in.
export function roundPath(stops) {
  const path = [],
    turns = []
  let distance = 0
  function add(a, b) {
    const prev = path.at(-1)
    if (prev) {
      const len = Math.hypot(a - prev.a, b - prev.b)
      if (len < 0.001) return
      prev.da = (a - prev.a) / len
      prev.db = (b - prev.b) / len
      prev.length = len
      distance += len
    }
    path.push({ a, b, s: distance })
  }
  add(...stops[0])
  for (let i = 1; i < stops.length - 1; i++) {
    const [a, b, r, label] = stops[i],
      p = stops[i - 1],
      q = stops[i + 1]
    const ax = Math.sign(a - p[0]),
      ay = Math.sign(b - p[1]),
      bx = Math.sign(q[0] - a),
      by = Math.sign(q[1] - b)
    if (Math.abs(ax * by - ay * bx) !== 1 || ax * bx + ay * by !== 0) throw Error('Ungültige Rollkurve')
    const radius = Math.min(
      r,
      Math.hypot(p[0] - a, p[1] - b) * 0.49,
      Math.hypot(q[0] - a, q[1] - b) * 0.49,
    )
    add(a - ax * radius, b - ay * radius)
    const start = distance
    const n = Math.max(9, Math.ceil(radius * 0.8))
    for (let j = 1; j <= n; j++) {
      const t = (Math.PI * 0.5 * j) / n,
        u = radius * (Math.sin(t) - 1),
        v = radius * (1 - Math.cos(t))
      add(a + u * ax + v * bx, b + u * ay + v * by)
    }
    turns.push({ start, end: distance, label, right: ax * by - ay * bx > 0 })
  }
  add(...stops.at(-1))
  return { path, turns, length: distance }
}

export function atDistance(route, s) {
  const p = route.path
  let l = 0,
    r = p.length - 1
  while (r - l > 1) {
    const m = (r + l) >> 1
    if (p[m].s <= s) l = m
    else r = m
  }
  const k = p[l],
    d = clamp(s - k.s, 0, k.length)
  return { a: k.a + k.da * d, b: k.b + k.db * d, da: k.da, db: k.db }
}
function nearest(route, a, b, end = Infinity, start = 0) {
  let best = Infinity,
    s = 0
  for (let i = 0; i < route.path.length - 1; i++) {
    const p = route.path[i]
    if (p.s > end) break
    if (p.s < start) continue
    const u = clamp((a - p.a) * p.da + (b - p.b) * p.db, 0, p.length)
    const da = a - p.a - p.da * u,
      db = b - p.b - p.db * u,
      d2 = da * da + db * db
    if (d2 < best) {
      best = d2
      s = p.s + u
    }
  }
  return { s, offset: Math.sqrt(best) }
}
function taxiRoute(strip, arrival, position, exit) {
  const layout = apronFor(strip.code),
    stand = apronStart(strip.code)
  const { lane, dock, width, exits, radius, tag } = layout
  const crossing = lane > 0
  const entry = crossing ? dock : exits[0]
  const line = -width - 5
  const bay = [
    [stand.along, stand.side],
    [stand.along, line, 10, 'Vorfeld'],
    [dock, line, 10, crossing ? 'P' : 'E4'],
  ]
  if (!arrival) {
    const stops = [
      ...bay,
      ...(crossing
        ? []
        : [
            [dock, lane, radius, 'Rollweg E'],
            [entry, lane, radius, 'E1'],
          ]),
      [entry, 0, radius, 'Piste ' + strip.number],
      [entry + 71, 0],
    ]
    return roundPath(stops)
  }
  // Zurich's last exit leads directly to the apron. Samedan has a
  // parallel taxiway on the opposite side and a crossing via S2.
  const end = [
    [dock, line, 10, 'Vorfeld'],
    [stand.along, line, 10, 'Stand ' + tag + '5'],
    [stand.along, stand.side],
  ]
  const x = exits[exit]
  const stops = [
    [Math.max(0, Math.min(position.along, x - 80)), 0],
    [x, 0, radius, tag + (exit + 1)],
  ]
  if (exit === 3 && position.along > x + 16)
    stops[0] = [Math.min(strip.length, x + Math.max(100, position.along - x + 75)), 0]
  if (crossing || exit < 3)
    stops.push([x, lane, radius, 'Rollweg ' + tag], [dock, lane, radius, crossing ? 'S2' : 'E4'])
  else stops[1][0] = dock
  return roundPath([...stops, ...end])
}

export class TaxiRoute {
  constructor(strip, arrival = false, position = { along: 0, side: 0 }) {
    this.strip = strip
    this.layout = apronFor(strip.code)
    this.arrival = arrival
    this.stand = this.layout.tag + '5'
    this.crossing = this.layout.lane > 0
    this.entry = this.crossing ? this.layout.dock : this.layout.exits[0]
    this.halt = this.crossing ? (arrival ? 'S2' : 'P') : 'E1'
    this.exit = arrival ? (position.along > this.layout.exits[2] - 180 ? 3 : 2) : 0
    this.reverse = false
    this.setPath(position)
    this.ready = false
    this.assist = false
    this.idle = false
    this.holding = false
    this.cleared = false
    this.pending = false
  }
  setPath(position) {
    this.route = taxiRoute(this.strip, this.arrival, position, this.exit)
    this.traffic = null
    this.s = 0
    this.miss = 0
    this.end = this.route.path.at(-1)
    this.remaining = this.route.length
    this.turn = this.route.turns[0]
    if (!this.arrival || this.crossing) {
      // Centre of the stop bars drawn in apronSurface, plus clearance for the nose.
      this.holdAt = nearest(
        this.route,
        this.entry,
        (this.arrival ? 1 : -1) * (this.strip.width * 0.5 + this.layout.half + 12),
      ).s
    }
  }
  get occupied() {
    return this.holdAt != null && !this.cleared && !!this.traffic?.reserved
  }
  get approachingHold() {
    return this.holdAt != null && !this.cleared && this.s <= this.holdAt + 2
  }
  update(f, position = this.strip.relative(f.pos[0], f.pos[2])) {
    const { along: a, side: b } = position
    const onStrip = Math.abs(b) <= this.strip.width * 0.47
    if (this.arrival && onStrip) {
      if (this.exit === 2 && a > this.layout.exits[2] + 19) {
        this.exit = 3
        this.setPath(position)
      }
      if (this.exit === 3 && !this.reverse && a > this.layout.exits[3] + 22) {
        this.reverse = true
        this.setPath(position)
      }
    }
    // The runway and the return path intersect at S2. Project onto the
    // initial leg until the aircraft leaves the strip for its taxiway.
    if (this.arrival && this.crossing && b > this.strip.width / 2) this.leftRunway = true
    const limit = this.arrival && this.crossing && !this.leftRunway ? this.route.turns[1].end : Infinity
    const lower = this.leftRunway ? this.route.turns[0].start : 0
    const { s, offset } = nearest(this.route, a, b, limit, lower)
    this.s = s
    if (
      this.approachingHold &&
      !this.assist &&
      Math.abs(s - this.holdAt) < 2.5 &&
      f.speed < 0.02 &&
      offset < 2
    )
      this.holding = true
    if (this.holding && Math.abs(s - this.holdAt) > 3) this.holding = false
    this.miss = offset
    this.distance = Math.hypot(a - this.end.a, b - this.end.b)
    this.remaining = this.route.length - s + offset
    this.turn = this.route.turns.find((t) => t.end > s + 0.8)
    const dir = angle(f.heading - this.strip.heading)
    this.ready = this.arrival
      ? !this.assist && this.distance < 6.25 && Math.cos(dir + Math.PI / 2) > 0.8 && f.speed < 0.7
      : onStrip &&
        a > this.entry + 7 &&
        a < this.entry + 211 &&
        Math.abs(b) < 8 &&
        Math.cos(dir) > 0.964
    const ahead = atDistance(this.route, s + Math.max(6, f.speed * 1.4))
    this.error = angle(Math.atan2(ahead.b - b, ahead.a - a) - dir)
    this.turnDistance = this.turn ? Math.max(0, this.turn.start - s) : this.distance
    this.nearStand = this.arrival && this.remaining < 28
    this.limit = this.nearStand ? 4 : this.turnDistance < 40 || this.miss > 10 ? 9 : 22
    this.braking = this.arrival && !this.leftRunway && onStrip && f.speed > 9
    this.overspeed = f.speed * 1.94384 > this.limit + 2.5
  }
  disengage(lever = false) {
    // Never leave a transient acceleration command latched after steering takeover.
    this.idle = !lever && (this.assist || this.idle)
    this.assist = false
    this.pending = false
  }
  toggle(f) {
    if (this.pending) {
      this.pending = false
      return 'Rollhilfe ausgeschaltet · Halt bleibt bestehen'
    }
    if (this.assist) {
      this.disengage()
      return 'Rollhilfe aus'
    }
    this.update(f)
    if (!f.onGround || !f.systems.running) return 'Zuerst den Motor starten'
    if (f.systems.parking) return 'Parkbremse mit 8 lösen'
    if (f.speed > 12 || (f.throttle > 0.45 && !this.idle))
      return 'S + B  ·  Leistung reduzieren und auf 22 kt abbremsen'
    if (this.miss > 5 || Math.abs(this.error) > 0.65) return 'Auf der Rollspur ausrichten'
    if (this.ready) return 'Haltepunkt erreicht'
    if (this.occupied && (this.holding || !this.approachingHold)) {
      if (!this.holding) return 'Piste belegt · Vor der Haltelinie anhalten'
      this.pending = true
      return 'Rollhilfe wartet auf freie Piste · Z zum Abbrechen'
    }
    if (this.holding || !this.approachingHold) this.cleared = true
    this.holding = false
    this.idle = false
    this.assist = true
    if (this.approachingHold) return 'Rollhilfe bis Halt ' + this.halt
    return this.arrival ? 'Rollhilfe bis Stand ' + this.stand : 'Rollhilfe bis Pistenmitte'
  }
  control(f, manual) {
    this.brake = 0
    if (
      (this.assist || this.pending) &&
      (!f.onGround ||
        !f.systems.running ||
        f.systems.parking ||
        this.miss > 8 ||
        Math.abs(this.error) > 1.25 ||
        manual.power ||
        manual.brake ||
        manual.yaw ||
        manual.roll ||
        manual.pitch)
    )
      this.disengage()
    // Only an explicit Z at the occupied hold arms automatic resumption.
    // Brake or steering input cancels the request even on the release tick.
    if (this.pending && !this.occupied) {
      this.pending = false
      if (this.holding) this.toggle(f)
    }
    if (!this.assist && this.occupied && f.onGround && this.miss < 9) {
      const clearance = this.holdAt - this.s
      const stopping = Math.min(32, 1.65 + (f.speed * f.speed) / 6 + 0.65 * f.speed * f.throttle)
      if (clearance <= stopping && clearance > -12) {
        this.brake = 1
        return { ...manual, power: -1, brake: 1 }
      }
    }
    if (!this.assist) {
      if (manual.power || !f.onGround || !f.throttle) this.idle = false
      return this.idle ? { ...manual, power: -1 } : manual
    }
    const hold = this.approachingHold
    const left = hold ? this.holdAt - this.s : this.distance
    // Stop before the hold line, on the runway heading, or at the marshaller.
    // Only use the same rate-limited axes as a human pilot.
    // The marshaller crosses the wands within one metre of the stand.
    const stopping = left < (this.nearStand && this.miss < 0.55 ? 0.78 : 1.6)
    const bend = clamp(3.5 + 0.068 * (this.turnDistance - 43), 3.5, 9)
    const target = Math.min(bend, this.nearStand ? 1.75 : 9, Math.max(0.65, (left - 1) * 0.24))
    const throttle = stopping ? 0 : clamp(0.031 + (target - f.speed) * 0.21, 0, 0.52)
    this.brake = stopping ? 1 : clamp((f.speed - target - 0.36) * 0.52)
    if (stopping && f.speed < 0.02 && f.throttle < 0.001) {
      this.assist = false
      this.holding = hold
    }
    return {
      ...manual,
      power: clamp((throttle - f.throttle) * 10, -1, 1),
      yaw: stopping ? 0 : clamp(this.error * 2.65, -1, 1),
      brake: this.brake,
    }
  }
  prompt(f) {
    const { turn, turnDistance: d } = this
    const distance = (n) => (n > 999 ? (n / 1000).toFixed(1) + ' km' : Math.round(n) + ' m')
    const runway = 'Piste ' + this.strip.number
    const stand = 'Stand ' + this.stand
    const dest = this.arrival ? stand : runway
    if (this.occupied && this.holding) {
      const wait = this.pending ? 'Z · Abbrechen' : 'Z · Danach rollen'
      return [
        runway + ' belegt',
        this.traffic.status + '  ·  ' + this.traffic.seconds + ' s  ·  ' + wait,
      ]
    }
    if (this.holding && Math.abs(this.s - this.holdAt) < 3)
      return [
        'Halt ' + this.halt + (this.traffic?.visible ? ' · Piste frei' : ''),
        this.arrival ? 'Z  ·  ' + runway + ' queren' : 'Z  ·  Auf ' + runway + ' rollen',
      ]
    if (this.occupied && this.approachingHold && this.holdAt - this.s < 30)
      return [
        'Halt ' + this.halt + '  ·  ' + distance(Math.max(0, this.holdAt - this.s)),
        runway + ' belegt  ·  ' + (this.assist ? this.traffic.spec.reg : 'B · Bremsen'),
      ]
    if (this.approachingHold && this.holdAt - this.s < 22)
      return [
        'Halt ' + this.halt,
        distance(Math.max(0, this.holdAt - this.s)) +
          '  ·  ' +
          (this.assist ? 'Anhalten' : 'B  ·  Bremsen'),
      ]
    if (this.ready && this.arrival)
      return [stand, f.speed > 0.05 ? 'Anhalten' : 'Checkliste K  ·  Abstellen']
    if (!this.arrival && f.systems.parking)
      return [this.stand + '  →  ' + runway, 'Checkliste K  ·  Rollkarte M']
    if (this.braking && !this.assist)
      return [
        'Abbremsen',
        'B  ·  Abzweigung ' + this.layout.tag + (this.exit + 1) + ' in ' + distance(d),
      ]
    if (this.nearStand && this.assist && this.distance < 10)
      return [
        stand,
        this.distance < 1 ? 'Stopp' : this.distance.toFixed(1).replace('.', ',') + ' m  ·  Einweiser',
      ]
    if (this.nearStand && this.distance < 6.25)
      return [stand, f.speed > 0.7 ? 'S + B  ·  Anhalten' : 'Zum Einweiser ausrichten']
    if (this.miss > 13) return ['Zur Rollspur', distance(this.miss) + '  ·  Rollkarte M']
    if (Math.abs(this.error) > 2.2) return ['Umkehren', dest + '  ·  Rollkarte M']
    const title = turn ? (turn.right ? '↱  Rechts' : '↰  Links') + '  ·  ' + turn.label : dest
    const info =
      (turn ? (d < 2 ? 'Jetzt' : 'in ' + distance(d)) : distance(d)) +
      '  ·  ' +
      (this.overspeed ? 'B  ·  Bremsen' : this.limit + ' kt')
    return [title, info]
  }
}
