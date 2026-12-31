import { program } from './gl.js'
import { frontGLSL } from './weather-front.js'

// Integrate the jittered ray samples in world space. The entry/mean
// distances are measured along the current ray, in metres.
const fragment = `
in vec2 uv;
layout(location=0) out vec4 frag;
layout(location=1) out vec4 resolvedRange;
uniform highp sampler3D cloudTex,noiseTex;
${frontGLSL}
uniform vec3 fractus,eye,sun;
uniform vec2 lowWind;
uniform vec4 sunset;
uniform float windSpeed,time,frame,light,warmth,rain,night,steps,waterLine;

// Keep the lower shelf in a separate GPU program. Different wind, erosion
// scale and humidity produce broken layers below the convective clouds.
vec4 lowDeck(vec3 ray,out float moment,out float first){
 moment=0.; first=56000.;
 vec4 low=vec4(0.);
 // A virtual eye sits below the lake. Ignore anything between it and the
 // surface, even if the low deck crosses a high reservoir.
 if(fractus.z<=.01||fractus.y<=waterLine)return low;
 vec2 bounds=vec2(max(fractus.x,waterLine),fractus.y);
 vec2 t=(bounds-eye.yy)/(abs(ray.y)<.0001?.0001:ray.y);
 float reach=mix(19800.,13500.,fractus.z);
 float a=max(0.,min(t.x,t.y)),b=min(reach,max(t.x,t.y));
 if(b<=a)return low;
 float n=steps>52.?12.:steps>40.?9.:5.;
 // At grazing angles a single sample can span a whole drifting cloud.
 // Reserve extra samples for those long rays; vertical views cost as before.
 n+=floor((steps>52.?9.:steps>40.?7.:4.)*smoothstep(2300.,10400.,b-a));
 float stride=(b-a)/n;
 uvec2 xy=uvec2(gl_FragCoord.xy);
 uint seed=xy.x*1664525u+xy.y*1013904223u;
 seed=(seed^(seed>>16u))*2246822519u;
 seed=(seed^(seed>>13u))*3266489917u;
 float jitter=fract(float(seed^(seed>>16u))*2.3283064e-10+frame*.618034);
 for(int i=0;i<46;i++){
   if(float(i)>=n||low.a>.986)break;
   float f=(float(i)+.016+.968*fract(jitter+float(i)*.75487766))/n;
   float d=mix(a,b,f*f*.56+f*.44);
   vec3 world=eye+ray*d;
   vec3 p=world-vec3(lowWind.x,0.,lowWind.y)*(frontMotion.w>0.?frontMotion.z:time*windSpeed);
   vec2 localCell=frontMotion.w>0.?weatherCell(world.xz,0.).rg:vec2(.5,rain);
   float h=(p.y-fractus.x)/(fractus.y-fractus.x);
   vec2 s=p.xz*.00041+vec2(9.27,8.68);
   float moist=textureLod(noiseTex,vec3(s,14.4)/64.,0.).r*.72+textureLod(noiseTex,vec3(s*2.47,32.8)/64.,0.).r*.28;
   moist+=(localCell.r-.5)*.526;
   if(moist+.21*fractus.z<.49)continue;
   vec3 q=p*vec3(.000164,.00046,.000164);
   vec3 detail=textureLod(cloudTex,q,0.).rgb;
   float veil=1.-smoothstep(.06,.435,abs(h-.455-.34*(detail.g-.5)));
   float margin=moist+.25*fractus.z-.794+(detail.r-.5)*.61+(detail.b-.5)*.32-.38*(1.-veil);
   if(margin<-.2)continue;
   // Torn edges at two finer scales. Without them a shred looks cut out.
   vec3 torn=textureLod(cloudTex,q.zxy*4.3+.05*detail,0.).rgb;
   margin+=(torn.r-.5)*.34+(torn.g-.5)*.26;
   float den=smoothstep(-.03,.42,margin)*veil*smoothstep(0.,.095,min(h,1.-h));
   if(den<.001)continue;
   float distanceFade=1.-smoothstep(.43*reach,reach,d);
   float alpha=(1.-exp(-den*(.44+1.12*f)*stride*.00138))*distanceFade;
   float weight=(1.-low.a)*alpha;
   first=min(first,max(0.,d-.25*stride));
   moment+=weight*d;
   vec3 tint=mix(vec3(.943,.958,1.),vec3(1.,.727,.602),warmth*.68);
   float shade=textureLod(cloudTex,q+sun*vec3(.024,.081,.024),0.).r;
   float direct=clamp(.423+(.546-shade)*1.14+h*.57+.23*max(0.,dot(ray,sun)),.21,1.);
   vec3 color=mix(vec3(.303,.387,.513),tint,direct)*(1.-localCell.g*.432)*light;
   color=mix(color,vec3(.121,.15,.21),night*.73);
   color=mix(color,vec3(.84,.347,.186)*direct+.098,sunset.w*.49*(1.-localCell.g));
   low+=vec4(color,1.)*weight;
 }
 return low;
}
uniform highp sampler2D skyMap,rangeMap,lastSky;
uniform mat3 view,priorView;
uniform vec2 lens,priorLens;
uniform vec3 travel,lowShift;
uniform float retain;
void main(){
  vec2 tc=uv*.5+.5;
  vec2 stepSize=1./vec2(textureSize(skyMap,0));
  vec4 current=texture(skyMap,tc);
  if(any(isnan(current))||any(isinf(current)))current=vec4(0.);
  vec4 d=texture(rangeMap,tc);
  float metres=56000.*(d.y+d.w/255.);
  vec3 ray=normalize(vec3(uv*lens,1.)*view);
  float moment,first;
  vec4 low=lowDeck(ray,moment,first);
  resolvedRange=d;
  float visibleLow=0.;
  if(low.a>.0001){
    float nearMain=current.a>.014?56000.*(d.x+d.z/255.):56000.;
    // The main volume is always above the lower shelf, so order depends
    // only on the ray direction. Keep both opacity and the first moment.
    bool lowNear=ray.y>0.||current.a<.014;
    float opacity=current.a+low.a*(1.-current.a);
    metres=(current.a*metres*(lowNear?1.-low.a:1.)+moment*(lowNear?1.:1.-current.a))/opacity;
    float fade=lowNear?1.:1.-current.a;
    visibleLow=low.a*fade;
    current=vec4(current.rgb*(1.-visibleLow)+low.rgb*fade,opacity);
    vec2 range=clamp(vec2(min(nearMain,first),metres)/56000.,0.,.9999);
    vec2 carry=fract(range*255.);
    resolvedRange=vec4(range-carry/255.,carry);
  }
  // The lower deck advects more slowly and at a different bearing.
  // Blend its displacement according to the visible fraction of the layer.
  vec3 displacement=travel+lowShift*clamp(visibleLow/max(.012,current.a),0.,1.);
  vec3 prev=priorView*(ray*mix(45000.,max(80.,metres),smoothstep(.0,.16,current.a))+displacement);
  vec2 loc=.5+.5*prev.xy/(priorLens*max(.1,prev.z));
  vec4 history=textureLod(lastSky,loc,0.);
  if(any(isnan(history))||any(isinf(history)))history=current;
  // Only the main deck is present in skyMap. Composite the visible lower
  // deck over each neighbour before using it to constrain temporal colour.
  vec4 lo=current,hi=current,nearby=vec4(0.);
  for(int j=0;j<4;j++){
    vec2 delta=vec2(j<2?1.:-1.,(j==0||j==2)?1.:-1.)*.78*stepSize;
    vec4 c=texture(skyMap,tc+delta);
    if(visibleLow>.001){
      c.rgb=c.rgb*(1.-visibleLow)+low.rgb*(visibleLow/max(.001,low.a));
      c.a+=low.a*(1.-c.a);
    }
    nearby+=c*.25;lo=min(lo,c);hi=max(hi,c);
  }
  float weight=retain*step(0.,prev.z)*(1.-smoothstep(.49,.5,max(abs(loc.x-.5),abs(loc.y-.5))));
  float shift=length(loc-tc);
  weight*=1.-.86*smoothstep(.07,.41,shift);
  weight*=1.-.37*smoothstep(.008,.095,shift)*smoothstep(.18,.69,abs(history.a-current.a));
  float variance=.038+.08*smoothstep(.0,.41,visibleLow)*(1.-smoothstep(.04,.26,shift));
  history=clamp(history,lo-variance,hi+variance);
  vec4 filtered=mix(current,nearby,.19+.27*(1.-weight));
  frag=mix(filtered,history,weight);
}`
export class CloudHistory {
  constructor(gl, full, filter = program(gl, full, fragment)) {
    this.gl = gl
    this.filter = filter
    this.frame = gl.createFramebuffer()
    this.textures = [gl.createTexture(), gl.createTexture()]
    this.sizes = new Map()
    this.index = 0
    this.range = gl.createTexture()
    this._filterU = {}
    this._lowWind = new Float32Array(2)
    this._lowShift = new Float32Array(3)
    this._travel = new Float32Array(3)
    this._prevEye = new Float32Array(3)
    this._prevLens = new Float32Array(2)
    this._prevView = new Float32Array(9)
    this._prev = { eye: this._prevEye, time: 0, view: this._prevView, lens: this._prevLens }
    this.previous = null
  }
  allocate(tex, w, h, hdr = false) {
    const size = this.sizes.get(tex)
    if (size?.w === w && size.h === h && size.hdr === hdr) return
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, tex)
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
    if (!size) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    }
    this.sizes.set(tex, { w, h, hdr })
  }
  accumulate(u, w, h, revision) {
    const gl = this.gl
    // Reproject the old colour at its native size for one more frame.
    // Resizing both buffers at once would erase all accumulated detail.
    gl.activeTexture(gl.TEXTURE12)
    if (!this.previous) this.allocate(this.textures[this.index], w, h, !!u.hdrSky)
    this.allocate(this.textures[this.index ^ 1], w, h, !!u.hdrSky)
    this.allocate(this.range, w, h)
    const prior = this.previous ?? u
    const delta = u.time - prior.time
    const advect = delta * (u.frontMotion?.[3] || u.windSpeed)
    // Rotate the slower lower deck relative to the actual wind. The
    // weather front instead transports both layers as a single system.
    const x = u.windAxis[0],
      z = u.windAxis[1]
    const lowWind = this._lowWind
    if (u.frontMotion?.[3]) {
      lowWind[0] = x
      lowWind[1] = z
    } else {
      lowWind[0] = 0.655 * x - 0.209 * z
      lowWind[1] = 0.209 * x + 0.655 * z
    }
    const lowShift = this._lowShift
    lowShift[0] = (x - lowWind[0]) * advect
    lowShift[1] = 0
    lowShift[2] = (z - lowWind[1]) * advect
    const travel = this._travel
    travel[0] = u.eye[0] - prior.eye[0] - advect * x
    travel[1] = u.eye[1] - prior.eye[1]
    travel[2] = u.eye[2] - prior.eye[2] - advect * z
    const keep =
      this.previous &&
      revision === this.revision &&
      Math.abs(delta) < 0.36 &&
      Math.hypot(travel[0], travel[1], travel[2]) < 90
    gl.bindTexture(gl.TEXTURE_2D, this.textures[this.index])
    this.index ^= 1
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      this.textures[this.index],
      0,
    )
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.range, 0)
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1])
    const fu = Object.assign(this._filterU, u)
    fu.lastSky = 12
    fu.lowWind = lowWind
    fu.lowShift = lowShift
    fu.travel = travel
    fu.priorView = prior.view
    fu.priorLens = prior.lens
    fu.retain = keep ? Math.max(0.72, 0.854 - Math.max(0, Math.abs(delta) - 0.017) * 2.1) : 0
    this.filter.use(fu)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    this.bind()
    this._prevEye[0] = u.eye[0]
    this._prevEye[1] = u.eye[1]
    this._prevEye[2] = u.eye[2]
    this._prevLens[0] = u.lens[0]
    this._prevLens[1] = u.lens[1]
    this._prev.time = u.time
    this._prevView.set(u.view)
    this._prev.view = this._prevView
    this.previous = this._prev
    this.revision = revision
  }
  bind() {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE10)
    gl.bindTexture(gl.TEXTURE_2D, this.range)
    gl.activeTexture(gl.TEXTURE5)
    gl.bindTexture(gl.TEXTURE_2D, this.textures[this.index])
    gl.activeTexture(gl.TEXTURE0)
  }
}

