import { program } from '../engine/gl.js'
import { viewGLSL } from '../engine/sky-core.js'
import { localPosition } from '../world/apron.js'
import { atDistance } from './taxi.js'

// Optional game guidance, rendered slightly above the actual mesh, with
// normal depth testing. Each arrow is anchored to a fixed route distance.
const vertex =
  viewGLSL +
  `
layout(location=0) in vec4 anchor;
layout(location=1) in vec2 tangent;
uniform float progress,finish;
out vec2 coord;
flat out float fade;
flat out float target;
const vec2 corners[6]=vec2[6](vec2(-1.,-1.),vec2(1.,-1.),vec2(1.,1.),vec2(-1.,-1.),vec2(1.,1.),vec2(-1.,1.));
void main(){
  coord=corners[gl_VertexID];
  vec2 right=vec2(-tangent.y,tangent.x);
  vec3 p=anchor.xyz-eye;
  float distanceToEye=length(p);
  float size=1.05+smoothstep(13.,73.,distanceToEye)*.87;
  p.xz+=size*(coord.y*tangent+coord.x*right);
  p.y+=.11-dot(p.xz,p.xz)/12742000.;
  float d=anchor.w-progress;
  target=step(finish-.05,anchor.w);
  fade=(1.-smoothstep(65.,144.,distanceToEye))*smoothstep(-6.,3.,d);
  fade*=.58+.30*pow(.5+.5*cos(anchor.w*.19-time*3.6),2.);
  gl_Position=project(p,1.,99000.);
}`
const fragment = `
uniform float occupied;
in vec2 coord;
flat in float fade;
flat in float target;
out vec4 frag;
void main(){
  float y=coord.y+abs(coord.x)*.93-.42;
  float edge=max(abs(y)-.176,abs(coord.x)-.831);
  if(target>.5)edge=max(abs(coord.y)-.16,abs(coord.x)-.89);
  float aa=clamp(fwidth(edge)*.55,.012,.16);
  float cover=1.-smoothstep(.061-aa,.061+aa,edge);
  if(cover<.02)discard;
  vec3 hue=mix(vec3(.25,.921,1.),mix(vec3(1.,.734,.096),vec3(1.,.083,.024),occupied),target);
  frag=vec4(mix(hue,vec3(.016,.135,.227),smoothstep(-aa,aa,edge)),fade*cover);
}`
export class TaxiGuide {
  constructor(gl) {
    this.gl = gl
    this.program = program(gl, vertex, fragment)
    this._guideU = {}
    this.vao = gl.createVertexArray()
    gl.bindVertexArray(this.vao)
    this.buffer = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    this.data = new Float32Array(50 * 6)
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW)
    for (let i = 0; i < 2; i++) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, i === 0 ? 4 : 2, gl.FLOAT, false, 24, 16 * i)
      gl.vertexAttribDivisor(i, 1)
    }
    gl.bindVertexArray(null)
  }
  draw(app, uniforms) {
    const { circuit: c, world } = app,
      t = c?.taxi
    if (
      !t ||
      !app.hud ||
      !c.visible ||
      app.walk ||
      !app.flight.onGround ||
      t.ready ||
      app.state !== 'flight'
    )
      return
    const gl = this.gl,
      r = t.route,
      finish = t.approachingHold ? t.holdAt : r.length
    let count = 0
    const first = Math.max(0, Math.floor((t.s - 7) / 6) * 6)
    const push = (s) => {
      const u = atDistance(r, s)
      const [x, z] = localPosition(t.strip, u.a, u.b)
      const h = world.visibleSurface([x, 0, z])?.h
      if (!Number.isFinite(h)) return
      const { dx, dz } = t.strip
      this.data.set([x, h, z, s, dx * u.da - dz * u.db, dz * u.da + dx * u.db], count * 6)
      count++
    }
    for (let s = first; s < Math.min(first + 162, finish - 3); s += 6) push(s)
    if (finish < first + 160) push(finish)
    if (!count) return
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, count * 6)
    gl.bindVertexArray(this.vao)
    gl.enable(gl.BLEND)
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    const gu = Object.assign(this._guideU, uniforms)
    gu.progress = t.s
    gu.finish = finish
    gu.occupied = +t.occupied
    this.program.use(gu)
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    gl.bindVertexArray(null)
  }
}
