import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4277, strictPort: false, hmr: false },
  plugins: [
    {
      name: 'scenery',
      enforce: 'pre',
      transform(src, id) {
        if (!id.endsWith('/src/main.js')) return
        return (
          src.replace(
            'function cameras(aspect, dt) {',
            `function cameras(aspect, dt) {
 if(window.testAngle){
   const dir=basis(app.flight.heading)
   const [heading,pitch]=window.testAngle
   const cam={...basis(heading,pitch),aspect,tan:.46,pos:app.flight.pos}
   return {cam,dir}
 }
 `,
          ) +
          `
 window.sceneOptions=([alt,hour,weather,quality=1,offset=0])=>{
  const runway=alt===0
  app.place=places.find(p=>p.name===(runway?'Zürich':'Zürichsee'))
  app.start=runway?1:0;app.still=false;app.reset();app.state='paused';app.showcase.update=()=>{}
  Object.assign(settings,{hour,weather,quality,sound:false,wind:2})
  app.view=2
  if(alt)app.flight.pos[1]=405.94+alt
  window.testAngle=[app.flight.heading+offset,-.019-Math.atan(alt/4350)]
  window.viewStamp=performance.now()
 }
 window.turn=()=>{
   window.cached=[...buildings.tiles.values()].filter(t=>!t.trees&&t.reveal>.99)
   window.testAngle[0]+=Math.PI
 }
 window.lookBack=()=>{
   window.testAngle[0]-=Math.PI
   return [window.cached.length,window.cached.filter(t=>t.reveal>.99&&[...buildings.tiles.values()].includes(t)).length]
 }
 window.district=()=>{
   window.testAngle=[1.23,-.206]
 }
 window.flyover=async()=>{
    const f=app.flight, start=performance.now(), origin=f.pos.slice(), seen=new Map()
    f.speed=105
    window.testAngle=[f.heading,-.178]
    const front=basis(f.heading).f, intervals=[]
    let previous=start,added=0,abrupt=0,late=0,peak=0,nearest=Infinity
    for(const t of buildings.tiles.values())seen.set(t,t.reveal)
    while(previous-start<16000){
      await new Promise(requestAnimationFrame)
      const now=performance.now(),dt=now-previous
      intervals.push(dt)
      previous=now
      const s=(now-start)*.105
      f.pos=[origin[0]+s*front[0],616,origin[2]+s*front[2]]
      for(const t of buildings.tiles.values()){
        if(t.trees||!Number.isFinite(t.mid[0]))continue
        const prev=seen.get(t)??0
        if(!seen.has(t)){
          added++
          const d=Math.hypot(t.mid[0]-f.pos[0],t.mid[2]-f.pos[2])
          nearest=Math.min(nearest,d)
          if(d<450) late++
        }
        if(Math.abs(t.reveal-prev)>.16)abrupt++
        seen.set(t,t.reveal)
      }
      peak=Math.max(peak,buildings.tiles.size)
    }
    intervals.sort((a,b)=>a-b)
    const ms=q=>+intervals[Math.floor(q*intervals.length)].toFixed(1)
    return {added,late,nearest:Math.round(nearest),peak,abrupt,frames:intervals.length,median:ms(.5),p95:ms(.95),max:ms(.9999),viewport:[gl.drawingBufferWidth,gl.drawingBufferHeight],gpu:gl.getExtension('WEBGL_debug_renderer_info')?gl.getParameter(37446):null}
 }
 window.stats=()=>({distant:buildings.distant.rendered,shells:[...buildings.distant.tiles.values()].reduce((n,t)=>n+t.count,0),bytes:buildings.distant.received,buildings:[...buildings.tiles.values()].reduce((n,t)=>n+t.buildings,0),fading:[...buildings.tiles.values()].filter(t=>!t.trees&&t.reveal>.01&&t.reveal<.99).length,full:[...buildings.tiles.values()].filter(t=>!t.trees&&t.reveal>=.99).length,cars:street.cars,boats:street.boats,surface:world.visibleSurface(app.flight.pos)?.h,aircraft:app.flight.pos[1],loaded:world.loaded,tiles:world.drawList.length,masks:world.drawList.filter(t=>t.waterTex).length,level:sky.mirror.previous?.level,
 shadows:sky.sunMaps.maps.map(m=>m.size),grass:lights.detail.count,err:gl.getError(),z:app.lod})
 `
        )
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launchPersistentContext('.playwright/night-cache', {
  channel: 'msedge',
  headless: true,
  viewport: process.env.QHD ? { width: 2560, height: 1440 } : { width: 1190, height: 724 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const page = browser.pages()[0],
  errors = []
page.on('pageerror', (e) => {
  console.log(e)
  errors.push(e.message)
})
page.on('console', (m) => {
  if (/Gebäudekachel|Gebäude nicht verfügbar|Fernansicht|Gebäudegrundrisse/.test(m.text()))
    console.log(m.text())
  if (/INVALID_OPERATION|GL_INVALID|WebGL:/.test(m.text())) errors.push(m.text())
})
try {
  await page.goto(server.resolvedUrls.local[0])
  await page.waitForFunction(() => !!window.sceneOptions)
  await page.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
  async function see(alt, hr, wx, quality = 1, offset = 0) {
    await page.evaluate((args) => window.sceneOptions(args), [alt, hr, wx, quality, offset])
    await page.waitForFunction((a) => (a ? window.stats().masks > 0 : window.stats().grass > 0), alt, {
      timeout: 20000,
    })
    if (hr === 13)
      await page.waitForFunction(() => window.stats().fading > 0, undefined, { timeout: 18000 })
    await page.waitForTimeout(hr === 13 ? 5400 : 2500)
    if (hr === 13)
      await page.waitForFunction(() => window.stats().full > 0, undefined, { timeout: 6000 })
    const stats = await page.evaluate(() => window.stats())
    console.log(
      alt,
      hr,
      stats.cars,
      stats.boats,
      stats.level,
      stats.buildings,
      stats.full,
      stats.fading,
      'Fern',
      stats.distant,
      stats.shells,
      stats.bytes,
    )
    if (hr === 13) assert.ok(stats.distant > 0 && stats.shells > 500)
    if (alt && quality) {
      assert.ok(Math.abs(stats.level - 405.94) < 0.05)
      assert.ok(stats.cars > 0 && stats.boats > 0)
    }
    assert.ok(quality ? stats.shadows[0] > 1000 : stats.shadows[0] === 1)
    assert.equal(stats.err, 0)
    if (!alt)
      assert.ok(stats.aircraft >= stats.surface - 0.02, 'Pistenhöhe und Flugzeug müssen übereinstimmen')
    await page.screenshot({
      path: '.playwright/night-' + [alt, hr, wx, quality].join('-') + '.jpg',
      quality: 94,
    })
  }
  await see(122, 13, 1)
  await page.evaluate(() => window.turn())
  await page.waitForTimeout(1130)
  const [before, held] = await page.evaluate(() => window.lookBack())
  console.log('180°', before, held)
  assert.ok(before > 0)
  assert.equal(before, held)
  await page.evaluate(() => window.district())
  await page.waitForTimeout(4050)
  await page.screenshot({ path: '.playwright/zuerich-district.jpg', quality: 96 })
  if (process.env.FLYOVER) {
    await page.evaluate((q) => window.sceneOptions([122, 13, 1, q]), process.env.QHD ? 2 : 1)
    await page.waitForTimeout(process.env.QHD ? 7900 : 4100)
    const result = await page.evaluate(() => window.flyover())
    console.log('Anflug', JSON.stringify(result))
    assert.ok(result.added > 0)
    assert.equal(result.abrupt, 0)
    await page.screenshot({ path: '.playwright/zuerich-anflug.jpg', quality: 96 })
  }
  await see(122, 22.5, 1)
  await see(440, 22.5, 0, 2, 0.63)
  await see(122, 20.5, 4)
  await see(0, 22.5, 1)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
