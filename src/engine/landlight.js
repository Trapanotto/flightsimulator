import { program } from './gl.js'
import { speciesGLSL } from '../world/forest-species.js'
import { getQualityTier } from '../core/quality.js'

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
  speciesGLSL +
  `
layout(location=0) in vec4 tree;
// The outline of the crown as seen from the sun: an ellipse for broadleaf
// trees, a cone for conifers. It faces the light and needs no depth offset,
// which used to swallow the shadows of small trees.
void main(){
 int side=gl_VertexID/3,corner=gl_VertexID%3;
 float k=corner==0?0.:float(side+corner);
 float angle=k*.7853982;
 vec3 key=treeKey(tree.xz);
 float pine=step(key.x,coniferShare(tree.y,standTone(tree.xz)));
 vec3 right=vec3(sunBasis[0][0],sunBasis[1][0],sunBasis[2][0]);
 vec3 up=vec3(sunBasis[0][1],sunBasis[1][1],sunBasis[2][1]);
 float high=sunBasis[1][2],low=sqrt(max(0.,1.-high*high));
 vec2 edge=vec2(cos(angle),sin(angle));
 float lobe=1.+.16*sin(k*2.4+key.y*31.);
 float broad=.29*(.8+.42*key.z);
 vec2 crown=edge*lobe*vec2(broad,length(vec2(.36*low,broad*high)));
 vec2 cone=edge*vec2(.15,.15*high);
 cone.y=k==2.?.86*low:cone.y;
 vec2 at=mix(crown,cone,pine)*tree.w;
 projectSun(tree.xyz+vec3(0.,mix(.56,.13,pine)*tree.w,0.)+right*at.x+up*at.y);
}`
/**
 * Build tier-specialized cascaded shadow GLSL.
 * - `low`: zero shadow samplers, instant constant 0 return for mobile/weak GPUs
 * - `std`: 8-tap IGN-rotated Poisson disk PCF (Hoch & Ultra)
 * - `max`: 12-tap IGN-rotated Vogel-spiral PCF with smoother penumbras (Referenz)
 * @param {'low' | 'std' | 'max'} [tier]
 */
