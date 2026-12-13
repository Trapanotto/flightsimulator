import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
// Drive the production simulation at a repeatable 120 Hz. Holding the final
// frame lets the Swiss terrain and cloud history settle before the photograph.
const hook = `
app.place=places.find(t=>t.name==='Zürich')
app.start=1
app.state='loading'
Object.assign(settings,{sound:false,weather:3,hour:15.5,quality:1,wind:2})
reset()
let ticks=0,orbit=.7,pitch=-.12,lens=.355,range=2,offset=0
window.ready=()=>world.ready&&world.visibleSurface(app.flight.pos)?.z>=13
window.shot=([id,speed,landing,count,wet,angle,pit,dist,shift,hour=15.5,quality=1])=>{
 app.spec=fleet.find(t=>t.id===id)
 app.state='flight'
 Object.assign(settings,{weather:wet?3:1,hour,quality})
 reset()
 const f=app.flight
 f.ground=world.visibleSurface(f.pos).h
 Object.assign(f,{speed,throttle:id==='heli'?.54:landing?.03:.93})
 f.pos[1]=f.ground+f.spec.clearance
 if(landing)Object.assign(f,{onGround:false,gamma:-.063,pitch:.034,vs:-speed*.063})
 if(landing)f.pos[1]+=.08
 if(!landing)f.wheelSpeed=speed/f.wheelRadius
 range=dist;orbit=angle;pitch=pit;offset=shift;ticks=count
 app.view=0
 window.samples=[]
}
window.photo=()=>{
 const wake=groundEffects.wake
 const samples=window.samples.slice(2).map((t,i)=>t-window.samples[i+1]).sort((a,b)=>a-b)
 const p95=samples[Math.floor(samples.length*.95)]
 return {ticks,tracks:wake.tracks.length,parts:wake.parts.length,
    speed:Math.round(app.flight.speed),ground:app.flight.onGround,
    touchdown:!!app.flight.touchdown,crash:app.flight.crashed,
    err:gl.getError(),lost:gl.isContextLost(),p95}
}
window.samples=[]
requestAnimationFrame(render)`
const server = await createServer({
  cacheDir: 'node_modules/.vite-ground',
  server: { host: '127.0.0.1', port: 4284, hmr: false, strictPort: true },
  plugins: [
    {
      name: 'ground-wake',
      enforce: 'pre',
      transform(source, id) {
        if (!id.endsWith('/src/main.js')) return
        return source
          .replace(/reset\(\)\s*requestAnimationFrame\(render\)\s*$/, hook)
          .replace(
            'function cameras(aspect, dt) {',
            `function cameras(aspect,dt){
       if(app.view===1)return originalCameras(aspect,dt)
       const f=app.flight,dir=basis(f.heading,f.pitch,f.roll),view=basis(f.heading+orbit,pitch)
       const target=sub(f.pos,mul(dir.f,offset))
       target[1]=f.ground+f.spec.clearance*.65
       const pos=sub(target,mul(view.f,range*f.spec.span))
       return {cam:{...view,pos,aspect,tan:lens},dir}
     }
     function originalCameras(aspect,dt){`,
          )
          .replace(
            '  simulate(dt, ts)',
            `
     if(app.state==='loading'){
       const s=world.visibleSurface(app.flight.pos)
       if(s){app.flight.ground=s.h;app.flight.pos[1]=s.h+app.spec.clearance}
     }
     const advance=1/120
     if(ticks>0){
       const f=app.flight
       f.step(advance,{pitch:0,roll:0,yaw:0,trim:0,brake:0,power:0},settings,world.visibleSurface(f.pos)?.h??f.ground)
       ticks--
     }else window.samples.push(ts)
     now=2+app.flight.time
    `,
          )
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launchPersistentContext('', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1456, height: 840 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const page = browser.pages()[0],
  errors = []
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
try {
  await page.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  await page.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
  await page.waitForFunction(() => window.ready?.(), undefined, { timeout: 39000 })
  await page.waitForTimeout(2640)
  for (const [label, ...view] of [
    ['tbm', 'falcon', 37, false, 130, true, 1.09, -0.126, 1.64, 4.65],
    ['landing', 'falcon', 42, true, 40, false, 0.87, -0.19, 1.56, 4],
    ['line', 'falcon', 42, true, 73, false, 0.06, -0.27, 1.31, 17],
    ['liner', 'liner', 63, false, 160, true, 0.74, -0.108, 1.69, 8],
    ['heavy', 'liner', 68, true, 46, false, 0.76, -0.13, 1.55, 7],
    ['rotor', 'heli', 0, false, 183, true, 1.14, -0.24, 2.04, 0],
    ['chase', 'falcon', 36, false, 111, true, 0.08, -0.216, 1.78, 0],
    ['taxi', 'falcon', 8, false, 78, true, 1.34, -0.16, 1.36, 1, 19.5, 0],
    ['park', 'falcon', 0, false, 0, true, 0.84, -0.13, 1.46, 0],
  ]) {
    await page.evaluate((v) => window.shot(v), view)
    await page.waitForFunction(() => window.samples.length >= 34)
    const stats = await page.evaluate(() => window.photo())
    console.log(label, JSON.stringify(stats))
    assert.equal(stats.err, 0)
    assert.equal(stats.lost, false)
    assert.equal(stats.crash, false)
    assert.equal(stats.touchdown, view[2])
    if (label === 'park') assert.equal(stats.parts, 0)
    else assert.ok(stats.parts > 0)
    if (view[0] === 'heli') assert.equal(stats.tracks, 0)
    else if (label !== 'park') assert.ok(stats.tracks > 0)
    await page.screenshot({ path: '.playwright/spray-' + label + '.jpg', quality: 95 })
    if (label === 'chase') {
      await page.keyboard.press('c')
      await page.waitForTimeout(210)
      assert.equal((await page.evaluate(() => window.photo())).parts, stats.parts)
      await page.keyboard.press('Escape')
      await page.waitForTimeout(140)
      assert.equal((await page.evaluate(() => window.photo())).tracks, stats.tracks)
      await page.keyboard.press('Escape')
      await page.waitForTimeout(120)
      assert.equal((await page.evaluate(() => window.photo())).err, 0)
    }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
