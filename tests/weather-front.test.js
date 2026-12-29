import assert from 'node:assert/strict'
import { test } from 'node:test'
import { basis, localGrid } from '../src/engine/math.js'
import { weatherAt, lighting } from '../src/engine/weather.js'
import {
  frontField,
  frontMotion,
  frontSun,
  bakeFront,
  fieldSize,
  regionalWeather,
  foehnEffect,
} from '../src/engine/weather-front.js'
import { Storm, stormCore } from '../src/engine/storm.js'

const weather = {
  weather: 6,
  wind: 3,
  frontOffset: 3,
  hour: 17.5,
  quality: 1,
  lightning: true,
  sound: true,
}

test('Alpenfront · Flug vom Brienzersee durch die Regenzelle bis zum Sonnenfenster', () => {
  const dir = basis((62 * Math.PI) / 180)
  const sample = (d, y = 758) => weatherAt(weather, [dir.f[0] * d, y, dir.f[2] * d], d / 100)
  const approach = sample(0),
    edge = sample(1960),
    core = sample(3000),
    exit = sample(6600)
  assert.equal(approach.rain, 0)
  assert.ok(edge.rain > 0.3 && edge.rain < 0.8)
  assert.equal(core.rain, 1)
  assert.ok(core.fog > 0.9 && core.wind > 10 && core.gust > 0.9 && core.updraft < 0)
  assert.ok(core.visibility < 1200 && approach.visibility > 20000)
  assert.equal(exit.rain, 0)
  assert.ok(exit.wind < 5 && exit.visibility > 40000 && exit.updraft > 0)
  assert.equal(sample(3000, 4100).rain, 0)
  assert.equal(sample(3000, 10000).gust, 0)
  for (let d = 1; d < 10000; d += 5) {
    const f = sample(d)
    assert.ok(Math.abs(f.rain - sample(d - 1).rain) < 0.01)
    assert.ok(f.wet >= f.rain && f.wet <= 1 && f.fog >= 0 && f.fog <= 1)
  }
})

test('Unbewegte Maschine · Wetter zieht bei laufender Simulationszeit vorbei', () => {
  const pos = [0, 760, 0]
  const settings = { ...weather, frontOffset: -3 }
  const a = weatherAt(settings, pos, 0)
  const b = weatherAt(settings, pos, 303)
  const c = weatherAt(settings, pos, 684)
  assert.equal(a.rain, 0)
  assert.ok(b.rain > 0.98)
  assert.equal(c.rain, 0)
  assert.ok(c.wet > a.wet)
  assert.deepEqual(b, weatherAt(settings, pos, 303))
  assert.deepEqual(frontMotion({ ...settings, frontEpoch: 400 }, 703), frontMotion(settings, 303))
  assert.ok(frontMotion({ ...settings, wind: 14 }, 303)[0] > frontMotion(settings, 303)[0])
})

test('Wolken, Niederschlag, Nebel und Nässe · bilineare GPU-Karte entspricht dem Flugmodell', () => {
  const data = bakeFront(),
    size = fieldSize
  const edge = (i) => Math.max(0, Math.min(size - 1, i))
  const sample = (i, j, c) => data[(edge(j) * size + edge(i)) * 4 + c] / 255
  const channels = ['cloud', 'rain', 'fog', 'wet']
  let worst = 0
  for (let i = 0; i < 4400; i++) {
    const u = ((i * 0.3279293) % 1) * (1 - 1 / size) + 0.5 / size,
      v = ((i * 0.508671) % 1) * (1 - 1 / size) + 0.5 / size
    const a = (u - 0.5) * 36000,
      b = (v - 0.5) * 36000
    const field = frontField((a - 0.26 * b) / 1.0676, (b + 0.26 * a) / 1.0676)
    const x = u * size - 0.5,
      z = v * size - 0.5,
      ix = Math.floor(x),
      iz = Math.floor(z)
    const fx = x - ix,
      fz = z - iz
    channels.forEach((key, c) => {
      const row = (r) => sample(ix, r, c) * (1 - fx) + sample(ix + 1, r, c) * fx
      const value = row(iz) * (1 - fz) + row(iz + 1) * fz
      worst = Math.max(worst, Math.abs(value - field[key]))
    })
  }
  assert.ok(worst < 0.04, String(worst))
})

