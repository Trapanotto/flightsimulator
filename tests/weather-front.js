// Browser-only integration check. The Vite hook freezes controls, positions
// the camera and reads the actual scene uniforms without changing the app.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { weatherAt } from '../src/engine/weather.js'
import { localGrid } from '../src/engine/math.js'
import { places } from '../src/flight/data.js'
const lake = places.find((p) => p.name === 'Brienzersee')
const grid = localGrid(lake.lon, lake.lat)
mkdirSync('.playwright', { recursive: true })
const label = process.env.FRONT_LABEL ?? 'current'
const base = {
  weather: 6,
  wind: 3,
  quality: 1,
  frontOffset: 3,
  frontEpoch: 0,
  hour: 16.25,
  baseShift: 0,
  cloudDepth: 1,
  lightning: false,
}
const shots = [
  // Name, distance along the lake, altitude, heading, pitch, time, preset
  ['bow', 0, 758, 65, 0.071, 0, { hour: 17.5 }],
  ['spray', 0, 758, 65, 0.084, 0, { hour: 18, frontOffset: 4 }],
  ['shore', 0, 758, 62, 0.012, 0, {}],
  ['edge', 1960, 758, 62, 0.022, 19.6, {}],
  ['core', 2650, 758, 62, 0.022, 26.5, {}],
  ['rain', 3000, 758, 62, 0.012, 30, {}],
  ['sun', 6600, 758, 62, 0.012, 66, {}],
  ['back', 6600, 825, 243, 0.033, 66, {}],
  ['shelf', 0, 2120, 15, -0.117, 0, {}],
  ['cliff', 0, 2410, 32, 0.088, 0, { frontOffset: 5, hour: 18.25 }],
  ['side', 0, 1725, 8, 0.088, 0, { frontOffset: 4, hour: 18.25 }],
  ['over', 0, 4670, 17, -0.354, 0, { quality: 2 }],
  ['before', 0, 760, 255, -0.022, 0, { frontOffset: -3 }],
  ['after', 0, 760, 255, -0.022, 303, { frontOffset: -3 }],
  ['low', 0, 760, 62, 0.012, 0, { quality: 0 }],
  ['regular', 0, 760, 62, 0.012, 0, { weather: 1 }],
]
const hook = `
app.place=places.find(t=>t.name==='Brienzersee')
Object.assign(settings,window.base,{sound:false,traffic:false,ships:false,roadTraffic:false})
reset()
app.showcase.update=()=>{}
app.view=2
// The menu does not draw the scene.
window.ready=()=>{
 if(graphicsReady)app.state='paused'
 return graphicsReady&&world.ready&&app.lod>=13
}
window.point=([name,distance,alt,heading,pitch,time,changes])=>{
 Object.assign(settings,window.base,changes)
 const course=62*Math.PI/180
 app.flight.speed=0
 app.flight.pos=[distance*Math.sin(course),alt,-distance*Math.cos(course)]
 window.direction=basis(heading*Math.PI/180,pitch)
 window.sceneTime=time
 window.times=[]
}
window.point(window.initialView)
window.advance=()=>{
 if(!window.samples||window.samples.length>=441)return
 const d=window.samples.length*15
 window.point(['moving',d,758,62,.012,d/100,{}])
 app.flight.speed=100
}
window.capture=(u,ts)=>{
 window.times.push(ts)
 window.output={pos:app.flight.pos,rain:u.rain,wind:u.windSpeed-3,front:u.frontMotion,sun:u.frontSun,mirror:u.mirrorLevel,err:gl.getError(),lost:gl.isContextLost()}
 if(window.samples?.length<441)window.samples.push(window.output)
}
requestAnimationFrame(render)
`
const server = await createServer({
  cacheDir: 'node_modules/.vite-weather-front',
  server: { host: '127.0.0.1', port: 4613, hmr: false, strictPort: true },
  plugins: [
    {
      name: 'weather-camera',
      enforce: 'pre',
      transform(text, id) {
        if (!id.endsWith('/src/main.js')) return
        return text
          .replace(/reset\(\)\s*requestAnimationFrame\(render\)/, hook)
          .replace(
            'function cameras(aspect, dt) {',
            `function cameras(aspect,dt){return {cam:{...window.direction,pos:app.flight.pos,aspect,tan:.447},dir:window.direction}}
 function originalCameras(aspect,dt){`,
          )
          .replace(
            '  simulate(dt, ts)',
            '  simulate(dt, ts)\n  window.advance()\n  now=window.sceneTime',
          )
          .replace(
            '  sky.overlay(uniforms, inside, f.speed, cockpit)',
            '  sky.overlay(uniforms, inside, f.speed, cockpit)\n  window.capture(uniforms,ts)',
          )
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launchPersistentContext('', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1440, height: 810 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const errors = [],
  results = []
try {
  const views = shots.filter(
    ([name]) => !process.env.FRONT_ONLY || process.env.FRONT_ONLY.split(',').includes(name),
  )
  assert.ok(views.length)
  const page = await browser.newPage()
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  page.on('console', (m) => {
    if (/GL_INVALID|INVALID_OPERATION|WebGL:|GLSL|CONTEXT_LOST/.test(m.text())) {
      errors.push(m.text())
      console.error(m.text())
    }
  })
  await page.addInitScript(
    ([base, initialView]) => Object.assign(window, { base, initialView }),
    [base, views[0]],
  )
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  await page.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
  await page.waitForFunction(
    () => window.ready?.() || !!document.querySelector('#error:not([hidden])')?.innerText,
    undefined,
    { timeout: 32000 },
  )
  assert.equal(
    await page.evaluate(() => !!window.ready?.()),
    true,
    await page.locator('#error').innerText(),
  )
  await page.waitForTimeout(3100)
  for (const shot of views) {
    await page.evaluate((shot) => window.point(shot), shot)
    await page.waitForTimeout(2100)
    const [name, , , , , time, settings] = shot
    const result = await page.evaluate(() => {
      const times = window.times
      const deltas = times
        .slice(10)
        .map((t, i) => t - times[i + 9])
        .sort((a, b) => a - b)
      return {
        ...window.output,
        n: times.length,
        median: deltas[Math.floor(deltas.length * 0.5)],
        p95: deltas[Math.floor(deltas.length * 0.95)],
      }
    })
    const local = weatherAt({ ...base, ...settings }, result.pos, time, grid)
    console.log(name, JSON.stringify(result))
    assert.ok(!result.lost && !result.err && result.n > 8)
    assert.ok(Math.abs(local.rain - result.rain) < 0.0001)
    assert.ok(Math.abs(local.wind - result.wind) < 0.0001)
    if (name === 'rain' || name === 'after') assert.ok(local.rain > 0.85)
    if (['sun', 'before', 'shore'].includes(name)) assert.ok(local.rain < 0.01)
    await page.screenshot({ path: '.playwright/front-' + label + '-' + name + '.jpg', quality: 96 })
    results.push({ shot, local, ...result })
    writeFileSync('.playwright/front-' + label + '.json', JSON.stringify({ base, results }, null, 2))
  }
  // Force the render loop through the entire crossing at 15 m intervals.
  // Exercising the speed and camera history catches stale mirror or rain state.
  await page.evaluate(() => {
    window.samples = []
  })
  await page.waitForFunction(() => window.samples.length === 441, undefined, { timeout: 58000 })
  const samples = await page.evaluate(() => window.samples)
  let strongest = 0,
    jump = 0
  for (const [i, s] of samples.entries()) {
    const expected = weatherAt(base, s.pos, i * 0.15, grid)
    assert.ok(!s.err && !s.lost)
    assert.ok(Math.abs(s.rain - expected.rain) < 0.0001)
    assert.ok(Math.abs(s.wind - expected.wind) < 0.0001)
    if (i > 0) jump = Math.max(jump, Math.abs(s.rain - samples[i - 1].rain))
    strongest = Math.max(strongest, s.rain)
  }
  assert.ok(strongest > 0.99 && jump < 0.052 && samples[0].rain === 0 && samples.at(-1).rain === 0)
  console.log('crossing', samples.length, 'samples, maximum rain step', jump)
  writeFileSync(
    '.playwright/front-' + label + '-track.json',
    JSON.stringify({ base, interval: 15, samples }),
  )
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
