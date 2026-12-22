import { test } from 'node:test'
import assert from 'node:assert/strict'
import { airports, fleet } from '../src/flight/data.js'
import { Voyage, tour } from '../src/flight/voyage.js'
import { localPosition } from '../src/world/apron.js'
import { atDistance } from '../src/flight/taxi.js'
import { taxiEstimate } from '../src/world/field-traffic-slots.js'

// Only simulation time and measured runway coordinates. No browser, tiles
// or network are needed to exercise services and thresholds in isolation.
const manual = { pitch: 0, roll: 0, yaw: 0, trim: 0, power: 0, brake: 0 }
function scene(to = 'LSZS', from = to === 'LSZH' ? 'LSZS' : 'LSZH', apron = false) {
  const plan = { ...tour(), from, to, via: [], start: apron ? 3 : 0, apron }
  const f = {
    spec: fleet[0],
    systems: { running: true, parking: false, flapPosition: 0 },
    speed: apron ? 0 : 60,
    throttle: 0,
    time: 0,
    onGround: apron,
    distance: 0,
  }
  const v = new Voyage(plan, f)
  function pos(a, b, h = 0, strip = v.path.dest, turn = 0) {
    const [x, z] = localPosition(strip, a, b)
    f.pos = [x, airports[strip.code][5] + h + f.spec.clearance, z]
    f.heading = strip.heading + turn
  }
  function onRoute(s, speed) {
    const t = v.taxi
    const p = atDistance(t.route, s)
    pos(p.a, p.b, 0, t.strip, Math.atan2(p.db, p.da))
    f.speed = speed
  }
  function step(dt = 0, enabled = true) {
    f.time += dt
    v.update(f, enabled)
  }
  const run = (n, fn = () => {}) => {
    for (let i = 0; i < n * 8; i++) {
      step(0.125)
      fn(v.trafficStatus)
    }
  }
  if (apron) onRoute(0, 0)
  else pos(-9600, 0, 570)
  step()
  return { f, v, step, run, pos, onRoute }
}

test('Reise · Ein freies Anflugfenster an allen neun Zielplätzen', () => {
  for (const code of Object.keys(airports)) {
    const { v, run } = scene(code)
    const expected = code === 'LSZH' ? 'HB-ALP' : 'HB-ORA'
    const stages = new Set()
    let active = false
    run(145, (s) => {
      assert.equal(s.code, code)
      const flights = v.fieldTraffic.flights
      assert.ok(flights.filter((a) => a.reserved).length <= 1)
      if (s.occupied) {
        assert.equal(s.owner, expected)
        assert.ok(s.seconds > 0)
        const plotted = v.fieldTraffic.mapTargets.find((s) => s.id === expected)
        assert.ok(plotted && Number.isFinite(plotted.heading) && plotted.pos.every(Number.isFinite))
        const audio = v.fieldTraffic.audioTargets([], () => airports[code][5])
        assert.ok(audio.some((t) => t.spec.reg === expected && t.pos.every(Number.isFinite)))
        active = true
      }
      stages.add(s.stage)
    })
    assert.ok(active && stages.has('rollout'))
    assert.ok(!v.trafficStatus.occupied)
    assert.equal(v.trafficStatus.movements, 1)
  }
})

test('Reise · Ein kurzer Direktanflug geht vor, eine unerwartete Annäherung löst Durchstarten aus', () => {
  for (const code of ['LSZS', 'LSZH', 'LSZB']) {
    const { v, run, pos, step } = scene(code)
    pos(-1550, 20, 80)
    run(75, (s) => assert.ok(!s.occupied))
    pos(-9600, 0, 600)
    step(0.125)
    assert.ok(v.trafficStatus.occupied)
    run(4)
    const active = v.fieldTraffic.focus
    const height = active.agl
    pos(-535, 1, 42)
    step(0.015)
    assert.equal(v.trafficStatus.stage, 'goAround')
    assert.ok(Math.abs(active.agl - height) < 0.12 && !v.trafficStatus.occupied)
    run(8)
    assert.ok(active.agl > height + 20 && active.gear === 0)
    assert.equal(v.trafficStatus.goArounds, 1)
    assert.equal(v.trafficStatus.movements, 0)
  }
})

