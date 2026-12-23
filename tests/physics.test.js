import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Flight } from '../src/flight/flight.js'
import { fleet, places, launch } from '../src/flight/data.js'
import { localGrid, step } from '../src/engine/math.js'
import { sampleTerrain, decodeTerrain } from '../src/world/quantized.js'

const input = { roll: 0, pitch: 0, yaw: 0, trim: 0, power: 0, brake: 0 }
const settings = { assist: true, wind: 0, weather: 0 }
const field = launch(places[2], 1)
function tick(f, n, control = {}, floor = 424, opts = {}) {
  for (let i = 0; i < n; i++) f.step(1 / 120, { ...input, ...control }, { ...settings, ...opts }, floor)
}
for (const a of fleet) {
  test(a.name + ' · stabiler Flug ohne Eingaben', () => {
    const f = new Flight(a, places[0])
    tick(f, 7200)
    assert.ok(!f.crashed && !f.onGround)
    assert.ok(f.pos.every(Number.isFinite))
    assert.ok(Math.abs(f.pos[1] - places[0].alt) < 140)
    assert.ok(f.distance > 1500)
  })
  if (a.thrust)
    test(a.name + ' · Boden und Abheben', () => {
      const f = new Flight(a, field, 1)
      tick(f, 360)
      assert.ok(f.onGround && Math.abs(f.pitch) < 0.001)
      for (let i = 0; i < 5400 && f.onGround; i++)
        tick(f, 1, { power: 1, pitch: a.id !== 'heli' && f.speed > a.stall ? 1 : 0 })
      assert.ok(!f.crashed && !f.onGround)
      assert.ok(f.distance < 2300)
    })
}
test('Strömungsabriss bei niedriger Geschwindigkeit und gezogenem Höhenruder', () => {
  const f = new Flight(fleet[0], places[0])
  f.speed = 26
  tick(f, 240, { pitch: 1, power: -1 })
  assert.ok(f.stall && f.vs < 0)
})
test('Abheben bei wechselnder Böenphase ohne Scheinlandung', () => {
  for (const weather of [1, 2, 3]) {
    for (let i = 0; i < 16; i++) {
      const f = new Flight(fleet[0], field, 1)
      f.time = i * 0.19
      for (let k = 0; k < 5000 && f.onGround && !f.touchdown; k++)
        tick(f, 1, { power: 1, pitch: f.speed > 43 ? 1 : 0 }, 424, { weather })
      assert.ok(!f.onGround && !f.touchdown)
      tick(f, 15, { power: 1, pitch: 0.37 }, 424, { weather })
      assert.ok(!f.onGround && f.vs > 0)
    }
  }
})
test('Ansteigende Piste unterbricht das Abheben nicht', () => {
  const f = new Flight(fleet[0], field, 1)
  for (let k = 0; k < 5000 && f.onGround; k++) tick(f, 1, { power: 1, pitch: f.speed > 43 ? 1 : 0 })
  assert.ok(!f.onGround && f.vs >= 0)
  tick(f, 1, { power: 1, pitch: 1 }, 424.05)
  assert.ok(!f.onGround && !f.crashed && f.touchdown === null)
  tick(f, 120, { power: 1, pitch: 0.15 }, 424.09)
  assert.ok(f.pos[1] > 424.09 + f.spec.clearance)
})
test('Leichte Landung und Bremsen', () => {
  const f = new Flight(fleet[0], field, 2)
  f.pos[1] = 424 + f.spec.clearance + 0.004
  f.gamma = -0.045
  tick(f, 2)
  assert.ok(f.onGround && f.landed && !f.crashed && f.touchdown.vs < 0)
  tick(f, 2100, { brake: 1, power: -1 })
  assert.ok(f.speed < 0.1)
})
test('Harte Landung und eingezogenes Fahrwerk lösen einen Aufprall aus', () => {
  for (const [gamma, gear] of [
    [-0.33, true],
    [-0.035, false],
  ]) {
    const f = new Flight(fleet[0], field, 2)
    f.pos[1] = 424 + f.spec.clearance + 0.005
    f.gamma = gamma
    f.gear = gear
    f.gearPos = +gear
    tick(f, 2)
    assert.equal(f.crashed, true)
  }
})
test('Rollstabilisierung ist abschaltbar', () => {
  const assisted = new Flight(fleet[0], places[0]),
    manual = new Flight(fleet[0], places[0])
  assisted.roll = manual.roll = 0.54
  tick(assisted, 360)
  tick(manual, 360, {}, 424, { assist: false })
  assert.ok(assisted.roll < 0.1 && manual.roll > 0.45)
})
test('Höhe im Dreieck und ausserhalb', () => {
  const m = {
    count: 3,
    indices: [0, 1, 2],
    v: [0, 10, 0, 0, 0, 0, 1, 20, 0, 0, 0, 0, 0, 30, 1, 0, 0, 0],
  }
  assert.equal(sampleTerrain(m, 0.25, 0.25), 17.5)
  assert.equal(sampleTerrain(m, 1, 1), null)
})
test('WGS84 und lokale Koordinaten sind umkehrbar', () => {
  const g = localGrid(7.888, 46.63)
  const pos = g.pos(8.009, 46.46, 2150)
  assert.deepEqual(g.geo(pos), [8.009, 46.46])
})
test('Live · Höhenkontrolle an drei Schweizer Flugplätzen', { skip: !process.env.LIVE }, async () => {
  for (const index of [2, 3, 7]) {
    const { lat, lon, alt } = launch(places[index], 1)
    const z = 15,
      x = Math.floor((180 + lon) / step(z)),
      y = Math.floor((90 - lat) / step(z))
    const tile = localGrid(lon, lat).tile(z, x, y)
    const url =
      'https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/20250101/' +
      z +
      '/' +
      x +
      '/' +
      (2 ** z - 1 - y) +
      '.terrain?v=1.43646.0'
    const res = await fetch(url)
    assert.ok(res.ok)
    const geo = decodeTerrain(await res.arrayBuffer(), tile.w, tile.h)
    const height = sampleTerrain(geo, -tile.x0, -tile.z0)
    assert.ok(Math.abs(height - alt) < 5, places[index].name + ' ' + height + ' m')
  }
})
import { runway, landingReport } from '../src/world/runway.js'
test('Start und Anflug liegen bei allen Flugplätzen auf der Pistenachse', () => {
  for (const p of places) {
    for (const start of [1, 2]) {
      const l = launch(p, start)
      const strip = runway(localGrid(l.lon, l.lat), p.airport)
      const { along, side, inside } = strip.relative(0, 0)
      assert.ok(Math.abs(side) < 3, p.airport)
      assert.ok(Math.abs(along - (start === 1 ? 95 : -3400)) < 3)
      assert.equal(inside, start === 1)
      const text = landingReport({ touchdown: { x: 0, z: 0, vs: -1.5 } }, strip)
      assert.ok(
        text.includes('295 ft/min') && text.includes(start === 1 ? 'Mittellinie' : 'Aussenlandung'),
      )
    }
  }
})
