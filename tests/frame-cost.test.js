import test from 'node:test'
import assert from 'node:assert/strict'
import { program, unchanged } from '../src/engine/gl.js'
import { bearingDeltaDeg } from '../src/ui/hud.js'
import { wakeVertices } from '../src/world/airspace.js'
import { Wake } from '../src/world/traffic.js'
import { Shape } from '../src/aircraft/aircraft.js'
import { fleet } from '../src/flight/data.js'
import { basis } from '../src/engine/math.js'

test('Unveränderte Shaderwerte werden erkannt, auch bei wiederverwendeten Feldern', () => {
  const slot = [null, 0, undefined]
  assert.equal(unchanged(slot, 0), false)
  assert.equal(unchanged(slot, 0), true)
  const v = [1, 2, 3]
  assert.equal(unchanged(slot, v), false)
  assert.equal(unchanged(slot, new Float32Array(v)), true)
  v[1] = 5
  assert.equal(unchanged(slot, v), false)
  assert.equal(unchanged(slot, v), true)
  assert.equal(unchanged(slot, [1, 5]), false)
  assert.equal(unchanged(slot, 1), false)
})
test('Kondensstreifen behalten Anfang und Reihenfolge mit weniger Punkten', () => {
  const spec = fleet.find((a) => a.id === 'liner')
  const wake = new Wake(spec, 3)
  wake.seedPath([0, 10000, 0], basis(0.4), 220, 500, 1, 100)
  const data = wakeVertices(wake)
  const samples = data.length / 20 / wake.ports.length
  assert.equal(samples % 1, 0)
  assert.ok(samples > 100 && samples < wake.samples.length / 2)
  const times = []
  for (let i = 0; i < samples; i++) times.push(data[i * 20 + 6])
  assert.ok(times.every((t, i) => !i || t > times[i - 1]))
  assert.equal(times.at(-1), Math.fround(wake.samples.at(-1).t))
  assert.equal(wakeVertices({ ports: [0], samples: [] }).length, 0)
})
test('Vereinfachte Körper sparen Dreiecke und behalten ihren Umriss', () => {
  const s = new Shape()
  s.oval([0, 0, 0], [4, 2, 9], [1, 1, 1, 1], 60)
  const far = s.simplified(0.8)
  assert.ok(far.i.length < s.i.length / 2.5)
  assert.ok(far.i.every((i) => i < far.v.length / 12))
  const reach = (shape, k) => {
    let max = 0
    for (let i = k; i < shape.v.length; i += 12) max = Math.max(max, Math.abs(shape.v[i]))
    return max
  }
  for (const k of [0, 1, 2]) assert.ok(reach(s, k) - reach(far, k) < 0.8)
})
test('Unterbrüche im Kondensstreifen bleiben an derselben Stelle', () => {
  const samples = Array.from({ length: 200 }, (_, n) => ({
    n,
    t: n,
    strength: n > 50 && n < 54 ? 0 : 1,
    points: [[n, 0, 0]],
  }))
  const data = wakeVertices({ ports: [0], samples })
  const kept = new Map()
  for (let i = 0; i < data.length; i += 20) kept.set(data[i + 6], data[i + 8])
  for (const [t, strength] of [
    [50, 1],
    [51, 0],
    [53, 0],
    [54, 1],
  ])
    assert.equal(kept.get(t), strength, String(t))
})

test('program.use überspringt redundante useProgram-Aufrufe für dasselbe Programm', () => {
  let id = 0
  const calls = []
  const gl = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    LINK_STATUS: 3,
    ACTIVE_UNIFORMS: 4,
    FLOAT: 5,
    createProgram: () => ({ id: ++id }),
    createShader: () => ({}),
    shaderSource() {},
    compileShader() {},
    attachShader() {},
    deleteShader() {},
    linkProgram() {},
    getProgramParameter: (_p, pname) => (pname === 3 ? true : 0),
    getShaderInfoLog: () => '',
    getProgramInfoLog: () => '',
    useProgram: (p) => calls.push(p.id),
  }
  const a = program(gl, '', '')
  const b = program(gl, '', '')
  a.use({})
  a.use({})
  b.use({})
  b.use({})
  a.use({})
  assert.deepEqual(calls, [1, 2, 1])
})

test('bearingDeltaDeg berechnet den kürzesten Winkel über die 0°/360°-Grenze', () => {
  assert.equal(bearingDeltaDeg(10, 350), 20)
  assert.equal(bearingDeltaDeg(350, 10), -20)
  assert.equal(bearingDeltaDeg(180, 0), 180)
  assert.equal(bearingDeltaDeg(90, 90), 0)
  assert.equal(bearingDeltaDeg(0, 90), -90)
})