// Both views use identical programs, but independent render targets,
// reprojection and sample sequences. No texture readback or CPU copies.
export class CloudPass {
  constructor(gl, full, shader, filter) {
    this.gl = gl
    this.shader = shader
    this.history = new CloudHistory(gl, full, filter)
    this.frame = gl.createFramebuffer()
    this.raw = [gl.createTexture(), gl.createTexture()]
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
    this.raw.forEach((tex, i) => {
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, tex, 0)
    })
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1])
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.bindTexture(gl.TEXTURE_2D, null)
  }
  render(u, width, height, revision) {
    const gl = this.gl
    gl.bindVertexArray(null)
    gl.disable(gl.DEPTH_TEST)
    gl.viewport(0, 0, width, height)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
    if (width !== this.w || height !== this.h || this.hdr !== !!u.hdrSky) {
      this.hdr = !!u.hdrSky
      this.w = width
      this.h = height
      gl.activeTexture(gl.TEXTURE0)
      for (const tex of this.raw) {
        gl.bindTexture(gl.TEXTURE_2D, tex)
        const hdr = this.hdr && tex === this.raw[0]
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          hdr ? gl.RGBA16F : gl.RGBA8,
          width,
          height,
          0,
          gl.RGBA,
          hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
          null,
        )
      }
      gl.bindTexture(gl.TEXTURE_2D, null)
    }
    this.shader.use(u)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.activeTexture(gl.TEXTURE5)
    gl.bindTexture(gl.TEXTURE_2D, this.raw[0])
    gl.activeTexture(gl.TEXTURE10)
    gl.bindTexture(gl.TEXTURE_2D, this.raw[1])
    this.history.accumulate(u, width, height, revision)
  }
}
