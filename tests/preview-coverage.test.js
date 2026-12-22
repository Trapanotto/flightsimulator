import test from 'node:test'
import assert from 'node:assert/strict'
import { previewCoverage } from '../src/flight/preview-coverage.js'

const tile = (props = {}) => ({ gpu: {}, tex: {}, drawn: 120, photoTime: 240, ...props })
const state = (roots, drawList = roots, missingImages = 0) => ({ roots, drawList, missingImages })

test('Vorschau wartet auch bei vollständigen Basiskacheln auf die sichtbaren Details', () => {
  const first = tile(),
    last = tile({ tex: null })
  const root = tile({ children: [first, last] })
  const world = state([root], [first, last], 1)
  const loading = previewCoverage(world, 14, 1500)
  assert.equal(loading.images, 2)
  assert.equal(loading.textured, 1)
  assert.equal(loading.ready, false)
  last.tex = {}
  world.missingImages = 0
  assert.equal(previewCoverage(world, 14, 699).ready, false)
  assert.equal(previewCoverage(world, 14, 700).ready, true)
})

test('Ein ungeladener Nachbar darf den Wechsel zur feineren Stufe nicht verdecken', () => {
  const a = tile(),
    b = tile({ gpu: null, tex: null, shadowOnly: true })
  const root = tile({ children: [a, b] })
  const world = state([root])
  assert.equal(previewCoverage(world, 13, 1000).ready, false)
  b.gpu = {}
  world.drawList = [a]
  assert.equal(previewCoverage(world, 13, 1000).ready, true)
  world.roots.push(tile({ shadowOnly: true, tex: null, gpu: null }))
  assert.equal(previewCoverage(world, 13, 1000).ready, true)
})

test('Leere Welt, grobe Höhe und noch nicht gezeichnete Luftbilder halten die Vorschau zurück', () => {
  assert.equal(previewCoverage(state([]), 0, 1300).ready, false)
  const t = tile(),
    world = state([t])
  assert.equal(previewCoverage(world, 9, 1300).ready, false)
  t.drawn = undefined
  assert.equal(previewCoverage(world, 12, 1300).ready, false)
  t.drawn = 1000
  assert.equal(previewCoverage(world, 12, 1300).ready, false)
  assert.equal(previewCoverage(world, 12, 1500).ready, true)
})
