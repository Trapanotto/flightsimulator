import test from 'node:test'
import assert from 'node:assert/strict'
import { aircraftParts, ObstacleScene, pushback } from '../src/world/obstacles.js'
import { solidBox, sweepBox, solid } from '../src/world/solid.js'
import { basis, mul, add, dot, localGrid } from '../src/engine/math.js'
import { runway } from '../src/world/runway.js'
import { apronPlan, apronStart, localPosition } from '../src/world/apron.js'
import { Flight } from '../src/flight/flight.js'
import { fleet } from '../src/flight/data.js'
import { impactType } from '../src/flight/impact.js'
import { Walk } from '../src/flight/walk.js'
const plane = (i = 0) => new Flight(fleet[i], { alt: 0, heading: 0 }, 1)
test('Stetige Kollision mit dünner Fläche bei schneller Bewegung, Austritt bleibt frei', () => {
  const vertices = [
    [-6, 0, -10],
    [6, 0, -10],
    [0, 4, -10],
  ]
  const hit = sweepBox(...vertices, [0.5, 0.5, 0.5], [0, 0, -18])
  assert.ok(hit && Math.abs(hit.t - 9.5 / 18) < 1e-6 && hit.n[2] > 0.99)
  assert.equal(sweepBox(...vertices, [0.5, 0.5, 0.5], [0, 0, -7]), undefined)
  assert.equal(sweepBox(...vertices, [0.5, 0.5, 0.5], [0, 0, 25]), undefined)
  assert.equal(
    sweepBox(...vertices.map((p) => add(p, [0, 0, 9.8])), [0.5, 0.5, 0.5], [0, 0, 1]),
    undefined,
  )
})
test('Dachschräge nutzt tatsächliche Dreiecke und zeigt dieselbe Neigung im Aufprallmodell', () => {
  const scene = new ObstacleScene()
  const shape = solid([-20, 0, -8, 20, 0, -8, 0, 12, 4], new Uint16Array([0, 1, 2]), 3)
  const terrain = { elevation: () => ({ h: 0 }), runway: {} }
  const tile = { reveal: 1, collider: shape },
    city = { tiles: new Map([['roof', tile]]) }
  const f = plane()
  f.onGround = false
  f.speed = 40
  f.vs = -25
  f.pos = [0, 19, -3]
  scene.prepare(terrain, city, {}, f.pos, f.spec)
  const hit = scene.aircraft(f, f.pos, [0, -19, 0])
  assert.ok(hit && hit.normal[1] > 0.6 && hit.normal[2] < -0.6)
  assert.ok(Math.abs(hit.point[1] - hit.point[2] - 8) < 0.001)
  f.contact = hit
  assert.deepEqual(impactType(f, () => 0, 0).n, hit.normal)
  assert.equal(scene.aircraft(f, [17, 19, 2], [0, -19, 0]), undefined)
  tile.reveal = 0.3
  scene.prepare(terrain, city, {}, f.pos, f.spec)
  assert.equal(scene.faces.length, 0)
  tile.reveal = 1
  scene.prepare(terrain, city, {}, f.pos, f.spec, false)
  assert.equal(scene.faces.length, 0)
  city.tiles.clear()
  scene.prepare(terrain, city, {}, f.pos, f.spec)
  assert.equal(scene.faces.length, 0)
})
test('Lichtmast trifft nur die linke Tragfläche, schneller Durchflug ohne Überspringen', () => {
  const scene = new ObstacleScene(),
    f = plane()
  f.speed = 48
  solidBox(scene.faces, 'Lichtmast', [-5.95, 5, -10], basis(0.5), 0.17, 10, 0.17)
  const from = f.pos
  f.pos = add(from, [0, 0, -21])
  scene.resolve(f, from, true)
  assert.ok(f.crashed && f.pos[2] > -11)
  assert.equal(f.contact.obstacle, 'Lichtmast')
  assert.equal(f.contact.name, 'links')
  assert.equal(impactType(f, () => 0, 0).level, 2)
  assert.equal(scene.aircraft(f, [2, 2, 0], [0, 0, -21]), undefined)
})
test('Alle Flugzeuge haben passende Flügel oder Rotor und reagieren unabhängig von der Blickrichtung', () => {
  for (let i = 0; i < fleet.length; i++) {
    const f = plane(i),
      parts = aircraftParts(f.spec)
    assert.ok(parts.some((p) => p.name === (i === 3 ? 'Rotor' : 'rechts')))
    const scene = new ObstacleScene()
    for (const angle of [0, 1.25, 2, 3.86, -0.25]) {
      scene.faces = []
      const dir = basis(angle)
      f.heading = angle
      solidBox(scene.faces, 'Wand', add(f.pos, mul(dir.f, 44)), dir, 70, 35, 0.16)
      const hit = scene.aircraft(f, f.pos, mul(dir.f, 72))
      assert.ok(hit && dot(hit.normal, dir.f) < -0.98)
      assert.ok(Math.abs(hit.point[1] - f.pos[1]) < 7)
    }
  }
})
test('Halt bei Rolltempo, Zurückschieben, Brems- und Gasverriegelung', () => {
  const scene = new ObstacleScene(),
    f = plane()
  solidBox(scene.faces, 'Empfang', [0, 5, -8], basis(0), 22, 12, 0.12)
  const from = f.pos
  f.speed = 2.4
  f.pos = [0, 1.7, -5]
  const stop = scene.resolve(f, from, true)
  assert.equal(stop.halt, true)
  assert.ok(!f.crashed && f.speed === 0 && f.pos[2] > -3)
  const start = f.pos.slice()
  for (let i = 0; i < 360; i++) {
    const prev = f.pos.slice()
    assert.ok(pushback(f, 1 / 120, { yaw: 0 }, true))
    assert.equal(scene.resolve(f, prev, true, true), undefined)
  }
  assert.ok(f.pos[2] > start[2] + 3)
  f.systems.parking = true
  assert.equal(pushback(f, 1 / 120, { yaw: 0 }, true), false)
  f.systems.parking = false
  f.throttle = 0.2
  assert.equal(pushback(f, 1 / 120, { yaw: 0 }, true), false)
})
test('Rundgang blockiert die Wand und lässt eine seitliche Bewegung zu', () => {
  const scene = new ObstacleScene(),
    walk = new Walk()
  solidBox(scene.faces, 'Glasfront', [-9, 1, -7.3], basis(0), 6, 2, 0.08)
  const keys = new Set(['KeyD', 'KeyW'])
  for (let i = 0; i < 45; i++) {
    const p = [walk.x, 0.9, walk.z]
    walk.move(keys, 0, 0.025, (x, z) => scene.walking(p, add(p, [x, 0, z])))
  }
  assert.ok(walk.z >= -7.02 && walk.x > -7.4)
})
for (const code of ['LSZH', 'LSZS'])
  test(
    'Vorfeld ' + code + ' erkennt trotz Geländehöhe Parkflugzeug, Schlepper, Personal und Mast',
    () => {
      const s = runway(localGrid(8.8, 46.8), code),
        plan = apronPlan(s),
        stand = apronStart(code)
      const train = { a: stand.along + 11, b: stand.side, yaw: 0.78 }
      const guard = { a: stand.along - 3, b: stand.side - 10, yaw: 0 }
      const crew = { strip: s, services: { trains: [{ units: [train] }] }, actors: [guard] }
      const world = {
        runway: s,
        visibleSurface: () => ({ h: 87, z: 13 }),
        elevation: () => ({ h: 87 }),
      }
      for (const [p, n] of [
        [train, 'Schlepper'],
        [guard, 'Bodenpersonal'],
        [plan.stands[1], 'Citation CJ4'],
        [plan.stands[3], 'Cessna 172'],
        [plan.masts[0], 'Lichtmast'],
      ]) {
        const scene = new ObstacleScene(),
          [x, z] = localPosition(s, p.a, p.b)
        const pos = [x, 88, z]
        scene.prepare(
          world,
          { tiles: new Map() },
          { plan, strip: s, equipment: { crew } },
          pos,
          fleet[0],
        )
        assert.ok(scene.faces.some((t) => t.name === n))
        const hit = scene.aircraft(plane(), add(pos, [0, 18, 0]), [0, -21, 0])
        assert.equal(hit.obstacle, n === 'Lichtmast' ? 'Flutlicht' : n)
      }
    },
  )

