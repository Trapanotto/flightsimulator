import { program } from './gl.js'
import { sub, clamp } from './math.js'
import { getQualityTier } from '../core/quality.js'
import {
  blockPass,
  blurPass,
  halfDepth,
  moverFragment,
  moverVertex,
  occlusionFilter,
  occlusionPass,
  rigidMotion,
  still,
  temporalPass,
  turn,
  velocityPass,
  worldMotion,
} from './temporal.js'

// One stratified 2D pattern, balanced about the centre of the pixel.
// Move geometry in clip space. The aircraft and the cockpit follow the same
// pattern, otherwise they could not share the temporal filter.
const sequence = [
  [1, -3],
  [-1, 3],
  [5, 1],
  [-5, -1],
  [-3, -5],
  [3, 5],
  [7, -7],
  [-7, 7],
]
export function sampleView(view, lens, viewport, phase) {
  const offset = sequence[phase % sequence.length]
  const result = view.slice()
  for (let i = 0; i < 2; i++) {
    const shift = (offset[i] * lens[i]) / (8 * viewport[i])
    for (let j = 0; j < 9; j += 3) result[i + j] += view[2 + j] * shift
  }
  return result
}
// View matrix for objects that bring their own camera, such as the cockpit.
export const steadyView = (view, lens, u) =>
  u.subpixel == null ? view : sampleView(view, lens, u.viewport, u.subpixel)
export function historyWeight(prev, u, key) {
  if (
    !prev ||
    prev.key !== key ||
    u.time < prev.time ||
    u.time - prev.time > 0.24 ||
    Math.abs(prev.pulse - u.pulse) > 0.09
  )
    return 0
  if (Math.abs(u.lens[1] / prev.lens[1] - 1) > 0.083 || Math.hypot(...sub(u.eye, prev.eye)) > 128)
    return 0
  let delta = 0
  for (let i = 0; i < 9; i++) delta += (prev.view[i] - u.view[i]) ** 2
  return 0.9 * clamp(1 - delta * 6)
}

export const airLightGLSL = `
uniform highp sampler2D scattering;
uniform float airPower;
vec3 shaftLight(vec3 c,vec2 tc,vec3 ray,float depth){
 if(airPower<=0.)return c;
 vec4 haze=textureLod(scattering,tc,0.);
 float surface=clamp(log2(1.+depth)/17.,0.,1.);
 float weight=airPower*(1.-smoothstep(.032,.14,abs(surface-haze.a)));
 float forward=max(0.,dot(ray,sun));
 vec3 tint=mix(vec3(.89,.936,1.),sunTint(),.61+.39*warmth);
 vec3 inscatter=haze.r*tint*(.048+.255*pow(forward,5.)+.238*pow(forward,24.));
 return c*(1.-weight*haze.g*.157)+weight*inscatter;
}
`
// March camera rays only as far as the first opaque pixel or cloud front.
// The same depth cascades and column map light both surfaces and suspended
// droplets. One scattering sample is shared by several output pixels.
const airVolume = `
in vec2 uv;
out vec4 frag;
uniform highp sampler2D depthMap,rangeMap,skyMap;
uniform highp sampler2DShadow farSun;
uniform mat3 sunBasis;
uniform vec3 focusB;
uniform vec3 areas;
uniform float sampleCount;
void main(){
 vec2 tc=.5+.5*uv;
 float z=99000./(99000.-98999.*textureLod(depthMap,tc,0.).r);
 vec3 rd=vec3(uv*lens,1.)*view;
 vec4 span=textureLod(rangeMap,tc,0.);
 float first=56000.*(span.r+span.b/255.);
 float rayDistance=min(z*length(rd),21500.);
 float reach=mix(rayDistance,min(first,rayDistance),smoothstep(.07,.92,textureLod(skyMap,tc,0.).a));
 rd=normalize(rd);
 vec3 increment=rd*(reach/sampleCount);
 float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
 vec3 p=eye+increment*(.17+.66*jitter);
 vec2 integral=vec2(0.);
 float transmission=1.;
 float thin=reach/(sampleCount*max(12200.,visibility));
 for(int i=0;i<20;i++){
   if(float(i)>=sampleCount)break;
   float altitude=exp(-max(p.y-900.,0.)*.000406);
   float moisture=1.+.94*inversion.y*(1.-smoothstep(inversion.x-90.,inversion.x+290.,p.y));
   float opacity=clamp(thin*altitude*moisture*2.65,.0,.39);
   vec3 coord=sunBasis*(p-focusB);
   vec2 xy=.5+.5*coord.xy/areas.z;
   float shade=1.-textureLod(farSun,vec3(xy,.5+(-coord.z-9.)/66000.),0.);
   shade*=1.-smoothstep(.39,.49,max(abs(xy.x-.5),abs(xy.y-.5)));
   if(columnPlane.w>1.){
     vec2 cloud=columnCoord(p);
     float fade=1.-smoothstep(.4,.49,max(abs(cloud.x-.5),abs(cloud.y-.5)));
     shade=1.-(1.-shade)*(1.-shadowColumn(cloud,p.y)*fade);
   }
   integral+=vec2(1.-shade,shade)*transmission*opacity;
   transmission*=1.-opacity;
   p+=increment;
 }
 frag=vec4(integral,0.,log2(1.+z)/17.);
}`

