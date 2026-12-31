import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CameraResponse, sampleView, historyWeight } from '../src/engine/camera-response.js'
import { CloudHistory } from '../src/engine/cloud-history.js'
import { worldMotion } from '../src/engine/temporal.js'
import { cameraMatrix, basis, dot } from '../src/engine/math.js'

const view = cameraMatrix(basis(2.82, 0.38, 1.14))
const u = { eye: [312, 2832, -1590], time: 3.01, pulse: 0, lens: [1.18, 0.61], view }
const prev = { ...u, eye: [310, 2833, -1591], time: 3, key: 'sun' }

test('Acht Teilpixelpositionen verschieben weder Bildmitte noch Tiefenebene', () => {
  for (const viewport of [
    [3840, 2160],
    [800, 640],
    [1580, 870],
  ]) {
    const point = [351, -194, 1092]
    const project = (m) => [0, 1, 2].map((i) => dot([m[i], m[3 + i], m[6 + i]], point))
    const centre = project(view)
    const dx = [],
      dy = []
    for (let phase = 0; phase < 8; phase++) {
      const m = sampleView(view, u.lens, viewport, phase)
      const p = project(m)
      assert.equal(p[2], centre[2])
      for (let i = 0; i < 2; i++) {
        const shift = ((p[i] - centre[i]) / u.lens[i] / p[2]) * viewport[i] * 0.5
        assert.ok(Math.abs(shift) < 0.5)
        ;(i === 0 ? dx : dy).push(shift)
      }
      assert.deepEqual(sampleView(view, u.lens, viewport, phase + 8), m)
    }
    for (const values of [dx, dy]) {
      assert.equal(new Set(values).size, 8)
      assert.ok(Math.abs(values.reduce((a, b) => a + b)) < 1e-10)
    }
  }
})
test('Zeitfilter verwirft Bilder nach Kamera-, Wetter- oder Zeitwechsel', () => {
  assert.ok(historyWeight(prev, u, 'sun') > 0.7)
  assert.equal(historyWeight(null, u, 'sun'), 0)
  assert.equal(historyWeight(prev, u, 'rain'), 0)
  for (const change of [
    { eye: [-850, 0, 1000] },
    { time: 2 },
    { time: 4 },
    { pulse: 0.93 },
    { lens: [0.54, 0.32] },
    { view: cameraMatrix(basis(2.82, 0.38, 2.1)) },
  ]) {
    assert.equal(historyWeight(prev, { ...u, ...change }, 'sun'), 0)
  }
})

function mockTemporalGl() {
  const tex = () => ({})
  return {
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    TEXTURE5: 0x84c5,
    TEXTURE10: 0x84ca,
    TEXTURE12: 0x84cc,
    FRAMEBUFFER: 0x8d40,
    COLOR_ATTACHMENT0: 0x8ce0,
    COLOR_ATTACHMENT1: 0x8ce1,
    RGBA: 0x1908,
    RGBA8: 0x8058,
    RGBA16F: 0x881a,
    RED: 0x1903,
    R32F: 0x822e,
    FLOAT: 0x1406,
    HALF_FLOAT: 0x140b,
    UNSIGNED_BYTE: 0x1401,
    LINEAR: 0x2601,
    NEAREST: 0x2600,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    CLAMP_TO_EDGE: 0x812f,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TRIANGLES: 0x0004,
    getExtension: () => null,
    createFramebuffer: () => ({}),
    createTexture: tex,
    bindFramebuffer() {},
    bindTexture() {},
    activeTexture() {},
    texImage2D() {},
    texParameteri() {},
    framebufferTexture2D() {},
    drawBuffers() {},
    drawArrays() {},
    viewport() {},
    generateMipmap() {},
    deleteTexture() {},
  }
}

