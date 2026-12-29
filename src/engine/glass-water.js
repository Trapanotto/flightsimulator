import { clamp } from './math.js'

// Metres in the plane of the glass, centred ahead of the pilot.
// The blade starts at the lower left and sweeps clockwise from its pivot.
export const blade = { x: 0.155, y: -0.207, root: 0.118, tip: 0.528, parked: 0.048, travel: 1.945 }
export const glassCapacity = 5120
export const sweepResolution = 192
const modes = ['Automatik', 'Aus', 'Intervall', 'Langsam', 'Schnell']
const equipped = new Set(['liner', 'twin', 'heli'])
const angleAt = (phase) => blade.parked + 0.5 * blade.travel * (1 - Math.cos(phase * 2 * Math.PI))

export function glassFlow(dir, speed, wind, axis = [1, 0.17]) {
  // Project gravity and wind onto the raked pane in body coordinates.
  // Air speed is already relative to the airmass. Keep the gust component
  // small at cruise and let the boundary layer fan out to the sides.
  const a = clamp(speed / 108, 0, 2)
  const lateral = (wind * (axis[0] * dir.r[0] + axis[1] * dir.r[2])) / (1 + 2.2 * a)
  return {
    across: -0.118 * dir.r[1] + 0.0057 * lateral,
    along: -0.118 * (dir.u[1] - 0.64 * dir.f[1]) + 0.015 * a + 0.53 * a * a,
    fan: 0.22 * a,
    air: a,
  }
}

export class Wiper {
  constructor(id) {
    this.present = equipped.has(id)
    this.mode = 0
    this.phase = 0
    this.angle = blade.parked
    this.trace = new Float32Array(sweepResolution)
    this.sweep = new Uint8Array(this.trace.length)
    this.run = 0
    this.pause = 0
    this.rate = 0
    this.wet = 0
  }
  cycle(master) {
    if (!this.present) return 'Dieses Flugzeug hat keinen Scheibenwischer'
    this.mode = (this.mode + 1) % modes.length
    this.pause = 0
    return 'Scheibenwischer · ' + modes[this.mode] + (master ? '' : ' · Batterie aus')
  }
  step(dt, rain, power) {
    if (!this.present || dt <= 0) return
    this.wet += (rain - this.wet) * Math.min(1, dt * (rain > this.wet ? 4.1 : 1.8))
    const fade = Math.exp(-1.08 * dt)
    for (let i = 0; i < this.trace.length; i++) this.trace[i] *= fade
    if (!power) return
    const mode = this.mode || (this.wet < 0.05 ? 1 : this.wet < 0.39 ? 2 : this.wet < 0.89 ? 3 : 4)
    this.pause = Math.max(0, this.pause - dt)
    if (!this.run && (mode === 1 || (mode === 2 && this.pause > 0))) return
    // Finish the return stroke even after the selector is turned off.
    if (!this.run) {
      this.run = mode
      this.rate = mode === 4 ? 0.862 : 0.584
    }
    this.phase += dt * this.rate
    const start = this.angle
    if (this.phase >= 1) {
      this.pause = mode === 2 ? 2.67 : 0
      this.phase = 0
      this.run = 0
    }
    this.angle = angleAt(this.phase)
    // Record the actual arc. A power cut freezes the blade, while fine
    // droplets return gradually to the swept area on either side.
    const k = this.trace.length / blade.travel
    const lo = Math.floor((Math.min(start, this.angle) - blade.parked) * k)
    const hi = Math.ceil((Math.max(start, this.angle) - blade.parked) * k)
    this.trace.fill(1, lo, hi)
  }
}

