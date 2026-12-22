import { test } from 'node:test'
import assert from 'node:assert/strict'
import { localGrid } from '../src/engine/math.js'
import { airports } from '../src/flight/data.js'
import {
  railway,
  railTrack,
  railUnits,
  serviceCars,
  grazing,
  flock,
  LocalLife,
  monuments,
  pastures,
} from '../src/world/living-motion.js'
import { lifeModels } from '../src/world/living-models.js'
import { landmarkModels } from '../src/world/living-landmarks.js'
import { routePoint } from '../src/world/routes.js'
import { runway } from '../src/world/runway.js'

const grid = localGrid(8.519, 47.3825)
const daytime = {
  quality: 2,
  wind: 4,
  hour: 13,
  buildings: true,
  roadTraffic: true,
  traffic: true,
  ships: true,
}
const sun = { night: 0, time: 0 }
const empty = { active: [], vehicles: [] }
function scene(lon, lat, h = 475) {
  const world = { grid: localGrid(lon, lat), elevation: () => ({ h, z: 15 }), loaded: 2 }
  const cam = { pos: [0, h + 45, 62], f: [0, -0.6, -0.8] }
  const scene = new LocalLife()
  return (options = {}, time = sun, network = empty) =>
    scene.update(world, cam, { ...daytime, ...options }, time, network)
}

test('Bahn · neun Korridore mit getrennten Fahrtrichtungen, Halt und sanftem Beschleunigen', () => {
  assert.equal(railway.length, 9)
  for (const row of railway) {
    const track = railTrack(grid, row)
    assert.ok(track.length > 1200)
    const units = (t) => railUnits(track, t, 1)
    const parked = units(0)
    assert.equal(parked.length, 5)
    assert.deepEqual(parked, units(8))
    assert.equal(parked[0].model, 'express')
    assert.equal(parked[4].model, 'express')
    assert.ok(Math.abs(parked[3].d - parked[4].d - 17.83) < 1e-6)
    assert.ok(units(11)[2].d - units(9)[2].d < 4)
    assert.ok(units(28)[2].d - units(27)[2].d > 21.99)
    for (const sign of [-1, 1])
      for (let i = 0; i < 200; i += 0.5) {
        for (const car of railUnits(track, i, sign)) {
          const [x, z] = routePoint(track, car.d)
          assert.ok(Math.abs(Math.hypot(car.x - x, car.z - z) - 2.17) < 1e-6)
          assert.ok(
            car.alpha > 0 && car.alpha <= 1 && Math.abs(Math.hypot(car.cos, car.sin) - 1) < 1e-7,
          )
        }
      }
  }
})

test('Bodenfahrzeuge bleiben an allen neun Pisten auf der eigenen Serviceseite', () => {
  for (const code of Object.keys(airports)) {
    const strip = runway(grid, code)
    let previous
    for (let i = 0; i < 1200; i++) {
      const cars = serviceCars(strip, i / 10)
      assert.equal(cars.length, strip.apronID ? 3 : 2)
      for (const [j, car] of cars.entries()) {
        const { side, along } = strip.relative(car.x, car.z)
        assert.ok(Math.abs(side) > strip.width * 0.5 + 28 && along > 15 && along < strip.length)
        assert.ok(Math.abs(Math.hypot(car.cos, car.sin) - 1) < 1e-7)
        if (previous) {
          const d = Math.hypot(car.x - previous[j].x, car.z - previous[j].z)
          assert.ok(d > 0.62 && d < 0.632)
        }
      }
      previous = cars
    }
  }
})

test('Tiere und Spaziergänger · Tag, Nacht, Standorte und Leistungsstufen', () => {
  assert.deepEqual(flock(1, 4, 1), [])
  assert.equal(flock(1, 4, 0).length, 8)
  assert.notDeepEqual(grazing(1, 4, 0), grazing(1, 5, 0))
  const frame = scene(...pastures[0])
  const a = frame()
  assert.equal(a.filter((t) => t.model === 'cow').length, 11)
  assert.ok(a.some((t) => t.model === 'bird'))
  assert.ok(!frame({ quality: 0 }).some((t) => t.model === 'cow' || t.model === 'bird'))
  const path = {
    id: 752,
    kind: 1,
    length: 165,
    path: [
      { x: -82, z: -10, d: 0 },
      { x: 83, z: -10, d: 165 },
    ],
  }
  const network = { vehicles: [], active: [path] }
  const walkers = (time) => frame({}, { night: 0, time }, network).filter((t) => t.model === 'walk')
  assert.ok(walkers(0).length > 0)
  assert.notDeepEqual(walkers(0), walkers(1))
  assert.ok(!frame({ roadTraffic: false }, sun, network).some((t) => t.model === 'walk'))
})

test('Sehenswürdigkeiten bleiben am festen Ort und der Springbrunnen reagiert auf Wind und Uhrzeit', () => {
  for (const [model, lon, lat, , fixed] of monuments) {
    const frame = scene(lon, lat, fixed)
    const actor = frame().find((t) => t.model === model)
    assert.ok(actor && Math.abs(actor.x) + Math.abs(actor.z) < 1e-5, model)
    assert.ok(!frame({ buildings: false }).some((t) => t.model === model))
    if (model === 'jet') {
      assert.ok(!frame({ wind: 22 }).some((t) => t.model === 'jet'))
      assert.ok(!frame({ hour: 3 }).some((t) => t.model === 'jet'))
      const changed = frame({ live: { axis: [0, -1] } }).find((t) => t.model === 'jet')
      assert.deepEqual([changed.cos, changed.sin], [0, -1])
    }
  }
})

test('Gleisbett und Zug liegen auf demselben Höhenmodell und werden gemeinsam abgeschaltet', () => {
  const track = railTrack(grid, railway[0])
  const [x, z] = routePoint(track, track.length / 2)
  const frame = scene(...grid.geo([x, 0, z]))
  const a = frame()
  assert.ok(a.some((t) => t.model === 'express') && a.some((t) => t.model === 'rails'))
  assert.ok(a.filter((t) => t.model === 'express').every((t) => Math.abs(t.y - 475.22) < 1e-7))
  assert.ok(
    !frame({ roadTraffic: false }).some((t) =>
      ['rails', 'express', 'coach', 'catenary'].includes(t.model),
    ),
  )
})

test('Neue Modelle · alle Instanzen besitzen endliche Vertexdaten und gültige Dreiecke', () => {
  for (const [id, make] of Object.entries({ ...lifeModels, ...landmarkModels })) {
    const { v, i } = make()
    assert.ok(v.length > 0 && v.length % 12 === 0 && i.length % 3 === 0, id)
    assert.ok(v.every(Number.isFinite), id)
    assert.ok(
      i.every((k) => Number.isInteger(k) && k >= 0 && k < v.length / 12),
      id,
    )
  }
})
