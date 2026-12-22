import { program } from './gl.js'
import { add, mul, cross, norm, dot, sub } from './math.js'

const shadowFragment = `
uniform float opacity;
void main(){
 float threshold=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
 if(opacity<=threshold) discard;
}`
const projection = `
uniform mat3 sunBasis;
uniform vec3 shadowOrigin;
uniform float inverseWidth;
void projectSun(vec3 p){
 vec3 q=sunBasis*(p-shadowOrigin);
 gl_Position=vec4(q.xy*inverseWidth,-q.z/33000.,1.);
}`
const terrain =
  projection +
  `
layout(location=0) in vec3 point;
uniform vec3 offset;
void main(){projectSun(point+offset);}`
const canopy =
  projection +
  `
layout(location=0) in vec4 tree;
void main(){
 const vec2 outline[9]=vec2[9](vec2(-.16,.28),vec2(.16,.28),vec2(-.235,.56),
 vec2(-.235,.56),vec2(.16,.28),vec2(.21,.56),vec2(-.235,.56),vec2(.21,.56),vec2(0.,1.));
 vec2 xy=outline[gl_VertexID%9]*tree.w;
 vec3 p=tree.xyz+vec3(0.,xy.y,0.);
 if(gl_VertexID<9)p.x+=xy.x;else p.z+=xy.x;
 projectSun(p);
}`
export const landscapeGLSL = `
uniform highp sampler2DShadow nearSun,farSun;
uniform mat3 sunBasis;
uniform vec3 focusA,focusB;
uniform vec2 areas;
uniform float shadowPass;
float shadeLevel(highp sampler2DShadow atlas,vec3 q,float radius,float bias){
 vec3 tc=.5+vec3(q.xy*(.5/radius),(-q.z-bias)/66000.);
 vec2 d=.65/vec2(textureSize(atlas,0));
 float visibility=.25*(texture(atlas,tc+vec3(d,0.))+texture(atlas,tc-vec3(d,0.))+
 texture(atlas,tc+vec3(-d.x,d.y,0.))+texture(atlas,tc+vec3(d.x,-d.y,0.)));
 return (1.-visibility)*(1.-smoothstep(.795,.983,max(abs(q.x),abs(q.y))/radius));
}
float landShadow(vec3 p,vec3 n){
 if(shadowPass<.5)return 0.;
 vec2 delta=p.xz-eye.xz;
 p.y+=dot(delta,delta)/12742000.;
 float slope=clamp(dot(normalize(n),sun),0.,1.);
 float scale=.19+1.55*(1.-slope);
 vec3 close=sunBasis*(p-focusA);
 vec3 far=sunBasis*(p-focusB);
 float w=max(abs(close.x),abs(close.y))/areas.x;
 float a=w<1.?shadeLevel(nearSun,close,areas.x,scale*areas.x/731.):0.;
 float b=w>.73?shadeLevel(farSun,far,areas.y,scale*areas.y/583.):0.;
 return clamp(a+b*smoothstep(.76,.95,w),0.,1.)*(1.-rain*.72);
}`
export class SunMaps {
  constructor(gl) {
    this.gl = gl
    this.staticMesh = program(gl, terrain, shadowFragment)
    this.trees = program(gl, canopy, shadowFragment)
    this.maps = [0, 1].map((i) => ({
      frame: gl.createFramebuffer(),
      tex: gl.createTexture(),
      unit: 14 + i,
      size: 0,
      grid: null,
      hour: -1,
      time: -Infinity,
      center: [0, 0, 0],
    }))
  }
  update(world, buildings, cam, settings, sun, ground) {
    const gl = this.gl,
      quality = settings.quality
    const right = norm(cross([0, 1, 0], sun)),
      up = cross(sun, right)
    const sunBasis = [right[0], up[0], sun[0], right[1], up[1], sun[1], right[2], up[2], sun[2]]
    const areas = [quality === 2 ? 940 : 810, 13200]
    const now = performance.now()
    const result = { nearSun: 14, farSun: 15, sunBasis, areas, shadowPass: +!!quality }
    for (let i = 0; i < 2; i++) {
      const map = this.maps[i],
        radius = areas[i]
      const size = !quality ? 1 : quality === 2 ? 2048 : 1280
      const gap = (2 * radius) / size
      const axis = cam.f
      const focus = [
        cam.pos[0] + axis[0] * radius * 0.23,
        ground + Math.min(310, cam.pos[1] - ground),
        cam.pos[2] + axis[2] * radius * 0.23,
      ]
      const snap = (b) => mul(b, Math.round(dot(focus, b) / gap) * gap)
      const center = add(snap(right), add(snap(up), snap(sun)))
      gl.activeTexture(gl.TEXTURE0 + map.unit)
      gl.bindTexture(gl.TEXTURE_2D, map.tex)
      const resize = map.size !== size
      const needs =
        resize ||
        map.grid !== world.grid ||
        map.hour !== settings.hour ||
        now - map.time > (i ? 652 : buildings?.transitioning ? 82 : 253) ||
        Math.hypot(...sub(center, map.center)) > radius * 0.097
      if (needs) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, map.frame)
        if (resize) {
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.DEPTH_COMPONENT24,
            size,
            size,
            0,
            gl.DEPTH_COMPONENT,
            gl.UNSIGNED_INT,
            null,
          )
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE)
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL)
          for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
            gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, map.tex, 0)
          gl.drawBuffers([gl.NONE])
          gl.readBuffer(gl.NONE)
        }
        Object.assign(map, { center, grid: world.grid, size, time: now, hour: settings.hour })
        gl.enable(gl.DEPTH_TEST)
        gl.viewport(0, 0, size, size)
        gl.clear(gl.DEPTH_BUFFER_BIT)
        if (quality) {
          const args = { shadowOrigin: center, inverseWidth: 1 / radius, sunBasis }
          gl.enable(gl.POLYGON_OFFSET_FILL)
          gl.polygonOffset(1.84, 3)
          const shader = this.staticMesh
          shader.use(args)
          shader.set('opacity', 1)
          for (const tile of world.casters) {
            const dx = tile.x0 + tile.w * 0.5 - center[0],
              dz = tile.z0 + tile.h * 0.5 - center[2]
            if (Math.hypot(dx, dz) - tile.h * 0.65 > (i ? 25000 : 6200)) continue
            shader.set('offset', [tile.x0, 0, tile.z0])
            tile.gpu.draw()
          }
          if (!i && settings.buildings && buildings) {
            shader.set('offset', [0, 0, 0])
            const nearby = [...buildings.structures()].filter(
              (t) => Math.hypot(...sub(t.mid, center)) - t.radius < 2120,
            )
            for (const t of nearby)
              if (!t.trees && t.reveal > 0.003) {
                shader.set('opacity', t.reveal)
                t.draw()
              }
            this.trees.use(args)
            for (const t of nearby)
              if (t.trees && t.reveal > 0.003) {
                this.trees.set('opacity', t.reveal)
                t.cast()
              }
          }
        }
      }
      result[i ? 'focusB' : 'focusA'] = map.center
    }
    gl.disable(gl.POLYGON_OFFSET_FILL)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.bindVertexArray(null)
    gl.activeTexture(gl.TEXTURE0)
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    return result
  }
}
