import test from 'node:test'
import assert from 'node:assert/strict'
import {
  LandingRecorder,
  LandingRecords,
  Career,
  assignments,
  medals,
  sortie,
  missionWeather,
  careerKey,
  landingRecordsKey,
} from '../src/flight/career.js'
import { launch, airports, fleet } from '../src/flight/data.js'
import { localGrid } from '../src/engine/math.js'
import { Flight } from '../src/flight/flight.js'
import { Voyage, tour, departureSpot } from '../src/flight/voyage.js'
import { runway } from '../src/world/runway.js'
import { flyFinal } from './final-pilot.js'

test('Seitenwind beim Aufsetzen bleibt bis zum Abbau durch die Bodenhaftung erhalten', () => {
  const f = new Flight(fleet[1], { heading: 0, alt: 649 }, 2)
  f.pos[1] = 424 + f.spec.clearance + 0.001
  const controls = { power: 0, brake: 1, pitch: 0, yaw: 0, roll: 0, trim: 0 }
  const weather = { weather: 0, assist: true, wind: 4 }
  f.step(1 / 120, controls, weather, 424)
  assert.ok(f.onGround && f.touchdown.drift > 3.9)
  const slip = f.wheelSlip
  for (let n = 0; n < 24; n++) f.step(1 / 120, controls, weather, 424)
  assert.ok(f.wheelSlip > 0 && f.wheelSlip < slip)
  for (let n = 0; n < 180; n++) f.step(1 / 120, controls, weather, 424)
  assert.equal(f.wheelSlip, 0)
})
test('Piste überrollt und frühes Aufsetzen ergeben keine Sterne', () => {
  const { run, f } = fly(assignments[0])
  const strip = run.rwy
  const record = new LandingRecorder(strip)
  for (const along of [-25, 310]) {
    f.pos[0] = strip.x + strip.dx * along
    f.pos[2] = strip.z + strip.dz * along
    f.touchdown = { x: f.pos[0], z: f.pos[2], vs: -1, time: f.time }
    f.speed = 30
    record.update(f, true)
    assert.equal(record.result.success, along > 0)
    f.pos[0] = strip.x + strip.dx * (strip.length + 1)
    f.pos[2] = strip.z + strip.dz * (strip.length + 1)
    record.update(f, false)
    assert.equal(record.result.score, 0)
    assert.ok(!record.result.success)
  }
})

function fly(m) {
  const { spec, place } = sortie(m)
  const spot = launch(place, 2)
  const f = new Flight(spec, spot, 2)
  const strip = runway(localGrid(spot.lon, spot.lat), m.code)
  const run = new LandingRecorder(strip)
  f.heading = strip.heading
  const ground = airports[m.code][5],
    s = { ...missionWeather(m), assist: true }
  for (let i = 0; i < 120 * 210 && !run.result?.finished && !f.crashed; i++) {
    const wasAirborne = !f.onGround
    f.step(1 / 120, flyFinal(f, strip, s), s, ground)
    run.update(f, wasAirborne)
  }
  assert.ok(!f.crashed, 'approach crashed')
  return { run, f }
}
for (const m of assignments.filter((m) => m.kind === 'landing' && m.spec.thrust)) {
  test('Landetraining · ' + m.title, (t) => {
    const { run, f } = fly(m)
    const r = run.result
    t.diagnostic(
      JSON.stringify({
        along: r?.along,
        side: r?.side,
        score: r?.score,
        stop: r?.stop,
        speed: f.speed,
        sink: r?.sink,
      }),
    )
    assert.ok(r?.finished && r.success && r.score >= 1)
    assert.ok(r.trace.length <= 301 && r.trace.length > 50)
    assert.equal(r.trace.at(-1).time, f.touchdown.time)
    assert.ok(r.rollout > 25 && r.stop <= run.rwy.length)
    f.onGround = false
    run.update(f, false)
    assert.equal(run.result, null)
  })
}
test('Karriere · einmalige Sterne, Wiederholungen, Sperren und persistente Ränge', () => {
  const data = new Map(),
    storage = { getItem: (k) => data.get(k), setItem: (k, v) => data.set(k, v) }
  const career = new Career(storage)
  const m = assignments[0]
  const landing = (m, score) => ({ success: true, score, code: m.code, model: m.spec.id })
  career.complete(assignments[3], landing(assignments[3], 98))
  assert.equal(career.total, 0)
  const a = landing(m, 80)
  career.complete(m, a)
  career.complete(m, a)
  career.complete(m, landing(m, 60))
  assert.equal(career.total, 2)
  assert.equal(career.data[m.id].flights, 2)
  const b = landing(m, 95)
  career.complete(m, b)
  assert.equal(b.award.previous, 60)
  assert.equal(b.award.earned, 1)
  assert.equal(new Career(storage).rank, 'Privatpilot')
  assert.deepEqual([0, 1, 69, 70, 89, 90, 100].map(medals), [0, 1, 1, 2, 2, 3, 3])
  for (const item of assignments.slice(1)) {
    const flight = landing(item, 99)
    const v = { finished: true, record: { visited: 5, fixes: 5 }, plan: { to: item.code } }
    if (item.kind === 'trip') {
      career.complete(item, flight, { ...v, alternateFrom: item.code })
      career.complete(item, flight, { ...v, record: { visited: 0, fixes: 5 } })
      assert.equal(flight.award, undefined)
    }
    career.complete(item, flight, v)
    assert.ok(flight.award)
  }
  assert.equal(new Career(storage).total, assignments.length * 3)
  assert.equal(new Career(storage).rank, 'Alpenlegende')
  assert.equal(assignments.length, 15)
  data.set(careerKey, '{"licence":{"best":909}}')
  assert.equal(new Career(storage).total, 0)
  const local = new Career({
    setItem() {
      throw Error('full')
    },
  })
  local.complete(m, landing(m, 75))
  assert.ok(local.memoryOnly && local.total === 2)
})
test('Cessna 172 · geplanter Kaltstart mit Rollweg und Ankunft am Stand S5', () => {
  const p = { ...tour(), apron: true, start: 3 }
  const spot = launch(departureSpot(p), p.start)
  const f = new Flight(fleet[1], spot, 3)
  const v = new Voyage(p, f, localGrid(spot.lon, spot.lat))
  assert.equal(v.stand, 'S5')
  assert.ok(v.taxi && !v.taxi.arrival)
})

