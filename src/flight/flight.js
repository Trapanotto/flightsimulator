import { gearLayout } from '../aircraft/undercarriage.js'
import { clamp, damp, RAD, angle } from '../engine/math.js'
import { aerobatics } from './aerobatics.js'
import { wheelTurn, loading, groundFactor } from './rigid-flight.js'
import { approach, density, engines, levelThrottle, thrust } from './performance.js'
import { AircraftSystems } from '../aircraft/systems.js'
import { FailureManager } from './failures.js'
const g = 9.81
const weatherGust = [0, 0.014, 0.042, 0.107, 0.033, 0.124, 0.06]
export class Flight {
  constructor(spec, spot, start = 0) {
    this.spec = spec
    this.onGround = start === 1 || start === 3
    this.speed = this.onGround
      ? 0
      : start === 2
        ? approach(spec) / Math.sqrt(density(spot.alt))
        : spec.cruise * 0.84
    this.gamma = start === 2 ? -0.058 : 0
    this.throttle =
      this.onGround || !spec.thrust
        ? 0
        : spec.id === 'heli'
          ? 0.54
          : levelThrottle(spec, this.speed, spot.alt, {
              gamma: this.gamma,
              flap: start === 2 ? 2 : 0,
              gear: +(start === 2 && spec.retract),
            })
    this.systems = new AircraftSystems(start, spec, this.throttle)
    this.pos = [0, spot.alt + (this.onGround ? spec.clearance : 0), 0]
    this.heading = spot.heading * RAD
    this.pitch = this.roll = this.pitchRate = this.rollRate = this.trim = 0
    this.time = 0
    this.distance = 0
    this.touchdown = null
    this.stall = false
    this.crashed = false
    this.gear = !!start || !spec.retract
    this.gearPos = +this.gear
    this.flaps = this.systems.flapPosition
    this.vs = this.speed * Math.sin(this.gamma)
    this.alpha = 0
    this.beta = this.yawRate = 0
    this.dynamics = null
    this.ground = spot.alt - (this.onGround ? 0 : start === 2 ? 225 : 1200)
    this.landed = false
    this.load = 1
    this.spin = 0
    this.wheelAngle = 0
    this.wheelSpeed = this.wheelSlip = 0
    this.wheels = null
    // Wind along the runway while the wheels carry the aircraft, and the
    // ground track left over from the runway just after liftoff.
    this.headwind = 0
    this.carry = null
    this.callout = null
    this.pitotFrozen = null
    this.gearJammed = false
    this.flapsJammed = false
    this.shakeImpulse = 0
    this.iceAccretion = 0
    this.overloadTime = 0
    this.lastEnvelopeWarn = -Infinity
    this.failures = new FailureManager()
    this._sysInput = /** @type {any} */ ({})
    this._carry = [0, 0]
    this.wheelRadius = gearLayout(spec).r
    if (spec.id === 'heli') {
      this.flaps = 0
      this.speed = this.onGround ? 0 : start === 2 ? 23 : 42
      this.pitch = -this.speed / 260
    }
  }
  // `speed` is the wheel speed on the ground and the airspeed in flight.
  get airspeed() {
    return this.onGround ? Math.max(0, this.speed + this.headwind) : this.speed
  }
  // What the airspeed indicator shows: it reads low in thin air.
  get indicated() {
    return this.pitotFrozen != null ? this.pitotFrozen : this.airspeed * Math.sqrt(density(this.pos[1]))
  }
  step(dt, input, settings, terrain) {
    if (this.crashed) return
    const { spec: a, pos: p } = this
    const heli = a.id === 'heli',
      sail = a.id === 'sail'
    const assist = settings.assist
    this.time += dt
    const { time: t } = this
    const windAxis = settings.airMass?.axis ?? settings.live?.axis
    const windX = settings.wind * (windAxis?.[0] ?? 1) || 0,
      windZ = settings.wind * (windAxis?.[1] ?? 0.17) || 0
    const rolling = this.onGround
    this.headwind =
      rolling && !heli ? windZ * Math.cos(this.heading) - windX * Math.sin(this.heading) : 0
    if (terrain !== null) this.ground = terrain
    const gust =
      settings.airMass?.gust != null ? settings.airMass.gust * 0.124 : weatherGust[settings.weather]
    const wet = settings.airMass?.wet ?? +(settings.weather === 3 || settings.weather === 5)
    const verticalWind = this.onGround
      ? 0
      : (settings.airMass?.updraft ?? 0) * clamp((p[1] - this.ground - a.clearance) / 20)
    const turbulence = gust * (Math.sin(t * 2.6) + 0.45 * Math.sin(t * 6.51))
    this.throttle = a.thrust ? clamp(this.throttle + input.power * dt * 0.39) : 0
    const sys = this.systems
    if (sys) {
      sys.step(dt, this, input, settings)
      if (!this.onGround) {
        const risk = settings.live?.icingRisk
        const rate = risk === 'moderate' ? 0.014 : risk === 'light' ? 0.006 : 0
        const protectedIce = Boolean(
          (sys.c172?.pitot && sys.master) || (sys.fleet?.ice && sys.fleet.powered),
        )
        this.iceAccretion = clamp(
          (this.iceAccretion ?? 0) + dt * (protectedIce ? -0.05 : rate > 0 ? rate : -0.02),
        )
        if (!protectedIce && this.iceAccretion > 0.55 && !this.failures.active.has('pitot')) {
          this.failures.trigger('pitot', this, this.time)
        }
      } else {
        this.iceAccretion = Math.max(0, (this.iceAccretion ?? 0) - dt * 0.08)
      }
      this.failures.step(dt, this, settings, this.time)
      const si = this._sysInput
      Object.assign(si, input)
      si.roll = sys.roll
      si.pitch = sys.pitch
      si.yaw = sys.yaw + (sys.cj4?.yaw ?? sys.fleet?.yaw ?? 0)
      si.brake = sys.parking
        ? 1
        : sail && !this.onGround
          ? sys.fleet.brake
          : Math.max(input.brake, sys.fleet?.brake ?? 0)
      input = si
    }
    this.trim = clamp(this.trim + input.trim * dt * 0.06, -0.15, 0.15)
    this.gearPos = damp(this.gearPos, +this.gear, 2.2, dt)
    this.wheelSpeed = damp(
      this.wheelSpeed,
      this.onGround ? this.speed / this.wheelRadius : 0,
      this.onGround ? 27 : 1.32,
      dt,
    )
    this.wheelAngle = (this.wheelAngle + this.wheelSpeed * dt) % (2 * Math.PI)
    this.spin +=
      dt *
      (sys?.tbm
        ? (sys.tbm.rpm * Math.PI) / 30
        : sys?.c172
          ? (sys.c172.rpm * Math.PI) / 30
          : sys?.fleet
            ? (sys.fleet.rpm * Math.PI) / 30
            : (35 + this.throttle * 146) * (sys?.spool ?? 1))
    const s = Math.max(0.1, this.airspeed),
      agl = p[1] - this.ground - a.clearance
    const auth = heli ? 1 : clamp(s / (a.stall * 1.1), 0.12, 1)
    const forceScale = loading(this)
    const free =
      !this.onGround &&
      !heli &&
      (!assist || !!this.path || Math.abs(this.roll) > 1.04 || Math.abs(this.pitch) > 1.04)
    if (!free) {
      const cyclic = heli ? sys.fleet.nr * (sys.fleet.hyd ? 1 : 0.48) : 1
      const bankDemand = this.onGround ? 0 : input.roll * a.agility * auth * cyclic + turbulence
      this.rollRate = damp(this.rollRate, bankDemand, 4.6, dt)
      this.roll += this.rollRate * dt
      if (this.onGround || (assist && (!heli || sys.fleet.sas) && Math.abs(input.roll) < 0.03))
        this.roll = damp(this.roll, 0, this.onGround ? 8 : heli ? 1.75 : 0.92, dt)
      this.roll = clamp(this.roll, -(assist ? 1.14 : 1.54), assist ? 1.14 : 1.54)
    }
    // Limit tyre lateral acceleration at speed, retain tight turns at taxi pace.
    const groundTurn = Math.min(this.speed * 0.12, 0.58, (5.2 - 2.05 * wet) / Math.max(1, this.speed))
    const rudder = input.yaw * (this.onGround ? groundTurn : heli ? 0.91 : 0.21)
    let turn = rudder
    this.wheelBrakeDecel = null
    if (this.onGround && !assist && !heli) turn = wheelTurn(this, dt, rudder, input.brake, settings)
    else if (this.onGround && !heli && this.wheelSlip) {
      // Friction takes time to remove a crosswind component at touchdown.
      const grip = (5.7 - 2.4 * wet) * (1 - 0.43 * input.brake)
      this.wheelSlip -= clamp(this.wheelSlip, -grip * dt, grip * dt)
      if (this.speed < 0.2) this.wheelSlip = 0
    } else this.wheelSlip = 0
    if (heli) {
      turn += sys.fleet.integrate(dt, this, input, settings, verticalWind, turbulence, forceScale, agl)
    } else if (free) {
      aerobatics(this, dt, input, assist, turbulence)
      turn = 0
    } else {
      // Point mass equations in wind axes. Lift follows angle of attack, drag
      // includes the induced component. Control authority falls at low airspeed.
      const rho = density(p[1], settings?.live)
      const q = forceScale * rho * (s / a.stall) ** 2
      const flap = (sys?.flapPosition ?? this.flaps) * 0.165
      const equilibrium = (1 / Math.max(0.3, q) - 0.24 - flap) / 4.25
      const target = this.onGround ? 0 : assist ? clamp(equilibrium, -0.069, 0.147) : 0.008 + this.trim
      const force = input.pitch * (0.29 * a.agility + 0.25) * auth
      const stable = assist ? 2.7 : 1.65
      const desired = force + stable * (target + this.trim * (assist ? 1 : 0) - this.alpha)
      this.pitchRate = damp(this.pitchRate, desired + turbulence * 0.42, 5.5, dt)
      this.pitch = clamp(this.pitch + this.pitchRate * dt, -1.22, 1.22)
      this.alpha = clamp(this.pitch - this.gamma, -0.69, 0.69)
      this.stall = this.alpha > 0.218 && !this.onGround
      const separation = clamp((Math.abs(this.alpha) - 0.215) / 0.245)
      const cl = clamp(
        (0.24 + this.alpha * 4.25 + flap) * (1 - separation * 0.81),
        -0.88,
        1.3 + flap * 1.4,
      )
      // The manual flight model already includes ground effect. Blend in
      // the cushion on assisted approaches as the wing nears the surface.
      const cushion =
        !this.onGround && this.vs < 0 && this.gear ? groundFactor(agl - 0.2 * a.clearance, a.span) : 0
      const lift = clamp(q * cl * (1 + 0.055 * cushion), -3.6, 5.3)
      this.load = lift
      const icePenalty = 1 - 0.12 * (this.iceAccretion ?? 0)
      const drive = forceScale * icePenalty * thrust(a, sys?.power ?? this.throttle, s, rho)
      const { cd0, induced } = engines[a.id]
      const hasAirbrake = a.id === 'sail' || a.id === 'liner' || a.id === 'jet' || a.id === 'twin'
      const brakeDrag = !this.onGround && hasAirbrake ? input.brake * 0.048 : 0
      const drag =
        g *
        q *
        (cd0 +
          induced * cl * cl * (1 - 0.25 * cushion) +
          flap * 0.039 +
          (a.retract ? this.gearPos * 0.009 : 0) +
          separation * 0.28 +
          brakeDrag)
      // Residual lift, wheel spin-up and lateral grip reduce the available
      // braking force in the first seconds of the rollout.
      let traction = 1
      if (this.onGround && this.touchdown && this.speed > 8) {
        const contact = clamp((t - this.touchdown.time) * 3.4)
        const slip = clamp(Math.abs(this.wheelSlip) / 5)
        traction = (0.22 + 0.78 * contact) * (1 - 0.27 * clamp(lift)) * (1 - 0.38 * slip ** 2)
      }
      const bellyFriction = this.onGround && this.gearPos < 0.82 ? 2.6 : 0
      const brakeTerm =
        this.wheelBrakeDecel != null ? this.wheelBrakeDecel : input.brake * (3.6 - 1.1 * wet) * traction
      const friction = this.onGround
        ? 0.22 + brakeTerm + (sys?.fleet?.reverseForce ?? 0) + bellyFriction
        : 0
      this.speed = clamp(
        this.speed + dt * (drive - drag - g * Math.sin(this.gamma) - friction),
        0,
        a.limit * 1.6,
      )
      if (sys?.parking) this.speed = 0
      if (this.onGround && input.pitch > 0.04 && !input.brake && lift > 1.02 && s > a.stall * 0.87) {
        this.speed = this.airspeed
        this.onGround = false
        this.liftoff = t
        this.touchdown = null
        // At liftoff the tyres stop supporting the airframe. Let the struts
        // extend without immediately triggering another ground contact.
        p[1] = this.ground + a.clearance
        if (sys) sys.wentFlying = true
      }
      if (!this.onGround) {
        this.gamma = clamp(
          this.gamma + (dt * g * (lift * Math.cos(this.roll) - Math.cos(this.gamma))) / Math.max(12, s),
          -1.38,
          1.35,
        )
        turn += (g * lift * Math.sin(this.roll)) / Math.max(14, s * Math.cos(this.gamma))
        if (this.stall) this.pitch -= dt * (0.17 + 0.28 * separation)
      } else {
        this.pitch = clamp(this.pitch, 0, 0.2 * clamp((s / a.stall - 0.68) * 3))
        this.gamma = 0
      }
      this.vs = this.speed * Math.sin(this.gamma) + turbulence * 3 * clamp(agl / 6)
    }
    // Both the assisted model and rigid-body model use the same moving thermals.
    if (sail) this.vs += sys.fleet.thermal
    this.heading = angle(this.heading + turn * dt)
    const airspeed = this.speed * (heli ? 1 : Math.cos(this.gamma))
    const wind = this.onGround ? 0 : 1
    if (this.wheelSlip && this.onGround) {
      p[0] += dt * this.wheelSlip * Math.cos(this.heading)
      p[2] += dt * this.wheelSlip * Math.sin(this.heading)
    }
    let vx =
      (heli ? sys.fleet.vx : free ? this.path.f[0] * this.speed : airspeed * Math.sin(this.heading)) +
      wind * windX
    let vz =
      (heli ? sys.fleet.vz : free ? this.path.f[2] * this.speed : -airspeed * Math.cos(this.heading)) +
      wind * windZ
    if (this.onGround) this.carry = null
    else {
      // The wind takes hold over a few seconds. Without this the aircraft
      // would slide sideways at full crosswind speed in the first frame.
      if (rolling && !heli) {
        const wheels = this.speed - this.headwind,
          sin = Math.sin(this.heading),
          cos = Math.cos(this.heading)
        this._carry[0] = wheels * sin + this.wheelSlip * cos - vx
        this._carry[1] = -wheels * cos + this.wheelSlip * sin - vz
        this.carry = this._carry
      }
      if (this.carry) {
        vx += this.carry[0]
        vz += this.carry[1]
        const fade = Math.exp(-dt / 1.5)
        this.carry[0] *= fade
        this.carry[1] *= fade
      }
    }
    this.distance += dt * airspeed
    p[0] += dt * vx
    p[2] += dt * vz
    if (!heli) this.vs += verticalWind
    p[1] += dt * this.vs
    if (!this.onGround && !heli) {
      const gLimit =
        a.id === 'extra' ? 10 : a.id === 'bi' ? 6.5 : a.id === 'liner' || a.id === 'twin' ? 3.8 : 4.8
      const overG = Math.abs(this.load ?? 1) > gLimit
      const overSpd = this.indicated > a.limit * 1.05
      if (overG || overSpd) {
        if (this.time - this.lastEnvelopeWarn > 2.2) {
          this.lastEnvelopeWarn = this.time
          this.callout = {
            text: overG ? 'OVER-G' : 'OVERSPEED',
            priority: 3,
            until: this.time + 2.2,
          }
        }
        if (Math.abs(this.load ?? 1) > gLimit * 1.35) {
          this.overloadTime += dt
          if (this.overloadTime > 2.2 && !this.failures.active.has('hydraulic')) {
            this.failures.trigger('hydraulic', this, this.time)
          }
        } else {
          this.overloadTime = Math.max(0, this.overloadTime - dt * 0.5)
        }
      } else {
        this.overloadTime = Math.max(0, this.overloadTime - dt)
      }
    }
    if (heli && this.onGround && this.vs > 0 && sys.power > 0.57 && !sys.parking) {
      this.onGround = false
      this._carry[0] = -windX
      this._carry[1] = -windZ
      this.carry = this._carry
    }
    // During rotation a small runway rise can still load the tyres. Keep
    // climbing across that contact without logging a second touchdown.
    const penetration = this.ground + a.clearance - p[1]
    if (
      !this.onGround &&
      this.vs >= 0 &&
      t - (this.liftoff ?? -Infinity) < 0.72 &&
      penetration >= 0 &&
      penetration < 0.17
    )
      p[1] = this.ground + a.clearance + 0.001
    if (this.onGround || p[1] <= this.ground + a.clearance) {
      if (!this.onGround) {
        const bellyOk =
          Boolean(this.gearJammed) && this.vs > -2.5 && Math.abs(this.roll) < 0.12 && this.pitch > -0.06
        if (
          this.vs < -5.8 ||
          (this.gearPos < 0.82 && !bellyOk) ||
          Math.abs(this.roll) > 0.27 ||
          this.pitch < -0.18 ||
          (heli ? Math.hypot(vx, vz) > 14 : this.speed > a.stall * 1.8)
        ) {
          this.crashed = true
          return
        }
        const forwardX = Math.sin(this.heading),
          forwardZ = -Math.cos(this.heading)
        const drift = vz * forwardX - vx * forwardZ
        this.touchdown = {
          vs: this.vs,
          x: p[0],
          z: p[2],
          time: this.time,
          drift,
          speed: this.speed,
          groundspeed: Math.hypot(vx, vz),
        }
        if (!heli) {
          this.speed = Math.max(0, vx * forwardX + vz * forwardZ)
          this.wheelSlip = clamp(drift, -5, 5)
        }
        if (sys) sys.springRate = -this.vs * 0.81
        this.attitude = this.path = null
        this.dynamics = null
        this.beta = this.yawRate = 0
        this.wheels = null
        this.landed = true
        this.onGround = true
      }
      p[1] = this.ground + a.clearance - (sys?.compression ?? 0)
      this.vs = 0
      this.gamma = 0
      if (heli) this.speed = 0
    }
    if (agl > 15) this.landed = false
  }
}
