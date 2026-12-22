import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { architecture, buildingSeed } from '../src/world/architecture.js'
import {
  cityHeight,
  retarget,
  envelope,
  tilePriority,
  visibilityRange,
  updateRange,
} from '../src/world/stream-city.js'
import { Mobility, unpackRoutes } from '../src/world/routes.js'
import { localGrid, basis } from '../src/engine/math.js'
import { unpackLakes, lakeContains } from '../src/world/lakes.js'
import { lighting } from '../src/engine/weather.js'
test('Gebäude behalten ihr Material beim Wechsel des lokalen Ursprungs', () => {
  function house(x, id) {
    return architecture(
      [x, 410, 0, 0, x, 422, 0, 0, x + 18, 422, 0, 0, x, 422, 14, 0],
      [0, 1, 2, 1, 2, 3],
      { EGID: [id], GESAMTHOEHE: [10], DACH_MAX: [406], DACH_MIN: [405] },
      'haus',
    )
  }
  const a = house(0, 1195),
    b = house(1120, 1195)
  assert.ok(a.vertices.length > 40)
  assert.ok(a.indices.length > 6)
  assert.equal(a.vertices[3], b.vertices[3])
  assert.equal(a.vertices[4], 412)
  assert.equal(a.vertices[5], 421)
  assert.notEqual(a.vertices[3], house(0, 2369).vertices[3])
  for (let i = 0; i < a.vertices.length; i += 10) {
    assert.ok(Math.abs(a.vertices[i] + 1120 - b.vertices[i]) < 0.001)
    assert.equal(a.vertices[i + 3], a.vertices[3])
  }
  assert.ok(buildingSeed('abc') >= 0 && buildingSeed('abc') < 1)
})
test('Gebäude blenden ohne Sprung ein, bleiben bei Schwenks erhalten und können weich umkehren', () => {
  const t = { start: 0, changed: 0, wanted: true, last: 0 }
  assert.equal(envelope(t, 0), 0)
  assert.equal(envelope(t, 690), 0.5)
  retarget(t, false, 1500)
  assert.equal(envelope(t, 3200), 1)
  retarget(t, false, 3700)
  const before = envelope(t, 4800)
  assert.equal(before, 0.5)
  retarget(t, true, 4800)
  assert.equal(envelope(t, 4800), before)
  assert.equal(envelope(t, 6200), 1)
  assert.equal(cityHeight(1451), 1)
  assert.equal(cityHeight(1990), 0.5)
  assert.equal(cityHeight(2500), 0)
})
test('Kamera, Flugrichtung und Rundumsicht werden beim Vorausladen berücksichtigt', () => {
  const scan = { quality: 1, forward: [1, 0, 0], motion: [0, -1, 162] }
  const priority = (x, z) => tilePriority(scan, x, z, false)
  assert.ok(priority(0, -800) < priority(-800, 0))
  assert.ok(priority(800, 0) < priority(-800, 0))
  assert.ok(Number.isFinite(priority(-1140, 0)))
  assert.ok(Number.isFinite(priority(0, -2950)))
  assert.equal(priority(0, 2950), Infinity)
})
test('Dichte Quartiere blenden vor der Kachelgrenze aus, der Blick zurück erhält die alte Reichweite', () => {
  const scan = { quality: 1, forward: [1, 0, 0], motion: [1, 0, 0] }
  const front = visibilityRange(scan, 1000, 0, 750),
    side = visibilityRange(scan, 0, 1000, 750)
  assert.ok(side < front && front < 1900)
  assert.equal(visibilityRange(scan, 1000, 0, 0), 2680)
  const t = {}
  assert.equal(updateRange(t, front, 0), front)
  assert.equal(updateRange(t, side, 1420), front)
  const next = updateRange(t, side, 1600)
  assert.ok(next > side && next < front)
})
test('Schiffe auf Wasser, Strassenverkehr, Bewegung und Abschaltung im Reiseflug', () => {
  const read = (name) => gunzipSync(readFileSync('public/' + name + '.bin'))
  const lakes = unpackLakes(JSON.parse(read('seen')))
  const paths = read('routes')
  const tiles = unpackRoutes(paths.buffer.slice(paths.byteOffset, paths.byteOffset + paths.byteLength))
  const sim = Object.assign(Object.create(Mobility.prototype), { tiles, lakes, active: [] })
  const grid = localGrid(8.5467, 47.35482)
  const cam = { ...basis((345 * Math.PI) / 180), pos: [0, 528, 0] }
  const world = { grid, elevation: () => ({ z: 14, h: 419 }) }
  const s = { roadTraffic: true, ships: true, quality: 1 }
  sim.update(world, cam, s, 12)
  assert.ok(sim.vehicles.some((v) => !v.ship))
  const ships = sim.vehicles.filter((v) => v.ship)
  assert.ok(ships.length)
  for (const ship of ships) {
    const [lon, lat] = grid.geo([ship.x, ship.y, ship.z])
    assert.ok(lakes.some((l) => l.h === ship.y && lakeContains(l, lon, lat)))
  }
  sim.update(world, cam, { ...s, roadTraffic: false }, 14)
  assert.ok(sim.vehicles.length && sim.vehicles.every((v) => v.ship))
  assert.notEqual(ships[0].x, sim.vehicles[0].x)
  sim.update(world, { ...cam, pos: [0, 9200, 0] }, s, 15)
  assert.equal(sim.vehicles.length, 0)
})
test('Nachtlicht bleibt über Mitternacht stetig', () => {
  const at = (hour) => lighting({ hour, weather: 1, wind: 2, baseShift: 0, cloudDepth: 1 })
  assert.ok(at(22.5).night > 0.95)
  assert.equal(at(13).night, 0)
  assert.ok(Math.abs(at(0).light - at(23.75).light) < 0.03)
})