test('Monument-Collider (Säntisturm) und Nicht-Apron-Transit-Verkehr werden erkannt', () => {
  const towerLon = 9.3431
  const towerLat = 47.2494
  const grid = localGrid(towerLon, towerLat)
  const world = {
    grid,
    runway: runway(grid, 'LSGG'),
    visibleSurface: () => ({ h: 2500, z: 14 }),
    elevation: () => ({ h: 2500 }),
  }
  const p = grid.pos(towerLon, towerLat, 0)
  const scene = new ObstacleScene()
  scene.prepare(world, { tiles: new Map() }, { plan: null }, [p[0], 2540, p[2]], fleet[0])
  assert.ok(scene.faces.some((t) => t.name === 'Säntisturm Schaft'))

  const rwy = world.runway
  const [tx, tz] = localPosition(rwy, 0, 0)
  const aiScene = new ObstacleScene()
  const traffic = {
    enabled: true,
    strip: rwy,
    flights: [{ visible: true, a: 0, b: 0, agl: 0, yaw: 0, gear: 1, spec: fleet[0] }],
  }
  aiScene.prepare(
    world,
    { tiles: new Map() },
    { plan: null, strip: rwy, fieldTraffic: traffic },
    [tx, 2502, tz],
    fleet[0],
  )
  assert.ok(aiScene.faces.some((t) => t.name === fleet[0].reg))
})
