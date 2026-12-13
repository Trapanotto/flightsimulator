import { add, angle, basis, clamp, cross, dot, mix, mul, norm } from './math.js'

// Original gameplay profiles. The inertia radii and aerodynamic derivatives
// are tuning parameters, not measurements for use on aircraft. Body axes
// are forward, right and down. Positive p/q/r bank right, pitch up, yaw right.
// mass, three radii of gyration, chord, nominal CG, fuel CG, stability arm,
// zero incidence lift, slope, aileron, elevator, rudder, dihedral, induced drag.
const tuning = {
  extra: [891, 1.39, 1.44, 1.95, 1.37, 0.264, 0.247, 2.82, 0, 4.34, 0.154, 0.315, 0.401, 0.006, 0.053],
  bi: [793, 1.26, 1.17, 1.62, 1.15, 0.247, 0.219, 2.28, 0.066, 4.13, 0.131, 0.308, 0.389, 0.014, 0.074],
  falcon: [
    3250, 2.46, 2.38, 3.19, 1.71, 0.241, 0.284, 4.61, 0.214, 4.01, 0.099, 0.29, 0.327, 0.036, 0.053,
  ],
  sport: [
    1037, 1.94, 1.77, 2.38, 1.51, 0.223, 0.297, 3.52, 0.231, 3.96, 0.11, 0.304, 0.343, 0.041, 0.061,
  ],
  jet: [
    7060, 3.1, 3.62, 4.48, 2.25, 0.236, 0.296, 6.71, 0.197, 4.43, 0.065, 0.274, 0.232, 0.051, 0.047,
  ],
  twin: [
    5130, 3.28, 3.04, 4.17, 1.98, 0.221, 0.283, 5.91, 0.222, 4.1, 0.074, 0.283, 0.339, 0.038, 0.051,
  ],
  liner: [
    70960, 7.83, 8.26, 10.42, 4.39, 0.233, 0.29, 15.7, 0.213, 4.19, 0.06, 0.286, 0.188, 0.068, 0.046,
  ],
  sail: [
    519, 2.81, 1.82, 3.15, 0.96, 0.224, 0.247, 3.46, 0.243, 4.46, 0.124, 0.272, 0.446, 0.049, 0.025,
  ],
}
// Extra hinge resistance above a type-dependent dynamic pressure.
// This scales commanded deflection rather than clipping total acceleration.
const hinge = { falcon: 0.125, jet: 0.285, liner: 0.437, twin: 0.131, sport: 0.079, sail: 0.032 }
const g = 9.81
const smooth = (x) => clamp(x) ** 2 * (3 - 2 * clamp(x))
const signed = (x) => clamp(x, -1, 1)
const sections = [-0.396, -0.13, 0.13, 0.396]
const weight = [0.209, 0.291, 0.291, 0.209]
const setup = {}
for (const [id, values] of Object.entries(tuning)) {
  const [
    mass,
    i,
    j,
    k,
    chord,
    cg,
    arm,
    tail,
    camber,
    slope,
    aileron,
    elevator,
    rudder,
    dihedral,
    induced,
  ] = values
  setup[id] = {
    mass,
    i,
    j,
    k,
    chord,
    cg,
    arm,
    tail,
    camber,
    slope,
    aileron,
    elevator,
    rudder,
    dihedral,
    induced,
  }
}
// Fuel changes mass, CG and principal moments about the CG. The effective
// tank centre is a fraction of the model chord measured from its leading edge.
export function balance(f) {
  const s = setup[f.spec.id]
  const removed = Math.min(0.284 * s.mass, Math.max(0, f.systems.capacity - f.systems.tank) * 0.765)
  const luggage = f.payload || 0
  const mass = s.mass - removed + luggage
  const cg = (s.mass * s.cg - removed * s.arm + luggage * (s.cg + 0.135)) / mass
  const span = f.spec.span
  const ix = s.mass * s.i ** 2 - removed * (span * 0.139) ** 2
  const iy = s.mass * s.j ** 2 - removed * ((s.arm - cg) * s.chord) ** 2
  const iz = s.mass * s.k ** 2 - removed * ((span * 0.139) ** 2 + ((s.arm - cg) * s.chord) ** 2)
  return {
    mass,
    cg,
    ix: ix + luggage * (span * 0.045) ** 2,
    iy: iy + luggage * (s.chord * 0.19) ** 2,
    iz: iz + luggage * ((s.chord * 0.19) ** 2 + (span * 0.045) ** 2),
  }
}
export function loading(f) {
  if (f.payload == null) return 1
  const mass = setup[f.spec.id]?.mass ?? 1960
  const removed = Math.min(0.284 * mass, (f.systems.capacity - f.systems.tank) * 0.765)
  return mass / (mass + f.payload - removed)
}
export function groundFactor(height, span) {
  return 1 / (1 + (Math.max(0, height) / (0.23 * span)) ** 2)
}
// Ground forces in the unassisted mode. The contact patch shares grip
// between braking and turning. Unloading the tyres reduces side force.
export function wheelTurn(f, dt, target, brake, settings) {
  const wet = settings.airMass?.wet ?? +[3, 5].includes(settings.weather)
  const load = clamp(1 - 0.59 * f.load, 0.12, 1)
  const grip = (5.9 - 2.3 * wet) * load * Math.sqrt(1 - 0.79 * brake * brake)
  const gain = clamp(f.speed / 3)
  const wind =
    settings.wind *
    ((settings.live?.axis[0] ?? 1) * Math.cos(f.heading) +
      (settings.live?.axis[1] ?? 0.17) * Math.sin(f.heading))
  const sideWind = 0.0016 * wind * Math.abs(wind) * gain
  const authority = (1.22 * grip) / Math.max(1, f.speed)
  const command = clamp(target, -authority, authority)
  f.yawRate += (command - f.yawRate) * (1 - Math.exp(-dt * (5.1 + f.speed * 0.033)))
  const lateralForce = clamp(-f.wheelSlip * 8, -grip, grip)
  f.wheelSlip =
    clamp(f.wheelSlip + dt * (sideWind - f.yawRate * f.speed + lateralForce), -3.8, 3.8) * gain
  if (f.speed < 0.1 || f.systems.parking) f.yawRate = f.wheelSlip = 0
  return f.yawRate
}
function begin(f, profile, density) {
  const reference = density * ((f.spec.cruise * 0.84) / f.spec.stall) ** 2
  const trim = clamp((1 / reference - profile.camber) / profile.slope, -0.105, 0.126)
  f.path ??= basis(f.heading, f.gamma, f.roll)
  f.attitude ??= basis(f.heading, f.pitch, f.roll)
  f.yawRate ??= 0
  // Preserve actual pitch, bank and sideslip on entry. The neutral elevator
  // stays fixed after the switch, so changing airspeed no longer retrims it.
  return { trim, panels: [0, 0, 0, 0], stallLeft: 0, stallRight: 0, localAlpha: [0, 0, 0, 0] }
}
function rotate(v, w, cos, sin) {
  return add(add(mul(v, cos), mul(cross(w, v), sin)), mul(w, dot(w, v) * (1 - cos)))
}
function advanceAxes(b, p, q, r, h) {
  const omega = add(add(mul(b.f, p), mul(b.r, q)), mul(b.u, -r))
  const magnitude = Math.hypot(...omega)
  if (magnitude < 1e-10) return b
  const w = mul(omega, 1 / magnitude),
    cos = Math.cos(magnitude * h),
    sin = Math.sin(magnitude * h)
  const forward = norm(rotate(b.f, w, cos, sin)),
    up = norm(cross(rotate(b.r, w, cos, sin), forward))
  return { f: forward, r: norm(cross(forward, up)), u: up }
}
// Project the actual wing direction into the plane perpendicular to airspeed.
// Keep a continuous perpendicular axis during knife-edge and near-zero flow.
function windRight(direction, body) {
  const side = add(body.r, mul(direction, -dot(direction, body.r)))
  return dot(side, side) > 1e-10 ? norm(side) : norm(cross(direction, body.u))
}
function integrate(f, h, control, profile, mass, rho, effect, gust) {
  const a = f.spec,
    sys = f.systems,
    s = f.dynamics
  const b = f.attitude,
    dir = f.path.f
  const p = f.rollRate,
    q = f.pitchRate,
    r = f.yawRate
  const speed = Math.max(0.001, f.speed),
    v = Math.max(2, speed)
  const forward = dot(dir, b.f) * speed,
    lateral = dot(dir, b.r) * speed,
    down = -dot(dir, b.u) * speed
  const speedRef = Math.max(4, 0.21 * a.stall)
  const alpha = Math.atan2(down, Math.max(0.001, forward))
  const beta = Math.atan2(lateral, Math.hypot(forward, down))
  const scale = rho / a.stall ** 2,
    pressure = scale * speed ** 2
  const flap = sys.flapPosition * 0.146
  const camber = profile.camber + flap
  const critical = (1.093 - profile.camber) / profile.slope + flap * 0.031
  const fuelScale = profile.mass / mass.mass
  const liftFactor = 1 + effect * 0.058
  let normal = 0,
    rolling = 0,
    yawing = 0,
    drag = 0
  // Evaluate local flow from omega cross radius. A downward moving wing
  // sees a greater incidence, the inside wing of a yaw sees less airspeed.
  // Each strip retains its own separated-flow state between timesteps.
  for (let k = 0; k < 4; k++) {
    const y = sections[k] * a.span,
      side = Math.sign(y)
    const out = k === 0 || k === 3
    const along = forward - r * y
    const flow = down + p * y + gust * 1.6
    const deflection = control.roll * profile.aileron * (out ? 1 : 0.268)
    const incidence = Math.atan2(flow, Math.max(0.1, along)) - side * deflection
    s.localAlpha[k] = incidence
    const sectionQ = scale * (along * along + flow * flow)
    const panelLift = camber + incidence * profile.slope
    const limit = incidence >= 0 ? critical : critical + profile.camber * 0.151
    // In a slip, crossflow at the root and reduced local energy change
    // the threshold on opposite wings. Add hysteresis and finite reattachment.
    const effective =
      Math.abs(incidence) - side * beta * 0.119 - 0.032 * Number(out) + s.panels[k] * 0.041
    const lost = smooth((effective - limit + 0.012) / 0.079)
    const tau = lost > s.panels[k] ? 0.093 : 0.351
    s.panels[k] += (lost - s.panels[k]) * (1 - Math.exp(-h / tau))
    const sep = s.panels[k]
    const cl = mix(clamp(panelLift, -1.22, 1.22 + flap), 0.57 * Math.sin(incidence * 2), sep)
    const lift = weight[k] * sectionQ * cl * liftFactor
    const resistance =
      weight[k] *
      sectionQ *
      (profile.induced * (1 - effect * 0.48) * cl * cl +
        sep * (0.167 + 1.02 * Math.sin(incidence) ** 2))
    normal += lift
    rolling -= y * lift
    yawing += y * resistance
    drag += resistance
  }
  s.stallLeft = s.panels[0] * weight[0] * 2 + s.panels[1] * weight[1] * 2
  s.stallRight = s.panels[3] * weight[3] * 2 + s.panels[2] * weight[2] * 2
  const sep = (s.stallLeft + s.stallRight) * 0.5
  f.stall = Math.max(s.stallLeft, s.stallRight) > (f.stall ? 0.19 : 0.39)
  const power = sys.power
  const propeller = ['extra', 'bi', 'falcon', 'sport'].includes(a.id)
  const tailQ = pressure + (propeller ? 0.152 * power : 0)
  const pitchDamper = profile.tail / Math.max(speedRef, v)
  const arm = (0.318 - mass.cg) * profile.chord
  const elevator =
    (profile.elevator * control.pitch) /
    (1 + 0.064 * pressure + (hinge[a.id] || 0) * Math.max(0, pressure - 2))
  const trimMoment = arm * (profile.camber + profile.slope * s.trim)
  const tailIncidence = alpha - s.trim - f.trim - elevator + q * pitchDamper * 1.62
  const tailLift = tailQ * clamp(1.015 * tailIncidence, -0.47, 0.47)
  const moment =
    pressure * trimMoment - normal * (arm + sep * 0.091 * profile.chord) - tailLift * profile.tail
  const finIncidence = beta - r * pitchDamper * 1.71 + control.yaw * profile.rudder
  const sideForce = -tailQ * (0.502 - 0.184 * sep) * clamp(finIncidence, -0.92, 0.92)
  yawing -= sideForce * profile.tail
  // Dihedral, fuselage side area and roll damping remain after separation.
  // A fast descending tip presents more area to the relative flow. Retain
  // cross-flow drag when the main lift curve has already broken down.
  const tipRate = (Math.abs(p) * a.span) / (2 * v)
  const tipDrag = 1 + sep * 9 * clamp((tipRate - 0.11) * 4)
  rolling -=
    pressure * (beta * profile.dihedral * a.span + ((0.019 * a.span * a.span * p) / v) * tipDrag)
  yawing -= (pressure * 0.019 * profile.tail * profile.tail * r) / v
  const buffeting = sep * (Math.sin(49 * f.time) + 0.39 * Math.sin(81 * f.time + 0.51))
  rolling += pressure * a.span * (0.0035 * buffeting + 0.0031 * gust)
  const force = g * profile.mass
  const dp = (force * rolling + (mass.iy - mass.iz) * q * r) / mass.ix
  const dq = (force * moment + (mass.iz - mass.ix) * p * r) / mass.iy
  const dr = (force * yawing + (mass.ix - mass.iy) * p * q) / mass.iz
  // Integrate the three coupled rigid-body equations about principal axes.
  // Use the midpoint angular velocity for the orientation exponential.
  f.rollRate = clamp(p + h * dp, -8.5, 8.5)
  f.pitchRate = clamp(q + h * dq, -3.1, 3.1)
  f.yawRate = clamp(r + h * dr, -3.2, 3.2)
  f.attitude = advanceAxes(b, (p + f.rollRate) * 0.5, (q + f.pitchRate) * 0.5, (r + f.yawRate) * 0.5, h)
  const right = windRight(dir, b)
  const up = norm(cross(right, dir))
  const thrust = a.thrust * power * rho ** 0.55 * clamp(1.26 - (0.65 * speed) / a.cruise, 0.2, 1.2)
  const ref = ((a.cruise * 0.84) / a.stall) ** 2
  const cd0 =
    a.id === 'sail'
      ? 0.0058
      : Math.max(0.011, ((a.thrust * 0.61 * 0.715) / g - profile.induced / ref) / ref)
  const cd =
    cd0 +
    flap * 0.039 +
    (a.retract ? f.gearPos * 0.009 : 0) +
    control.brake * 0.048 +
    0.574 * beta * beta +
    (forward < 0 ? 1 : 0)
  drag += pressure * cd
  const lift = normal + tailLift + 0.012 * pressure * buffeting
  f.load = lift * fuelScale
  const scaleG = g * fuelScale
  const side = sideForce - 0.236 * pressure * beta
  const acceleration = add(
    add(mul(up, lift * scaleG), mul(right, side * scaleG)),
    add(mul(dir, -drag * scaleG), mul(b.f, thrust * fuelScale)),
  )
  acceleration[1] -= g
  const velocity = add(mul(dir, speed), mul(acceleration, h))
  f.speed = Math.min(Math.hypot(...velocity), a.cruise * 1.78)
  const direction = f.speed > 1e-8 ? norm(velocity) : dir
  const newRight = windRight(direction, f.attitude)
  f.path = { f: direction, r: newRight, u: norm(cross(newRight, direction)) }
}
export function rigidFlight(f, dt, input, turbulence) {
  const a = f.spec,
    profile = setup[a.id],
    rho = Math.exp(-Math.max(0, f.pos[1]) / 9200)
  f.dynamics ??= begin(f, profile, rho)
  const mass = balance(f)
  const effect = groundFactor(f.pos[1] - f.ground - 0.2 * a.clearance, a.span)
  f.dynamics.groundEffect = effect
  const n = Math.max(1, Math.ceil(dt * 240))
  for (let i = 0; i < n; i++) integrate(f, dt / n, input, profile, mass, rho, effect, turbulence)
  const { r, u, f: nose } = f.attitude
  const direction = f.path.f
  f.heading = angle(Math.atan2(nose[0], -nose[2]))
  f.roll = Math.atan2(-r[1], u[1])
  f.pitch = Math.asin(signed(nose[1]))
  f.gamma = Math.asin(signed(direction[1]))
  f.alpha = Math.atan2(-dot(direction, u), dot(direction, nose))
  f.beta = Math.asin(signed(dot(direction, r)))
  f.vs = f.speed * direction[1] + turbulence * 3
  if (a.id === 'sail')
    f.vs += Math.max(0, Math.sin(f.pos[0] * 0.0013 + 0.7) * Math.cos(f.pos[2] * 0.00097)) * 2.8
}
