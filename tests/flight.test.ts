import assert from 'node:assert/strict'
import { test } from 'node:test'
import type {
  AircraftId,
  AircraftSpec,
  ControlInput,
  FlightEvent,
  Ground,
} from '../src/core/contracts.ts'
import { DEG } from '../src/core/math.ts'
import { runways } from '../src/core/places.ts'
import { aircraft } from '../src/aircraft/specs.ts'
import { Flight, G } from '../src/flight/flight.ts'
import { Race, toRings } from '../src/flight/race.ts'
import { planCourse } from '../scripts/plan_courses.ts'

const spec = (o: Partial<AircraftSpec>): AircraftSpec => ({
  id: 'trainer',
  name: '',
  mass: 1100,
  wingArea: 16.2,
  span: 11,
  length: 8.3,
  thrust: 3200,
  thrustZeroSpeed: 95,
  clMax: 1.6,
  clAlpha: 5,
  cd0: 0.029,
  induced: 0.055,
  rollRate: 1.2,
  pitchRate: 0.7,
  yawRate: 0.4,
  maxG: 3.8,
  cruise: 56,
  maxSpeed: 67,
  gearHeight: 1.3,
  retractable: false,
  propeller: true,
  eye: [0, 0.8, 0],
  chase: 16,
  ...o,
})
// Independent of the shipped specs so that tuning those cannot hide a physics error.
const specs: Record<AircraftId, AircraftSpec> = {
  trainer: spec({}),
  aero: spec({
    id: 'aero',
    mass: 820,
    wingArea: 10.4,
    span: 8,
    length: 6.9,
    thrust: 6200,
    thrustZeroSpeed: 140,
    clMax: 1.5,
    cd0: 0.034,
    induced: 0.06,
    rollRate: 6,
    pitchRate: 1.8,
    yawRate: 0.9,
    maxG: 10,
    cruise: 82,
    maxSpeed: 100,
  }),
  jet: spec({
    id: 'jet',
    mass: 5600,
    wingArea: 22,
    span: 9.5,
    length: 11.5,
    thrust: 26000,
    thrustZeroSpeed: 420,
    clMax: 1.6,
    cd0: 0.021,
    induced: 0.075,
    rollRate: 3.2,
    pitchRate: 1.1,
    yawRate: 0.4,
    maxG: 7.5,
    cruise: 170,
    maxSpeed: 250,
    gearHeight: 1.7,
    retractable: true,
    propeller: false,
  }),
}
const plain = (h = 0, water = false): Ground => ({
  heightAt: () => h,
  waterAt: () => water,
  levelAt: () => 13,
})
const controls = (o: Partial<ControlInput> = {}): ControlInput => ({
  pitch: 0,
  roll: 0,
  yaw: 0,
  throttle: 0,
  brake: false,
  gear: true,
  flaps: 0,
  ...o,
})
const run = (f: Flight, seconds: number, c: ControlInput, each?: (t: number) => void) => {
  for (let i = 1; i <= seconds * 60; i++) {
    f.step(1 / 60, c)
    each?.(i / 60)
  }
}
const airborne = (s: AircraftSpec, alt = 2000, speed = s.cruise, ground = plain()) => {
  const f = new Flight(s, ground)
  f.reset({ x: 0, z: 0, alt, heading: 1, speed })
  return { f, c: controls({ throttle: f.state.throttle, gear: false }) }
}
/** Stick for a wanted vertical speed: steer the attitude, as a pilot does. */
const fly = (f: Flight, vs: number, max = 0.8) => {
  const { state: s, spec } = f
  const want = Math.asin(Math.max(-0.4, Math.min(0.4, vs / s.airspeed))) + s.aoa
  return Math.max(-max, Math.min(max, ((want - s.pitch) * 3) / spec.pitchRate))
}
const energy = (f: Flight) => G * f.state.pos[1] + f.state.airspeed ** 2 / 2

