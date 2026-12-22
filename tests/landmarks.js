import { chromium } from 'playwright-core'
import { createServer } from 'vite'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'

mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4542, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'altstadt',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/world/city.js'))
          return src.replace(
            'collider: m.collider,',
            `collider:m.collider,
  landmarks:m.vertices?new Set(m.vertices.filter((a,i)=>i%10===9&&a>3.5)):null,`,
          )
        if (!id.endsWith('/src/main.js')) return
        return (
          src.replace(
            'function cameras(aspect, dt) {',
            `function cameras(aspect, dt) {
  if(window.aim){
    const [x,y,z,h,p,t]=window.aim
    const cam={...basis(h,p),aspect,tan:t,pos:[x,y,z]}
    return {cam,dir:cam}
  }`,
          ) +
          `
  window.town=()=>{
   app.place={...places.find(t=>t.name==='Zürichsee'),lon:8.5434,lat:47.3684,alt:495,heading:335}
   Object.assign(settings,{quality:1,sound:false,wind:0,weather:1,hour:14})
   app.still=true;app.reset();app.view=2;app.showcase.update=()=>{}
   app.flight.pos[1]=495
   window.aim=[0,495,0,-25*Math.PI/180,-.225,.415]
  }
  window.loadedTowers=()=>{
    const visible=new Set()
    for(const t of buildings.tiles.values())if(t.landmarks&&t.reveal>.97)for(const id of t.landmarks)visible.add(id)
    return [...visible]
  }
  window.look=([hour,...p])=>{settings.hour=hour;window.aim=p;app.flight.pos=p.slice(0,3);now=3.25}
  window.shore=()=>buildings.quays?.stats
  window.testGL=()=>gl.getError()`
        )
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launchPersistentContext('.playwright/tower-cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1520, height: 900 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const errors = []
const p = browser.pages()[0]
p.on('pageerror', (e) => {
  errors.push(e.message)
  console.log(e)
})
p.on('console', (m) => {
  if (/GL_INVALID|INVALID_OPERATION|WebGL:/.test(m.text())) errors.push(m.text())
})
try {
  await p.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  await p.waitForFunction(() => !!window.town)
  await p.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
  await p.evaluate(() => window.town())
  await p.waitForFunction(() => window.loadedTowers().length === 4, undefined, { timeout: 43000 })
  for (const [name, angle] of [
    ['limmat', null],
    ['crossing', [15.25, -23, 417, 201, 0, -0.141, 0.326]],
    ['tracks', [12.5, -96, 414, 208, 0.85, -0.068, 0.293]],
    ['pontoons', [16, -64, 423, 28, 0, -0.311, 0.413]],
    ['walking', [16, -72, 414, -143, -0.093, -0.08, 0.31]],
    ['tram-night', [21.11, -74, 424, 255, 0.42, -0.176, 0.369]],
    ['arches', [15.25, -71, 416, -94, -0.07, -0.102, 0.39]],
    ['quai', [17.21, 46, 431, 307, -0.407, -0.121, 0.405]],
    ['lamps', [21.36, -39, 421, -108, -0.427, -0.168, 0.398]],
    ['muenster', [16.75, -64, 460, -220, 1.79, -0.128, 0.365]],
    ['clock', [10.16, -126, 448, -293, -1.4, -0.035, 0.33]],
    ['evening', [20.5, -58, 457, -174, -1.76, -0.07, 0.396]],
    ['night', [22.16, -128, 446, -282, -1.222, -0.018, 0.302]],
    ['district', [17.75, -22, 482, 26, -0.271, -0.199, 0.401]],
  ]) {
    if (angle) await p.evaluate((a) => window.look(a), angle)
    await p.waitForTimeout(1780)
    await p.screenshot({ path: '.playwright/old-town-' + name + '.jpg', quality: 95 })
    const data = await p.evaluate(() => [window.loadedTowers(), window.testGL()])
    assert.equal(data[1], 0)
    const moving = await p.evaluate(() => window.shore())
    if (name === 'crossing') assert.ok(moving.cab === 4 && moving.middle === 2 && moving.walk > 20)
    if (name === 'pontoons') assert.ok(moving.skiff > 10 && moving.jetty >= 5)
    if (name === 'walking') assert.ok(moving.walk > 6)
    if (name === 'tram-night') assert.ok(moving.cab >= 2)
    console.log(name, data[0])
  }
  assert.deepEqual(errors, [])
} catch (err) {
  console.log(errors, await p.evaluate(() => window.loadedTowers?.()))
  throw err
} finally {
  await browser.close()
  await server.close()
}
