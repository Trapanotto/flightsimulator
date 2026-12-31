import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CameraState, Ground } from '../src/core/contracts.ts'
import { quatFromEuler, rotate } from '../src/core/math.ts'
import type { Vec3 } from '../src/core/math.ts'
import { Cameras } from '../src/flight/cameras.ts'
import { Flight } from '../src/flight/flight.ts'
import { Input, ramp, shape } from '../src/flight/input.ts'
import type { Action } from '../src/flight/input.ts'

// The few browser pieces Input touches.
const pads: unknown[] = []
const win = new EventTarget()
const add = win.addEventListener.bind(win)
Object.assign(globalThis, {
  addEventListener: add,
  removeEventListener: win.removeEventListener.bind(win),
  document: Object.assign(new EventTarget(), { hidden: false }),
  screen: { orientation: { angle: 0 } },
})
Object.defineProperty(globalThis, 'navigator', {
  value: { getGamepads: () => pads },
  configurable: true,
})
const fire = (type: string, o: object = {}, on: EventTarget = win) => {
  const e = new Event(type, { cancelable: true })
  for (const [k, v] of Object.entries(o)) Object.defineProperty(e, k, { value: v })
  on.dispatchEvent(e)
  return e
}
const ground: Ground = { heightAt: () => 0, waterAt: () => false, levelAt: () => 13 }
const spec = {
  id: 'trainer',
  name: '',
  mass: 1100,
  wingArea: 16.2,
  span: 11,
  length: 8.3,
  thrust: 3200,
  thrustZeroSpeed: 95,
  clMax: 1.6,
  clAlpha: 5,
  cd0: 0.029,
  induced: 0.055,
  rollRate: 1.2,
  pitchRate: 0.7,
  yawRate: 0.4,
  maxG: 3.8,
  cruise: 56,
  maxSpeed: 67,
  gearHeight: 1.3,
  retractable: false,
  propeller: true,
  eye: [0, 0.8, 0] as Vec3,
  chase: 16,
} as const
const flight = new Flight(spec, ground)
flight.reset({ x: 0, z: 0, alt: 1000, heading: 0, speed: 56 })
const setup = () => {
  const target = new EventTarget() as HTMLElement
  const input = new Input(target)
  const actions: Action[] = []
  input.onAction = (a) => actions.push(a)
  const run = (seconds: number) => {
    for (let i = 0; i < seconds * 60; i++) input.update(1 / 60, flight.state)
  }
  run(0.05)
  return { input, actions, run, target }
}

test('keys ramp the stick, centre on release and on blur', () => {
  const { input, run } = setup()
  const e = fire('keydown', { code: 'ArrowDown', key: 'ArrowDown' })
  assert.ok(e.defaultPrevented)
  run(0.1)
  assert.ok(input.control.pitch > 0.1 && input.control.pitch < 0.5)
  run(2)
  assert.equal(input.control.pitch, 1)
  fire('keyup', { code: 'ArrowDown' })
  run(0.3)
  assert.equal(input.control.pitch, 0)
  fire('keydown', { code: 'KeyD', key: 'd' })
  fire('keydown', { code: 'ShiftLeft', key: 'Shift' })
  run(1)
  assert.ok(input.control.roll > 0.8 && input.control.throttle > 0.5)
  fire('blur')
  run(0.5)
  assert.equal(input.control.roll, 0)
  input.dispose()
  assert.ok(!fire('keydown', { code: 'KeyD', key: 'd' }).defaultPrevented)
  run(1)
  assert.equal(input.control.roll, 0)
})

test('browser shortcuts, text fields and focused buttons keep their keys', () => {
  const { input, actions, run } = setup()
  assert.ok(!fire('keydown', { code: 'KeyS', key: 's', ctrlKey: true }).defaultPrevented)
  assert.ok(
    !fire('keydown', { code: 'Space', key: ' ', target: { tagName: 'BUTTON' } }).defaultPrevented,
  )
  fire('keydown', { code: 'KeyC', key: 'c', target: { tagName: 'INPUT', type: 'text' } })
  run(0.5)
  assert.ok(!input.control.pitch && !input.control.brake)
  assert.deepEqual(actions, [])
  input.enabled = false
  fire('keydown', { code: 'KeyC', key: 'c' })
  fire('keydown', { code: 'Escape', key: 'Escape' })
  assert.deepEqual(actions, ['pause'])
  input.dispose()
})

test('menus keep the arrow keys while no flight is running', () => {
  const input = new Input(new EventTarget() as HTMLElement)
  assert.ok(!fire('keydown', { code: 'ArrowDown', key: 'ArrowDown' }).defaultPrevented)
  input.dispose()
})

test('actions toggle gear and cycle flaps once per press', () => {
  const { input, actions } = setup()
  input.reset(0.4)
  input.update(0.01, flight.state)
  assert.equal(input.control.gear, false)
  fire('keydown', { code: 'KeyG', key: 'g' })
  fire('keydown', { code: 'KeyG', key: 'g', repeat: true })
  assert.equal(input.control.gear, true)
  const seen = [0, 0, 0].map(() => (fire('keydown', { code: 'KeyF', key: 'f' }), input.control.flaps))
  assert.deepEqual(seen, [0.5, 1, 0])
  assert.deepEqual(actions, ['gear', 'flaps', 'flaps', 'flaps'])
  input.update(0.01, flight.state)
  assert.equal(input.control.gear, true, 'manual choice wins over the automatic')
  input.dispose()
})

