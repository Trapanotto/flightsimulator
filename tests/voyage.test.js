import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  tour,
  tours,
  track,
  validPlan,
  departureSpot,
  Voyage,
  journal,
  saveFlight,
  estimate,
} from '../src/flight/voyage.js'
import { Flight } from '../src/flight/flight.js'
import { localGrid } from '../src/engine/math.js'
import { launch, fleet, airports } from '../src/flight/data.js'
import { balance, loading } from '../src/flight/rigid-flight.js'

function begin(plan = tour(), spec = fleet[0]) {
  const spot = launch(departureSpot(plan), plan.start)
  const f = new Flight(spec, spot, plan.start)
  const v = new Voyage(plan, f, localGrid(spot.lon, spot.lat))
  return { f, v }
}
test('Strecken für alle Kombinationen aus zwei verschiedenen Spielplätzen', () => {
  for (const from of Object.keys(airports))
    for (const to of Object.keys(airports)) {
      const p = { ...tour(), from, to, via: [] }
      if (from === to) {
        assert.equal(validPlan(p), false)
        continue
      }
      const { f, v } = begin(p)
      const path = v.path
      assert.equal(path.pts.length, 4)
      assert.ok(path.total > 15000)
      assert.equal(path.pts.at(-1).alt, airports[to][5])
      assert.ok(Math.abs(f.heading - v.guidance(f).direction) < 1e-5)
      assert.ok(Math.abs(v.guidance(f).remaining - path.total) < 0.1)
    }
})
test('Vier Vorschläge mit berechenbaren Reisezeiten, Gegenwind und Tankfüllung', () => {
  for (const i of tours.keys())
    for (const spec of fleet) {
      const p = tour(i)
      assert.ok(validPlan(p))
      const path = track(p),
        a = estimate(p, spec, path),
        b = estimate(p, spec, path, -7)
      assert.ok(a.hours > 0 && Number.isFinite(b.hours) && b.hours !== a.hours)
      assert.equal(a.litres, a.capacity)
      assert.equal(a.need === 0, spec.id === 'sail')
    }
})
test('Zuladung und Treibstoff verändern den Schwerpunkt und die beschleunigte Masse', () => {
  for (const spec of fleet) {
    const a = begin(tour(), spec),
      b = begin({ ...tour(), payload: 100 }, spec)
    assert.equal(loading(a.f), 1)
    assert.ok(loading(b.f) < 1)
    if (spec.id !== 'heli') {
      const r = balance(a.f),
        s = balance(b.f)
      assert.ok(s.mass > r.mass && s.cg > r.cg && s.ix > r.ix && s.iy > r.iy && s.iz > r.iz)
    }
    if (spec.thrust) {
      const c = begin({ ...tour(), fuel: 60 }, spec)
      assert.ok(loading(c.f) > 1)
      assert.ok(Math.abs(c.f.systems.tank - c.f.systems.capacity * 0.6) < 0.0001)
    }
  }
})
test('Wegpunktfolge, Zielpiste, falsches Aufsetzen, erneuter Anflug und Abstellen', () => {
  const { f, v } = begin(tour(), fleet[1])
  for (const point of v.points.slice(0, -1)) {
    f.pos = [point.x, point.alt, point.z]
    f.time += 20
    v.update(f)
  }
  assert.equal(v.visited, v.points.length - 1)
  assert.ok(v.final)
  assert.equal(v.strip.code, 'LSZS')
  const r = v.strip
  f.onGround = true
  f.speed = 0
  f.touchdown = { x: r.x - 55, z: r.z, vs: -1 }
  v.update(f)
  assert.ok(!v.result)
  f.onGround = false
  v.update(f)
  f.onGround = true
  f.touchdown = { x: r.x + 350 * r.dx, z: r.z + 350 * r.dz, vs: -1.4 }
  v.update(f)
  assert.ok(v.result.success && !v.finished)
  f.throttle = 0
  f.systems.operate('parking', f)
  f.systems.operate('engine', f)
  v.update(f)
  assert.equal(v.record.plan.to, 'LSZS')
  assert.ok(v.finished && v.record.visited === v.points.length - 1)
})
test('Flugbuch behält die letzten 40 gültigen Flüge und toleriert fehlenden Speicher', () => {
  const record = { spec: 'Test', plan: tour(), time: 26, fuel: 3, total: 500, sink: 190 }
  assert.ok(!saveFlight(record))
  const data = new Map()
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k) => data.get(k), setItem: (k, v) => data.set(k, v) },
  })
  try {
    for (let i = 0; i < 44; i++) assert.ok(saveFlight({ ...record, date: i }))
    assert.equal(journal().length, 40)
    assert.equal(journal()[0].date, 43)
    assert.ok(!validPlan({ ...tour(), via: [{ label: 'x', lon: Infinity, lat: 47 }] }))
    assert.ok(!validPlan({ ...tour(), fuel: -1 }))
    assert.ok(!validPlan({ ...tour(), to: '__proto__' }))
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
    else delete globalThis.localStorage
  }
})
test('Zürich bis Engadin mit echten Geländedreiecken', { skip: process.env.LIVE !== '1' }, async () => {
  const { samplePath } = await import('../src/ui/route-profile.js')
  const path = track(tour())
  const samples = await samplePath(path, new AbortController().signal)
  assert.ok(samples.length >= 590)
  assert.ok(samples.every((p) => Number.isFinite(p.h)))
  assert.ok(samples.some((p) => p.h > 3050))
  const middle = samples.filter((p) => p.distance < path.total - 2500)
  assert.ok(middle.every((p) => p.h < path.altitude(p.distance)))
})

