import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CHALLENGES,
  ChallengeRecords,
  ChallengeSession,
  challengeStartSpot,
  medalFor,
  medalRank,
} from '../src/flight/challenges.js'
import { airports, fleet } from '../src/flight/data.js'
import { localGrid } from '../src/engine/math.js'

test('Challenges · all 6 courses have valid Swiss coordinates, airports, aircraft, and medal thresholds', () => {
  assert.equal(CHALLENGES.length, 6)
  const fleetIds = new Set(fleet.map((a) => a.id))
  for (const c of CHALLENGES) {
    assert.ok(c.airport in airports, `unknown airport ${c.airport}`)
    assert.ok(fleetIds.has(c.aircraft), `unknown aircraft ${c.aircraft}`)
    assert.ok(c.gates.length >= 6)
    assert.ok(c.radius >= 35 && c.radius <= 80)
    assert.ok(c.gold < c.silver && c.silver < c.bronze)
    for (const [lon, lat, alt] of c.gates) {
      assert.ok(lon >= 5.5 && lon <= 10.6, `lon out of Switzerland: ${lon}`)
      assert.ok(lat >= 45.7 && lat <= 47.9, `lat out of Switzerland: ${lat}`)
      assert.ok(alt >= 400 && alt <= 4500, `alt unexpected: ${alt}`)
    }
    const spot = challengeStartSpot(c)
    assert.equal(spot.airport, c.airport)
    assert.ok(spot.alt > c.gates[0][2])
    assert.ok(spot.heading >= 0 && spot.heading < 360)
  }
  assert.equal(medalFor(CHALLENGES[0], CHALLENGES[0].gold - 1), 'gold')
  assert.equal(medalFor(CHALLENGES[0], CHALLENGES[0].silver), 'silver')
  assert.equal(medalFor(CHALLENGES[0], CHALLENGES[0].bronze), 'bronze')
  assert.equal(medalFor(CHALLENGES[0], CHALLENGES[0].bronze + 10), 'finished')
  assert.ok(medalRank('gold') > medalRank('silver'))
})

test('ChallengeSession · bullseye pass, miss penalty, guidance, and finish medal', () => {
  const course = {
    id: 'test-course',
    title: 'Test',
    region: 'Test',
    desc: 'Test',
    airport: 'LSZH',
    aircraft: 'extra',
    weather: 0,
    hour: 12,
    wind: 0,
    radius: 50,
    gold: 20,
    silver: 30,
    bronze: 45,
    gates: [
      [8.55, 47.4, 1000],
      [8.55, 47.41, 1000],
      [8.55, 47.42, 1000],
    ],
  }
  const grid = localGrid(8.55, 47.4)
  const session = new ChallengeSession(course, grid)

  // Start before gate 0 and fly straight through center (bullseye).
  const g0 = session.gates[0]
  const f = { pos: [g0.pos[0], g0.pos[1], g0.pos[2] + 100], time: 0 }
  const guide0 = session.guidance(f)
  assert.equal(guide0.index, 0)
  assert.ok(guide0.distance > 90 && guide0.distance < 110)
  assert.equal(session.update(5, f, 5), null)

  f.pos = [g0.pos[0], g0.pos[1], g0.pos[2] - 20]
  const ev1 = session.update(2, f, 7)
  assert.equal(ev1?.kind, 'bullseye')
  assert.equal(session.bullseyes, 1)
  assert.equal(session.bonusSec, 1.0)
  assert.equal(session.index, 1)

  // Miss gate 1 by flying well past its plane.
  const g1 = session.gates[1]
  f.pos = [g1.pos[0] + 400, g1.pos[1], g1.pos[2] - 350]
  const ev2 = session.update(4, f, 11)
  assert.equal(ev2?.kind, 'miss')
  assert.equal(session.missed, 1)
  assert.equal(session.penaltySec, 5.0)
  assert.equal(session.index, 2)

  // Pass final gate slightly off-center (non-bullseye).
  const g2 = session.gates[2]
  f.pos = [g2.pos[0] + 30, g2.pos[1], g2.pos[2] + 50]
  session.update(3, f, 14)
  f.pos = [g2.pos[0] + 30, g2.pos[1], g2.pos[2] - 10]
  const ev3 = session.update(2, f, 16)
  assert.equal(ev3?.kind, 'finish')
  assert.equal(session.finished, true)
  assert.equal(session.result.passed, 2)
  assert.equal(session.result.missed, 1)
  assert.equal(session.result.netTime, 20) // 16 raw - 1 bonus + 5 penalty
  assert.equal(session.result.medal, 'silver')
  assert.equal(medalFor(course, 10, 1, 3), 'silver')
  assert.equal(medalFor(course, 10, 3, 7), 'silver')
  assert.equal(medalFor(course, 10, 4, 7), 'finished')
  assert.equal(medalFor(course, 10, 7, 7), 'finished')
})

test('ChallengeRecords · persists best times and keeps highest medal', () => {
  const map = new Map()
  const storage = { getItem: (k) => map.get(k), setItem: (k, v) => map.set(k, v) }
  const recs = new ChallengeRecords(storage)
  const c = CHALLENGES[0]

  const first = recs.record(c, { netTime: 92, medal: 'silver', accuracy: 71 })
  assert.equal(first?.isNewBest, true)
  assert.equal(first?.bestTime, 92)
  assert.equal(first?.medal, 'silver')

  const slower = recs.record(c, { netTime: 105, medal: 'bronze', accuracy: 88 })
  assert.equal(slower?.isNewBest, false)
  assert.equal(slower?.bestTime, 92)
  assert.equal(slower?.medal, 'silver')
  assert.equal(slower?.bestAccuracy, 88)

  const faster = recs.record(c, { netTime: 61, medal: 'gold', accuracy: 84 })
  assert.equal(faster?.isNewBest, true)
  assert.equal(faster?.medal, 'gold')

  const reloaded = new ChallengeRecords(storage)
  assert.deepEqual(reloaded.summary(), { completed: 1, total: 6, gold: 1, silver: 0, bronze: 0 })

  // Non-default aircraft class keeps its own best without overwriting standard record.
  const jetRec = reloaded.record(
    c,
    { netTime: 40, medal: 'gold', accuracy: 90, splits: [8, 16] },
    'jet',
  )
  assert.equal(jetRec?.bestTime, 40)
  assert.equal(reloaded.get(c.id).bestTime, 61)
  assert.equal(reloaded.getForAircraft(c.id, 'jet').bestTime, 40)

  // Session emits sector delta against provided best splits.
  const grid = localGrid(c.gates[0][0], c.gates[0][1])
  const splitSession = new ChallengeSession(c, grid, [5.0])
  const g0 = splitSession.gates[0]
  splitSession.update(1, { pos: [g0.pos[0], g0.pos[1], g0.pos[2] + 50], time: 1 }, 1)
  splitSession.update(2, { pos: [g0.pos[0], g0.pos[1], g0.pos[2] - 10], time: 3 }, 3)
  assert.ok(splitSession.lastDelta != null && splitSession.lastDelta < 0)
  assert.equal(splitSession.splits.length, 1)
})
