import { airports, fleet } from '../flight/data.js'
import { clamp } from '../engine/math.js'
import { apronFor, localPosition } from './apron.js'
import { FieldTraffic, chartTargets } from './field-traffic.js'

// Local game traffic is dispatched in simulation time. The same conditions
// and seed are replayable offline. No wall time or live timetable is used.
const smooth = (x) => clamp(x) ** 2 * (3 - 2 * clamp(x))
const duration = 49
const outboundTime = 42
const end = 4350

// A runway-only movement also works at fields without a modelled apron.
// Touch down, run on the centreline and climb away. A new conflict on
// approach causes a climb from the present height, without touching down.
class Transit {
  constructor(strip) {
    this.strip = strip
    this.id = 'circuit-' + strip.code
    this.spec = { ...fleet.find((s) => s.id === 'jet'), reg: 'HB-ORA' }
    this.b = this.yaw = this.distance = 0
    this.visible = this.reserved = false
    this.stage = 'idle'
  }
  begin(time) {
    this.start = time
    this.visible = this.reserved = true
    this.waveoff = null
    this.gear = 1
    this.distance = this.compression = 0
    this.stage = 'approach'
  }
  step(time, conflict) {
    if (!this.visible) return
    const t = time - this.start
    const touchdown = 30
    const rollout = 6
    const v = 54
    const threshold = Math.min(175, this.strip.length * 0.14)
    const pitch = 0.023 + 0.054 * smooth((t - touchdown + 3) / 3)
    const height =
      v * 0.061 * (Math.max(0, touchdown - t - 3) + Math.min(3, Math.max(0, touchdown - t)) ** 2 / 6)
    if (conflict && t < touchdown && this.waveoff == null) {
      this.waveoff = t
      this.rise = height
      this.nose = pitch
    }
    const liftoff = this.waveoff ?? touchdown + rollout
    const climb = Math.max(0, t - liftoff)
    this.a =
      threshold + v * (t - touchdown) + Math.min(23, climb) * 0.55 * (climb + Math.max(0, climb - 23))
    this.speed = v + Math.min(23, climb) * 1.1
    this.seconds = Math.max(0, Math.ceil(duration - t))
    if (t < liftoff) {
      const groundTime = Math.max(0, t - touchdown)
      this.stage = t < touchdown - 3 ? 'approach' : t < touchdown ? 'flare' : 'rollout'
      this.agl = height
      this.pitch = pitch * (1 - smooth(groundTime / 1.6)) + 0.07 * smooth((groundTime - 4) * 0.5)
      this.distance = groundTime * v
      this.compression = 0.046 * smooth(groundTime / 0.3)
    } else {
      this.stage = this.waveoff == null ? 'climb' : 'goAround'
      this.agl =
        (this.waveoff == null ? 0 : this.rise) + 8.9 * (climb > 2 ? climb - 1 : 0.25 * climb * climb)
      const low = this.waveoff == null ? 0.07 : this.nose
      this.pitch = low + (0.13 - low) * smooth(climb / 2.8)
      this.gear = 1 - smooth((climb - 3) * 0.29)
      this.compression = this.waveoff == null ? 0.046 * (1 - smooth(climb * 0.79)) : 0
      if (t >= duration || this.waveoff != null) this.reserved = false
      if (this.a > end) {
        this.visible = false
        this.stage = 'departed'
      }
    }
  }
}

// Estimate how soon the player's current track threatens the runway. Track
// distance as well as lateral error so an early turn from a custom waypoint,
// an improvised final, or a missed approach also enters the protected area.
function observe(strip, f, t, atDestination) {
  const p = strip.relative(f.pos[0], f.pos[2])
  const { along, side } = p
  const d = Math.hypot(Math.min(along, 0) + Math.max(0, along - strip.length), side)
  const low = f.pos[1] - airports[strip.code][5] < 95
  const onRunway = (f.onGround || low) && d < strip.width / 2 + 5
  const passedHold = t?.holdAt != null && !t.approachingHold && t.miss < 9
  const entering = passedHold && !t.arrival && f.onGround
  const crossing = passedHold && t.arrival && t.crossing && Math.abs(side) < strip.width / 2 + 28
  const speed = Math.max(1, f.speed)
  const yaw = f.heading - strip.heading
  const closing = -(Math.cos(yaw) * (along - clamp(along, 0, strip.length)) + Math.sin(yaw) * side)
  const eta = atDestination && !f.onGround && (closing > -0.15 * d || d < 1250) ? d / speed : Infinity
  return { onRunway, eta, protected: !!(onRunway || entering || crossing) }
}

// Estimate travel to the player's next stop from the actual measured
// path. Merge adjacent braking zones instead of charging twice for a
// chicane. The request is then fixed: a slower or faster human may find
// the runway already empty, while another request is still waiting.
export function taxiEstimate(t) {
  const distance = Math.max(0, t.holdAt - t.s)
  let slow = 0,
    accounted = t.s
  for (const turn of t.route.turns) {
    if (turn.start >= t.holdAt) break
    const a = Math.max(accounted, turn.start - 53)
    const b = Math.min(t.holdAt, turn.end + 20)
    if (b <= a) continue
    slow += b - a
    accounted = b
  }
  return (distance - slow) / 9 + slow / 3.5 + 7.5
}

