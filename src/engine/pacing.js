// Resolution that follows the device. A phone slows down when it gets warm;
// fewer pixels keep the controls responsive without another quality level.
const slow = 1000 / 38
const quick = 1000 / 55
const smallest = 0.55

export class Pacer {
  constructor() {
    this.reset()
  }
  reset() {
    this.scale = 1
    this.ceiling = 1
    this.restart()
  }
  restart() {
    this.sum = this.count = 0
    this.calm = 0
  }
  // Returns the share of the full width and height for the next frame.
  frame(ms) {
    // A pause, a new tab or a loading step says nothing about the load.
    if (!(ms > 0) || ms > 250) {
      this.restart()
      return this.scale
    }
    this.sum += ms
    if (++this.count < 45) return this.scale
    const mean = this.sum / this.count
    this.sum = this.count = 0
    if (this.trial) {
      // The processor was the limit, not the pixels: take the sharp picture.
      const { from, before } = this.trial
      this.trial = null
      if (mean > before * 0.95) {
        this.scale = this.floor = from
        return this.scale
      }
    }
    if (mean > slow) {
      this.calm = 0
      const next = Math.max(smallest, this.floor ?? 0, this.scale * 0.85)
      if (next < this.scale) {
        this.trial = { from: this.scale, before: mean }
        this.ceiling = this.scale * 0.95
        this.scale = next
      }
    } else if (mean < quick && ++this.calm > 8 && this.scale < this.ceiling) {
      this.calm = 0
      this.scale = Math.min(this.ceiling, this.scale * 1.08)
    }
    return this.scale
  }
}

// Phones and tablets without a mouse.
export function handheld(match = (q) => matchMedia(q).matches) {
  return match('(pointer: coarse)') && !match('(any-pointer: fine)')
}
const widths = [1440, 2240, 3840]
const pixels = [0.92e6, 1.9e6, 3.7e6]
// Device pixels per CSS pixel. Upright phones are limited by their area.
export function renderScale({ width, height, density, quality, mobile, pace = 1 }) {
  const limits = [density, widths[quality] / width]
  if (mobile) limits.push(Math.sqrt(pixels[quality] / (width * height)))
  return Math.min(...limits) * pace
}
