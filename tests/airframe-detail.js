import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { offline } from './offline.js'

assert.ok(offline.proxy, 'Run node tests/airframe-detail.js --profile')
const server = await createServer({
  server: { host: '127.0.0.1', port: 4863, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'airframe-detail',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/world/world.js'))
          return (
            "import {replayFetch} from '/tests/route-fixture.js'\n" +
            src.replace('await fetch(url,', 'await replayFetch(url,')
          )
        if (id.endsWith('/src/main.js'))
          return (
            src.replace(
              'function cameras(aspect, dt) {',
              `function cameras(aspect, dt) {
        if(window.airPose){
          const [anchor,heading,pitch,distance,tan]=window.airPose
          const dir=basis(app.flight.heading)
          const cam={...basis(app.flight.heading+heading,pitch),aspect,tan}
          cam.pos=sub(add(app.flight.pos,orient(dir,anchor)),mul(cam.f,distance))
          return {cam,dir}
        }`,
            ) +
            `
        window.frameDetail = ([index,...pose]) => {
          app.spec = fleet[index]
          app.start = 0
          reset()
          const f = app.flight
          if (f.spec.id==='sail') f.systems.fleet.spoiler=100
          if (f.spec.id==='liner') {
            f.throttle=0
            f.systems.fleet.spoilers=true
          }
          window.airPose=pose
        }
        window.frameStatus = () => {
          const f=app.flight, s=f.systems.fleet
          const m=aircraft.model.geometry.body
          const tags = new Set()
          for(let i=9;i<m.v.length;i+=12) tags.add(m.v[i])
          return {id:aircraft.id, triangles:m.i.length/3, deploy:s?.extension ?? s?.deployment, tags:[...tags], error:gl.getError()}
        }`
          )
      },
    },
  ],
})
await server.listen()
const context = await chromium.launchPersistentContext('', {
  channel: 'msedge',
  headless: true,
  serviceWorkers: 'block',
  viewport: { width: 1240, height: 760 },
  ...offline,
})
const errors = []
await context.route('**/*', (r) =>
  new URL(r.request().url()).origin === 'http://127.0.0.1:4863' ? r.continue() : r.abort(),
)
const page = context.pages()[0]
page.on('pageerror', (e) => {
  console.error(e.message)
  errors.push(e.message)
})
page.on('console', (m) => {
  if (/GL_INVALID|INVALID_OPERATION|WebGL:/.test(m.text())) errors.push(m.text())
})
try {
  await page.goto(server.resolvedUrls.local[0])
  await page.waitForSelector('#load', { state: 'hidden', timeout: 90000 })
  await page.click('#fly')
  await page.waitForSelector('#flightbar', { timeout: 60000 })
  await page.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
  for (const [id, ...pose] of [
    ['sail', 4, [3.35, -0.11, -0.55], -0.55, -0.27, 5, 0.199],
    ['liner', 5, [7.5, -0.3, 1.5], -2.47, -0.35, 16, 0.259],
    ['heli', 3, [0, 0, 0], -1.27, -0.17, 14, 0.314],
    ['twin', 6, [0, 0, 0], -2.61, -0.15, 22, 0.324],
    ['sport', 1, [0, 0, 0], -2.46, -0.484, 15, 0.28],
    ['bi', 7, [0, 0, 0], -2.26, -0.15, 8, 0.29],
    ['jet', 2, [0, 0, 0], -2.49, -0.2, 22, 0.29],
    ['extra', 8, [0, 0, 0], -2.24, -0.42, 10, 0.3],
    ['falcon', 0, [0, 0, 0], -2.1, -0.4, 16, 0.3],
  ]) {
    await page.evaluate((pose) => window.frameDetail(pose), pose)
    await page.waitForFunction((id) => window.frameStatus().id === id, id)
    if (id === 'sail' || id === 'liner')
      await page.waitForFunction(() => window.frameStatus().deploy > 0.8)
    await page.waitForTimeout(450)
    const state = await page.evaluate(() => window.frameStatus())
    assert.equal(state.error, 0)
    if (id === 'sail') assert.ok(state.tags.includes(16))
    if (id === 'liner') assert.ok(state.tags.includes(15) && state.tags.includes(13))
    if (id === 'heli') assert.ok(state.tags.includes(14))
    console.log(id, state.triangles, state.deploy)
    await page.screenshot({ path: '.playwright/detail-' + id + '.jpg', quality: 92 })
  }
  assert.deepEqual(errors, [])
} finally {
  await context.close()
  await server.close()
}