test('Reise · Wechsel zum Ausweichplatz löscht Freigaben, Geräuschquelle und alte Koordinaten', () => {
  const { v, f, step, pos, run } = scene('LSZS')
  run(27)
  const old = v.fieldTraffic
  assert.ok(old.reserved)
  const before = f.time
  assert.ok(v.divert(f, 'LSZB'))
  assert.ok(!old.enabled && !v.fieldTraffic && !v.trafficStatus)
  assert.deepEqual(old.mapTargets, [])
  assert.deepEqual(
    old.audioTargets([], () => 1200),
    [],
  )
  step()
  assert.equal(v.fieldTraffic, null)
  pos(-10000, 0, 710)
  run(27)
  assert.equal(v.trafficStatus.code, 'LSZB')
  assert.equal(v.trafficStatus.owner, 'HB-ORA')
  assert.equal(v.fieldTraffic.audioTargets([], () => 360)[0].id, 'circuit-LSZB')
  assert.equal(v.fieldTraffic.strip, v.path.dest)
  assert.ok(v.divert(f, 'LSZH') === false)
  assert.ok(v.divert(f, 'LSZS'))
  pos(-10400, 0, 850)
  step()
  assert.ok(f.time > before && v.trafficStatus.code === 'LSZS')
  assert.ok(v.trafficStatus.stage === 'idle' && v.fieldTraffic !== old)
  assert.deepEqual(
    v.fields.report().map((s) => s.code),
    ['LSZS', 'LSZB'],
  )
})

function taxi(duration, from = 'LSZH') {
  const to = from === 'LSZH' ? 'LSZS' : 'LSZH'
  const s = scene(to, from, true)
  const { v, onRoute, step } = s
  const t = v.taxi,
    stop = t.holdAt - 1
  const speed = stop / duration
  for (let i = 1; i < duration * 8; i++) {
    onRoute((speed * i) / 8, speed)
    step(0.125)
    assert.ok(v.fieldTraffic.flights.filter((a) => a.reserved).length <= 1)
  }
  onRoute(stop, 0)
  step(0.125)
  assert.ok(t.holding)
  return s
}

test('Reise · Ankunftsfolge reagiert auf Rolltempo und Vorfahrt am Halt E1', () => {
  const normal = taxi(283)
  const { v, f, step, run } = normal
  const t = v.taxi
  assert.equal(v.trafficStatus.owner, 'HB-ALP')
  assert.equal(t.occupied, true)
  assert.ok(v.trafficStatus.seconds > 30)
  t.toggle(f)
  assert.ok(t.pending)
  const frozen = JSON.stringify(v.trafficStatus)
  const a = v.fieldTraffic.a
  for (let i = 0; i < 60; i++) step()
  assert.equal(JSON.stringify(v.trafficStatus), frozen)
  assert.equal(a, v.fieldTraffic.a)
  assert.deepEqual(t.control(f, { ...manual, power: 1 }), { ...manual, power: -1, brake: 1 })
  assert.ok(!t.pending)
  t.toggle(f)
  run(75, () => {
    t.control(f, manual)
    if (t.occupied) assert.ok(!t.assist && t.pending)
  })
  assert.ok(!t.pending && t.assist && t.cleared)
  assert.ok(v.trafficStatus.wait > 30 && v.trafficStatus.holds === 1)
  for (const duration of [237, 373]) {
    const q = taxi(duration)
    assert.ok(!q.v.taxi.occupied)
    q.v.taxi.toggle(q.f)
    q.run(70, (s) => assert.ok(!s.occupied))
    assert.ok(q.v.taxi.cleared)
  }
})
test('Reise · P in Samedan, Z merkt den Rollauftrag vor und Abschalten löst die Sperre', () => {
  const { v, f, step } = taxi(25, 'LSZS')
  const t = v.taxi
  assert.equal(v.fieldTraffic.sign, -1)
  assert.equal(t.halt, 'P')
  assert.ok(t.occupied && v.trafficStatus.owner === 'HB-MER')
  assert.match(t.toggle(f), /wartet/)
  step(0.2, false)
  assert.ok(!v.fieldTraffic && !v.trafficStatus && !t.occupied)
  t.control(f, manual)
  assert.ok(t.cleared && t.assist)
})

