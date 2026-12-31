// The whole game against the real elevation data: starts, runways, ring courses, landings.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type {
  AircraftSpec,
  CameraState,
  ControlInput,
  FlightEvent,
  Runway,
} from '../src/core/contracts.ts'
import { BOUNDS, lonLatToWorld } from '../src/core/geo.ts'
import { DEG } from '../src/core/math.ts'
import type { Vec3 } from '../src/core/math.ts'
import { places, runways } from '../src/core/places.ts'
import { aircraft } from '../src/aircraft/specs.ts'
import courses from '../src/flight/courses.json' with { type: 'json' }
import { Cameras } from '../src/flight/cameras.ts'
import { Flight, turnBack } from '../src/flight/flight.ts'
import { Race, toRings } from '../src/flight/race.ts'
import { alps } from './alps.ts'

const fine = alps(13)
/** What the lowest tier loads. */
const rough = alps(12)
const DT = 1 / 60
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const wrap = (a: number) => a - 2 * Math.PI * Math.round(a / (2 * Math.PI))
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
type Place = (typeof places)[number]
const start = (p: Place, s: AircraftSpec, ground = fine) => {
  const [x, z] = lonLatToWorld(p.lon, p.lat)
  const f = new Flight(s, ground)
  f.reset({ x, z, alt: p.alt, heading: p.heading * DEG, speed: s.cruise })
  return { f, c: controls({ throttle: f.state.throttle, gear: false }) }
}
/** Stick for a vertical speed and a bank angle, as a careful pilot flies. */
const steer = (f: Flight, c: ControlInput, vs: number, bank: number) => {
  const { state: s, spec } = f
  const pitch = Math.asin(clamp(vs / Math.max(s.airspeed, 10), -0.4, 0.4)) + s.aoa * Math.cos(s.bank)
  c.pitch = clamp(((pitch - s.pitch) * 3) / Math.min(spec.pitchRate, 1.1), -0.75, 0.75)
  c.roll = clamp(((bank - s.bank) * 2.2) / Math.min(spec.rollRate, 2), -0.75, 0.75)
}
const towards = (f: Flight, x: number, z: number, most = 45) => {
  const { pos, heading } = f.state
  return clamp(wrap(Math.atan2(x - pos[0], pos[2] - z) - heading) * 4, -most * DEG, most * DEG)
}
const pairs = places.flatMap((p) => aircraft.map((a) => [p, a] as const))

test('free start: clear of terrain, 60 seconds hands off without a crash', () => {
  for (const ground of [fine, rough])
    for (const [p, s] of pairs) {
      const { f, c } = start(p, s, ground)
      assert.equal(f.state.pos[1], p.alt, `${p.id}: start altitude is raised by the terrain`)
      assert.ok(f.state.agl > 300, `${p.id} ${f.state.agl}`)
      for (let t = 0; t < 60; t += DT) {
        f.step(DT, c)
        assert.ok(
          !f.state.crashed && (t > 30 || f.state.agl > 120),
          `${p.id} ${s.id} ${t} s ${f.state.agl}`,
        )
      }
    }
})

test('free start faces the landmark', () => {
  const marks: Record<string, [lon: number, lat: number, within: number]> = {
    jungfrau: [7.9626, 46.5368, 12],
    matterhorn: [7.6585, 45.9764, 12],
    luzern: [8.38, 46.999, 15],
    engadin: [9.79, 46.45, 15],
    lugano: [8.947, 45.977, 25],
    zuerich: [8.55, 47.35, 15],
  }
  for (const p of places) {
    const [lon, lat, within] = marks[p.id]
    const [x, z] = lonLatToWorld(p.lon, p.lat)
    const [mx, mz] = lonLatToWorld(lon, lat)
    const off = Math.abs(wrap(Math.atan2(mx - x, z - mz) - p.heading * DEG)) / DEG
    assert.ok(off < within, `${p.id} ${off}`)
  }
})

test('every runway: stands on the surface, takes off and climbs out over the terrain', () => {
  for (const r of runways)
    for (const s of aircraft) {
      const f = new Flight(s, fine)
      const seen: FlightEvent[] = []
      f.onEvent = (e) => seen.push(e)
      f.reset({ runway: r })
      const c = controls()
      for (let t = 0; t < 3; t += DT) f.step(DT, c)
      const label = `${r.code} ${s.id}`
      assert.ok(f.state.onGround && f.state.agl < 0.15 && f.state.airspeed < 0.1, label)
      c.throttle = 1
      let roll = 0
      for (let t = 0; t < 100; t += DT) {
        // Rotate, then climb and turn towards lower ground, as anybody would.
        if (f.state.agl > 60) {
          let bank = 0
          let low = Infinity
          for (const a of [0, -0.5, 0.5, -1, 1, -1.6, 1.6]) {
            let top = Math.abs(a) * 60
            for (const d of [1500, 3000, 4500]) {
              const h = f.state.heading + a
              const { pos } = f.state
              top = Math.max(top, fine.heightAt(pos[0] + Math.sin(h) * d, pos[2] - Math.cos(h) * d))
            }
            if (top < low - 80) [low, bank] = [top, clamp(a, -0.5, 0.5)]
          }
          steer(f, c, s.cruise * 0.09, bank)
        } else if (f.state.airspeed > f.derived.stallSpeed * 1.2) steer(f, c, 4, 0)
        c.gear = f.state.agl < 30
        f.step(DT, c)
        if (!roll && f.state.agl > 3)
          roll = Math.hypot(f.state.pos[0] - r.start[0], f.state.pos[2] - r.start[1])
        assert.ok(!f.state.crashed, `${label} crashed after ${t} s`)
        if (t > 40) assert.ok(f.state.agl > 25, `${label} ${f.state.agl} m after ${t} s`)
      }
      assert.ok(roll > 0 && roll < Math.min(1150, r.length), `${label} take-off run ${roll}`)
      assert.deepEqual(seen, [], `${label}: a take-off is no landing`)
    }
})

