import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Flight } from '../src/flight/flight.js'
import { fleet } from '../src/flight/data.js'
import { instruments } from '../src/aircraft/fleet-systems.js'

const neutral = { pitch: 0, roll: 0, yaw: 0, power: 0, trim: 0, brake: 0 }
const weather = { assist: true, wind: 0, weather: 0 }
const ids = ['liner', 'twin', 'heli', 'sail', 'extra', 'bi']
function scene(id, start = 0, hz = 120) {
  const f = new Flight(
    fleet.find((a) => a.id === id),
    { heading: 0, alt: [2400, 424, 649, 424][start] },
    start,
  )
  const s = f.systems
  const cmd = (id) => s.operate(id, f)
  const press = (key) => cmd('fleet-' + key)
  const rotate = (key, turns) => {
    const action = s.wheelAction('fleet-' + key, -turns)
    assert.ok(action)
    for (let i = 0; i < Math.abs(turns); i++) cmd(action)
  }
  const tick = (time, commands = {}, opts = {}) => {
    for (let i = 0; i < Math.round(hz * time); i++)
      f.step(1 / hz, { ...neutral, ...commands }, { ...weather, ...opts }, 424)
  }
  return { f, s, m: s.fleet, tick, cmd, press, rotate }
}

test('Bordsysteme · Zustand und Bedienziele bleiben pro Maschine und Startart getrennt', () => {
  for (const id of fleet.map((a) => a.id))
    for (let start = 0; start < 4; start++) {
      const a = scene(id, start)
      const n = ids.includes(id)
      const { gauges, controls, alerts } = instruments(a.f)
      assert.equal(gauges.length, n ? 6 : 0, id)
      assert.equal(controls.length, n ? 12 : 0, id)
      assert.equal(new Set(controls.map((c) => c.id)).size, controls.length)
      for (const g of gauges)
        assert.ok(Number.isFinite(g.value) && g.max > g.min && typeof g.warn === 'boolean', g.label)
      for (const c of controls) {
        assert.ok(
          c.label.length <= 8 && c.hint && c.id.startsWith('fleet-') && typeof c.value === 'string',
        )
        const b = scene(id, start)
        const result = b.cmd(c.id)
        assert.ok(result && typeof result === 'string', c.id)
        b.tick(0.05)
        assert.ok(
          instruments(b.f).gauges.every((g) => Number.isFinite(g.value)),
          c.id,
        )
      }
      assert.deepEqual(instruments(a.f), { gauges, controls, alerts })
    }
})

for (const id of ids.filter((id) => id !== 'sail'))
  test(id + ' · Batterie, Kaltstart, Auslaufen und elektrische Last', () => {
    const { m, s, cmd, tick } = scene(id, 3)
    assert.match(cmd('engine'), /Batterie/)
    cmd('master')
    assert.match(cmd('engine'), /Kraftstoff/)
    cmd('fuel')
    m.charge = 0
    assert.match(cmd('engine'), /Batterie/)
    m.charge = 1
    cmd('engine')
    tick(s.startTime * 0.36)
    assert.ok(!s.running && s.spool > 0 && s.spool < 1)
    assert.match(cmd('parking'), /Hochlauf/)
    tick(s.startTime)
    assert.ok(s.running && m.generating && m.charge > 0.95 && m.flow > 0)
    cmd('engine')
    cmd('fuel')
    cmd('master')
    tick(20)
    assert.ok(!s.running && !m.volts && m.rpm < 2 && !m.flow && s.tank < s.capacity)
  })