test('Reise · S2 bleibt rot bis zur Heckfreigabe, erst danach Ausfahrt von S6', () => {
  const { v, f, pos, onRoute, step, run } = scene()
  pos(-1620, 8, 81)
  run(3)
  pos(244, 1)
  f.touchdown = { x: f.pos[0], z: f.pos[2], vs: -1 }
  f.onGround = true
  f.speed = 32
  step(0.125)
  const t = v.taxi
  const start = t.route.turns[0].end + 9
  onRoute(start, 7)
  step(0.125)
  const initial = taxiEstimate(t)
  assert.ok(initial > 90 && initial < 136)
  for (let n = 1; n < 116 * 8; n++) {
    onRoute(start + ((t.holdAt - start - 1) * n) / (116 * 8), 6)
    step(0.125)
  }
  onRoute(t.holdAt - 1, 0)
  step(0.125)
  assert.ok(t.holding && t.occupied && v.trafficStatus.owner === 'HB-MER')
  assert.ok(v.checklist(f).items.some((row) => row[0].includes('HB-MER')))
  t.toggle(f)
  for (let n = 0; n < 560 && t.occupied; n++) {
    assert.ok(v.fieldTraffic.departure.parked && t.pending)
    step(0.125)
  }
  const ai = v.fieldTraffic.local
  assert.ok(!t.occupied && ai.b - ai.spec.length * 0.5 > ai.stopOffset)
  t.control(f, manual)
  assert.ok(t.assist && t.cleared)
  onRoute(t.holdAt + 24, 3)
  step(0.125)
  assert.equal(v.trafficStatus.departure, 'pushback')
  assert.equal(v.trafficStatus.holds, 1)
  assert.ok(v.trafficStatus.protected)
})

test('Reise · Verkehr wiederholt nur bei genügend freier Zeit, Platzwechsel mit Hysterese', () => {
  const { v, run, pos, step } = scene('LSZB')
  const initial = v.fieldTraffic
  run(525)
  assert.ok(v.trafficStatus.movements >= 3)
  pos(-14500, 0, 900)
  step(0.1)
  assert.equal(v.fieldTraffic, initial)
  pos(-16100, 0, 930)
  step(0.1)
  assert.ok(!initial.enabled && !v.fieldTraffic)
  pos(-14500, 0, 900)
  step(0.1)
  assert.ok(!v.fieldTraffic)
  pos(-12800, 0, 900)
  step(0.1)
  assert.ok(v.fieldTraffic !== initial && v.trafficStatus.movements >= 3)
})

test('Reise · Luftstart und Start ab Piste ermöglichen die anschliessende Ankunft in Zürich', () => {
  for (const runwayStart of [true, false]) {
    const { v, f, step, pos, run } = scene()
    const home = v.path.departure
    f.onGround = runwayStart
    pos(300, 0, runwayStart ? 0 : 700, home)
    step()
    if (runwayStart) {
      run(80, (s) => assert.ok(!s.occupied && s.protected))
      f.onGround = false
      pos(2900, 0, 160, home)
    }
    run(26)
    assert.equal(v.trafficStatus.owner, 'HB-ALP')
    run(200)
    assert.ok(v.fieldTraffic.local.parked)
    assert.ok(!v.fieldTraffic.departure.parked)
  }
})

test('Reise · Aufsetzen der Platzrunde bleibt bei Pausen unverändert', () => {
  const { v, run, step } = scene('LSZR')
  run(28)
  const p = v.fieldTraffic.transit
  for (let i = 0; i < 490 && p.stage !== 'climb'; i++) step(0.125)
  assert.equal(p.stage, 'climb')
  step(0.375)
  const position = JSON.stringify(p)
  for (let i = 0; i < 120; i++) step(0)
  assert.equal(JSON.stringify(p), position)
  assert.equal(v.trafficStatus.movements, 1)
})

test('Reise · Abstellen speichert die Statistik als getrennte Momentaufnahme', () => {
  const { v, f, run, pos, step } = scene('LSZA')
  run(136)
  pos(320, 0)
  f.touchdown = { x: f.pos[0], z: f.pos[2], vs: -1.1 }
  f.onGround = true
  f.speed = 0
  f.systems.running = false
  f.systems.parking = true
  step(0.125)
  assert.ok(v.finished)
  const frozen = JSON.stringify(v.record)
  assert.equal(v.record.traffic[0].movements, 1)
  pos(390, 75)
  run(300)
  assert.ok(v.trafficStatus.movements > 1)
  assert.equal(JSON.stringify(v.record), frozen)
})
