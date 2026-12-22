import { program } from './gl.js'
import { sub, clamp } from './math.js'

// One stratified 2D pattern, balanced about the centre of the pixel.
// Move geometry in clip space. Text, canopy glass and aircraft are drawn
// after this pass and never inherit the subpixel displacement.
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
  return 0.84 * clamp(1 - delta * 10)
}

// Accumulate tightly clipped history. Log depth travels in the fourth
// channel so the new sample can reject revealed surfaces at silhouettes.
export const temporalGLSL = `
uniform highp sampler2D previousWorld,scattering;
uniform mat3 lastBasis;
uniform vec2 lastLens;
uniform vec3 eyeStep;
uniform float retainWorld,airPower;
vec3 temporal(vec3 c,vec3 subject,vec2 tc,float z,float water,vec3 lo,vec3 hi){
 if(retainWorld<=0.||z>93000.||water>.45)return c;
 vec3 prev=lastBasis*(subject+eyeStep);
 vec2 coord=.5+.5*prev.xy/(lastLens*max(.5,prev.z));
 vec2 edge=abs(coord-.5);
 if(prev.z<1.||max(edge.x,edge.y)>.499)return c;
 vec4 old=textureLod(previousWorld,coord,0.);
 float error=abs(log2(1.+prev.z)-17.*old.a);
 float match=1.-smoothstep(.043,.18,error);
 // Reduce history in motion. Luminous vehicles and changing cloud shadows
 // should not leave a trail even when the background has a similar depth.
 float displacement=length((coord-tc)*viewport);
 float motion=1.-.59*smoothstep(2.,38.,displacement);
 float diff=abs(luma(c)-luma(old.rgb));
 float preserve=1.-.84*smoothstep(.057,.31,diff);
 vec3 chroma=(hi-lo)*.5+vec3(.012);
 vec3 centre=clamp(c,.5*(hi+lo)-.45*chroma,.5*(hi+lo)+.45*chroma);
 vec3 extent=abs(old.rgb-centre)/chroma;
 vec3 clipped=centre+(old.rgb-centre)/max(1.,max(extent.r,max(extent.g,extent.b)));
 return mix(c,clipped,retainWorld*motion*preserve*match*(1.-water));
}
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
uniform vec2 areas;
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
   vec2 xy=.5+.5*coord.xy/areas.y;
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

// Log-average metering and the low-frequency highlight lobe share a
// pyramid. Its last level is read by a 1x1 exposure pass entirely on GPU.
const extract = `
uniform highp sampler2D source;
uniform vec2 pixel;
uniform float night;
in vec2 uv;out vec4 frag;
void main(){
 vec2 tc=.5+.5*uv;
 vec3 a=texture(source,tc+pixel).rgb;
 vec3 b=texture(source,tc-pixel).rgb;
 vec3 c=texture(source,tc+vec2(-pixel.x,pixel.y)).rgb;
 vec3 d=texture(source,tc+vec2(pixel.x,-pixel.y)).rgb;
 vec3 avg=.25*(a+b+c+d);
 vec3 peak=max(max(a,b),max(c,d));
 float Y=dot(avg,vec3(.2126,.7152,.0722));
 float cutoff=mix(.76,.41,night);
 vec3 glow=mix(avg,peak,.36);
 frag=vec4(max(glow-vec3(cutoff),0.),clamp((log2(.015+Y*Y)+6.5)/8.,0.,1.));
}`
const meter = `
uniform highp sampler2D pyramid,priorMeter;
uniform float night,adapt,resetMeter;
out vec4 frag;
void main(){
 float avg=textureLod(pyramid,vec2(.5),15.).a*8.-6.5;
 // Bright snow should stay white, with headroom for fine ridges and
 // direct reflections. A dark valley can retain its actual black level.
 float base=mix(-2.54,-5.19,night);
 float ev=clamp((base-avg)*.23,-.57,.52);
 float before=textureLod(priorMeter,vec2(.5),0.).x*2.-1.;
 float speed=ev<before?3.2:1.21;
 float weight=max(resetMeter,1.-exp(-adapt*speed));
 frag=vec4(.5+.5*mix(before,ev,weight),0.,0.,1.);
}`
const develop = `
in vec2 uv;
uniform highp sampler2D source,pyramid,meterMap;
uniform float night;
out vec4 frag;
vec3 bloom(vec2 tc,float level){
 vec2 off=.62/vec2(textureSize(pyramid,int(level)));
 return .25*(textureLod(pyramid,tc+off,level).rgb+textureLod(pyramid,tc-off,level).rgb+
 textureLod(pyramid,tc+vec2(off.x,-off.y),level).rgb+textureLod(pyramid,tc+vec2(-off.x,off.y),level).rgb);
}
void main(){
 vec2 tc=uv*.5+.5;
 vec3 base=max(vec3(.0),textureLod(source,tc,0.).rgb);
 float ev=textureLod(meterMap,vec2(.5),0.).r*2.-1.;
 // Existing material outputs follow a display response. Undo it before
 // combining light levels, then roll the brightest stops off into white.
 vec3 radiance=base*base;
 vec3 glow=.51*bloom(tc,1.)+.31*bloom(tc,3.)+.18*bloom(tc,5.);
 radiance+=glow*mix(.208,.338,night);
 vec3 x=sqrt(max(vec3(.0),radiance*exp2(ev)));
 // Compress peaks by luminance to retain hue at the edge of a cloud.
 // A mild, band-limited local contrast correction recovers terrain
 // detail after accumulation. Cap it to avoid ringing near silhouettes.
 float lum=dot(x,vec3(.2126,.7152,.0722));
 float shoulder=max(0.,lum-.69);
 float y=min(lum,.69)+.31*(1.-exp(-shoulder/.31));
 vec2 texel=1./vec2(textureSize(source,0));
 vec3 blur=textureLod(source,tc+texel*vec2(1.6,.35),0.).rgb+
           textureLod(source,tc-texel*vec2(1.6,.35),0.).rgb+
           textureLod(source,tc+texel*vec2(-.35,1.6),0.).rgb+
           textureLod(source,tc-texel*vec2(-.35,1.6),0.).rgb;
 float band=dot(base-.25*blur,vec3(.2126,.7152,.0722));
 float relief=clamp(.245*band,-.019,.019);
 float toe=smoothstep(.008,.16,y)*(1.-smoothstep(.28,.67,y));
 x=x*(y/max(.0001,lum));
 x=mix(vec3(y),x,1.04)+relief-.013*toe*(1.-night);
 // Saturated emitters have a near-white core, whereas reflected
 // highlights and the edges of a cloud retain the source colour.
 float emitter=smoothstep(1.03,1.94,lum);
 x=mix(x,vec3(.996,.994,.982),emitter*.94);
 float d=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
 frag=vec4(x+d/255.,1.);
}`

export class CameraResponse {
  constructor(gl, full, common) {
    this.gl = gl
    this.hdr = !!gl.getExtension('EXT_color_buffer_float')
    this.air = program(gl, full, common + airVolume)
    this.extract = program(gl, full, extract)
    this.meter = program(gl, full, meter)
    this.develop = program(gl, full, develop)
    this.index = 0
    this.frame = gl.createFramebuffer()
    this.textures = new Map()
  }
  bind(unit, texture) {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, texture)
  }
  target(name, w, h, hdr = this.hdr, mip = false) {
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
    }
    return entry
  }
  draw(target, shader, params) {
    const gl = this.gl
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
    this.previous = null
    this.weight = 0
  }
  prepare(u, key) {
    const weight = historyWeight(this.previous, u, key)
    this.weight = weight
    this.key = key
    this.view = u.view
    u.view = sampleView(this.view, u.lens, u.viewport, u.frame)
  }
  process(shading, u, q) {
    const gl = this.gl
    const [w, h] = u.viewport
    const i = this.index,
      j = 1 - i
    const prev = this.previous
    const factor = q === 2 ? 3 : 4
    const air = this.target('air', Math.ceil(w / factor), Math.ceil(h / factor), false)
    const history = this.target('scene' + j, w, h)
    const result = this.target('scene' + i, w, h)
    const bloom = this.target(
      'bloom',
      Math.max(32, Math.ceil(w / 4)),
      Math.max(32, Math.ceil(h / 4)),
      this.hdr,
      true,
    )
    const old = this.target('ev' + j, 1, 1)
    const exposure = this.target('ev' + i, 1, 1)
    const power =
      u.light * (1 - u.night) * (1 - 0.81 * u.rain) * (0.35 + 0.65 * Math.max(u.warmth, u.cover))
    u.view = this.view
    if (power > 0.025 && u.shadowPass)
      this.draw(air, this.air, { ...u, depthMap: 7, sampleCount: q === 2 ? 20 : 12 })
    this.bind(25, air.tex)
    this.bind(26, history.tex)
    this.draw(result, shading, {
      ...u,
      sceneMap: 6,
      depthMap: 7,
      traceSteps: q === 2 ? 39 : 25,
      airPower: power > 0.025 && u.shadowPass ? power : 0,
      scattering: 25,
      previousWorld: 26,
      lastBasis: prev?.view ?? u.view,
      lastLens: prev?.lens ?? u.lens,
      eyeStep: prev ? sub(u.eye, prev.eye) : [0, 0, 0],
      retainWorld: this.weight,
    })
    this.bind(26, result.tex)
    this.draw(bloom, this.extract, { source: 26, night: u.night, pixel: [0.9 / w, 0.9 / h] })
    this.bind(27, bloom.tex)
    gl.generateMipmap(gl.TEXTURE_2D)
    this.bind(28, old.tex)
    this.draw(exposure, this.meter, {
      pyramid: 27,
      priorMeter: 28,
      night: u.night,
      resetMeter: prev && prev.key === this.key ? 0 : 1,
      adapt: prev ? clamp(u.time - prev.time, 0, 0.1) : 0,
    })
    this.bind(28, exposure.tex)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, w, h)
    this.develop.use({ source: 26, pyramid: 27, meterMap: 28, night: u.night })
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.activeTexture(gl.TEXTURE0)
    this.previous = {
      view: u.view,
      eye: u.eye.slice(),
      lens: u.lens,
      time: u.time,
      key: this.key,
      pulse: u.pulse,
    }
    this.index = j
  }
}
