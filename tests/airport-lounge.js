import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4472, strictPort: false, hmr: false },
  plugins: [
    {
      name: 'loungeView',
      enforce: 'pre',
      transform(src, id) {
        if (!id.endsWith('/src/main.js')) return
        return (
          src.replace(
            'function cameras(aspect, dt) {',
            `function cameras(aspect, dt) {
 if(window.e5){
   const testFlight=app.flight,dir=basis(testFlight.heading)
   if(app.view===1)return {cam:cockpit.camera(testFlight,dir,aspect,1,0,0,dt),dir}
   if(app.view===2){
     const [x,z,h,ang,pitch,tan]=window.e5
     const pos=[x,(world.visibleSurface([x,0,z])?.h??testFlight.pos[1])+h,z]
     return {cam:{...basis(ang,pitch),aspect,tan,pos},dir}
   }
 }
 `,
          ) +
          `
 import {apronStart as gateOrigin,localPosition as gatePos} from './world/apron.js'
 window.setupLounge=()=>{
   app.place=places.find(t=>t.name==='Zürich')
   app.start=1;app.reset();app.state='paused';app.view=2;app.showcase.update=()=>{}
   Object.assign(settings,{quality:1,weather:1,hour:13.75,wind:2,sound:false})
   window.loungeView([2,0,-311,6,0,0,.45,13.75])
 }
 window.loungeView=([view,offset,b,h,yaw,pitch,tan,hour])=>{
   const s=world.runway,start=gateOrigin(s.code),f=app.flight
   const [x,z]=gatePos(s,start.along,start.side)
   f.pos=[x,(world.elevation([x,0,z])?.h??app.spot.alt)+f.spec.clearance,z]
   f.heading=s.heading-Math.PI*.5
   f.ground=f.pos[1]-f.spec.clearance
   app.view=view
   settings.hour=hour
   window.e5=[...gatePos(s,start.along+offset,b),h,f.heading+yaw,pitch,tan]
 }
 window.loungeStats=()=>{
   const s=world.runway
   const heights=[-356,-366,-385,-402].map(b=>[-58,-38,-20,0,20,40,58].map(a=>{
      const [x,z]=gatePos(s,gateOrigin(s.code).along+a,b)
      return +world.elevation([x,0,z])?.h.toFixed(2)
   }))
   return {heights,loaded:world.loaded,err:gl.getError(),people:lights.equipment.crew?.visible,visible:lights.equipment.lounge?.active}
 }
 `
        )
      },
    },
  ],
})
await server.listen()
const context = await chromium.launchPersistentContext('', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1520, height: 950 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const errors = [],
  p = context.pages()[0]
p.on('pageerror', (e) => {
  console.error(e)
  errors.push(e.message)
})
p.on('console', (m) => {
  if (/GL_INVALID|INVALID_OPERATION|WebGL:/.test(m.text())) {
    console.error(m.text())
    errors.push(m.text())
  }
})
try {
  await p.goto(server.resolvedUrls.local[0])
  await p.waitForFunction(() => window.setupLounge)
  await p.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
  await p.evaluate(() => window.setupLounge())
  await p.waitForFunction(() => window.loungeStats().people >= 3 && window.loungeStats().loaded > 110)
  await p.waitForTimeout(2400)
  const shot = async (name, args) => {
    await p.evaluate((a) => window.loungeView(a), args)
    await p.waitForTimeout(950)
    const stats = await p.evaluate(() => window.loungeStats())
    console.log(
      name,
      name === 'cockpit' ? stats : { loaded: stats.loaded, err: stats.err, visible: stats.visible },
    )
    await p.screenshot({ path: '.playwright/lounge-' + name + '.jpg', quality: 95 })
    assert.equal(stats.err, 0)
    assert.equal(stats.visible, true)
  }
  await shot('cockpit', [1, 0, -311, 3, 0, 0, 0.45, 13.75])
  await shot('return', [2, 0, -290, 6.82, 0, -0.095, 0.487, 13.75])
  await shot('night', [1, 0, -311, 3, 0, 0, 0.45, 21.75])
  await shot('evening', [2, -27, -326, 5.9, 0.54, -0.031, 0.437, 19.4])
  await shot('front', [2, 0, -342, 2.1, 0, 0.097, 0.441, 15.8])
  await shot('roof', [2, 49, -304, 52, -0.525, -0.535, 0.387, 17])
  await shot('overhead', [2, 0, -352, 165, 0, -Math.PI / 2, 0.585, 15])
  assert.deepEqual(errors, [])
} finally {
  await context.close()
  await server.close()
}
