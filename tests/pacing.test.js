import test from 'node:test'
import assert from 'node:assert/strict'
import { Pacer, handheld, renderScale } from '../src/engine/pacing.js'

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
  assert.ok(Math.abs(s * s * 390 * 844 - 0.92e6) < 2)
  assert.equal(
    handheld((q) => q === '(pointer: coarse)'),
    true,
  )
  assert.equal(
    handheld(() => true),
    false,
  )
})
