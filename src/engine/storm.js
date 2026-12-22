import { clamp } from './math.js'
import { weatherAt } from './weather-front.js'

// Search the actual rain cores around the aircraft. Some activity may be
// off camera. A quiet area has no bolt or thunder just because a timer fired.
export function stormCore(settings, cam, index, time) {
  let best = -Infinity,
    location = null
  for (let i = 0; i < 89; i++) {
    const angle = 2.39996 * i + index * 1.83
    const radius = 880 + 8600 * (i / 89)
    const dx = Math.sin(angle),
      dz = Math.cos(angle)
    const point = [cam.pos[0] + radius * dx, 0, cam.pos[2] + radius * dz]
    const core = weatherAt(settings, point, time)
    if (core.cell < 0.76 || core.rain < 0.69) continue
    const score =
      0.41 * core.cell + 0.36 * (cam.f[0] * dx + cam.f[2] * dz) - Math.abs(radius - 3400) * 0.000045
    if (score > best) {
      best = score
      location = point
    }
  }
  return location
}

// Storms belong to the simulation clock. A strike stays in world space while
// the listener moves. Never play queued thunder after a reset or preset change.
export class Storm {
  reset() {
    this.start = null
    this.next = null
    this.event = null
    this.index = 0
    this.sound = []
  }
  constructor() {
    this.reset()
  }
  step(time, settings, cam, base, groundAt, onThunder) {
    const off = { pulse: 0, bolt: [0, 0, 0] }
    const front = settings.weather === 6
    const key = front
      ? [settings.frontOffset, settings.frontEpoch, settings.wind].join('/')
      : settings.weather
    if (this.preset !== key) {
      this.reset()
      this.preset = key
    }
    if ((!front && settings.weather !== 5) || !settings.lightning) {
      if (this.next !== null) this.reset()
      return off
    }
    if (this.next === null) this.next = time + 3
    if (time >= this.next) {
      const angle = Math.atan2(cam.f[0], -cam.f[2]) + 0.45 * Math.sin(this.index * 2.7 + 0.65)
      const radius = 3200 + 1430 * Math.cos(this.index * 3.39 + 0.35)
      const point = front
        ? stormCore(settings, cam, this.index, time)
        : [cam.pos[0] + Math.sin(angle) * radius, 0, cam.pos[2] - Math.cos(angle) * radius]
      if (point) {
        point[1] =
          groundAt(point) ?? Math.max(0, (front ? 2880 + (settings.baseShift ?? 0) : base) - 1450)
        this.event = { point, time }
        this.sound.push(this.event)
      }
      this.index++
      this.next = time + (front ? (point ? 17 : 5) : 12) + Math.sin(this.index * 9.21) * 2.7
    }
    this.sound = this.sound.filter(({ point, time: sent }) => {
      const dx = point[0] - cam.pos[0],
        dz = point[2] - cam.pos[2]
      const d = Math.hypot(dx, dz, point[1] - cam.pos[1])
      if ((time - sent) * 343 < d && time - sent < 36) return true
      if (settings.sound && time - sent < 36)
        onThunder(d, clamp((dx * cam.r[0] + dz * cam.r[2]) / Math.max(1, d), -1, 1))
      return false
    })
    if (!this.event) return off
    const age = time - this.event.time
    const pulse = Math.exp(-Math.max(0, age - 0.09) * 7.8)
    return { pulse: age < 0.9 ? pulse : 0, bolt: this.event.point }
  }
}
