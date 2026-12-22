import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gunzipSync } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { FlightMixer } from '../src/audio/acoustics.js'
import { Traffic, condensation, exhausts } from '../src/world/traffic.js'
import { lighting } from '../src/engine/weather.js'
import { Storm } from '../src/engine/storm.js'
import { dominantLake } from '../src/engine/mirror.js'
import { lakeContains, unpackLakes } from '../src/world/lakes.js'
import { wingSection } from '../src/aircraft/wing.js'
import { basis } from '../src/engine/math.js'
import { Flight } from '../src/flight/flight.js'
import { places, fleet } from '../src/flight/data.js'

test('Schweizer Seen · Ufer, Insel, Höhen und Auswahl der Spiegelung', () => {
  const lakes = unpackLakes(JSON.parse(gunzipSync(readFileSync('public/seen.bin'))))
  for (const [x, y, level] of [
    [7.929, 46.714, 563.78],
    [7.73, 46.697, 557.67],
    [8.57, 47.32, 405.94],
    [8.96, 45.99, 270.58],
    [6.45, 46.422, 372.13],
  ]) {
    assert.equal(lakes.find((l) => lakeContains(l, x, y)).h, level)
  }
  assert.equal(
    lakes.some((l) => lakeContains(l, 7.866, 46.665)),
    false,
  )
  const island = {
    west: 0,
    east: 2,
    south: 0,
    north: 2,
    rings: [
      [0, 0, 2, 0, 2, 2, 0, 2],
      [0.3, 0.3, 1, 0.3, 1, 1, 0.3, 1],
    ],
  }
  assert.equal(lakeContains(island, 0.5, 0.5), false)
  assert.equal(lakeContains(island, 0.2, 0.2), true)
  const tile = { x0: -250, z0: -900, w: 500, h: 500, water: { id: 66, level: 563.78, fraction: 0.89 } }
  for (const h of [30, 200, 1200]) {
    assert.equal(dominantLake([tile], { pos: [0, 563.78 + h, 0], ...basis(0, -0.28) }), 563.78)
  }
  assert.equal(dominantLake([tile], { pos: [0, 590, 0], ...basis(Math.PI) }), null)
})
test('Wolkenhöhe, Gewitterzelle und verzögerter Donner', () => {
  const s = {
    weather: 5,
    wind: 5,
    quality: 1,
    hour: 14,
    baseShift: -300,
    cloudDepth: 0.75,
    lightning: true,
    sound: true,
  }
  const sky = lighting(s)
  assert.deepEqual(sky.cloudLayer, [1640, 8060])
  const events = [],
    sim = new Storm()
  const tick = (t) =>
    sim.step(
      t,
      s,
      { pos: [0, 600, 0], ...basis(0) },
      1640,
      () => 500,
      (...e) => events.push(e),
    )
  assert.equal(tick(0).pulse, 0)
  const hit = tick(3)
  assert.equal(hit.pulse, 1)
  assert.equal(tick(5).pulse, 0)
  assert.equal(events.length, 0)
  tick(17)
  assert.equal(events.length, 1)
  s.lightning = false
  assert.equal(tick(34).pulse, 0)
  assert.equal(events.length, 1)
})
test('Spuren folgen beiden Triebwerken, bleiben nach einer Kurve stehen und laufen aus', () => {
  const plane = new Flight(
    fleet[5],
    places.find((p) => p.name === 'Gotthard'),
  )
  const settings = { trails: true, traffic: true, weather: 1 }
  const sim = new Traffic()
  sim.reset(plane, 0)
  const update = (t) => sim.update(plane, basis(plane.heading), t, settings, () => 0)
  update(0)
  assert.ok(sim.targets.some((a) => a.wake.samples.length > 20))
  assert.equal(exhausts(plane.spec).length, 2)
  const old = sim.own.samples.at(-1)
  assert.equal(old.strength, 0.88)
  const preserve = old.points[0].slice()
  plane.heading += 0.5
  plane.pos[2] += 52
  update(0.4)
  assert.deepEqual(old.points[0], preserve)
  assert.notDeepEqual(sim.own.samples.at(-1).points[0], preserve)
  assert.notDeepEqual(old.points[0], old.points[1])
  const n = sim.own.samples.length
  update(0.4)
  assert.equal(sim.own.samples.length, n)
  plane.systems.engine = 'off'
  for (let i = 1; i < 115; i++) update(i)
  assert.ok(sim.own.samples.every((p) => p.strength === 0))
  settings.traffic = false
  update(115)
  assert.equal(sim.targets.length, 0)
  settings.trails = false
  update(116)
  assert.equal(sim.own.samples.length, 0)
  assert.equal(condensation(new Flight(fleet[4], { alt: 9900, heading: 0 }), 5), 0)
  assert.equal(condensation(new Flight(fleet[5], places[0]), 5), 0)
})
test('Tragflächen · spiegelgleiche Profile bis zum geschlossenen Aussenbogen', () => {
  for (const a of fleet.filter((a) => a.id !== 'heli')) {
    const [left, right] = [-1, 1].map((side) =>
      wingSection(a, side, a.span / 2, 0, -1, 1, 1.7, 0.52, 0.21),
    )
    for (const u of [0, 0.31, 0.75, 0.92, 0.98, 1]) {
      for (const v of [0, 0.25, 0.5, 0.75, 1]) {
        const [x, y, z] = left.profile(u, v)
        assert.deepEqual(right.profile(u, v), [-x, y, z])
        assert.ok([x, y, z].every(Number.isFinite))
      }
    }
    assert.ok(Math.abs(right.profile(1, 0)[0] - a.span / 2) < 0.00001)
    assert.deepEqual(right.profile(1, 0), right.profile(1, 0.5))
  }
})
test('Stereo · alle neun Profile bleiben im gültigen Pegelbereich, Segler ohne Motor', () => {
  for (const a of fleet) {
    const synth = new FlightMixer(48000)
    synth.set({ id: a.id, spool: 1, power: 1, air: 0 })
    let peak = 0
    for (let i = 0; i < 265; i++) {
      const l = new Float32Array(128),
        r = new Float32Array(128)
      synth.process(l, r)
      peak = Math.max(peak, ...l.map(Math.abs), ...r.map(Math.abs))
    }
    assert.ok(Number.isFinite(peak) && peak < 1, a.id)
    if (a.id === 'sail') assert.equal(peak, 0)
    else assert.ok(peak > 0.1, a.id)
  }
})
