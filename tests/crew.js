import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4459, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'crew',
      enforce: 'pre',
      transform(src, id) {
        if (!id.endsWith('/src/main.js')) return
        return (
          src.replace(
            'function cameras(aspect, dt) {',
            `function cameras(aspect, dt) {
 if(app.view===1){
   const f=app.flight,dir=basis(f.heading)
   return {cam:cockpit.camera(f,dir,aspect,1,0,0,dt),dir}
 }
 if(window.crewAngle){
  const [heading,pitch,pos,tan,height]=window.crewAngle
  const terrain=world.visibleSurface(pos)
  if(terrain)pos[1]=height+terrain.h
  return {cam:{...basis(heading,pitch),aspect,tan,pos},dir:basis(app.flight.heading)}
 }
 `,
          ) +
          `
 import {apronStart as crewStart,localPosition as crewLocal} from './world/apron.js'
 window.loadCrew=(name)=>{
  app.place=places.find(t=>t.name===name)
  app.start=1;app.reset();app.view=2;app.showcase.update=()=>{}
  Object.assign(settings,{quality:1,weather:0,hour:15,wind:2,sound:false})
  window.crewPose([0,0,11,1.92,.383,15])
 }
 window.crewPose=([offset,dist,back,height,tan,hour,inside=false,outbound=false])=>{
   const s=world.runway,start=crewStart(s.code),f=app.flight
   const position=(a,b,y)=>{
    const [x,z]=crewLocal(s,start.along+a,start.side+b)
    return [x,(world.elevation([x,0,z])?.h??app.spot.alt)+y,z]
   }
   f.pos=position(offset,dist,f.spec.clearance);f.heading=s.heading+(outbound?1:-1)*Math.PI*.5
   f.ground=f.pos[1]-f.spec.clearance
   app.view=inside?1:2
   settings.hour=hour
   window.crewAngle=inside?null:[s.heading-Math.PI*.5,-Math.atan((height-1.28)/back),position(-2.85,-10.2+back,height),tan,height]
 }
 window.crewStats=()=>{
 const crew=lights.equipment.crew
 return {loaded:world.loaded,mode:crew.guide?.mode,people:crew.visible,speed:crew.services?.trains.map(t=>t.speed),time:now,err:gl.getError()}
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
  viewport: { width: 1440, height: 900 },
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
  await p.waitForFunction(() => window.loadCrew)
  await p.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
  for (const name of ['Zürich', 'Samedan']) {
    const tag = name === 'Zürich' ? 'zurich' : 'samedan'
    const pose = async (title, args, expected) => {
      await p.evaluate((a) => window.crewPose(a), args)
      await p.waitForTimeout(740)
      const stats = await p.evaluate(() => window.crewStats())
      console.log(tag, title, stats)
      await p.screenshot({ path: '.playwright/crew-' + tag + '-' + title + '.jpg', quality: 95 })
      assert.equal(stats.err, 0)
      assert.equal(stats.mode, expected)
      assert.ok(stats.people >= 3)
    }
    await p.evaluate((name) => window.loadCrew(name), name)
    await p.waitForFunction(() => window.crewStats().people >= 3 && window.crewStats().loaded > 60)
    await p.waitForTimeout(3500)
    await pose('approach', [0, 12, 6, 1.71, 0.244, 13], 'ahead')
    await pose('wave', [0, 3, 4.3, 1.56, 0.336, 15], 'ahead')
    await pose('turn', [3, 8, 7.6, 1.68, 0.239, 15], 'left')
    await pose('stop', [0, 0, 4.9, 1.71, 0.286, 16.5], 'stop')
    await pose('cockpit', [0, 0, 4.9, 1.71, 0.286, 16.5, true], 'stop')
    await pose('departure', [0, 0, 4.9, 1.71, 0.286, 15, true, true], 'idle')
    await pose('night', [0, 0, 5.3, 1.84, 0.33, 22.2], 'stop')
  }
  assert.deepEqual(errors, [])
} finally {
  await context.close()
  await server.close()
}