test('Kartenmassstab · Mausrad stoppt an den Grenzen, Klick schaltet weiter', () => {
  for (const id of ['liner', 'twin', 'heli', 'sail']) {
    const { s, cmd } = scene(id)
    for (const delta of [1, -1]) {
      for (let i = 0; i < 7; i++) assert.match(cmd(s.wheelAction('range', delta)), /Kartenmassstab/)
      assert.equal(s.mapZoom, delta > 0 ? 9 : 13)
    }
    cmd('range')
    assert.equal(s.mapZoom, 9)
  }
})
test('A320 · APU versorgt den Einzelstart und die Generatoren übernehmen das Bordnetz', () => {
  const { s, m, cmd, press, tick } = scene('liner', 3)
  cmd('master')
  cmd('fuel')
  assert.match(press('engR'), /APU/)
  press('apu')
  tick(6)
  assert.ok(m.generating && m.apuSpeed > 0.95 && !s.running)
  press('engR')
  tick(9)
  assert.ok(s.running && m.engines[0].state === 'OFF' && m.engines[1].state === 'RUN')
  press('apu')
  press('genR')
  tick(1)
  assert.equal(m.generating, false)
  press('engL')
  tick(9)
  assert.ok(m.generating && m.engines.every((e) => e.state === 'RUN'))
  s.tank = 0.0001
  tick(0.1)
  assert.ok(!s.running && !s.power && !m.flow && !m.generating && !s.tank)
})
test('A320 · Ohne Startluft bricht der Einzelstart vor dem selbstständigen Lauf ab', () => {
  const { s, m, cmd, press, tick } = scene('liner', 3)
  cmd('master')
  cmd('fuel')
  press('apu')
  tick(6)
  press('engR')
  tick(1)
  assert.equal(m.engines[1].state, 'START')
  press('apu')
  tick(0.5)
  assert.ok(!s.running && m.engines[1].state === 'OFF' && s.parking)
})
test('A320 · Druckkabine, Vereisung und Schubautomatik reagieren auf ihre Versorgung', () => {
  const { s, m, f, press, rotate, tick } = scene('liner')
  f.pos[1] = 7900
  press('athr')
  rotate('speed', -15)
  tick(1)
  assert.ok(m.autothrust && f.throttle < 0.52 && m.dp > 3.5 && m.dp < 8.6)
  tick(0.1, { power: 1 })
  assert.ok(!m.autothrust)
  const cabin = m.cabin
  press('packs')
  for (let i = 0; i < 60; i++)
    s.step(1, f, neutral, { ...weather, airMass: { wet: 1, temperature: -4 } })
  assert.ok(m.cabin > cabin + 2000 && m.accretion > 0.2 && instruments(f).alerts.includes('CAB ALT'))
  press('ice')
  for (let i = 0; i < 16; i++)
    s.step(1, f, neutral, { ...weather, airMass: { wet: 1, temperature: -4 } })
  assert.equal(m.accretion, 0)
})
test('A320 · Automatische Radbremsen und Umkehrschub wirken nur beim Ausrollen', () => {
  const run = (brake, reverse) => {
    const a = scene('liner', 1)
    assert.match(a.press('reverse'), /Leerlauf/)
    a.f.speed = 56
    a.f.touchdown = { time: 0 }
    if (brake) a.press('brakes')
    if (reverse) a.press('reverse')
    a.tick(4)
    return a.f.speed
  }
  assert.ok(run(true, true) < run(true, false) - 5)
  assert.ok(run(true, false) < run(false, false) - 4)
})
test('King Air · Giermoment, Windmühle, Segelstellung und Propellerregler', () => {
  const { m, s, f, press, tick, rotate } = scene('twin')
  assert.match(press('featherL'), /läuft/)
  const half = f.throttle / 2
  press('engL')
  tick(4)
  assert.ok(
    s.power < half * 1.05 && s.power > half * 0.92 && m.yaw < 0 && f.heading < 0 && m.brake > 0.01,
  )
  press('featherL')
  tick(7)
  assert.ok(m.engines[0].rpm < 40 && m.brake === 0)
  assert.match(press('engL'), /Segelstellung/)
  rotate('prop', -8)
  tick(4)
  assert.equal(m.prop, 1450)
  assert.ok(m.engines[1].rpm < 1453 && s.power < half * 0.95)
})
test('H125 · Pedale drehen die Zelle, Rückwärts- und Seitwärtsflug verändern die Flugbahn', () => {
  const { f, m, tick } = scene('heli')
  tick(1, { yaw: 1 })
  assert.ok(f.heading > 0.58 && m.lateral < -14 && Math.abs(f.pos[0]) < 6)
  const b = scene('heli', 1)
  b.tick(1.85, { power: 1 })
  assert.ok(!b.f.onGround)
  b.tick(2, { pitch: 0.65, roll: 0.18 })
  assert.ok(b.m.forward < -4 && b.m.lateral > 1 && b.f.pos[2] > 2 && b.f.pos[0] > 0)
})
test('H125 · Schwebeautomatik gleicht Seitenwind aus und gibt bei Handsteuerung frei', () => {
  const { f, m, press, rotate, tick } = scene('heli')
  assert.match(press('hover'), /25 kt/)
  tick(8, { brake: 1 })
  press('hover')
  assert.ok(m.hold && m.hover)
  rotate('alt', 3)
  tick(25, {}, { wind: 3 })
  assert.ok(Math.abs(m.x - f.pos[0]) < 6 && Math.abs(m.alt - f.pos[1]) < 5)
  tick(0.2, { roll: 0.1 })
  assert.ok(!m.hover && m.hold)
  tick(0.2, { power: -1 })
  assert.ok(!m.hold)
})
test('ASK 21 · Bremsklappen erhöhen den Energieverlust mit und ohne Flughelfer', () => {
  for (const assist of [true, false]) {
    const clean = scene('sail'),
      brake = scene('sail')
    brake.rotate('spoiler', 6)
    for (const a of [clean, brake]) a.tick(3, {}, { assist })
    assert.ok(brake.f.speed < clean.f.speed && brake.m.total < clean.m.total - 0.4)
    assert.ok(instruments(brake.f).alerts.includes('AIRBRAKE'))
    const before = brake.m.speed
    brake.rotate('maccready', 4)
    brake.tick(1)
    assert.ok(brake.m.speed > before && brake.m.netto > brake.m.total)
  }
})
for (const id of ['bi', 'extra'])
  test(id + ' · Gemisch, Zündkreise, G-Gedächtnis und thermische Trägheit', () => {
    const { s, m, f, tick, rotate, press } = scene(id)
    tick(1)
    const power = s.power,
      flow = m.flow
    press('magL')
    tick(1)
    assert.ok(s.power < power)
    assert.match(press('magR'), /Zündkreis/)
    press('magL')
    rotate('mixture', -10)
    tick(1)
    assert.ok(m.flow < flow * 0.7 && s.power < power * 0.55)
    const oil = m.oil
    f.load = 7.8
    for (let i = 0; i < 240; i++) s.step(1 / 120, f, neutral, weather)
    assert.ok(m.gMax > 7 && Math.abs(oil - m.oil) < 2)
    f.load = 1
    for (let i = 0; i < 240; i++) s.step(1 / 120, f, neutral, weather)
    press('peak')
    assert.ok(m.gMax < 1.1)
  })

