import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 4385, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'airport',
      enforce: 'pre',
      transform(src, id) {
        if (!id.endsWith('/src/main.js')) return
        return (
          src.replace(
            'function cameras(aspect, dt) {',
            `function cameras(aspect, dt) {
if(window.testAngle){
const [heading,pitch,pos]=window.testAngle
return {cam:{...basis(heading,pitch),aspect,tan:.5,pos},dir:basis(app.flight.heading)}
}
`,
          ) +
          `
window.loadAirport=(name)=>{
app.place=places.find(t=>t.name===name)
app.start=1
app.reset()
app.view=2
app.showcase.update=()=>{}
Object.assign(settings,{sound:false,wind:2,weather:0,quality:1,hour:13})
window.setCamera([world.runway.length*.5,0,name==='Zürich'?3900:2000,0,-Math.PI/2,13])
}
window.setCamera=([a,b,h,y,p,hour])=>{
const s=world.runway
const pos=[s.x+s.dx*a-s.dz*b,0,s.z+s.dz*a+s.dx*b]
pos[1]=(world.elevation(pos)?.h??app.spot.alt)+h
window.testAngle=[s.heading+y,p,pos]
settings.hour=hour
}
window.inspectAir=()=>({loaded:world.loaded,points:lights.count,err:gl.getError()})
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
  viewport: { width: 1280, height: 960 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
const errors = [],
  page = context.pages()[0]
page.on('pageerror', (e) => {
  console.log(e)
  errors.push(e.message)
})
page.on('console', (m) => {
  if (/GL_INVALID|INVALID_OPERATION|WebGL:/.test(m.text())) errors.push(m.text())
})
try {
  await page.goto(server.resolvedUrls.local[0])
  await page.waitForFunction(() => window.loadAirport)
  await page.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
  for (const name of ['Zürich', 'Samedan']) {
    await page.evaluate((name) => window.loadAirport(name), name)
    await page.waitForFunction(() => window.inspectAir().loaded > 28)
    await page.waitForTimeout(3700)
    const id = name === 'Zürich' ? 'zurich' : 'samedan'
    const shot = (title) =>
      page.screenshot({ path: '.playwright/airport-' + id + '-' + title + '.jpg', quality: 95 })
    await shot('top')
    const zurich = name === 'Zürich'
    const see = async (title, pose) => {
      await page.evaluate((pose) => window.setCamera(pose), pose)
      await page.waitForTimeout(1550)
      await page.evaluate((pose) => window.setCamera(pose), pose)
      await page.waitForTimeout(700)
      await shot(title)
    }
    await see(
      'apron',
      zurich ? [1632, -211, 62, -0.431, -0.339, 16.5] : [260, -54, 43, -0.298, -0.313, 16.5],
    )
    await see(
      'ramp',
      zurich ? [1766, -275, 3.2, -0.711, -0.039, 13] : [346, -68, 3.2, -0.691, -0.04, 13],
    )
    await see(
      'night',
      zurich ? [1580, -179, 61, -0.416, -0.275, 21.1] : [226, -25, 36, -0.428, -0.239, 21.1],
    )
    const stats = await page.evaluate(() => window.inspectAir())
    console.log(name, stats)
    assert.equal(stats.err, 0)
  }
  assert.deepEqual(errors, [])
} finally {
  await context.close()
  await server.close()
}
