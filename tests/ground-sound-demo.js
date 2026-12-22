// Standalone render of the exact stereo worklet. The stages are an edited
// sound demonstration, independent of rendering and of the Web Audio limiter.
import { mkdirSync, writeFileSync } from 'node:fs'
import { FlightMixer } from '../src/audio/acoustics.js'
import { acousticScene } from '../src/audio/acoustic-scene.js'
import { basis, add, orient } from '../src/engine/math.js'
import { Flight } from '../src/flight/flight.js'
import { fleet, launch, places } from '../src/flight/data.js'
const rate = 48000,
  block = 128,
  total = 27 * rate
const wav = Buffer.alloc(44 + 4 * total)
wav.write('RIFF')
wav.writeUInt32LE(wav.length - 8, 4)
wav.write('WAVEfmt ', 8)
wav.writeUInt32LE(16, 16)
wav.writeUInt16LE(1, 20)
wav.writeUInt16LE(2, 22)
wav.writeUInt32LE(rate, 24)
wav.writeUInt32LE(rate * 4, 28)
wav.writeUInt16LE(4, 32)
wav.writeUInt16LE(16, 34)
wav.write('data', 36)
wav.writeUInt32LE(4 * total, 40)
const dsp = new FlightMixer(rate)
const left = new Float32Array(block),
  right = new Float32Array(block)
const f = new Flight(fleet[0], launch(places[2], 3), 3)
const settings = { weather: 1, wind: 4, motor: 1, environment: 1 }
const simpleRunway = { code: 'LSZH', relative: () => ({ inside: true, along: 1791, side: -290 }) }
const ramp = (x, start, end) => Math.min(1, Math.max(0, (x - start) / (end - start)))
const dir = basis(f.heading)
let prev = null,
  peak = 0,
  sum = 0,
  sides = 0
for (let n = 0; n < total; n += block) {
  const t = n / rate
  if (n % (block * 6) === 0) {
    const entry = ramp(t, 1.56, 3.37)
    const hatch = ramp(t, 0.24, 1.2) - ramp(t, 3.39, 4.33)
    const pos = add(
      f.pos,
      orient(dir, [-3.31 * (1 - entry), 0.044 + 0.551 * entry, 1.1 - 1.99 * ramp(t, 3.41, 4.42)]),
    )
    const heading = f.heading + 1.27 * (1 - entry)
    const view = (t >= 4.5 && t < 11.9) || t > 17.43 ? 1 : 0
    const transfer = t < 4.5 ? { kind: 'walk', transfer: true } : null
    const camera = {
      ...basis(heading),
      pos: view || transfer ? pos : add(f.pos, orient(dir, [-11 + 19 * ramp(t, 12, 17.41), 3.61, 8])),
    }
    f.hatch = hatch
    f.systems.spool = ramp(t, 4.8, 8.1)
    f.throttle =
      0.92 * ramp(t, 8.59, 12.17) - 0.67 * ramp(t, 16.93, 19.6) - 0.25 * ramp(t, 19.82, 21.42)
    f.systems.tbm.rpm = (915 + 1010 * Math.sqrt(f.throttle)) * f.systems.spool
    f.systems.tbm.generation = t > 8
    f.speed = 61 * ramp(t, 9.17, 14.47) - 17 * ramp(t, 16.62, 20.32) - 44 * ramp(t, 22.11, 26.65)
    f.onGround = t < 13.17 || t > 21.36
    f.wheelSpeed = (f.speed / f.wheelRadius) * (1 - ramp(t, 13.2, 16) + ramp(t, 21.36, 21.54))
    f.gear = t < 13.46 || t > 17.9
    f.gearPos = 1 - ramp(t, 13.46, 14.93) + ramp(t, 17.9, 19.47)
    f.flaps = t > 19.62 ? 2 : 0
    f.systems.flapPosition = 2 * ramp(t, 19.62, 21.08)
    if (t > 21.36 && !f.touchdown) f.touchdown = { vs: -2.4 }
    settings.weather = t > 19.93 ? 3 : 1
    const scene = acousticScene(f, settings, view, transfer, camera, simpleRunway, +(t > 22.2), prev)
    scene.state.apron = t < 5 ? 1 : 0
    dsp.set(scene.state)
    prev = scene.next
  }
  dsp.process(left, right)
  for (let k = 0; k < block && n + k < total; k++) {
    const gain = 0.88 * ramp(n + k, 0, 4800) * (1 - ramp(n + k, total - 29200, total))
    const l = gain * left[k],
      r = gain * right[k]
    peak = Math.max(peak, Math.abs(l), Math.abs(r))
    sum += l * l + r * r
    sides += (l - r) ** 2
    wav.writeInt16LE(Math.round(l * 32767), 44 + 4 * (n + k))
    wav.writeInt16LE(Math.round(r * 32767), 46 + 4 * (n + k))
  }
}
mkdirSync('.playwright', { recursive: true })
writeFileSync('.playwright/airfield-audio.wav', wav)
console.log({
  rate,
  seconds: total / rate,
  peak,
  rms: Math.sqrt(sum / (2 * total)),
  sideRms: Math.sqrt(sides / total),
})