// Log-average metering and the light scattered in the lens share a pyramid.
// Its last level is read by a 1x1 exposure pass entirely on GPU. Weighting
// by brightness keeps a single glint from pulsing in the wide levels. Only
// the landscape is metered, so that a dark cockpit cannot bleach the view.
const extract = `
uniform highp sampler2D source,landscape;
uniform vec2 pixel;
uniform float night;
in vec2 uv;out vec4 frag;
void main(){
 vec2 tc=.5+.5*uv;
 vec3 sum=vec3(0.);
 float total=0.;
 for(int i=0;i<5;i++){
   vec2 o=i==4?vec2(0.):vec2(i<2?-1.:1.,i%2==0?-1.:1.);
   vec3 sc=textureLod(source,tc+o*pixel,0.).rgb;
   if(any(isnan(sc))||any(isinf(sc)))sc=vec3(0.);
   vec3 c=min(max(sc,vec3(0.)),vec3(5.));
   c*=c;
   float w=(i==4?2.:1.)/(1.+max(c.r,max(c.g,c.b)));
   sum+=c*w;total+=w;
 }
 vec3 c=sum/total;
 float peak=max(c.r,max(c.g,c.b));
 float knee=mix(.52,.12,night);
 float over=max(0.,peak-knee);
 c*=over*over/(over+.35)/max(.001,peak);
 float Y=dot(textureLod(landscape,tc,0.).rgb,vec3(.2126,.7152,.0722));
 if(!(Y>=0.)||isinf(Y))Y=0.;
 frag=vec4(c,clamp((log2(.015+Y*Y)+6.5)/8.,0.,1.));
}`
// Walk back up the pyramid. Each level adds its own, narrower halo.
const spread = `
uniform highp sampler2D pyramid,wider;
uniform float level,share,first,fast;
in vec2 uv;out vec4 frag;
vec3 tent(highp sampler2D map,vec2 tc,float lod){
 vec2 o=1./vec2(textureSize(map,int(lod)));
 if(fast>.5){
   vec2 h=o*.5;
   return .25*(textureLod(map,tc+vec2(-h.x,-h.y),lod).rgb+
     textureLod(map,tc+vec2(h.x,-h.y),lod).rgb+
     textureLod(map,tc+vec2(-h.x,h.y),lod).rgb+
     textureLod(map,tc+vec2(h.x,h.y),lod).rgb);
 }
 vec3 c=textureLod(map,tc,lod).rgb*4.;
 for(int i=0;i<4;i++){
   vec2 k=i<2?vec2(float(i)*2.-1.,0.):vec2(0.,float(i)*2.-5.);
   vec2 e=vec2(i<2?-1.:1.,i%2==0?-1.:1.);
   c+=2.*textureLod(map,tc+k*o,lod).rgb+textureLod(map,tc+e*o,lod).rgb;
 }
 return c/16.;
}
void main(){
 vec2 tc=.5+.5*uv;
 vec3 c=share*tent(pyramid,tc,level);
 if(first<.5)c+=tent(wider,tc,0.);
 frag=vec4(c,1.);
}`
const meter = `
uniform highp sampler2D pyramid,priorMeter;
uniform float night,adapt,resetMeter;
out vec4 frag;
void main(){
 float avg=textureLod(pyramid,vec2(.5),15.).a*8.-6.5;
 if(isnan(avg)||isinf(avg))avg=mix(-2.3,-5.19,night);
 // Bright snow should stay white, with headroom for fine ridges and
 // direct reflections. A dark valley can retain its actual black level.
 float base=mix(-2.3,-5.19,night);
 float ev=clamp((base-avg)*mix(.3,.23,night),-.57,mix(.74,.52,night));
 float before=textureLod(priorMeter,vec2(.5),0.).x*2.-1.;
 if(isnan(before)||isinf(before))before=ev;
 float speed=ev<before?3.2:1.21;
 float weight=max(resetMeter,1.-exp(-adapt*speed));
 frag=vec4(.5+.5*mix(before,ev,weight),0.,0.,1.);
}`
const develop = `
in vec2 uv;
uniform highp sampler2D source,halo,meterMap;
uniform float night,casStrength,anamorphic;
out vec4 frag;
vec3 agxContrast(vec3 x){
 vec3 x2=x*x;
 vec3 x4=x2*x2;
 return 15.5*x4*x2-40.14*x4*x+31.96*x4-6.868*x2*x+0.4298*x2+0.1191*x-0.00232;
}
vec3 agxTonemap(vec3 color){
 const mat3 inset=mat3(
  .84247906,.04232824,.04237565,
  .07843360,.87846864,.07843360,
  .07922375,.07916613,.87914297
 );
 const mat3 outset=mat3(
  1.19687900,-.05289685,-.05297164,
  -.09802088,1.15190313,-.09804345,
  -.09902974,-.09896118,1.15107368
 );
 vec3 v=inset*max(color,vec3(0.));
 v=clamp(log2(max(v,vec3(1e-6))),-12.47393,4.026069);
 v=(v+12.47393)/(4.026069+12.47393);
 v=agxContrast(v);
 v=max(outset*v,vec3(0.));
 // AgX Punchy look — returns display-encoded sRGB (do NOT apply sqrt/gamma again).
 vec3 lw=vec3(.2126,.7152,.0722);
 v=pow(max(v,vec3(0.)),vec3(1.24));
 return max(mix(vec3(dot(v,lw)),v,1.18),vec3(0.));
}
void main(){
 vec2 tc=uv*.5+.5;
 vec3 base=max(textureLod(source,tc,0.).rgb,vec3(0.));
 float ev=textureLod(meterMap,vec2(.5),0.).r*2.-1.;
 // Existing material outputs follow a display response. Undo it before
 // combining light levels, then develop with AgX filmic tonemapping.
 vec3 radiance=base*base;
 vec3 glow=textureLod(halo,tc,0.).rgb;
 if(anamorphic>.001){
   vec2 shift=vec2(14./vec2(textureSize(halo,0)).x,0.);
   vec3 streak=.5*(textureLod(halo,tc+shift,0.).rgb+textureLod(halo,tc-shift,0.).rgb);
   float flare=max(0.,dot(streak,vec3(.2126,.7152,.0722))-.08);
   glow+=streak*vec3(1.15,.94,.72)*flare*anamorphic;
 }
 radiance+=glow*mix(.11,.3,night);
 // Natural light fall-off towards the corners of a wide lens.
 radiance*=1.-.075*dot(uv,uv);
 vec3 linearLit=max(radiance*exp2(ev),vec3(0.));
 // Single-gamma baseline display color with luminance shoulder to preserve hue.
 vec3 rawDisp=sqrt(linearLit);
 float rawLum=dot(rawDisp,vec3(.2126,.7152,.0722));
 float shoulder=max(0.,rawLum-.69);
 float yRaw=min(rawLum,.69)+.31*(1.-exp(-shoulder/.31));
 vec3 shouldered=rawDisp*(yRaw/max(.0001,rawLum));
 // Blend display-encoded AgX directly in display space (no double gamma).
 vec3 agx=agxTonemap(linearLit*1.12);
 vec3 x=mix(shouldered,agx,.68);
 // Band-limited local contrast recovery plus Contrast-Adaptive Sharpening (CAS)
 // reusing the same 4 neighbor taps so silhouettes never ring.
 float y=dot(x,vec3(.2126,.7152,.0722));
 vec2 texel=1./vec2(textureSize(source,0));
 vec3 s0=textureLod(source,tc+texel*vec2(1.6,.35),0.).rgb;
 vec3 s1=textureLod(source,tc-texel*vec2(1.6,.35),0.).rgb;
 vec3 s2=textureLod(source,tc+texel*vec2(-.35,1.6),0.).rgb;
 vec3 s3=textureLod(source,tc-texel*vec2(-.35,1.6),0.).rgb;
 vec3 lw=vec3(.2126,.7152,.0722);
 vec3 blur=s0+s1+s2+s3;
 float bY=dot(base,lw);
 float n0=dot(s0,lw),n1=dot(s1,lw),n2=dot(s2,lw),n3=dot(s3,lw);
 float band=bY-.25*dot(blur,lw);
 float mnY=min(bY,min(min(n0,n1),min(n2,n3)));
 float mxY=max(bY,max(max(n0,n1),max(n2,n3)));
 float casAmp=clamp(min(mnY,1.-mxY)/max(mxY,1e-4),0.,1.);
 float relief=clamp((.26+casStrength*casAmp)*band,-.032,.032);
 float toe=smoothstep(.008,.16,y)*(1.-smoothstep(.28,.67,y));
 // On a clear day the whole sky fills the shade. Open it up without
 // lifting black or flattening the sunlit half of the picture.
 x*=1.+.46*(1.-night)*(1.-smoothstep(.03,.44,y));
 x=mix(vec3(y),x,1.06)+relief-.014*toe*(1.-night);
 // Saturated emitters have a near-white core, whereas reflected
 // highlights and the edges of a cloud retain the source colour.
 float emitter=smoothstep(1.03,1.94,rawLum);
 x=mix(x,vec3(.996,.994,.982),emitter*.94);
 float d=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
 frag=vec4(clamp(x,vec3(0.),vec3(1.))+d/255.,1.);
}`

