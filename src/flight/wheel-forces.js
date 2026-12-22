import { gearLayout } from '../aircraft/undercarriage.js'
import { clamp } from '../engine/math.js'

const g = 9.81

/**
 * Pacejka-inspired lateral force curve constrained inside a wheel's Kamm circle.
 * @param {number} slipAngle
 * @param {number} maxLat
 * @returns {number}
 */
function pacejka(slipAngle, maxLat) {
  if (maxLat <= 0) return 0
  return maxLat * Math.sin(1.45 * Math.atan(7.5 * slipAngle))
}

/**
 * Speed-dependent dynamic hydroplaning factor in [0, 1] on wet surfaces.
 * @param {number} speed m/s
 * @param {number} wet 0..1
 * @param {string} id aircraft id
 * @returns {number}
 */
export function hydroplaningFactor(speed, wet, id) {
  if (wet <= 0.01 || speed < 14) return 0
  // Higher tyre pressure on jets/liners raises the classic Horne hydroplaning threshold.
  const pressurePsi =
    id === 'liner' ? 200 : id === 'jet' ? 140 : id === 'twin' ? 95 : id === 'falcon' ? 75 : 42
  const onsetMs = 0.514444 * 7.2 * Math.sqrt(pressurePsi) * 0.72
  return clamp((speed - onsetMs * 0.65) / (onsetMs * 0.65), 0, 1) * clamp(wet)
}

/**
 * Evaluate decoupled 3-wheel ground forces (nose/tail, left main, right main).
 * Forces are normalized by aircraft weight (units of g / dimensionless Fz) so the
 * model behaves consistently across the fleet from ASK 21 B to A320-200.
 *
 * Sign conventions:
 * - Positive `rudderCommand` / `yawRate`: turning right (clockwise from above).
 * - Positive `wheelSlip`: lateral drift to the right (+right body axis).
 * - In a right turn, centrifugal force transfers vertical load to the LEFT (outer) wheel.
 * - Under braking on tricycle gear, longitudinal inertia transfers load FORWARD to the nose wheel.
 *
 * @param {any} f Flight instance or minimal test state
 * @param {number} dt Timestep in seconds
 * @param {number} rudderCommand Commanded ground yaw rate (rad/s)
 * @param {number} brake Symmetric brake input [0..1]
 * @param {any} settings Environment settings (weather, wind, airMass, live)
 */
