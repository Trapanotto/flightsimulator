import { gearLayout } from './undercarriage.js'
import { clamp, damp, RAD, angle } from './math.js'
import { aerobatics } from './aerobatics.js'
import { wheelTurn, loading, groundFactor } from './rigid-flight.js'
import { AircraftSystems } from './systems.js'
const g = 9.81
export class Flight {
  constructor(spec, spot, start = 0) {
    this.spec = spec
    this.systems = new AircraftSystems(start, spec)
    this.onGround = start === 1 || start === 3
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
    this.throttle = this.onGround || !spec.thrust ? 0 : start === 2 ? 0.27 : 0.61
    this.speed = this.onGround ? 0 : start === 2 ? spec.stall * 1.46 : spec.cruise * 0.84
    this.gamma = start === 2 ? -0.058 : 0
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
    this.wheelRadius = gearLayout(spec).r
    if (spec.id === 'heli') {
      this.flaps = 0
      this.speed = this.onGround ? 0 : start === 2 ? 23 : 42
      this.pitch = -this.speed / 260
      this.throttle = this.onGround ? 0 : 0.54
    }
  }
  step(dt, input, settings, terrain) {
    if (this.crashed) return
    const { spec: a, pos: p } = this
    const heli = a.id === 'heli',
      sail = a.id === 'sail'
    const assist = settings.assist
    this.time += dt
    const { time: t } = this
    if (terrain !== null) this.ground = terrain
    const gust = settings.airMass
      ? settings.airMass.gust * 0.124
      : [0, 0.014, 0.042, 0.107, 0.033, 0.124, 0.06][settings.weather]
    const wet = settings.airMass?.wet ?? +[3, 5].includes(settings.weather)
    const verticalWind = this.onGround
      ? 0
      : (settings.airMass?.updraft ?? 0) * clamp((p[1] - this.ground - a.clearance) / 20)
    const turbulence = gust * (Math.sin(t * 2.6) + 0.45 * Math.sin(t * 6.51))
    this.throttle = a.thrust ? clamp(this.throttle + input.power * dt * 0.39) : 0
    const sys = this.systems
    if (sys) {
      sys.step(dt, this, input, settings)
      input = {
        ...input,
        roll: sys.roll,
        pitch: sys.pitch,
        // An unbalanced pair of aft engines pulls towards the weaker side.
        yaw: sys.yaw + (sys.cj4?.yaw ?? 0),
        brake: sys.parking ? 1 : input.brake,
      }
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
          : (heli ? 29 : 35 + this.throttle * 146) * (sys?.spool ?? 1))
    const s = Math.max(0.1, this.speed),
      agl = p[1] - this.ground - a.clearance
    const auth = heli ? 1 : clamp(s / (a.stall * 1.1), 0.12, 1)
    const forceScale = loading(this)
    const free =
      !this.onGround &&
      !heli &&
      (!assist || !!this.path || Math.abs(this.roll) > 1.04 || Math.abs(this.pitch) > 1.04)
    if (!free) {
      const bankDemand = this.onGround ? 0 : input.roll * a.agility * auth + turbulence
      this.rollRate = damp(this.rollRate, bankDemand, 4.6, dt)
      this.roll += this.rollRate * dt
      if (this.onGround || (assist && Math.abs(input.roll) < 0.03))
        this.roll = damp(this.roll, 0, this.onGround ? 8 : heli ? 1.75 : 0.92, dt)
      this.roll = clamp(this.roll, -(assist ? 1.14 : 1.54), assist ? 1.14 : 1.54)
    }
    // Limit tyre lateral acceleration at speed, retain tight turns at taxi pace.
    const groundTurn = Math.min(this.speed * 0.12, 0.58, (5.2 - 2.05 * wet) / Math.max(1, this.speed))
    const rudder = input.yaw * (this.onGround ? groundTurn : heli ? 0.91 : 0.21)
    let turn = rudder
    if (this.onGround && !assist && !heli) turn = wheelTurn(this, dt, rudder, input.brake, settings)
    else if (this.onGround && !heli && this.wheelSlip) {
      // Friction takes time to remove a crosswind component at touchdown.
      const grip = (5.7 - 2.4 * wet) * (1 - 0.43 * input.brake)
      this.wheelSlip -= clamp(this.wheelSlip, -grip * dt, grip * dt)
      if (this.speed < 0.2) this.wheelSlip = 0
    } else this.wheelSlip = 0
    if (heli) {
      this.pitch = damp(this.pitch, -this.speed / 260 + input.pitch * 0.33 + this.trim, 2.2, dt)
      this.speed = clamp(
        this.speed + (-Math.sin(this.pitch) * 15 - s * s * 0.0014 - input.brake * 6) * dt,
        0,
        78,
      )
      if (sys.parking || (!sys.running && this.onGround)) this.speed = 0
      this.vs +=
        ((sys.power * forceScale - 0.54) * 23 -
          0.55 * (this.vs - verticalWind) +
          turbulence * 5 -
          2.4 * Math.abs(this.roll)) *
        dt
      turn += this.roll * 0.67
      this.gamma = Math.atan2(this.vs, this.speed)
    } else if (free) {
      aerobatics(this, dt, input, assist, turbulence)
      turn = 0
    } else {
      // Point mass equations in wind axes. Lift follows angle of attack, drag
      // includes the induced component. Control authority falls at low airspeed.
      const rho = Math.exp(-Math.max(0, p[1]) / 9200)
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
      const cl = clamp((0.24 + this.alpha * 4.25 + flap) * (1 - separation * 0.81), -0.88, 1.3)
      // The manual flight model already includes ground effect. Blend in
      // the cushion on assisted approaches as the wing nears the surface.
      const cushion =
        !this.onGround && this.vs < 0 && this.gear ? groundFactor(agl - 0.2 * a.clearance, a.span) : 0
      const lift = clamp(q * cl * (1 + 0.055 * cushion), -3.6, 5.3)
      this.load = lift
      const drive =
        forceScale *
        a.thrust *
        (sys?.power ?? this.throttle) *
        Math.pow(rho, 0.55) *
        clamp(1.26 - (0.65 * s) / a.cruise, 0.2, 1.2)
      const cruiseQ = ((0.84 * a.cruise) / a.stall) ** 2
      const cd0 = sail
        ? 0.0058
        : Math.max(0.011, ((a.thrust * 0.61 * 0.715) / g - 0.062 / cruiseQ) / cruiseQ)
      const brakeDrag = input.brake * (this.onGround ? 0 : 0.048)
      const drag =
        g *
        q *
        (cd0 +
          (sail ? 0.027 : 0.062) * cl * cl * (1 - 0.25 * cushion) +
          flap * 0.039 +
          (a.retract ? this.gearPos * 0.009 : 0) +
          separation * 0.28 +
          brakeDrag)
      // Residual lift, wheel spin-up and lateral grip reduce the available
      // braking force in the first seconds of the rollout.
      let traction = 1
      if (this.onGround && this.touchdown && s > 8) {
        const contact = clamp((t - this.touchdown.time) * 3.4)
        const slip = clamp(Math.abs(this.wheelSlip) / 5)
        traction = (0.22 + 0.78 * contact) * (1 - 0.27 * clamp(lift)) * (1 - 0.38 * slip ** 2)
      }
      const friction = this.onGround ? 0.155 + input.brake * (4.8 - 1.25 * wet) * traction : 0
      this.speed = clamp(
        this.speed + dt * (drive - drag - g * Math.sin(this.gamma) - friction),
        0,
        a.cruise * 1.53,
      )
      if (sys?.parking) this.speed = 0
      if (this.onGround && input.pitch > 0.04 && !input.brake && lift > 1.02 && s > a.stall * 0.87) {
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
      const thermal = sail
        ? Math.max(0, Math.sin(p[0] * 0.0013 + 0.7) * Math.cos(p[2] * 0.00097)) * 2.8
        : 0
      this.vs = this.speed * Math.sin(this.gamma) + (thermal + turbulence * 3) * clamp(agl / 6)
    }
    this.heading = angle(this.heading + turn * dt)
    const airspeed = this.speed * (heli ? 1 : Math.cos(this.gamma))
    const wind = this.onGround ? 0 : settings.wind
    const windAxis = settings.live?.axis
    if (this.wheelSlip && this.onGround) {
      p[0] += dt * this.wheelSlip * Math.cos(this.heading)
      p[2] += dt * this.wheelSlip * Math.sin(this.heading)
    }
    this.distance += dt * airspeed
    p[0] +=
      dt *
      ((free ? this.path.f[0] * this.speed : airspeed * Math.sin(this.heading)) +
        wind * (windAxis?.[0] ?? 1))
    p[2] +=
      dt *
      ((free ? this.path.f[2] * this.speed : -airspeed * Math.cos(this.heading)) +
        wind * (windAxis?.[1] ?? 0.17))
    if (!heli) this.vs += verticalWind
    p[1] += dt * this.vs
    if (heli && this.onGround && this.vs > 0 && sys.power > 0.57 && !sys.parking) this.onGround = false
    // During rotation a small runway rise can still load the tyres. Keep
    // climbing across that contact without logging a second touchdown.
    const penetration = this.ground + a.clearance - p[1]
    if (
      !this.onGround &&
      this.vs >= 0 &&
      t - this.liftoff < 0.72 &&
      penetration >= 0 &&
      penetration < 0.17
    )
      p[1] = this.ground + a.clearance + 0.001
    if (this.onGround || p[1] <= this.ground + a.clearance) {
      if (!this.onGround) {
        if (
          this.vs < -5.8 ||
          this.gearPos < 0.82 ||
          Math.abs(this.roll) > 0.27 ||
          this.pitch < -0.18 ||
          (heli ? this.speed > 14 : this.speed > a.stall * 2.05)
        ) {
          this.crashed = true
          return
        }
        const forwardX = Math.sin(this.heading),
          forwardZ = -Math.cos(this.heading)
        const vx =
          (free ? this.path.f[0] * this.speed : airspeed * forwardX) + wind * (windAxis?.[0] ?? 1)
        const vz =
          (free ? this.path.f[2] * this.speed : airspeed * forwardZ) + wind * (windAxis?.[1] ?? 0.17)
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
