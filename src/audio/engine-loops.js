const TAU = Math.PI * 2

/**
 * Deterministic PRNG (Mulberry32) so synthesized core loops are repeatable across runs.
 * @param {number} seed
 */
function prng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Generate a seamless circularly crossfaded filtered noise buffer.
 * @param {number} n
 * @param {number} alpha low-pass smoothing coefficient (0..1)
 * @param {() => number} rand
 * @returns {Float32Array}
 */
function loopNoise(n, alpha, rand) {
  const pad = Math.min(Math.floor(n * 0.2), 4800)
  const total = n + pad
  const raw = new Float32Array(total)
  let lp = 0
  for (let i = 0; i < total; i++) {
    const w = rand() * 2 - 1
    lp += alpha * (w - lp)
    raw[i] = lp
  }
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = raw[i]
  // Equal-power crossfade the tail into the head for click-free looping.
  for (let i = 0; i < pad; i++) {
    const t = i / pad
    const fadeIn = Math.sin(t * Math.PI * 0.5)
    const fadeOut = Math.cos(t * Math.PI * 0.5)
    out[i] = raw[i] * fadeIn + raw[n + i] * fadeOut
  }
  return out
}

/**
 * Map an aircraft id to its propulsion loop family.
 * @param {string} id
 * @returns {'piston' | 'prop' | 'fan' | 'rotor' | 'air'}
 */
export function loopFamilyFor(id) {
  if (id === 'sport' || id === 'bi' || id === 'extra') return 'piston'
  if (id === 'falcon' || id === 'twin') return 'prop'
  if (id === 'jet' || id === 'liner') return 'fan'
  if (id === 'heli') return 'rotor'
  return 'air'
}

/**
 * Build a 2.0-second seamless stereo propulsion core loop for hybrid layering
 * beneath the real-time AudioWorklet synthesizer.
 *
 * Pure JS math (no Web Audio dependency) so Node tests can validate amplitude,
 * RMS energy, and loop boundary continuity directly.
 *
 * @param {'piston' | 'prop' | 'fan' | 'rotor' | 'air'} family
 * @param {number} [sampleRate=24000]
 * @returns {{ left: Float32Array, right: Float32Array, baseHz: number }}
 */
export function buildEngineLoop(family, sampleRate = 24000) {
  const duration = 2.0
  const n = Math.max(1024, Math.round(sampleRate * duration))
  const left = new Float32Array(n)
  const right = new Float32Array(n)

  const seed =
    family === 'piston'
      ? 101
      : family === 'prop'
        ? 202
        : family === 'fan'
          ? 303
          : family === 'rotor'
            ? 404
            : 505
  const rand = prng(seed)

  // Integer cycles over 2.0 s guarantee exact phase continuity at sample 0 / n.
  const baseHz =
    family === 'piston'
      ? 60
      : family === 'prop'
        ? 85
        : family === 'fan'
          ? 220
          : family === 'rotor'
            ? 24
            : 180

  const noiseA = loopNoise(n, family === 'air' ? 0.14 : family === 'fan' ? 0.28 : 0.12, rand)
  const noiseB = loopNoise(n, family === 'air' ? 0.12 : family === 'fan' ? 0.26 : 0.1, rand)
  const hpNoiseA = loopNoise(n, 0.55, rand)
  const hpNoiseB = loopNoise(n, 0.52, rand)

  for (let i = 0; i < n; i++) {
    const t = i / sampleRate
    const phase = TAU * baseHz * t
    let l
    let r

    if (family === 'piston') {
      const pulse =
        0.52 * Math.sin(phase) +
        0.34 * Math.sin(phase * 2 + 0.15) +
        0.22 * Math.sin(phase * 3 + 0.3) +
        0.14 * Math.sin(phase * 4 - 0.1) +
        0.12 * Math.sin(phase * 0.5)
      const wobble = 0.92 + 0.08 * Math.sin(TAU * 1.5 * t)
      l = pulse * wobble * 0.55 + noiseA[i] * 0.85
      r = pulse * wobble * 0.53 + noiseB[i] * 0.85 + 0.04 * Math.sin(phase * 2 - 0.2)
    } else if (family === 'prop') {
      const blade =
        0.46 * Math.sin(phase) +
        0.28 * Math.sin(phase * 2 + 0.2) +
        0.14 * Math.sin(phase * 3) +
        0.18 * Math.sin(phase * 5 + 0.4)
      const whine = 0.045 * Math.sin(TAU * 440 * t)
      l = blade * 0.52 + whine + noiseA[i] * 0.95 + hpNoiseA[i] * 0.08
      r = blade * 0.5 + whine * 0.92 + noiseB[i] * 0.95 + hpNoiseB[i] * 0.08
    } else if (family === 'fan') {
      const core =
        0.35 * Math.sin(phase) +
        0.16 * Math.sin(phase * 2 + 0.25) +
        0.12 * Math.sin(TAU * 660 * t) +
        0.09 * Math.sin(TAU * 1320 * t + 0.3)
      const roarL = noiseA[i] * 1.35 + hpNoiseA[i] * 0.22
      const roarR = noiseB[i] * 1.35 + hpNoiseB[i] * 0.22
      l = core * 0.38 + roarL
      r = core * 0.36 + roarR
    } else if (family === 'rotor') {
      // Main rotor blade-pass slap (periodic integer harmonic envelope).
      const slapEnv = 0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(phase), 3)
      const thump = 0.65 * Math.sin(phase) + 0.32 * Math.sin(phase * 2 + 0.2)
      const tail = 0.1 * Math.sin(TAU * 132 * t)
      l = (thump * 0.58 + noiseA[i] * 1.45) * slapEnv + tail
      r = (thump * 0.55 + noiseB[i] * 1.45) * slapEnv + tail * 0.9
    } else {
      // Glider canopy airflow: soft broadband stereo wind.
      const gust = 0.88 + 0.12 * Math.sin(TAU * 0.5 * t)
      l = (noiseA[i] * 1.1 + hpNoiseA[i] * 0.14) * gust
      r = (noiseB[i] * 1.1 + hpNoiseB[i] * 0.14) * gust
    }

    // Soft saturation keeping peaks safely below 1.0.
    left[i] = Math.tanh(l * 0.95) * 0.84
    right[i] = Math.tanh(r * 0.95) * 0.84
  }

  // Symmetric wrap-boundary smoothing eliminates residual high-frequency noise steps at the loop seam.
  const seam = 24
  for (const ch of [left, right]) {
    const mid = 0.5 * (ch[0] + ch[n - 1])
    const d0 = mid - ch[0]
    const d1 = mid - ch[n - 1]
    for (let k = 0; k < seam; k++) {
      const w = 0.5 * (1 + Math.cos((Math.PI * k) / seam))
      ch[k] += d0 * w
      ch[n - 1 - k] += d1 * w
    }
  }

  return { left, right, baseHz }
}
