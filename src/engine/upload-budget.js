/**
 * Per-frame GPU upload scheduler with priority ordering and cancellation.
 * Keeps asynchronous tile and building mesh arrivals from causing frame spikes.
 */
export class UploadBudget {
  constructor() {
    /** @type {Array<{ key: string | null, priority: number, run: () => void, cancel?: () => void }>} */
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
   */
  push(priority, run, cancel = undefined, key = null) {
    if (key !== null) this.cancel(key)
    const entry = { key, priority, run, cancel }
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
   */
  drain(budgetMs = 2.5, unlimited = false) {
    if (!this.queue.length) {
      this.lastDrainMs = 0
      return 0
    }
    const start = performance.now()
    let count = 0
    while (this.queue.length) {
      const item = this.queue.shift()
      item?.run()
      count++
      this.uploaded++
      if (!unlimited && count >= 1 && performance.now() - start >= budgetMs) break
    }
    if (this.queue.length) this.deferred += this.queue.length
    this.lastDrainMs = performance.now() - start
    return count
  }
}
