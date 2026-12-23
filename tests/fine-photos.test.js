import test from 'node:test'
import assert from 'node:assert/strict'
import { fineLevel } from '../src/world/fine-photos.js'
import { coverageLevels } from '../src/world/foliage-atlas.js'

test('Feinste Luftbilder nur nah am Boden und bei passender Geschwindigkeit', () => {
  const tile = { tex: {}, h: 200 }
  assert.equal(fineLevel(tile, 100, 40, 0), 0)
  assert.equal(fineLevel({ h: 200 }, 100, 40, 2), 0)
  assert.equal(fineLevel(tile, 100, 40, 2), 2)
  assert.equal(fineLevel(tile, 100, 40, 1), 1)
  assert.equal(fineLevel(tile, 100, 150, 2), 1)
  assert.equal(fineLevel(tile, 700, 150, 2), 0)
  assert.equal(fineLevel(tile, 5000, 40, 2), 0)
})

test('Zweige behalten in jeder Verkleinerung ihre Deckung', () => {
  const size = 64
  const data = new Uint8ClampedArray(size * size * 4)
  // Thin, irregular needles: plain averaging would erase most of them.
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const drawn = Math.sin(x * 1.9 + 3 * Math.sin(y * 0.31)) + Math.sin(y * 0.47 + x * 0.13) > 0.9
      data.set([120, 128, 128, drawn ? 255 : 0], 4 * (y * size + x))
    }
  const share = (level) => {
    let n = 0
    for (let i = 3; i < level.length; i += 4) if (level[i] >= 128) n++
    return (4 * n) / level.length
  }
  const levels = coverageLevels(data, size)
  assert.equal(levels.length, 7)
  for (const level of levels.slice(1, 4))
    assert.ok(Math.abs(share(level) - share(data)) < 0.14, `${share(level)} statt ${share(data)}`)
})
