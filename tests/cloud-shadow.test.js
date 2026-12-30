import test from 'node:test'
import assert from 'node:assert/strict'
import { CloudShadow } from '../src/engine/cloud-shadow.js'

function mockShadow() {
  const calls = []
  let texSeq = 0
  const gl = {
    TEXTURE0: 0,
    TEXTURE_2D: 1,
    RGBA8: 2,
    RGBA: 3,
    UNSIGNED_BYTE: 4,
    TEXTURE_MIN_FILTER: 5,
    TEXTURE_WRAP_S: 6,
    TEXTURE_WRAP_T: 7,
    LINEAR: 8,
    CLAMP_TO_EDGE: 9,
    FRAMEBUFFER: 10,
    COLOR_ATTACHMENT0: 11,
    DEPTH_TEST: 12,
    SCISSOR_TEST: 13,
    TRIANGLES: 14,
    activeTexture() {},
    bindTexture(t, tex) {
      calls.push(['bindTexture', tex])
    },
    texImage2D() {},
    texParameteri() {},
    bindVertexArray() {},
    bindFramebuffer() {},
    framebufferTexture2D(t, a, tt, tex) {
      calls.push(['attach', tex])
    },
    disable(cap) {
      if (cap === this.SCISSOR_TEST) calls.push(['scissorOff'])
    },
    enable(cap) {
      if (cap === this.SCISSOR_TEST) calls.push(['scissorOn'])
    },
    viewport() {},
    scissor(x, y, w, h) {
      calls.push(['scissor', x, y, w, h])
    },
    drawArrays() {
      calls.push(['draw'])
    },
    createTexture() {
      return { id: ++texSeq }
    },
    createFramebuffer() {
      return { fbo: true }
    },
  }
  const cs = Object.create(CloudShadow.prototype)
  cs.gl = gl
  cs.cast = {
    used: [],
    use(u) {
      this.used.push({ shadowSteps: u.shadowSteps, plane: [...u.shadowPlane] })
    },
  }
  cs.fbo = gl.createFramebuffer()
  cs.maps = [gl.createTexture(), gl.createTexture()]
  cs.front = 0
  cs.size = 0
  cs.job = null
  cs.plane = null
  cs.stamp = -Infinity
  cs.key = ''
  cs.advance = 0
  cs._castU = {}
  cs._zeroPlane = new Float32Array(4)
  cs._plane = new Float32Array(4)
  cs._jobPlane = new Float32Array(4)
  cs._columnWind = new Float32Array(2)
  return { cs, calls }
}

const makeU = (time, x = 0, z = 0) => ({
  cover: 0.6,
  night: 0,
  frontMotion: [0, 0, 0, 0],
  windSpeed: 5,
  windAxis: [1, 0],
  time,
  eye: [x, 1000, z],
})

test('CloudShadow renders full frame immediately on cold start and revision change', () => {
  const { cs, calls } = mockShadow()
  const u0 = makeU(10)
  cs.update(u0, 1, 'rev1')
  assert.equal(cs.size, 256)
  assert.equal(cs.job, null)
  assert.equal(calls.filter((c) => c[0] === 'draw').length, 1)
  assert.equal(calls.filter((c) => c[0] === 'scissorOn').length, 0)
  assert.equal(cs.cast.used[0].shadowSteps, 3)

  calls.length = 0
  cs.update(makeU(10.1), 1, 'rev2')
  assert.equal(cs.job, null)
  assert.equal(calls.filter((c) => c[0] === 'draw').length, 1)
  assert.equal(calls.filter((c) => c[0] === 'scissorOn').length, 0)
})

test('CloudShadow time-slices steady-state refresh across 4 ping-pong scissor strips', () => {
  const { cs, calls } = mockShadow()
  cs.update(makeU(10), 1, 'rev1')
  const front0 = cs.front
  calls.length = 0

  // Trigger steady-state refresh after >1.0s
  for (let i = 0; i < 4; i++) {
    cs.update(makeU(11.2 + i * 0.016), 1, 'rev1')
    if (i < 3) assert.equal(cs.front, front0, 'must not flip front mid-job')
  }
  assert.equal(cs.front, front0 ^ 1, 'must swap front atomically on 4th strip')
  assert.equal(cs.job, null)
  const strips = calls.filter((c) => c[0] === 'scissor')
  assert.deepEqual(strips, [
    ['scissor', 0, 0, 256, 64],
    ['scissor', 0, 64, 256, 64],
    ['scissor', 0, 128, 256, 64],
    ['scissor', 0, 192, 256, 64],
  ])
  const targets = calls.filter((c) => c[0] === 'attach')
  assert.ok(targets.every((t) => t[1] === cs.maps[front0 ^ 1]))
})
