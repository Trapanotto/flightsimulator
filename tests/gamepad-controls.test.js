import assert from 'node:assert/strict'
import test from 'node:test'
import { pilotInput } from '../src/flight/flight-controls.js'
import {
  DEFAULT_KEYBINDS,
  applyDeadzone,
  detectGamepad,
  normalizeKeybinds,
  readGamepadInput,
} from '../src/flight/gamepad.js'

const makeFlight = (overrides = {}) => ({
  spec: { id: 'falcon' },
  time: 2,
  speed: 20,
  onGround: false,
  throttle: 0.5,
  ...overrides,
})

test('Gamepad · deadzone filters noise and curve preserves monotonic response', () => {
  assert.equal(applyDeadzone(0.05, 0.08, 1), 0)
  assert.equal(applyDeadzone(-0.08, 0.08, 1), 0)
  const low = applyDeadzone(0.3, 0.08, 1)
  const high = applyDeadzone(0.8, 0.08, 1)
  assert.ok(low > 0 && low < high && high <= 1)
  assert.ok(Math.abs(applyDeadzone(-0.5, 0.08, 1) + applyDeadzone(0.5, 0.08, 1)) < 1e-9)
  assert.ok(applyDeadzone(0.4, 0.08, 1.5) > applyDeadzone(0.4, 0.08, 0.8))
})

test('Gamepad · detectGamepad and readGamepadInput handle axes, inversion, and HOTAS throttle', () => {
  assert.equal(detectGamepad([]), null)
  assert.equal(readGamepadInput([]), null)

  const pad = {
    index: 0,
    id: 'Mock HOTAS X',
    connected: true,
    mapping: '',
    axes: [0.6, -0.5, 0.35, -0.6],
    buttons: [
      { pressed: true, value: 1 },
      { pressed: false, value: 0 },
      { pressed: true, value: 1 },
      { pressed: false, value: 0 },
    ],
  }
  const info = detectGamepad([pad])
  assert.equal(info?.id, 'Mock HOTAS X')
  assert.equal(info?.axesCount, 4)

  const normal = readGamepadInput([pad], { deadzone: 0.08, sensitivity: 1 })
  assert.ok(normal.roll > 0.3)
  assert.ok(normal.pitch < -0.2)
  assert.ok(normal.yaw > 0.1)
  assert.ok(Math.abs(normal.throttleAxis - 0.8) < 1e-6)
  assert.equal(normal.brake, 1)
  assert.equal(normal.gear, true)
  assert.equal(normal.flaps, false)

  const inverted = readGamepadInput([pad], {
    deadzone: 0.08,
    sensitivity: 1,
    invertPitch: true,
    invertYaw: true,
    invertThrottle: true,
  })
  assert.ok(inverted.pitch > 0.2)
  assert.ok(inverted.yaw < -0.1)
  assert.ok(Math.abs(inverted.throttleAxis - 0.2) < 1e-6)
})

test('pilotInput · supports custom keybinds, gamepad blending, and 4-arg compatibility', () => {
  const f = makeFlight({ throttle: 0.3 })
  const keys = new Map([['ArrowRight', 1]])
  // Legacy 4-arg call
  const legacy = pilotInput(f, keys, null, true)
  assert.equal(legacy.roll, 1)
  assert.equal(legacy.pitch, 0)

  // Custom keybinds
  const binds = normalizeKeybinds({ rollRight: 'KeyL', powerUp: 'KeyU' })
  assert.equal(binds.rollLeft, DEFAULT_KEYBINDS.rollLeft)
  const customKeys = new Map([
    ['KeyL', 1],
    ['KeyU', 1],
  ])
  const custom = pilotInput(f, customKeys, null, true, binds, null)
  assert.equal(custom.roll, 1)
  assert.equal(custom.power, 1)

  // Gamepad blending & HOTAS throttle seeking
  const gp = { roll: -0.4, pitch: 0.5, yaw: 0.2, throttleAxis: 0.8, brake: 0 }
  const blended = pilotInput(f, new Map(), null, true, DEFAULT_KEYBINDS, gp)
  assert.equal(blended.roll, -0.4)
  assert.equal(blended.pitch, 0.5)
  assert.equal(blended.yaw, 0.2)
  assert.ok(blended.power > 0.5)

  // Analog trigger LT (buttons[6]) steers rudder left without applying full brake.
  const triggerPad = {
    index: 0,
    id: 'Xbox Mock',
    connected: true,
    mapping: 'standard',
    axes: [0, 0],
    buttons: Array.from({ length: 10 }, (_, i) => ({
      pressed: false,
      value: i === 6 ? 1 : 0,
    })),
  }
  const trig = readGamepadInput([triggerPad], { deadzone: 0.08, sensitivity: 1 })
  assert.ok(trig.yaw < -0.9)
  assert.equal(trig.brake, 0)
})
