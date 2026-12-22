import { clamp, DEG } from '../engine/math.js'
import { pad } from './data.js'
import { TaxiRoute } from './taxi.js'
import { FieldTraffic } from '../world/field-traffic.js'

// A fictional training circuit for the game, expressed in local runway axes.
// The intermediate turn anticipation varies with speed, the last two gates
// require actual alignment with the runway. No steering input is applied.
export class Circuit {
  constructor(strip, full = false) {
    this.alpine = strip.code === 'LSZS'
    this.full = full && (strip.code === 'LSZH' || this.alpine)
    this.stand = this.alpine ? 'S5' : 'E5'
    this.taxi = this.full ? new TaxiRoute(strip) : null
    this.fieldTraffic = this.full ? new FieldTraffic(strip) : null
    this.phase = this.full ? 'outbound' : 'departure'
    this.record = null
    this.takeoff = null
    this.strip = strip
    this.index = 0
    this.visible = true
    this.result = null
    this.finished = false
    // The western bends follow the lower shoulder of the Engadin.
    // Keep the approach left of the ridge south of the threshold until
    // there is room to align. All heights here are metres above sea level.
    /** @type {Array<[string, number, number, number]>} */
    const points = this.alpine
      ? [
          ['Abflug', 3050, 0, 2110],
          ['Querabflug', 3050, -1150, 2230],
          ['Gegenanflug', -4550, -1180, 2230],
          ['Queranflug', -4550, -330, 2050],
          ['Endanflug', -1750, -155, 1850],
          ['Aufsetzen', 225, 0, 1706],
        ]
      : [
          ['Abflug', 4700, 0, 825],
          ['Querabflug', 4700, -2780, 825],
          ['Gegenanflug', -4280, -2780, 825],
          ['Queranflug', -4280, 0, 705],
          ['Endanflug', -1900, 0, 559],
          ['Aufsetzen', 320, 0, 424],
        ]
    this.points = points.map(([label, along, side, alt]) => ({
      label,
      along,
      side,
      alt,
      x: strip.x + along * strip.dx - side * strip.dz,
      z: strip.z + along * strip.dz + side * strip.dx,
    }))
  }
  get target() {
    return this.points[this.index]
  }
  checklist(f) {
    const s = f.systems
    const t = this.taxi
    if (this.alpine && t && !t.arrival && !s.parking && s.running) {
      const checks = s.checklist(f)
      if (checks.items.every((row) => row[2]))
        return {
          title: 'Zur Piste 03',
          items: [
            ['Über P zur Haltelinie', 'M', t.holding || !t.approachingHold || t.holdAt - t.s < 8],
            ['Vor der Piste anhalten', 'B', t.holding || !t.approachingHold],
            ['Auf Piste 03 ausrichten', t.holding ? 'Z' : 'M', t.ready && !t.assist],
          ],
        }
    }
    if (t?.arrival && !t.ready)
      return {
        title: 'Zurück zum Stand',
        items: [
          ['Klappen einfahren', 'flaps', s.flapPosition < 0.02],
          ['Landescheinwerfer aus', 'landing', !s.landing],
          ...(t.crossing
            ? [
                ['Über S' + (t.exit + 1) + ' abrollen', 'M', !!t.leftRunway],
                ['Am Halt S2 anhalten', 'B', t.holding || !t.approachingHold],
                ...(t.occupied ? [[t.traffic.status, 'Warten', false]] : []),
                [
                  'Piste 03 nach P queren',
                  t.pending ? 'Aktiv' : t.holding ? 'Z' : 'M',
                  t.s > t.holdAt + this.strip.width + 26,
                ],
              ]
            : []),
          ['Stand ' + this.stand + ' anrollen', 'M', t.distance < 6.25],
          ['Anhalten', 'B', f.speed < 0.7 && !t.assist && t.distance < 6.25],
        ],
      }
    return s.checklist(f, this.index >= 3 && !this.result)
  }
  update(f, traffic = false) {
    if (f.crashed) return
    this.taxi?.update(f)
    this.fieldTraffic?.update(f, this.taxi, traffic)
    if (this.finished) return
    if (this.taxi) {
      if (!this.taxi.arrival) {
        if (!f.onGround) {
          this.phase = 'failed'
          this.taxi = null
          this.result = { success: false, early: true }
          return
        }
        if (!this.taxi.ready || this.taxi.assist) return
        this.taxi = null
        this.phase = 'departure'
      } else {
        if (!this.taxi.ready) {
          this.phase = 'inbound'
          return
        }
        this.phase = 'parking'
      }
    }
    if (!f.onGround && this.takeoff == null) {
      this.takeoff = { time: f.time, distance: f.distance }
      this.phase = 'flying'
    }
    if (this.result) {
      const s = f.systems
      this.finished =
        this.result.success && f.onGround && s.parking && s.checklist(f).items.every((item) => item[2])
      if (this.finished) {
        this.phase = 'complete'
        this.record = {
          time: f.time,
          airborne: f.touchdown.time - (this.takeoff?.time ?? 0),
          departure: this.takeoff?.distance ?? 0,
          return: f.distance - (this.touchdownDistance ?? 0),
          total: f.distance,
          fuel: s.capacity - s.tank,
          parking: this.taxi?.distance ?? 0,
        }
        this.taxi = null
      }
      return
    }
    const [x, , z] = f.pos
    const { along, side } = this.strip.relative(x, z)
    const { target } = this
    if (f.touchdown && f.onGround && f.systems.wentFlying) {
      const landed = this.strip.relative(f.touchdown.x, f.touchdown.z)
      this.result = {
        ...landed,
        sink: Math.abs(f.touchdown.vs) * 196.85,
        success: landed.inside && this.index === 5,
      }
      this.phase = this.result.success ? 'parking' : 'failed'
      this.touchdownDistance = f.distance
      if (this.full && this.result.success) {
        this.phase = 'inbound'
        this.taxi = new TaxiRoute(this.strip, true, landed)
        this.taxi.update(f, landed)
      }
      return
    }
    if (f.onGround) return
    const dist = Math.hypot(x - target.x, z - target.z)
    const lead = clamp(0.19 * f.speed * f.speed, 470, this.alpine ? 710 : 1150)
    if (
      (this.index < 4 && dist < lead) ||
      (this.index === 4 && along >= -2200 && along < 100 && Math.abs(side) < (this.alpine ? 240 : 205))
    ) {
      this.index++
    }
  }
  guidance(f) {
    const [x, , z] = f.pos
    const pt = this.target
    const { along, side } = this.strip.relative(x, z)
    // Track the centreline beyond the aiming point as the real surface is
    // sloped. The touchdown target must never command a reversal at landing.
    const direction =
      this.index === 5 ? this.strip.heading - Math.atan2(side, 420) : Math.atan2(pt.x - x, z - pt.z)
    const heading = pad(direction * DEG)
    const distance =
      (this.index === 5 ? Math.max(0, pt.along - along) : Math.hypot(pt.x - x, pt.z - z)) / 1000
    let altitude = pt.alt
    if (this.alpine && this.index === 2) altitude = clamp(2100 + (along + 3900) * 0.062, 2100, pt.alt)
    if (this.index >= 4)
      altitude = this.alpine
        ? clamp(1706 + (225 - along) * 0.073, 1706, 2050)
        : clamp(424 + (320 - along) * 0.061, 424, 705)
    return { direction, heading, distance, altitude, along, side }
  }
}