test('every ring course: first ring straight ahead, clear of terrain, flyable without a miss', () => {
  for (const [p, s] of pairs) {
    const id = `${p.id}.${s.id}` as keyof typeof courses
    const rings = toRings(courses[id], s)
    assert.equal(rings.length, 9, id)
    const { f, c } = start(p, s)
    const from = [...f.state.pos]
    const first = rings[0].pos
    const ahead = Math.atan2(first[0] - from[0], from[2] - first[2]) - p.heading * DEG
    assert.ok(Math.abs(wrap(ahead)) < 1 * DEG, `${id} is stale, run scripts/plan_courses.ts`)
    for (const ground of [fine, rough])
      rings.forEach((r, i) => {
        const a = i ? rings[i - 1].pos : (from as Vec3)
        for (let k = 0; k <= 1; k += 0.02) {
          const [x, y, z] = [0, 1, 2].map((j) => a[j] + (r.pos[j] - a[j]) * k)
          assert.ok(y - r.radius > ground.heightAt(x, z), `${id} ring ${i} at ${k}`)
        }
      })
    const race = new Race(id, rings)
    let t = 0
    let reached = 0
    let missed = 0
    while (!race.finished && t < 400) {
      const next = rings[race.next]
      // Hands off up to the first ring.
      if (race.next) {
        const d = Math.hypot(next.pos[0] - f.state.pos[0], next.pos[2] - f.state.pos[2])
        const vs = ((next.pos[1] - f.state.pos[1]) / Math.max(d, 100)) * f.state.airspeed
        steer(f, c, clamp(vs, s.cruise * -0.13, s.cruise * 0.14), towards(f, next.pos[0], next.pos[2]))
        c.throttle = clamp(
          f.trimThrottle(s.cruise, f.state.pos[1]) + (s.cruise - f.state.airspeed) * 0.03 + vs * 0.03,
          0,
          1,
        )
      }
      f.step(DT, c)
      t += DT
      assert.ok(!f.state.crashed, `${id} crashed before ring ${race.next}`)
      const e = race.update(DT, f.state)
      if (e?.type === 'missed') missed++
      if (race.next === 1 && !reached) reached = t
    }
    assert.ok(reached > 10 && reached < 20, `${id} first ring after ${reached} s`)
    assert.ok(
      race.finished && race.missed + missed === 0,
      `${id} ring ${race.next}, ${race.missed} missed`,
    )
  }
})

