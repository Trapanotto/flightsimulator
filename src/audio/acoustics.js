// Audio thread. Independent of the frame rate and any network requests.
// Frequencies are artistic tuning values for the simulator, in Hz.
// family, low/high shaft, pulses per rotation, core harmonic, stereo separation
const profiles = {
  sport: ['piston', 13, 44, 2, 355, 0],
  bi: ['piston', 15, 45, 2, 455, 0],
  extra: ['piston', 15, 45, 3, 533, 0],
  falcon: ['prop', 15.8, 31.8, 5, 1940, 0],
  twin: ['prop', 12.5, 28.5, 4, 1640, 0.67],
  jet: ['fan', 21, 153, 1, 3420, 0.48],
  liner: ['fan', 15, 89, 1, 2390, 0.69],
  heli: ['rotor', 2.2, 6.71, 3, 1435, 0],
  sail: ['air', 0, 0, 0, 0, 0],
}
const tau = 2 * Math.PI
const size = 4096
const sine = Float32Array.from({ length: size }, (_, i) => Math.sin((tau * i) / size))
const wave = (phase) => sine[(phase * size) & 4095]
const saturate = (x) => x / (1 + Math.abs(x) * 0.82)
const clamp = (x) => Math.max(0, Math.min(1, x))
class Band {
  constructor(rate) {
    this.rate = rate
    this.x = 0
    this.y = 0
  }
  tune(hz, q) {
    const w = tau * Math.min(hz / this.rate, 0.43),
      a = Math.sin(w) / (2 * q),
      norm = 1 / (1 + a)
    this.b = a * norm
    this.a1 = -2 * Math.cos(w) * norm
    this.a2 = (1 - a) * norm
  }
  tick(sample) {
    const out = sample * this.b + this.x
    this.x = this.y - this.a1 * out
    this.y = -sample * this.b - this.a2 * out
    return out
  }
}

