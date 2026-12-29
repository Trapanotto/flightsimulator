import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ATC_STATIONS,
  AtcController,
  buildAtis,
  findTrafficAdvisory,
  runwayWindComponent,
} from '../src/flight/atc.js'
import { radioBannerStyle } from '../src/ui/hud.js'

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

test('ATC · computes headwind and crosswind components relative to runway heading', () => {
  // Pure west wind blowing EAST (windX = +10, windZ = 0) on runway 09 (heading 90 -> forward East, right South).
  const tailwind = runwayWindComponent(90, { wind: 10, live: { axis: [1, 0] } })
  assert.ok(tailwind.headwindKt < -15)
  assert.equal(tailwind.crosswindKt, 0)
  assert.equal(tailwind.side, '')

  // Runway 36 (heading 0 -> forward North/-Z, right East/+X) with wind blowing West (windX = -10) -> from right.
  const rightXwind = runwayWindComponent(0, { wind: -10, live: { axis: [1, 0] } })
  assert.ok(rightXwind.crosswindKt >= 18)
  assert.equal(rightXwind.side, 'rechts')

  // Runway 36 with wind blowing East (windX = +10) -> from left.
  const leftXwind = runwayWindComponent(0, { wind: 10, live: { axis: [1, 0] } })
  assert.ok(leftXwind.crosswindKt >= 18)
  assert.equal(leftXwind.side, 'links')
})

test('ATC · finds closest airborne traffic advisory with clock bearing and relative altitude', () => {
  const f = makeFlight({
    onGround: false,
    pos: [0, 1000, 0],
    heading: 0,
  })
  const targets = [
    // Far away target -> ignored
    { id: 'far', spec: { name: 'A320' }, pos: [9000, 1000, 0] },
    // Too high target -> ignored
    { id: 'high', spec: { name: 'CJ4' }, pos: [0, 2000, -1000] },
    // 3 o'clock (East/+X), ~1 NM, ~300 ft higher
    { id: 'near', spec: { name: 'TBM 960' }, pos: [1852, 1091, 0] },
  ]
  const adv = findTrafficAdvisory(f, targets)
  assert.ok(adv)
  assert.equal(adv.id, 'near')
  assert.equal(adv.clock, 3)
  assert.equal(adv.distNm, 1)
  assert.ok(adv.relText.includes('höher'))
  assert.equal(findTrafficAdvisory(f, []), null)
})

test('ATC · holds taxi/takeoff and aborts landing when runway is busy, plus crosswind and traffic advisories', () => {
  const atc = new AtcController()
  const s = { atc: true, weather: 1, wind: 8, live: { axis: [1, 0] } }

  // Hold short when fieldTraffic reserves runway.
  const busy = { fieldTraffic: { reserved: true } }
  const hold = atc.update(makeFlight({ speed: 6, throttle: 0.2, time: 1 }), s, world, 1, busy)
  assert.equal(hold?.kind, 'hold')
  assert.ok(hold.text.includes('belegt'))

  // Repeated updates while busy stay silent and never clear takeoff.
  assert.equal(atc.update(makeFlight({ speed: 20, throttle: 0.9, time: 4 }), s, world, 4, busy), null)
  assert.equal(atc.takeoffCleared, false)

  // Manual request also notes busy runway.
  const reqBusy = atc.request(makeFlight({ time: 5 }), s, world, 5, busy)
  assert.ok(reqBusy?.text.includes('belegt'))

  // Clearing runway allows taxi/takeoff again.
  const takeoff = atc.update(makeFlight({ speed: 20, throttle: 0.9, time: 8 }), s, world, 8, {
    fieldTraffic: { reserved: false },
  })
  assert.equal(takeoff?.kind, 'takeoff')

  // Approach includes crosswind callout.
  const appr = atc.update(
    makeFlight({ onGround: false, pos: [0, 1050, -8000], vs: -3, speed: 55, time: 20 }),
    s,
    world,
    20,
  )
  assert.equal(appr?.kind, 'approach')
  assert.ok(appr.text.includes('Seitenwind'))

  // Busy runway during final triggers go-around without issuing landing clearance.
  const ga = atc.update(
    makeFlight({ onGround: false, pos: [0, 720, -3200], vs: -3, speed: 45, time: 30 }),
    s,
    world,
    30,
    busy,
  )
  assert.equal(ga?.kind, 'goaround')
  assert.equal(atc.landingCleared, false)

  // Airborne traffic advisory respects cooldown.
  const airAtc = new AtcController()
  const traffic = {
    targets: [{ id: 't1', spec: { name: 'Cessna 172' }, pos: [0, 1000, -1852] }],
  }
  const fAir = makeFlight({ onGround: false, pos: [0, 1000, 0], heading: 0, vs: 0, time: 10 })
  const adv1 = airAtc.update(fAir, s, world, 10, traffic)
  assert.equal(adv1?.kind, 'traffic')
  assert.ok(adv1.text.includes('12 Uhr'))
  // Cooldown suppresses immediate repeat.
  assert.equal(airAtc.update(fAir, s, world, 20, traffic), null)
  // After cooldown > 45s same target can be announced again.
  const adv2 = airAtc.update(fAir, s, world, 60, traffic)
  assert.equal(adv2?.kind, 'traffic')
})

