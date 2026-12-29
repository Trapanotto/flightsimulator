import assert from 'node:assert/strict'
import test from 'node:test'
import { CalloutTracker, CALLOUT_ALTITUDES } from '../src/audio/callouts.js'
import { buildEngineLoop, loopFamilyFor } from '../src/audio/engine-loops.js'
import { acousticScene, valleyAcoustics } from '../src/audio/acoustic-scene.js'
import { varioAudioParams } from '../src/audio/vario.js'
import { liveryOptions, schemeFor } from '../src/aircraft/livery.js'
import { fleet } from '../src/flight/data.js'

const byId = (id) => fleet.find((s) => s.id === id)
const flightState = (id, overrides = {}) => ({
  spec: byId(id),
  pos: [0, 200, 0],
  ground: 0,
  vs: -3,
  roll: 0,
  throttle: 0.4,
  gear: true,
  gearPos: 1,
  stall: false,
  crashed: false,
  onGround: false,
  time: 0,
  systems: { master: true, avionics: true },
  ...overrides,
})

test('HybridAudio · all five stereo propulsion loops are bounded, audible, and seamless', () => {
  const families = ['piston', 'prop', 'fan', 'rotor', 'air']
  for (const family of families) {
    const loop = buildEngineLoop(family, 24000)
    assert.equal(loop.left.length, 48000, `${family} length should be 2.0 s @ 24 kHz`)
    assert.equal(loop.right.length, 48000)
    assert.ok(loop.baseHz > 0)

    let peak = 0
    let sumSq = 0
    for (let i = 0; i < loop.left.length; i++) {
      const l = loop.left[i]
      const r = loop.right[i]
      assert.ok(Number.isFinite(l) && Number.isFinite(r))
      peak = Math.max(peak, Math.abs(l), Math.abs(r))
      sumSq += l * l + r * r
    }
    const rms = Math.sqrt(sumSq / (loop.left.length * 2))
    assert.ok(peak <= 1.0, `${family} peak ${peak.toFixed(3)} exceeds 1.0`)
    assert.ok(rms > 0.04, `${family} RMS ${rms.toFixed(4)} is too quiet`)

    const jumpL = Math.abs(loop.left[0] - loop.left[loop.left.length - 1])
    const jumpR = Math.abs(loop.right[0] - loop.right[loop.right.length - 1])
    assert.ok(jumpL < 0.05, `${family} left loop discontinuity ${jumpL.toFixed(4)}`)
    assert.ok(jumpR < 0.05, `${family} right loop discontinuity ${jumpR.toFixed(4)}`)
  }
  assert.equal(loopFamilyFor('falcon'), 'prop')
  assert.equal(loopFamilyFor('sport'), 'piston')
  assert.equal(loopFamilyFor('liner'), 'fan')
  assert.equal(loopFamilyFor('heli'), 'rotor')
  assert.equal(loopFamilyFor('sail'), 'air')
})

test('Callouts · descent sequence fires 500..10, MINIMUMS, RETARD, and re-arms on go-around', () => {
  const tracker = new CalloutTracker()
  const f = flightState('liner', { pos: [0, 300, 0], throttle: 0.25, vs: -3.5 })
  const seen = []
  const mPerFt = 0.3048
  // Descend smoothly from 650 ft AGL to 5 ft AGL.
  for (let ft = 650; ft >= 5; ft -= 10) {
    f.time += 0.3
    f.pos[1] = f.spec.clearance + ft * mPerFt
    const ev = tracker.update(f, f.time)
    if (ev) seen.push(ev.text)
  }
  for (const alt of CALLOUT_ALTITUDES) {
    if (alt === 200) assert.ok(seen.includes('MINIMUMS'), 'expected MINIMUMS at 200 ft')
    else if (alt === 20) assert.ok(seen.includes('RETARD'), 'expected RETARD at 20 ft for A320')
    else assert.ok(seen.includes(String(alt)), `missing altitude callout ${alt}`)
  }

  // Climb back above 580 ft to re-arm, then descend through 500 ft again.
  f.pos[1] = f.spec.clearance + 600 * mPerFt
  f.vs = 4
  f.time += 5
  tracker.update(f, f.time)

  f.vs = -3
  f.pos[1] = f.spec.clearance + 495 * mPerFt
  f.time += 1
  const rearmed = tracker.update(f, f.time)
  assert.equal(rearmed?.text, '500', 'expected 500 callout to re-arm on climb')
})