// A pool keeps individual drops across camera changes and dry gaps between
// showers. A coarse spatial index catches encounters with moving beads.
export class GlassWater {
  constructor(id) {
    this.wiper = new Wiper(id)
    this.water = 0
    this.pool = []
    this.count = 0
    this.index = new Int32Array(202 * 64)
    this.seed = 21867
    this.carry = 0
  }
  random() {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0
    return this.seed / 4294967296
  }
  birth(air) {
    if (this.count === glassCapacity) return
    const d = (this.pool[this.count++] ??= {})
    const s = this.random()
    d.x = (this.random() - 0.5) * (this.random() < 0.67 ? 1.16 : 3.1)
    d.y = this.random() * 0.932 - 0.362
    d.r = 0.00083 + 0.00443 * s * s * s
    d.vx = d.vy = 0
    d.seed = this.random()
    d.rivulet = this.random() ** 2
    d.pin = (this.random() ** 2 * 1.26) / (1 + 0.86 * air)
    d.age = 0
    d.life = (1.65 + this.random() * 4.23) / (1 + 1.35 * air)
  }
  remove(i) {
    const dead = this.pool[i]
    this.pool[i] = this.pool[--this.count]
    this.pool[this.count] = dead
  }
  step(dt, rain, flow, power) {
    if (dt <= 0) return
    const n = Math.ceil(dt * 30)
    for (let i = 0; i < n; i++) this.tick(dt / n, rain, flow, power)
  }
  tick(dt, rain, flow, power) {
    const w = this.wiper
    const start = w.angle
    w.step(dt, rain, power)
    const lo = Math.min(start, w.angle) - 0.014,
      hi = Math.max(start, w.angle) + 0.014
    const { air, across, along, fan } = flow
    this.water += (rain - this.water) * Math.min(1, dt * (rain > this.water ? 2.1 : 0.56 + 0.49 * air))
    this.carry += dt * rain * (1375 + 1470 * air)
    while (this.carry >= 1) {
      this.carry--
      this.birth(air)
    }
    this.index.fill(-1)
    for (let i = 0; i < this.count;) {
      const d = this.pool[i]
      d.age += dt
      if (d.age > d.life || Math.abs(d.x) > 1.56 || d.y < -0.372 || d.y > 0.615) {
        this.remove(i)
        continue
      }
      if (d.age > d.pin) {
        const free = clamp((d.r - 0.0011) * 242, 0.035, 1.65)
        const velocity = free * (0.37 + 0.94 * d.seed)
        const yVelocity = along * velocity
        // Air wraps around the side windows and follows the roofline.
        const side = clamp((Math.abs(d.x) - 0.46) * 5)
        const vx = (across + d.x * fan + side * Math.sign(d.x) * air * 0.64) * velocity
        const wander = 0.027 * Math.sin(73 * d.y + 12 * d.age + d.seed * 17) * free
        d.vx += (vx + wander - d.vx) * dt * 18
        d.vy += (yVelocity * (1 - side * 0.8) - d.vy) * dt * 18
        d.x += d.vx * dt
        d.y += d.vy * dt
      }
      if (w.present && Math.abs(d.x) < 0.525 && d.y > blade.y - 0.014) {
        const x = blade.x - d.x,
          y = d.y - blade.y
        const r2 = x * x + y * y
        if (r2 < blade.tip ** 2 && r2 > blade.root ** 2) {
          const angle = Math.atan2(y, x)
          if (angle >= lo && angle <= hi) {
            // A little water is pushed out to the turning edge of the blade.
            if (d.r > 0.0039 && d.seed > 0.78) {
              d.x = blade.x - (blade.tip + 0.006) * Math.cos(w.angle)
              d.y = blade.y + (blade.tip + 0.006) * Math.sin(w.angle)
              d.pin = d.age + 0.09
              d.r *= 0.76
            } else {
              this.remove(i)
              continue
            }
          }
        }
      }
      const bin = Math.floor((d.x + 1.61) * 62) + Math.floor((d.y + 0.39) * 62) * 202
      const neighbour = this.index[bin]
      if (neighbour >= 0) {
        const b = this.pool[neighbour]
        if ((b.x - d.x) ** 2 + (b.y - d.y) ** 2 < (0.92 * (d.r + b.r)) ** 2) {
          const volume = d.r ** 3
          const sum = volume + b.r ** 3
          b.x += ((d.x - b.x) * volume) / sum
          b.y += ((d.y - b.y) * volume) / sum
          b.r = Math.min(0.0079, Math.cbrt(sum))
          b.pin = 0
          b.life = Math.max(b.life, b.age + 0.47)
          this.remove(i)
          continue
        }
      }
      this.index[bin] = i++
    }
  }
}
