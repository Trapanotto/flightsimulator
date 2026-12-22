import { fleet } from '../flight/data.js'
import { clamp } from '../engine/math.js'
import { roundPath, atDistance } from '../flight/taxi.js'

const smooth = (x) => clamp(x) ** 2 * (3 - 2 * clamp(x))

// Rates in simulation seconds. Braking envelopes include the entrance to
// each bend and the current clearance limit, even after a long pause.
export function roll(ai, path, dt, until, max, reverse = false) {
  const left = Math.max(0, until - ai.distance)
  const brake = reverse ? 0.75 : 1.42
  let limit = Math.min(max, Math.sqrt(2 * brake * left))
  for (const turn of path.turns) {
    if (turn.end < ai.distance) continue
    const radius = ((turn.end - turn.start) * 2) / Math.PI
    limit = Math.min(
      limit,
      Math.sqrt(1.21 * radius + 2 * brake * Math.max(0, turn.start - ai.distance)),
    )
  }
  const v = clamp(limit, Math.max(0, ai.speed - 2.25 * dt), ai.speed + (reverse ? 0.65 : 1.03) * dt)
  const step = Math.min(left, (ai.speed + v) * dt * 0.5)
  ai.distance += step
  ai.wheelTravel = (ai.wheelTravel ?? 0) + (reverse ? -step : step)
  ai.speed = step >= left ? 0 : v
  const { a, b, da, db } = atDistance(path, ai.distance)
  ai.a = a
  ai.b = b
  const front = atDistance(path, ai.distance + 2.2),
    back = atDistance(path, ai.distance - 2.2)
  ai.yaw = Math.atan2(db, da) + (reverse ? Math.PI : 0)
  if (Math.hypot(front.a - back.a, front.b - back.b) > 0.1)
    ai.yaw = Math.atan2(front.b - back.b, front.a - back.a) + (reverse ? Math.PI : 0)
  ai.steer =
    Math.atan2(front.db * back.da - front.da * back.db, front.db * back.db + front.da * back.da) *
    (reverse ? -1 : 1)
  return step >= left
}

// Reserve enough room for the TBM on the centreline, with extra room for
// the swept wing of a turning airliner. Ignore traffic behind the tail.
export function clearUntil(ai, path, own, until) {
  if (!own) return until
  const radius = ai.spec.span * 0.52 + 9
  if (Math.hypot(ai.a - own.along, ai.b - own.side) > radius + 52) return until
  const { da, db } = atDistance(path, ai.distance)
  if ((own.along - ai.a) * da + (own.side - ai.b) * db < -0.2) return until
  for (let d = 0; d <= 48; d += 2) {
    const point = atDistance(path, ai.distance + d)
    if (Math.hypot(point.a - own.along, point.b - own.side) < radius)
      return Math.min(until, ai.distance + Math.max(0, d - 2))
  }
  return until
}

