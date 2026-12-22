import { fleet } from './data.js'
import { Flight } from './flight.js'

const MS_TO_KT = 1.94384449244
const MS_TO_FPM = 196.850393701

/**
 * Reference Pilot's Operating Handbook / published datasheet figures for the 9 fleet aircraft.
 * Used as calibration targets for automated physics envelope verification (not certified data).
 */
export const pohReference = {
  falcon: {
    vs1Kt: 61,
    vcruiseKt: 330,
    vneKt: 266, // VMO KIAS (high altitude cruise TAS 330 KTAS)
    rocFpm: 2380,
    source: 'Daher TBM 960 PIM summary (ISA SL)',
  },
  sport: {
    vs1Kt: 48,
    vcruiseKt: 124,
    vneKt: 163,
    rocFpm: 730,
    source: 'Cessna 172S Skyhawk POH (1157 kg, ISA SL)',
  },
  jet: {
    vs1Kt: 92,
    vcruiseKt: 451,
    vneKt: 305, // VMO KIAS (451 KTAS cruise)
    rocFpm: 3854,
    source: 'Cessna Citation CJ4 Gen2/Gen3 Spec Sheet',
  },
  heli: {
    vs1Kt: 0,
    vcruiseKt: 136,
    vneKt: 155,
    rocFpm: 1850,
    source: 'Airbus H125 Flight Manual summary (ISA SL)',
  },
  sail: {
    vs1Kt: 37,
    vcruiseKt: 65,
    vneKt: 151,
    rocFpm: 0,
    glideRatio: 34,
    source: 'Schleicher ASK 21 B Flight Manual (L/D ~34:1)',
  },
  liner: {
    vs1Kt: 122,
    vcruiseKt: 447,
    vneKt: 350, // VMO KIAS
    rocFpm: 2500,
    source: 'Airbus A320-200 public performance summary',
  },
  twin: {
    vs1Kt: 81,
    vcruiseKt: 312,
    vneKt: 260,
    rocFpm: 2731,
    source: 'Beechcraft King Air 360 Spec Sheet (ISA SL)',
  },
  bi: {
    vs1Kt: 56,
    vcruiseKt: 152,
    vneKt: 187,
    rocFpm: 2700,
    source: 'Aviat Pitts S-2C Flight Manual summary',
  },
  extra: {
    vs1Kt: 55,
    vcruiseKt: 185,
    vneKt: 220,
    rocFpm: 3200,
    source: 'Extra 330LX public specification summary',
  },
}

const neutralInput = (power = 0, pitch = 0) => ({
  roll: 0,
  pitch,
  yaw: 0,
  power,
  trim: 0,
  brake: 0,
})

const envSettings = (assist = true) => ({
  assist,
  weather: 0,
  wind: 0,
  airMass: { wet: 0, gust: 0, updraft: 0 },
})

/**
 * Run deterministic 120 Hz simulations for one aircraft to measure key POH envelope points.
 * @param {import('../types').AircraftSpec} spec
 */
