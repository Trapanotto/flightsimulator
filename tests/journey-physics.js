import assert from 'node:assert/strict'
import { localGrid } from '../src/engine/math.js'
import { tour, departureSpot, Voyage } from '../src/flight/voyage.js'
import { launch, fleet } from '../src/flight/data.js'
import { Flight } from '../src/flight/flight.js'
import { journeyInput } from './voyage-pilot.js'
import { samplePath } from '../src/ui/route-profile.js'
const plan = { ...tour(), start: 1 }
const spot = launch(departureSpot(plan), plan.start)
const f = new Flight(fleet[0], spot, plan.start)
const c = new Voyage(plan, f, localGrid(spot.lon, spot.lat))
const app = { flight: f, circuit: c }
const controls = { pitch: 0, roll: 0, yaw: 0, power: 0, trim: 0, brake: 0 }
const s = { wind: 0, weather: 1, assist: true }
const heights = await samplePath(c.path, new AbortController().signal, 12)
assert.ok(
  heights.every((p) => Number.isFinite(p.h)),
  'Das Höhenprofil ist unvollständig.',
)
let prev = -1
for (let i = 0; i < 450000; i++) {
  const remain = c.guidance(f).remaining
  const j = Math.max(
    0,
    Math.min(heights.length - 1, Math.round((1 - remain / c.path.total) * (heights.length - 1))),
  )
  const h = remain > c.path.total - 3700 ? 424 : remain < 1150 ? 1707 : heights[j].h
  f.step(1 / 120, journeyInput(app, controls), s, h)
  c.update(f)
  if (prev !== c.index || f.crashed || f.touchdown) {
    prev = c.index
    console.log(
      c.index,
      ...[f.distance, f.speed, f.pos[1], h, c.guidance(f).side, f.vs].map((i) => Math.round(i)),
      c.target.label,
    )
  }
  if (f.crashed || f.touchdown) break
}
assert.ok(
  !f.crashed && c.result?.success,
  JSON.stringify({ pos: f.pos, vs: f.vs, at: c.index, result: c.result }),
)
assert.equal(c.visited, c.points.length - 1)
