import { FlightMixer } from '../src/audio/acoustics.js'
import { writeFileSync } from 'node:fs'
const rate = 48000
const frames = rate * 3
const ids = ['falcon', 'liner', 'sport', 'heli', 'twin']
const count = frames * ids.length
const audio = Buffer.alloc(44 + count * 4)
audio.write('RIFF')
audio.writeUInt32LE(audio.length - 8, 4)
audio.write('WAVEfmt ', 8)
audio.writeUInt32LE(16, 16)
audio.writeUInt16LE(1, 20)
audio.writeUInt16LE(2, 22)
audio.writeUInt32LE(rate, 24)
audio.writeUInt32LE(rate * 4, 28)
audio.writeUInt16LE(4, 32)
audio.writeUInt16LE(16, 34)
audio.write('data', 36)
audio.writeUInt32LE(count * 4, 40)
let offset = 44
for (const id of ids) {
  const mix = new FlightMixer(rate)
  let peak = 0,
    squares = 0
  const left = new Float32Array(128),
    right = new Float32Array(128)
  for (let start = 0; start < frames; start += 128) {
    const t = start / rate
    mix.set({
      id,
      inside: t > 2 ? 1 : 0,
      power: t < 0.55 ? 0.32 : 0.88,
      spool: 1,
      air: 0.6,
      environment: 0.86,
    })
    mix.process(left, right)
    for (let i = 0; i < 128; i++) {
      const f = 0.78 * Math.min(1, (frames - start - i) / (rate * 0.07), (start + i) / (rate * 0.04))
      for (const v of [left[i], right[i]]) {
        peak = Math.max(peak, Math.abs(v * f))
        squares += (v * f) ** 2
        audio.writeInt16LE(Math.round(v * f * 32767), offset)
        offset += 2
      }
    }
  }
  console.log(
    id,
    'peak',
    peak.toFixed(3),
    'dB RMS',
    (10 * Math.log10(squares / (frames * 2))).toFixed(2),
  )
}
writeFileSync('docs/Klangprobe.wav', audio)
