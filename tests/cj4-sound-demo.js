// Deterministic stereo excerpt, using the same physics, soundstage and
// AudioWorklet DSP as the live build. No browser, network or sound files.
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { FlightMixer } from '../src/audio/acoustics.js'
import { acousticScene } from '../src/audio/acoustic-scene.js'
import { Flight } from '../src/flight/flight.js'
import { fleet, launch, places } from '../src/flight/data.js'
import { seat } from '../src/aircraft/cj4-layout.js'
import { basis, add, orient, clamp } from '../src/engine/math.js'

const f = new Flight(
  fleet.find((a) => a.id === 'jet'),
  launch(places[2], 3),
  3,
)
const dir = basis(f.heading),
  settings = { assist: true, weather: 0, wind: 0, motor: 1, environment: 1 }
const hz = 48000,
  block = 128,
  seconds = 22,
  n = seconds * hz
const wav = Buffer.alloc(44 + 4 * n)
wav.write('RIFF')
wav.writeUInt32LE(wav.length - 8, 4)
wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20)
wav.writeUInt16LE(2, 22)
wav.writeUInt32LE(hz, 24)
wav.writeUInt32LE(hz * 4, 28)
wav.writeUInt16LE(4, 32)
wav.writeUInt16LE(16, 34)
wav.write('data', 36)
wav.writeUInt32LE(4 * n, 40)
const mix = new FlightMixer(hz),
  l = new Float32Array(block),
  r = new Float32Array(block)
let prev,
  max = 0,
  frame = 0
const energy = Array.from({ length: seconds }, () => [0, 0])
const operations = [
  [0, 'master'],
  [0, 'fuel'],
  [0.38, 'cj4-l-start'],
  [5, 'cj4-r-start'],
  [10, 'cj4-l-start'],
  [14, 'cj4-l-start'],
]
const input = { throttle: 0, power: 0, roll: 0, yaw: 0, pitch: 0, trim: 0, brake: 0 }
for (let i = 0; i < n; i += block) {
  const t = i / hz
  while (frame / 120 <= t) {
    const now = frame++ / 120
    while (operations.length && operations[0][0] <= now) f.systems.operate(operations.shift()[1], f)
    input.power = now > 20.2 ? -1 : now > 18.47 ? 1 : 0
    f.step(1 / 120, input, settings, 424)
  }
  const cam = { ...dir, pos: add(f.pos, orient(dir, seat)) }
  const out = acousticScene(f, settings, 1, null, cam, null, 0, prev)
  mix.set(out.state)
  prev = out.next
  mix.process(l, r)
  for (let k = 0; k < block && k + i < n; k++) {
    const gain = clamp((i + k) / 8000) * clamp((n - i - k) / 26400)
    const a = gain * l[k],
      b = gain * r[k],
      row = energy[Math.floor((k + i) / hz)]
    row[0] += a * a
    row[1] += b * b
    max = Math.max(max, Math.abs(a), Math.abs(b))
    wav.writeInt16LE(Math.round(32767 * a), 44 + 4 * (i + k))
    wav.writeInt16LE(Math.round(32767 * b), 46 + 4 * (i + k))
  }
}
assert.ok(max > 0.07 && max < 1)
assert.ok(energy[4][0] > energy[4][1] * 2)
assert.ok(energy[13][1] > energy[13][0] * 2)
writeFileSync('docs/cj4-start.wav', wav)
console.log('PCM stereo', hz, 'Hz', seconds, 'seconds, peak', max)
console.log(
  'dBFS RMS by second',
  energy.map((row) => row.map((v) => (10 * Math.log10(v / hz)).toFixed(1))),
)
