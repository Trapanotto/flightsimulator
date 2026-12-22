import test from 'node:test'
import assert from 'node:assert/strict'
import { fleet, places } from '../src/flight/data.js'
import { Flight } from '../src/flight/flight.js'
import { pilotInput, restoreControls } from '../src/flight/flight-controls.js'
import { Jumper } from '../src/flight/people.js'
import { RAD } from '../src/engine/math.js'

const calm = { assist: false, weather: 0, wind: 0 }
const neutral = new Map()
function fly(f, seconds, key, settings = calm) {
  const held = key ? new Map([[key, f.time]]) : neutral
  for (let k = 0; k < Math.round(seconds * 120); k++)
    f.step(1 / 120, pilotInput(f, held, null, settings.assist), settings, 500)
}

test('Neue und bisherige Profile starten manuell, bewusste Moduswahl bleibt gespeichert', () => {
  const defaults = { wingAssist: false, rotorAssist: true, autoChute: true }
  assert.deepEqual(restoreControls(), defaults)
  assert.deepEqual(restoreControls({ assist: true }), defaults)
  assert.deepEqual(restoreControls({ assist: false }), {
    ...defaults,
    rotorAssist: false,
    autoChute: false,
  })
  const chosen = { wingAssist: true, rotorAssist: false, autoChute: true }
  assert.deepEqual(restoreControls(chosen), chosen)
})

for (const a of fleet.filter((s) => s.id !== 'heli')) {
  test(a.name + ' · Rollrate klingt ab, Schräglage bleibt bis zur Gegeneingabe', () => {
    const pulse = a.id === 'extra' ? 0.2 : a.id === 'bi' ? 0.23 : 0.35
    for (const sign of [-1, 1]) {
      const f = new Flight(a, places[0])
      fly(f, pulse, sign < 0 ? 'ArrowLeft' : 'ArrowRight')
      const released = f.roll * sign
      assert.ok(f.dynamics && released > 0 && f.rollRate * sign > 0)
      fly(f, 1)
      const bank = f.roll * sign
      assert.ok(bank > released && bank > 6 * RAD)
      fly(f, 2.5)
      assert.ok(f.roll * sign > 0.85 * bank && Math.abs(f.rollRate) < 0.05)
      fly(f, pulse, sign < 0 ? 'ArrowRight' : 'ArrowLeft')
      fly(f, 1)
      assert.ok(Math.abs(f.roll) < bank * 0.35 && !f.crashed)
    }
  })
}

test('EXTRA bleibt nach einer halben Rolle in Rückenlage und verliert ohne Höhenrudereingabe Höhe', () => {
  const f = new Flight(
    fleet.find((s) => s.id === 'extra'),
    places[0],
  )
  fly(f, 100 / 120, 'ArrowLeft')
  const altitude = f.pos[1]
  fly(f, 3)
  assert.ok(f.attitude.u[1] < -0.7 && Math.abs(f.roll) > 150 * RAD)
  assert.ok(f.pos[1] < altitude - 40 && !f.crashed)
})

test('Feine Tasten- und Mauskorrekturen, voller Ausschlag und neutrale Gegenbefehle', () => {
  const f = new Flight(fleet[0], places[0])
  const hold = new Map([
    ['ArrowLeft', 0],
    ['ArrowDown', 0],
    ['KeyD', 0],
  ])
  const first = pilotInput(f, hold, null, false)
  assert.ok(first.roll < 0 && first.roll > -0.3)
  f.time = 0.11
  const mid = pilotInput(f, hold, null, false)
  assert.ok(mid.roll < first.roll && mid.roll > -1 && mid.pitch > first.pitch)
  f.time = 0.4
  const end = pilotInput(f, hold, null, false)
  assert.ok(end.roll === -1 && end.yaw === 1 && end.pitch === 1)
  hold.set('ArrowRight', 0.4)
  assert.equal(pilotInput(f, hold, null, false).roll, 0)
  const mouse = (dx) => pilotInput(f, neutral, { steer: true, dx, dy: 0 }, false).roll
  assert.ok(mouse(35) > 0 && mouse(35) < 0.5)
  assert.equal(mouse(35), -mouse(-35))
  assert.equal(mouse(-70), -1)
  assert.equal(mouse(70), 1)
})

test('Zuschaltbare Flughelfer richten eine manuell eingeleitete Kurve aus', () => {
  const f = new Flight(fleet[0], places[0])
  fly(f, 0.35, 'ArrowLeft')
  fly(f, 1)
  assert.ok(f.roll < -0.3)
  fly(f, 3.5, null, { ...calm, assist: true })
  assert.ok(Math.abs(f.roll) < 0.03)
})

test('Automatische Schirmöffnung bleibt unabhängig vom Flugmodus wählbar', () => {
  for (const autoChute of [false, true]) {
    const j = new Jumper(new Flight(fleet[0], places[0]))
    j.step(1 / 120, neutral, { ...calm, autoChute, assist: !autoChute }, j.pos[1] - 250)
    assert.equal(j.deployed, autoChute)
  }
})