test('Callouts · STALL, PULL UP, BANK ANGLE suppression, and LANDING GEAR rules', () => {
  const tracker = new CalloutTracker()
  // Stall fires even with avionics off (master on), then respects 2.4 s cooldown.
  const f = flightState('sport', {
    pos: [0, 400, 0],
    stall: true,
    systems: { master: true, avionics: false },
  })
  assert.equal(tracker.update(f, 1.0)?.id, 'stall')
  assert.equal(tracker.update(f, 2.0), null, 'stall cooldown active')
  assert.equal(tracker.update(f, 3.6)?.id, 'stall', 'stall fires again after cooldown')

  // Master off suppresses all callouts.
  f.systems.master = false
  assert.equal(tracker.update(f, 10.0), null)

  // PULL UP on steep sink near terrain.
  const sink = flightState('falcon', { pos: [0, 220, 0], vs: -12, time: 0 })
  assert.equal(tracker.update(sink, 1.0)?.id, 'pullup')

  // BANK ANGLE fires on falcon > 38 deg below 1500 ft, suppressed on extra/bi.
  const bankFalcon = flightState('falcon', { pos: [0, 200, 0], roll: 0.78, vs: 0 })
  assert.equal(tracker.update(bankFalcon, 5.0)?.id, 'bank')

  const bankExtra = flightState('extra', { pos: [0, 200, 0], roll: 0.95, vs: 0 })
  assert.equal(tracker.update(bankExtra, 5.0), null, 'aerobatic aircraft suppress BANK ANGLE')

  // LANDING GEAR warning when retract aircraft descends low with gear up and low power.
  const gear = flightState('jet', {
    pos: [0, 100, 0],
    gear: false,
    gearPos: 0,
    throttle: 0.15,
    vs: -3,
  })
  assert.equal(tracker.update(gear, 5.0)?.id, 'gear')
})

test('ValleyAcoustics · echoes scale with alpine relief, AGL, and cockpit enclosure', () => {
  // Missing valley info -> dry output.
  assert.equal(valleyAcoustics([0, 600, 0], 500, null).wet, 0)

  // Flat lowland (Mittelland) stays essentially dry.
  const flat = valleyAcoustics([0, 520, 0], 420, { floor: 430, gradient: 0.001 }, 0, 0)
  assert.ok(flat.wet < 0.02)

  // Steep alpine valley (Engadin) at low AGL has audible reflection within safe bounds.
  const valley = { floor: 1707, gradient: 0.024 }
  const open = valleyAcoustics([0, 1860, 0], 1707, valley, 0, 0)
  assert.ok(open.wet > 0.15 && open.wet <= 0.42)
  assert.ok(open.delaySec >= 0.075 && open.delaySec <= 0.28)
  assert.ok(open.feedback < 0.5)

  // Closed cockpit damps reflection; open door leak restores it.
  const closed = valleyAcoustics([0, 1860, 0], 1707, valley, 1, 0)
  const leaky = valleyAcoustics([0, 1860, 0], 1707, valley, 1, 1)
  assert.ok(closed.wet < open.wet * 0.35)
  assert.ok(leaky.wet > closed.wet * 2.5)

  // High AGL (> 750 m above ground) fades valley echo to zero.
  const high = valleyAcoustics([0, 2600, 0], 1707, valley, 0, 0)
  assert.equal(high.wet, 0)
})

test('GliderVario · deadband, monotonic lift pulse/pitch, sink tone, and inactive muting', () => {
  assert.equal(varioAudioParams(0, true).mode, 'silent')
  assert.equal(varioAudioParams(0.2, true).mode, 'silent')
  assert.equal(varioAudioParams(-1.2, true).mode, 'silent')
  assert.equal(varioAudioParams(3.0, false).mode, 'silent')
  assert.equal(varioAudioParams(Number.NaN, true).mode, 'silent')

  const weakLift = varioAudioParams(0.8, true)
  const strongLift = varioAudioParams(4.5, true)
  assert.equal(weakLift.mode, 'lift')
  assert.equal(strongLift.mode, 'lift')
  assert.ok(strongLift.freqHz > weakLift.freqHz)
  assert.ok(strongLift.rateHz > weakLift.rateHz)
  assert.ok(strongLift.gain >= weakLift.gain)

  const sink = varioAudioParams(-3.5, true)
  assert.equal(sink.mode, 'sink')
  assert.equal(sink.duty, 1)
  assert.ok(sink.freqHz < weakLift.freqHz)
  assert.ok(sink.gain > 0)
})

