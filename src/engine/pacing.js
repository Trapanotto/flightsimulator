import { QUALITY_TIERS, clampQuality } from '../core/quality.js'

// Resolution that follows the device. A phone slows down when it gets warm;
// fewer pixels keep the controls responsive without another quality level.
const slow = 1000 / 38
const quick = 1000 / 55
const smallest = 0.48

export class Pacer {
  constructor(windowFrames = 45) {
    this.windowFrames = Math.max(15, windowFrames)
    this.scale = 1
    this.floor = 0
    /** @type {{ from: number, before: number } | null} */
    this.trial = null
    this.hopeless = 0
    this.ceiling = 1
    this.sum = 0
    this.count = 0
    this.calm = 0
    this.vsyncProbed = false
  }
  reset() {
    this.scale = 1
    this.floor = 0
    this.trial = null
    this.hopeless = 0
    this.ceiling = 1
    this.vsyncProbed = false
    this.restart()
  }
  restart() {
    this.sum = this.count = 0
    this.calm = 0
  }
  // Fewer pixels do not help any more: the scene itself has to become simpler.
  get exhausted() {
    return this.hopeless >= 5
  }
  // Returns the share of the full width and height for the next frame.
  frame(ms) {
    // A pause, a new tab or a loading step says nothing about the load.
    if (!(ms > 0) || ms > 250) {
      this.restart()
      return this.scale
    }
    this.sum += ms
    if (++this.count < this.windowFrames) return this.scale
    const mean = this.sum / this.count
    this.sum = this.count = 0
    if (this.trial) {
      // The processor was the limit, not the pixels: take the sharp picture.
      // At a 60 Hz VSync plateau (~33.3 ms), probe one deeper step before giving up.
      const { from, before } = this.trial
      this.trial = null
      if (mean > before * 0.95) {
        if (Math.abs(before - 33.33) < 2.2 && from > 0.75 && !this.vsyncProbed) {
          this.vsyncProbed = true
          const deeper = Math.max(smallest, from * 0.72)
          if (deeper < this.scale) {
            this.trial = { from, before }
            this.scale = deeper
            return this.scale
          }
        }
        this.scale = this.floor = from
        this.hopeless++
        return this.scale
      }
      this.vsyncProbed = false
    }
    if (mean > slow) {
      this.calm = 0
      const next = Math.max(smallest, this.floor ?? 0, this.scale * 0.85)
      if (next < this.scale) {
        this.trial = { from: this.scale, before: mean }
        this.ceiling = this.scale * 0.95
        this.scale = next
      } else this.hopeless++
    } else this.hopeless = 0
    if (mean < quick && ++this.calm > 8 && this.scale < this.ceiling) {
      this.calm = 0
      this.scale = Math.min(this.ceiling, this.scale * 1.08)
    }
    return this.scale
  }
}

// Shared memory graphics and software renderers start with the light setting.
// Browsers may hide the name, then the pacer has to find out.
export function weakGraphics(name) {
  return (
    /swiftshader|llvmpipe|softpipe|basic render|mali|adreno|powervr|videocore|xclipse|immortalis|geforce mx|gt \d{3}m|radeon\s+vega|virgl|svga|tegra|vivante/i.test(
      name,
    ) ||
    (/intel/i.test(name) && !/\barc\b/i.test(name)) ||
    /radeon(\(tm\))? (r[2-7] |vega \d+ )?graphics/i.test(name)
  )
}
export function lowMemoryDevice(nav = typeof navigator !== 'undefined' ? navigator : null) {
  const mem = /** @type {any} */ (nav)?.deviceMemory
  const cores = nav?.hardwareConcurrency
  return Boolean((mem && mem <= 4) || (cores && cores <= 4))
}
export function graphicsName(gl) {
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER))
}
// Phones and tablets without a mouse.
export function handheld(match = (q) => matchMedia(q).matches) {
  return match('(pointer: coarse)') && !match('(any-pointer: fine)')
}
// Device pixels per CSS pixel. Upright phones are limited by their area.
export function renderScale({ width, height, density, quality, mobile, pace = 1 }) {
  const tier = QUALITY_TIERS[clampQuality(quality)]
  let limit = Math.min(density, tier.maxWidth / width)
  if (mobile) limit = Math.min(limit, Math.sqrt(tier.mobilePixels / (width * height)))
  return limit * pace
}
