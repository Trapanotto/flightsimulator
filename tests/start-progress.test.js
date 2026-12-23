import test from 'node:test'
import assert from 'node:assert/strict'
import { easeProgress, loadFraction } from '../src/ui/load-progress.js'
import { bladeCover } from '../src/aircraft/aircraft.js'
import { environmentUnit, surfaceUnit } from '../src/engine/environment.js'
import { foliageUnit } from '../src/world/foliage-atlas.js'
import { photoUnit } from '../src/world/photo-atlas.js'

test('Ladebalken läuft nie zurück und meldet 100 % erst am Schluss', () => {
  assert.equal(loadFraction(0, 0), 0)
  assert.ok(Math.abs(loadFraction(1, 1) - 1) < 1e-9)
  let shown = 0
  for (const target of [10, 30, 25, 60, 60, 99]) {
    for (let i = 0; i < 30; i++) {
      const next = easeProgress(shown, target, 1 / 60)
      assert.ok(next >= shown && next < 100, `${shown} → ${next}`)
      shown = next
    }
  }
})
test('Propellerscheibe deckt nur den Anteil der Blätter', () => {
  for (const blades of [2, 4, 5])
    for (let t = 0.16; t <= 1; t += 0.02) {
      const cover = bladeCover(t, 1.1, blades)
      assert.ok(cover >= 0 && cover <= 0.6)
    }
  assert.ok(bladeCover(1, 1.1, 5) < 1e-6)
  assert.ok(bladeCover(0.7, 1.1, 5) > bladeCover(0.7, 1.1, 2))
})
test('Umgebung, Oberflächen, Fotos und Laub nutzen eigene Textureinheiten', () => {
  assert.equal(new Set([environmentUnit, surfaceUnit, foliageUnit, photoUnit]).size, 4)
})