test('AcousticScene · couples C172 rpm, H125 vortex, birdstrike power, and A320 twin L/R/reverse', () => {
  const baseSys = {
    master: true,
    spool: 1,
    power: 0.3,
    flapPosition: 0,
    parking: false,
    hatch: false,
    stair: 0,
  }
  const cam = { pos: [0, 500, 0], r: [1, 0, 0], u: [0, 1, 0], f: [0, 0, -1] }
  const settings = { wind: 0, weather: 0, motor: 1, environment: 0.86 }

  // C172 uses real rpm -> shaft and birdstrike-reduced sys.power.
  const c172 = {
    ...flightState('sport', { pos: [0, 500, 0], speed: 45, throttle: 1, load: 1, wheelSpeed: 0 }),
    heading: 0,
    pitch: 0,
    systems: { ...baseSys, power: 0.32, c172: { rpm: 1800 } },
  }
  const c172State = acousticScene(c172, settings, 1, null, cam, null, 0, null).state
  assert.ok(Math.abs(c172State.power - 0.32) < 1e-6)
  assert.ok(Math.abs(c172State.shaft - 30) < 1e-6)

  // H125 vortex increases roughness.
  const heliCalm = {
    ...flightState('heli', { pos: [0, 500, 0], speed: 5, throttle: 0.5, load: 1, wheelSpeed: 0 }),
    heading: 0,
    pitch: 0,
    systems: { ...baseSys, fleet: { torque: 0.6, vortex: 0, rpm: 390 } },
  }
  const heliVrs = {
    ...heliCalm,
    systems: { ...baseSys, fleet: { torque: 0.6, vortex: 0.8, rpm: 390 } },
  }
  const rCalm = acousticScene(heliCalm, settings, 1, null, cam, null, 0, null).state.rough
  const rVrs = acousticScene(heliVrs, settings, 1, null, cam, null, 0, null).state.rough
  assert.ok(rVrs > rCalm + 0.5)

  // A320 OEI + reverse drive stereo L/R jetSources.
  const a320 = {
    ...flightState('liner', { pos: [0, 500, 0], speed: 60, throttle: 0.1, load: 1, wheelSpeed: 0 }),
    heading: 0,
    pitch: 0,
    systems: {
      ...baseSys,
      fleet: {
        reverse: true,
        deployment: 0.5,
        engines: [
          { state: 'OFF', output: 0, n1: 0, shaft: 0 },
          { state: 'RUN', output: 0.4, n1: 72, shaft: 1 },
        ],
      },
    },
  }
  const aState = acousticScene(a320, settings, 1, null, cam, null, 0, null).state
  assert.equal(aState.jetSources, true)
  assert.ok(aState.fanR > 0.7 && aState.fanL === 0)
  assert.ok(aState.power >= 0.72)
})

test('Callouts · H125 LOW ROTOR fires below 0.88 nr and stays quiet at nominal rpm', () => {
  const tracker = new CalloutTracker()
  const ok = flightState('heli', { pos: [0, 300, 0], systems: { master: true, fleet: { nr: 0.98 } } })
  assert.equal(tracker.update(ok, 1.0), null)

  const low = flightState('heli', { pos: [0, 300, 0], systems: { master: true, fleet: { nr: 0.78 } } })
  const ev = tracker.update(low, 2.0)
  assert.equal(ev?.id, 'lowrotor')
  assert.equal(ev?.text, 'LOW ROTOR')
  assert.equal(ev?.priority, 4)
})

test('Livery · provides 3 named variants per aircraft and clamps variant index', () => {
  for (const spec of fleet) {
    const opts = liveryOptions(spec.id)
    assert.equal(opts.length, 3, `${spec.id} should have 3 liveries`)
    for (const v of opts) {
      assert.ok(
        v.name && v.colour.startsWith('#') && v.trim.startsWith('#') && v.accent.startsWith('#'),
      )
    }
    assert.equal(schemeFor(spec.id, -5), opts[0])
    assert.equal(schemeFor(spec.id, 99), opts[2])
  }
})
