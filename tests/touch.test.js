import test from 'node:test'
import assert from 'node:assert/strict'
import {
  leverPower,
  stickDrag,
  stickOffset,
  stickTravel,
  touchActions,
  touchText,
  walkKeys,
} from '../src/ui/touch.js'
import { pilotInput } from '../src/flight/flight-controls.js'

const flight = { spec: { id: 'falcon' }, time: 1, onGround: false, speed: 80, throttle: 0.5 }

test('Knüppel bleibt in der runden Führung und erreicht den vollen Ausschlag', () => {
  const [x, y] = stickOffset(300, -400)
  assert.ok(Math.abs(Math.hypot(x, y) - stickTravel) < 1e-9)
  assert.ok(x > 0 && y < 0)
  assert.deepEqual(stickOffset(3, 4), [3, 4])
  const right = pilotInput(flight, new Map(), stickDrag([stickTravel, 0]), false)
  assert.equal(right.roll, 1)
  // Pulling the stick down raises the nose, as with the mouse.
  assert.equal(pilotInput(flight, new Map(), stickDrag([0, stickTravel]), true).pitch, 1)
  assert.equal(pilotInput(flight, new Map(), null, true).pitch, 0)
})
test('Schubhebel bewegt sich ab seiner Stellung und bleibt im Bereich', () => {
  assert.equal(leverPower(0.4, 0, 100), 0.4)
  assert.equal(leverPower(0.5, -25, 100), 0.75)
  assert.equal(leverPower(0.4, -900, 100), 1)
  assert.equal(leverPower(0.4, 900, 100), 0)
})
test('Zu Fuss ersetzt der Knüppel die Gehtasten', () => {
  assert.deepEqual(walkKeys([0, 5]), [])
  assert.deepEqual(walkKeys([0, -30]), ['KeyW'])
  assert.deepEqual(walkKeys([30, 30]), ['KeyS', 'KeyD'])
  assert.ok(walkKeys([0, -stickTravel]).includes('ShiftLeft'))
})
test('Meldungen verlieren nur die Tastenhinweise', () => {
  assert.equal(touchText('Cockpit   ·   V  Instrumente   ·   K  Checkliste'), 'Cockpit')
  assert.equal(touchText('WASD  Kabine   ·   I  Zum Sitz'), 'Kabine')
  assert.equal(touchText('Landeklappen · 2'), 'Landeklappen  ·  2')
  assert.equal(touchText('Freier Fall · Leertaste öffnet den Schirm'), 'Freier Fall')
  assert.equal(touchText('STAB · Automatisch aufrichten'), 'STAB  ·  Automatisch aufrichten')
})
test('Tasten passen zu Flugzeug und Lage', () => {
  const ids = (app) => touchActions(app).map(([id]) => id)
  const systems = (list) => ({ has: (id) => list.includes(id) })
  const f = { ...flight, gear: true, flaps: 0, systems: systems(['gear', 'flaps']) }
  assert.deepEqual(ids({ flight: f }), ['gear', 'flaps'])
  assert.deepEqual(ids({ flight: { ...f, systems: systems([]) } }), [])
  assert.deepEqual(ids({ flight: f, walk: { kind: 'cabin' } }), ['cabin', 'jump'])
  assert.deepEqual(ids({ flight: { ...f, onGround: true }, walk: { kind: 'walk' } }), [
    'cabin',
    'walk',
    'door',
  ])
  assert.deepEqual(ids({ flight: f, walk: { kind: 'jump', deployed: true } }), ['view'])
})