test('CloudHistory kopiert die View-Matrix statt eine veränderbare Referenz zu halten', () => {
  const gl = mockTemporalGl()
  const filter = { use() {} }
  const history = new CloudHistory(gl, '', filter)
  const sharedView = new Float32Array(cameraMatrix(basis(0, 0, 0)))
  const u1 = {
    eye: new Float32Array([0, 1000, 0]),
    lens: new Float32Array([1, 0.5]),
    view: sharedView,
    windAxis: new Float32Array([1, 0]),
    windSpeed: 5,
    frontMotion: new Float32Array(4),
    time: 1,
    hdrSky: false,
  }
  history.accumulate(u1, 64, 36, 'rev')
  const saved = Array.from(history.previous.view)
  sharedView.set(cameraMatrix(basis(1.2, 0.3, 0.5)))
  assert.deepEqual(Array.from(history.previous.view), saved)
  assert.notDeepEqual(Array.from(history.previous.view), Array.from(sharedView))
})

test('CameraResponse kopiert View-Matrizen und behält meterKey über Auflösungswechsel', () => {
  const gl = mockTemporalGl()
  const resp = Object.create(CameraResponse.prototype)
  Object.assign(resp, {
    gl,
    hdr: false,
    index: 0,
    frame: {},
    moverFrame: {},
    textures: new Map(),
    places: new Map(),
    _nextPlaces: new Map(),
    _temporalU: {},
    _prevEye: [0, 0, 0],
    _prevLens: [0, 0],
    _savedView: new Float32Array(9),
    _prevView: new Float32Array(9),
    _prevPose: new Float32Array(9),
    _prevPos: new Float32Array(3),
    _prev: {
      view: new Float32Array(9),
      eye: [0, 0, 0],
      lens: [0, 0],
      time: 0,
      key: '',
      meterKey: '',
      pulse: 0,
      pose: null,
      pos: null,
    },
    _bound: { 4: null, 25: null, 26: null, 27: null, 28: null },
    _extent: [0, 0],
    _pixel: [0, 0],
    _now: { view: null, eye: null, pose: null, pos: null },
    _motionU: {},
    _extractU: { source: 26, landscape: 6, night: 0, pixel: [0, 0] },
    _spreadU: { pyramid: 27, wider: 28, level: 0, share: 0, first: 0, fast: 0 },
    _meterU: { pyramid: 27, priorMeter: 28, night: 0, resetMeter: 0, adapt: 0 },
    _devU: { source: 26, halo: 27, meterMap: 28, night: 0, casStrength: 0, anamorphic: 0 },
    temporal: { use() {} },
    extract: { use() {} },
    spread: { use() {} },
    meter: { use() {} },
    develop: { use() {} },
  })
  const sharedView = new Float32Array(cameraMatrix(basis(0, 0, 0)))
  const baseU = () => ({
    view: sharedView,
    eye: new Float32Array([10, 1000, 20]),
    lens: new Float32Array([1.1, 0.6]),
    viewport: new Float32Array([1280, 720]),
    frame: 1,
    time: 1.0,
    light: 1,
    night: 0,
    rain: 0,
    cover: 0,
    pulse: 0,
  })
  const u1 = baseU()
  resp.prepare(u1, 'rev/1280/720/1', 'rev/1')
  const frame1View = Array.from(resp.view)
  resp.present(u1, 1, {}, {}, null)
  // Mutating the caller's reusable view matrix must not corrupt stored history.
  sharedView.set(cameraMatrix(basis(1.4, 0.2, 0.4)))
  assert.equal(resp.previous.meterKey, 'rev/1')
  const motion = worldMotion({ view: sharedView, eye: u1.eye }, resp.previous)
  const isIdentity =
    Math.abs(motion.turn[0] - 1) < 1e-4 &&
    Math.abs(motion.turn[4] - 1) < 1e-4 &&
    Math.abs(motion.turn[8] - 1) < 1e-4
  assert.equal(isIdentity, false)
  assert.equal(historyWeight(resp.previous, { ...baseU(), time: 1.016 }, 'rev/1280/720/1'), 0)

  // Dynamic resolution change resets TAA key but preserves exposure meterKey.
  const u2 = { ...baseU(), time: 1.016 }
  sharedView.set(frame1View)
  resp.prepare(u2, 'rev/1088/612/1', 'rev/1')
  assert.equal(resp.weight, 0)
  assert.equal(resp.previous.meterKey, resp.meterKey)
  resp.present(u2, 1, {}, {}, null)
  assert.equal(resp._meterU.resetMeter, 0)
})