export function evaluateEnvelope(spec) {
  const dt = 1 / 120
  const spot = { alt: 400, heading: 0, name: 'Test', region: 'Test', lon: 8.5, lat: 47.4 }

  if (spec.id === 'heli') {
    const f = new Flight(spec, { ...spot, alt: 400 }, 0)
    f.throttle = 0.85
    f.systems.power = 0.85
    const s = envSettings(true)
    for (let i = 0; i < 120 * 14; i++) f.step(dt, neutralInput(0, 0), s, 0)
    const cruiseKt = f.speed * MS_TO_KT

    // Hover check: reset rotor translational velocity and hold level pitch.
    const h = new Flight(spec, { ...spot, alt: 100 }, 0)
    h.speed = 0
    h.pitch = 0
    h.throttle = 0.54
    h.systems.power = 0.54
    if (h.systems.fleet) {
      h.systems.fleet.forward = 0
      h.systems.fleet.lateral = 0
      h.systems.fleet.vx = 0
      h.systems.fleet.vz = 0
      h.systems.fleet.collective = 0.54
    }
    for (let i = 0; i < 120 * 4; i++) h.step(dt, neutralInput(0, 0), s, 0)

    return {
      id: spec.id,
      stallKt: 0,
      cruiseKt,
      rocFpm: Math.max(0, f.vs * MS_TO_FPM),
      hoverSpeedKt: h.speed * MS_TO_KT,
      glideRatio: 0,
      specStallKt: spec.stall * MS_TO_KT,
      specCruiseKt: spec.cruise * MS_TO_KT,
    }
  }

  // 1. Clean stall speed (assisted model, decelerate gently at idle).
  let stallKt = spec.stall * MS_TO_KT
  {
    const f = new Flight(spec, { ...spot, alt: 1500 }, 0)
    f.speed = spec.stall * 1.45
    f.throttle = 0
    f.systems.power = 0
    f.systems.flapPosition = 0
    f.flaps = 0
    f.gear = false
    f.gearPos = 0
    const s = envSettings(true)
    for (let i = 0; i < 120 * 25; i++) {
      // Gentle pull to keep flight path roughly level as speed decays.
      const pitch = Math.max(0, Math.min(0.65, -f.vs * 0.14))
      f.step(dt, neutralInput(0, pitch), s, 0)
      if (f.stall) {
        stallKt = f.speed * MS_TO_KT
        break
      }
    }
  }

  // 2. Cruise speed at 75% power (level flight).
  let cruiseKt
  {
    const f = new Flight(spec, { ...spot, alt: 1500 }, 0)
    f.speed = spec.cruise * 0.85
    f.gear = false
    f.gearPos = 0
    f.systems.flapPosition = 0
    f.flaps = 0
    const s = envSettings(true)
    if (spec.thrust > 0) {
      f.throttle = 0.75
      f.systems.power = 0.75
      for (let i = 0; i < 120 * 28; i++) {
        const pitch = Math.max(-0.25, Math.min(0.25, -f.gamma * 1.2))
        f.step(dt, neutralInput(0, pitch), s, 0)
      }
      cruiseKt = f.speed * MS_TO_KT
    } else {
      cruiseKt = spec.cruise * MS_TO_KT
    }
  }

  // 3. Best steady sea-level climb rate (powered aircraft) or still-air glide ratio (glider).
  let rocFpm = 0
  let glideRatio = 0
  if (spec.thrust > 0) {
    const f = new Flight(spec, { ...spot, alt: 200 }, 0)
    const targetSpeed = Math.max(spec.stall * 1.45, spec.cruise * 0.62)
    f.speed = targetSpeed
    f.gear = false
    f.gearPos = 0
    f.systems.flapPosition = 0
    f.flaps = 0
    f.throttle = 1
    f.systems.power = 1
    const s = envSettings(true)
    let prevSpeed = f.speed
    for (let i = 0; i < 120 * 24; i++) {
      const accel = (f.speed - prevSpeed) / dt
      prevSpeed = f.speed
      // PD controller holding steady target climb speed so excess thrust becomes steady ROC.
      const pitch = Math.max(-0.15, Math.min(0.4, (f.speed - targetSpeed) * 0.02 + accel * 0.08))
      f.step(dt, neutralInput(0, pitch), s, 0)
    }
    rocFpm = Math.max(0, f.vs * MS_TO_FPM)
  } else {
    const f = new Flight(spec, { ...spot, alt: 2000 }, 0)
    f.speed = spec.stall * 1.42
    f.gear = false
    f.gearPos = 0
    f.systems.flapPosition = 0
    f.flaps = 0
    const s = envSettings(true)
    for (let i = 0; i < 120 * 24; i++) {
      f.step(dt, neutralInput(0, 0), s, 0)
    }
    // Use flight-path angle gamma to exclude simulated moving thermals from air-mass L/D.
    if (f.gamma < -0.002) glideRatio = 1 / Math.tan(-f.gamma)
  }

  return {
    id: spec.id,
    stallKt,
    cruiseKt,
    rocFpm,
    glideRatio,
    specStallKt: spec.stall * MS_TO_KT,
    specCruiseKt: spec.cruise * MS_TO_KT,
  }
}

/**
 * Evaluate all 9 fleet aircraft against `pohReference`.
 */
export function calibrationReport() {
  return fleet.map((spec) => {
    const measured = evaluateEnvelope(spec)
    const ref = pohReference[spec.id]
    return { id: spec.id, name: spec.name, measured, ref }
  })
}
