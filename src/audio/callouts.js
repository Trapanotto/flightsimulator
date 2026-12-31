import { clamp } from '../engine/math.js'

const M_TO_FT = 3.28083989501
const RAD_TO_DEG = 180 / Math.PI

export const CALLOUT_ALTITUDES = [500, 400, 300, 200, 100, 50, 40, 30, 20, 10]

/**
 * Stateful GPWS and radio-altimeter cockpit callout tracker.
 * Decoupled from Web Audio so rules can be verified deterministically in Node.
 */
export class CalloutTracker {
  constructor() {
    /** @type {Set<number>} */
    this.armed = new Set(CALLOUT_ALTITUDES)
    this.minimumsArmed = true
    this.retardArmed = true
    this.lastAglFt = Infinity
    /** @type {Map<string, number>} */
    this.cooldowns = new Map()
    this.lastText = ''
    /** @type {any} */
    this.lastFlight = null
  }

  reset() {
    this.armed = new Set(CALLOUT_ALTITUDES)
    this.minimumsArmed = true
    this.retardArmed = true
    this.lastAglFt = Infinity
    this.cooldowns.clear()
    this.lastText = ''
  }

  /**
   * @param {string} key
   * @param {number} now
   * @param {number} minInterval
   * @returns {boolean}
   */
  ready(key, now, minInterval) {
    const last = this.cooldowns.get(key)
    if (last !== undefined && now - last < minInterval) return false
    this.cooldowns.set(key, now)
    return true
  }

  /**
   * Evaluate callout triggers for the current flight state.
   * @param {any} f Flight instance or minimal test state
   * @param {number} [now] Simulation time in seconds
   * @returns {{ id: string, text: string, priority: number, speech: string } | null}
   */
  update(f, now = f?.time ?? 0) {
    if (!f || !f.spec) return null
    if (this.lastFlight !== f) {
      this.reset()
      this.lastFlight = f
    }

    const aglFt = Math.max(0, ((f.pos?.[1] ?? 0) - (f.ground ?? 0) - (f.spec.clearance ?? 0)) * M_TO_FT)
    const prevAgl = this.lastAglFt
    this.lastAglFt = aglFt

    if (f.crashed) return null
    if (f.onGround) {
      // Re-arm all descent thresholds cleanly while on the ground.
      this.armed = new Set(CALLOUT_ALTITUDES)
      this.minimumsArmed = true
      this.retardArmed = true
      return null
    }

    const master = !!f.systems?.master
    if (!master) return null

    /** @type {Array<{ id: string, text: string, priority: number, speech: string }>} */
    const fired = []

    // Stall horn requires master electrical power (even if avionics bus is off).
    if (f.stall && this.ready('stall', now, 2.4)) {
      fired.push({ id: 'stall', text: 'STALL', priority: 3, speech: 'Stall' })
    }
    if (
      f.spec.id === 'heli' &&
      (f.systems?.fleet?.nr ?? 1) < 0.88 &&
      this.ready('lowrotor', now, 2.2)
    ) {
      fired.push({ id: 'lowrotor', text: 'LOW ROTOR', priority: 4, speech: 'Low rotor' })
    }

    const avionics = f.systems?.avionics !== false
    if (avionics) {
      // Re-arm altitude callouts after climbing 60+ ft above each threshold (go-around).
      for (const alt of CALLOUT_ALTITUDES) {
        if (aglFt > alt + 60) this.armed.add(alt)
      }
      if (aglFt > 260) this.minimumsArmed = true
      if (aglFt > 80) this.retardArmed = true

      const vs = f.vs ?? 0
      const descending = aglFt < prevAgl || vs < -0.4

      // GPWS sink-rate / terrain closure warning.
      const pullUp =
        (aglFt < 1200 && vs < -9.5) || (aglFt < 500 && vs < -6.5) || (aglFt < 150 && vs < -4.2)
      if (pullUp && this.ready('pullup', now, 2.5)) {
        fired.push({ id: 'pullup', text: 'PULL UP', priority: 4, speech: 'Pull up' })
      }

      // Landing gear warning for retractable aircraft low & slow with idle/low power.
      const gearPos = f.gearPos ?? (f.gear ? 1 : 0)
      if (
        f.spec.retract &&
        gearPos < 0.85 &&
        aglFt < 500 &&
        vs < -0.5 &&
        (f.throttle ?? 0) < 0.35 &&
        this.ready('gear', now, 3.5)
      ) {
        fired.push({ id: 'gear', text: 'LANDING GEAR', priority: 2, speech: 'Landing gear' })
      }

      // Excessive bank warning below 1500 ft AGL (suppressed for aerobatic aircraft).
      const bankDeg = Math.abs((f.roll ?? 0) * RAD_TO_DEG)
      if (
        bankDeg > 38 &&
        aglFt < 1500 &&
        !['extra', 'bi'].includes(f.spec.id) &&
        this.ready('bank', now, 3.0)
      ) {
        fired.push({ id: 'bank', text: 'BANK ANGLE', priority: 2, speech: 'Bank angle' })
      }

      if (descending) {
        // MINIMUMS at 200 ft AGL descending with gear down.
        if (
          this.minimumsArmed &&
          prevAgl > 200 &&
          aglFt <= 200 &&
          (!f.spec.retract || gearPos >= 0.85)
        ) {
          this.minimumsArmed = false
          fired.push({ id: 'minimums', text: 'MINIMUMS', priority: 2, speech: 'Minimums' })
        }

        // Airbus RETARD flare cue at 20 ft AGL if thrust levers remain above idle.
        if (
          this.retardArmed &&
          f.spec.id === 'liner' &&
          prevAgl > 20 &&
          aglFt <= 20 &&
          (f.throttle ?? 0) > 0.08
        ) {
          this.retardArmed = false
          fired.push({ id: 'retard', text: 'RETARD', priority: 2, speech: 'Retard' })
        }

        // Radio altimeter callouts (500..10 ft) for powered fixed-wing aircraft.
        if (f.spec.id !== 'sail' && f.spec.id !== 'heli') {
          /** @type {number | null} */
          let triggered = null
          for (const alt of CALLOUT_ALTITUDES) {
            if (this.armed.has(alt) && prevAgl > alt && aglFt <= alt) {
              this.armed.delete(alt)
              if (triggered === null) triggered = alt
            }
          }
          if (triggered !== null) {
            fired.push({
              id: `alt-${triggered}`,
              text: String(triggered),
              priority: 1,
              speech: String(triggered),
            })
          }
        }
      }
    }

    if (!fired.length) return null
    fired.sort((a, b) => b.priority - a.priority)
    this.lastText = fired[0].text
    return fired[0]
  }
}

