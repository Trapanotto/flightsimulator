import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeTerrain, sampleTerrain } from '../src/world/quantized.js'
import { step } from '../src/engine/math.js'
import { Flight } from '../src/flight/flight.js'
import { fleet, places, launch } from '../src/flight/data.js'
import { flightControls } from './pilot.js'
import { localGrid } from '../src/engine/math.js'
import { runway } from '../src/world/runway.js'
import { Circuit } from '../src/flight/circuit.js'
const launchPoint = launch(places[2], 3)
const grid = localGrid(launchPoint.lon, launchPoint.lat)
function setup() {
  const f = new Flight(fleet[0], launchPoint, 3)
  const strip = runway(grid, 'LSZH')
  f.heading = strip.heading
  const c = new Circuit(strip)
  const s = f.systems
  const cmd = (n) => s.operate(n, f)
  let ground = 424,
    steps = 0
  const tick = (pitch = 0, roll = 0, power = 0, brake = 0, terrain = null) => {
    if (terrain && steps++ % 6 === 0) ground = terrain(f.pos)
    f.step(
      1 / 120,
      { power, roll, pitch, yaw: 0, brake, trim: 0 },
      { assist: true, weather: 0, wind: 0 },
      ground,
    )
    c.update(f)
  }
  return { f, s, c, cmd, tick }
}
function fly(terrain) {
  const { f, s, c, cmd, tick } = setup()
  const advance = (...args) => tick(args[0], args[1], args[2], args[3], terrain)
  for (const name of ['master', 'fuel', 'engine']) cmd(name)
  for (let k = 0; k < 410; k++) advance()
  for (const name of ['avionics', 'nav', 'landing', 'flaps', 'parking']) cmd(name)
  for (let k = 0; k < 4000 && f.onGround; k++) advance(f.speed > 43 ? 1 : 0, 0, 1)
  assert.ok(!f.onGround && !f.crashed && !f.touchdown)
  cmd('gear')
  for (let k = 0; k < 3; k++) cmd('flaps')
  cmd('landing')
  for (let k = 0; k < 120 * 600 && !f.onGround && !f.crashed; k++) {
    const { pitch, roll, power } = flightControls(f, c, cmd)
    advance(pitch, roll, power)
  }

  assert.ok(f.onGround && f.landed && !f.crashed)
  assert.equal(c.index, 5)
  assert.ok(c.result.success && c.result.inside && !c.finished)
  assert.ok(c.result.sink < 625 && Math.abs(c.result.side) < 3)
  assert.ok(s.tank < s.capacity)
  for (let k = 0; k < 1800; k++) advance(0, 0, -1, 1)
  assert.ok(f.speed < 0.1)
  assert.ok(c.strip.relative(f.pos[0], f.pos[2]).inside)
  for (const name of ['parking', 'flaps', 'flaps', 'avionics', 'engine', 'fuel', 'master']) cmd(name)
  for (let k = 0; k < 300; k++) advance()
  assert.ok(c.finished && s.parking && !s.spool && !s.master && !s.screens)
  return c.result
}

test('Kaltstart · Schaltsperren, Anlassen, Parkbremse und Hochlauf', () => {
  const { s, f, cmd, tick } = setup()
  assert.ok(!s.master && !s.running && !s.screens && s.parking)
  assert.match(cmd('engine'), /Batterie/)
  cmd('master')
  assert.match(cmd('engine'), /Kraftstoff/)
  assert.match(cmd('gear'), /gesperrt/)
  cmd('fuel')
  cmd('engine')
  for (let k = 0; k < 180; k++) tick()
  assert.ok(s.spool > 0 && s.spool < 1 && !s.running)
  assert.match(cmd('fuel'), /abstellen/)
  for (let k = 0; k < 240; k++) tick()
  assert.ok(s.running && s.spool === 1)
  cmd('avionics')
  assert.equal(s.screens, true)
  for (let k = 0; k < 420; k++) tick(0, 0, 1)
  assert.equal(f.speed, 0)
  assert.match(cmd('engine'), /Leerlauf/)
  cmd('parking')
  for (let k = 0; k < 120; k++) tick()
  assert.ok(f.speed > 1)
  assert.match(cmd('parking'), /Stand/)
})

test('Runde · vorzeitiges Aufsetzen zählt nicht als Abschluss', () => {
  const { f, c, s } = setup()
  s.wentFlying = true
  f.touchdown = { x: 0, z: 0, vs: -1 }
  c.update(f)
  c.update(f)
  assert.ok(c.result.inside && !c.result.success && !c.finished)
})

// Feedback commands are test inputs only. The pilot never writes to the position,
// airspeed, attitude, or circuit progress during the flight.
test('Daher TBM 960 · Kaltstart, sechs Wegpunkte, Landung und Abstellen', () => fly())

test(
  'Live · Übungsrunde mit Höhenprofil aus dem Terrain Service',
  { skip: !process.env.LIVE },
  async (t) => {
    const tiles = new Map()
    const root = 'https://3d.geo.admin.ch/ch.swisstopo.terrain.3d/v1/'
    const metadata = await fetch(root + 'layer.json')
    assert.ok(metadata.ok)
    const meta = await metadata.json()
    function tileAt(pos) {
      const [lon, lat] = grid.geo(pos)
      const z = Math.hypot(pos[0], pos[2]) < 1200 ? 14 : 12,
        d = step(z)
      const x = Math.floor((lon + 180) / d),
        y = Math.floor((90 - lat) / d)
      const key = [z, x, y].join('/')
      if (!tiles.has(key)) tiles.set(key, { z, x, y, ...grid.tile(z, x, y) })
      return tiles.get(key)
    }
    // Trace the nominal path first to request only the tiles crossed by the aircraft.
    fly((pos) => {
      tileAt(pos)
      return 424
    })
    for (const tile of tiles.values()) {
      const { x, y, z, w, h } = tile
      const url = meta.tiles[0]
        .replace('{version}', meta.version)
        .replace('{z}', z)
        .replace('{x}', x)
        .replace('{y}', 2 ** z - 1 - y)
      const res = await fetch(root + url, { signal: AbortSignal.timeout(15000) })
      assert.ok(res.ok, 'Terrain HTTP ' + res.status)
      tile.terrain = decodeTerrain(await res.arrayBuffer(), w, h)
    }
    const result = fly((pos) => {
      const tile = tileAt(pos)
      assert.ok(tile.terrain, 'Teststrecke verlässt das geladene Profil')
      const h = sampleTerrain(tile.terrain, pos[0] - tile.x0, pos[2] - tile.z0)
      assert.ok(Number.isFinite(h))
      return h
    })
    t.diagnostic(
      tiles.size +
        ' Geländekacheln · ' +
        Math.round(result.along) +
        ' m nach Schwelle · ' +
        Math.round(result.sink) +
        ' ft/min',
    )
  },
)
