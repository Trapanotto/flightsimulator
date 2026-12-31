import { CameraResponse, airLightGLSL } from './camera-response.js'
import { wavesGLSL } from '../world/lake-waves.js'
import { program } from './gl.js'

// Alpha of the world colour attachment stores 1 - water coverage.
// The depth pass uses the world projection with a 1 m near plane.
const resolve =
  wavesGLSL +
  `
uniform highp sampler2D sceneMap,depthMap,mirrorMap;
uniform float mirrorLevel;
uniform mat3 mirrorView;
uniform vec2 mirrorLens;
uniform vec2 viewport;
uniform float traceSteps,frame;
in vec2 uv;
out vec4 frag;
float linearDepth(vec2 tc){
  float depth=textureLod(depthMap,tc,0.).r;
  return 99000./(99000.-98999.*depth);
}
vec2 screen(vec3 v){
  return .5+.5*v.xy/(lens*max(.01,v.z));
}
float valid(vec2 tc){
  return 1.-smoothstep(.425,.5,max(abs(tc.x-.5),abs(tc.y-.5)));
}
vec3 reflectedScene(vec3 origin,vec3 ray,vec3 sky){
  vec3 r=view*ray;
  float previous=.0, stride=max(1.,origin.z*.003);
  float t=stride;
  // Logarithmic search in view space, followed by binary refinement.
  for(int i=0;i<39;i++){
    if(float(i)>=traceSteps||t>32000.)break;
    vec3 pt=origin+r*t;
    vec2 tc=screen(pt);
    if(valid(tc)<=.0||pt.z<1.)break;
    float delta=pt.z-linearDepth(tc);
    if(delta>=0.){
      float lo=previous,hi=t;
      for(int j=0;j<6;j++){
        float mid=(lo+hi)*.5;
        vec3 p=origin+r*mid;
        if(p.z>linearDepth(screen(p)))hi=mid;
        else lo=mid;
      }
      vec3 hit=origin+r*hi;
      vec2 loc=screen(hit);
      float gap=hit.z-linearDepth(loc);
      vec4 sampleCol=textureLod(sceneMap,loc,0.);
      float thickness=max(2.,hit.z*.024);
      float weight=valid(loc)*sampleCol.a*(1.-smoothstep(thickness,thickness*3.,gap));
      if(weight>.01)return mix(sky,sampleCol.rgb,weight);
    }
    previous=t;
    stride*=traceSteps>30.?1.255:1.456;
    t+=stride;
  }
  // Sample the visible cloud layer also where the ray exits the terrain.
  vec2 loc=screen(r);
  if(r.z>.0&&valid(loc)>.0&&linearDepth(loc)>95000.)
    sky=mix(sky,textureLod(sceneMap,loc,0.).rgb,valid(loc));
  return sky;
}
// Mirror image of sun or moon in waves with this spread of slopes, linear.
float glitter(vec3 n,vec3 rd,vec3 lamp,float slope){
  vec3 h=normalize(lamp-rd);
  float nl=max(0.,dot(n,lamp)),nv=max(.03,-dot(n,rd)),nh=max(0.,dot(n,h));
  float a2=2.*slope*slope,d=nh*nh*(a2-1.)+1.;
  float shade=.5/max(.002,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
  float f=.02+.98*pow(1.-max(0.,dot(lamp,h)),5.);
  return min(26.,f*nl*shade*a2/(d*d));
}
float luma(vec3 v){return dot(v,vec3(.299,.587,.114));}
${airLightGLSL}
void main(){
  vec2 tc=uv*.5+.5;
  vec4 scene=texture(sceneMap,tc);
  vec3 col=scene.rgb;
  float z=linearDepth(tc);
  vec3 origin=vec3(uv*lens,1.)*z;
  vec3 local=origin*view;
  vec3 world=local+eye;
  vec3 rd=normalize(local);
  if(scene.a<.988&&rd.y<-.003&&z<32000.){
    float shore=(1.-scene.a)*(1.-smoothstep(11500.,29000.,z));
    // The camera may already have left a squall while the other half
    // of a lake is still in it. Wind stress lags the shower's leading edge.
    float waterRain=rain;
    float stress=windSpeed-3.;
    if(frontMotion.w>0.){
      vec4 weather=weatherCell(world.xz,.0);
      waterRain=weather.g;
      float energy=clamp(.58*weather.g+.28*weather.r+.14*weather.a,0.,1.);
      stress=(frontMotion.w-7.6)/.73+7.5*energy;
    }
    float breeze=smoothstep(.0,14.,max(0.,stress));
    float pixel=2.*z*lens.y/viewport.y;
    float footprint=pixel*inversesqrt(max(.008,-rd.y));
    float crest=0.;
    vec3 n=lakeNormal(world.xz,footprint,breeze,waterRain,crest);
    // At glancing angles a backwards-facing wave reflects another wave.
    // Fade such microfacets rather than sampling below the horizon.
    float tilt=min(1.,.63*max(.0,-rd.y)/max(.0001,length(n.xz)));
    n=normalize(mix(vec3(0.,1.,0.),n,tilt));
    vec3 ray=reflect(rd,n);
    ray.y=max(-rd.y*.12,ray.y);
    ray=normalize(ray);
    float delta=abs(world.y+dot(local.xz,local.xz)/12742000.-mirrorLevel);
    // Waves that are smaller than a pixel spread the mirror image, mostly
    // along the line of sight.
    float slope=mix(.045,.1+.12*breeze,smoothstep(.1,3.,footprint))+.05*waterRain;
    // Gusts roughen the lake in patches. Smooth lanes between them keep a
    // clear image of the opposite slope.
    float gust=noise3(vec3(world.xz*vec2(.0021,.0034)+windAxis*time*.004,4.7))*.68+
      noise3(vec3(world.xz*vec2(.0083,.0117),time*.006))*.32;
    slope*=mix(1.,.5+smoothstep(.3,.72,gust)*.72,1.-.6*waterRain);
    float weight=0.,blocked=0.;
    vec3 mirror=vec3(0.);
    if(delta<26.){
      vec3 reflected=mirrorView*ray;
      vec2 coord=.5+.5*reflected.xy/(mirrorLens*max(.01,reflected.z));
      weight=valid(coord)*(1.-smoothstep(2.8,26.,delta))*step(.001,reflected.z);
      vec2 ahead=normalize(rd.xz+vec2(1e-5,0.));
      float jitter=fract(52.9829189*fract(dot(gl_FragCoord.xy+5.588*mod(frame,8.),vec2(.06711056,.00583715))))-.5;
      vec4 surface=vec4(0.);
      float total=0.;
      int span=traceSteps>48.?4:traceSteps>30.?3:2;
      for(int i=-span;i<=span;i++){
        float s=(float(i)+jitter)*.5;
        vec2 across=vec2(-ahead.y,ahead.x)*(fract(float(i)*.618+jitter+.5)-.5)*.5;
        vec2 bend=(ahead*s+across)*slope*.3;
        vec3 facet=reflect(rd,normalize(n+vec3(bend.x,0.,bend.y)));
        facet.y=max(-rd.y*.12,facet.y);
        vec3 seen=mirrorView*facet;
        vec2 at=.5+.5*seen.xy/(mirrorLens*max(.01,seen.z));
        float w=exp(-s*s*1.1)*step(.001,seen.z)*(valid(at)+.0001);
        surface+=w*textureLod(mirrorMap,at,0.);
        total+=w;
      }
      surface/=max(.00001,total);
      mirror=surface.rgb;
      blocked=surface.a*weight;
    }
    if(weight<.999||z<162.){
      vec3 sky=airColor(ray);
      if(cover>.01&&ray.y>.01){
        vec3 point=world+ray*max(0.,(cloudLayer.x+405.-world.y)/ray.y);
        float shadow=cloudShade(point-vec3(0.,770.,0.));
        sky=mix(sky,vec3(.887,.898,.916)*light,shadow*(1.-waterRain*.61));
      }
      vec3 fallback=reflectedScene(origin+view[1]*max(.27,z*.00041),ray,sky);
      weight*=.88+.12*smoothstep(29.,162.,z);
      mirror=mix(fallback,mirror,weight);
    }
    float cosine=clamp(-dot(rd,n),0.,1.);
    // Fresnel of water (n = 1.33), averaged over the wave slopes that are
    // smaller than a pixel (after Bruneton et al.).
    float fresnel=.02+.98*pow(max(1e-6,1.-cosine),5.*exp(-2.69*slope))/(1.+22.7*pow(max(1e-6,slope),1.5));
    float sunPath=night<.99?glitter(n,rd,sun,slope):0.;
    float moonPath=night>.01?glitter(n,rd,moon,slope+.02):0.;
    float visible=(1.-smoothstep(.16,.91,blocked))*(1.-waterRain)*exp(-.00023*z*inversion.y);
    vec3 tint=sunTint()*light;
    vec3 lightPath=visible*mix(1.32*tint*tint*sunPath,vec3(.004,.008,.018)*moonPath,night);
    // The source buffer contains display colours. Blend approximate
    // radiances to keep the sky highlights luminous across the water.
    float sheltered=clamp(.61*waterRain+.31*cover+.39*inversion.y,.0,.78);
    vec3 depthColor=col*mix(vec3(.6,.72,.79),vec3(.717,.718,.742),sheltered);
    vec3 reflectedColor=mirror*vec3(.893,.953,.973);
    // Zürich: short, crossing river ripples blend the sky with the houses
    // on the banks. The mirror image loses its deep blue.
    float river=1.-smoothstep(407.5,411.,world.y);
    reflectedColor=mix(reflectedColor,luma(reflectedColor)*vec3(.88,1.,.95),.62*river);
    fresnel*=1.-.22*river;
    vec3 water=sqrt(mix(depthColor*depthColor,reflectedColor*reflectedColor,fresnel)+lightPath);
    water+=crest*vec3(.059,.118,.13)*light;
    col=mix(col,water,shore);
  }
  col=shaftLight(col,tc,rd,z);
  if(any(isnan(col))||any(isinf(col)))col=scene.rgb;
  // From here on alpha tells how far the past may be trusted.
  frag=vec4(max(col,vec3(0.)),1.-.45*smoothstep(.3,.8,1.-scene.a));
}`
export class Optics {
  constructor(gl, full, common) {
    this.gl = gl
    this.response = new CameraResponse(gl, full, common)
    this.shader = program(gl, full, common + resolve)
    this.frame = gl.createFramebuffer()
    this.color = gl.createTexture()
    this.depth = gl.createTexture()
    // The water pass writes here. Aircraft, cockpit and effects follow in
    // the same HDR picture with a depth buffer of their own.
    this.nearFrame = gl.createFramebuffer()
    this.lit = gl.createTexture()
    this.nearDepth = gl.createTexture()
  }
  allocate(width, height) {
    const gl = this.gl
    const { hdr } = this.response
    const attach = (tex, depth, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        depth ? gl.DEPTH_COMPONENT24 : hdr ? gl.RGBA16F : gl.RGBA8,
        width,
        height,
        0,
        depth ? gl.DEPTH_COMPONENT : gl.RGBA,
        depth ? gl.UNSIGNED_INT : hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
        null,
      )
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, depth ? gl.NEAREST : gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, depth ? gl.NEAREST : gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        depth ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        tex,
        0,
      )
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.nearFrame)
    attach(this.lit, false, 0)
    attach(this.nearDepth, true, 0)
    const near = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
    attach(this.depth, true, 7)
    attach(this.color, false, 6)
    this.enabled = near && gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    gl.activeTexture(gl.TEXTURE0)
  }
  release() {
    if (!this.w && !this.h) return
    const gl = this.gl
    const { hdr } = this.response
    const shrink = (tex, depth) => {
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        depth ? gl.DEPTH_COMPONENT24 : hdr ? gl.RGBA16F : gl.RGBA8,
        1,
        1,
        0,
        depth ? gl.DEPTH_COMPONENT : gl.RGBA,
        depth ? gl.UNSIGNED_INT : hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
        null,
      )
    }
    shrink(this.color, false)
    shrink(this.lit, false)
    shrink(this.depth, true)
    shrink(this.nearDepth, true)
    gl.bindTexture(gl.TEXTURE_2D, null)
    this.w = this.h = 0
  }
  begin(width, height, quality, u, revision) {
    const gl = this.gl
    this.enabled = quality > 0
    this.resolved = false
    if (!this.enabled) {
      this.response.release()
      this.release()
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      return
    }
    gl.activeTexture(gl.TEXTURE6)
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.activeTexture(gl.TEXTURE7)
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
    if (this.w !== width || this.h !== height) {
      this.w = width
      this.h = height
      this.allocate(width, height)
      if (!this.enabled) {
        this.w = 0
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      }
    }
    if (this.enabled)
      this.response.prepare(
        u,
        revision + '/' + [width, height, quality].join('/'),
        revision + '/' + quality,
      )
    gl.clear(gl.DEPTH_BUFFER_BIT)
  }
  // Complete the landscape. Objects of the player are drawn from here on.
  resolve(uniforms, quality) {
    const gl = this.gl
    if (this.enabled) {
      gl.bindVertexArray(null)
      gl.disable(gl.DEPTH_TEST)
      gl.activeTexture(gl.TEXTURE6)
      gl.bindTexture(gl.TEXTURE_2D, this.color)
      gl.activeTexture(gl.TEXTURE7)
      gl.bindTexture(gl.TEXTURE_2D, this.depth)
      this.response.world(this.shader, uniforms, quality, this.lit)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.nearFrame)
      gl.viewport(0, 0, this.w, this.h)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      gl.enable(gl.DEPTH_TEST)
      uniforms.view = this.response.jittered
    }
    // Separate ranges tell the later passes which projection was in use.
    gl.depthRange(nearRange, 1)
    this.resolved = true
  }
  finish(uniforms, quality, own = uniforms.own) {
    if (!this.resolved) this.resolve(uniforms, quality)
    const gl = this.gl
    gl.depthRange(0, 1)
    if (!this.enabled) return
    uniforms.view = this.response.view
    gl.bindVertexArray(null)
    gl.disable(gl.BLEND)
    gl.disable(gl.DEPTH_TEST)
    this.response.bind(11, this.nearDepth)
    this.response.present(uniforms, quality, this.lit, this.depth, own)
    gl.enable(gl.DEPTH_TEST)
  }
}
// Share of the second depth buffer reserved for the seated cockpit.
export const nearRange = 0.1
