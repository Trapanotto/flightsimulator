import test from 'node:test'
import assert from 'node:assert/strict'
import { decodeTerrain, sampleTerrain } from '../src/world/quantized.js'
import { localGrid, step } from '../src/engine/math.js'
import { runway } from '../src/world/runway.js'
import { Flight } from '../src/flight/flight.js'
import { Circuit } from '../src/flight/circuit.js'
import { apronStart, localPosition } from '../src/world/apron.js'
import { TaxiRoute, atDistance } from '../src/flight/taxi.js'
import { fleet, places, launch } from '../src/flight/data.js'
import { samedanPilot } from './samedan-pilot.js'

function start() {
  const spot = launch(
    places.find((p) => p.name === 'Samedan'),
    3,
  )
  const grid = localGrid(spot.lon, spot.lat),
    strip = runway(grid, 'LSZS')
  const f = new Flight(fleet[0], spot, 3)
  const a = apronStart('LSZS'),
    [x, z] = localPosition(strip, a.along, a.side)
  f.pos = [x, f.pos[1], z]
  f.heading = strip.heading + a.turn
  return { flight: f, circuit: new Circuit(strip, true), grid }
}
const manual = { power: 0, brake: 0, roll: 0, pitch: 0, trim: 0, yaw: 0 }
// Optional network pass. Request only terrain crossed by the simulated aircraft.
async function terrain(grid) {
  const base = 'https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/'
  const metadata = await fetch(base + 'layer.json', { signal: AbortSignal.timeout(15000) })
  assert.ok(metadata.ok)
  const meta = await metadata.json()
  const tiles = new Map()
  return async (pos) => {
    const [lon, lat] = grid.geo(pos),
      z = 13,
      d = step(z)
    const x = Math.floor((lon + 180) / d),
      y = Math.floor((90 - lat) / d)
    const key = x + '/' + y
    let tile = tiles.get(key)
    if (!tile) {
      const url = meta.tiles[0]
        .replace('{version}', meta.version)
        .replace('{z}', z)
        .replace('{x}', x)
        .replace('{y}', 2 ** z - 1 - y)
      const response = await fetch(base + url, { signal: AbortSignal.timeout(15000) })
      assert.ok(response.ok, 'Terrain HTTP ' + response.status)
      tile = grid.tile(z, x, y)
      tile.mesh = decodeTerrain(await response.arrayBuffer(), tile.w, tile.h)
      tiles.set(key, tile)
    }
    const h = sampleTerrain(tile.mesh, pos[0] - tile.x0, pos[2] - tile.z0)
    assert.ok(Number.isFinite(h))
    return h
  }
}
for (const [weather, live, title] of [
  [0, false, 'bei klarem Himmel'],
  [3, false, 'bei Regen'],
  [0, true, 'mit gestreamtem Gelände'],
])
  test(
    'S5 · Platzrunde im Engadin mit zwei Haltepunkten ' + title,
    { skip: live && !process.env.LIVE },
    async (t) => {
      const app = start(),
        { flight: f, circuit: c } = app
      const pilot = samedanPilot()
      const cmd = (id) => f.systems.operate(id, f)
      let ground = 1707,
        minimum = Infinity
      const heights = live ? await terrain(app.grid) : null
      const tick = () => {
        const axes = c.taxi?.control(f, manual) ?? manual
        f.step(1 / 120, pilot.input(app, axes), { weather, assist: true, wind: 0 }, ground)
        c.update(f)
      }
      for (const key of ['master', 'fuel', 'engine']) cmd(key)
      for (let i = 0; i < 480; i++) tick()
      for (const key of ['avionics', 'nav', 'landing', 'flaps', 'parking']) cmd(key)
      const stops = []
      c.taxi.toggle(f)
      let returned = false
      for (let i = 0; i < 120 * 1050 && !f.crashed; i++) {
        tick()
        const u = c.taxi
        if (heights && i % 24 === 0) {
          ground = await heights(f.pos)
          if (!f.onGround && c.index > 0 && c.index < 5) minimum = Math.min(minimum, f.pos[1] - ground)
        }
        if (u?.holding) {
          const { along, side } = c.strip.relative(f.pos[0], f.pos[2])
          assert.ok(Math.abs(along - u.layout.dock) < 1 && Math.abs(side) > 38)
          assert.ok(f.speed < 0.02 && f.onGround)
          assert.equal(c.checklist(f).title, u.arrival ? 'Zurück zum Stand' : 'Zur Piste 03')
          assert.match(u.prompt(f)[1], /Z .*03/)
          for (let j = 0; j < 120; j++) tick()
          assert.equal(f.speed, 0)
          stops.push(u.halt)
          u.toggle(f)
          assert.ok(u.assist)
        }
        if (u?.arrival && f.speed <= 10 && !returned) {
          returned = true
          u.toggle(f)
          assert.ok(u.assist, 'Fehler ' + u.error + ' Position ' + u.miss)
        }
        if (c.phase === 'parking' && !u.assist) break
      }
      if (live) {
        t.diagnostic(Math.floor(minimum) + ' m Mindestabstand zum Terrain in den Phasen 2 bis 5')
        assert.ok(minimum > 90 && Number.isFinite(minimum))
      }
      assert.deepEqual(
        pilot.metrics().stages.filter((s) => s.startsWith('flying')),
        Array.from({ length: 6 }, (_, i) => 'flying' + i),
      )
      assert.ok(pilot.metrics().maxIn < 2 && pilot.metrics().maxOut < 1)
      assert.deepEqual(stops, ['P', 'S2'])
      assert.ok(!f.crashed && c.result.success)
      assert.ok(c.taxi.ready && c.taxi.distance < 1 && !c.finished)
      t.diagnostic(JSON.stringify(c.result))
      assert.ok(c.result.along > 100 && c.result.along < 400 && Math.abs(c.result.side) < 2)
      for (const key of ['parking', 'avionics', 'engine', 'fuel', 'master']) cmd(key)
      for (let i = 0; i < 450; i++) tick()
      assert.ok(c.finished && c.record.total > 18000 && c.record.airborne > 280)
      assert.ok(c.record.return > 1450 && c.record.parking < 1)
      t.diagnostic(
        Math.round(c.result.along) +
          ' m nach Schwelle, ' +
          Math.round(c.record.parking * 100) +
          ' cm zum Standpunkt',
      )
    },
  )
test('S5 · S2 zweimal passieren und bei langem Ausrollen über S4 zurückkehren', () => {
  const { flight: f, circuit: c } = start()
  const taxi = new TaxiRoute(c.strip, true, { along: 215 })
  const place = (along, side) => taxi.update(f, { along, side })
  place(342, 1.5)
  assert.equal(taxi.turn.label, 'S3')
  assert.ok(taxi.s < taxi.holdAt - 1000)
  place(997, 0)
  assert.equal(taxi.turn.label, 'S4')
  place(1799, 0)
  assert.ok(taxi.reverse)
  place(1748, 35)
  place(342, 39)
  assert.equal(taxi.halt, 'S2')
  assert.ok(taxi.holding)
  const gate = atDistance(taxi.route, taxi.holdAt)
  assert.ok(Math.abs(gate.a - 342) < 0.01 && Math.abs(gate.b - 39) < 0.01)
  place(342, 0)
  assert.ok(taxi.s > taxi.holdAt && taxi.remaining < 120)
  assert.equal(taxi.turn.label, 'Vorfeld')
  assert.equal(taxi.route.turns.at(-1).label, 'Stand S5')
})