const all = [
  ...Object.values(specs).map((s) => [`reference ${s.id}`, s] as const),
  ...aircraft.map((s) => [`shipped ${s.id}`, s] as const),
]
for (const [name, s] of all) {
  test(`${name}: trimmed cruise stays within 2 percent hands off`, () => {
    const { f, c } = airborne(s)
    run(f, 60, c, () => {
      assert.ok(Math.abs(f.state.airspeed / s.cruise - 1) < 0.02, `speed ${f.state.airspeed}`)
      assert.ok(Math.abs(f.state.pos[1] / 2000 - 1) < 0.02, `altitude ${f.state.pos[1]}`)
    })
    assert.ok(Math.abs(f.state.heading - 1) < 0.01)
  })

  test(`${name}: top speed matches the spec`, () => {
    const { f, c } = airborne(s, 5, s.maxSpeed * 0.95, plain(-3000))
    c.throttle = 1
    // Hold altitude with the stick.
    for (let i = 0; i < 60 * 150; i++) {
      c.pitch = fly(f, -0.2 * f.state.pos[1])
      f.step(1 / 60, c)
    }
    assert.ok(Math.abs(f.state.airspeed / s.maxSpeed - 1) < 0.03, `${f.state.airspeed}`)
  })

  test(`${name}: climbs at the rate given by excess power`, () => {
    const { f, c } = airborne(s, 1000, s.cruise * 0.75)
    c.throttle = 1
    c.pitch = 0.3
    run(f, 1, c)
    c.pitch = 0
    run(f, 6, c)
    const e0 = energy(f)
    run(f, 1, c)
    const power = (energy(f) - e0) / G
    assert.ok(f.state.verticalSpeed > 2, `${f.state.verticalSpeed}`)
    assert.ok(power > 2 && power < (s.thrust * f.state.airspeed) / (s.mass * G), `${power}`)
  })

  test(`${name}: glides without power and never stalls hands off`, () => {
    const { f, c } = airborne(s, 3000)
    c.throttle = 0
    run(f, 40, c)
    const { pos, airspeed } = f.state
    const from = [...pos]
    const e0 = energy(f)
    run(f, 40, c, () => assert.ok(f.state.stall < 0.5))
    const ratio = Math.hypot(pos[0] - from[0], pos[2] - from[2]) / ((e0 - energy(f)) / G)
    const best = 1 / (2 * Math.sqrt(s.cd0 * s.induced))
    assert.ok(
      ratio > best * 0.6 && ratio < best * 1.05,
      `glide ${ratio}, best ${best}, ${airspeed} m/s`,
    )
  })

  test(`${name}: stalls softly at full deflection and recovers by itself`, () => {
    const { f, c } = airborne(s, 3000, new Flight(s, plain()).derived.stallSpeed * 1.7)
    c.throttle = 0
    c.pitch = 1
    let stalled = 0
    run(f, 25, c, () => (stalled = Math.max(stalled, f.state.stall)))
    assert.ok(stalled > 0.9, `stall ${stalled}`)
    c.pitch = 0
    c.throttle = 1
    const from = f.state.pos[1]
    let low = from
    run(f, 30, c, () => (low = Math.min(low, f.state.pos[1])))
    assert.ok(f.state.stall < 0.1 && Math.abs(f.state.bank) < 60 * DEG)
    assert.ok(f.state.verticalSpeed > -3, `vs ${f.state.verticalSpeed}`)
    assert.ok(from - low < 700, `lost ${from - low}`)
  })

  test(`${name}: coordinated 360 degree turn keeps altitude with the stick released`, () => {
    const { f, c } = airborne(s, 2000)
    c.throttle = Math.min(1, c.throttle * 1.12)
    while (f.state.bank < 28 * DEG) {
      c.roll = 0.5
      f.step(1 / 60, c)
    }
    c.roll = 0
    let turned = 0
    let last = f.state.heading
    let t = 0
    while (turned < 2 * Math.PI && t < 300) {
      f.step(1 / 60, c)
      t += 1 / 60
      turned += ((f.state.heading - last + 3 * Math.PI) % (2 * Math.PI)) - Math.PI
      last = f.state.heading
    }
    const ideal = (2 * Math.PI * f.state.airspeed) / (G * Math.tan(f.state.bank))
    assert.ok(Math.abs(t / ideal - 1) < 0.1, `${t} s, ideal ${ideal}`)
    assert.ok(Math.abs(f.state.pos[1] - 2000) < 150, `altitude ${f.state.pos[1]}`)
  })

  test(`${name}: takes off hands off within the runway, lands and stops`, () => {
    const runway = runways.find((r) => r.code === 'LSZA')!
    const f = new Flight(s, plain(280))
    const events: FlightEvent[] = []
    f.onEvent = (e) => events.push(e)
    f.reset({ runway })
    const c = controls()
    run(f, 5, c)
    assert.ok(f.state.airspeed < 0.05 && f.state.onGround, 'holds position at idle')
    assert.ok(Math.abs(f.state.agl) < 0.05 && Math.abs(f.state.gForce - 1) < 0.05, `${f.state.agl}`)
    c.throttle = 1
    let t = 0
    while (f.state.agl < 5 && t++ < 60 * 60) f.step(1 / 60, c)
    const roll = Math.hypot(f.state.pos[0] - runway.start[0], f.state.pos[2] - runway.start[1])
    assert.ok(roll < 1200, `take-off distance ${roll}`)
    run(f, 10, c)
    assert.ok(f.state.agl > 30 && !f.state.crashed)

    // Approach at three degrees with a small flare.
    f.reset({
      x: runway.start[0],
      z: runway.start[1],
      alt: 440,
      heading: runway.heading,
      speed: f.derived.stallSpeed * 1.35,
    })
    c.throttle = 0.1
    c.gear = true
    c.flaps = 1
    for (let i = 0; i < 60 * 120 && !events.length; i++) {
      const sink = f.state.agl > 12 ? -f.state.airspeed * 0.055 : -0.9
      c.pitch = fly(f, sink)
      c.throttle = Math.max(
        0,
        Math.min(1, 0.25 + (f.derived.stallSpeed * 1.3 - f.state.airspeed) * 0.05),
      )
      f.step(1 / 60, c)
    }
    const touch = events[0]
    assert.equal(touch?.type, 'touchdown')
    assert.ok(touch.type === 'touchdown' && touch.sink < 3 && !touch.water)
    const at = [...f.state.pos]
    Object.assign(c, { pitch: 0, throttle: 0, brake: true })
    run(f, 60, c)
    assert.ok(!f.state.crashed && events.some((e) => e.type === 'stopped'), JSON.stringify(events))
    assert.ok(Math.hypot(f.state.pos[0] - at[0], f.state.pos[2] - at[2]) < 900)
  })

  test(`${name}: conserves energy without thrust and drag`, () => {
    const { f, c } = airborne({ ...s, cd0: 0, induced: 0 }, 6000, s.cruise, plain(-9000))
    c.throttle = 0
    f.state.throttle = 0
    const e0 = energy(f)
    for (let i = 0; i < 60 * 60; i++) {
      c.pitch = fly(f, 8 * Math.sin(i / 90))
      c.roll = (0.25 * Math.cos(i / 70)) / s.rollRate
      f.step(1 / 60, c)
      assert.ok(!f.state.stall && !f.state.crashed)
      const drift = energy(f) / e0 - 1
      // Position is interpolated between substeps, velocity is not.
      assert.ok(Math.abs(drift) < 2e-3, `drift ${drift}`)
    }
  })

  test(`${name}: survives fuzzed input and frame times`, () => {
    let seed = 7
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    const hills: Ground = {
      heightAt: (x, z) => 900 + 600 * Math.sin(x / 900) * Math.cos(z / 700),
      waterAt: (x) => Math.sin(x / 900) < -0.95,
      levelAt: (x) => 9 + (Math.floor(Math.abs(x) / 2000) % 4),
    }
    const f = new Flight(s, hills)
    const start = () =>
      f.reset({ x: rnd() * 1e4, z: rnd() * 1e4, alt: 2500, heading: rnd() * 6, speed: s.cruise })
    start()
    const c = controls()
    for (let i = 0; i < 12000; i++) {
      if (i % 40 === 0) {
        const stick = () => (rnd() < 0.3 ? Math.sign(rnd() - 0.5) : rnd() < 0.3 ? 0 : rnd() * 2 - 1)
        Object.assign(c, { pitch: stick(), roll: stick(), yaw: stick(), throttle: rnd(), flaps: rnd() })
        c.gear = rnd() < 0.5
        c.brake = rnd() < 0.2
      }
      f.step(rnd() < 0.01 ? rnd() * 5 : rnd() * 0.04, c)
      const { pos, rot, omega, airspeed, gForce } = f.state
      assert.ok([...pos, ...rot, ...omega, airspeed, gForce].every(Number.isFinite), `step ${i}`)
      assert.ok(airspeed < s.maxSpeed * 2.5, `speed ${airspeed}`)
      if (f.state.crashed) start()
    }
  })
}

