import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import { mkdirSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4540, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'obstacle-flight',
      enforce: 'pre',
      transform(src, id) {
        if (!id.endsWith('/src/main.js')) return
        return (
          src +
          `
  window.solidTest=()=>{
    const data=[]
    const v=app.flight
    let resident=0,count=0
    for(const t of buildings.tiles.values()){
      const m=t.collider
      if(!m)continue
      resident+=m.xyz.byteLength+m.indices.byteLength+m.bounds.byteLength
      count+=t.buildings
      if(t.reveal<.87||data.length>=32)continue
      const sample=new ObstacleScene()
      const arr=m.xyz
      for(let j=0;j<arr.length;j+=3){
        const x=arr[j],h=arr[j+1],z=arr[j+2],g=world.elevation([x,0,z])
        if(!g||g.z<10||h<g.h+6)continue
        const start=[x,h+17,z]
        sample.prepare(world,buildings,lights,start,v.spec,true)
        const hit=sample.aircraft(v,start,[0,-23,0])
        if(hit?.obstacle==='Gebäude'&&hit.normal[1]>.35){
          data.push({point:hit.point,n:hit.normal,name:hit.name,dist:hit.t*23})
          break
        }
      }
    }
    const sample=new ObstacleScene()
    sample.prepare(world,buildings,lights,v.pos,v.spec,false)
    return {count,resident,data,disabled:sample.faces.filter(t=>t.name==='Gebäude').length}
  }
  window.approach=(speed)=>{
    const f=app.flight,s=world.runway
    const stand=apronStart(s.code)
    const [x,z]=localPosition(s,stand.along+4,-355)
    const h=world.visibleSurface([x,0,z]).h
    f.pos=[x,h+f.spec.clearance,z]
    f.speed=speed; f.ground=h;f.heading=s.heading-Math.PI/2
    f.systems.parking=false
    Object.assign(settings,{hour:17.5,wind:0,weather:1})
    app.view=0; app.checklist=false;app.hud=true
    ui.refresh()
  }
  window.obs=()=>{
     const f=app.flight,r=world.runway.relative(f.pos[0],f.pos[2])
     return {state:app.state,v:f.speed,b:r.side,hit:f.contact,crashed:f.crashed,level:f.wreck?.hit.level,parking:f.systems.parking,time:f.time,halt:f.holdHint,active:!!lights.equipment.lounge.active,push:f.push,
     tiles:buildings.tiles.size,err:gl.getError()}
  }
  `
        )
      },
    },
  ],
})
await server.listen()
const ctx = await chromium.launchPersistentContext('.playwright/obstacles-cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1520, height: 950 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const p = ctx.pages()[0],
  errors = []
const shot = (s) => p.screenshot({ path: '.playwright/obstacle-' + s + '.jpg', quality: 95 })
p.on('pageerror', (e) => errors.push(e.message))
p.on('console', (m) => {
  if (/GL_INVALID|WebGL:|INVALID_OPERATION/.test(m.text())) errors.push(m.text())
})
const q = () => p.evaluate(() => window.obs())
try {
  await p.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  await p.click('#start')
  await p.getByRole('button', { name: /^Vorfeld Zürich/ }).click()
  await p.click('#fly')
  await p.waitForSelector('#checklist')
  await p.waitForFunction(() => window.obs().active && window.obs().tiles > 10, undefined, {
    timeout: 45000,
  })
  await p.waitForTimeout(2800)
  const live = await p.evaluate(() => window.solidTest())
  console.log(
    'Geladene Gebäude',
    live.count,
    'Speicher',
    live.resident,
    'Geprüfte Dächer',
    live.data.length,
  )
  assert.ok(live.data.length > 2)
  assert.equal(live.disabled, 0)
  await p.evaluate(() => window.approach(3.2))
  await p.waitForFunction(() => window.obs().halt || window.obs().crashed, undefined, {
    timeout: 13000,
  })
  const halt = await q()
  await shot('stop')
  console.log('Rangieren', halt)
  assert.ok(!halt.crashed && halt.v === 0 && halt.b < -360 && halt.b > -365)
  await p.keyboard.down('Shift')
  await p.keyboard.down('b')
  await p.waitForFunction((b) => window.obs().b > b + 2, halt.b, { timeout: 8500 })
  await p.keyboard.up('b')
  await p.keyboard.up('Shift')
  await shot('reverse')
  const reversed = await q()
  await p.evaluate(() => window.approach(43))
  await p.waitForFunction(() => window.obs().state === 'impact', undefined, { timeout: 6500 })
  const hit = await q()
  await p.waitForTimeout(260)
  await shot('impact')
  console.log('Erstkontakt', hit)
  assert.ok(hit.crashed && hit.level === 2 && hit.hit.obstacle === 'Empfang')
  await p.waitForFunction(() => window.obs().state === 'ended')
  await p.getByText(/Erstkontakt.*Empfang/).waitFor()
  await shot('report')
  assert.equal((await q()).err, 0)
  assert.deepEqual(errors, [])
  writeFileSync('.playwright/obstacles.json', JSON.stringify({ live, halt, reversed, hit }, null, 2))
} catch (e) {
  console.log(errors, await q())
  await shot('failed')
  throw e
} finally {
  await ctx.close()
  await server.close()
}