class Engine {
  constructor(rate, phase) {
    this.rate = rate
    this.shaft = phase
    this.core = phase * 0.8
    this.bass = new Band(rate)
    this.roar = new Band(rate)
    this.hiss = new Band(rate)
    this.intake = new Band(rate)
    this.flame = new Band(rate)
    this.compressor = 0
    this.gas = 0
    this.whir = 0
    this.wobble = phase
    this.irregular = 0
    this.turbulence = 0
  }
  tune(profile, power, spool, offset, shaft = 0, state = null, dt = 0.003) {
    const [family, lo, hi, blades, whine] = profile
    this.family = family
    const fan = family === 'fan',
      prop = family === 'prop',
      heli = family === 'rotor'
    this.blades = blades
    const rpm = heli ? 0.91 + 0.09 * power : prop ? Math.sqrt(power) : fan ? power ** 0.72 : power
    const rotation = shaft > 0.05 ? shaft : (lo + (hi - lo) * rpm) * spool * (1 + offset)
    this.increment = rotation / this.rate
    this.single = profile === profiles.falcon
    if (this.single) {
      // Free turbine and gas generator have different inertia. The five
      // pressure pulses are locked to the actual shaft, even at idle.
      const gas = spool * (0.435 + 0.565 * Math.pow(power, 0.6))
      this.surge = clamp(Math.abs(gas - this.gas) * 3.7)
      this.gas += (gas - this.gas) * (1 - Math.exp(-dt / (gas > this.gas ? 0.216 : 0.43)))
      this.coreRate = ((712 + 1542 * this.gas) * spool) / this.rate
      this.diffuserRate = (31 * rotation + 389 * this.gas) / this.rate
      this.intake.tune(740 + 1680 * this.gas, 1.63)
      this.flame.tune(134 + 132 * this.gas, 0.91)
      this.exhaust = 1 + 0.24 * state.axis
      this.inlet = 1 - 0.21 * state.axis
      this.torque = clamp(0.233 + 0.754 * power + this.surge * 0.226)
      this.shaftLevel = clamp(rotation / 13)
    }
    this.harmonic = (whine * spool * (0.32 + 0.68 * power) * (1 + offset * 0.71)) / this.rate
    this.bass.tune(fan ? 61 + power * 34 : heli ? 49 : 82 + power * 41, 0.62)
    this.roar.tune(fan ? 276 + power * 260 : heli ? 158 : prop ? 335 : 184 + power * 102, 0.84)
    this.hiss.tune(fan ? 1480 + power * 1320 : prop ? 2180 : 1160, 0.79)
    this.drive = spool * (0.42 + power * 0.58)
    this.turbine = spool * (0.52 + 0.48 * power)
  }
  // Two independent cores, with the intake locked to fan speed. A
  // motoring core can be heard before light-off and after fuel cut.
  tuneCitation(n1, n2, fuel, aspect, offset) {
    this.family = 'citation'
    this.single = false
    this.blades = 22
    this.increment = (153 * n1 * (1 + offset)) / this.rate
    this.harmonic = (1810 * n2 * (1 + offset * 0.56)) / this.rate
    this.drive = clamp(n2 * 1.35)
    this.turbine = clamp(n1 * 1.72)
    this.combustion = clamp(fuel * 1.8) ** 0.6
    this.exhaust = (1 + 0.31 * aspect) * (0.4 + 0.6 * n1)
    this.inlet = 1 - 0.32 * aspect
    this.bass.tune(43 + 48 * n1, 0.69)
    this.roar.tune(132 + 355 * n2, 0.81)
    this.hiss.tune(760 + 2710 * n1, 0.79)
    this.intake.tune(195 + 1420 * n2, 3.4)
    this.flame.tune(129 + 107 * fuel, 0.85)
  }
  sample(n) {
    if ((this.drive < 0.0001 && (!this.single || this.shaftLevel < 0.001)) || this.family === 'air')
      return 0
    this.wobble += 0.76 / this.rate
    this.turbulence += 0.00019 * (n - this.turbulence)
    this.irregular += 0.003 * (n - this.irregular)
    const variation =
      this.irregular * (this.family === 'piston' ? 0.34 : 0.048) + wave(this.wobble) * 0.0024
    this.shaft += this.increment * (1 + variation)
    if (this.shaft >= 1) this.shaft--
    this.core += this.harmonic * (1 + variation * 0.36)
    if (this.core >= 1) this.core--
    const f = this.shaft,
      b = f * this.blades,
      c = this.core
    const low = this.bass.tick(n),
      roar = this.roar.tick(n),
      hiss = this.hiss.tick(n)
    const throb = wave(b)
    const jet = wave(c + 0.004 * hiss) + 0.21 * wave(2 * c + 0.04)
    const motion = 0.94 + 0.06 * wave(this.wobble) + 0.045 * wave(this.wobble * 3.17)
    let value
    if (this.single) {
      const intake = this.intake.tick(n)
      const flame = this.flame.tick(n)
      const t = this.torque
      this.compressor += this.coreRate * (1 + 0.007 * this.irregular + 0.002 * this.turbulence)
      this.whir += this.diffuserRate * (1 + 0.33 * variation)
      // Fore/aft aspect shifts the balance between compressor and exhaust.
      const gasTone =
        wave(this.compressor + 0.057 * intake) +
        0.32 * wave(2 * this.compressor + 0.014 * hiss) +
        0.26 * wave(3 * this.compressor)
      const gearbox = wave(this.whir + 0.021 * roar) + 0.19 * wave(2 * this.whir + 0.046 * roar)
      const compressor =
        ((0.017 + 0.017 * (1 - this.gas)) * gasTone +
          0.011 * gearbox +
          intake * (0.082 + 0.145 * this.surge)) *
        this.inlet *
        this.turbine
      const exhaust =
        (1.17 * low + 0.7 * flame + 0.48 * roar + 0.142 * hiss) *
        this.exhaust *
        (1 + 0.44 * throb * t) *
        this.drive
      const pulse =
        throb +
        0.44 * wave(2 * b + 0.053) +
        0.291 * wave(3 * b + 0.021) +
        0.14 * wave(4 * b + 0.059) +
        0.084 * wave(7 * b + 0.103)
      const blade =
        (0.067 * wave(2 * f) + 0.139 * pulse * (1 + 0.146 * wave(f))) *
        (0.37 + 0.63 * t) *
        this.shaftLevel
      value = compressor + exhaust + blade
    } else if (this.family === 'citation') {
      const buzz = wave(b + 0.042 * hiss) + 0.26 * wave(2 * b + 0.061 * roar)
      const inlet = this.intake.tick(n)
      const compressor = (0.029 * jet + 0.113 * inlet + 0.026 * wave(c * 2 + 0.05 * hiss)) * this.drive
      const fan = (0.074 * wave(f) + 0.047 * wave(2 * f) + 0.025 * buzz + 0.253 * hiss) * this.turbine
      const plume = (2.32 * low + 1.07 * roar + 0.73 * this.flame.tick(n)) * (1 + 0.14 * wave(f))
      value = (compressor + fan) * this.inlet + plume * this.combustion * this.exhaust
    } else if (this.family === 'fan') {
      // Broad low exhaust and an intake buzz modulated by both fan shafts.
      const blade = wave(17 * f + 0.06 * roar) + 0.5 * wave(22 * f + 0.07 * hiss)
      const fan =
        0.076 * wave(f) +
        0.064 * wave(2 * f) +
        0.034 * wave(3 * f) +
        0.014 * wave(6 * f) +
        0.013 * blade +
        0.029 * wave(5 * f + 0.047 * roar) +
        0.012 * wave(9 * f)
      value =
        this.drive * (1.976 * low + 0.94 * roar + 0.23 * hiss + fan * (1 + 0.1 * throb)) +
        this.turbine * 0.019 * jet
    } else if (this.family === 'prop') {
      const blade =
        0.125 * throb + 0.059 * wave(2 * b + 0.04) + 0.035 * wave(3 * b) + 0.014 * wave(5 * b)
      const exhaust = 1.03 * low + 0.67 * roar + 0.16 * hiss
      value =
        this.drive *
          (0.079 * wave(2 * f) + blade * (1 + 0.166 * wave(f)) + exhaust * (1 + 0.39 * throb)) +
        0.017 * this.turbine * jet
    } else if (this.family === 'rotor') {
      const pass = clamp((throb - 0.22) * (1.29 + this.turbulence * 4.7))
      const slap =
        pass * pass * (0.33 * wave(3 * b) + 0.11 * wave(5 * b) + 1.99 * roar + 2.18 * low + 0.31 * hiss)
      value =
        this.drive *
          (slap +
            0.102 * wave(2 * b) +
            0.082 * wave(4 * b) +
            0.042 * wave(7 * b) +
            low +
            0.37 * roar +
            0.14 * hiss) +
        this.turbine * 0.021 * jet
    } else {
      const firing = b + 0.016 * wave(f) + 0.013 * this.irregular
      const pressure =
        wave(firing) +
        0.76 * wave(2 * firing + 0.046) +
        0.65 * wave(3 * firing + 0.1) +
        0.33 * wave(4 * firing + 0.08) +
        0.26 * wave(6 * firing + 0.17) +
        0.15 * wave(9 * firing)
      value =
        this.drive *
        (0.125 * pressure +
          0.062 * wave(f) +
          0.76 * low +
          (0.81 * roar + 0.16 * hiss) * (1 + 0.6 * throb))
    }
    return value * motion
  }
}

