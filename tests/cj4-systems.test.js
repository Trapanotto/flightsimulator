import test from 'node:test'
import assert from 'node:assert/strict'
import { fleet, places, launch } from '../src/flight/data.js'
import { Flight } from '../src/flight/flight.js'
import { pickCJ4, seat, targets } from '../src/aircraft/cj4-layout.js'
import { acousticScene } from '../src/audio/acoustic-scene.js'
import { FlightMixer } from '../src/audio/acoustics.js'
import { basis, add, orient, sub } from '../src/engine/math.js'
import { Shape } from '../src/aircraft/aircraft.js'
import { turbofan } from '../src/aircraft/wing.js'

const settings = { assist: true, wind: 0, weather: 0, motor: 1, environment: 0 }
const neutral = { power: 0, roll: 0, yaw: 0, pitch: 0, trim: 0, brake: 0 }
function jet(start = 3, hz = 120) {
  const f = new Flight(
    fleet.find((a) => a.id === 'jet'),
    launch(places[2], start),
    start,
  )
  const s = f.systems,
    j = s.cj4
  const press = (id) => s.operate(id, f)
  const run = (seconds, input = {}) => {
    for (let k = 0; k < Math.round(seconds * hz); k++)
      f.step(1 / hz, { ...neutral, ...input }, settings, 424)
  }
  return { f, s, j, l: j.engines[0], r: j.engines[1], run, press }
}
test('CJ4 · Steuerung von Hand, Start rechts zuerst und Abstellen pro Seite', () => {
  const { f, s, j, l, r, run, press } = jet()
  assert.ok(!s.screens && !j.instruments && s.parking)
  assert.match(press('cj4-r-start'), /Batterie/)
  press('master')
  run(0.5)
  assert.ok(j.instruments && !s.screens && j.amps < 0)
  assert.match(press('cj4-r-start'), /Kraftstoff/)
  press('cj4-r-fuel')
  press('cj4-r-start')
  run(0.8)
  assert.ok(r.n2 > r.n1 && r.n1 > 0 && r.ff === 0 && l.n1 === 0 && j.volts < 23)
  assert.match(press('parking'), /Hochlauf/)
  assert.match(press('cj4-l-start'), /abwarten/)
  run(1)
  assert.equal(r.state, 'light')
  assert.ok(r.ff > 0 && r.itt > 300 && l.itt === 20)
  run(2.75)
  assert.equal(r.state, 'run')
  assert.equal(l.state, 'off')
  assert.ok(s.running && j.volts > 27 && r.generating && !l.generating && !j.starting)
  press('cj4-l-fuel')
  press('cj4-l-start')
  run(4.5, { power: 1 })
  f.throttle = 0
  assert.ok(l.generating && r.generating && l.n2 >= 57 && l.phase !== r.phase)
  ;['avionics', 'nav', 'landing', 'flaps', 'parking'].forEach(press)
  assert.ok(s.checklist(f).items.every((row) => row[2]))
  assert.match(press('cj4-r-start'), /Parkbremse/)
  press('parking')
  press('cj4-r-start')
  assert.ok(!r.generating && r.state === 'off' && l.generating && s.running)
  assert.match(press('cj4-r-start'), /Auslaufen/)
  press('cj4-l-start')
  press('fuel')
  press('master')
  run(12)
  assert.ok(!s.running && !s.fuel && j.volts < 0.1 && !s.spool && r.itt > 40 && !s.screens)
})
test('CJ4 · Tastaturfolge startet nacheinander bei 60, 120 und 240 Hz', () => {
  const rows = []
  for (const hz of [60, 120, 240]) {
    const { f, s, l, r, run, press } = jet(3, hz)
    ;['master', 'fuel', 'engine', 'avionics'].forEach(press)
    run(4.1)
    assert.ok(!s.running && l.state === 'accel' && r.state === 'off')
    run(1.3)
    assert.ok(s.running && r.state === 'light' && l.state === 'run')
    run(3.6)
    assert.ok(l.generating && r.generating && s.screens)
    f.throttle = 1
    run(0.3)
    assert.ok(s.power < 0.3 && s.power > 0)
    run(4)
    assert.ok(s.power > 0.99 && l.ff > 438 && r.itt > 733)
    rows.push([s.tank, l.oil, l.itt, s.power])
  }
  for (const k of [0, 1, 2, 3]) assert.ok(Math.abs(rows[2][k] - rows[0][k]) < 0.01)
})
test('CJ4 · ein Triebwerk gibt halben Schub und giert zur ruhenden Seite', () => {
  const trial = (side) => {
    const { f, s, run, press } = jet()
    ;['master', 'fuel', 'cj4-' + side + '-start'].forEach(press)
    run(5)
    f.throttle = 0.75
    run(4)
    assert.ok(Math.abs(s.power - 0.375) < 0.005)
    const h = f.heading
    press('parking')
    run(2)
    return f.heading - h
  }
  const left = trial('l'),
    right = trial('r')
  assert.ok(left > 0.01 && right < -0.01 && Math.abs(left + right) < 1e-6)
})
test('CJ4 · Starterabbruch, leerer Tank, Bordnetz und Batterie schützen Schaltzustände', () => {
  const { s, f, l, r, j, run, press } = jet()
  ;['master', 'fuel', 'engine'].forEach(press)
  run(0.6)
  press('engine')
  run(6)
  assert.ok(!s.running && !j.sequence && !j.starting && !l.ff && !r.ff)
  j.charge = 0.01
  assert.match(press('engine'), /Batteriespannung/)
  j.charge = 0.9
  press('engine')
  run(9)
  press('avionics')
  assert.ok(j.amps > 0 && s.screens)
  press('cj4-r-gen')
  run(0.5)
  assert.ok(l.generating && !r.generating && j.volts > 27)
  press('cj4-l-gen')
  run(0.5)
  assert.ok(j.amps < 0 && j.volts < 26 && s.screens)
  j.charge = 0
  run(0.6)
  assert.ok(!s.screens && s.running)
  press('cj4-l-gen')
  run(0.6)
  assert.ok(s.screens)
  s.tank = 0.01
  f.throttle = 0.68
  run(1)
  assert.ok(!l.generating && !r.generating && !s.power && !s.tank && s.engine === 'off')
})
test('CJ4 · 38 physische Klickziele, bewegte Griffe, Sitzversatz und Instrumenteneinstellungen', () => {
  const { s, f, j, press, run } = jet(0)
  for (const head of [
    [0, 0, 0],
    [-0.07, 0.05, 0.11],
    [0.12, -0.05, -0.11],
  ]) {
    const all = targets(s, f.throttle, f.gear)
    assert.equal(new Set(all.map((t) => t[1])).size, 38)
    for (const [p, id] of all) assert.equal(pickCJ4(head, sub(p, head), s, f.throttle, f.gear), id)
  }
  press('cj4-hdg-minus')
  assert.equal(j.hdg, 355)
  press('cj4-com-plus')
  press('cj4-com-swap')
  assert.equal(j.com[0], 121525)
  for (let i = 0; i < 200; i++) press('cj4-baro-plus')
  assert.equal(j.baro, 1060)
  press('cj4-sync')
  assert.equal(j.alt, 6200)
  press('cj4-timer')
  run(1)
  press('cj4-timer')
  run(1)
  assert.ok(Math.abs(j.clock - 1) < 0.001)
  press('cj4-timer')
  assert.equal(j.clock, 0)
  for (const page of ['check', 'bus', 'nav']) {
    press('cj4-' + page)
    assert.equal(j.page, page)
  }
})
test('CJ4 · animierte Schaufeln nur am eigenen Jet, übrige Triebwerke bleiben unverändert', () => {
  for (const [far, own] of [
    [false, true],
    [false, false],
    [true, false],
  ]) {
    const m = new Shape()
    turbofan(m, 1.626, [1.025, 0.452, 2.462], 0.315, far, own)
    assert.ok(m.v.every(Number.isFinite))
    const blades = m.v.filter((v, i) => i % 12 === 9 && v === 13)
    assert.equal(blades.length, own ? 22 * 8 * 4 : 0)
  }
})
test('CJ4 · Turbinen aus Pilotensicht getrennt und umgekehrt bei Blick zurück', () => {
  for (const rate of [44100, 48000]) {
    const { f, run, press } = jet()
    ;['master', 'fuel', 'cj4-l-start'].forEach(press)
    run(5)
    const gains = (angle) => {
      const cam = { ...basis(f.heading + angle), pos: add(f.pos, orient(basis(f.heading), seat)) }
      const { state } = acousticScene(f, settings, 1, null, cam, null)
      const mix = new FlightMixer(rate)
      mix.set(state)
      const a = new Float32Array(128),
        b = new Float32Array(128)
      let l = 0,
        r = 0
      for (let i = 0; i < 420; i++) {
        mix.process(a, b)
        if (i < 250) continue
        for (let n = 0; n < 128; n++) {
          l += a[n] ** 2
          r += b[n] ** 2
        }
      }
      assert.ok(l + r > 1 && Number.isFinite(l + r))
      return l / r
    }
    assert.ok(gains(0) > 2 && gains(Math.PI) < 0.5)
    press('cj4-l-start')
    press('cj4-r-start')
    run(9)
    assert.ok(gains(0) < 0.5)
  }
})
