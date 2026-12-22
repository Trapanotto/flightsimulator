import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Flight } from '../src/flight/flight.js'
import { fleet, places, launch } from '../src/flight/data.js'
import { angle, dot } from '../src/engine/math.js'
import { balance, groundFactor } from '../src/flight/rigid-flight.js'
import { slipTrial, trial } from './manual-flight-rates.js'

const neutral = { yaw: 0, roll: 0, pitch: 0, trim: 0, power: 0, brake: 0 }
const calm = { assist: false, wind: 0, weather: 0 }
const extra = fleet.find((a) => a.id === 'extra')
function advance(f, n, input = {}, options = {}) {
  for (let i = 0; i < n; i++) f.step(1 / 120, { ...neutral, ...input }, { ...calm, ...options }, 424)
}
// Versioned game targets, tested with a 5% margin. These are regression
// references, not a comparison against certification test points.
const reference = {
  falcon: [36.5, 17.6, 4.79, 91.2, 33.5],
  sport: [26.5, 6.94, 5.19, 70, 24.3],
  jet: [52.9, 29.4, 3.71, 83.8, 49.4],
  sail: [null, null, 1.39, 28.3, 18.9],
  liner: [68.3, 24.3, 3.16, 37.8, 65.9],
  twin: [45.8, 18.2, 5.61, 53.1, 42.7],
  bi: [32.1, 11.9, 9.12, 164.2, 29.1],
  extra: [32.1, 23.7, 5.15, 226, 28.6],
}
for (const a of fleet.filter((a) => reference[a.id])) {
  test(a.name + ' · manuelle Flugdynamik bei 60, 120 und 240 Hz', () => {
    const rows = [60, 120, 240].map((hz) => trial(a, hz))
    for (const row of rows) {
      assert.ok(row.st > 0 && row.recovery > 0.2 && row.recovery < 1.85)
      assert.ok(row.aoa > 8 && row.aoa < 21)
      const values = [row.take, row.climb, row.glide, row.rate, row.speed]
      for (const [k, goal] of reference[a.id].entries()) {
        if (!goal) assert.equal(values[k], null)
        else assert.ok(Math.abs(values[k] / goal - 1) < 0.05, a.id + ' / ' + k + ' / ' + values[k])
      }
    }
    for (const column of ['take', 'climb', 'glide', 'speed', 'rate', 'aoa', 'recovery']) {
      const readings = rows.map((r) => r[column])
      assert.ok(Math.max(...readings) - Math.min(...readings) < 0.17, column)
    }
  })
}
test('EXTRA · seitlicher Abriss wechselt mit dem Seitenruder, Erholung braucht Höhe', () => {
  const runs = []
  for (const side of [-1, 1])
    for (const hz of [60, 120, 240]) {
      const x = slipTrial(side, hz)
      assert.ok(x.entry > 0.25 && x.separation > 0.58 && x.rate > 85)
      assert.ok(x.recovered > x.entry + 0.5 && x.level > x.recovered + 2)
      assert.ok(x.loss > 110 && x.loss < 280)
      runs.push(x.loss)
    }
  assert.ok(Math.max(...runs) - Math.min(...runs) < 1)
})
test('Trägheit, Drehimpuls und dreidimensionales Achsensystem bleiben stetig', () => {
  const f = new Flight(extra, places[0])
  advance(f, 34, { roll: 1 })
  const rate = f.rollRate
  advance(f, 1)
  assert.ok(rate > 1.9 && f.rollRate > 0.8 * rate)
  for (let i = 0; i < 1200; i++) {
    const prior = f.attitude
    advance(f, 1, {
      roll: Math.sin(i * 0.02),
      pitch: Math.cos(i * 0.033),
      yaw: 0.73 * Math.sin(i * 0.012),
    })
    const { r, u, f: nose } = f.attitude
    assert.ok(f.pos.every(Number.isFinite) && !f.crashed)
    assert.ok(dot(prior.u, u) > 0.991 && dot(prior.f, nose) > 0.994)
    for (const [a, b] of [
      [r, u],
      [u, nose],
      [nose, r],
    ]) {
      assert.ok(Math.abs(dot(a, b)) < 1e-9)
      assert.ok(Math.abs(dot(a, a) - 1) < 1e-9)
    }
  }
})
test('Helfer beim Schieben · Rückkehr ohne Sprung des Flugzeugs', () => {
  const f = new Flight(extra, places[0])
  advance(f, 62, { yaw: 0.93 })
  assert.ok(Math.abs(f.beta) > 0.18)
  for (let i = 0; i < 620; i++) {
    const prior = f.attitude
    advance(f, 1, {}, { assist: true })
    assert.ok(dot(prior.f, f.attitude.f) > 0.997)
  }
  assert.equal(f.dynamics, null)
  assert.equal(f.beta, 0)
})
test('Bodeneffekt und Tankmasse verändern Kräfte und Trägheitsmomente', () => {
  const f = new Flight(fleet[0], places[0])
  const before = balance(f)
  f.systems.tank = 30
  const after = balance(f)
  assert.ok(before.mass > after.mass && before.ix > after.ix && before.cg !== after.cg)
  const path = (height) => {
    const q = new Flight(extra, { ...places[0], alt: 1000 })
    q.pitch = 0.078
    q.step(1 / 120, neutral, calm, 1000 - height)
    return q
  }
  const low = path(1.65),
    high = path(156)
  assert.ok(groundFactor(1.65, extra.span) > groundFactor(156, extra.span))
  assert.ok(low.load > high.load)
})
test('Rollbewegung · Radlast und Nässe begrenzen das Lenkmoment', () => {
  const launchPoint = launch(places[2], 1)
  const taxi = (weather) => {
    const f = new Flight(fleet[0], launchPoint, 1)
    f.speed = 22
    const heading = f.heading
    advance(f, 90, { yaw: 1, brake: 0.47 }, { weather })
    return { turn: angle(f.heading - heading), slip: f.wheelSlip }
  }
  const wet = taxi(3),
    dry = taxi(0)
  assert.ok(dry.turn > wet.turn * 1.25 && wet.turn > 0)
  assert.ok(wet.slip < 0 && dry.slip < 0)
})