test('Die Umleitung erhält Zeit, Treibstoff, Position und die bereits geflogene Spur', () => {
  const { f, v } = begin()
  f.pos = [10023, 3100, 32035]
  f.time = 525
  f.systems.tank -= 62
  v.update(f)
  const before = JSON.stringify([f.pos, f.systems.tank, f.time, v.line, v.airborne])
  const start = v.path.grid
  assert.ok(!v.divert(f, 'LSZH'))
  assert.ok(!v.divert(f, 'LSZS'))
  assert.ok(v.divert(f, 'LSZB'))
  assert.ok(validPlan(v.plan))
  assert.equal(v.alternateFrom, 'LSZS')
  assert.equal(v.path.grid, start)
  assert.equal(v.path.dest.code, 'LSZB')
  assert.equal(v.target.label, 'Anflug 14')
  assert.equal(JSON.stringify([f.pos, f.systems.tank, f.time, v.line, v.airborne]), before)
  assert.ok(Math.hypot(v.path.pts.at(-3).x - f.pos[0], v.path.pts.at(-3).z - f.pos[2]) < 0.001)
  f.onGround = true
  assert.ok(!v.divert(f, 'LSZR'))
})

test('estimate berücksichtigt VFR-Tag/Nachtreserven (30 / 45 min) und Kraftstoffstatus', () => {
  const spec = fleet.find((a) => a.id === 'falcon')
  const plan = tour()
  const path = track(plan)
  const day = estimate({ ...plan, fuel: 100 }, spec, path, 0, 12)
  const night = estimate({ ...plan, fuel: 100 }, spec, path, 0, 22)
  assert.equal(day.fuelStatus, 'ok')
  assert.ok(night.reserveLitres > day.reserveLitres)
  assert.ok(Math.abs(day.reserveLitres / day.burnRate - 0.5) < 0.001)
  assert.ok(Math.abs(night.reserveLitres / night.burnRate - 0.75) < 0.001)

  const tightPct = Math.ceil(((day.need + day.burnRate * 0.25) / day.capacity) * 100)
  const tight = estimate({ ...plan, fuel: tightPct }, spec, path, 0, 12)
  assert.equal(tight.fuelStatus, 'tight')
  assert.ok(tight.reserveMinutes > 0 && tight.reserveMinutes < 30)

  const lowPct = Math.max(5, Math.floor((day.need / day.capacity) * 100) - 2)
  const low = estimate({ ...plan, fuel: lowPct }, spec, path, 0, 12)
  assert.equal(low.fuelStatus, 'insufficient')

  const glider = estimate(
    plan,
    fleet.find((a) => a.id === 'sail'),
    path,
    0,
    12,
  )
  assert.equal(glider.fuelStatus, 'glider')
  assert.equal(glider.reserveLitres, 0)
})
