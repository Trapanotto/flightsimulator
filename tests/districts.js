import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'

mkdirSync('.playwright', { recursive: true })
const routes = [
  ['Zürichsee', 8.5467, 47.35482, 616, 345, 'zuerich'],
  ['Bern', 7.456, 46.934, 772, 338, 'bern'],
  ['Samedan', 9.8525, 46.514, 1970, 40, 'samedan'],
]
// This instrumentation exists only in the test bundle. Flight and drawing
// share the real WebGL renderer and the production fetch/decode path.
const hook = `
const [placeName,lon,lat,alt,heading]=window.route
app.place={...places.find(t=>t.name===placeName),lon,lat,alt,heading}
Object.assign(settings,{quality:1,weather:1,wind:2,hour:13,sound:false})
app.view=2
reset()
app.view=2
app.showcase.update=()=>{}
app.flight.speed=105
const start=performance.now(),direction=basis(app.flight.heading).f
let turn=false,prev=0,late=0,abrupt=0,slow=0,first=0,startTime=null,peak=0
const visible=new Map(),entries=[],arrivals=[],intervals=[],districts=new Set(),prior=[]
function districtAge(point){
 for(const t of buildings.distant.tiles.values()){
   if(!t.gpu||t.fade<.95)continue
   const [x,z,w,h]=t.rect
   if(point[0]>=x&&point[0]<x+w&&point[2]>=z&&point[2]<z+h)return Math.round(buildings.clock-t.changed)
 }
 return 0
}
function record(ts){
 const d=buildings.distant
 if(d.rendered&&!first)first=performance.now()-start
 if(!startTime||window.result)return
 if(prev)intervals.push(ts-prev)
 prev=ts
 if(d.pace.slow)slow++
 const pos=app.flight.pos
 for(const t of d.tiles.values()){
   if(!t.gpu||t.fade<.05||districts.has(t.key))continue
   const [x,z,w,h]=t.rect
   const dx=x+w*.5-pos[0],dz=z+h*.5-pos[2]
   if(dx*direction[0]+dz*direction[2]>0&&Math.abs(dx*direction[2]-dz*direction[0])<1900){
     districts.add(t.key)
     entries.push({key:t.key,metres:Math.round(Math.hypot(dx,dz))})
   }
 }
 for(const t of buildings.tiles.values()){
   if(t.trees||!t.buildings)continue
   if(!visible.has(t)&&ts-startTime>220&&Math.hypot(t.mid[0]-pos[0],t.mid[2]-pos[2])<450){
     late++
     arrivals.push(Math.round(ts-startTime))
     prior.push(districtAge(t.mid))
   }
   if(Math.abs((visible.get(t)??t.reveal)-t.reveal)>.081)abrupt++
   visible.set(t,t.reveal)
 }
 peak=Math.max(peak,d.tiles.size)
 if(ts-startTime<16000)return
 intervals.sort((a,b)=>a-b)
 const quantile=q=>Number(intervals[Math.floor(q*intervals.length)].toFixed(1))
 window.result={firstMs:Math.round(first),late,arrivals,prior,abrupt,slow,visible:visible.size,
   triangles:d.rendered,footprints:[...d.tiles.values()].reduce((n,t)=>n+t.count,0),
   peak,entries,p50:quantile(.5),p95:quantile(.95),max:quantile(.99999),
   frames:intervals.length,decodedBytes:d.received,err:gl.getError()}
}
window.go=()=>{startTime=performance.now()}
window.reverse=()=>{turn=true;window.before=[...buildings.tiles.values()].filter(t=>!t.trees&&t.reveal>.99)}
window.back=()=>{turn=false;const after=new Set(buildings.tiles.values())
 return [window.before.length,window.before.filter(t=>after.has(t)&&t.reveal>.99).length]}
// The menu does not draw the scene.
window.ready=()=>{
 if(graphicsReady)app.state='paused'
 return graphicsReady&&world.ready&&app.lod>=10
}
requestAnimationFrame(render)
`
const server = await createServer({
  server: { host: '127.0.0.1', port: 4288, hmr: false },
  plugins: [
    {
      name: 'arrival',
      enforce: 'pre',
      transform(source, id) {
        if (!id.endsWith('/src/main.js')) return
        return source
          .replace(/reset\(\)\s*requestAnimationFrame\(render\)/, hook)
          .replace(
            'function cameras(aspect, dt) {',
            `function cameras(aspect,dt){
       const dir=basis(app.flight.heading)
       return {cam:{...basis(app.flight.heading+(turn?Math.PI:0),-.152),pos:app.flight.pos,aspect,tan:.46},dir}
     }
     function originalCameras(aspect,dt){`,
          )
          .replace(
            '  simulate(dt, ts)',
            `  if(startTime){
       const s=Math.min(16000,Math.max(0,ts-startTime))*.105
       app.flight.pos=[s*direction[0],alt,s*direction[2]]
     }
     simulate(dt,ts)`,
          )
          .replace(
            '  sky.optics.finish(uniforms, settings.quality)',
            '  sky.optics.finish(uniforms, settings.quality)\n  record(ts)',
          )
      },
    },
  ],
})
await server.listen()
let context
const results = []
try {
  for (const limited of process.env.LIMITED ? [true] : [false, true])
    for (const route of routes) {
      context = await chromium.launchPersistentContext('', {
        channel: 'msedge',
        headless: true,
        args: ['--enable-webgl', '--ignore-gpu-blocklist'],
        viewport: { width: 1366, height: 768 },
      })
      await context.addInitScript((arg) => {
        window.route = arg
      }, route)
      const page = context.pages()[0]
      for (const warm of [false, true]) {
        const errors = []
        const protocol = await context.newCDPSession(page)
        await protocol.send('Network.enable')
        await protocol.send('Network.setCacheDisabled', { cacheDisabled: false })
        if (limited)
          await protocol.send('Network.emulateNetworkConditions', {
            offline: false,
            latency: 52,
            downloadThroughput: 4500000,
            uploadThroughput: 1800000,
          })
        const requests = new Set()
        let bytes = 0,
          hits = 0
        protocol.on('Network.responseReceived', ({ requestId, response }) => {
          if (response.url.includes('.geo.admin.ch/')) {
            if (response.fromDiskCache) hits++
            requests.add(requestId)
          }
        })
        protocol.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => {
          if (requests.has(requestId)) bytes += encodedDataLength
        })
        page.on('pageerror', (e) => {
          console.error(e)
          errors.push(e.message)
        })
        page.on('console', (m) => {
          if (/GL_INVALID|INVALID_OPERATION|WebGL:|Gebäudegrundrisse|Fernansicht/.test(m.text())) {
            console.error(m.text())
            errors.push(m.text())
          }
        })
        await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded', timeout: 65000 })
        await page.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
        await page.waitForFunction(() => window.ready?.(), undefined, { timeout: 50000 })
        await page.waitForTimeout(2400)
        await page.evaluate(() => window.go())
        await page.waitForFunction(() => window.result, undefined, { timeout: 34000 })
        const result = await page.evaluate(() => window.result)
        const name = route[5] + '-' + (limited ? 'limited' : 'native') + '-' + (warm ? 'warm' : 'cold')
        await page.screenshot({ path: '.playwright/' + name + '.jpg', quality: 94 })
        await page.evaluate(() => window.reverse())
        await page.waitForTimeout(1140)
        const [before, held] = await page.evaluate(() => window.back())
        const row = { name, ...result, before, held, bytes, hits, requests: requests.size, errors }
        results.push(row)
        writeFileSync(
          process.env.LIMITED ? '.playwright/limited-matrix.json' : '.playwright/arrival-matrix.json',
          JSON.stringify(results, null, 2),
        )
        console.log(JSON.stringify({ ...row, entries: row.entries.length }))
        assert.ok(result.triangles > 0 && result.footprints > 0 && result.entries.length > 0)
        assert.equal(result.err, 0)
        assert.equal(result.abrupt, 0)
        assert.equal(held, before, JSON.stringify({ before, held, name }))
        assert.ok(before > 0)
        assert.deepEqual(errors, [])
        if (warm) assert.ok(hits > 0, 'Keine Cachetreffer gemessen')
        await protocol.detach()
        await page.goto('about:blank')
        page.removeAllListeners('console')
        page.removeAllListeners('pageerror')
      }
      await context.close()
      context = null
    }
} finally {
  await context?.close()
  await server.close()
}
