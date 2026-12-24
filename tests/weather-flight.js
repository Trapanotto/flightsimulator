// Performance and image samples on the same moving camera path. Vite
// instruments the application in this browser process only.
import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const label = process.env.SKY_RUN ?? 'current'
const views = [
  ['bow', 0, 0, 758, 65, 0.084, 6, 18],
  ['day', 0, 0, 2780, 155, 0.065, 1, 16.5],
  ['towers', 0, 0, 3520, 195, 0.149, 4, 16.5],
  ['dusk', 0, 0, 4110, 272, 0.018, 4, 19.25],
  ['twilight', 0, 0, 2680, 296, -0.024, 1, 20.5],
  ['cloud', 0, 0, 4490, 156, 0.013, 2, 14.5],
  ['east', 0, 0, 2130, 62, 0.019, 1, 6.75],
  ['ridge', 0, 0, 2840, 42, 0.064, 6, 18.5],
  ['plateau', 8.5467, 47.35482, 1120, 345, -0.1, 1, 7.15],
  ['engadin', 9.807, 46.468, 2320, 35, -0.1, 1, 7.15],
  ['geneva', 6.123, 46.224, 3480, 29, -0.14, 6, 18.5],
]
const hook = `
app.place=places.find(t=>t.name==='Brienzersee')
Object.assign(settings,{sound:false,wind:3,quality:1,frontOffset:4,frontEpoch:0,baseShift:0,cloudDepth:1,lightning:false,traffic:false,ships:false,roadTraffic:false})
reset()
app.showcase.update=()=>{}
app.view=2
const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2')
let route,heading,pitch,active=false,queue=[],times=[],ticks=[],query
// The menu does not draw the scene.
window.ready=()=>{
 if(graphicsReady)app.state='paused'
 return graphicsReady&&world.ready&&app.lod>=11
}
window.point=([name,lon,lat,alt,hdg,tilt,weather,hour])=>{
 Object.assign(settings,{weather,hour,frontEpoch:0})
 route=lon?world.grid.pos(lon,lat,alt):[0,alt,0]
 heading=hdg*Math.PI/180
 pitch=tilt
 active=false
}
window.point(window.firstView)
window.advance=()=>{
 const travel=active?ticks.length/100:0
 now=17+travel
 window.direction=basis(heading+.095*Math.sin(travel*1.8),pitch)
 app.flight.pos=route.map((v,i)=>v+travel*window.direction.f[i]*124)
 app.flight.speed=active?124:0
}
window.begin=()=>{times=[];ticks=[];active=true}
window.preSky=()=>{
 if(active&&ext&&queue.length<6){
  query=gl.createQuery()
  gl.beginQuery(ext.TIME_ELAPSED_EXT,query)
 }
}
window.postSky=(ts,u)=>{
 if(query){
   gl.endQuery(ext.TIME_ELAPSED_EXT)
   queue.push(query);query=null
 }
 while(queue.length&&gl.getQueryParameter(queue[0],gl.QUERY_RESULT_AVAILABLE)){
  const q=queue.shift()
  if(active&&!gl.getParameter(ext.GPU_DISJOINT_EXT))times.push(gl.getQueryParameter(q,gl.QUERY_RESULT)/1000000)
  gl.deleteQuery(q)
 }
 if(active)ticks.push(ts)
 window.probe={inversion:u.inversion,eye:u.eye,origin:u.frontOrigin,light:u.light}
}
window.summary=()=>{
 active=false
 const at=(a,q)=>a.length?Math.round(100*a.sort((a,b)=>a-b)[Math.floor(q*a.length)])/100:null
 const dt=ticks.slice(1).map((t,i)=>t-ticks[i])
 const dbg=gl.getExtension('WEBGL_debug_renderer_info')
 return {n:dt.length,gpu:at(times,.5),gpu95:at(times,.95),ms:at(dt,.5),ms95:at(dt,.95),...window.probe,
 renderer:dbg?gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL):null,err:gl.getError(),lost:gl.isContextLost()}
}
requestAnimationFrame(render)`
const server = await createServer({
  cacheDir: 'node_modules/.vite-weather-flight',
  server: { host: '127.0.0.1', port: 4623, hmr: false, strictPort: true },
  plugins: [
    {
      name: 'sky-flight',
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
          .replace('  simulate(dt, ts)', '  simulate(dt, ts)\n  window.advance()')
          .replace('  const uniforms = sky.render', '  window.preSky()\n  const uniforms = sky.render')
          .replace(
            '  buildings.draw(cam, uniforms',
            '  window.postSky(ts,uniforms)\n  buildings.draw(cam, uniforms',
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
  const subset = views.filter(
    ([name]) => !process.env.SKY_ONLY || process.env.SKY_ONLY.split(',').includes(name),
  )
  mkdirSync('.playwright', { recursive: true })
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
  await page.addInitScript((view) => (window.firstView = view), subset[0])
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  await page.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
  await page.waitForFunction(() => window.ready?.(), undefined, { timeout: 46000 })
  await page.waitForTimeout(3600)
  for (const shot of subset) {
    await page.evaluate((shot) => window.point(shot), shot)
    await page.waitForTimeout(shot[1] ? 3700 : 1250)
    await page.screenshot({ path: '.playwright/sky-' + label + '-' + shot[0] + '.jpg', quality: 96 })
    await page.evaluate(() => window.begin())
    await page.waitForTimeout(1510)
    const r = await page.evaluate(() => window.summary())
    console.log(shot[0], JSON.stringify(r))
    assert.ok(r.n > 9 && !r.err && !r.lost)
    results.push({ shot, ...r })
    writeFileSync('.playwright/sky-' + label + '.json', JSON.stringify(results, null, 2))
  }
  const check = await page.evaluate(async () => {
    const { FrontAtlas, atlasSize } = await import('/src/engine/front-atlas.js')
    const { frontField } = await import('/src/engine/weather-front.js')
    const { checkAtlas } = await import('/tests/weather-map-check.js')
    return checkAtlas(FrontAtlas, frontField, atlasSize)
  })
  console.log('atlas', check)
  writeFileSync('.playwright/sky-' + label + '-atlas.json', JSON.stringify(check, null, 2))
  assert.ok(!check.err && !check.lost && check.maxError < 0.01 && check.overlap <= 1)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
