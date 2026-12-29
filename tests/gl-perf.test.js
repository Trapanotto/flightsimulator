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