export function stepWheelForces(f, dt, rudderCommand, brake, settings = {}) {
  const spec = f.spec
  const layout = gearLayout(spec)
  const isTaildragger = layout.z < 0
  const wet = clamp(settings.airMass?.wet ?? +[3, 5].includes(settings.weather ?? 0), 0, 1)
  const speed = Math.max(0, f.speed ?? 0)
  const bInput = clamp(brake ?? 0, 0, 1)
  const liftUnloading = clamp(f.load ?? 0, 0, 0.92)
  const totalLoad = Math.max(0.08, 1 - liftUnloading)

  // Geometry ratios derived from visual undercarriage layout (with safe bounds for monowheel).
  const wheelbase = Math.max(1.2, Math.abs(spec.length) * (isTaildragger ? 0.56 : 0.36))
  const track = Math.max(0.8, layout.x > 0 ? layout.x * 2 : spec.length * 0.2)
  const cgHeight = Math.max(0.45, spec.clearance * 0.85)

  // Static weight split: tricycle puts ~14% on nose; taildragger puts ~10% on tailwheel.
  const baseNoseShare = isTaildragger ? 0.1 : layout.x === 0 ? 0.15 : 0.14
  const hydro = hydroplaningFactor(speed, wet, spec.id)

  // Effective runway friction coefficient (dimensionless mu).
  const baseMu = 0.78 - 0.34 * wet
  const mu = Math.max(0.11, baseMu * (1 - 0.62 * hydro))

  // Longitudinal braking load transfer (in g units).
  const brakeDecel = bInput * mu * totalLoad * g * (isTaildragger ? 0.85 : 1)
  const brakeG = brakeDecel / g
  const pitchTransfer = (brakeG * cgHeight) / wheelbase
  // On tricycle gear braking loads the nose wheel; on taildraggers it unloads the tailwheel.
  const noseLoad = clamp(
    totalLoad * baseNoseShare + (isTaildragger ? -pitchTransfer : pitchTransfer),
    0.02 * totalLoad,
    0.68 * totalLoad,
  )
  const mainSum = Math.max(0.04 * totalLoad, totalLoad - noseLoad)

  // Lateral load transfer during turning: positive yawRate -> right turn -> load shifts to LEFT wheel.
  const prevYawRate = f.yawRate ?? 0
  const latAccelEst = clamp(speed * prevYawRate, -0.8 * g, 0.8 * g)
  const latTransfer = ((latAccelEst / g) * cgHeight * mainSum) / track
  const leftLoad = clamp(mainSum * 0.5 + latTransfer, 0.01 * totalLoad, mainSum - 0.01 * totalLoad)
  const rightLoad = Math.max(0.01 * totalLoad, mainSum - leftLoad)

  // Optional differential braking (left/right in [0..1]) if provided by pedals/tests.
  const brakeL = clamp(settings.diffBrake?.left ?? f.diffBrake?.left ?? bInput, 0, 1)
  const brakeR = clamp(settings.diffBrake?.right ?? f.diffBrake?.right ?? bInput, 0, 1)

  const gain = clamp(speed / 3, 0, 1)
  const slipV = f.wheelSlip ?? 0
  const baseSlipAngle = Math.atan2(slipV, Math.max(2, speed))
  // Nose/tail wheel adds steering angle offset when turning.
  const steerAngle = clamp((rudderCommand * wheelbase) / Math.max(3, speed), -0.55, 0.55)

  const evalWheel = (load, braking, steer, isSteered) => {
    const cap = mu * load
    const fx = braking > 0 ? Math.min(cap * 0.96, braking * mu * load) : 0
    // Kamm friction circle: sqrt(Fx^2 + Fy^2) <= mu * Fz.
    const fyCap = Math.sqrt(Math.max(0, cap * cap - fx * fx))
    const slip = isSteered ? baseSlipAngle - steer * 0.35 : baseSlipAngle
    const fy = pacejka(slip, fyCap)
    const grip = cap * (1 - 0.25 * hydro)
    return {
      load,
      grip,
      slip,
      hydroplaning: hydro,
      fx,
      fy,
      fyCap,
    }
  }

  const nose = evalWheel(noseLoad, 0, steerAngle, true)
  const left = evalWheel(leftLoad, brakeL, 0, false)
  const right = evalWheel(rightLoad, brakeR, 0, false)

  // Crosswind relative to aircraft heading (positive = wind blowing toward +right body axis).
  const wind =
    (settings.wind ?? 0) *
    ((settings.live?.axis[0] ?? 1) * Math.cos(f.heading ?? 0) +
      (settings.live?.axis[1] ?? 0.17) * Math.sin(f.heading ?? 0))
  const sideWind = 0.0016 * wind * Math.abs(wind) * gain

  // Weathervaning yaw torque: vertical fin behind main gear turns nose INTO the wind.
  // If wind blows toward +right (from the left), nose turns LEFT (negative yawRate).
  const finFactor = isTaildragger ? 1.35 : 0.9
  const weathervane = -0.00055 * finFactor * wind * Math.abs(wind) * clamp(speed / 8 + 0.15, 0, 1.4)

  // Available lateral acceleration scaled to match the established ground-handling envelope.
  const totalFyCapG = nose.fyCap + left.fyCap + right.fyCap
  const gripScale =
    (5.9 - 2.3 * wet) * (1 - 0.55 * hydro) * totalLoad * Math.sqrt(1 - 0.79 * bInput * bInput)
  const maxTurnGrip = Math.max(
    0.25,
    Math.min(
      gripScale,
      (totalFyCapG / Math.max(0.05, mu)) * (5.9 - 2.3 * wet) * (1 - 0.35 * hydro) * 0.92,
    ),
  )
  const authority = (1.22 * maxTurnGrip) / Math.max(1, speed)
  const diffYaw = (brakeR - brakeL) * mu * totalLoad * 0.45 * gain
  const command = clamp(rudderCommand + weathervane + diffYaw, -authority, authority)

  const yawRate =
    prevYawRate + (command - prevYawRate) * (1 - Math.exp(-Math.max(0, dt) * (5.1 + speed * 0.033)))

  // Total lateral restoring acceleration from the 3 tyres (m/s^2).
  const rawLatForce = -(nose.fy + left.fy + right.fy) * (g / Math.max(0.2, mu)) * 0.62
  const lateralAccel = clamp(rawLatForce, -maxTurnGrip, maxTurnGrip)
  const nextSlip = clamp(slipV + dt * (sideWind - yawRate * speed + lateralAccel), -3.8, 3.8) * gain

  if (speed < 0.1 || f.systems?.parking) {
    return {
      yawRate: 0,
      lateralAccel: 0,
      brakeDecel: f.systems?.parking ? mu * totalLoad * g : brakeDecel,
      wheelSlip: 0,
      wheels: {
        nose: { ...nose, slip: 0 },
        left: { ...left, slip: 0 },
        right: { ...right, slip: 0 },
      },
    }
  }

  return {
    yawRate,
    lateralAccel,
    brakeDecel,
    wheelSlip: nextSlip,
    wheels: {
      nose: { load: nose.load, grip: nose.grip, slip: nose.slip, hydroplaning: nose.hydroplaning },
      left: { load: left.load, grip: left.grip, slip: left.slip, hydroplaning: left.hydroplaning },
      right: {
        load: right.load,
        grip: right.grip,
        slip: right.slip,
        hydroplaning: right.hydroplaning,
      },
    },
  }
}