test('touch stick: down raises the nose, released is neutral', () => {
  const { input, run } = setup()
  input.setTouchStick(1, 1, true)
  run(0.1)
  assert.ok(input.control.roll === 1 && input.control.pitch === 1)
  input.setTouchStick(0.02, -0.03, true)
  run(0.1)
  assert.ok(!input.control.roll && !input.control.pitch)
  input.setTouchStick(1, 1, false)
  run(0.1)
  assert.ok(!input.control.roll && !input.control.pitch)
  input.dispose()
})

test('gamepad: dead zone, look, triggers and edge-triggered buttons', () => {
  const { input, actions, run } = setup()
  const buttons = Array.from({ length: 17 }, () => ({ value: 0 }))
  pads.push(null, { connected: true, mapping: 'standard', axes: [0.05, 1, 1, 0], buttons })
  fire('gamepadconnected')
  buttons[7].value = 1
  buttons[3].value = 1
  run(1)
  assert.ok(!input.control.roll && input.control.pitch === 1)
  assert.ok(input.control.throttle > 0.4 && input.look[0] > 1)
  assert.deepEqual(actions, ['camera'])
  // The brake held while a panel opens does not press its button; a fresh press does.
  buttons[0].value = 1
  run(0.1)
  input.enabled = false
  input.poll()
  assert.deepEqual(actions, ['camera'])
  buttons[0].value = 0
  input.poll()
  buttons[0].value = buttons[15].value = 1
  input.poll()
  assert.deepEqual(actions, ['camera', 'confirm', 'next'])
  pads.length = 0
  input.dispose()
})

test('shape and ramp are monotonic and bounded', () => {
  assert.equal(shape(0.09), 0)
  assert.equal(shape(1), 1)
  assert.equal(shape(-1), -1)
  let last = -1
  for (let v = -1; v <= 1; v += 0.01) assert.ok(shape(v) >= last - 1e-12 && ((last = shape(v)), true))
  assert.equal(ramp(0.99, 1, 1), 1)
  assert.ok(ramp(-0.5, 1, 0.05) > -0.5)
})

test('cameras keep the aircraft in view, above ground and free of jitter', () => {
  const cameras = new Cameras()
  const out: CameraState = { pos: [0, 0, 0], rot: [0, 0, 0, 1], fovY: 1, near: 1 }
  const f = new Flight(spec, ground)
  f.reset({ x: 0, z: 0, alt: 1000, heading: 0, speed: 56 })
  const control = { pitch: 0, roll: 0, yaw: 0, throttle: 0.6, brake: false, gear: true, flaps: 0 }
  const seen = (): Vec3 => {
    const { pos } = f.state
    const q = out.rot
    return rotate(
      [0, 0, 0],
      [-q[0], -q[1], -q[2], q[3]],
      [pos[0] - out.pos[0], pos[1] - out.pos[1], pos[2] - out.pos[2]],
    )
  }
  for (const mode of ['chase', 'orbit'] as const) {
    cameras.mode = mode
    cameras.snap()
    let last: Vec3 | null = null
    for (let i = 0; i < 900; i++) {
      control.roll = Math.sin(i / 80)
      control.pitch = Math.sin(i / 60) * 0.5
      const dt = 1 / 90 + (i % 5) * 0.003
      f.step(dt, control)
      cameras.update(dt, f.state, spec, ground, [0, 0], out)
      const p = seen()
      assert.ok(p[2] < -8 && Math.hypot(p[0], p[1]) < -p[2] * 0.4, `${mode} ${p}`)
      if (last) assert.ok(Math.hypot(p[0] - last[0], p[1] - last[1]) < 0.25, `${mode} jump at ${i}`)
      last = p
    }
  }
  // Tail towards a cliff: the camera stays outside the ground.
  cameras.mode = 'chase'
  const cliff: Ground = { ...ground, heightAt: (_x, z) => (z > 8 ? 1040 : 990) }
  f.reset({ x: 0, z: 0, alt: 1200, heading: 0, speed: 56 })
  f.state.pos[1] = 1000
  for (let i = 0; i < 30; i++) {
    cameras.update(1 / 60, f.state, spec, cliff, [0, 0], out)
    assert.ok(out.pos[1] >= cliff.heightAt(out.pos[0], out.pos[2]) + 2.4)
  }
  assert.ok([...out.pos, ...out.rot, out.fovY].every(Number.isFinite))
})

test('portrait widens the vertical field of view, menu glide stays above ground', () => {
  const cameras = new Cameras()
  const out: CameraState = { pos: [0, 0, 0], rot: [0, 0, 0, 1], fovY: 1, near: 1 }
  cameras.aspect = 16 / 9
  cameras.menu(0.016, 0, 0, 0, 100, 1, { ...ground, heightAt: () => 500 }, out)
  assert.ok(out.pos[1] >= 640)
  const wide = out.fovY
  cameras.aspect = 0.46
  cameras.menu(0.016, 0, 0, 0, 100, 1, ground, out)
  assert.ok(out.fovY > wide * 1.15 && out.fovY < 1.6)
  const q = quatFromEuler([0, 0, 0, 1], 1, 0, 0)
  assert.ok(
    Math.abs(q[0] * out.rot[0] + q[1] * out.rot[1] + q[2] * out.rot[2] + q[3] * out.rot[3]) > 0.99,
  )
})