const bloomLevels = [0.3, 0.26, 0.2, 0.14, 0.1]
export class CameraResponse {
  constructor(gl, full, common) {
    this.gl = gl
    this.hdr = !!gl.getExtension('EXT_color_buffer_float')
    this.air = program(gl, full, common + airVolume)
    this.extract = program(gl, full, extract)
    this.spread = program(gl, full, spread)
    this.meter = program(gl, full, meter)
    this.develop = program(gl, full, develop)
    // Without float targets there is no room for depth or velocity. The
    // filter then derives the camera movement from the depth buffers.
    this.temporal = program(gl, full, temporalPass(this.hdr))
    if (this.hdr) {
      this.half = program(gl, full, halfDepth)
      this.occlusion = program(gl, full, occlusionPass)
      this.smooth = program(gl, full, occlusionFilter)
      this.velocity = program(gl, full, velocityPass)
      this.mover = program(gl, moverVertex, moverFragment)
      this.block = program(gl, full, blockPass)
      this.blur = program(gl, full, blurPass)
    }
    this.index = 0
    this.frame = gl.createFramebuffer()
    this.moverFrame = gl.createFramebuffer()
    this.textures = new Map()
    this.places = new Map()
    this._nextPlaces = new Map()
    this._airU = {}
    this._shadeU = {}
    this._temporalU = {}
    this._litTarget = { tex: null, w: 0, h: 0 }
    this._prevEye = [0, 0, 0]
    this._prevLens = [0, 0]
    this._savedView = new Float32Array(9)
    this._prevView = new Float32Array(9)
    this._prevPose = new Float32Array(9)
    this._prevPos = new Float32Array(3)
    this._prev = {
      view: this._prevView,
      eye: this._prevEye,
      lens: this._prevLens,
      time: 0,
      key: '',
      meterKey: '',
      pulse: 0,
      pose: null,
      pos: null,
    }
    /** @type {Record<number, WebGLTexture | null>} */
    this._bound = { 4: null, 25: null, 26: null, 27: null, 28: null }
    this._extent = [0, 0]
    this._halfExtent = [0, 0]
    this._pixel = [0, 0]
    this._pace = [0, 0]
    this._halfU = { depthMap: 7, nearMap: 11 }
    this._occU = {
      halfMap: 25,
      lens: null,
      extent: this._halfExtent,
      lamp: null,
      slices: 2,
      marches: 5,
      phase: 0,
      day: 0,
    }
    this._smoothU = { halfMap: 25, source: 26 }
    this._now = { view: null, eye: null, pose: null, pos: null }
    this._motionU = {
      lens: null,
      lastLens: null,
      depthMap: 7,
      nearMap: 11,
      worldTurn: null,
      worldShift: null,
      nearTurn: null,
      nearShift: null,
    }
    this._blockU = { motionMap: 28, pace: this._pace, spreadBlocks: 0 }
    this._blurU = {
      source: 26,
      motionMap: 28,
      blockMap: 27,
      pace: this._pace,
      extent: this._extent,
      taps: 8,
      phase: 0,
    }
    this._extractU = { source: 26, landscape: 6, night: 0, pixel: this._pixel }
    this._spreadU = { pyramid: 27, wider: 28, level: 0, share: 0, first: 0, fast: 0 }
    this._meterU = { pyramid: 27, priorMeter: 28, night: 0, resetMeter: 0, adapt: 0 }
    this._devU = { source: 26, halo: 27, meterMap: 28, night: 0, casStrength: 0, anamorphic: 0 }
  }
  bind(unit, texture) {
    const gl = this.gl
    if (unit in this._bound) this._bound[unit] = texture
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, texture)
  }
  target(name, w, h, hdr = this.hdr, mip = false, format = null) {
    const gl = this.gl
    let entry = this.textures.get(name)
    if (!entry) {
      entry = { tex: gl.createTexture() }
      this.textures.set(name, entry)
    }
    if (entry.w !== w || entry.h !== h) {
      this.bind(0, entry.tex)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
      if (format) {
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.R32F, w, h, 0, gl.RED, gl.FLOAT, null)
      } else
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          hdr ? gl.RGBA16F : gl.RGBA8,
          w,
          h,
          0,
          gl.RGBA,
          hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
          null,
        )
      entry.w = w
      entry.h = h
      gl.bindTexture(gl.TEXTURE_2D, null)
    }
    return entry
  }
  draw(target, shader, params) {
    const gl = this.gl
    for (const u of [4, 25, 26, 27, 28]) if (this._bound[u] === target.tex) this.bind(u, null)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.tex, 0)
    gl.viewport(0, 0, target.w, target.h)
    shader.use(params)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  release() {
    // The performance preset does not sample the film buffers. Let the
    // driver reclaim the two full-resolution history images immediately.
    if (this.textures.size) {
      const gl = this.gl
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, null, 0)
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      for (const target of this.textures.values()) gl.deleteTexture(target.tex)
      this.textures.clear()
    }
    this.places.clear()
    this._nextPlaces.clear()
    this._bound = { 4: null, 25: null, 26: null, 27: null, 28: null }
    this.previous = null
    this.weight = 0
  }
  prepare(u, key, meterKey = key) {
    const weight = historyWeight(this.previous, u, key)
    this.weight = weight
    this.key = key
    this.meterKey = meterKey
    this._savedView.set(u.view)
    this.view = this._savedView
    this.jittered = sampleView(this.view, u.lens, u.viewport, u.frame)
    u.view = this.jittered
    u.subpixel = u.frame
    u.movers = []
  }
  // Water, reflections and light shafts of the landscape.
  world(shading, u, q, lit) {
    const tier = getQualityTier(q)
    const [w, h] = u.viewport
    const factor = tier.airDiv
    const air = this.target('air', Math.ceil(w / factor), Math.ceil(h / factor), false)
    const power =
      u.light * (1 - u.night) * (1 - 0.81 * u.rain) * (0.35 + 0.65 * Math.max(u.warmth, u.cover))
    const shafts = power > 0.025 && !!u.shadowPass
    u.view = this.view
    if (shafts) {
      const au = Object.assign(this._airU, u)
      au.depthMap = 7
      au.sampleCount = tier.airSamples
      this.draw(air, this.air, au)
    }
    this.bind(25, air.tex)
    const lt = this._litTarget
    lt.tex = lit
    lt.w = w
    lt.h = h
    const su = Object.assign(this._shadeU, u)
    su.sceneMap = 6
    su.depthMap = 7
    su.traceSteps = tier.ssrSteps
    su.airPower = shafts ? power : 0
    su.scattering = 25
    this.draw(lt, shading, su)
  }
  // Movement of everything that does not stand still in the landscape.
  movers(target, u, prev, depth) {
    const gl = this.gl,
      seen = this._nextPlaces
    seen.clear()
    const list = u.movers ?? []
    if (list.length) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.moverFrame)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.tex, 0)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0)
      gl.enable(gl.DEPTH_TEST)
      gl.depthMask(false)
      gl.enable(gl.POLYGON_OFFSET_FILL)
      gl.polygonOffset(-1, -2)
      this.mover.use({
        nearMap: 11,
        view: u.view,
        clipView: this.jittered,
        lastView: prev?.view ?? u.view,
        lens: u.lens,
        lastLens: prev?.lens ?? u.lens,
      })
      for (const m of list) {
        const old = this.places.get(m.id)
        seen.set(m.id, m)
        if (
          !old ||
          !prev ||
          Math.hypot(m.pos[0] - old.pos[0], m.pos[1] - old.pos[1], m.pos[2] - old.pos[2]) > 30
        )
          continue
        this.mover.set('pose', m.pose)
        this.mover.set('lastPose', old.pose)
        this.mover.set('place', sub(m.pos, u.eye))
        this.mover.set('lastPlace', sub(old.pos, prev.eye))
        m.draw()
      }
      gl.disable(gl.POLYGON_OFFSET_FILL)
      gl.depthMask(true)
      gl.disable(gl.DEPTH_TEST)
      gl.bindVertexArray(null)
    }
    this._nextPlaces = this.places
    this.places = seen
  }
  present(u, q, lit, depth, own) {
    const [w, h] = u.viewport
    const i = this.index,
      j = 1 - i
    const prev = this.previous
    const history = this.target('scene' + j, w, h)
    const result = this.target('scene' + i, w, h)
    const now = this._now
    now.view = u.view
    now.eye = u.eye
    now.pose = own?.pose
    now.pos = own?.pos
    const ground = prev ? worldMotion(now, prev) : still
    const near = prev?.pose && own?.pose ? rigidMotion(now, prev) : still
    const motion = this._motionU
    motion.lens = u.lens
    motion.lastLens = prev?.lens ?? u.lens
    motion.worldTurn = ground.turn
    motion.worldShift = ground.shift
    motion.nearTurn = near.turn
    motion.nearShift = near.shift
    const day = clamp(u.light * (1 - u.night) * (1 - 0.75 * u.rain) * (1 - 0.55 * u.cover))
    const dt = prev ? u.time - prev.time : 0
    let velocity
    if (this.hdr) {
      const hw = Math.ceil(w / 2),
        hh = Math.ceil(h / 2)
      const half = this.target('half', hw, hh, true, false, 'depth')
      const raw = this.target('shade0', hw, hh, false),
        shade = this.target('shade1', hw, hh, false)
      this.draw(half, this.half, this._halfU)
      this.bind(25, half.tex)
      const occU = this._occU
      const tier = getQualityTier(q)
      this._halfExtent[0] = hw
      this._halfExtent[1] = hh
      occU.lens = u.lens
      occU.lamp = turn(u.view, u.sun)
      occU.slices = tier.gtaoSlices
      occU.marches = tier.contactMarches
      occU.phase = u.frame % 8
      occU.day = day
      this.draw(raw, this.occlusion, occU)
      this.bind(26, raw.tex)
      this.draw(shade, this.smooth, this._smoothU)
      this.bind(27, shade.tex)
      velocity = this.target('velocity', w, h)
      this.draw(velocity, this.velocity, motion)
      this.movers(velocity, u, prev, depth)
      this.bind(28, velocity.tex)
    }
    this.bind(4, lit)
    this.bind(26, history.tex)
    this._extent[0] = w
    this._extent[1] = h
    const tu = /** @type {any} */ (Object.assign(this._temporalU, motion))
    tu.litMap = 4
    tu.historyMap = 26
    tu.halfMap = 25
    tu.shadeMap = 27
    tu.motionMap = 28
    tu.extent = this._extent
    tu.retain = this.weight
    tu.shading = +this.hdr
    tu.day = day
    this.draw(result, this.temporal, tu)
    this.bind(26, result.tex)
    let picture = result
    if (velocity && u.motionBlur && dt > 0.0005 && this.weight > 0) {
      // Half of a 60 Hz frame, whatever the actual frame rate.
      const share = clamp(0.0083 / dt, 0, 1) * 0.5
      const pace = this._pace
      pace[0] = w * share
      pace[1] = h * share
      const bw = Math.ceil(w / 20),
        bh = Math.ceil(h / 20)
      const a = this.target('block0', bw, bh),
        b = this.target('block1', bw, bh)
      const blockU = this._blockU
      blockU.spreadBlocks = 0
      this.draw(a, this.block, blockU)
      this.bind(27, a.tex)
      blockU.spreadBlocks = 1
      this.draw(b, this.block, blockU)
      this.bind(27, b.tex)
      picture = this.target('exposed', w, h)
      const blurU = this._blurU
      blurU.taps = getQualityTier(q).motionBlurTaps
      blurU.phase = u.frame % 8
      this.draw(picture, this.blur, blurU)
      this.bind(26, picture.tex)
    }
    this.finish(u, picture, prev, i, j, q)
    this._prevEye[0] = u.eye[0]
    this._prevEye[1] = u.eye[1]
    this._prevEye[2] = u.eye[2]
    this._prevLens[0] = u.lens[0]
    this._prevLens[1] = u.lens[1]
    const p = this._prev
    this._prevView.set(u.view)
    p.view = this._prevView
    p.eye = this._prevEye
    p.lens = this._prevLens
    p.time = u.time
    p.key = this.key
    p.meterKey = this.meterKey
    p.pulse = u.pulse
    if (own?.pose && own?.pos) {
      this._prevPose.set(own.pose)
      this._prevPos.set(own.pos)
      p.pose = this._prevPose
      p.pos = this._prevPos
    } else {
      p.pose = undefined
      p.pos = undefined
    }
    this.previous = p
    this.index = j
  }
  // Scattering in the lens, exposure and film response.
  finish(u, picture, prev, i, j, q = 1) {
    const gl = this.gl
    const [w, h] = u.viewport
    const bw = Math.max(64, Math.ceil(w / 4)),
      bh = Math.max(64, Math.ceil(h / 4))
    const pyramid = this.target('bloom', bw, bh, this.hdr, true)
    const old = this.target('ev' + j, 1, 1)
    const exposure = this.target('ev' + i, 1, 1)
    this._pixel[0] = 1 / w
    this._pixel[1] = 1 / h
    const extractU = this._extractU
    extractU.night = u.night
    this.draw(pyramid, this.extract, extractU)
    this.bind(27, pyramid.tex)
    gl.generateMipmap(gl.TEXTURE_2D)
    let wider = null
    const tier = getQualityTier(q)
    const maxLevel = tier.bloomMaxLevel
    const spreadU = this._spreadU
    spreadU.fast = +tier.bloomFast
    for (let level = maxLevel; level >= 0; level--) {
      const next = this.target('halo' + level, Math.max(1, bw >> level), Math.max(1, bh >> level))
      if (wider) this.bind(28, wider.tex)
      spreadU.level = level
      spreadU.share = bloomLevels[level]
      spreadU.first = +!wider
      this.draw(next, this.spread, spreadU)
      wider = next
    }
    this.bind(28, old.tex)
    const meterU = this._meterU
    meterU.night = u.night
    meterU.resetMeter = prev && prev.meterKey === this.meterKey ? 0 : 1
    meterU.adapt = prev ? clamp(u.time - prev.time, 0, 0.1) : 0
    this.draw(exposure, this.meter, meterU)
    this.bind(28, exposure.tex)
    this.bind(27, wider.tex)
    this.bind(26, picture.tex)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, w, h)
    const devU = this._devU
    devU.night = u.night
    devU.casStrength = tier.casStrength
    devU.anamorphic = tier.anamorphicFlare
    this.develop.use(devU)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.activeTexture(gl.TEXTURE0)
  }
}