test('Kaltstart aus der Checkliste führt bei jeder motorisierten Variante bis zur gelösten Bremse', () => {
  for (const id of ids.filter((id) => id !== 'sail')) {
    const { s, f, cmd, tick } = scene(id, 3)
    const commands = []
    for (let n = 0; n < 470; n++) {
      const row = s.checklist(f).items.find(([, , done]) => !done)
      if (!row) break
      const key = row[1]
      if (key !== '…' && key !== 'NR' && !(key === 'engine' && s.engine === 'starting')) {
        commands.push(key)
        assert.ok(cmd(key), id + ' · ' + key)
      }
      tick(0.1)
    }
    assert.ok(s.running && !s.parking && s.screens && s.checklist(f).items.every((r) => r[2]), id)
    if (id === 'liner') {
      assert.equal(commands.filter((id) => id === 'fleet-apu').length, 2)
      assert.ok(s.fleet.engines.every((e) => e.state === 'RUN') && !s.fleet.apu)
    }
    for (const [, key] of s.checklist(f, true).items) {
      if (key.startsWith('fleet-')) assert.ok(instruments(f).controls.some((c) => c.id === key))
    }
  }
})
test('Pitts und EXTRA · Rückenflug entleert die Reserve, positive G und Pumpe füllen sie wieder', () => {
  const reserve = []
  for (const id of ['bi', 'extra']) {
    const { s, m, f, press } = scene(id)
    f.load = -1
    f.throttle = 1
    const run = (seconds) => {
      for (let i = 0; i < seconds * 60; i++) s.step(1 / 60, f, neutral, weather)
    }
    run(24)
    reserve.push([m.header, s.power])
    f.load = 1
    press('pump')
    run(13)
    assert.ok(m.header > 0.99 && m.fuelPressure > 0.99 && s.power > 0.95)
    press('selector')
    f.load = -1
    run(3)
    assert.ok(m.fuelPressure < 0.06 && instruments(f).alerts.includes('FUEL PRESS'))
  }
  assert.ok(reserve[0][0] === 0 && reserve[0][1] < 0.1 && reserve[1][0] > 0.1 && reserve[1][1] > 0.95)
})
test('King Air · Synchronisierung und Segelstellung ändern die getrennten Propellerwinkel', () => {
  const { m, press, tick } = scene('twin')
  const [l, r] = m.engines
  tick(2)
  assert.equal(l.phase, r.phase)
  press('sync')
  tick(2)
  assert.ok(Math.abs(l.phase - r.phase) > 0.2)
  press('engL')
  press('featherL')
  tick(18)
  assert.ok(l.rpm < 0.1 && r.rpm > 1650)
})
test('H125 · Abstellen, Rotorbremse und erneutes Anlassen sind verriegelt', () => {
  const { s, m, cmd, press, tick } = scene('heli', 1)
  cmd('parking')
  assert.match(press('rotorBrake'), /Rotor/)
  cmd('engine')
  tick(11)
  assert.ok(m.nr < 0.44 && m.nr > 0.1)
  press('rotorBrake')
  tick(3)
  assert.ok(m.nr < 0.01)
  assert.match(cmd('engine'), /Rotorbremse/)
  press('rotorBrake')
  cmd('engine')
  tick(7)
  assert.ok(s.running && m.nr > 0.97)
})
test('ASK 21 · Thermikkerne wandern stetig mit dem Wind und der Bremshebel fährt zurück', () => {
  const { m, tick, rotate } = scene('sail')
  rotate('spoiler', 2)
  tick(3, { brake: 1 }, { wind: 6, live: { axis: [0, -1] } })
  assert.ok(Math.abs(m.driftZ + 9) < 1e-6 && m.driftX === 0 && m.extension === 1)
  tick(2, {}, { wind: 3, live: { axis: [1, 0] } })
  assert.ok(Math.abs(m.driftZ + 9) < 1e-6 && Math.abs(m.driftX - 3) < 1e-6 && m.extension === 0.2)
})
test('ASK 21 · Mittelwert über 30 Sekunden verwirft vorangegangene Thermik', () => {
  for (const hz of [60, 120, 240]) {
    const { s, m, f } = scene('sail')
    f.vs = 3
    for (let i = 0; i < hz * 40; i++) s.step(1 / hz, f, neutral, weather)
    assert.ok(Math.abs(m.mean - 3) < 0.01)
    f.vs = -1
    for (let i = 0; i < hz * 40; i++) s.step(1 / hz, f, neutral, weather)
    assert.ok(Math.abs(m.mean + 1) < 0.01)
  }
})