test('aero: full loop and roll', () => {
  const { f, c } = airborne(specs.aero, 2000, 95)
  c.throttle = 1
  c.pitch = 1
  let inverted = false
  let done = 0
  run(f, 20, c, (t) => {
    if (Math.abs(f.state.bank) > 2.6) inverted = true
    if (inverted && !done && Math.abs(f.state.bank) < 0.3 && Math.abs(f.state.pitch) < 0.1) done = t
    if (done) c.pitch = 0
  })
  assert.ok(done > 3 && done < 16, `loop ${done} s`)
  assert.ok(!f.state.crashed && f.state.airspeed > 50)
  c.roll = 1
  let rolled = 0
  run(f, 3, c, () => (rolled += -f.state.omega[2] / 60))
  assert.ok(rolled > 2 * Math.PI, `${rolled}`)
  c.roll = 0
  run(f, 12, c)
  assert.ok(Math.abs(f.state.bank) < 55 * DEG, `${f.state.bank}`)
})

test('an erratic beginner survives the first 30 seconds', () => {
  let seed = 3
  const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  for (const s of aircraft)
    for (let k = 0; k < 25; k++) {
      const { f, c } = airborne(s, 1000)
      run(f, 30, c, (t) => {
        if (Math.round(t * 60) % 45) return
        const on = rnd() < 0.5
        c.pitch = on ? (rnd() * 2 - 1) * 0.8 : 0
        c.roll = on ? (rnd() * 2 - 1) * 0.8 : 0
      })
      assert.ok(!f.state.crashed, s.id)
    }
})

