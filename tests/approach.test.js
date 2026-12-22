import test from 'node:test'
import assert from 'node:assert/strict'
import { airports } from '../src/flight/data.js'
import { apronFor, localPosition, apronStart } from '../src/world/apron.js'
import { incompleteApproach, priorityTile, approachLOD, airportTiles } from '../src/flight/approach.js'
import { track, tour } from '../src/flight/voyage.js'
import { step } from '../src/engine/math.js'
const path = track(tour())
const r = path.dest
const arrival = { path, final: true }
function at(along, side = 0, height = 90) {
  return {
    onGround: false,
    pos: [
      r.x + r.dx * along - r.dz * side,
      path.pts.at(-1).alt + height,
      r.z + r.dz * along + r.dx * side,
    ],
  }
}
const available = { z: 13 }
const ready = { elevation: () => available }
const empty = { elevation: () => null }
test('Anflug · bei lückenhaftem Gelände nur tief im Zielkorridor anhalten', () => {
  for (const s of [-5000, -2000]) assert.equal(incompleteApproach(arrival, at(s), null, empty), false)
  for (const s of [-1800, -500, 100]) {
    const f = at(s)
    assert.ok(incompleteApproach(arrival, f, null, ready))
    assert.ok(incompleteApproach(arrival, f, { z: 12 }, ready))
    assert.ok(incompleteApproach(arrival, f, available, empty))
    assert.ok(
      incompleteApproach(arrival, f, available, {
        elevation: (p) => (r.relative(p[0], p[2]).along < 250 ? available : null),
      }),
    )
    assert.equal(incompleteApproach(arrival, f, available, ready), false)
  }
  for (const f of [at(-500, 620), at(-500, 0, 400), at(r.length + 1), { ...at(250), onGround: true }]) {
    assert.equal(incompleteApproach(arrival, f, null, empty), false)
  }
  for (const c of [null, { ...arrival, final: false }, { ...arrival, finished: true }]) {
    assert.equal(incompleteApproach(c, at(-500), null, empty), false)
  }
})
test('Pistenanflug · Schwelle und Aufsetzzone ab Wurzelkachel priorisieren', () => {
  for (const route of [path, track({ ...tour(), from: 'LSZS', to: 'LSZH' })]) {
    const strip = route.dest
    for (let z = 9; z <= approachLOD; z++)
      for (const s of [0, 450]) {
        const [lon, lat] = route.grid.geo([strip.x + s * strip.dx, 0, strip.z + s * strip.dz])
        const x = Math.floor((lon + 180) / step(z)),
          y = Math.floor((90 - lat) / step(z))
        assert.ok(priorityTile(strip, route.grid.tile(z, x, y)))
        assert.equal(priorityTile(strip, route.grid.tile(z, x + 2, y)), false)
      }
  }
})

test('Alle neun Plätze · der Korridor, jede Piste und die Rollgassen sind abgedeckt', () => {
  for (const to of Object.keys(airports)) {
    const route = track({ ...tour(), from: to === 'LSZH' ? 'LSZS' : 'LSZH', to, via: [] })
    const strip = route.dest,
      layout = apronFor(to)
    const keys = new Set(airportTiles(strip, route.grid))
    assert.ok(keys.size < 15 && keys.size > 1)
    const d = step(approachLOD)
    const contains = (along, side) => {
      const [x, z] = localPosition(strip, along, side)
      const [lon, lat] = route.grid.geo([x, 0, z])
      const key = approachLOD + '/' + Math.floor((lon + 180) / d) + '/' + Math.floor((90 - lat) / d)
      assert.ok(keys.has(key), to + ' ' + along + ' ' + side)
    }
    for (let i = -1800; i <= strip.length; i += 11)
      for (const side of [-1, 0, 1]) contains(i, side * (i < 0 ? 205 : strip.width / 2))
    if (!layout) continue
    const stand = apronStart(to)
    contains(stand.along, stand.side)
    for (let s = layout.exits[0]; s <= layout.exits.at(-1); s += 10) contains(s, layout.lane)
    for (const a of layout.exits) for (let i = 0; i <= 20; i++) contains(a, (layout.lane * i) / 20)
  }
})
test('Nach dem Aufsetzen verhindert eine fehlende Rollwegkachel die Weiterfahrt', () => {
  const route = { ...arrival, result: { success: true } }
  const f = { ...at(260), onGround: true }
  assert.ok(incompleteApproach(route, f, available, { ...ready, coverage: () => ({ ready: false }) }))
  assert.equal(
    incompleteApproach(route, f, available, { ...ready, coverage: () => ({ ready: true }) }),
    false,
  )
})
