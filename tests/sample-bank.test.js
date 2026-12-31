import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { mixEngines, mixSurroundings } from '../src/audio/sample-bank.js'

function scene() {
  const loops = new Map()
  const bank = {
    loop(name, level, rate, pan, cutoff, side = '') {
      if (!level) return false
      assert.ok(existsSync(new URL('../public/audio/' + name + '.flac', import.meta.url)))
      assert.ok(rate > 0 && cutoff > 0 && Math.abs(pan) <= 1)
      loops.set(name + side, { level, pan, rate, cutoff })
      return true
    },
  }
  return { bank, loops }
}

const base = {
  motor: 1,
  power: 0.65,
  distance: 1,
  pan: 0,
  entryPan: 0,
  leak: 0,
  rear: 0,
  axis: 0,
  spool: 1,
}

test('Propulsion tracks RPM, fades between idle and power, and respects cockpit and mute', () => {
  const { bank, loops } = scene()
  const s = { ...base, id: 'sport', shaft: 14 }
  mixEngines(bank, s, {}, 0)
  assert.ok(loops.has('idleL') && !loops.has('pistonL'))
  s.shaft = 24
  mixEngines(bank, s, {}, 0)
  const cruising = loops.get('pistonL')
  assert.ok(loops.get('idleL').level > 0 && cruising.level > 0)
  s.shaft = 40
  mixEngines(bank, s, {}, 1)
  assert.ok(loops.get('pistonL').rate > cruising.rate)
  assert.ok(loops.get('pistonL').cutoff < cruising.cutoff)
  assert.equal(mixEngines(bank, { ...s, motor: 0 }, {}, 0), false)
  assert.equal(mixEngines(bank, { ...s, id: 'sail' }, {}, 0), false)
})

test('A320 reverse and King Air propellers follow each engine independently', () => {
  const { bank, loops } = scene()
  const f = {
    systems: {
      fleet: {
        reverse: true,
        engines: [
          { rpm: 1450, shaft: 1, output: 0.54 },
          { rpm: 0, shaft: 0, output: 0 },
        ],
      },
    },
  }
  mixEngines(
    bank,
    {
      ...base,
      id: 'liner',
      jetSources: true,
      stereo: 0.77,
      coreL: 0,
      coreR: 0.9,
      fanL: 0,
      fanR: 0.75,
      flameL: 0,
      flameR: 0.78,
    },
    f,
    0,
  )
  assert.deepEqual([...loops.keys()], ['turbineR', 'linerR', 'reverseR'])
  assert.ok(loops.get('reverseR').pan > 0)
  loops.clear()
  mixEngines(bank, { ...base, id: 'twin' }, f, 0)
  assert.deepEqual([...loops.keys()], ['bladeL', 'propL'])
  assert.ok(loops.get('bladeL').pan < 0)
  assert.equal(mixEngines(bank, { ...base, id: 'twin' }, { ...f, wreck: {} }, 0), false)
})

test('Surface, rain and timed touchdown layers retain individual fallbacks', () => {
  const { bank, loops } = scene()
  const state = {
    environment: 1,
    air: 0.5,
    wind: 0.1,
    rain: 1,
    rough: 0.4,
    jump: 0,
    whistle: 0,
    apron: 0,
    roll: 0.9,
    grass: 1,
    brake: 0.4,
    flapDrive: 0,
    gearPump: 0,
    motion: 0,
    fire: 0,
    events: [
      { type: 'tyre', gain: 0.8, pan: -0.3, delay: 0.07 },
      { type: 'shock', gain: 0.3, pan: 0.3, delay: 0.11 },
    ],
  }
  const hits = []
  bank.hit = (name, gain, pan, delay) => {
    hits.push([name, pan, delay])
    return name === 'tyre'
  }
  mixSurroundings(bank, state, 1)
  assert.deepEqual(hits, [
    ['tyre', -0.3, 0.07],
    ['shock', 0.3, 0.11],
  ])
  assert.deepEqual(
    state.events.map((e) => e.sampled),
    [true, false],
  )
  assert.ok(loops.has('grass') && !loops.has('roll') && loops.has('rain') && loops.has('brake'))
  const fallback = { ...state, rain: 1, events: [] }
  mixSurroundings({ loop: () => false }, fallback, 0)
  assert.equal(fallback.rain, 1)
  assert.equal(fallback.windDetail, 1)
  assert.equal(fallback.wheelDetail, 1)
})