export class StandDeparture {
  constructor(strip, plan) {
    this.id = 'departure-' + strip.code
    this.strip = strip
    this.spec = { ...fleet.find((a) => a.id === 'jet'), reg: 'HB-SUN' }
    const { lane, dock, width, radius, exits, stands } = plan
    const { a, b, label } = stands[1]
    this.stand = label
    this.stage = 'parked'
    this.parked = this.visible = true
    this.a = a
    this.b = b
    this.yaw = -Math.PI / 2
    this.pitch = this.speed = this.agl = this.distance = 0
    this.wheelTravel = 0
    this.gear = 1
    this.entry = lane > 0 ? dock : exits[2]
    this.stopOffset = strip.width * 0.5 + plan.half + 5
    this.sign = -1
    this.layout = plan
    this.alpine = lane > 0
    const line = -width - 5
    this.reverse = roundPath([
      [a, b],
      [a, line, 10, 'Pushback'],
      [a + 20, line],
    ])
    this.tugGap = 10.12
    this.retreat = roundPath([
      [a + 20 - this.tugGap, line],
      [a, line, 5.7, label],
      [a, b - 9],
    ])
    this.tug = { a, b: b - this.tugGap, yaw: Math.PI * 0.5 }
    this.route = roundPath([
      [a + 20, line],
      [dock, line, 12, 'Vorfeld'],
      ...(lane > 0
        ? []
        : [
            [dock, lane, radius, 'E4'],
            [this.entry, lane, radius, 'E3'],
          ]),
      [this.entry, 0, radius, strip.number],
      [this.entry + 55, 0],
    ])
    const turn = this.route.turns.at(-1)
    this.holdAt = turn.start + ((turn.end - turn.start) * 2) / Math.PI - this.stopOffset - 10
  }
  get runway() {
    return ['lineup', 'takeoff'].includes(this.stage) || (this.stage === 'climb' && this.agl < 25)
  }
  get reserved() {
    return this.runway
  }
  get busy() {
    return !this.parked && this.visible && this.agl < 25
  }
  step(dt, own, arrival) {
    if (this.parked || !this.visible) return
    const { dock, width, spacing } = this.layout
    if (this.stage === 'pushback') {
      const until = clearUntil(this, this.reverse, own, this.reverse.length)
      const done = roll(this, this.reverse, dt, until, 2, true)
      this.tug.a = this.a + Math.cos(this.yaw) * this.tugGap
      this.tug.b = this.b + Math.sin(this.yaw) * this.tugGap
      this.tug.yaw = this.yaw + Math.PI
      if (done && until === this.reverse.length) {
        this.stage = 'disconnect'
        this.distance = this.separation = 0
      }
      return
    }
    if (this.stage === 'disconnect') {
      this.separation += dt
      if (this.separation >= 1.8) {
        this.tug.distance ??= 0
        this.tug.speed ??= 0
        const clear = roll(this.tug, this.retreat, dt, this.retreat.length, 3.3, true)
        if (clear) this.stage = 'taxi'
      }
      return
    }
    if (this.stage === 'takeoff' || this.stage === 'climb') {
      const delta = Math.min(dt * 3.46, 87 - this.speed)
      this.a += dt * (this.speed + delta * 0.5)
      this.wheelTravel += dt * (this.speed + delta * 0.5)
      this.speed += delta
      this.pitch = 0.138 * smooth((this.speed - 48) / 11)
      if (this.speed > 55) {
        this.stage = 'climb'
        this.agl += dt * 9.5 * smooth((this.speed - 55) / 8)
        this.gear = 1 - smooth((this.agl - 12) / 20)
        if (this.a - this.entry > 4350) {
          this.visible = false
          this.stage = 'departed'
        }
      }
      return
    }
    if (this.stage === 'holding') {
      const onRunway =
        own &&
        Math.abs(own.side) < this.stopOffset + 5 &&
        own.along > -150 &&
        own.along < this.strip.length + 80
      if (onRunway || arrival.reserved || arrival.crossing || arrival.blockDeparture) {
        this.pause = 0
        return
      }
      this.pause += dt
      if (this.pause > 3.5) this.stage = 'lineup'
      return
    }
    const lining = this.stage === 'lineup'
    let until = lining ? this.route.length : this.holdAt
    // A pushed aircraft yields to the returning player before crossing
    // stand 5. The towing vehicle retreats completely into the vacant bay.
    if (
      own &&
      own.side > -width - 19 &&
      own.along > dock - 56 &&
      own.along < dock + 1.62 * spacing &&
      own.side < width
    )
      until = Math.min(until, spacing * 0.56 + 20)
    until = clearUntil(this, this.route, own, until)
    if (roll(this, this.route, dt, until, this.alpine ? 6 : 8.5)) {
      if (lining && until === this.route.length) this.stage = 'takeoff'
      else if (!lining && until === this.holdAt) {
        this.stage = 'holding'
        this.pause = 0
      }
    }
  }
}
