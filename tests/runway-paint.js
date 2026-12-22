// node tests/runway-paint.js
// Sample the real pavement shader over 60 successive advances. One metre
// per step along the centreline, then smaller lateral steps over the paint.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { runwayShader } from '../src/world/runway.js'

const browser = await chromium.launch({
  channel: 'msedge',
  args: ['--enable-webgl', '--ignore-gpu-blocklist', '--disable-background-networking'],
})
try {
  const page = await browser.newPage()
  await page.route('**/*', (r) => r.abort())
  const passes = await page.evaluate((source) => {
    const canvas = document.createElement('canvas')
    // Each 4x4 tile has its own projection. Read inside the tile so all
    // neighbouring fragments used by dFdx/dFdy see the same transform.
    const frames = 60
    canvas.width = 4
    canvas.height = 4 * frames
    const gl = canvas.getContext('webgl2', { antialias: false })
    const program = gl.createProgram()
    function add(type, code) {
      const shader = gl.createShader(type)
      gl.shaderSource(shader, '#version 300 es\nprecision highp float;\n' + code)
      gl.compileShader(shader)
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader))
      gl.attachShader(program, shader)
    }
    add(
      gl.VERTEX_SHADER,
      `
      void main(){
        vec2 uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
        gl_Position=vec4(uv*2.-1.,0.,1.);
      }`,
    )
    add(
      gl.FRAGMENT_SHADER,
      `
      const vec3 eye=vec3(0.,8.,0.),sun=vec3(0.,1.,0.);
      const float light=1.,rain=0.;
      vec3 sunTint(){return vec3(1.);}
      vec3 airColor(vec3 p){return vec3(0.);}
      float noise3(vec3 p){return .5;}
      ${source}
      uniform vec4 axis;
      uniform vec2 origin,advance;
      out vec4 frag;
      void main(){
        float frame=floor(gl_FragCoord.y/4.);
        vec2 offset=mod(gl_FragCoord.xy,4.)-1.5;
        vec2 local=origin+advance*frame+mat2(axis.xy,axis.zw)*offset;
        vec3 p=vec3(local.x,0.,-local.y);
        frag=vec4(runwaySurface(vec3(0.),p,length(p-eye),normalize(p-eye),0.),1.);
      }`,
    )
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
    gl.useProgram(program)
    const loc = (key) => gl.getUniformLocation(program, key)
    gl.uniform4f(loc('strip'), 0, 0, 0, -1)
    gl.uniform2f(loc('dimensions'), 3700, 60)
    function sample(side, along, axes, advance = [0, 1]) {
      gl.uniform4fv(loc('axis'), axes)
      gl.uniform2fv(loc('advance'), advance)
      gl.uniform2f(loc('origin'), side, along)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      const rgba = new Uint8Array(4 * 4 * frames)
      gl.readPixels(1, 0, 1, frames * 4, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
      if (gl.getError() !== gl.NO_ERROR) throw Error('WebGL2')
      const values = Array.from({ length: frames }, (_, i) => rgba[i * 16 + 4])
      return {
        range: Math.max(...values) - Math.min(...values),
        maxStep: Math.max(...values.slice(1).map((v, i) => Math.abs(v - values[i]))),
        mean: values.reduce((a, b) => a + b) / frames,
      }
    }
    return {
      near: sample(0, 100, [0.1, 0, 0, 1]),
      far: sample(0, 1400, [0.5, 0, 0, 60]),
      tilted: sample(0, 1400, [0.4, -36, 0.3, 48]),
      touchdown: sample(14.4, 550, [0.4, 0, 0, 30]),
      threshold: sample(9, 18, [3.75, 0, 0, 0.1], [0.0625, 0]),
      edge: sample(28.25, 920, [0.6, 0, 0, 0.8], [0.025, 0]),
      asphalt: sample(6, 1400, [0.5, 0, 0, 60]),
    }
  }, runwayShader)
  console.table(passes)
  assert.ok(passes.near.range > 100, 'Kontrast der nahen Mittellinie')
  for (const pass of [passes.far, passes.tilted]) {
    assert.ok(pass.maxStep < 10 && pass.range < 32, 'Flackern der fernen Mittellinie')
    assert.ok(pass.mean > passes.asphalt.mean + 46, 'Mittellinie bleibt sichtbar')
  }
  assert.ok(passes.touchdown.maxStep < 16, 'Flackern der Aufsetzzonenmarkierung')
  assert.ok(passes.touchdown.range > 44, 'Aufsetzzonenmarkierung bleibt sichtbar')
  assert.ok(passes.threshold.maxStep < 10 && passes.threshold.range < 32, 'Schwellenbalken')
  assert.ok(passes.threshold.mean > passes.asphalt.mean + 46, 'Schwellenbalken bleiben sichtbar')
  assert.ok(passes.edge.maxStep < 14 && passes.edge.range > 60, 'Pistenrand beim Querrollen')
} finally {
  await browser.close()
}
