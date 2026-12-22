// Local QA over the previously visited old town. All external connections
// are blocked. The only sources here are this test profile's HTTP cache and
// the game itself on localhost. Never substitute synthetic buildings.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { offline, cached } from './offline.js'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
assert.ok(cached && offline.proxy && process.env.CACHE_ONLY === '1')
const id = process.env.SCENE ?? 'tower'
const earlier = process.argv.includes('--before')
const port = id === 'tower' ? 4542 : 4624
const server = await createServer({
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'arrival',
      enforce: 'pre',
      transform(src, file) {
        if (file.endsWith('/src/world/world.js'))
          return src.replace('const streamOptions = {}', 'const streamOptions = { rate: 250 }')
        if (earlier && file.endsWith('/src/world/stream-city.js'))
          return src.replace(/t\.intro\s*\?\?\s*1380/, '1380')
        if (earlier && file.endsWith('/src/world/city.js'))
          return src.replace(/const maxStep\s*=.*/, 'const maxStep=.08')
        if (earlier && file.endsWith('/src/engine/landlight.js'))
          return src.replace('buildings?.transitioning ? 82 : 253', '253')
        if (earlier && file.endsWith('/src/engine/mirror.js'))
          return src.replace('buildings?.transitioning ? 64 : 118', '118')
        if (!file.endsWith('/src/main.js')) return
        return (
          "import {traceCity} from '/tests/urban-trace.js'\n" +
          src
            .replace(
              '  requestAnimationFrame(render)',
              '  window.frameStats?.()\n  requestAnimationFrame(render)',
            )
            .replace(
              'function cameras(aspect, dt) {',
              `function cameras(aspect, dt) {
    if(window.aim){
      const [x,y,z,h,p,t]=window.aim
      const cam={...basis(h,p),aspect,tan:t,pos:[x,y,z]}
      return {cam,dir:cam}
    }`,
            ) +
          `
    traceCity(buildings,sky)
    window.look=([hour,...p])=>{settings.hour=hour;window.aim=p;app.flight.pos=p.slice(0,3);now=3.25}
    app.place={...places.find(t=>t.name==='Zürichsee'),lon:8.5434,lat:47.3684,alt:495,heading:335}
    Object.assign(settings,{quality:1,sound:false,wind:0,weather:1,hour:14})
    app.still=true;app.reset();app.view=2;app.showcase.update=()=>{}
    window.look([15.7,0,495,0,-.435,-.225,.415])
    window.statusView=()=>({net:world.stream.stats(),count:buildings.tiles.size,low:buildings.distant.tiles.size,detail:[...buildings.tiles.values()].filter(t=>t.buildings&&t.reveal>.97).length,world:world.loaded,err:gl.getError()})
   `
        )
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launchPersistentContext('.playwright/' + id + '-cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1480, height: 900 },
  ...offline,
})
const p = browser.pages()[0],
  errors = []
p.on('pageerror', (e) => {
  console.log(e.message)
  errors.push(e.message)
})
p.on('console', (m) => {
  if (/WebGL:|GL_INVALID|INVALID_OPERATION/.test(m.text())) errors.push(m.text())
})
const shots = []
try {
  await p.goto(server.resolvedUrls.local[0])
  await p.waitForFunction(() => !!window.statusView, null, { timeout: 12000 })
  await p.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
  await p
    .waitForFunction(() => window.statusView().detail > 40, null, { timeout: 9500 })
    .catch(() => {})
  const data = await p.evaluate(() => window.statusView())
  console.log(data)
  assert.ok(data.world > 0 && data.detail >= 4, 'Lokaler Cache für die Ansicht unvollständig')
  await p.waitForTimeout(2400)
  const trace = await p.evaluate(() => window.readTrace())
  trace.mode = earlier ? 'fixed-1380' : 'adaptive'
  console.log(trace.summary)
  writeFileSync('.playwright/' + (process.env.SET ?? 'houses') + '-trace.json', JSON.stringify(trace))
  assert.ok(trace.summary.tiles > 0 && trace.summary.frames > 0)
  if (!earlier) assert.ok(trace.summary.maxStep <= 0.0411)
  const angles = [
    ['altstadt', [15.7, 0, 495, 0, -0.435, -0.225, 0.415]],
    ['links', [15.25, -73, 427, -89, -1.73, -0.08, 0.305]],
    ['rechts', [16.75, -61, 432, -217, 1.41, -0.12, 0.385]],
    ['abend', [20.4, -73, 427, -89, -1.73, -0.08, 0.305]],
    ['nacht', [21.26, -61, 425, -217, 1.41, -0.12, 0.385]],
    ['ufer', [19.81, -55, 416, -178, 0.96, 0.06, 0.287]],
    ['flanieren', [16.5, -66, 419, -146, -1.04, -0.168, 0.304]],
    ['kai', [16.45, -90, 417, -161, -0.25, -0.214, 0.314]],
    ['laternen', [20.6, -71, 417, -128, -1.09, -0.14, 0.276]],
    ['nah', [20.1, -52, 422, -173, 1.24, -0.083, 0.198]],
  ]
  for (const [name, angle] of angles) {
    await p.evaluate((a) => window.look(a), angle)
    await p.waitForTimeout(620)
    await p.screenshot({
      path: '.playwright/' + (process.env.SET ?? 'houses') + '-' + name + '.jpg',
      quality: 96,
    })
    shots.push({ name, angle, ...(await p.evaluate(() => window.statusView())) })
  }
  assert.ok(shots.every((m) => m.err === 0))
  assert.deepEqual(errors, [])
  writeFileSync(
    '.playwright/' + (process.env.SET ?? 'houses') + '.json',
    JSON.stringify(shots, null, 2),
  )
} finally {
  await browser.close()
  await server.close()
}