test('a held roll key ends in a steep turn, not upside down, and letting go eases it', () => {
  for (const s of aircraft.filter((a) => a.id !== 'aero')) {
    const { f, c } = airborne(s, 2000)
    c.roll = 1
    run(f, 10, c, () => assert.ok(Math.abs(f.state.bank) < 70 * DEG, `${s.id} ${f.state.bank}`))
    assert.ok(f.state.bank > 50 * DEG && f.state.pos[1] > 1500, `${s.id} ${f.state.pos[1]}`)
    c.roll = 0
    run(f, 5, c)
    assert.ok(
      Math.abs(f.state.bank) < 42 * DEG && f.state.verticalSpeed > -8,
      `${s.id} ${f.state.bank}`,
    )
  }
})

test('letting go in a dive pulls out', () => {
  for (const s of aircraft) {
    const { f, c } = airborne(s, 3000)
    c.pitch = -1
    run(f, 4, c)
    c.pitch = 0
    run(f, 15, c)
    assert.ok(!f.state.crashed && f.state.pitch > -15 * DEG && Math.abs(f.state.bank) < 60 * DEG, s.id)
  }
})

test('load factor stays within limits at full deflection', () => {
  const { f, c } = airborne(specs.jet, 2000, 240)
  c.pitch = 1
  run(f, 4, c, () => assert.ok(f.state.gForce < specs.jet.maxG * 1.15, `${f.state.gForce} g`))
})

test('hitting a slope or water is a crash, reset recovers', () => {
  const slope: Ground = { ...plain(), heightAt: (x) => Math.max(0, x) }
  for (const [ground, water] of [
    [slope, false],
    [plain(0, true), true],
  ] as const) {
    const f = new Flight(specs.trainer, ground)
    const events: FlightEvent[] = []
    f.onEvent = (e) => events.push(e)
    f.reset({ x: -500, z: 0, alt: 160, heading: Math.PI / 2, speed: 55 })
    run(f, 100, controls())
    assert.deepEqual(events.at(-1), { type: 'crash', water })
    assert.ok(f.state.crashed)
    f.reset({ x: -500, z: 0, alt: 500, heading: 0, speed: 55 })
    assert.ok(!f.state.crashed)
  }
})

