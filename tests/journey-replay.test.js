// Sampled on 12 December 2026 at 601 points along the default plan,
// © swisstopo, ch.swisstopo.terrain.3d z11. Separate end-to-end test of
// control inputs and taxi paths. Terminal ramps use nominal flat heights.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tour, departureSpot, Voyage } from '../src/flight/voyage.js'
import { localGrid } from '../src/engine/math.js'
import { launch, fleet } from '../src/flight/data.js'
import { Flight } from '../src/flight/flight.js'
import { localPosition, apronStart } from '../src/world/apron.js'
import { journeyInput } from './voyage-pilot.js'

test('TBM von E5 nach S5 über 601 gespeicherte Höhen, mit beiden Rollhalten und Abschalten', () => {
  const plan = { ...tour(), start: 3, apron: true }
  const spot = launch(departureSpot(plan), plan.start)
  const f = new Flight(fleet[0], spot, plan.start)
  const c = new Voyage(plan, f, localGrid(spot.lon, spot.lat))
  const a = apronStart(plan.from),
    [x, z] = localPosition(c.strip, a.along, a.side)
  f.pos = [x, 424 + f.spec.clearance, z]
  f.heading = c.strip.heading + a.turn
  const app = { flight: f, circuit: c }
  const manual = { pitch: 0, roll: 0, yaw: 0, power: 0, trim: 0, brake: 0 }
  const s = { wind: 0, weather: 1, assist: true }
  const sample = JSON.parse(readFileSync(new URL('./zurich-samedan.json', import.meta.url)))
  assert.equal(sample.length, 601)
  const dt = 1 / 120
  const stages = new Set(),
    holds = new Set()
  const cmd = (name) => f.systems.operate(name, f)
  for (const k of ['master', 'fuel', 'engine']) cmd(k)
  for (let i = 0; i < 510; i++) f.step(dt, manual, s, 424)
  assert.ok(f.systems.running)
  for (const k of ['avionics', 'landing', 'nav', 'flaps', 'parking']) cmd(k)
  let lowest = Infinity
  for (let i = 0; i < 520000 && !c.finished; i++) {
    const t = c.taxi
    stages.add(c.phase)
    const remain = c.guidance(f).remaining
    const j = Math.min(600, Math.max(0, 600 * (1 - remain / c.path.total)))
    const r = j - Math.floor(j)
    const h =
      remain > c.path.total - 3700
        ? 424
        : remain < 1300
          ? 1707
          : sample[Math.floor(j)] * (1 - r) + sample[Math.ceil(j)] * r
    if (c.index > 0 && !c.final) lowest = Math.min(lowest, f.pos[1] - h)
    if (t && !t.assist && !t.pending && !t.ready && f.speed < 9.9 && f.throttle < 0.4) {
      if (t.holding) holds.add(t.halt)
      t.toggle(f)
    }
    const input = t?.control(f, manual) ?? manual
    f.step(dt, journeyInput(app, input), s, h)
    c.update(f, true)
    if (f.crashed) break
    if (t?.arrival && t.ready && f.speed < 0.4) {
      for (const k of ['parking', 'avionics', 'engine', 'fuel', 'master']) cmd(k)
      c.update(f, true)
    }
  }
  assert.ok(
    c.finished,
    JSON.stringify({
      stage: c.phase,
      leg: c.index,
      stand: c.taxi?.distance,
      crash: f.crashed,
      speed: f.speed,
      alt: f.pos[1],
      engine: f.systems.engine,
      throttle: f.throttle,
      holds: [...holds],
    }),
  )
  assert.deepEqual([...stages], ['outbound', 'departure', 'flight', 'inbound'])
  assert.deepEqual([...holds], ['E1', 'S2'])
  assert.equal(c.visited, c.points.length - 1)
  assert.ok(c.record.parking < 1 && c.record.total > 210000 && c.record.fuel > 50 && c.result.success)
  assert.ok(lowest > 150)
  assert.deepEqual(
    c.record.traffic.map((p) => p.code),
    ['LSZH', 'LSZS'],
  )
  for (const p of c.record.traffic) assert.ok(p.movements >= 2 && p.holds >= 1 && p.wait >= 5)
  if (process.env.REPORT) {
    mkdirSync('.playwright', { recursive: true })
    writeFileSync(
      '.playwright/journey-replay.json',
      JSON.stringify(
        {
          mode: 'z11-profile-flat-airports',
          stages: [...stages],
          holds: [...holds],
          lowest,
          ...c.record,
        },
        null,
        2,
      ) + '\n',
    )
  }
})
