import test from 'node:test'
import assert from 'node:assert/strict'
import { Pacer, handheld, lowMemoryDevice, renderScale, weakGraphics } from '../src/engine/pacing.js'

const run = (pacer, seconds, frameTime) => {
  for (let t = 0; t < seconds * 1000;) {
    const ms = frameTime(pacer.scale)
    pacer.frame(ms)
    t += ms
  }
}
test('Auflösung sinkt, bis ein überlastetes Gerät flüssig läuft', () => {
  const p = new Pacer()
  run(p, 20, (s) => 4 + 36 * s * s)
  assert.ok(p.scale < 0.85 && p.scale >= 0.55, String(p.scale))
  assert.ok(4 + 36 * p.scale ** 2 <= 1000 / 38)
  const settled = p.scale
  run(p, 20, (s) => 4 + 36 * s * s)
  assert.equal(p.scale, settled)
})
test('Ohne Nutzen bleibt das Bild scharf', () => {
  const p = new Pacer()
  run(p, 30, () => 45)
  assert.equal(p.scale, 1)
})
test('Pausen und schnelle Geräte ändern nichts', () => {
  const p = new Pacer()
  run(p, 10, () => 16.7)
  for (let i = 0; i < 200; i++) p.frame(900)
  assert.equal(p.scale, 1)
})
test('Pixelzahl am Desktop wie bisher, am Telefon nach Fläche begrenzt', () => {
  assert.equal(renderScale({ width: 2560, height: 1440, density: 1, quality: 1 }), 2240 / 2560)
  const phone = { width: 390, height: 844, density: 3, quality: 0, mobile: true }
  const s = renderScale(phone)
  assert.ok(Math.abs(s * s * 390 * 844 - 0.64e6) < 2)
  assert.equal(
    handheld((q) => q === '(pointer: coarse)'),
    true,
  )
  assert.equal(
    handheld(() => true),
    false,
  )
})
test('Hilft eine tiefere Auflösung nicht, meldet der Regler eine zu hohe Stufe', () => {
  const p = new Pacer()
  run(p, 30, () => 45)
  assert.equal(p.exhausted, true)
  p.reset()
  assert.equal(p.exhausted, false)
  run(p, 30, (s) => 4 + 36 * s * s)
  assert.equal(p.exhausted, false)
  p.reset()
  run(p, 30, (s) => 60 * s * s + 25)
  assert.equal(p.exhausted, true)
})
test('Schwache Grafik wird am Namen erkannt', () => {
  for (const name of [
    'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (Intel, Mesa Intel(R) Graphics (RPL-P), OpenGL 4.6)',
    'Mesa Intel(R) Graphics (RPL-P)',
    'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'Adreno (TM) 650',
    'Mali-G78',
    'GeForce MX250',
    'Samsung Xclipse 920',
    'Immortalis-G715',
    'Google SwiftShader',
    'Mesa VirGL',
    'VMware SVGA 3D',
    'NVIDIA Tegra X1',
  ])
    assert.equal(weakGraphics(name), true, name)
  for (const name of [
    'ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)',
    'Apple M2',
    'WebKit WebGL',
  ])
    assert.equal(weakGraphics(name), false, name)
})

test('VSync-Plateau bei 33.3 ms testet einen tieferen Schritt statt sofort aufzugeben', () => {
  const p = new Pacer()
  // First 45 frames at 33.3 ms trigger a trial to 0.85.
  for (let i = 0; i < 45; i++) p.frame(33.3)
  assert.ok(Math.abs(p.scale - 0.85) < 1e-6)
  // Still VSync-quantized at 33.3 ms -> deeper probe (0.72) before giving up.
  for (let i = 0; i < 45; i++) p.frame(33.3)
  assert.ok(p.scale < 0.75, `expected deeper probe, got ${p.scale}`)
  assert.equal(p.exhausted, false)
})

test('lowMemoryDevice erkennt Geräte mit wenig RAM oder wenigen CPU-Kernen', () => {
  assert.equal(lowMemoryDevice({ deviceMemory: 4, hardwareConcurrency: 8 }), true)
  assert.equal(lowMemoryDevice({ deviceMemory: 8, hardwareConcurrency: 4 }), true)
  assert.equal(lowMemoryDevice({ deviceMemory: 8, hardwareConcurrency: 8 }), false)
  assert.equal(lowMemoryDevice(null), false)
})