class Exterior {
  constructor(rate) {
    this.wind = new Band(rate)
    this.buffet = new Band(rate)
    this.rain = new Band(rate)
    this.drop = 0
    this.gust = 0
  }
  tune(air, roll, rough, inside) {
    this.wind.tune(365 + air * 1060, 0.61)
    this.buffet.tune(44 + rough * 56, 0.79)
    this.rain.tune(3470 - 1930 * inside, 0.87)
  }
  sample(n, air, roll, rain, rough, inside, jump, windDetail) {
    this.gust += (n - this.gust) * 0.00074
    const wind =
      (0.118 * this.wind.tick(n) + 0.86 * this.buffet.tick(n)) *
      (0.69 + rough + 1.22 * jump) *
      air *
      (0.94 + this.gust * 5)
    this.drop = n > 0.9978 && rain > 0.001 ? 1 : this.drop * 0.991
    const rainNoise = this.rain.tick(n) * (0.116 + this.drop * (0.47 + inside * 0.51)) * rain
    return wind * windDetail + rainNoise
  }
}
// Each recorded state change excites a short, bounded bank of resonances.
// Fundamental, decay time, pitch drop, first overtone, filtered transient,
// frequency of the transient and gain. Times are in seconds.
const surfaces = {
  latch: [927, 0.027, 0.083, 2.37, 1.59, 3510, 0.108],
  link: [407, 0.056, 0.121, 3.42, 0.66, 1260, 0.143],
  stop: [116, 0.082, 0.262, 2.25, 0.72, 321, 0.247],
  step: [167, 0.073, 0.156, 3.28, 1.16, 846, 0.17],
  tyre: [71, 0.123, 0.43, 1.87, 1.21, 142, 0.393],
  shock: [162, 0.087, 0.37, 2.71, 1.29, 371, 0.166],
  chirp: [1051, 0.079, 0.38, 1.96, 1.12, 2670, 0.144],
}
class Strike {
  constructor(rate) {
    this.rate = rate
    this.noise = new Band(rate)
    this.envelope = 0
  }
  start(event, detune) {
    const [hz, duration, bend, overtone, noise, freq, level] = surfaces[event.type]
    this.duration = duration
    this.bend = bend
    this.partial = overtone
    this.frequency = (hz * detune) / this.rate
    this.noise.tune(freq * detune, 0.68)
    this.noise.x = this.noise.y = 0
    this.amplitude = noise
    this.chirp = event.type === 'chirp'
    this.level = level * event.gain
    this.left = Math.sqrt(1 - event.pan)
    this.right = Math.sqrt(1 + event.pan)
    this.envelope = 1
    this.phase = 0
    this.delay = Math.floor(event.delay * this.rate)
    this.decay = Math.exp(-1 / (duration * this.rate))
    this.attack = 0
    this.rise = 1 - Math.exp(-1 / ((this.chirp ? 0.013 : 0.0015) * this.rate))
  }
  sample(x) {
    if (this.delay-- > 0) return 0
    const e = this.envelope
    this.envelope *= this.decay
    this.attack += this.rise * (1 - this.attack)
    const noise = this.noise.tick(x)
    this.phase += this.frequency * (1 - this.bend * (1 - e) + noise * (this.chirp ? 0.14 : 0.036))
    const tone =
      wave(this.phase) + 0.56 * wave(this.phase * this.partial) * e + 0.17 * wave(this.phase * 4.1)
    return (
      this.level *
      this.attack *
      e *
      (tone * (this.chirp ? 0.71 + noise : 0.77) + noise * this.amplitude * (1 + e))
    )
  }
}
// Opposite wheels ride the same broad surface, but never the same grain.
// Wheel spin controls imbalance. Ground speed controls joint spacing and hiss.
class Wheel {
  constructor(rate, side) {
    this.rate = rate
    this.side = side
    this.turn = side * 0.248
    this.joint = 0
    this.beat = 0
    this.resonance = 0
    this.tyre = new Band(rate)
    this.track = new Band(rate)
    this.water = new Band(rate)
    this.strut = new Band(rate)
    this.scrub = new Band(rate)
  }
  tune(s) {
    const roll = s.roll
    this.tyre.tune(71 + roll * 103 + this.side * 3.23, 1.42)
    this.strut.tune(42 + 31 * roll, 1.12)
    this.track.tune(322 + roll * 271, 1.14)
    this.water.tune(1550 + roll * 2080, 0.73)
    this.scrub.tune(687 + 415 * roll, 2.38)
    this.level = 1.23 * Math.sqrt(roll) * (0.58 + 0.42 * roll)
    this.rpm = s.tyreHz / this.rate
    this.speed = (roll * 45) / this.rate
    this.brake = s.brake * (1 - 0.6 * s.rain) * (1 - 0.72 * s.grass)
    this.decay = Math.exp(-27 / this.rate)
    this.kHz = (418 + 211 * roll + this.side * 3) / this.rate
  }
  sample(x, s) {
    if (s.roll < 0.00006) return 0
    this.turn += this.rpm
    this.joint += this.speed
    if (this.joint > 5.25 + this.side * 0.016) {
      this.joint -= 5.25 + this.side * 0.016
      this.beat = 0.59 + 0.31 * x
    }
    if (x < -0.9992) this.beat += 0.29 + s.grass * 0.88
    this.beat *= this.decay
    const contact = 0.93 + wave(this.turn) * 0.138 + 0.091 * wave(2 * this.turn)
    const tread = this.tyre.tick(x) * contact
    const rattle = this.track.tick(x)
    const impact = this.beat * (2.33 * this.strut.tick(x) + 0.48 * rattle)
    const friction = this.scrub.tick(x)
    this.resonance += this.kHz * (1 + 0.12 * friction + 0.043 * wave(this.turn))
    const hiss = this.water.tick(x) * s.rain * s.roll * (0.247 + 0.211 * this.beat)
    const brakes =
      this.brake * (0.031 * wave(this.resonance) * (0.8 + 0.23 * wave(this.turn)) + 0.63 * friction)
    return (
      this.level *
      (tread * (1.34 + 0.51 * s.grass) + rattle * (0.24 + 0.3 * s.grass) + impact + brakes + hiss)
    )
  }
}
class Actuators {
  constructor(rate) {
    this.rate = rate
    this.hydraulic = new Band(rate)
    this.linkage = new Band(rate)
    this.cylinder = new Band(rate)
    this.g = this.f = this.h = 0
    this.door = 0
  }
  tune(s) {
    this.hydraulic.tune(264 + 155 * s.gearPos, 0.95)
    this.linkage.tune(626 + 52 * s.flapPos, 1.54)
    this.cylinder.tune(980 + 1591 * s.hatch, 0.75)
    this.gearRate = (126 + 62 * (1 - s.gearPos) + 23 * s.gearPump) / this.rate
    this.flapRate = (308 + 37 * s.flapDrive + 18 * s.flapPos) / this.rate
    this.doorRate = (297 + 92 * s.motion + 73 * s.hatch) / this.rate
  }
  sample(x, y, s) {
    const pump = this.hydraulic.tick(x),
      screw = this.linkage.tick(y),
      pressure = this.cylinder.tick(x)
    this.g += this.gearRate * (1 + 0.073 * pump)
    this.f += this.flapRate * (1 + 0.039 * screw)
    this.h += this.doorRate * (1 + 0.194 * pressure)
    const flap =
      Math.abs(s.flapDrive) *
      (0.27 * screw + 0.027 * wave(this.f) + 0.012 * wave(this.f * 2.016) + 0.008 * wave(this.f * 4))
    const gear =
      Math.abs(s.gearPump) * (0.423 * pump + 0.058 * wave(this.g) + 0.03 * wave(this.g * 3.011))
    const effort = 1 - 0.61 * Math.abs(2 * s.hatch - 1)
    this.door =
      s.doorGain *
      Math.abs(s.motion) *
      effort *
      (0.112 * pressure + 0.008 * wave(this.h) + 0.172 * pump + 0.092 * screw)
    return flap + gear
  }
}

