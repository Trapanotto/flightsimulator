/**
 * Per-frame GPU upload scheduler with priority ordering and cancellation.
 * Keeps asynchronous tile and building mesh arrivals from causing frame spikes.
 */
export class UploadBudget {
  constructor() {
    /** @type {Array<{ key: string | null, priority: number, cost: number, run: () => void, cancel?: () => void }>} */
    this.queue = []
    this.uploaded = 0
    this.deferred = 0
    this.cancelled = 0
    this.lastDrainMs = 0
  }
  get size() {
    return this.queue.length
  }
  /**
   * @param {number} priority Lower value runs first.
   * @param {() => void} run GPU upload callback.
   * @param {(() => void) | undefined} [cancel] Cleanup callback if cancelled or cleared.
   * @param {string | null} [key] Optional identifier for cancelling stale uploads.
   * @param {number} [cost] Relative GPU upload cost (e.g. texture+mipmap > mesh).
   */
  push(priority, run, cancel = undefined, key = null, cost = 1) {
    if (key !== null) this.cancel(key)
    const entry = { key, priority, cost: Math.max(0.25, cost), run, cancel }
    let idx = this.queue.length
    while (idx > 0 && this.queue[idx - 1].priority > priority) idx--
    this.queue.splice(idx, 0, entry)
  }
  /** @param {string} key */
  cancel(key) {
    for (let i = this.queue.length - 1; i >= 0; i--) {
      if (this.queue[i].key === key) {
        const [item] = this.queue.splice(i, 1)
        item.cancel?.()
        this.cancelled++
      }
    }
  }
  clear() {
    while (this.queue.length) {
      const item = this.queue.shift()
      item?.cancel?.()
      this.cancelled++
    }
  }
  /**
   * @param {number} [budgetMs] Max time slice in milliseconds.
   * @param {boolean} [unlimited] Bypass budget cap (used during menu/initial load).
   * @param {number} [maxCost] Max GPU-cost weight to submit in one frame.
   */
  drain(budgetMs = 2.5, unlimited = false, maxCost = Infinity) {
    if (!this.queue.length) {
      this.lastDrainMs = 0
      return 0
    }
    const start = performance.now()
    let count = 0
    let spent = 0
    while (this.queue.length) {
      const item = this.queue.shift()
      if (!item) continue
      item.run()
      count++
      spent += item.cost
      this.uploaded++
      if (!unlimited && count >= 1 && (performance.now() - start >= budgetMs || spent >= maxCost)) break
    }
    if (this.queue.length) this.deferred += this.queue.length
    this.lastDrainMs = performance.now() - start
    return count
  }
}
