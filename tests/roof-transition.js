import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import { mkdirSync, writeFileSync } from 'node:fs'
mkdirSync('.playwright', { recursive: true })

// Render two copies of the actual distant layer, with a frozen camera, real
// terrain and city tiles. Only the computation of roof coverage differs.
const injection = `
import {envelope} from './world/stream-city.js'
window.stageCity=([lng,lat,alt,heading,hour,q])=>{
  app.place={...places.find(t=>t.name==='Zürichsee'),lon:lng,lat,alt,heading}
  Object.assign(settings,{quality:q,hour,weather:1,wind:0,sound:false})
  app.still=true;app.reset();app.view=2;app.showcase.update=()=>{}
  app.flight.pos[1]=alt
  window.urban=true
}
window.readyCity=()=>world.ready&&buildings.distant.rendered>0&&[...buildings.tiles.values()].filter(t=>t.buildings&&t.reveal>.98).length>12
function inspectRoofs(cam,uniforms){
 const d=buildings.distant,q=settings.quality
 const w=640,h=336
 const frame=gl.createFramebuffer(),tex=gl.createTexture(),depth=gl.createRenderbuffer()
 gl.activeTexture(gl.TEXTURE0+24)
 gl.bindTexture(gl.TEXTURE_2D,tex)
 gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null)
 gl.bindFramebuffer(gl.FRAMEBUFFER,frame)
 gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0)
 gl.bindRenderbuffer(gl.RENDERBUFFER,depth)
 gl.renderbufferStorage(gl.RENDERBUFFER,gl.DEPTH_COMPONENT24,w,h)
 gl.framebufferRenderbuffer(gl.FRAMEBUFFER,gl.DEPTH_ATTACHMENT,gl.RENDERBUFFER,depth)
 if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Ungültiger Bildpuffer')
 const layers=[0,1].map(()=>({prev:null,pixels:new Uint8Array(w*h*4),jumps:0,peak:0,largest:0,changed:0,total:0}))
 const original=d.shells.use
 const tiles=new Map([...buildings.tiles].filter(([,t])=>t.buildings&&t.range&&t.reveal>.75).map(([u,t])=>[u,{...t,reveal:0,oldReveal:0}]))
 const times={wanted:true,start:0,changed:0}
 d.atlas=null
 for(let i=0;i<98;i++){
   const time=i*1000/60
   d.clock=time
   for(const t of tiles.values()) t.reveal=envelope(times,time)
   d.plan(world,cam,q,tiles)
   gl.bindFramebuffer(gl.FRAMEBUFFER,frame)
   gl.viewport(0,0,w,h)
   for(let pass=0;pass<2;pass++){
     const s=layers[pass]
     gl.clearBufferfv(gl.COLOR,0,[0,0,0,1])
     gl.clearBufferfv(gl.DEPTH,0,[1])
     d.shells.use=values=>original({...values,atlasMix:pass?values.atlasMix:-1})
     d.draw(cam,{...uniforms,viewport:[w,h]},q)
     gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,s.pixels)
     if(s.prev){
       let count=0
       for(let j=0;j<s.pixels.length;j+=4){
         const delta=Math.max(Math.abs(s.pixels[j]-s.prev[j]),Math.abs(s.pixels[j+1]-s.prev[j+1]),Math.abs(s.pixels[j+2]-s.prev[j+2]))
         s.largest=Math.max(s.largest,delta)
         if(delta>0)s.changed++
         if(delta>15)count++
         s.total+=delta
       }
       s.jumps+=count
       s.peak=Math.max(s.peak,count)
     }
     const old=s.prev
     s.prev=s.pixels;s.pixels=old||new Uint8Array(w*h*4)
   }
 }
 d.shells.use=original
 gl.bindFramebuffer(gl.FRAMEBUFFER,null)
 gl.deleteFramebuffer(frame);gl.deleteTexture(tex);gl.deleteRenderbuffer(depth)
 gl.activeTexture(gl.TEXTURE0)
 gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight)
 const [before,after]=layers.map(({prev,pixels,...info})=>info)
 window.roofResult={before,after,tiles:tiles.size,error:gl.getError()}
 d.atlas=null
}
`
const server = await createServer({
  server: { host: '127.0.0.1', port: 4541, strictPort: true, hmr: false },
  plugins: [
    {
      name: 'roof-lab',
      enforce: 'pre',
      transform(src, id) {
        if (id.endsWith('/src/world/district-shaders.js'))
          return src.replace(
            'alpha*=1.-smoothstep(.22,.98,mix(previous,sampleAt.b,atlasMix));',
            'if(atlasMix<0.)alpha*=1.-smoothstep(.27,.93,sampleAt.b);else alpha*=1.-smoothstep(.22,.98,mix(previous,sampleAt.b,atlasMix));',
          )
        if (!id.endsWith('/src/main.js')) return
        return (
          src
            .replace(
              'function cameras(aspect, dt) {',
              `function cameras(aspect, dt) {
     if(window.urban) {
       const dir=basis(app.flight.heading)
       return {dir,cam:{...basis(app.flight.heading,-.225),pos:app.flight.pos,aspect,tan:.415}}
     }`,
            )
            .replace(
              '  requestAnimationFrame(render)\n}',
              '  if(window.testRoofs){window.testRoofs=false;inspectRoofs(cam,uniforms)}\n  requestAnimationFrame(render)\n}',
            ) + injection
        )
      },
    },
  ],
})
await server.listen()
const browser = await chromium.launchPersistentContext('.playwright/roof-cache', {
  channel: 'msedge',
  headless: true,
  viewport: { width: 1520, height: 900 },
  args: ['--enable-webgl', '--ignore-gpu-blocklist'],
})
try {
  const p = browser.pages()[0],
    errors = []
  p.on('pageerror', (e) => {
    console.log(e)
    errors.push(e.message)
  })
  p.on('console', (m) => {
    if (/GL_INVALID|INVALID_OPERATION|WebGL:/.test(m.text())) errors.push(m.text())
  })
  await p.goto(server.resolvedUrls.local[0], { waitUntil: 'domcontentloaded' })
  await p.waitForFunction(() => !!window.stageCity)
  await p.addStyleTag({ content: 'body>*:not(#scene):not(.credit){visibility:hidden}' })
  const results = []
  for (const [name, ...params] of [
    ['zuerich', 8.5434, 47.3684, 495, 335, 14, 1],
    ['bern', 7.456, 46.9413, 637, 330, 21, 1],
    ['samedan', 9.8664, 46.528, 1803, 50, 16.25, 2],
  ]) {
    await p.evaluate((params) => {
      window.roofResult = null
      window.stageCity(params)
    }, params)
    await p.waitForFunction(() => window.readyCity(), undefined, { timeout: 45000 })
    await p.waitForTimeout(3200)
    await p.screenshot({ path: '.playwright/roofs-' + name + '.jpg', quality: 96 })
    await p.evaluate(() => (window.testRoofs = true))
    await p.waitForFunction(() => window.roofResult, undefined, { timeout: 65000 })
    const result = await p.evaluate(() => window.roofResult)
    console.log(name, result)
    results.push({ name, ...result })
    writeFileSync('.playwright/roofs.json', JSON.stringify(results, null, 2))
    assert.equal(result.error, 0)
    assert.ok(result.before.total > 0 && result.after.total > 0)
    assert.deepEqual(errors, [])
  }
  assert.ok(results.every((r) => r.after.peak < r.before.peak))
} finally {
  await browser.close()
  await server.close()
}
