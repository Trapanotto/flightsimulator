import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { localGrid, basis } from '../src/engine/math.js'
import { limmatChannel, spans, riverFrame, roadSurface, profile } from '../src/world/limmat.js'
import { unpackRoutes, localRoute, routePoint } from '../src/world/routes.js'
import { bridgeGeometry } from '../src/world/bridges.js'
import { lakeContains, unpackLakes } from '../src/world/lakes.js'
import { solid, collectTriangles, sweep } from '../src/world/solid.js'

const grid = localGrid(8.5434, 47.3684)
test('Spiegelung an der Münsterbrücke erweitert die Fahrfläche der grossen Fähren nicht', () => {
  const lake = unpackLakes(JSON.parse(gunzipSync(readFileSync('public/seen.bin'))))
  const p = grid.geo([-69, 405.94, -131])
  assert.ok(!lake.some((l) => lakeContains(l, ...p)))
  assert.ok(limmatChannel().some((l) => lakeContains(l, ...p)))
  assert.ok(!limmatChannel().some((l) => lakeContains(l, ...grid.geo([-144, 0, -131]))))
})
test('Gestreamte Strassenachse trifft beide Widerlager und die gewölbte Fahrbahn', () => {
  const raw = gunzipSync(readFileSync('public/routes.bin'))
  const r = unpackRoutes(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)).get(473085)
  for (const g of [grid, localGrid(8.535, 47.405)]) {
    const track = r.map((t) => localRoute(t, g, [])).find((t) => t.bridge)
    assert.ok(track)
    const f = riverFrame(g),
      b = spans[1]
    for (const u of [0, 0.3, 0.5, 0.7, 1]) {
      const [x, z] = routePoint(track, track.path[3].d + (track.path[4].d - track.path[3].d) * u)
      // The mesh joins five spans by straight chords. Halfway between
      // supports the chord is lower than the analytic crown by rise/25.
      const delta = u === 0 || u === 1 ? 0 : b.rise / (b.arches * b.arches)
      assert.ok(Math.abs(roadSurface(f, x, z, 405.94) - (profile(b, u * b.length) - delta)) < 0.001)
    }
    assert.equal(roadSurface(f, f.x, f.z, 407), 407)
  }
})
test('Kontakt auf beiden Brückendecks, freie Öffnung in der Mitte jedes Bogens', () => {
  const probe = [{ half: [0.1, 0.1, 0.1], center: [0, 0, 0], radius: 0.18, name: 'Probe' }]
  for (const b of spans) {
    const { vertices, indices } = bridgeGeometry(grid, b)
    assert.ok(vertices.every(Number.isFinite))
    const triangles = []
    collectTriangles(triangles, solid(vertices, indices), [0, 409, 0], 400, b.name)
    for (let i = 0; i < b.arches; i++) {
      const s = ((i + 0.5) * b.length) / b.arches,
        x = b.start[0] + s * b.cos,
        z = b.start[1] + s * b.sin
      const hit = sweep(triangles, [x, 420, z], basis(0), [0, -18, 0], probe)
      assert.equal(hit.obstacle, b.name)
      assert.ok(Math.abs(hit.point[1] - profile(b, s)) < 0.15)
      assert.equal(
        sweep(
          triangles,
          [x + b.sin * 20, 406.9, z - b.cos * 20],
          basis(0),
          [-b.sin * 40, 0, b.cos * 40],
          probe,
        ),
        undefined,
      )
    }
  }
})
