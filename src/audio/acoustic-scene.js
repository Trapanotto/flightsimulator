import { add, basis, clamp, dot, orient, sub } from '../engine/math.js'
import { apronFor } from '../world/apron.js'
import { gearLayout } from '../aircraft/undercarriage.js'

/**
 * Compute alpine canyon / valley acoustic early-reflection parameters from
 * terrain relief, height above ground, and cockpit enclosure.
 * @param {number[] | null} pos
 * @param {number} ground
 * @param {{ floor?: number, gradient?: number } | null} valley
 * @param {number} [inside=0]
 * @param {number} [leak=0]
 */
export function valleyAcoustics(pos, ground, valley, inside = 0, leak = 0) {
  if (!valley || !pos) {
    return { wet: 0, delaySec: 0.14, feedback: 0.18, cutoffHz: 1400, relief: 0 }
  }
  const floor = Number(valley.floor ?? 575)
  const gradient = Math.max(0, Number(valley.gradient ?? 0))
  const relief = clamp((floor - 580) / 1100 + gradient * 26)
  const agl = Math.max(0, (pos[1] ?? 0) - (ground ?? 0))
  const proximity = clamp(1 - agl / 750) * clamp(0.35 + agl / 120)
  const openness = 1 - 0.82 * clamp(inside - 0.8 * leak)
  const wet = clamp(relief * proximity * openness * 0.42, 0, 0.42)
  const delaySec = clamp(0.085 + (1 - relief) * 0.09 + (agl / 750) * 0.11, 0.075, 0.28)
  const feedback = clamp(0.18 + relief * 0.24, 0.15, 0.44)
  const cutoffHz = Math.round(clamp(1150 + (1 - relief) * 650 - agl * 0.4, 750, 2200))
  return { wet, delaySec, feedback, cutoffHz, relief }
}

// Positions match the fitted door, steps and undercarriage in the visual model.
// All values here describe the game soundstage, not real-world noise exposure.
function listener(f, cam) {
  const axes = f.attitude ?? basis(f.heading, f.pitch, f.roll)
  const delta = sub(f.pos, cam.pos)
  const source = (offset) => {
    const ray = add(delta, orient(axes, offset))
    const distance = Math.max(0.1, Math.hypot(...ray))
    return {
      pan: clamp(dot(ray, cam.r) / distance, -0.95, 0.95),
      distance,
      back: clamp(-dot(ray, cam.f) / distance),
      axis: dot(ray, axes.f) / distance,
    }
  }
  return { source, lateral: -dot(delta, axes.r), longitudinal: dot(delta, axes.f) }
}
function surface(runway, f) {
  if (!runway || !f.onGround) return { grass: 0, stand: 0 }
  const { along: a, side: b, inside } = runway.relative(f.pos[0], f.pos[2])
  const plan = apronFor(runway.code)
  if (!plan) return { grass: +!inside, stand: 0 }
  const { lane, exits, half, dock, width, depth, spacing } = plan
  const stand = clamp(1 - Math.hypot(a - dock - spacing * 2, b + width + depth * 0.54) / 300)
  if (inside) return { grass: 0, stand }
  const spur = Math.abs(a - dock) <= half && b < 0 && b > -(width + depth)
  const pad =
    Math.abs(b + width + depth * 0.5) < depth && Math.abs(a - dock - spacing * 2.04) < spacing * 2.52
  const parallel = Math.abs(b - lane) < half && a >= exits[0] && a <= exits[3]
  const exit = b / lane >= 0 && b / lane <= 1 && exits.some((x) => Math.abs(x - a) < half)
  return { grass: +!(spur || pad || parallel || exit), stand }
}

