import assert from 'node:assert/strict'
import test from 'node:test'
import { acousticScene } from '../src/audio/acoustic-scene.js'
import { FlightMixer } from '../src/audio/acoustics.js'
import { Flight } from '../src/flight/flight.js'
import { fleet, launch, places } from '../src/flight/data.js'
import { basis, add, orient } from '../src/engine/math.js'

function sample(state, rate = 48000) {
  const mix = new FlightMixer(rate)
  const a = new Float32Array(128),
    b = new Float32Array(128)
  mix.set(state)
  let p = 0,
    l = 0,
    r = 0,
    treble = 0,
    last = 0,
    count = 0
  const signal = []
  for (let j = 0; j < (rate / 128) * 1.6; j++) {
    mix.process(a, b)
    for (let k = 0; k < 128; k++) {
      p = Math.max(p, Math.abs(a[k]), Math.abs(b[k]))
      if (j < (rate / 128) * 0.95) continue
      signal.push(a[k])
      l += a[k] * a[k]
      r += b[k] * b[k]
      treble += (a[k] - last) ** 2
      last = a[k]
      count++
    }
  }
  const tone = (hz) => {
    let x = 0,
      y = 0
    for (let i = 0; i < signal.length; i++) {
      const angle = (i * hz * 2 * Math.PI) / rate
      x += signal[i] * Math.cos(angle)
      y += signal[i] * Math.sin(angle)
    }
    return Math.hypot(x, y) / count
  }
  assert.ok(p < 1 && Number.isFinite(p))
  return {
    left: Math.sqrt(l / count),
    right: Math.sqrt(r / count),
    peak: p,
    treble: Math.sqrt(treble / count),
    tone,
  }
}
test('TBM · tonale Blattpassage folgt der Welle, Lautstärke folgt zusätzlich der Last', () => {
  for (const rate of [44100, 48000]) {
    for (const shaft of [16, 31]) {
      const engine = { shaft, id: 'falcon', spool: 1, power: 0.71 }
      const slice = sample(engine, rate)
      const fundamental = slice.tone(5 * shaft)
      assert.ok(fundamental > slice.tone(5 * shaft + 11) * 3)
      assert.ok(fundamental > 0.019)
    }
  }
  assert.ok(
    sample({ shaft: 28, spool: 1, power: 0.96 }).left >
      1.43 * sample({ shaft: 28, spool: 1, power: 0.07 }).left,
  )
})
test('Tür · Durchlass, Links-Rechts-Ortung, Fahrwerk, Klappen und Nässe', () => {
  const cockpit = { id: 'falcon', spool: 1, shaft: 27, power: 0.71, inside: 1, rain: 1 }
  const closed = sample(cockpit)
  const open = sample({ ...cockpit, leak: 1, entryPan: -0.94 })
  assert.ok(closed.treble < open.treble * 0.8)
  assert.ok(open.left > open.right * 1.17)
  const right = sample({ motion: 1, entryPan: 0.94, hatch: 0.58 })
  assert.ok(right.right > 2 * right.left)
  const dry = sample({ roll: 0.82, tyreHz: 21 })
  const wet = sample({ roll: 0.82, tyreHz: 21, rain: 1 })
  assert.ok(wet.treble > dry.treble * 1.6)
  assert.ok(sample({ roll: 0.82, tyreHz: 21, brake: 1 }).left > dry.left)
  const flap = sample({ flapDrive: 1, flapPos: 1 })
  const gear = sample({ gearPump: 1, gearPos: 0.5 })
  assert.ok(
    flap.peak > 0.07 && gear.peak > 0.07 && flap.treble / flap.left > (1.25 * gear.treble) / gear.left,
  )
  assert.equal(sample({ motor: 0, environment: 0, spool: 1, apron: 1, motion: 1, roll: 0.83 }).left, 0)
})
test('Übergänge · Tür, Treppe und Aufsetzen lösen einmalig aus, Wechsel des Flugs setzt sie zurück', () => {
  const f = new Flight(fleet[0], launch(places[2], 3), 3)
  const settings = { wind: 1, weather: 1, motor: 1, environment: 1 }
  const cam = { ...basis(f.heading), pos: add(f.pos, orient(basis(f.heading), [0, 0.5, 0.82])) }
  let prev = null
  function tick(flight = f) {
    const { state, next } = acousticScene(flight, settings, 3, { kind: 'cabin' }, cam, null, 0, prev)
    prev = next
    return state
  }
  assert.equal(tick().events.length, 0)
  f.hatch = 0.09
  assert.ok(tick().events.some((e) => e.type === 'latch'))
  f.hatch = 0.41
  assert.ok(tick().events.some((e) => e.type === 'step'))
  f.hatch = 1
  assert.ok(tick().events.some((e) => e.type === 'stop'))
  assert.ok(tick().leak > 0.74)
  f.hatch = 0
  assert.deepEqual(
    tick().events.map((e) => e.type),
    ['step', 'stop', 'latch'],
  )
  f.speed = 45
  f.touchdown = { vs: -2.6 }
  const s = tick()
  assert.equal(s.events.filter((e) => e.type === 'tyre').length, 3)
  assert.equal(s.events.filter((e) => e.type === 'chirp').length, 2)
  assert.equal(tick().events.length, 0)
  assert.equal(tick({ ...f, touchdown: { vs: -1 } }).events.length, 0)
  assert.ok(sample(s).peak > 0.23)
})