const defaults = {
  leak: 0,
  entryPan: 0,
  rear: 0,
  axis: 0,
  hatch: 0,
  motion: 0,
  doorGain: 1,
  tyreHz: 0,
  brake: 0,
  grass: 0,
  apron: 0,
  wind: 0,
  windDetail: 1,
  wheelDetail: 1,
  gearPump: 0,
  gearPos: 1,
  flapDrive: 0,
  flapPos: 0,
  id: 'falcon',
  power: 0,
  spool: 0,
  fanL: 0,
  fanR: 0,
  coreL: 0,
  coreR: 0,
  flameL: 0,
  flameR: 0,
  stereo: 0,
  shaft: 0,
  inside: 0,
  air: 0,
  roll: 0,
  rain: 0,
  rough: 0,
  jump: 0,
  motor: 1,
  environment: 1,
  pan: 0,
  distance: 1,
  whistle: 0,
  fire: 0,
  jetSources: 0,
}
export class FlightMixer {
  constructor(rate) {
    this.rate = rate
    this.random = 902233
    this.current = { ...defaults }
    this.target = { ...defaults }
    this.keys = Object.keys(defaults).filter((k) => k !== 'id')
    this.engine = [new Engine(rate, 0), new Engine(rate, 0.41)]
    this.outdoor = [new Exterior(rate), new Exterior(rate)]
    this.cut = [0, 0]
    this.pole = [0, 0]
    this.servos = new Actuators(rate)
    this.wheels = [new Wheel(rate, -1), new Wheel(rate, 1)]
    this.pool = Array.from({ length: 16 }, () => new Strike(rate))
    this.voices = 0
    this.motorDelay = new Float32Array(Math.ceil(rate * 0.001) + 4)
    this.next = 0
    this.distant = new Band(rate)
    this.distant.tune(142, 0.87)
    this.ambientPhase = 0
    this.breeze = new Band(rate)
    this.breeze.tune(482, 0.88)
    this.whistlePhase = 0
    this.echo = new Float32Array(Math.ceil(rate * 0.043))
    this.write = 0
    this.burn = new Band(rate)
    this.burn.tune(105, 0.54)
  }
  set(state) {
    if (!this.initialized) {
      // Respect saved mute levels from the first sample. Subsequent edits
      // still ramp to avoid clicks while the generator is running.
      this.current.motor = state.motor ?? defaults.motor
      this.current.environment = state.environment ?? defaults.environment
      this.initialized = true
    }
    if (state.id && state.id !== this.target.id) this.voices = 0
    for (const event of state.events ?? []) {
      if (event.sampled) continue
      const index = Math.min(this.pool.length - 1, this.voices)
      this.pool[index].start(event, 1 + this.noise() * 0.043)
      this.voices = Math.min(this.voices + 1, this.pool.length)
    }
    Object.assign(this.target, state)
  }
  noise() {
    let x = this.random
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    this.random = x
    return x / 2147483648
  }
  process(left, right) {
    const s = this.current,
      target = this.target
    if (s.id !== target.id) {
      s.id = target.id
      s.fanL = s.fanR = s.coreL = s.coreR = s.flameL = s.flameR = s.stereo = 0
      s.spool = 0
      s.shaft = 0
      this.engine[0].gas = 0
      this.motorDelay.fill(0)
      this.echo.fill(0)
    }
    const dt = left.length / this.rate
    const slow = 1 - Math.exp(-dt / (s.power < target.power ? 0.54 : 0.83)),
      fast = 1 - Math.exp(-dt / 0.081)
    for (const key of this.keys)
      s[key] +=
        (target[key] - s[key]) *
        (key === 'power' ? slow : key === 'inside' ? 1 - Math.exp(-dt / 0.198) : fast)
    const profile = profiles[s.id] ?? profiles.sail
    const jet = (s.id === 'jet' || s.id === 'liner') && target.jetSources
    const spread = jet ? s.stereo : profile[5]
    if (jet) {
      this.engine[0].tuneCitation(s.fanL, s.coreL, s.flameL, s.axis, 0)
      this.engine[1].tuneCitation(s.fanR, s.coreR, s.flameR, s.axis, 0.0032)
    } else {
      const drivenShaft =
        s.id === 'falcon' || s.id === 'sport' || s.id === 'extra' || s.id === 'bi' ? s.shaft : 0
      this.engine[0].tune(profile, s.power, s.spool, 0, drivenShaft, s, dt)
      if (spread) this.engine[1].tune(profile, s.power, s.spool, 0.0041)
    }
    const pair = !!profile[5]
    const enclosure = clamp(s.inside - 0.77 * s.leak)
    for (const channel of this.outdoor) channel.tune(s.air, s.roll, s.rough, enclosure)
    for (const wheel of this.wheels) wheel.tune(s)
    this.servos.tune(s)
    const cutoff = (8070 - 6960 * enclosure) * (1 - 0.42 * s.rear)
    const filterL = 1 - Math.exp((-tau * cutoff * (1 - 0.58 * Math.max(0, s.pan))) / this.rate)
    const filterR = 1 - Math.exp((-tau * cutoff * (1 - 0.58 * Math.max(0, -s.pan))) / this.rate)
    const pan = s.pan * (1 - 0.48 * s.leak) + s.entryPan * 0.48 * s.leak
    const leftLevel = Math.sqrt(1 - pan),
      rightLevel = Math.sqrt(1 + pan)
    const doorL = Math.sqrt(1 - s.entryPan),
      doorR = Math.sqrt(1 + s.entryPan)
    const m = s.motor * s.distance * (1 - 0.356 * enclosure)
    const echo = this.echo,
      history = this.motorDelay
    const samples = Math.abs(pan) * this.rate * 0.00061
    const lag = Math.floor(samples),
      frac = samples - lag
    const reflectionOffset = Math.floor(echo.length * 0.44)
    const ambient = (0.018 * s.apron + 0.12 * s.wind * s.windDetail) * (0.97 - 0.77 * enclosure)
    const field = s.apron * (1 - 0.81 * enclosure)
    const reflections = s.inside - 0.43 * s.leak
    for (let i = 0; i < left.length; i++) {
      const x = this.noise(),
        y = this.noise()
      const a = this.engine[0].sample(x),
        b = pair ? this.engine[1].sample(y) : 0
      const center = pair ? (a + b) * 0.63 : a
      const side = (a - b) * 0.42 * spread
      const l = this.outdoor[0].sample(
        x,
        s.air,
        s.roll,
        s.rain,
        s.rough,
        s.inside,
        s.jump,
        s.windDetail,
      )
      const r = this.outdoor[1].sample(
        y,
        s.air,
        s.roll,
        s.rain,
        s.rough,
        s.inside,
        s.jump,
        s.windDetail,
      )
      this.whistlePhase = (this.whistlePhase + (368 + 340 * s.air + 29 * x) / this.rate) % 1
      const airTone =
        s.whistle * (0.019 * wave(this.whistlePhase) + 0.007 * wave(2 * this.whistlePhase))
      const servo = this.servos.sample(x, y, s)
      const wheelsL = this.wheels[0].sample(x, s) * s.wheelDetail,
        wheelsR = this.wheels[1].sample(y, s) * s.wheelDetail
      let strikeL = 0,
        strikeR = 0
      for (let j = this.voices - 1; j >= 0; j--) {
        const voice = this.pool[j]
        const signal = voice.sample(0.68 * x + 0.32 * y)
        strikeL += signal * voice.left
        strikeR += signal * voice.right
        if (voice.envelope < 0.0003) {
          this.pool[j] = this.pool[--this.voices]
          this.pool[this.voices] = voice
        }
      }
      this.ambientPhase += (54.8 + 0.29 * y) / this.rate
      const stand =
        field *
        (this.distant.tick(y) * 0.193 +
          0.005 * wave(this.ambientPhase) +
          0.003 * wave(3 * this.ambientPhase))
      const weather = ambient * this.breeze.tick(x)
      const fx = servo + airTone + this.burn.tick(y) * s.fire * 1.7
      const door = this.servos.door + weather * s.leak
      history[this.next] = center
      const idx = (this.next + history.length - lag) % history.length
      const far = history[idx] * (1 - frac) + history[idx ? idx - 1 : history.length - 1] * frac
      if (++this.next === history.length) this.next = 0
      const engineL = (pan > 0 ? far : center) + side
      const engineR = (pan < 0 ? far : center) - side
      const dryL =
        engineL * m * leftLevel +
        (0.79 * l +
          0.21 * r +
          fx +
          weather +
          0.78 * stand +
          doorL * door +
          strikeL +
          0.87 * wheelsL +
          0.13 * wheelsR) *
          s.environment
      const dryR =
        engineR * m * rightLevel +
        (0.79 * r +
          0.21 * l +
          fx +
          weather +
          stand +
          doorR * door +
          strikeR +
          0.87 * wheelsR +
          0.13 * wheelsL) *
          s.environment
      // Short asymmetric cabin reflections and high frequency absorption.
      const reflected = echo[this.write] * reflections
      const delay = echo[(this.write + reflectionOffset) % echo.length] * reflections
      echo[this.write] = 0.5 * (dryL + dryR) + 0.194 * reflected
      this.write = (this.write + 1) % echo.length
      this.cut[0] += filterL * (dryL + 0.225 * reflected - 0.092 * delay - this.cut[0])
      this.cut[1] += filterR * (dryR + 0.21 * delay - 0.081 * reflected - this.cut[1])
      this.pole[0] += 0.002 * (this.cut[0] - this.pole[0])
      this.pole[1] += 0.002 * (this.cut[1] - this.pole[1])
      left[i] = saturate(1.47 * (this.cut[0] - this.pole[0]))
      right[i] = saturate(1.47 * (this.cut[1] - this.pole[1]))
    }
  }
}
if (typeof AudioWorkletProcessor !== 'undefined') {
  class AlpineProcessor extends AudioWorkletProcessor {
    constructor() {
      super()
      this.mixer = new FlightMixer(sampleRate)
      this.port.onmessage = ({ data }) => this.mixer.set(data)
    }
    process(inputs, outputs) {
      if (outputs[0]?.length === 2) this.mixer.process(outputs[0][0], outputs[0][1])
      return true
    }
  }
  registerProcessor('alpine-propulsion', AlpineProcessor)
}