/**
 * Play a synthesized cockpit callout tone/alert through Web Audio, with optional
 * guarded SpeechSynthesis voice readout when available in the browser.
 *
 * @param {AudioContext} ctx
 * @param {AudioNode} dest
 * @param {{ id: string, text: string, priority: number, speech: string }} event
 * @param {import('./sample-bank.js').SampleBank | null} [bank]
 * @param {number} [level=0.9]
 */
export function playCallout(ctx, dest, event, level = 0.9, masterVolume = 1, bank = null) {
  if (!ctx || !dest || !event) return
  const gainScale = clamp(level, 0, 1)
  if (gainScale <= 0.01) return

  /** @param {number} startHz @param {number} endHz @param {number} wait @param {number} span @param {number} peak @param {OscillatorType} [type='sine'] */
  const tone = (startHz, endHz, wait, span, peak, type = 'sine') => {
    if (
      bank?.cue(startHz, endHz, wait, span, peak * gainScale, type === 'sawtooth' || type === 'square')
    )
      return
    const t = ctx.currentTime + wait
    const osc = ctx.createOscillator()
    const env = ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(startHz, t)
    if (endHz !== startHz) osc.frequency.exponentialRampToValueAtTime(endHz, t + span)
    env.gain.setValueAtTime(0.0001, t)
    env.gain.exponentialRampToValueAtTime(
      Math.max(0.0002, peak * gainScale),
      t + Math.min(0.01, span * 0.2),
    )
    env.gain.exponentialRampToValueAtTime(0.0001, t + span)
    osc.connect(env).connect(dest)
    osc.start(t)
    osc.stop(t + span + 0.02)
  }

  if (event.id === 'pullup') {
    // Classic GPWS double whoop-whoop.
    tone(620, 1180, 0, 0.24, 0.22, 'sawtooth')
    tone(620, 1180, 0.3, 0.24, 0.22, 'sawtooth')
  } else if (event.id === 'lowrotor') {
    // Helicopter low-rotor RPM urgent alternating horn.
    tone(1320, 1320, 0, 0.11, 0.2, 'square')
    tone(940, 940, 0.12, 0.11, 0.2, 'square')
    tone(1320, 1320, 0.24, 0.11, 0.2, 'square')
    tone(940, 940, 0.36, 0.11, 0.2, 'square')
  } else if (event.id === 'overg' || event.id === 'overspeed') {
    // Structural envelope warning double chime/clacker.
    tone(
      event.id === 'overspeed' ? 1480 : 1120,
      event.id === 'overspeed' ? 1280 : 920,
      0,
      0.1,
      0.2,
      'sawtooth',
    )
    tone(
      event.id === 'overspeed' ? 1480 : 1120,
      event.id === 'overspeed' ? 1280 : 920,
      0.14,
      0.1,
      0.2,
      'sawtooth',
    )
  } else if (event.id === 'stall') {
    // Rhythmic stall horn cricket.
    tone(880, 865, 0, 0.14, 0.16, 'square')
    tone(880, 865, 0.19, 0.14, 0.16, 'square')
    tone(880, 865, 0.38, 0.14, 0.16, 'square')
  } else if (event.id === 'gear') {
    tone(410, 410, 0, 0.22, 0.18, 'sawtooth')
    tone(380, 380, 0.28, 0.22, 0.18, 'sawtooth')
  } else if (event.id === 'bank') {
    tone(660, 660, 0, 0.12, 0.15, 'triangle')
    tone(520, 520, 0.15, 0.14, 0.15, 'triangle')
  } else if (event.id === 'minimums') {
    tone(980, 980, 0, 0.1, 0.12, 'sine')
    tone(1240, 1240, 0.12, 0.16, 0.12, 'sine')
  } else {
    // Subtle cockpit radio-altimeter / retard cue chime.
    tone(event.id === 'retard' ? 740 : 1040, event.id === 'retard' ? 660 : 980, 0, 0.085, 0.08, 'sine')
  }

  // Optional spoken callout in browsers with SpeechSynthesis support.
  try {
    if (
      typeof speechSynthesis !== 'undefined' &&
      typeof SpeechSynthesisUtterance !== 'undefined' &&
      event.speech
    ) {
      if (event.priority >= 3) speechSynthesis.cancel()
      const utter = new SpeechSynthesisUtterance(event.speech)
      utter.lang = 'en-US'
      utter.rate = event.priority >= 3 ? 1.18 : 1.05
      utter.pitch = event.id === 'retard' ? 0.92 : 1.0
      utter.volume = clamp(gainScale * clamp(masterVolume, 0, 1) * 0.65, 0, 1)
      speechSynthesis.speak(utter)
    }
  } catch {
    // Ignore restricted/headless SpeechSynthesis implementations.
  }
}
