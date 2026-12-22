import { clearUntil, roll, StandDeparture } from './stand-traffic.js'
import { apronPlan, localPosition } from './apron.js'
import { airports, fleet } from '../flight/data.js'
import { clamp, mix } from '../engine/math.js'
import { atDistance, roundPath } from '../flight/taxi.js'

// The flight chart consumes geographic positions from the local grid.
// Its altitude is nominal. The renderer and sound still sample the mesh.
export function chartTargets(flights) {
  const targets = []
  for (const ai of flights) {
    if (!ai.visible || ai.parked) continue
    const [x, z] = localPosition(ai.strip, ai.a, ai.b)
    targets.push({
      id: ai.spec.reg,
      heading: ai.strip.heading + ai.yaw,
      pos: [x, airports[ai.strip.code][5] + ai.agl + ai.spec.clearance, z],
    })
  }
  return targets
}

// Coordinated local traffic in the game's stand-to-stand exercise. All motion uses
// simulation seconds, including when the tab pauses or frames are skipped.
const smooth = (x) => clamp(x) ** 2 * (3 - 2 * clamp(x))
export class FieldTraffic {
  constructor(strip) {
    this.strip = strip
    this.id = 'arrival-' + strip.code
    this.alpine = strip.code === 'LSZS'
    this.layout = apronPlan(strip)
    this.departure = new StandDeparture(strip, this.layout)

    const destination = this.layout.stands[2]
    this.stand = destination.label
    this.parked = false
    const line = -this.layout.width - 5
    this.spec = fleet.find((s) => s.id === (this.alpine ? 'jet' : 'liner'))
    const { exits, lane, half, radius, dock } = this.layout
    this.entry = this.alpine ? dock : exits[0]
    this.sign = this.alpine ? 1 : -1
    this.stopOffset = strip.width / 2 + half + 5
    this.exit = this.layout.tag + '3'
    this.stage = 'idle'
    this.reserved = false
    this.visible = false
    this.conflict = null
    this.blockDeparture = false
    this.threshold = this.alpine ? 185 : 325
    this.approach = this.alpine ? 1420 : 1980
    this.v0 = this.alpine ? 55 : 70
    this.v1 = this.alpine ? 6.6 : 8.1
    this.flightTime = (this.threshold + this.approach) / this.v0
    this.route = roundPath([
      [this.threshold, 0],
      [exits[2], 0, radius, this.exit],
      [exits[2], lane, radius, 'Rollweg ' + this.layout.tag],
      [dock, lane, radius, this.alpine ? 'S2' : 'E4'],
      [dock, line, this.alpine ? 11 : 17, 'Vorfeld'],
      [destination.a, line, this.alpine ? 11 : 18, this.stand],
      [destination.a, destination.b],
    ])
    const arc = this.route.turns[0]
    this.crossAt =
      this.route.turns[2].end + lane - radius - this.stopOffset - this.spec.length * 0.5 - 4
    this.rollTime = (2 * arc.start) / (this.v0 + this.v1)
    // The runway remains reserved until the tail has passed the far side
    // of the hold bar with a margin, regardless of the current camera.
    this.vacateAt = arc.end + this.stopOffset + this.spec.length / 2 + 4 - radius
    this.releaseTime = this.flightTime + this.rollTime + (this.vacateAt - arc.start) / this.v1
  }
  get flights() {
    return [this, this.departure]
  }
  get mapTargets() {
    return this.enabled ? chartTargets(this.flights) : []
  }
  audioTargets(targets, heightAt) {
    let result = targets
    for (const ai of this.flights) {
      if (!ai.visible || ai.parked || ai.stage === 'waiting') continue
      const [x, z] = localPosition(ai.strip, ai.a, ai.b)
      const ground = heightAt([x, 0, z])
      if (ground == null) continue
      const pos = [x, ground + ai.agl + ai.spec.clearance, z]
      if (result === targets) result = targets.slice()
      result.push({ id: ai.id, spec: ai.spec, pos })
    }
    return result
  }
  taxi(dt, own) {
    if (this.parked) return
    this.distance ??= this.vacateAt
    const far = this.route.length
    let until = far
    if (this.alpine && this.distance <= this.crossAt) {
      // On S2 the arrival follows behind the TBM. Leave the opposite
      // side of the crossing free until the other Citation has climbed out.
      if (this.departure.busy || (own && own.side > -this.layout.width - 17)) until = this.crossAt
    }
    until = clearUntil(this, this.route, own, until)
    const docking = this.distance >= this.route.turns[3].start
    const done = roll(this, this.route, dt, until, docking ? 3.5 : this.v1)
    this.crossing = this.alpine && this.distance > this.crossAt && this.b > -this.stopOffset - 14
    this.parked = done && until === far
    this.stage = done ? 'waiting' : docking ? 'docking' : this.crossing ? 'crossing' : 'taxi'
  }
  get status() {
    return (
      this.spec.reg +
      ' · ' +
      ({
        approach: 'im Anflug',
        flare: 'setzt auf',
        rollout: 'bremst',
        exit: 'verlässt ' + this.strip.number,
        goAround: 'startet durch',
        taxi: 'zum Stand ' + this.stand,
        docking: 'rollt ein',
        crossing: 'quert die Piste',
        waiting: this.parked ? 'am Stand ' + this.stand : 'wartet',
      }[this.stage] ?? '')
    )
  }
  update(f, t, enabled) {
    const previous = this.clock ?? f.time
    this.clock = f.time
    this.enabled = enabled
    const assigned = t && t.arrival === this.alpine
    if (t) t.traffic = enabled ? this : null
    if (!enabled) {
      this.visible = this.reserved = this.crossing = false
      if (this.start != null) this.stage = 'cancelled'
      if (!this.departure.parked) this.departure = new StandDeparture(this.strip, this.layout)
      return
    }
    if (this.stage === 'cancelled') return
    const own = f.onGround ? this.strip.relative(f.pos[0], f.pos[2]) : null
    const dep = this.departure
    if (
      dep.parked &&
      t?.arrival &&
      t.miss < 6 &&
      t.remaining < 210 &&
      (this.alpine
        ? (t.cleared || !t.approachingHold) &&
          t.leftRunway &&
          this.visible &&
          !this.reserved &&
          !this.crossing
        : this.parked)
    ) {
      dep.parked = false
      dep.stage = 'pushback'
    }
    const dt = Math.max(0, f.time - previous)
    if (dep.visible && !dep.parked) {
      for (let remain = dt; remain > 0; remain -= 0.1) dep.step(Math.min(remain, 0.1), own, this)
    }
    if (this.start == null) {
      if (
        !assigned ||
        !t.approachingHold ||
        t.miss > 5 ||
        !f.onGround ||
        f.speed > 12 ||
        (this.alpine && !t.leftRunway) ||
        t.holdAt - t.s > (this.alpine ? 45 : 63)
      )
        return
      this.start = f.time
      this.visible = true
    }
    const elapsed = Math.max(0, f.time - this.start)
    const tau = elapsed - this.flightTime
    this.seconds = Math.max(0, Math.ceil(this.releaseTime - elapsed))
    const { along, side } = this.strip.relative(f.pos[0], f.pos[2])
    // A pilot may cut the taxi route before reaching the hold. The
    // approaching aircraft then climbs out rather than landing on traffic.
    if (
      this.waveoff == null &&
      tau < 0 &&
      (this.conflict ??
        (Math.abs(side) < this.strip.width / 2 + 5 && along >= -50 && along <= this.strip.length))
    ) {
      this.waveoff = elapsed
      this.goHeight = this.agl ?? 0
      this.goPitch = this.pitch ?? 0.023
    }
    if (this.waveoff != null) {
      const time = elapsed - this.waveoff
      this.a = this.threshold + tau * this.v0 + time * time * 0.62
      this.speed = this.v0 + time * 1.24
      this.distance = 0
      this.gear = 1 - smooth((time - 3) / 3.4)
      this.b = 0
      this.yaw = 0
      this.agl = this.goHeight + 7.7 * (time > 2 ? time - 1 : 0.25 * time * time)
      this.pitch = mix(this.goPitch, 0.124, smooth(time / 1.75))
      this.stage = 'goAround'
      this.reserved = false
      this.visible = time < 38
      return
    }
    this.reserved = elapsed < this.releaseTime
    if (!this.reserved) {
      if (this.wheelTravel == null) {
        this.distance = this.wheelTravel = this.vacateAt
        this.speed = this.v1
        this.agl = this.pitch = 0
        this.compression = 0.049
        this.taxi(0, own)
      }
      for (
        let remain = Math.min(dt, elapsed - this.releaseTime);
        remain > 0 && !this.parked;
        remain -= 0.1
      )
        this.taxi(Math.min(0.1, remain), own)
      return
    }
    if (tau < 0) {
      this.stage = tau < -3 ? 'approach' : 'flare'
      this.a = this.threshold + tau * this.v0
      this.b = this.yaw = this.distance = 0
      this.speed = this.v0
      const rise = Math.min(3, -tau)
      const slope = this.alpine ? 0.07 : 0.056
      this.agl = (Math.max(0, -tau - 3) + (rise * rise) / 6) * this.v0 * slope
      this.pitch = 0.024 + 0.065 * smooth((tau + 3) / 3)
      return
    }
    const arc = this.route.turns[0]
    if (tau < this.rollTime) {
      this.stage = 'rollout'
      this.speed = mix(this.v0, this.v1, tau / this.rollTime)
      this.distance = (tau * (this.v0 + this.speed)) / 2
    } else {
      this.speed = this.v1
      this.distance = arc.start + (tau - this.rollTime) * this.v1
      this.stage = 'exit'
    }
    this.agl = 0
    const { a, b } = atDistance(this.route, this.distance)
    const front = atDistance(this.route, this.distance + 2.2),
      back = atDistance(this.route, this.distance - 2.2)
    this.a = a
    this.b = b
    this.yaw = Math.atan2(front.b - back.b, front.a - back.a)
    this.steer = Math.atan2(
      front.db * back.da - front.da * back.db,
      front.db * back.db + front.da * back.da,
    )
    this.pitch = 0.089 * (1 - smooth(tau / 2.55))
    this.compression = 0.049 * smooth(tau / 0.18) + 0.088 * Math.sin(tau * 7) * Math.exp(-2.8 * tau)
  }
}
