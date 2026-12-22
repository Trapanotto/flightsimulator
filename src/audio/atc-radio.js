import { clamp } from '../engine/math.js'

/**
 * Play a short synthetic VHF radio squelch + bandpass click via Web Audio,
 * optionally followed by a guarded SpeechSynthesis readout in Swiss German.
 *
 * @param {AudioContext} ctx
 * @param {AudioNode} dest
 * @param {{ text: string, kind?: string }} msg
 * @param {number} [level=0.8]
 */
export function playRadioTransmission(ctx, dest, msg, level = 0.8) {
  if (!ctx || !dest || !msg) return
  const scale = clamp(level, 0, 1)
  if (scale <= 0.01) return

  const now = ctx.currentTime
  const squelch = (offset, duration, gainPeak) => {
    const samples = Math.max(128, Math.floor(ctx.sampleRate * duration))
    const buffer = ctx.createBuffer(1, samples, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < samples; i++) data[i] = Math.random() * 2 - 1
    const src = ctx.createBufferSource()
    src.buffer = buffer
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = 1650
    bp.Q.value = 1.8
    const gain = ctx.createGain()
    const t = now + offset
    gain.gain.setValueAtTime(0.0001, t)
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainPeak * scale), t + 0.008)
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration)
    src.connect(bp).connect(gain).connect(dest)
    src.start(t)
    src.stop(t + duration + 0.02)
  }

  // Opening and closing VHF squelch burst.
  squelch(0, 0.09, 0.14)
  squelch(0.11, 0.06, 0.06)

  try {
    if (
      typeof speechSynthesis !== 'undefined' &&
      typeof SpeechSynthesisUtterance !== 'undefined' &&
      msg.text
    ) {
      const utter = new SpeechSynthesisUtterance(msg.text)
      utter.lang = 'de-CH'
      utter.rate = 1.08
      utter.pitch = 0.96
      utter.volume = clamp(scale * 0.55, 0, 1)
      speechSynthesis.speak(utter)
    }
  } catch {
    // Ignore restricted/headless SpeechSynthesis environments.
  }
}
