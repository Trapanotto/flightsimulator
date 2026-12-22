import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Flight } from '../src/flight/flight.js'
import { fleet, places, launch } from '../src/flight/data.js'
import { basis, angle, dot, localGrid } from '../src/engine/math.js'
import { Cabin, Jumper } from '../src/flight/people.js'
import { lighting } from '../src/engine/weather.js'
import { lightsFor } from '../src/world/airfield.js'
import { Showcase } from '../src/flight/showcase.js'
import { runway } from '../src/world/runway.js'

const dt = 1 / 120
const calm = { assist: true, wind: 0, weather: 0 }
const neutral = { power: 0, brake: 0, yaw: 0, roll: 0, pitch: 0, trim: 0 }
for (const axis of ['pitch', 'roll'])
  for (const assist of [true, false]) {
    test(
      (axis === 'pitch' ? 'Looping' : 'Rolle') + ' · ' + (assist ? 'mit' : 'ohne') + ' Stabilisierung',
      () => {
        const f = new Flight(
          fleet.find((a) => a.id === 'extra'),
          places[0],
        )
        let turn = 0,
          last = 0
        let b = basis(f.heading),
          prev = b,
          negative = false,
          complete = false
        const horizon = f.pos[1]
        for (let k = 0; k < 120 * 19; k++) {
          f.step(dt, { ...neutral, power: 1, [axis]: 1 }, { ...calm, assist }, 400)
          const dir = f.attitude || basis(f.heading, f.pitch, f.roll)
          assert.ok(Math.abs(dot(dir.u, dir.r)) < 1e-6)
          assert.ok(
            dot(dir.f, prev.f) > 0.994 && dot(dir.u, prev.u) > 0.992,
            'Kontinuität in der Senkrechten',
          )
          assert.ok(!f.crashed && Number.isFinite(f.speed))
          if (dir.u[1] < -0.92) {
            negative = true
            if (axis === 'pitch') assert.ok(f.pos[1] > horizon + 100)
          }
          turn += angle(f.roll - last)
          last = f.roll
          if (
            negative &&
            (axis === 'roll' ? turn > Math.PI * 2 - 0.05 : dir.u[1] > 0.97 && dot(dir.f, b.f) > 0.91)
          ) {
            complete = true
            break
          }
          prev = dir
        }
        assert.ok(complete)
      },
    )
  }
test('Bodenfahrt · auf nassem Belag verlängert sich der Bremsweg', () => {
  const brake = (weather) => {
    const f = new Flight(fleet[0], launch(places[2], 1), 1)
    f.speed = 27
    for (let k = 0; k < 1200 && f.speed > 0.01; k++)
      f.step(dt, { ...neutral, brake: 1 }, { ...calm, weather }, 424)
    assert.ok(f.speed <= 0.01)
    return f.distance
  }
  assert.ok(brake(3) > brake(0) * 1.13)
})
test('Alle Kabinen · Gang und Begrenzungen bewegen sich im lokalen Raum', () => {
  for (const a of fleet) {
    const f = new Flight(a, places[0]),
      c = new Cabin(f)
    for (let i = 0; i < 200; i++) c.move(new Set(['KeyW']), Math.PI, 0.1)
    assert.ok(c.z > 1 && c.z < c.end)
    if (a.id === 'falcon') assert.ok(Math.abs(c.z - c.front - 1.246) < 1e-6)
    const pos = c.camera(f, basis(f.heading, 0.77, 2.45), Math.PI, 0, 1, 1.6).pos
    assert.ok(pos.every(Number.isFinite))
    for (let i = 0; i < 200; i++) c.move(new Set(['KeyS']), Math.PI, 0.1)
    // The dedicated TBM interior puts the cockpit bulkhead at z = -0.72 m
    // relative to the aircraft. Its aisle coordinates start at the cabin front.
    if (a.id === 'falcon') assert.ok(Math.abs(c.z - c.front + 0.72) < 1e-6)
    else assert.equal(c.z, -0.32)
  }
})
test('Anlasser und verfügbare Schalter für alle Muster', () => {
  for (const spec of fleet) {
    const f = new Flight(spec, launch(places[2], 3), 3)
    const s = f.systems
    assert.equal(s.has('gear'), spec.retract)
    assert.equal(s.has('engine'), spec.id !== 'sail')
    for (const id of ['master', 'fuel', 'engine', 'avionics']) s.operate(id, f)
    for (let i = 0; i < 1100; i++) f.step(dt, neutral, calm, 424)
    assert.equal(s.running, spec.id !== 'sail')
    assert.equal(f.speed, 0)
    assert.ok(s.screens)
  }
})
test('Absprung · manueller und automatischer Schirm, freier Fall und Landung', () => {
  for (const mode of ['auto', 'manuell', 'ohne']) {
    const f = new Flight(fleet[0], places[0])
    const j = new Jumper(f)
    const keys = new Set(['KeyD'])
    for (let i = 0; i < 120 * 300 && !j.landed && !j.failed; i++) {
      if (i === 240 && mode === 'manuell') j.open()
      j.step(dt, i < 360 ? keys : new Set(), { ...calm, assist: mode === 'auto' }, 1750)
    }
    assert.equal(j.failed, mode === 'ohne')
    assert.equal(j.landed, mode !== 'ohne')
    assert.ok(j.heading !== f.heading)
    if (j.landed) {
      assert.ok(j.inflation === 1 && j.impact < 6)
      const p = j.pos.slice()
      j.camera({ elevation: () => ({ h: 1750 }) }, new Set(['KeyW']), 0, 0, 1, 1.6, 0.1)
      assert.notDeepEqual(p, j.pos)
    }
  }
})
test('Vorschau · Bewegung und Pause verändern den späteren Startzustand nicht', () => {
  const flight = new Flight(fleet[0], places[0])
  const v = new Showcase(flight, 0),
    world = { elevation: () => ({ h: 900 }) }
  v.update(flight, 0, world)
  const pos = flight.pos.slice(),
    roll = flight.roll
  for (let k = 0; k < 240; k++) v.update(flight, 1 / 60, world)
  assert.ok(Math.hypot(flight.pos[0], flight.pos[2]) > 190 && roll !== flight.roll)
  const pause = flight.pos.slice()
  v.update(flight, 0, world)
  assert.deepEqual(flight.pos, pause)
  assert.deepEqual(new Flight(fleet[0], places[0]).pos, pos)
})
test('Sämtliche Pisten · Schwellenfeuer und Anflugbeleuchtung', () => {
  for (const p of places) {
    const strip = runway(localGrid(p.lon, p.lat), p.airport)
    const lights = lightsFor(strip)
    assert.equal(lights.filter((l) => l.kind === 4).length, 13)
    assert.equal(lights.filter((l) => l.kind >= 6).length, 4)
    assert.ok(lights.every((l) => Number.isFinite(l.x + l.z)))
  }
  assert.ok(
    lighting({ ...calm, hour: 12, quality: 1 }).light >
      lighting({ ...calm, hour: 19.5, quality: 1 }).light,
  )
})
