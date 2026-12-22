import test from 'node:test'
import assert from 'node:assert/strict'
import { GlassWater, Wiper, blade, glassFlow, glassCapacity } from '../src/engine/glass-water.js'
import { basis } from '../src/engine/math.js'
import { fleet } from '../src/flight/data.js'
import { Shower } from '../src/engine/weather-rain.js'

const still = glassFlow(basis(0), 0, 0)
test('Wischer nur für ausgerüstete Modelle, Wechsel der fünf Stellungen', () => {
  const actual = fleet.filter((spec) => new Wiper(spec.id).present)
  assert.deepEqual(
    actual.map((spec) => spec.id),
    ['heli', 'liner', 'twin'],
  )
  for (const spec of actual) {
    const w = new Wiper(spec.id)
    for (const expected of ['Aus', 'Intervall', 'Langsam', 'Schnell', 'Automatik']) {
      assert.ok(w.cycle(true).endsWith(expected))
    }
  }
  const absent = new Wiper('sport')
  assert.match(absent.cycle(true), /keinen/)
  absent.step(0.03, 1, true)
  assert.equal(absent.angle, blade.parked)
})
test('Batterie, laufender Hub und selbsttätiges Parken', () => {
  const w = new Wiper('liner')
  for (let i = 0; i < 70; i++) w.step(1 / 60, 1, false)
  assert.equal(w.angle, blade.parked)
  for (let i = 0; i < 19; i++) w.step(1 / 60, 1, true)
  const angle = w.angle
  assert.ok(angle > 1)
  w.step(0.05, 1, false)
  assert.equal(w.angle, angle)
  w.cycle(true)
  w.step(0.05, 1, true)
  assert.ok(w.angle > angle)
  for (let i = 0; i < 120; i++) w.step(1 / 60, 1, true)
  assert.equal(w.angle, blade.parked)
  assert.equal(w.run, 0)
})
test('Intervall hält nach dem Rücklauf an und beginnt einen Folgezyklus', () => {
  const w = new Wiper('twin')
  w.cycle(true)
  w.cycle(true)
  for (let i = 0; i < 100; i++) w.step(0.02, 1, true)
  assert.equal(w.run, 0)
  assert.ok(w.pause > 2)
  for (let i = 0; i < 130; i++) w.step(0.02, 1, true)
  assert.ok(w.angle > blade.parked)
})
test('Übersprungene Winkel werden tatsächlich gewischt, Wasser bleibt ausserhalb des Sektors', () => {
  const pane = new GlassWater('heli')
  for (const r of [0.06, 0.32, 0.5411, 0.62]) {
    pane.birth(0)
    const d = pane.pool[pane.count - 1]
    d.x = blade.x - r * Math.cos(1.137)
    d.y = blade.y + r * Math.sin(1.137)
    d.r = 0.003
    d.pin = 2
  }
  pane.step(0.8, 0, still, true)
  assert.equal(pane.count, 4)
  pane.wiper.cycle(true)
  pane.wiper.cycle(true)
  pane.step(0.8, 0, still, true)
  assert.equal(pane.count, 3)
})
test('Nachlauf zeichnet nur den gefahrenen Winkel auf und verblasst bei Stromausfall', () => {
  const w = new Wiper('liner')
  for (let i = 0; i < 18; i++) w.step(1 / 60, 1, true)
  const first = w.trace.findIndex((value) => value === 1)
  assert.ok(first > 0 && first < w.trace.length * 0.5)
  assert.equal(w.trace.at(-1), 0)
  const peak = w.trace[first]
  const still = w.angle
  w.step(0.25, 1, false)
  assert.ok(w.trace[first] > 0 && w.trace[first] < peak)
  assert.equal(w.angle, still)
  for (let i = 0; i < 55; i++) w.step(1 / 60, 1, true)
  assert.ok(w.trace.at(-1) > 0.1)
})
test('Automatik hält bei Trockenheit, reagiert auf Nieselregen und wechselt bei Starkregen', () => {
  const w = new Wiper('liner')
  w.step(0.05, 0, true)
  assert.equal(w.run, 0)
  for (let i = 0; i < 22; i++) w.step(1 / 60, 0.17, true)
  assert.equal(w.run, 2)
  for (let i = 0; i < 100; i++) w.step(1 / 60, 1, true)
  assert.equal(w.run, 4)
  for (let i = 0; i < 240; i++) w.step(1 / 60, 0, true)
  assert.equal(w.run, 0)
  assert.equal(w.angle, blade.parked)
})
test('Stehende Tropfen vereinigen sich mit Erhaltung des Modellvolumens', () => {
  const pane = new GlassWater('sport')
  for (const r of [0.002, 0.003]) {
    pane.birth(0)
    Object.assign(pane.pool[pane.count - 1], { x: 0.1, y: 0.05, pin: 1, r })
  }
  pane.step(0.01, 0, still, true)
  assert.equal(pane.count, 1)
  assert.ok(Math.abs(pane.pool[0].r ** 3 - 0.002 ** 3 - 0.003 ** 3) < 1e-15)
})
test('Gravitation, Fluglage, Westwind und Fahrtwind ändern die Ablaufrichtung', () => {
  assert.ok(still.along < 0)
  assert.ok(glassFlow(basis(0, 0, Math.PI), 0, 0).along > 0)
  assert.ok(glassFlow(basis(0), 1, 11).across > 0)
  assert.ok(glassFlow(basis(Math.PI), 1, 11).across < 0)
  assert.ok(glassFlow(basis(0), 125, 0).along > 0.46)
})
test('Niederschlag und Abtrocknen sind zeitabhängig, Pause und Neustart stabil', () => {
  const pane = new GlassWater('falcon')
  pane.step(5, 1, still, true)
  assert.ok(pane.count > 2000 && pane.count <= glassCapacity)
  const initial = pane.count
  const pose = { ...pane.pool[0] }
  pane.step(0, 1, still, true)
  assert.equal(pane.count, initial)
  assert.deepEqual(pane.pool[0], pose)
  pane.step(0.1, 0, still, true)
  assert.ok(pane.count > 0 && pane.count < initial)
  pane.step(8, 0, still, true)
  assert.equal(pane.count, 0)
  const fresh = new GlassWater('falcon')
  fresh.step(5, 1, still, true)
  assert.equal(fresh.count, initial)
  assert.deepEqual(fresh.pool[0], pose)
})
test('Bei einer Böe wird nur der neue Zeitschritt verschoben', () => {
  const rain = Object.create(Shower.prototype)
  rain.drift = [0, 0]
  rain.move([0, 0, 0], 3600, 2)
  rain.move([0.5, 0, 0], 3600.1, 12)
  assert.ok(Math.abs(rain.velocity[0] - 5) < 1e-8)
  assert.ok(Math.abs(rain.drift[0] - 1.2) < 1e-8)
  assert.ok(Math.abs(rain.drift[1] - 0.204) < 1e-8)
  rain.move([0, 0, 0], 3600.2, 3, [0, -1])
  assert.ok(Math.abs(rain.drift[1] + 0.096) < 1e-8)
  rain.move([0, 0, 0], 3600.2, 3)
  assert.ok(Math.abs(rain.drift[0] - 1.2) < 1e-8)
})
