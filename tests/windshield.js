// Fully isolated WebGL2 test. The simulation, rain, lighting and cockpit are
// unchanged. Only run the local test profile on the offline runway fixture.
import { offline, cached } from './offline.js'
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
assert.ok(
  process.argv.includes('--profile') && cached && offline.proxy,
  'Test ausschliesslich mit --profile starten',
)
assert.ok(offline.args.some((v) => v.includes('MAP * ~NOTFOUND')))
const port = 4663
const root = 'http://127.0.0.1:' + port
const prefix = '.playwright/glass-' + (process.env.GLASS_LABEL ?? 'current')
mkdirSync('.playwright', { recursive: true })
const test = `
app.place=places.find(p=>p.airport==='LSZH')
app.start=1
app.still=true
Object.assign(settings,{sound:false,weather:3,hour:15.5,wind:7,quality:1,lightning:false})
let steps=0,frameCount=0,clock=0,move=false
const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2')
const queries=[],timings=[],cpuTimes=[]
let measure=false,timer
function beforeGlass(){
 if(!measure)return
 if(ext){
   const q=gl.createQuery()
   gl.beginQuery(ext.TIME_ELAPSED_EXT,q)
   queries.push(q)
 }
 timer=performance.now()
}
function afterGlass(){
 if(measure){
   cpuTimes.push(performance.now()-timer)
   if(ext) gl.endQuery(ext.TIME_ELAPSED_EXT)
 }
 while(queries.length&&gl.getQueryParameter(queries[0],gl.QUERY_RESULT_AVAILABLE)){
    const q=queries.shift()
    if(!gl.getParameter(ext.GPU_DISJOINT_EXT)) timings.push(gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6)
    gl.deleteQuery(q)
 }
}
window.glassStart=(id,options={})=>{
  app.state='flight'
  app.spec=fleet.find(p=>p.id===id)
  Object.assign(settings,{weather:3,hour:15.5,wind:7,quality:1},options)
  reset()
  app.view=1
  app.hud=false
  app.flight.ground=424
  app.flight.systems.panel=true
  app.flight.systems.landing=true
  app.flight.systems.master=true
  clock=steps=0
  move=false
  ui.refresh()
}
window.glassSet=({speed,hour,wind,quality,weather,view,head,tiltUp,turn,lamps,approach})=>{
  if(speed!=null)app.flight.speed=speed
  if(approach){
    const a=app.flight
    a.onGround=false
    a.vs=-.061*a.speed
    a.pos=[-Math.sin(a.heading)*1650,529,Math.cos(a.heading)*1650]
    move=true
  }
  if(view!=null)app.view=view
  if(hour!=null)settings.hour=hour
  if(wind!=null)settings.wind=wind
  if(weather!=null)settings.weather=weather
  if(quality!=null)settings.quality=quality
  if(head)cockpit.head=head
  if(tiltUp!=null)tilt=tiltUp
  if(turn!=null)yaw=turn
  if(lamps!=null)app.flight.systems.landing=lamps
}
window.advance=(frames,b=false)=>{
  measure=b
  steps=frames
}
window.ready=()=>world.ready&&!!world.elevation(app.flight.pos)
window.inspectGlass=()=>{
 const water=sky.windshield.water
 const w=water.wiper
 const list=water.pool.slice(0,water.count)
 const front=list.filter(d=>Math.abs(d.x)<.46&&d.y>-.18&&d.y<.31)
 return {id:app.spec.id,frameCount,steps,clock,mode:w.mode,angle:w.angle,active:w.present,count:water.count,front:front.length,meanVy:front.reduce((s,d)=>s+d.vy,0)/Math.max(1,front.length),lost:gl.isContextLost(),err:gl.getError()}
}
window.stats=()=>({timings,cpuTimes})
reset()
requestAnimationFrame(render)
`
const server = await createServer({
  cacheDir: 'node_modules/.vite-windshield',
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'offline-windshield',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/world.js')) {
          assert.ok(src.includes('await fetch(url,'))
          return (
            "import {replayFetch} from '/tests/route-fixture.js'\n" +
            src
              .replace('await fetch(url,', 'await replayFetch(url,')
              .replace('const streamOptions = {}', 'const streamOptions = {rate:20000}')
          )
        }
        if (!id.endsWith('/src/main.js')) return
        assert.ok(src.includes('sky.overlay(uniforms, inside, f.speed, cockpit)'))
        return src
          .replace(/reset\(\)\s*requestAnimationFrame\(render\)\s*$/, test)
          .replace(
            '  simulate(dt, ts)',
            `  if(app.state==='home')simulate(dt,ts)
      else{
        if(steps>0){
          clock++
          steps--
          if(move){
            const a=app.flight
            a.pos[0]+=Math.sin(a.heading)*a.speed/30
            a.pos[2]-=Math.cos(a.heading)*a.speed/30
            a.pos[1]-=.061*a.speed/30
          }
        }else measure=false
        now=clock/30
        frameCount++
        app.lod=13
      }`,
          )
          .replace('if (!app.drag || app.drag.steer) {', 'if (false) {')
          .replace(
            '  sky.overlay(uniforms, inside, f.speed, cockpit)',
            '  beforeGlass()\n  sky.overlay(uniforms, inside, f.speed, cockpit)\n  afterGlass()',
          )
      },
    },
  ],
})
await server.listen()
let browser
try {
  browser = await chromium.launchPersistentContext('', {
    channel: 'msedge',
    headless: true,
    viewport: { width: 1600, height: 900 },
    serviceWorkers: 'block',
    ...offline,
  })
  const external = []
  await browser.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === root) return route.continue()
    external.push(route.request().url())
    return route.abort()
  })
  const errors = []
  const page = await browser.newPage()
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  page.on('console', (m) => {
    if (/WebGL:|GL_INVALID|INVALID_OPERATION|CONTEXT_LOST|GLSL/.test(m.text())) {
      if (errors.length < 3) console.error(m.text())
      errors.push(m.text())
    }
  })
  page.setDefaultTimeout(25000)
  await page.goto(root)
  await page.waitForFunction(
    () => window.ready?.() || !!document.querySelector('#error:not([hidden])')?.innerText,
  )
  assert.ok(await page.evaluate(() => window.ready?.()), await page.locator('#error').innerText())
  await page.click('#fleet')
  const menu = await page.locator('.aircraft-option').allTextContents()
  assert.ok(menu.some((text) => text.includes('King Air 360')))
  await page.keyboard.press('Escape')
  await page.addStyleTag({ content: 'body>*:not(#scene):not(#glassLabel){visibility:hidden}' })
  await page.evaluate(() => {
    const label = document.createElement('div')
    label.id = 'glassLabel'
    label.textContent = 'OFFLINE-TEST  ·  VEREINFACHTES GELÄNDE'
    label.style.cssText =
      'position:fixed;bottom:8px;left:50%;transform:translateX(-50%);padding:5px 10px;font:12px sans-serif;background:#111b25;color:white;z-index:9999;pointer-events:none'
    document.body.append(label)
  })
  const inspect = () => page.evaluate(() => window.inspectGlass())
  const set = (props) => page.evaluate((props) => window.glassSet(props), props)
  const actions = []
  async function step(frames, measure = false) {
    const before = await inspect()
    await page.evaluate((args) => window.advance(...args), [frames, measure])
    await page.waitForFunction(
      (prev) => window.inspectGlass().steps === 0 && window.inspectGlass().frameCount > prev,
      before.frameCount,
    )
    const state = await inspect()
    assert.equal(state.err, 0)
    assert.equal(errors.length, 0, errors[0])
    assert.equal(state.lost, false)
    return state
  }
  async function scene(id, settings) {
    await page.evaluate((args) => window.glassStart(...args), [id, settings])
    await page.waitForFunction((id) => window.inspectGlass().id === id, id)
    await step(0)
  }
  async function shot(name) {
    const data = await inspect()
    actions.push({ name, ...data })
    console.log(name, data.id, data.count, data.front, data.angle.toFixed(3), data.meanVy.toFixed(3))
    await page.screenshot({ path: prefix + '-' + name + '.jpg', quality: 95 })
  }
  const key = () => page.keyboard.press('F9')
  await scene('liner')
  await key()
  assert.equal((await inspect()).mode, 1)
  const beforeSweep = await step(96)
  assert.ok(beforeSweep.count > 1000 && beforeSweep.meanVy < 0)
  await shot('regen')
  await key()
  await step(12)
  await shot('hub')
  assert.ok((await inspect()).angle > 0.45)
  await step(16)
  await shot('frei')
  assert.ok((await inspect()).front < 0.72 * beforeSweep.front)
  await step(27)
  const rest = await inspect()
  assert.ok(rest.angle < 0.1)
  await shot('nachlauf')
  await key()
  await key()
  assert.equal((await inspect()).mode, 4)
  await set({ hour: 23, quality: 2 })
  await step(11)
  await shot('nacht')
  await set({ lamps: false })
  await step(0)
  await shot('ohne-licht')
  await set({ hour: 10.3, quality: 1, lamps: true, turn: 0.78, head: [0.08, 0.041, -0.02] })
  await step(7)
  await shot('seite')
  await set({ turn: 0, view: 0 })
  await step(5)
  await shot('aussen')
  await scene('sport')
  await key()
  const unsupported = await step(48)
  assert.ok(!unsupported.active && unsupported.mode === 0)
  await shot('skyhawk')
  await scene('falcon', { weather: 5, quality: 1 })
  await set({ speed: 123, approach: true })
  const fast = await step(84, true)
  assert.ok(fast.meanVy > 0)
  await shot('fahrtwind')
  await set({ weather: 0 })
  const lag = await step(5)
  assert.ok(lag.count > 0 && lag.count < fast.count)
  await step(110)
  assert.equal((await inspect()).count, 0)
  await scene('twin', { quality: 0, hour: 19.7 })
  await step(69)
  assert.ok((await inspect()).active)
  await shot('kingair')
  await scene('heli', { weather: 6, wind: 4, frontOffset: 0 })
  await step(77)
  assert.ok((await inspect()).active)
  await shot('h125')
  for (const id of ['sail', 'bi', 'extra', 'jet']) {
    await scene(id)
    await key()
    const state = await step(12)
    assert.ok(!state.active && state.count > 0 && state.mode === 0)
  }
  const timings = await page.evaluate(() => window.stats())
  const summarise = (values) => {
    values.sort((a, b) => a - b)
    return {
      samples: values.length,
      medianMs: values[Math.floor(values.length * 0.5)],
      p95Ms: values[Math.floor(values.length * 0.95)],
    }
  }
  const render = { gpu: summarise(timings.timings), cpu: summarise(timings.cpuTimes) }
  assert.equal(render.cpu.samples, 84)
  console.log(render)
  writeFileSync(prefix + '.json', JSON.stringify({ render, actions, errors, external }, null, 2) + '\n')
  assert.deepEqual(errors, [])
  assert.deepEqual(external, [])
} finally {
  await browser?.close()
  await server.close()
}
