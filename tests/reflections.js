import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'

mkdirSync('.playwright', { recursive: true })
const prefix = process.env.WATER_LABEL ?? 'current'
const places = [
  [
    'Brienzersee',
    [
      ['calm', 62, -0.064, 606, 1, 15.5, 0, 1, 0],
      ['cloud', 85, -0.096, 609, 2, 16.25, 1, 1, -850],
      ['inversion', 62, -0.041, 695, 1, 7.25, 1, 1, -480],
      ['shore', 302, -0.228, 602, 1, 15.5, 3, 1, -240],
      ['wind', 62, -0.094, 588, 4, 18, 14, 1, 0],
      ['rain', 62, -0.073, 572, 3, 16.5, 4, 1, -650],
      ['ultra', 85, -0.096, 609, 2, 16.25, 1, 2, -850],
      ['fast', 62, -0.064, 606, 1, 15.5, 0, 0, 0],
    ],
  ],
  [
    'Zürichsee',
    [
      ['harbour', 345, -0.106, 444, 1, 18.25, 0, 1, -520],
      ['night', 345, -0.06, 424, 1, 22.5, 2, 2, 0],
    ],
  ],
]
const hook = `
app.place=places.find(t=>t.name===window.loc)
Object.assign(settings,{quality:1,sound:false,weather:1,wind:0,hour:15.5,traffic:false,ships:false,roadTraffic:false})
reset()
app.showcase.update=()=>{}
app.flight.speed=0
app.view=2
// The menu does not draw the scene.
window.ready=()=>{
 if(graphicsReady)app.state='paused'
 return graphicsReady&&world.ready&&app.lod>=13
}
const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2')
let lakeFrames=[],ticks=[],times=[],queries=[],lastMirror=null,changes=0,start=0,query,stamp=0
window.point=([heading,pitch,alt,weather,hour,wind,quality,baseShift])=>{
 Object.assign(settings,{weather,hour,wind,quality,baseShift})
 app.flight.pos[1]=alt
 window.heading=heading*Math.PI/180
 window.tilt=pitch
 window.direction=basis(window.heading,window.tilt)
 now=27
 start=0
}
window.point(window.preset)
window.measure=()=>{
 lakeFrames=[];ticks=[];times=[];changes=0
 start=performance.now()
}
function enterFrame(ts){
 if(!start)return
 if(ext&&queries.length<6){
   query=gl.createQuery()
   gl.beginQuery(ext.TIME_ELAPSED_EXT,query)
 }
 stamp=performance.now()
}
function exitFrame(ts){
 if(!start)return
 if(query){
   gl.endQuery(ext.TIME_ELAPSED_EXT)
   queries.push(query)
   query=null
 }
 ticks.push(performance.now()-stamp)
 while(queries.length&&gl.getQueryParameter(queries[0],gl.QUERY_RESULT_AVAILABLE)){
   const q=queries.shift()
   if(!gl.getParameter(ext.GPU_DISJOINT_EXT))times.push(gl.getQueryParameter(q,gl.QUERY_RESULT)/1000000)
   gl.deleteQuery(q)
 }
 lakeFrames.push(ts)
 if(sky.mirror.previous!==lastMirror)changes++
 lastMirror=sky.mirror.previous
}
window.summary=()=>{
 start=0
 const delta=lakeFrames.slice(1).map((v,i)=>v-lakeFrames[i])
 const at=(data,q)=>data.length?Math.round(100*data.sort((a,b)=>a-b)[Math.floor(q*data.length)])/100:null
 const info=gl.getExtension('WEBGL_debug_renderer_info')
 return {n:delta.length,changes,median:at(delta,.5),p95:at(delta,.95),max:at(delta,.999),
  cpu:at(ticks,.5),cpu95:at(ticks,.95),gpu:at(times,.5),gpu95:at(times,.95),
  level:sky.optics.enabled?sky.mirror.previous?.level:null,eye:app.flight.pos[1],quality:settings.quality,
  renderer:info?gl.getParameter(info.UNMASKED_RENDERER_WEBGL):null,
  width:gl.drawingBufferWidth,height:gl.drawingBufferHeight,err:gl.getError(),lost:gl.isContextLost()}
}
requestAnimationFrame(render)
`
const server = await createServer({
  cacheDir: 'node_modules/.vite-lake',
  server: { host: '127.0.0.1', port: 4520, hmr: false, strictPort: true },
  plugins: [
    {
      name: 'lake',
      enforce: 'pre',
      transform(source, id) {
        if (!id.endsWith('/src/main.js')) return
        return source
          .replace(/reset\(\)\s*requestAnimationFrame\(render\)/, hook)
          .replace(
            'function cameras(aspect, dt) {',
            `function cameras(aspect,dt){
       return {cam:{...window.direction,pos:app.flight.pos,aspect,tan:.433},dir:window.direction}
     }
     function oldCameras(aspect,dt){`,
          )
          .replace(
            '  simulate(dt, ts)',
            `  simulate(dt,ts)
     now=27+(start?(ts-start)*.001:0)
     const off=start?.176*Math.sin((ts-start)*.00175):0
     window.direction=basis(window.heading+off,window.tilt)`,
          )
          .replace('  const uniforms = sky.render', '  enterFrame(ts)\n  const uniforms = sky.render')
          .replace(
            '  sky.optics.finish(uniforms, settings.quality)',
            '  sky.optics.finish(uniforms, settings.quality)\n  exitFrame(ts)',
          )
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launchPersistentContext('', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1408, height: 792 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const errors = [],
  data = []
try {
  for (const [place, views] of places) {
    const subset = views.filter(
      ([name]) => !process.env.WATER_ONLY || process.env.WATER_ONLY.split(',').includes(name),
    )
    if (!subset.length) continue
    const page = await browser.newPage()
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    page.on('console', (m) => {
      if (/GL_INVALID|INVALID_OPERATION|WebGL:/.test(m.text())) {
        errors.push(m.text())
        console.error(m.text())
      }
    })
    await page.addInitScript(
      ([loc, preset]) => Object.assign(window, { loc, preset }),
      [place, subset[0].slice(1)],
    )
    await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
    await page.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
    await page.waitForFunction(() => window.ready?.(), undefined, { timeout: 39000 })
    await page.waitForTimeout(3800)
    for (const [name, ...view] of subset) {
      await page.evaluate((v) => window.point(v), view)
      await page.waitForTimeout(1280)
      await page.screenshot({ path: '.playwright/water-' + prefix + '-' + name + '.jpg', quality: 96 })
      await page.evaluate(() => window.measure())
      await page.waitForTimeout(1820)
      const stats = await page.evaluate(() => window.summary())
      console.log(name, JSON.stringify(stats))
      data.push({ place, name, view, ...stats })
      writeFileSync('.playwright/water-' + prefix + '.json', JSON.stringify(data, null, 2))
      assert.ok(stats.n > 12 && !stats.lost && !stats.err)
      if (view[6]) assert.ok(stats.level > 0 && stats.changes > 0)
      else assert.equal(stats.level, null)
    }
    await page.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
