import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildNow } from '../src/aircraft/build.ts'
import { PART, PARTS, STRIDE } from '../src/aircraft/layout.ts'
import { aircraft } from '../src/aircraft/specs.ts'

const RHO = 1.225
const G = 9.81

for (const s of aircraft) {
  test(`${s.id}: performance is plausible`, () => {
    const weight = s.mass * G
    const q = 0.5 * RHO * s.cruise ** 2 * s.wingArea
    const cl = weight / q
    const drag = q * (s.cd0 + s.induced * cl * cl)
    const thrust = s.thrust * (1 - s.cruise / s.thrustZeroSpeed)
    assert.ok(thrust > drag, `cruise needs ${drag.toFixed(0)} N, has ${thrust.toFixed(0)} N`)
    const stall = Math.sqrt((2 * weight) / (RHO * s.wingArea * s.clMax))
    assert.ok(stall > 18 && stall < 55 && stall < s.cruise * 0.6)
    assert.ok(s.maxSpeed > s.cruise && s.maxSpeed < s.thrustZeroSpeed)
    // Induced drag factor from the aspect ratio with a realistic span efficiency.
    const efficiency = 1 / (Math.PI * (s.span ** 2 / s.wingArea) * s.induced)
    assert.ok(efficiency > 0.65 && efficiency < 0.95, `efficiency ${efficiency}`)
    assert.ok(s.maxG > 2 && s.rollRate > 0 && s.pitchRate > 0 && s.yawRate > 0)
  })

  for (const detail of [0.9, 1.7])
    test(`${s.id}: mesh at detail ${detail}`, () => {
      const m = buildNow(s.id, detail)
      const count = m.vertices.byteLength / STRIDE
      assert.ok(count <= (detail < 1 ? 12000 : 60000), `${count} vertices`)
      const f = new Float32Array(m.vertices)
      const n = new Int16Array(m.vertices)
      const tag = new Uint8Array(m.vertices)
      const lo = [9, 9, 99]
      const hi = [-9, -9, -99]
      let wheels = 0
      for (let i = 0; i < count; i++) {
        const l = Math.hypot(n[i * 12 + 6], n[i * 12 + 7], n[i * 12 + 8]) / 32767
        assert.ok(Math.abs(l - 1) < 0.001, `normal ${i} has length ${l}`)
        assert.ok(n[i * 12 + 9] > 0)
        assert.ok(tag[i * STRIDE + 21] < PARTS)
        for (let k = 0; k < 3; k++) {
          const v = f[i * 6 + k]
          assert.ok(Number.isFinite(v))
          lo[k] = Math.min(lo[k], v)
          hi[k] = Math.max(hi[k], v)
        }
        if (tag[i * STRIDE + 21] !== PART.blades) wheels = Math.min(wheels, f[i * 6 + 1])
      }
      assert.ok(Math.abs(hi[0] - lo[0] - s.span) < 0.35, `span ${hi[0] - lo[0]}`)
      assert.ok(Math.abs(hi[2] - lo[2] - s.length) < 0.45, `length ${hi[2] - lo[2]}`)
      assert.ok(Math.abs(wheels + s.gearHeight) < 0.03, `wheels at ${wheels}`)

      // Closed: every edge of the welded surface has as many neighbours in one direction as in the other.
      const weld = new Map<string, number>()
      const id = Array.from({ length: count }, (_, i) => {
        const key =
          [0, 1, 2].map((k) => Math.round(f[i * 6 + k] * 2e4)).join() + ',' + tag[i * STRIDE + 21]
        if (!weld.has(key)) weld.set(key, i)
        return weld.get(key)!
      })
      const edges = new Map<number, number>()
      let volume = 0
      for (let t = 0; t < m.indices.length; t += 3) {
        const v = [0, 1, 2].map((k) => id[m.indices[t + k]])
        if (v[0] === v[1] || v[1] === v[2] || v[2] === v[0]) continue
        const [a, b, c] = v.map((i) => [f[i * 6], f[i * 6 + 1], f[i * 6 + 2]])
        volume +=
          (a[0] * (b[1] * c[2] - b[2] * c[1]) +
            a[1] * (b[2] * c[0] - b[0] * c[2]) +
            a[2] * (b[0] * c[1] - b[1] * c[0])) /
          6
        for (let k = 0; k < 3; k++) {
          const p = v[k]
          const q = v[(k + 1) % 3]
          const key = Math.min(p, q) * 65536 + Math.max(p, q)
          edges.set(key, (edges.get(key) ?? 0) + (p < q ? 1 : -1))
        }
      }
      const open = [...edges].filter(([, v]) => v !== 0)
      const where = open.slice(0, 4).map(([k]) => {
        const i = Math.floor(k / 65536)
        return [f[i * 6], f[i * 6 + 1], f[i * 6 + 2]].map((v) => v.toFixed(3)).join(' ')
      })
      assert.equal(open.length, 0, `open edges near ${where.join(' | ')}`)
      assert.ok(volume > 0)

      const moving: number[] = [PART.aileronL, PART.aileronR, PART.elevator, PART.rudder]
      if (s.id !== 'aero') moving.push(PART.flapL, PART.flapR)
      if (s.retractable) moving.push(PART.gearN, PART.gearL, PART.gearR)
      for (const p of moving) assert.ok(m.hinges[p], `hinge ${p}`)
      assert.ok(
        m.glazing[0] >= 0 && m.glazing[1] > 0 && m.glazing[0] + m.glazing[1] <= m.indices.length,
      )
    })
}