test('ATC · radioBannerStyle differentiates goaround, hold/traffic, and routine messages', () => {
  const ga = radioBannerStyle('goaround')
  const hold = radioBannerStyle('hold')
  const trf = radioBannerStyle('traffic')
  const ok = radioBannerStyle('landing')
  const atis = radioBannerStyle('atis')

  assert.notEqual(ga.bg, ok.bg)
  assert.notEqual(hold.bg, ok.bg)
  assert.notEqual(ga.bg, hold.bg)
  assert.deepEqual(hold, trf)
  assert.deepEqual(ok, atis)
})

test('ATC · nearestStation switches across Swiss airports in free flight and avionics off silences radio', () => {
  const atc = new AtcController()
  const gridWorld = {
    runway: { code: 'LSZH', x: 0, z: 0 },
    grid: {
      pos: (lon, lat) => [(lon - 8.53) * 76000, 0, -(lat - 47.47) * 111150],
    },
  }
  const nearBern = makeFlight({ pos: [(7.5 - 8.53) * 76000, 1200, -(46.91 - 47.47) * 111150] })
  assert.equal(atc.nearestStation(gridWorld, nearBern).code, 'LSZB')

  const noAvionics = makeFlight({
    speed: 10,
    throttle: 0.2,
    systems: { master: true, avionics: false },
  })
  assert.equal(atc.update(noAvionics, { atc: true, weather: 0, wind: 0 }, world, 5), null)
  assert.equal(atc.request(noAvionics, { atc: true, weather: 0, wind: 0 }, world, 5), null)
})

test('ATC · pilotAction handles atis, clearance, goaround, divert, and mayday', () => {
  const atc = new AtcController()
  const gridWorld = {
    runway: { code: 'LSZH', x: 0, z: 0 },
    grid: {
      pos: (lon, lat) => [(lon - 8.53) * 76000, 0, -(lat - 47.47) * 111150],
    },
  }
  const s = { atc: true, weather: 1, wind: 6, live: { axis: [1, 0] } }
  const groundFlight = makeFlight({ onGround: true, time: 2 })

  // Silenced when ATC disabled or avionics off.
  assert.equal(atc.pilotAction('atis', groundFlight, { atc: false }, gridWorld, 2), null)
  assert.equal(
    atc.pilotAction(
      'clearance',
      makeFlight({ systems: { master: true, avionics: false } }),
      s,
      gridWorld,
      2,
    ),
    null,
  )

  const atis = atc.pilotAction('atis', groundFlight, s, gridWorld, 3)
  assert.equal(atis?.kind, 'atis')

  const hold = atc.pilotAction('clearance', groundFlight, s, gridWorld, 4, {
    fieldTraffic: { reserved: true },
  })
  assert.equal(hold?.kind, 'hold')

  const takeoff = atc.pilotAction('clearance', groundFlight, s, gridWorld, 5)
  assert.equal(takeoff?.kind, 'takeoff')
  assert.equal(atc.takeoffCleared, true)

  const airFlight = makeFlight({ onGround: false, pos: [0, 1200, -1500], time: 6 })
  const landing = atc.pilotAction('clearance', airFlight, s, gridWorld, 6)
  assert.equal(landing?.kind, 'landing')
  assert.equal(atc.landingCleared, true)

  const ga = atc.pilotAction('goaround', airFlight, s, gridWorld, 7)
  assert.equal(ga?.kind, 'goaround')
  assert.equal(atc.landingCleared, false)
  assert.equal(atc.phase, 'airborne')

  const divert = atc.pilotAction('divert', airFlight, s, gridWorld, 8)
  assert.equal(divert?.kind, 'divert')
  assert.ok(divert.text.includes('Ausweichplatz'))
  assert.ok(divert.text.includes('QNH'))
  assert.ok(!divert.text.includes('(LSZH)'))

  const mayday = atc.pilotAction('mayday', airFlight, s, gridWorld, 9)
  assert.equal(mayday?.kind, 'emergency')
  assert.ok(mayday.text.includes('MAYDAY'))
})