// A value snapshot is needed because the same flight object mutates in place.
// Only transitions observed within one uninterrupted flight generate impulses.
export function acousticScene(f, s, view, person, cam, runway, brake = 0, previous = null) {
  const id = f.spec.id,
    sys = f.systems
  const { source, lateral, longitudinal } = listener(f, cam)
  const jump = person?.kind === 'jump',
    walk = person?.kind === 'walk',
    cabin = person?.kind === 'cabin'
  const skyhawk = id === 'sport'
  const doorway = source(skyhawk ? [-0.634, 0.38, -1.581] : [-0.623, 0.31, 1.096]),
    hub = source(sys.cj4 ? [0, 0.735, 4] : [0, 0, id === 'falcon' ? -4.81 : skyhawk ? -3.77 : 0])
  const hatch = f.hatch || 0
  const inside = person?.transfer ? clamp((lateral + 1.05) / 0.75) : +(view === 1 || cabin)
  const leak = inside * hatch * clamp(1.23 / (0.65 + doorway.distance))
  const entryPan = doorway.pan
  const rolling = f.onGround && !jump && !f.wreck && id !== 'heli' ? clamp(f.speed / 45) : 0
  const rain =
    s.airMass?.rain ??
    +([3, 5].includes(s.weather) && cam.pos[1] < (s.baseShift ?? 0) + (s.weather === 5 ? 8100 : 4400))
  const air = jump ? Math.hypot(...person.velocity) / 56 : walk ? 0.032 : f.speed / f.spec.cruise
  const prev = previous?.flight === f ? previous : null
  const gear = Math.abs(f.gearPos - Number(f.gear)) > 0.033
  const flap = Math.abs(sys.flapPosition - f.flaps) > 0.025
  const motion =
    prev && hatch !== prev.hatch && hatch > 0 && hatch < 1 ? Math.sign(hatch - prev.hatch) : 0
  let stair = -1
  if (person?.transfer && hatch > 0.8 && lateral < -0.605) {
    if (skyhawk) {
      if (Math.abs(longitudinal + 1.49) < 0.31 && lateral > -1.19) stair = 0
    } else if (Math.abs(longitudinal - 1.096) < 0.35 && lateral > -1.78)
      stair = Math.floor((-lateral - 0.605) / 0.294)
  }
  const floor = surface(runway, f)
  const events = []
  const hit = (type, pan, gain, delay = 0) => events.push({ type, pan, gain, delay })
  const proximity = 1 / (1 + 0.078 * doorway.distance)
  const door = (type, gain, wait) => hit(type, entryPan, gain * proximity, wait)
  if (prev && !jump && !f.wreck) {
    if (motion && motion !== prev.motion) {
      door('latch', motion > 0 ? 0.71 : 0.48)
      door('link', 0.45, 0.044)
    }
    if (!skyhawk && hatch > 0.38 !== prev.hatch > 0.38) door('step', 0.37)
    if (hatch === 1 && prev.hatch < 1) {
      door('stop', 0.64)
      door('link', 0.32, 0.049)
    }
    if (!hatch && prev.hatch) {
      door('stop', 0.95)
      door('latch', 0.73, 0.058)
    }
    if (stair >= 0 && stair !== prev.stair) hit('step', stair % 2 ? 0.25 : -0.25, 0.53)
    if (gear !== prev.gear) {
      hit(gear ? 'link' : 'stop', -0.28, gear ? 0.51 : 0.86)
      hit('link', 0.34, gear ? 0.34 : 0.68, 0.082)
    }
    if (flap !== prev.flap) hit(flap ? 'latch' : 'link', 0.19, 0.39)
    if (sys.tbm && sys.tbm.generation !== prev.generation) hit('latch', -0.34, 0.25)
    if (f.touchdown && prev.touch !== f.touchdown) {
      const strength = clamp(0.16 + Math.abs(f.touchdown.vs) * 0.257, 0.16, 1)
      if (id === 'heli') hit('tyre', 0, strength)
      else {
        const layout = gearLayout(f.spec),
          deflection = clamp((f.speed - f.wheelSpeed * layout.r) / 38)
        const spin = clamp(f.speed / 48) * (0.52 + 0.48 * deflection)
        const first = prev.roll > 0 ? 1 : -1
        const gap = 0.021 + Math.min(0.103, Math.abs(prev.roll) * 0.85)
        for (const side of layout.x ? [first, -first] : [1]) {
          const pan = source([side * layout.x, layout.center[1], layout.z]).pan
          const delay = side === first || !layout.x ? 0 : gap
          hit('tyre', pan, strength, delay)
          hit('shock', pan, strength * 0.7, delay + 0.046)
          if (spin > 0.05)
            hit('chirp', pan, spin * (1 - 0.68 * rain) * (1 - floor.grass), delay + 0.011)
        }
        if (layout.x) hit('tyre', 0, 0.45 * strength, 0.26)
      }
    }
  }
  const twinEngines = sys.fleet?.engines
  const livePower =
    twinEngines?.length >= 2
      ? clamp(
          sys.fleet.reverse
            ? Math.max(((twinEngines[0].output ?? 0) + (twinEngines[1].output ?? 0)) * 0.5, 0.72)
            : ((twinEngines[0].output ?? 0) + (twinEngines[1].output ?? 0)) * 0.5,
        )
      : id === 'heli' && sys.fleet
        ? clamp(sys.fleet.torque ?? sys.power ?? 0)
        : clamp(sys.power ?? f.throttle ?? 0)
  const state = {
    id,
    inside,
    leak,
    entryPan,
    doorGain: proximity,
    hatch,
    motion,
    air: clamp(air, 0, 1.69),
    jump: +jump,
    pan: hub.pan * (1 - 0.46 * inside),
    rear: hub.back,
    axis: hub.axis,
    distance: jump || walk || cabin ? 1 / (1 + hub.distance * 0.039) : view === 4 ? 0.68 : 1,
    roll: rolling,
    tyreHz: rolling ? f.wheelSpeed / (2 * Math.PI) : 0,
    brake: rolling ? clamp(brake) : 0,
    grass: floor.grass,
    apron: floor.stand,
    wind: clamp(Math.abs(s.wind) / 25),
    rain,
    power: livePower,
    spool: f.wreck ? 0 : sys.spool,
    shaft: f.wreck ? 0 : (sys.tbm?.rpm ?? sys.c172?.rpm ?? sys.fleet?.rpm ?? 0) / 60,
    rough: clamp(
      Math.abs(f.load - 1) * 0.213 +
        rain * 0.31 +
        (f.stall ? 0.68 : 0) +
        Math.abs(s.wind) * 0.009 +
        (id === 'heli' ? (sys.fleet?.vortex ?? 0) * 0.85 : 0),
    ),
    whistle:
      id === 'sail'
        ? clamp(air) + (sys.fleet?.extension ?? 0) * clamp(air) * 0.45
        : clamp(f.gearPos * air * 0.48) +
          (id === 'liner' ? (sys.fleet?.deployment ?? 0) * clamp(air) * 0.4 : 0),
    motor: s.motor,
    environment: s.environment,
    gearPump: gear ? (f.gear ? 1 : -1) : 0,
    gearPos: f.gearPos,
    flapDrive: flap ? Math.sign(f.flaps - sys.flapPosition) : 0,
    flapPos: sys.flapPosition,
    fire: f.wreck?.fire ? 1 : 0,
    events,
  }
  if (sys.cj4) {
    const [left, right] = sys.cj4.engines
    const alive = f.wreck ? 0 : 1
    // The nacelles sit aft of the cabin. A small structure-borne
    // component keeps the two starts distinct at the pilot's position.
    const a = source([-1.667, 0.735, 4]),
      b = source([1.667, 0.735, 4])
    const width = (b.pan - a.pan) * 0.5
    Object.assign(state, {
      jetSources: true,
      fanL: left.n1 * 0.01 * alive,
      fanR: right.n1 * 0.01 * alive,
      coreL: left.n2 * 0.01 * alive,
      coreR: right.n2 * 0.01 * alive,
      flameL: Math.min(1, left.ff / 440) * alive,
      flameR: Math.min(1, right.ff / 440) * alive,
      stereo: clamp(width * (inside ? 3.1 : 1.65), -0.93, 0.93),
    })
  } else if (id === 'liner' && twinEngines?.length >= 2) {
    const [left, right] = twinEngines
    const alive = f.wreck ? 0 : 1
    const rev = Boolean(sys.fleet.reverse)
    const thrustOf = (e) => (rev && e.state === 'RUN' ? 0.78 : (e.output ?? 0))
    const a = source([-5.6, -1.2, -1.4]),
      b = source([5.6, -1.2, -1.4])
    const width = (b.pan - a.pan) * 0.5
    Object.assign(state, {
      jetSources: true,
      fanL: (left.n1 ?? 0) * 0.01 * alive,
      fanR: (right.n1 ?? 0) * 0.01 * alive,
      coreL: (left.shaft ?? 0) * alive,
      coreR: (right.shaft ?? 0) * alive,
      flameL: clamp(thrustOf(left)) * alive,
      flameR: clamp(thrustOf(right)) * alive,
      stereo: clamp(width * (inside ? 2.6 : 1.5), -0.93, 0.93),
    })
  }
  const next = {
    flight: f,
    hatch,
    motion,
    stair,
    gear,
    flap,
    generation: sys.tbm?.generation,
    touch: f.touchdown,
    roll: f.roll,
  }
  return { state, next }
}