test('Gewitterkerne · Blitzort folgt der Zelle, Donner folgt der Entfernung', () => {
  const cam = { ...basis(1), pos: [0, 748, 0] }
  assert.equal(stormCore({ ...weather, frontOffset: -12 }, cam, 0, 3), null)
  const storm = new Storm()
  const sounds = []
  const advance = (t, s = weather) =>
    storm.step(
      t,
      s,
      cam,
      1940,
      () => 564,
      (d) => sounds.push(d),
    )
  assert.equal(advance(0).pulse, 0)
  const strike = advance(3)
  assert.equal(strike.pulse, 1)
  assert.ok(weatherAt(weather, strike.bolt, 3).cell > 0.75)
  const dist = Math.hypot(strike.bolt[0], strike.bolt[2], strike.bolt[1] - cam.pos[1])
  advance(3 + dist / 343 - 0.01)
  assert.deepEqual(sounds, [])
  advance(3 + dist / 343 + 0.01)
  assert.ok(Math.abs(sounds[0] - dist) < 0.01)
  assert.equal(advance(17, { ...weather, lightning: false }).pulse, 0)
  assert.equal(storm.sound.length, 0)
})

test('Ein Regenbogen benötigt direktes Sonnenlicht vor der Regenwand', () => {
  const light = lighting(weather)
  const pos = [0, 758, 0],
    motion = frontMotion(weather, 0)
  assert.ok(frontSun(pos, motion, light) > 0.8)
  assert.equal(
    frontSun(pos, motion, light, () => ({ h: 5800 })),
    0,
  )
  assert.equal(frontSun(pos, motion, lighting({ ...weather, hour: 23 })), 0)
  assert.equal(frontSun(pos, frontMotion({ ...weather, frontOffset: 0 }, 0), light), 0)
})

test('Die sechs bestehenden Wetterlagen bleiben unabhängig vom Frontregler', () => {
  for (let i = 0; i < 6; i++) {
    const s = { ...weather, weather: i }
    const old = weatherAt(s, [0, 758, 0], 0)
    assert.equal(old.rain, +[3, 5].includes(i))
    assert.equal(old.wind, weather.wind)
    assert.deepEqual(old, weatherAt({ ...s, frontOffset: -12 }, [5000, 1700, 0], 550))
  }
})

test('Regionale Mikrowetterzellen variieren sanft mit Talnebel am Morgen', () => {
  const samedan = localGrid(9.878102, 46.527025)
  const morning = { ...weather, weather: 2, hour: 6.5, wind: 4 }
  const low = weatherAt(morning, [0, 1750, 0], 0, samedan)
  const high = weatherAt(morning, [0, 3400, 0], 0, samedan)
  assert.ok(low.fog > 0.04, `expected morning valley fog near Samedan floor, got ${low.fog}`)
  assert.equal(high.fog, 0)
  assert.ok(low.visibility < high.visibility)

  // Clear sky stays completely calm even with a grid.
  const clear = weatherAt({ ...weather, weather: 0, hour: 6.5 }, [0, 1750, 0], 0, samedan)
  assert.equal(clear.fog, 0)
  assert.equal(clear.gust, 0)
  assert.equal(clear.updraft, 0)
  assert.equal(clear.wind, weather.wind)

  // Smooth continuity across 20 km flight without sudden jumps.
  let prev = regionalWeather(morning, [0, 1900, 0], 0, samedan)
  for (let x = 250; x <= 20000; x += 250) {
    const cur = regionalWeather(morning, [x, 1900, 0], x / 80, samedan)
    assert.ok(Math.abs(cur.gust - prev.gust) < 0.05)
    assert.ok(Math.abs(cur.updraft - prev.updraft) < 0.25)
    assert.ok(Math.abs(cur.valleyFog - prev.valleyFog) < 0.08)
    prev = cur
  }
})

test('Föhn- und Leewellen-Mikrowetter wirkt nur bei starkem Wind im alpinen Geländeraster', () => {
  const samedan = localGrid(9.878102, 46.527025)
  const calm = { weather: 1, hour: 13, wind: 2 }
  assert.equal(foehnEffect(calm, [0, 2600, 0], 0, samedan).active, false)
  assert.equal(foehnEffect({ ...calm, wind: 12 }, [0, 2600, 0], 0, null).active, false)

  const windy = { weather: 1, hour: 13, wind: 12 }
  let minUp = Infinity
  let maxUp = -Infinity
  let maxGust = 0
  for (let x = 0; x <= 12000; x += 500) {
    const f = foehnEffect(windy, [x, 2600, 0], 0, samedan)
    assert.equal(f.active, true)
    minUp = Math.min(minUp, f.updraft)
    maxUp = Math.max(maxUp, f.updraft)
    maxGust = Math.max(maxGust, f.gustDelta)
  }
  assert.ok(maxUp > 0.5 && minUp < -0.5, `expected lee-wave oscillation, got [${minUp}, ${maxUp}]`)
  assert.ok(maxGust > 0.05 && maxGust <= 0.18)
})
