import type { Quality } from '../core/contracts.ts'

const STEPS = [1, 0.9, 0.8, 0.7, 0.6, 0.5]
const REFRESH = [30, 48, 60, 72, 75, 90, 100, 120, 144, 165, 240]
const WINDOW = 40
/** Frame time that counts as smooth, even on faster displays. */
const GOAL = 1000 / 60

/**
 * Adaptive resolution. Judges the median of short windows of frame times, lowers quickly,
 * raises slowly, and backs off exponentially when a higher setting has failed before, so
 * the picture settles instead of oscillating.
 */
export class Pacing {
  private readonly times = new Float64Array(WINDOW)
  private readonly sorted = new Float64Array(WINDOW)
  private n = 0
  private settle = 800
  /** Position on the ladder: scale steps first, then emergency levels. */
  private rung = 0
  private readonly last = STEPS.length + 1
  private slow = 0
  private good = 0
  private failedRung = -1
  private patience = 6000
  private sinceRaise = Infinity
  private atBottom = 0
  /** Rung and median before the first of a series of reductions, to detect a frame cap. */
  private probeRung = -1
  private probeMedian = 0
  /** Frame time the browser enforces regardless of load (low-power mode), 0 = none known. */
  private cap = 0
  private interval = GOAL
  private readonly allowLower: boolean

  constructor(quality: Quality) {
    this.allowLower = quality.tier > 0
  }

  get scale(): number {
    return STEPS[Math.min(this.rung, STEPS.length - 1)]
  }
  get level(): number {
    return Math.max(0, this.rung - STEPS.length + 1)
  }
  /** Even the lowest setting of this tier has been too slow for several seconds. */
  get suggestLowerTier(): boolean {
    return this.allowLower && this.atBottom > 4000
  }
  /** Estimated refresh interval of the display in ms. */
  get refreshInterval(): number {
    return this.interval
  }

  frame(dtMs: number, visible: boolean) {
    if (!visible || !(dtMs > 0) || dtMs > 1000) {
      // Tab switch or a stall: start over and let things calm down.
      this.n = 0
      this.settle = 800
      return
    }
    if (this.settle > 0) {
      this.settle -= dtMs
      return
    }
    this.sinceRaise += dtMs
    this.times[this.n++] = dtMs
    if (this.n < WINDOW) return
    this.n = 0
    const s = this.sorted
    s.set(this.times)
    s.sort()
    this.judge(s[WINDOW >> 1], s[WINDOW >> 3], s[Math.floor(WINDOW * 0.8)])
  }

  private judge(median: number, fast: number, late: number) {
    let total = 0
    for (let i = 0; i < WINDOW; i++) total += this.times[i]
    this.learnInterval(fast, late - fast)
    if (this.cap && median < this.cap * 0.8) this.cap = 0
    const budget = Math.max(GOAL, this.cap)
    // Alternating between one and two refreshes stutters even when the median looks fine.
    if (median > budget * 1.17 || late > budget * 1.6) {
      this.slow++
      this.good = 0
      if (this.rung === this.last) {
        this.atBottom += total
        if (this.atBottom > 2500 && this.isCapped(median, late - fast)) return
      }
      const severe = median > budget * 1.7
      if (this.slow >= (severe ? 1 : 2)) this.lower(median, budget)
      return
    }
    this.slow = 0
    this.atBottom = 0
    this.probeRung = -1
    this.good += total
    if (this.rung === 0) return
    // On fast displays short frame times prove headroom; at 60 Hz only trying tells.
    const headroom = median < budget * 0.62
    const wait = this.rung - 1 === this.failedRung ? this.patience : headroom ? 1200 : 3000
    if (this.good < wait) return
    this.good = 0
    this.rung--
    this.sinceRaise = 0
    this.settle = 250
  }

  private lower(median: number, budget: number) {
    this.slow = 0
    const failed = this.sinceRaise < 5000
    if (failed) {
      // The step up was too much: remember it and wait longer next time.
      if (this.failedRung === this.rung) this.patience = Math.min(this.patience * 2, 240000)
      else this.patience = 30000
      this.failedRung = this.rung
      this.sinceRaise = Infinity
    } else if (this.probeRung < 0) {
      this.probeRung = this.rung
      this.probeMedian = median
    }
    if (this.rung === this.last) return
    // Cost scales with the pixel count; jump straight to the matching step when far off.
    const wanted = this.scale * Math.sqrt(budget / median) * 1.03
    let next = this.rung + 1
    while (!failed && next < STEPS.length - 1 && STEPS[next] > wanted) next++
    this.rung = next
    this.settle = 250
  }

  /**
   * At the bottom with a perfectly steady 30 Hz that never reacted to any reduction: this is a
   * cap of the browser, not load. Accept it and give the picture back.
   */
  private isCapped(median: number, spread: number): boolean {
    if (this.probeRung < 0 || spread > 2.5) return false
    if (Math.abs(median - 1000 / 30) > 1.5 || Math.abs(median - this.probeMedian) > 1.5) return false
    this.cap = 1000 / 30
    this.rung = this.probeRung
    this.probeRung = -1
    this.atBottom = 0
    this.slow = 0
    this.settle = 500
    return true
  }

  private learnInterval(fast: number, spread: number) {
    let best = 0
    for (const hz of REFRESH) if (Math.abs(1000 / hz - fast) < Math.abs(best - fast)) best = 1000 / hz
    if (best < this.interval - 0.5 || (this.good > 10000 && spread < 1.5)) this.interval = best
  }
}
