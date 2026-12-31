/**
 * Memoized dynamic import wrapper with zero per-call allocation once resolved.
 * @template T
 * @param {() => Promise<T>} loader
 */
export function lazyImport(loader) {
  /** @type {T | null} */
  let resolved = null
  /** @type {Promise<T> | null} */
  let promise = null
  return {
    get value() {
      return resolved
    },
    get loading() {
      return promise !== null
    },
    load() {
      return (promise ??= loader().then((val) => (resolved = val)))
    },
  }
}

/**
 * Lazy WebGL2 subsystem singleton constructed on demand once its chunk is loaded.
 * @template T
 * @param {WebGL2RenderingContext} gl
 * @param {() => Promise<new (...args: any[]) => T>} loader
 * @param {any[]} ctorArgs
 */
export function lazyGlInstance(gl, loader, ...ctorArgs) {
  /** @type {(new (...args: any[]) => T) | null} */
  let Cls = null
  /** @type {Promise<any> | null} */
  let promise = null
  /** @type {T | null} */
  let instance = null
  const prefetch = () => (promise ??= loader().then((c) => (Cls = c)))
  return {
    get value() {
      return instance
    },
    prefetch,
    ensure() {
      if (instance) return instance
      if (Cls) return (instance = new Cls(gl, ...ctorArgs))
      void prefetch()
      return null
    },
  }
}

/**
 * Schedule non-critical background work during idle time.
 * Skips scheduling immediately when `skip` is true (e.g. Save-Data / 2G links).
 * @param {() => void} task
 * @param {{ delayMs?: number, timeoutMs?: number, skip?: boolean }} [options]
 * @returns {() => void} cancel function
 */
export function scheduleIdleTask(task, { delayMs = 1400, timeoutMs = 2000, skip = false } = {}) {
  if (skip) return () => {}
  let cancelled = false
  /** @type {number | null} */
  let idleId = null
  const timer = setTimeout(() => {
    if (cancelled) return
    const ric = typeof requestIdleCallback === 'function' ? requestIdleCallback : null
    if (ric) {
      idleId = ric(
        () => {
          idleId = null
          if (!cancelled) task()
        },
        { timeout: timeoutMs },
      )
    } else {
      task()
    }
  }, delayMs)
  return () => {
    cancelled = true
    clearTimeout(timer)
    if (idleId !== null && typeof cancelIdleCallback === 'function') {
      cancelIdleCallback(idleId)
      idleId = null
    }
  }
}
