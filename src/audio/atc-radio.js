import { clamp } from '../engine/math.js'

/**
 * Play a short synthetic VHF radio squelch + bandpass click via Web Audio,
 * optionally followed by a guarded SpeechSynthesis readout in Swiss German.
 *
 * @param {AudioContext} ctx
 * @param {AudioNode} dest
 * @param {{ text: string, kind?: string }} msg
 * @param {import('./sample-bank.js').SampleBank | null} [bank]
 * @param {number} [level=0.8]
 */
export function playRadioTransmission(
  ctx,
  dest,
  msg,
  level = 0.8,
  masterVolume = 1,
  noiseBuffer = null,
  bank = null,
) {
  if (!ctx || !dest || !msg) return
  const scale = clamp(level, 0, 1)
  const vol = clamp(scale * clamp(masterVolume, 0, 1), 0, 1)
  if (vol <= 0.01) return

  const sharedNoise =
    noiseBuffer ??
    (() => {
      const samples = Math.max(128, Math.floor(ctx.sampleRate * 0.12))
      const buffer = ctx.createBuffer(1, samples, ctx.sampleRate)
      const data = buffer.getChannelData(0)
      for (let i = 0; i < samples; i++) data[i] = Math.random() * 2 - 1
      return buffer
    })()

  const squelch = (when, duration, gainPeak) => {
    // Mechanical push-to-talk click over the short band-limited carrier.
    bank?.hit(
      'radio',
      gainPeak * scale * 1.8,
      0,
      when - ctx.currentTime,
      duration > 0.07 ? 1.1 : 0.84,
      dest,
    )
    const src = ctx.createBufferSource()
    src.buffer = sharedNoise
    const bp = ctx.createBiquadFilter()
    bp.type = 'bandpass'
    bp.frequency.value = 1650
    bp.Q.value = 1.8
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, when)
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainPeak * scale), when + 0.008)
    gain.gain.exponentialRampToValueAtTime(0.0001, when + duration)
    src.connect(bp).connect(gain).connect(dest)
    src.onended = () => {
      src.disconnect()
      bp.disconnect()
      gain.disconnect()
    }
    src.start(when, 0, duration + 0.01)
    src.stop(when + duration + 0.02)
  }

  // Opening VHF squelch burst.
  squelch(ctx.currentTime, 0.09, 0.14)

  let spoke = false
  try {
    if (
      typeof speechSynthesis !== 'undefined' &&
      typeof SpeechSynthesisUtterance !== 'undefined' &&
      msg.text
    ) {
      spoke = true
      const utter = new SpeechSynthesisUtterance(msg.text)
      utter.lang = 'de-CH'
      utter.rate = 1.08
      utter.pitch = 0.96
      utter.volume = clamp(vol * 0.55, 0, 1)
      let closed = false
      const close = () => {
        if (closed) return
        closed = true
        try {
          squelch(ctx.currentTime, 0.06, 0.06)
        } catch {}
      }
      utter.onend = close
      utter.onerror = close
      speechSynthesis.speak(utter)
    }
  } catch {
    // Ignore restricted/headless SpeechSynthesis environments.
  }
  if (!spoke) squelch(ctx.currentTime + 0.14, 0.06, 0.06)
}
