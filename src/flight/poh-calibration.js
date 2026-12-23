import { fleet } from './data.js'
import { Flight } from './flight.js'

const MS_TO_KT = 1.94384449244
const MS_TO_FPM = 196.850393701

/**
 * Reference Pilot's Operating Handbook / published datasheet figures for the 9 fleet aircraft.
 * `vs1Kt` is the clean stall, `climbKt` the speed of the climb figure, `cruiseAlt` the level of
 * the cruise figure in metres and `rollM` the sea-level ground roll in metres.
 * Used as calibration targets for automated physics envelope verification (not certified data).
 */
export const pohReference = {
  falcon: {
    vcruiseKt: 330,
    vneKt: 266, // VMO KIAS (high altitude cruise TAS 330 KTAS)
    vs1Kt: 81,
    rocFpm: 2050,
    climbKt: 124,
    cruiseAlt: 8534,
    rollM: 490,
    source: 'Daher TBM 960 cruise. Climb of the TBM 900. Clean stall and roll estimated',
  },
  sport: {
    vcruiseKt: 124,
    vneKt: 163,
    rocFpm: 730,
    vs1Kt: 53,
    climbKt: 74,
    cruiseAlt: 2590,
    rollM: 293,
    source: 'Cessna 172S spec sheet (1157 kg, ISA SL), cruise at 75 % power',
  },
  jet: {
    vs1Kt: 92,
    vcruiseKt: 451,
    vneKt: 305, // VMO KIAS (451 KTAS cruise)
    rocFpm: 3854,
    climbKt: 190,
    cruiseAlt: 11280,
    rollM: 600,
    source: 'Cessna Citation CJ4 product card. Stall and roll estimated',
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
    vcruiseKt: 447,
    vneKt: 350, // VMO KIAS
    rocFpm: 2500,
    vs1Kt: 145,
    climbKt: 230,
    cruiseAlt: 11280,
    rollM: 1450,
    source: 'Airbus A320-200 public summaries. Stall and roll estimated',
  },
  twin: {
    vcruiseKt: 312,
    vneKt: 260,
    vs1Kt: 96,
    rocFpm: 2700,
    climbKt: 140,
    cruiseAlt: 7300,
    rollM: 640,
    source: 'Beechcraft King Air 360 product card. Clean stall and roll estimated',
  },
  bi: {
    vs1Kt: 56,
    vcruiseKt: 152,
    vneKt: 187,
    rocFpm: 2700,
    climbKt: 88,
    cruiseAlt: 2400,
    rollM: 169,
    source: 'Aviat Pitts S-2C public summaries, take-off roll 554 ft',
  },
  extra: {
    vs1Kt: 55,
    vcruiseKt: 185,
    vneKt: 220,
    rocFpm: 3200,
    climbKt: 96,
    cruiseAlt: 2400,
    rollM: 150,
    source: 'Extra 330LX public summaries. Roll estimated',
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
 * @param {boolean} [assist]
 */
export function evaluateEnvelope(spec, assist = true) {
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
        stallKt = f.indicated * MS_TO_KT
        break
      }
    }
  }

  // 2. Level cruise at full power and the published altitude. For the piston
  // aircraft full throttle at that height gives about 75 % of the rated power.
  const ref = pohReference[spec.id]
  const clean = (alt, speed, throttle) => {
    const f = new Flight(spec, { ...spot, alt }, 0)
    f.pos[0] = -1000
    f.speed = speed
    f.throttle = throttle
    f.gear = !spec.retract
    f.gearPos = +f.gear
    return f
  }
  const wings = (f) => Math.max(-1, Math.min(1, -1.2 * f.roll - 0.4 * f.rollRate))
  const s = envSettings(assist)
  let cruiseKt = spec.cruise * MS_TO_KT
  if (spec.thrust > 0) {
    const f = clean(ref.cruiseAlt, ref.vcruiseKt / MS_TO_KT, 1)
    let hold = 0
    for (let i = 0; i < 120 * 160; i++) {
      const climb = Math.max(-3, Math.min(3, (ref.cruiseAlt - f.pos[1]) * 0.1)) - f.vs
      hold = Math.max(-0.8, Math.min(0.8, hold + (climb * 0.01) / 120))
      const pitch = Math.max(-1, Math.min(1, hold + 0.05 * climb - 0.35 * f.pitchRate))
      f.step(dt, { ...neutralInput(0, pitch), roll: wings(f) }, s, 0)
    }
    cruiseKt = f.speed * MS_TO_KT
  }

  // 3. Steady climb at sea level and the published speed (powered aircraft),
  // the take-off roll, or the still-air glide ratio (glider).
  let rocFpm = 0
  let glideRatio = 0
  let rollM = 0
  if (spec.thrust > 0) {
    const target = ref.climbKt / MS_TO_KT
    const f = clean(100, target, 1)
    let path = 0
    let sum = 0
    for (let i = 0; i < 120 * 50; i++) {
      const error = (f.speed - target) / target
      path = Math.max(-0.4, Math.min(0.8, path + (error * 0.12) / 120))
      const pitch = Math.max(
        -1,
        Math.min(1, 2.4 * (path + 1.27 * error - f.gamma) - 0.23 * f.pitchRate),
      )
      f.step(dt, { ...neutralInput(0, pitch), roll: wings(f) }, s, 0)
      // Stay in sea-level air while the climb settles.
      f.pos[1] = 100
      if (i >= 120 * 40) sum += f.vs / 1200
    }
    rocFpm = sum * MS_TO_FPM
    const g = new Flight(spec, { ...spot, alt: 0 }, 1)
    const rotate = spec.stall * 1.06
    for (let i = 0; i < 120 * 90 && g.onGround; i++)
      g.step(dt, neutralInput(1, g.speed > rotate ? 0.7 : 0), s, 0)
    rollM = Math.hypot(g.pos[0], g.pos[2])
  } else {
    const f = new Flight(spec, { ...spot, alt: 2000 }, 0)
    f.speed = spec.stall * 1.42
    f.gear = false
    f.gearPos = 0
    f.systems.flapPosition = 0
    f.flaps = 0
    const still = envSettings(true)
    for (let i = 0; i < 120 * 24; i++) {
      f.step(dt, neutralInput(0, 0), still, 0)
    }
    // Use flight-path angle gamma to exclude simulated moving thermals from air-mass L/D.
    if (f.gamma < -0.002) glideRatio = 1 / Math.tan(-f.gamma)
  }

  return {
    id: spec.id,
    stallKt,
    cruiseKt,
    rocFpm,
    rollM,
    glideRatio,
    specStallKt: spec.stall * MS_TO_KT,
    specCruiseKt: spec.cruise * MS_TO_KT,
  }
}

/**
 * Evaluate all 9 fleet aircraft against `pohReference`.
 */
export function calibrationReport(assist = true) {
  return fleet.map((spec) => {
    const measured = evaluateEnvelope(spec, assist)
    const ref = pohReference[spec.id]
    return { id: spec.id, name: spec.name, measured, ref }
  })
}
