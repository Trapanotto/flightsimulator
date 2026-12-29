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
  } finally {
    globalThis.innerWidth = prevW
    globalThis.innerHeight = prevH
  }
})