test('LandingRecords · speichert persönliche Bestwerte und ignoriert Fehlversuche', () => {
  const data = new Map()
  const storage = { getItem: (k) => data.get(k), setItem: (k, v) => data.set(k, v) }
  const records = new LandingRecords(storage)

  assert.equal(records.record({ success: false, code: 'LSZH', model: 'falcon', score: 0 }), null)
  assert.equal(records.get('LSZH', 'falcon'), null)

  const first = records.record({
    success: true,
    code: 'LSZH',
    model: 'falcon',
    score: 78,
    sink: 240.4,
  })
  assert.deepEqual(first, {
    best: 78,
    previousBest: null,
    previousLast: null,
    isNewBest: true,
    landings: 1,
    bestSink: 240,
  })

  const second = records.record({
    success: true,
    code: 'LSZH',
    model: 'falcon',
    score: 65,
    sink: 185,
  })
  assert.deepEqual(second, {
    best: 78,
    previousBest: 78,
    previousLast: 78,
    isNewBest: false,
    landings: 2,
    bestSink: 185,
  })

  const third = records.record({
    success: true,
    code: 'LSZH',
    model: 'falcon',
    score: 92,
    sink: 210,
  })
  assert.equal(third.isNewBest, true)
  assert.equal(third.previousLast, 65)
  assert.equal(third.best, 92)
  assert.equal(third.bestSink, 185)

  // Persistence round-trip.
  const reloaded = new LandingRecords(storage)
  assert.deepEqual(reloaded.get('LSZH', 'falcon'), {
    best: 92,
    last: 92,
    landings: 3,
    bestSink: 185,
  })

  // Corrupted storage entries are ignored safely.
  data.set(landingRecordsKey, '{"LSZH:falcon":{"best":999,"last":10,"landings":1,"bestSink":100}}')
  assert.equal(new LandingRecords(storage).get('LSZH', 'falcon'), null)
})

test('LandingRecords · entries() sortiert nach Bestwert/Sinkrate und summary() aggregiert', () => {
  const data = new Map()
  const storage = { getItem: (k) => data.get(k), setItem: (k, v) => data.set(k, v) }
  const empty = new LandingRecords(storage)
  assert.deepEqual(empty.entries(), [])
  assert.deepEqual(empty.summary(), {
    totalLandings: 0,
    airportsCount: 0,
    bestScore: 0,
    smoothestSink: null,
    entriesCount: 0,
  })

  empty.record({ success: true, code: 'LSZH', model: 'falcon', score: 85, sink: 210 })
  empty.record({ success: true, code: 'LSZS', model: 'sport', score: 94, sink: 155 })
  empty.record({ success: true, code: 'LSZS', model: 'falcon', score: 85, sink: 140 })
  empty.record({ success: true, code: 'LSZH', model: 'falcon', score: 80, sink: 190 })

  const list = empty.entries()
  assert.deepEqual(
    list.map((r) => r.key),
    ['LSZS:sport', 'LSZS:falcon', 'LSZH:falcon'],
  )
  assert.deepEqual(empty.summary(), {
    totalLandings: 4,
    airportsCount: 2,
    bestScore: 94,
    smoothestSink: 140,
    entriesCount: 3,
  })
})