test('finer terrain arriving under a parked aircraft lifts it', () => {
  let level = -1
  const f = new Flight(specs.trainer, {
    heightAt: () => (level < 0 ? 0 : level * 100),
    waterAt: () => false,
    levelAt: () => level,
  })
  f.reset({ runway: runways[0] })
  const c = controls()
  run(f, 1, c)
  for (level = 8; level < 13; level++) run(f, 1, c)
  assert.ok(!f.state.crashed && Math.abs(f.state.pos[1] - 1201.3) < 0.1, `${f.state.pos[1]}`)
})

test('interpolated motion is smooth at uneven frame times', () => {
  const { f, c } = airborne(specs.jet)
  let last = [...f.state.pos]
  for (let i = 0; i < 600; i++) {
    const dt = 1 / 144 + (i % 7) * 0.002
    f.step(dt, c)
    const { pos } = f.state
    const v = Math.hypot(pos[0] - last[0], pos[1] - last[1], pos[2] - last[2]) / dt
    if (i > 3) assert.ok(Math.abs(v / f.state.airspeed - 1) < 0.01, `${v}`)
    last = [...pos]
  }
})

test('a frame costs far less than 0.1 ms', () => {
  const { f, c } = airborne(specs.aero, 40)
  run(f, 20, c)
  // Best of several batches, other processes may be busy.
  let ms = Infinity
  for (let k = 0; k < 20; k++) {
    const t = performance.now()
    for (let i = 0; i < 200; i++) f.step(1 / 60, c)
    ms = Math.min(ms, (performance.now() - t) / 200)
  }
  assert.ok(ms < 0.1, `${ms} ms`)
})

const valley: Ground = {
  ...plain(),
  heightAt: (x, z) => 600 + Math.min(2400, Math.abs(x - 1500 * Math.sin(z / 5000)) * 0.9),
}
for (const s of Object.values(specs))
  test(`${s.id}: course is flyable and clear of terrain`, () => {
    const start = { x: 0, z: 0, alt: 1500, heading: 0 }
    const rings = toRings(planCourse(valley, start, s), s)
    assert.ok(rings.length >= 8 && rings.length <= 10)
    for (let i = 0; i < rings.length; i++) {
      const { pos, radius } = rings[i]
      assert.ok(pos[1] - radius > valley.heightAt(pos[0], pos[2]) + 30)
      if (!i) continue
      const a = rings[i - 1]
      const d = Math.hypot(pos[0] - a.pos[0], pos[2] - a.pos[2])
      assert.ok(d > 500 && Math.abs(pos[1] - a.pos[1]) / d < 0.12)
      for (let k = 0; k <= 1; k += 0.1) {
        const x = a.pos[0] + (pos[0] - a.pos[0]) * k
        const z = a.pos[2] + (pos[2] - a.pos[2]) * k
        assert.ok(a.pos[1] + (pos[1] - a.pos[1]) * k > valley.heightAt(x, z) + 40)
      }
    }
  })

test('course reports passes, misses and the finish', () => {
  const course = new Race(
    'test',
    toRings(planCourse(valley, { x: 0, z: 0, alt: 1500, heading: 0 }, specs.trainer), specs.trainer),
  )
  const { state } = new Flight(specs.trainer, valley)
  const seen: string[] = []
  const n = course.rings.length
  course.rings.forEach((r, i) => {
    for (let k = -30; k <= 30; k++) {
      const side = i === 3 ? 150 : 0
      for (let a = 0; a < 3; a++) state.pos[a] = r.pos[a] + r.dir[a] * k * 8 + (a === 0 ? side : 0)
      const e = course.update(0.1, state)
      if (e) seen.push(e.type)
      if (e?.type === 'finished')
        assert.ok(e.missed === 1 && e.time > 5 && e.best && e.bestTime === e.time)
    }
  })
  assert.equal(seen.filter((t) => t === 'missed').length, 1)
  assert.equal(seen.length, n)
  assert.equal(seen.at(-1), 'finished')
})
