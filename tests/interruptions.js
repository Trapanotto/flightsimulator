// Offline replay only. At five and two km before threshold and again
// at 500 m keep pending responses in the transport until connectivity
// returns. Separately delay one mandatory tile until the sim pauses.
export const gaps = [5000, 2000, 500].map((distance) => ({ distance, requests: 0, aborted: 0, dt: 0 }))
let suspended
export function simulateLink(app) {
  const f = app.flight,
    c = app.circuit
  if (!c?.plan || c.index < c.points.length - 2) return
  const remain = -c.path.dest.relative(f.pos[0], f.pos[2]).along
  const current = gaps.find((g) => remain <= g.distance && !g.end)
  if (!current) return
  if (!current.start) {
    current.start = f.time
    current.from = remain
    current.maxJump = 0
    suspended = { gap: current, waiters: new Set() }
    console.log('Verbindung unterbrochen bei', Math.round(remain))
  }
  current.dt = f.time - current.start
  if (
    current.dt >= (current.distance === 5000 ? 24 : current.distance === 2000 ? 4 : 11) ||
    app.state === 'paused'
  ) {
    current.end = f.time
    current.to = remain
    for (const resume of suspended.waiters) resume()
    suspended = null
  }
}
export async function waitForLink(signal) {
  if (!suspended) return
  const { gap, waiters } = suspended
  gap.requests++
  await new Promise((resolve, reject) => {
    const abort = () => {
      waiters.delete(resume)
      gap.aborted++
      reject(signal.reason)
    }
    function resume() {
      signal.removeEventListener('abort', abort)
      resolve()
    }
    waiters.add(resume)
    signal.addEventListener('abort', abort, { once: true })
  })
}

export function verticalStep(previous, f) {
  if (!suspended) return
  const { gap } = suspended
  gap.maxJump = Math.max(gap.maxJump, Math.abs(f.pos[1] - previous))
}