export function buildLandscapeGLSL(tier = 'std') {
  if (tier === 'low') {
    return `
float landShadow(vec3 p,vec3 n){return 0.;}`
  }
  const maxTier = tier === 'max'
  const taps = maxTier
    ? `
 vec2 texel=1.35/vec2(textureSize(atlas,0));
 float angle=6.2831853*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 float ca=cos(angle),sa=sin(angle);
 mat2 rot=mat2(ca,-sa,sa,ca);
 const vec2 disk[12]=vec2[12](
  vec2(.2041,.0000),vec2(-.2604,.2364),vec2(.0391,-.4492),vec2(.3217,.4215),
  vec2(-.5869,.0718),vec2(.4482,-.4691),vec2(-.0882,.6932),vec2(-.4143,-.6181),
  vec2(.7823,.1514),vec2(-.7496,.3775),vec2(.3374,-.8116),vec2(-.0427,.9544)
 );
 float visibility=0.;
 for(int i=0;i<12;i++){
  visibility+=texture(atlas,tc+vec3(rot*disk[i]*texel,0.));
 }
 return (1.-visibility/12.)*(1.-smoothstep(.795,.983,max(abs(q.x),abs(q.y))/radius));`
    : `
 vec2 texel=1.2/vec2(textureSize(atlas,0));
 // 8-tap Interleaved-Gradient-Noise rotated Poisson disk PCF for smooth penumbras.
 float angle=6.2831853*fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 float ca=cos(angle),sa=sin(angle);
 mat2 rot=mat2(ca,-sa,sa,ca);
 const vec2 disk[8]=vec2[8](
  vec2(-.7071,.7071),vec2(-.0000,-.8750),vec2(.5303,.5303),vec2(-.6250,.0000),
  vec2(.3536,-.3536),vec2(-.3536,-.3536),vec2(.8750,.0000),vec2(.0000,.6250)
 );
 float visibility=0.;
 for(int i=0;i<8;i++){
  visibility+=texture(atlas,tc+vec3(rot*disk[i]*texel,0.));
 }
 return (1.-visibility*.125)*(1.-smoothstep(.795,.983,max(abs(q.x),abs(q.y))/radius));`
  return `
uniform highp sampler2DShadow microSun,nearSun,farSun;
uniform mat3 sunBasis;
uniform vec3 focusM,focusA,focusB;
uniform vec3 areas;
uniform float shadowPass;
float shadeLevel(highp sampler2DShadow atlas,vec3 q,float radius,float bias){
 vec3 tc=.5+vec3(q.xy*(.5/radius),(-q.z-bias)/66000.);${taps}
}
float landShadow(vec3 p,vec3 n){
 if(shadowPass<.5)return 0.;
 vec2 delta=p.xz-eye.xz;
 p.y+=dot(delta,delta)/12742000.;
 float slope=clamp(dot(normalize(n),sun),0.,1.);
 float scale=.19+1.55*(1.-slope);
 vec3 micro=sunBasis*(p-focusM);
 vec3 close=sunBasis*(p-focusA);
 vec3 far=sunBasis*(p-focusB);
 float wm=max(abs(micro.x),abs(micro.y))/areas.x;
 float w=max(abs(close.x),abs(close.y))/areas.y;
 float m=wm<1.?shadeLevel(microSun,micro,areas.x,scale*areas.x/420.):0.;
 float a=wm>.70&&w<1.?shadeLevel(nearSun,close,areas.y,scale*areas.y/731.):0.;
 float b=w>.73?shadeLevel(farSun,far,areas.z,scale*areas.z/583.):0.;
 float nearBlend=mix(m,a,smoothstep(.72,.94,wm));
 if(wm>=1.)nearBlend=a;
 return clamp(nearBlend+b*smoothstep(.76,.95,w),0.,1.)*(1.-rain*.72);
}`
}
export const landscapeGLSL = buildLandscapeGLSL('std')
export class SunMaps {
  constructor(gl) {
    this.gl = gl
    this.staticMesh = program(gl, terrain, shadowFragment)
    this.trees = program(gl, canopy, shadowFragment)
    this.maps = [29, 14, 15].map((unit) => ({
      frame: gl.createFramebuffer(),
      tex: gl.createTexture(),
      unit,
      size: 0,
      grid: null,
      hour: -1,
      time: -Infinity,
      center: new Float32Array(3),
    }))
    this._nearby = []
    this._offset = new Float32Array(3)
    this._sunBasis = new Float32Array(9)
    this._areas = new Float32Array(3)
    this._result = {
      microSun: 29,
      nearSun: 14,
      farSun: 15,
      sunBasis: this._sunBasis,
      areas: this._areas,
      shadowPass: 0,
      focusM: this.maps[0].center,
      focusA: this.maps[1].center,
      focusB: this.maps[2].center,
    }
    this._args = { shadowOrigin: this.maps[0].center, inverseWidth: 1, sunBasis: this._sunBasis }
  }
  update(world, buildings, cam, settings, sun, ground) {
    const gl = this.gl,
      quality = settings.quality
    const sx = sun[0],
      sy = sun[1],
      sz = sun[2]
    // right = norm(cross([0,1,0], sun)) = norm([sz, 0, -sx])
    const rInv = 1 / (Math.hypot(sz, sx) || 1)
    const rx = sz * rInv,
      ry = 0,
      rz = -sx * rInv
    // up = cross(sun, right)
    const ux = sy * rz - sz * ry,
      uy = sz * rx - sx * rz,
      uz = sx * ry - sy * rx
    const sunBasis = this._sunBasis
    sunBasis[0] = rx
    sunBasis[1] = ux
    sunBasis[2] = sx
    sunBasis[3] = ry
    sunBasis[4] = uy
    sunBasis[5] = sy
    sunBasis[6] = rz
    sunBasis[7] = uz
    sunBasis[8] = sz
    const tier = getQualityTier(quality)
    const maxTex =
      (typeof gl.getParameter === 'function' && Number(gl.getParameter(gl.MAX_TEXTURE_SIZE))) || 4096
    const agl = cam.pos[1] - ground
    const useMicro = quality > 0 && agl < (tier.id >= 3 ? 260 : 180)
    const areas = this._areas
    areas[0] = useMicro ? tier.shadowMicroArea : 0.001
    areas[1] = tier.shadowNearArea
    areas[2] = tier.shadowFarArea
    const now = performance.now()
    const result = this._result
    result.shadowPass = +!!quality
    let rebuiltNonForced = false
    for (let i = 0; i < 3; i++) {
      const map = this.maps[i],
        radius = areas[i]
      if (i === 0 && !useMicro && map.size > 0) {
        if (map.size > 1 && agl > (tier.id >= 3 ? 340 : 260)) {
          gl.activeTexture(gl.TEXTURE0 + map.unit)
          gl.bindTexture(gl.TEXTURE_2D, map.tex)
          gl.texImage2D(
            gl.TEXTURE_2D,
            0,
            gl.DEPTH_COMPONENT24,
            1,
            1,
            0,
            gl.DEPTH_COMPONENT,
            gl.UNSIGNED_INT,
            null,
          )
          map.size = 1
        }
        result.focusM = map.center
        continue
      }
      const size = Math.min(maxTex, !quality ? 1 : i === 0 ? tier.shadowMicroSize : tier.shadowMainSize)
      const gap = (2 * radius) / size
      const axis = cam.f
      const fDist = i === 0 ? radius * 0.25 : radius * 0.23
      const fx = cam.pos[0] + axis[0] * fDist
      const fy = ground + Math.min(i === 0 ? 45 : 310, agl)
      const fz = cam.pos[2] + axis[2] * fDist
      const sr = Math.round((fx * rx + fy * ry + fz * rz) / gap) * gap
      const su = Math.round((fx * ux + fy * uy + fz * uz) / gap) * gap
      const ss = Math.round((fx * sx + fy * sy + fz * sz) / gap) * gap
      const cx = rx * sr + ux * su + sx * ss
      const cy = ry * sr + uy * su + sy * ss
      const cz = rz * sr + uz * su + sz * ss
      gl.activeTexture(gl.TEXTURE0 + map.unit)
      gl.bindTexture(gl.TEXTURE_2D, map.tex)
      const resize = map.size !== size
      const hourDelta =
        map.hour == null
          ? Infinity
          : Math.min(Math.abs(map.hour - settings.hour), 24 - Math.abs(map.hour - settings.hour))
      const forced = resize || map.grid !== world.grid || hourDelta > 0.08
      const interval = i === 0 ? 110 : i === 1 ? (buildings?.transitioning ? 82 : 253) : 652
      const stale =
        forced ||
        now - map.time > interval ||
        Math.hypot(cx - map.center[0], cy - map.center[1], cz - map.center[2]) >
          radius * (i === 0 ? 0.14 : 0.097)
      // Stagger non-forced shadow cascade rebuilds to at most 1 per frame to avoid double spikes.
      const needs = forced || (stale && !rebuiltNonForced)
      if (needs) {
        if (!forced) rebuiltNonForced = true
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
        gl.bindTexture(gl.TEXTURE_2D, null)
        map.center[0] = cx
        map.center[1] = cy
        map.center[2] = cz
        map.grid = world.grid
        map.size = size
        map.time = now
        map.hour = settings.hour
        gl.enable(gl.DEPTH_TEST)
        gl.viewport(0, 0, size, size)
        gl.clear(gl.DEPTH_BUFFER_BIT)
        if (quality) {
          const args = this._args
          args.shadowOrigin = map.center
          args.inverseWidth = 1 / radius
          gl.enable(gl.POLYGON_OFFSET_FILL)
          gl.polygonOffset(1.84, 3)
          const shader = this.staticMesh
          shader.use(args)
          shader.set('opacity', 1)
          const maxDist = i === 0 ? 1800 : i === 1 ? 6200 : 25000
          const off = this._offset
          for (const tile of world.casters) {
            const dx = tile.x0 + tile.w * 0.5 - cx,
              dz = tile.z0 + tile.h * 0.5 - cz
            if (Math.hypot(dx, dz) - tile.h * 0.65 > maxDist) continue
            off[0] = tile.x0
            off[1] = 0
            off[2] = tile.z0
            shader.set('offset', off)
            tile.gpu.draw()
          }
          if (i < 2 && settings.buildings && buildings) {
            off[0] = 0
            off[1] = 0
            off[2] = 0
            shader.set('offset', off)
            const range = i === 0 ? 320 : 2120
            // Kiosks and garages are hardly taller than the terrain's offset.
            gl.polygonOffset(1, 2)
            const nearby = this._nearby
            nearby.length = 0
            for (const t of buildings.structures()) {
              if (
                t.reveal > 0.003 &&
                Math.hypot(t.mid[0] - cx, t.mid[1] - cy, t.mid[2] - cz) - t.radius < range
              )
                nearby.push(t)
            }
            for (const t of nearby)
              if (!t.trees) {
                shader.set('opacity', t.reveal)
                t.draw()
              }
            gl.disable(gl.POLYGON_OFFSET_FILL)
            this.trees.use(args)
            for (const t of nearby)
              if (t.trees) {
                this.trees.set('opacity', t.reveal)
                t.cast()
              }
          }
        }
        gl.activeTexture(gl.TEXTURE0 + map.unit)
        gl.bindTexture(gl.TEXTURE_2D, map.tex)
      }
      result[i === 0 ? 'focusM' : i === 1 ? 'focusA' : 'focusB'] = map.center
    }
    gl.disable(gl.POLYGON_OFFSET_FILL)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.bindVertexArray(null)
    gl.activeTexture(gl.TEXTURE0)
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    return result
  }
}
