import assert from 'node:assert/strict'
import test from 'node:test'
import { ATC_STATIONS, AtcController, buildAtis } from '../src/flight/atc.js'

const world = {
  runway: { code: 'LSZH', x: 0, z: 0 },
  grid: { pos: () => [0, 0, 0] },
}

const makeFlight = (overrides = {}) => ({
  spec: { reg: 'HB-FLX', clearance: 1.7 },
  pos: [0, 425.7, 0],
  ground: 424,
  speed: 0,
  vs: 0,
  throttle: 0,
  onGround: true,
  crashed: false,
  time: 0,
  systems: { master: true },
  ...overrides,
})

test('ATC · defines all 9 Swiss airport stations and builds weather-aware ATIS', () => {
  const expected = ['LSZH', 'LSZS', 'LSMM', 'LSGS', 'LSZA', 'LSZB', 'LSGG', 'LSZC', 'LSZR']
  assert.deepEqual(Object.keys(ATC_STATIONS).sort(), expected.sort())
  for (const code of expected) {
    assert.ok(ATC_STATIONS[code].freq.startsWith('1'))
    assert.ok(ATC_STATIONS[code].callsign.length > 4)
  }
  const clear = buildAtis('LSZH', { weather: 0, wind: 0 })
  const storm = buildAtis('LSZS', { weather: 5, wind: 10, live: { axis: [1, 0] } })
  assert.ok(clear.qnh > storm.qnh)
  assert.ok(clear.text.includes('Wind ruhig'))
  assert.ok(storm.text.includes('QNH') && storm.windKt > 15)
})

test('ATC · tracks taxi, takeoff, airborne, approach, landing, go-around, and touchdown', () => {
  const atc = new AtcController()
  const s = { atc: true, weather: 1, wind: 4 }

  // Taxi
  const taxi = atc.update(makeFlight({ speed: 6, throttle: 0.2, time: 1 }), s, world, 1)
  assert.equal(taxi?.kind, 'taxi')

  // Takeoff roll
  const takeoff = atc.update(makeFlight({ speed: 25, throttle: 0.9, time: 6 }), s, world, 6)
  assert.equal(takeoff?.kind, 'takeoff')

  // Airborne climb > 700 ft AGL
  const air = atc.update(
    makeFlight({ onGround: false, pos: [0, 720, 0], vs: 5, speed: 60, time: 15 }),
    s,
    world,
    15,
  )
  assert.equal(air?.kind, 'airborne')

  // Approach < 12 km, < 3500 ft AGL descending
  const appr = atc.update(
    makeFlight({ onGround: false, pos: [0, 1050, -8000], vs: -3, speed: 55, time: 40 }),
    s,
    world,
    40,
  )
  assert.equal(appr?.kind, 'approach')

  // Landing clearance < 5.2 km, < 1400 ft AGL
  const land = atc.update(
    makeFlight({ onGround: false, pos: [0, 720, -3200], vs: -3, speed: 45, time: 55 }),
    s,
    world,
    55,
  )
  assert.equal(land?.kind, 'landing')

  // Go-around
  const ga = atc.update(
    makeFlight({ onGround: false, pos: [0, 560, -800], vs: 4, throttle: 1, speed: 50, time: 68 }),
    s,
    world,
    68,
  )
  assert.equal(ga?.kind, 'goaround')

  // Touchdown after second approach
  atc.update(
    makeFlight({ onGround: false, pos: [0, 700, -2500], vs: -3, speed: 42, time: 90 }),
    s,
    world,
    90,
  )
  const down = atc.update(makeFlight({ onGround: true, pos: [0, 425.7, 0], time: 110 }), s, world, 110)
  assert.equal(down?.kind, 'landed')
  assert.ok(atc.history.length <= 6)
})

test('ATC · manual request emits ATIS and settings.atc=false silences controller', () => {
  const atc = new AtcController()
  const f = makeFlight({ time: 5 })
  assert.equal(atc.update(f, { atc: false }, world, 5), null)
  assert.equal(atc.request(f, { atc: false }, world, 5), null)

  const msg = atc.request(f, { atc: true, weather: 0, wind: 0 }, world, 10)
  assert.equal(msg?.kind, 'atis')
  assert.ok(msg.text.includes('ATIS'))
  assert.ok(atc.active?.until === 19)
})
