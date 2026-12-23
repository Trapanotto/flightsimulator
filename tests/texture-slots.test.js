import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

// The sun maps use depth comparison. If any other code binds or samples the
// same unit, WebGL rejects the whole draw call and that layer disappears.
test('Schattenkarten teilen ihre Textureinheiten mit keiner anderen Ebene', () => {
  const landlight = readFileSync('src/engine/landlight.js', 'utf8')
  const units = landlight
    .match(/this\.maps = \[([\d, ]+)\]/)[1]
    .split(',')
    .map(Number)
  const samplers = ['microSun', 'nearSun', 'farSun'].map((name) =>
    Number(landlight.match(new RegExp(name + ': (\\d+)'))[1]),
  )
  assert.deepEqual(samplers, units)
  assert.equal(new Set(units).size, 3)
  for (const dir of ['src/engine/', 'src/world/', 'src/aircraft/'])
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.js') && f !== 'landlight.js')) {
      const source = readFileSync(dir + name, 'utf8')
      const bound = [...source.matchAll(/TEXTURE(?:0 \+ )?(\d+)\b/g)].map((m) => Number(m[1]))
      const sampled = [...source.matchAll(/\b\w*(?:Tex|Map|Mask): (\d+)\b/g)].map((m) => Number(m[1]))
      for (const unit of units) assert.ok(![...bound, ...sampled].includes(unit), `${name}: ${unit}`)
    }
})
