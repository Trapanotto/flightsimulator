import assert from 'node:assert/strict'
import test from 'node:test'
import { anisotropyInfo, setAnisotropyCap } from '../src/engine/gl.js'

function mockGl(maxAniso = 16) {
  const ext = { MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff, TEXTURE_MAX_ANISOTROPY_EXT: 0x84fe }
  return {
    getExtension: (name) => (name === 'EXT_texture_filter_anisotropic' ? ext : null),
    getParameter: (pname) => (pname === ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT ? maxAniso : 0),
  }
}

test('anisotropyInfo defaults to hardware limit up to 16 and honors setAnisotropyCap', () => {
  const gl = mockGl(16)
  assert.equal(anisotropyInfo(gl).level, 16)
  setAnisotropyCap(gl, 4)
  assert.equal(anisotropyInfo(gl).level, 4)
  setAnisotropyCap(gl, 16)
  assert.equal(anisotropyInfo(gl).level, 16)
})

test('anisotropyInfo clamps to hardware maximum and handles missing extension', () => {
  const glLow = mockGl(2)
  setAnisotropyCap(glLow, 4)
  assert.equal(anisotropyInfo(glLow).level, 2)

  const glNone = { getExtension: () => null, getParameter: () => 0 }
  assert.equal(anisotropyInfo(glNone), null)
})

test('Instruments.due throttles unchanged frames without allocating scene strings', async () => {
  const prevW = globalThis.innerWidth
  const prevH = globalThis.innerHeight
  globalThis.innerWidth = 390
  globalThis.innerHeight = 844
  try {
    const { Instruments } = await import('../src/ui/hud.js')
    const hud = new Instruments({ getContext: () => ({}) })
    const app = {
      state: 'flight',
      hud: true,
      view: 0,
      showMap: false,
      walk: null,
      drag: null,
      fps: 60,
      settings: { quality: 0, hudMode: 'full' },
    }
    assert.equal(hud.due(app, 100), true)
    assert.equal(hud.due(app, 120), false)
    assert.equal(hud.due(app, 160), true)
    app.settings.hudMode = 'compact'
    assert.equal(hud.due(app, 165), true)
    // Hoch (quality: 1) also caps unchanged HUD repaints at 30 Hz (33 ms)
    app.settings.quality = 1
    assert.equal(hud.due(app, 200), true)
    assert.equal(hud.due(app, 220), false)
    assert.equal(hud.due(app, 235), true)
    // Active drag bypasses throttle immediately
    app.drag = { dx: 1, dy: 0 }
    assert.equal(hud.due(app, 240), true)
  } finally {
    globalThis.innerWidth = prevW
    globalThis.innerHeight = prevH
  }
})

test('syncShadowCache skips redundant FBO redraws when aircraft and sun are unchanged', async () => {
  const { syncShadowCache } = await import('../src/aircraft/aircraft.js')
  const cache = { id: null, v: new Float64Array(22) }
  const makeOri = (rx = 1) => ({ r: [rx, 0, 0], u: [0, 1, 0], f: [0, 0, 1] })
  const light = [0.4, 0.8, 0.44]
  const flight = {
    gearPos: 1,
    hatch: 0,
    spin: 0,
    wreck: null,
    systems: {
      compression: 0.1,
      flapPosition: 0,
      roll: 0,
      pitch: 0,
      yaw: 0,
      fleet: { deployment: 0, extension: 0 },
    },
  }

  // First frame always renders
  assert.equal(syncShadowCache(cache, 'c172', makeOri(), light, flight), false)
  // Exact repeat skips FBO
  assert.equal(syncShadowCache(cache, 'c172', makeOri(), light, flight), true)
  // Sub-tolerance jitter skips FBO
  assert.equal(syncShadowCache(cache, 'c172', makeOri(1.001), [0.401, 0.8, 0.44], flight), true)

  // Orientation change > 0.002 forces re-render
  assert.equal(syncShadowCache(cache, 'c172', makeOri(0.99), light, flight), false)
  assert.equal(syncShadowCache(cache, 'c172', makeOri(0.99), light, flight), true)

  // Aircraft switch invalidates cache
  assert.equal(syncShadowCache(cache, 'tbm', makeOri(0.99), light, flight), false)

  // Gear crossing the 0.04 draw threshold forces re-render
  flight.gearPos = 0.041
  assert.equal(syncShadowCache(cache, 'tbm', makeOri(0.99), light, flight), false)
  flight.gearPos = 0.039
  assert.equal(syncShadowCache(cache, 'tbm', makeOri(0.99), light, flight), false)
  assert.equal(syncShadowCache(cache, 'tbm', makeOri(0.99), light, flight), true)

  // Flap / hatch change forces re-render
  flight.hatch = 0.5
  assert.equal(syncShadowCache(cache, 'tbm', makeOri(0.99), light, flight), false)
  flight.systems.flapPosition = 0.25
  assert.equal(syncShadowCache(cache, 'tbm', makeOri(0.99), light, flight), false)

  // Helicopter tail-rotor spin invalidates cache
  assert.equal(syncShadowCache(cache, 'heli', makeOri(0.99), light, flight), false)
  flight.spin = 0.1
  assert.equal(syncShadowCache(cache, 'heli', makeOri(0.99), light, flight), false)

  // Wreck always forces re-render and clears cache.id
  flight.wreck = { hit: { severity: 1 } }
  assert.equal(syncShadowCache(cache, 'heli', makeOri(0.99), light, flight), false)
  assert.equal(cache.id, null)
})

test('program.use reads only active uniforms and skips unchanged uploads', async () => {
  const { program } = await import('../src/engine/gl.js')
  const prog = {}
  const active = [
    { name: 'alpha', type: 0x1406 },
    { name: 'tint', type: 0x8b51 },
  ]
  const uploads = []
  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    LINK_STATUS: 0x8b82,
    ACTIVE_UNIFORMS: 0x8b86,
    FLOAT: 0x1406,
    FLOAT_VEC2: 0x8b50,
    FLOAT_VEC3: 0x8b51,
    FLOAT_VEC4: 0x8b52,
    FLOAT_MAT3: 0x8b5b,
    createProgram: () => prog,
    createShader: () => ({}),
    shaderSource() {},
    compileShader() {},
    attachShader() {},
    deleteShader() {},
    linkProgram() {},
    getProgramParameter: (_, pname) => (pname === 0x8b82 ? true : active.length),
    getShaderInfoLog: () => '',
    getProgramInfoLog: () => '',
    getActiveUniform: (_, i) => active[i],
    getUniformLocation: (_, name) => name,
    useProgram() {},
    uniform1f: (loc, v) => uploads.push([loc, v]),
    uniform3fv: (loc, v) => uploads.push([loc, Array.from(v)]),
  }
  const sh = program(gl, '', '')
  const raw = { alpha: 1.5, tint: new Float32Array([1, 2, 3]) }
  for (let i = 0; i < 78; i++) raw['unused_' + i] = i
  const reads = []
  const bag = new Proxy(raw, {
    get(target, prop) {
      reads.push(prop)
      return target[prop]
    },
  })
  sh.use(bag)
  assert.deepEqual(reads, ['alpha', 'tint'])
  assert.deepEqual(uploads, [
    ['alpha', 1.5],
    ['tint', [1, 2, 3]],
  ])
  uploads.length = 0
  reads.length = 0
  sh.use(bag)
  assert.deepEqual(reads, ['alpha', 'tint'])
  assert.equal(uploads.length, 0)
})
