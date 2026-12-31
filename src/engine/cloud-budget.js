// Keep the scene, cockpit, HUD and distance samples at the selected quality.
// Only vary the number of camera rays and only in sustained heavy weather.
const scales = [1, 0.88, 0.76, 0.65, 0.56]

export class CloudBudget {
  constructor(gl) {
    this.gl = gl
    this.timer = gl?.getExtension('EXT_disjoint_timer_query_webgl2')
    this.query = this.timer && gl.createQuery()
    this.frame = 0
    /** @type {number | null} */
    this.gpu = null
    this.level = 0
    this.previous = 0
    this.window = 0
    this.slow = 0
    this.fast = 0
    this.count = 0
    this.clock = 0
    this.quality = 0
    this.pending = false
    this.timing = false
    this.started = 0
    this.reset(0)
  }
  reset(now) {
    this.level = 0
    this.previous = now
    this.gpu = null
    this.restart(now)
  }
  restart(now) {
    this.window = now
    this.slow = 0
    this.fast = 0
    this.count = 0
  }
  sample(now, quality, gpu) {
    const dt = now - this.previous
    this.previous = now
    const measured = gpu != null && gpu > 0
    const maxDt = this.query && measured ? 600 : 100
    if (dt < 1 || dt > maxDt) {
      this.restart(now)
      return
    }
    // When timing queries are unavailable use only repeated long frames.
    // A display locked at 60 Hz should not trigger the fallback on its own.
    if (measured ? gpu > 8.5 || (gpu > 6.2 && dt > 19) : dt > 18) this.slow++
    if (measured ? gpu < 5.8 && dt < 18 : dt < 12) this.fast++
    this.count++
    const age = now - this.window
    const minCount = this.query && measured ? 4 : 20
    if (age < 1050 || this.count < minCount) return
    const limit = [4, 3, 4, 3][quality] ?? 3
    if (this.slow > this.count * 0.43 && this.level < limit) {
      this.level++
    } else if (this.fast > this.count * 0.82 && this.level > 0) {
      if (age < 4200) return
      this.level--
    } else {
      this.restart(now)
      return
    }
    this.gpu = null
    this.restart(now)
  }
  begin(quality, active, clock) {
    const gl = this.gl
    const now = performance.now()
    const advancing = clock > this.clock && clock - this.clock <= 0.15
    this.clock = clock
    if (quality !== this.quality || !active) {
      this.reset(now)
      this.quality = quality
    }
    if (!active || !advancing) {
      this.previous = now
      return scales[this.level]
    }
    // Poll one outstanding asynchronous result every eight frames. Never
    // wait for the GPU, and drop disjoint samples or stale quality levels.
    let gotSample = false
    if (this.query && (this.frame++ & 7) === 0) {
      const target = this.timer.TIME_ELAPSED_EXT
      if (this.pending && gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE)) {
        const valid = this.started >= this.window && !gl.getParameter(this.timer.GPU_DISJOINT_EXT)
        this.gpu = valid ? gl.getQueryParameter(this.query, gl.QUERY_RESULT) * 1e-6 : null
        this.pending = false
        gotSample = valid && this.gpu != null
      }
      if (!this.pending && !gl.getQuery(target, gl.CURRENT_QUERY)) {
        this.started = now
        this.timing = true
        gl.beginQuery(target, this.query)
      }
    }
    if (!this.query || gotSample) this.sample(now, quality, this.gpu)
    return scales[this.level]
  }
  end() {
    if (!this.timing) return
    this.gl.endQuery(this.timer.TIME_ELAPSED_EXT)
    this.pending = true
    this.timing = false
  }
}