const descriptions = {
  approach: 'im Anflug',
  flare: 'setzt auf',
  rollout: 'auf der Piste',
  exit: 'rollt ab',
  goAround: 'startet durch',
  pushback: 'im Pushback',
  disconnect: 'kuppelt ab',
  taxi: 'rollt',
  holding: 'am Rollhalt',
  lineup: 'rollt auf',
  takeoff: 'startet',
  climb: 'steigt',
  docking: 'rollt ein',
  crossing: 'quert die Piste',
  waiting: 'wartet',
}

// One coordinator per active runway. Traffic requests can wait for a safe
// slot, even after the scheduled time. A player already cleared at a stop
// bar always goes before the next request.
export class JourneyTraffic {
  constructor(strip, destination, time, stats) {
    this.strip = strip
    this.destination = destination
    this.enabled = true
    this.clock = time
    this.stats = stats
    this.local = apronFor(strip.code) ? new FieldTraffic(strip) : null
    this.transit = new Transit(strip)
    this.departure = this.local?.departure
    this.alpine = false
    this.flights = this.local ? [...this.local.flights, this.transit] : [this.transit]
    if (this.local) {
      const { layout, alpine, entry, sign, stopOffset } = this.local
      Object.assign(this, { layout, alpine, entry, sign, stopOffset })
      if (alpine && !destination) this.sign = -1
    }
    // Simulated traffic banks are staggered between airports. At the
    // origin the departure and landing requests run on independent clocks.
    this.offset = (strip.code.charCodeAt(3) * 11 + Math.floor(time / 19)) % 17
    this.passDue = time + 9 + this.offset
    this.cooldown = time
    this.stage = 'idle'
    this.visible = this.reserved = false
    this.seconds = this.queued = 0
    this.waiting = false
  }
  get spec() {
    return this.focus?.spec ?? this.local?.spec ?? this.transit.spec
  }
  get a() {
    return this.focus?.a
  }
  get b() {
    return this.focus?.b
  }
  get speed() {
    return this.focus?.speed
  }
  get status() {
    if (this.focus) return this.spec.reg + ' · ' + (descriptions[this.stage] ?? this.stage)
    if (this.protected) return 'Eigener Flug'
    return this.queued ? 'Verkehr wartet' : 'Piste frei'
  }
  get snapshot() {
    const s = this.stats
    return {
      ...s,
      wait: Math.round(s.wait),
      status: this.status,
      occupied: this.reserved,
      owner: this.reserved ? this.spec.reg : null,
      stage: this.stage,
      seconds: this.seconds,
      queued: this.queued,
      arrival: this.local?.stage ?? null,
      departure: this.departure?.stage ?? null,
      transit: this.transit.stage,
      protected: this.protected,
    }
  }
  get mapTargets() {
    return this.enabled ? chartTargets(this.flights) : []
  }
  audioTargets(targets, heightAt) {
    if (!this.enabled) return targets
    const mix = this.local?.audioTargets(targets, heightAt) ?? targets
    const a = this.transit
    if (!a.visible) return mix
    const [x, z] = localPosition(this.strip, a.a, a.b)
    const h = heightAt([x, 0, z])
    return h == null
      ? mix
      : [...mix, { id: a.id, spec: a.spec, pos: [x, h + a.agl + a.spec.clearance, z] }]
  }
  request(time, f, t, obs) {
    const a = this.local,
      d = this.departure,
      p = this.transit
    const dest = this.destination
    const ownOutbound = t && !t.arrival
    const airborneExit = !dest && !t && !f.onGround && f.pos[1] > airports[this.strip.code][5] + 120
    const parked = dest && !t && f.onGround && f.systems.parking && !obs.onRunway
    if (a && this.arrivalDue == null) {
      if (t?.approachingHold && ((ownOutbound && f.speed > 1) || (t.leftRunway && !obs.onRunway))) {
        const eta = taxiEstimate(t)
        this.arrivalDue = time + Math.max(2, eta - a.flightTime * 0.72) + this.offset * 0.55
      } else if (airborneExit || parked || (dest && !this.alpine && obs.eta > 150 && !f.onGround)) {
        this.arrivalDue = time + this.offset
      }
    }
    if (d?.parked) {
      const clearGate = dest
        ? parked ||
          (t?.arrival &&
            t.miss < 6 &&
            t.remaining < 210 &&
            (!this.alpine || t.cleared || !t.approachingHold))
        : this.alpine
          ? !f.onGround
          : (ownOutbound && t.s > 95) || (airborneExit && a.parked)
      // No conflicting directions on the common E3/E4 segment.
      const clearLane = this.alpine ? !a.crossing : a.parked || !a.visible
      if (clearGate && clearLane) {
        d.parked = false
        d.stage = 'pushback'
      }
    }
    this.queued = 0
    const due = a && a.start == null && this.arrivalDue != null && time >= this.arrivalDue
    if (due) this.queued++
    if (d?.stage === 'holding') this.queued++
    const busy =
      obs.protected || p.reserved || a?.reserved || a?.crossing || d?.runway || time < this.cooldown
    if (busy || t?.pending) return
    // The waiting player may request immediate release in a gap. Never
    // add a second movement in front of an aircraft already at the stop.
    if (t?.holding) return
    if (due && obs.eta > a.releaseTime + 29 && !d.busy) {
      a.start = time
      a.visible = true
      this.queued--
      return
    }
    // A training circuit can fill a sufficient gap in the flow. Leave
    // a buffer on either side for a direct arrival or a slower takeoff.
    const distant = ownOutbound && t.holdAt - t.s > 825
    const flying =
      !f.onGround &&
      (!a || (dest && this.alpine)) &&
      (dest || f.pos[1] > airports[this.strip.code][5] + 120)
    if (
      (distant || flying || parked) &&
      time >= this.passDue &&
      !p.visible &&
      obs.eta > duration + 35 &&
      !d?.busy &&
      !due
    ) {
      p.begin(time)
      this.passDue = time + 166 + this.offset
    }
  }
  update(f, t) {
    const time = f.time,
      dt = Math.max(0, time - this.clock)
    this.clock = time
    if (t) t.traffic = this
    const obs = observe(this.strip, f, t, this.destination)
    this.protected = obs.protected
    const a = this.local,
      d = this.departure,
      p = this.transit
    this.request(time, f, t, obs)
    if (a) {
      // A blocked runway or a direct approach holds a queued departure
      // even if the player is airborne and has no TaxiRoute yet.
      a.blockDeparture =
        p.reserved ||
        obs.protected ||
        obs.eta < outboundTime + 30 ||
        !!t?.pending ||
        !!t?.holding ||
        time < this.cooldown
      a.conflict = obs.protected || obs.eta < Math.max(15, a.releaseTime - (time - a.start) + 10)
      a.update(f, null, true)
    }
    p.step(time, obs.protected || obs.eta < Math.max(12, duration - (time - p.start) + 9))
    const active = a?.reserved || a?.crossing ? a : d?.runway ? d : p.reserved ? p : null
    const preference =
      active ??
      [a, d, p].find((/** @type {any} */ v) => v?.visible && !v.parked && v.stage !== 'waiting')
    const occupied = !!active
    if (this.reserved && !occupied) this.cooldown = time + 8
    if (d?.runway && this.takeoff == null) this.takeoff = time
    const act = /** @type {any} */ (active)
    this.seconds =
      active === d && d
        ? Math.ceil(Math.max(1, outboundTime - (time - this.takeoff)))
        : act?.crossing
          ? Math.ceil(Math.max(1, (act.b + act.stopOffset + 14) / Math.max(1, act.speed)))
          : (act?.seconds ?? 0)
    this.focus = preference
    this.stage = preference?.stage ?? 'idle'
    this.visible = !!preference
    this.reserved = occupied
    if (t?.holding && occupied) {
      if (!this.waiting) this.stats.holds++
      this.waiting = true
      this.stats.wait += dt
    }
    if (!t?.holding) this.waiting = false
    for (const flight of this.flights) {
      if (flight.stage === flight.lastStage) continue
      if (flight.stage === 'goAround') this.stats.goArounds++
      if (flight.stage === 'rollout' || flight.stage === 'takeoff') this.stats.movements++
      flight.lastStage = flight.stage
    }
  }
}

// Keep the counters for each field visited in the journey log. An explicit
// cancellation, diversion or handover drops the parked and moving colliders
// together with the corresponding runway-local coordinate system.
export class JourneyFields {
  constructor() {
    this.visits = []
  }
  leave(t) {
    if (t) t.traffic = null
    if (this.current) this.current.enabled = false
    this.current = null
  }
  update(v, f, enabled) {
    const strip = v.strip
    const range = this.current?.strip === strip ? 15400 : 14000
    const near = Math.hypot(f.pos[0] - strip.x, f.pos[2] - strip.z) < range
    if (!enabled || !near || this.current?.strip !== strip) this.leave(v.taxi)
    if (!enabled || !near) return
    if (!this.current) {
      let stats = this.visits.find((s) => s.code === strip.code)
      if (!stats) {
        stats = {
          code: strip.code,
          runway: strip.number,
          movements: 0,
          holds: 0,
          goArounds: 0,
          wait: 0,
        }
        this.visits.push(stats)
      }
      this.current = new JourneyTraffic(strip, strip === v.path.dest, f.time, stats)
    }
    this.current.update(f, v.taxi)
  }
  report() {
    return this.visits.map((s) => ({ ...s, wait: Math.round(s.wait) }))
  }
}