/** Straight-in approach on three degrees with a flare, then brakes. */
const land = (r: Runway, s: AircraftSpec, brake: boolean) => {
  const f = new Flight(s, fine)
  const seen: FlightEvent[] = []
  f.onEvent = (e) => seen.push(e)
  const sin = Math.sin(r.heading)
  const cos = -Math.cos(r.heading)
  const far = 3000
  const aim = Math.min(300, r.length * 0.15)
  const base = fine.heightAt(...r.start)
  f.reset({
    x: r.start[0] - sin * far + cos * 60,
    z: r.start[1] - cos * far - sin * 60,
    alt: base + (far + aim) * 0.07,
    heading: r.heading,
    speed: f.derived.stallSpeed * 1.5,
  })
  const c = controls({ throttle: 0.3, flaps: 1 })
  const speed = f.derived.stallSpeed * 1.25
  for (let t = 0; t < 240 && !f.state.crashed && seen.at(-1)?.type !== 'stopped'; t += DT) {
    const { pos, onGround, agl, airspeed } = f.state
    const dx = pos[0] - r.start[0]
    const dz = pos[2] - r.start[1]
    const along = dx * sin + dz * cos
    const side = dz * sin - dx * cos
    if (onGround && seen.length) {
      Object.assign(c, controls({ brake, flaps: 1 }))
      c.yaw = clamp(-side * 0.02 - wrap(f.state.heading - r.heading) * 2, -0.5, 0.5)
    } else {
      const path = base + (aim - along) * 0.07
      const vs = agl < 9 ? -0.7 - agl * 0.12 : -airspeed * 0.07 + (path - pos[1]) * 0.25
      steer(
        f,
        c,
        vs,
        clamp(
          towards(f, pos[0] + sin * 600 + cos * side * 2, pos[2] + cos * 600 - sin * side * 2),
          -0.3,
          0.3,
        ),
      )
      c.throttle = agl < 9 ? 0 : clamp(0.35 + (speed - airspeed) * 0.06, 0, 1)
    }
    f.step(DT, c)
  }
  const dx = f.state.pos[0] - r.start[0]
  const dz = f.state.pos[2] - r.start[1]
  return { f, seen, along: dx * sin + dz * cos, side: Math.abs(dz * sin - dx * cos) }
}
test('approach, touchdown and stop on the runway, with and without brakes', () => {
  for (const code of ['LSZH', 'LSGS', 'LSZB', 'LSGG', 'LSZR'])
    for (const s of aircraft)
      for (const brake of [true, false]) {
        const r = runways.find((q) => q.code === code)!
        const { f, seen, along, side } = land(r, s, brake)
        const label = `${code} ${s.id} ${brake} ${JSON.stringify(seen)} ${along} ${side}`
        assert.equal(seen[0]?.type, 'touchdown', label)
        assert.ok(
          seen.every((e) => e.type !== 'touchdown' || (e.sink < 3.2 && !e.water)),
          label,
        )
        assert.equal(seen.at(-1)?.type, 'stopped', label)
        assert.equal(seen.filter((e) => e.type === 'stopped').length, 1, label)
        assert.ok(!f.state.crashed && along > 0 && along < r.length && side < r.width / 2, label)
      }
})

test('ditching on a lake ends in the water, flying into a wall ends on the rock', () => {
  const [x, z] = lonLatToWorld(8.42, 47.01)
  for (const s of aircraft) {
    const f = new Flight(s, fine)
    const seen: FlightEvent[] = []
    f.onEvent = (e) => seen.push(e)
    assert.ok(fine.waterAt(x, z))
    f.reset({ x, z, alt: fine.heightAt(x, z) + 160, heading: 100 * DEG, speed: s.cruise * 0.7 })
    const c = controls({ flaps: 1 })
    for (let t = 0; t < 120 && !f.state.crashed; t += DT) {
      steer(f, c, f.state.agl < 10 ? -0.6 : -5, 0)
      f.step(DT, c)
    }
    assert.deepEqual(seen.at(-1), { type: 'crash', water: true }, s.id)

    const [mx, mz] = lonLatToWorld(7.6585, 45.9764)
    // All cameras stay above the slope, also in the seconds after the impact.
    const views = (['chase', 'orbit', 'cockpit'] as const).map((mode) => {
      const cameras = new Cameras()
      cameras.mode = mode
      cameras.aspect = 1.6
      return cameras
    })
    const out: CameraState = { pos: [0, 0, 0], rot: [0, 0, 0, 1], fovY: 1, near: 1 }
    const look = () => {
      for (const view of views) {
        view.update(DT, f.state, s, fine, [0, 0], out)
        const above = out.pos[1] - fine.heightAt(out.pos[0], out.pos[2])
        assert.ok(
          above > (view.mode === 'cockpit' && !f.state.crashed ? -1 : 2.4),
          `${s.id} ${view.mode} ${above}`,
        )
      }
    }
    f.reset({ x: mx - 3000, z: mz, alt: 3900, heading: 90 * DEG, speed: s.cruise })
    for (let t = 0; t < 120 && !f.state.crashed; t += DT) {
      steer(f, c, 0, towards(f, mx, mz))
      c.throttle = 0.7
      if (f.state.agl < 700) c.pitch = -1
      f.step(DT, c)
      if (f.state.agl < 200) look()
    }
    for (let t = 0; t < 2; t += DT) look()
    assert.deepEqual(seen.at(-1), { type: 'crash', water: false }, s.id)
  }
})

test('the edge of the map turns the aircraft back gently', () => {
  for (const s of aircraft)
    for (const heading of [250, 270, 300]) {
      const f = new Flight(s, { ...fine, heightAt: () => 0 })
      f.reset({ x: BOUNDS[0] + 12000, z: 0, alt: 3000, heading: heading * DEG, speed: s.cruise })
      const c = controls({ throttle: f.state.throttle })
      let active = false
      let turns = 0
      for (let t = 0; t < 400; t += DT) {
        c.roll = 0
        const now = turnBack(f.state, c, active)
        if (now && !active) turns++
        active = now
        f.step(DT, c)
        assert.ok(
          f.state.pos[0] > BOUNDS[0] + 500 && Math.abs(f.state.bank) < 50 * DEG,
          `${s.id} ${heading}`,
        )
      }
      assert.ok(turns === 1 && f.state.pos[0] > BOUNDS[0] + 9000, `${s.id} ${heading} ${turns}`)
    }
})
