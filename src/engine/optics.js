import { CameraResponse, temporalGLSL } from './camera-response.js'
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
uniform float traceSteps;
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
float luma(vec3 v){return dot(v,vec3(.299,.587,.114));}
${temporalGLSL}
vec3 antialias(vec3 base,vec2 tc,vec2 px,out vec3 yMean,out vec3 yStd){
  vec3 a=texture(sceneMap,tc+px*vec2(-1.,-1.)).rgb;
  vec3 b=texture(sceneMap,tc+px*vec2(1.,-1.)).rgb;
  vec3 c=texture(sceneMap,tc+px*vec2(-1.,1.)).rgb;
  vec3 d=texture(sceneMap,tc+px).rgb;
  vec3 n=texture(sceneMap,tc+vec2(0.,-px.y)).rgb;
  vec3 s=texture(sceneMap,tc+vec2(0.,px.y)).rgb;
  vec3 w=texture(sceneMap,tc+vec2(-px.x,0.)).rgb;
  vec3 e=texture(sceneMap,tc+vec2(px.x,0.)).rgb;
  // Compute 3x3 YCoCg moments for variance-clipped TAA.
  vec3 yb=rgbToYCoCg(base),ya=rgbToYCoCg(a),yd2=rgbToYCoCg(b),yc=rgbToYCoCg(c),yd=rgbToYCoCg(d);
  vec3 yn=rgbToYCoCg(n),ys=rgbToYCoCg(s),yw=rgbToYCoCg(w),ye=rgbToYCoCg(e);
  vec3 m1=yb+ya+yd2+yc+yd+yn+ys+yw+ye;
  vec3 m2=yb*yb+ya*ya+yd2*yd2+yc*yc+yd*yd+yn*yn+ys*ys+yw*yw+ye*ye;
  yMean=m1*(1./9.);
  yStd=sqrt(max(vec3(0.),m2*(1./9.)-yMean*yMean));
  vec4 l=vec4(luma(a),luma(b),luma(c),luma(d));
  float lo=min(min(l.x,l.y),min(l.z,l.w)),hi=max(max(l.x,l.y),max(l.z,l.w));
  if(hi-lo<max(.05,hi*.139)){
    // Restore fine contrast after bilinear terrain sampling. Limit the
    // change to avoid halos on silhouetted peaks and luminous edges.
    vec3 band=base-.25*(a+b+c+d);
    return base+clamp(band*.51,vec3(-.024),vec3(.024));
  }
  vec2 dir=vec2((l.z+l.w)-(l.x+l.y),(l.x+l.z)-(l.y+l.w));
  dir=clamp(dir/(min(abs(dir.x),abs(dir.y))+.03125*dot(l,vec4(1.))+.0078),-5.,5.)*px;
  vec3 filtered=.5*(textureLod(sceneMap,tc-dir*.183,0.).rgb+textureLod(sceneMap,tc+dir*.183,0.).rgb);
  return mix(base,filtered,.69);
}
void main(){
  vec2 tc=uv*.5+.5;
  vec4 scene=texture(sceneMap,tc);
  vec2 px=1./viewport;
  vec3 lower,upper;
  vec3 col=antialias(scene.rgb,tc,px,lower,upper);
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
    if(frontMotion.w>0.)footprint=pixel/max(.008,-rd.y);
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
    float weight=0.,blocked=0.;
    vec3 mirror=vec3(0.);
    if(delta<26.){
      vec3 reflected=mirrorView*ray;
      vec2 coord=.5+.5*reflected.xy/(mirrorLens*max(.01,reflected.z));
      weight=valid(coord)*(1.-smoothstep(2.8,26.,delta))*step(.001,reflected.z);
      vec4 surface=textureLod(mirrorMap,coord,0.);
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
    float fresnel=.052+(.92-.077*breeze)*pow(1.-cosine,3.7);
    float roughness=clamp(.094+.65*breeze+.27*waterRain+min(.24,footprint*.12),0.,1.);
    float sunPath=pow(max(0.,dot(ray,sun)),mix(3650.,481.,roughness));
    float moonPath=pow(max(0.,dot(ray,moon)),mix(1980.,362.,roughness));
    float visible=(1.-smoothstep(.16,.91,blocked))*(1.-waterRain)*exp(-.00023*z*inversion.y);
    vec3 lightPath=mix(1.14*sunTint()*sunPath,vec3(.472,.661,.988)*moonPath,night);
    // The source buffer contains display colours. Blend approximate
    // radiances to keep the sky highlights luminous across the water.
    float sheltered=clamp(.61*waterRain+.31*cover+.39*inversion.y,.0,.78);
    vec3 depthColor=col*mix(vec3(.658,.804,.906),vec3(.717,.718,.742),sheltered);
    vec3 reflectedColor=mirror*vec3(.893,.953,.973);
    vec3 water=sqrt(mix(depthColor*depthColor,reflectedColor*reflectedColor,fresnel));
    water+=visible*lightPath+crest*vec3(.059,.118,.13)*light;
    col=mix(col,water,shore);
  }else if(z<450.){
    // 8-direction dual-radius horizon-based contact darkening at the bases of
    // buildings, quay walls, apron vehicles, trees and rocky ridges.
    float occ=0.;
    for(int i=0;i<8;i++){
      float a=float(i)*.785398+fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))))*.785398;
      vec2 dir=vec2(cos(a),sin(a))*px;
      float r1=2.2+float(i&1)*1.4;
      float r2=r1*2.4;
      float z1=linearDepth(tc+dir*r1);
      float z1o=linearDepth(tc-dir*r1);
      float z2=linearDepth(tc+dir*r2);
      float z2o=linearDepth(tc-dir*r2);
      float f1=(z-z1)/max(.15,z*.008);
      float f2=(z-z2)/max(.22,z*.014);
      float s1=smoothstep(.16,1.8,f1)*(1.-smoothstep(1.8,12.,f1))*smoothstep(.04,.85,(2.*z-z1-z1o)/max(.1,z*.004));
      float s2=smoothstep(.18,2.1,f2)*(1.-smoothstep(2.1,15.,f2))*smoothstep(.04,.85,(2.*z-z2-z2o)/max(.1,z*.005));
      occ+=.62*s1+.38*s2;
    }
    occ*=(1./8.)*(1.-smoothstep(260.,450.,z));
    // Contact penumbra between adjacent surfaces, limited to nearby
    // depths so a foreground silhouette cannot darken a distant slope.
    float contact=0.;
    if(traceSteps>30.&&night<.85){
      vec3 dir=view*sun;
      float reach=clamp(z*.022,.25,3.8);
      for(int k=1;k<=5;k++){
        float stepD=reach*(float(k)*float(k)*.04);
        vec3 pt=origin+dir*stepD;
        vec2 uvLight=screen(pt);
        float gap=pt.z-linearDepth(uvLight);
        float occluder=smoothstep(.035,.103,gap/reach)*(1.-smoothstep(.31,.79,gap/reach));
        contact=max(contact,occluder*valid(uvLight)*(1.-.103*float(k)));
      }
    }
    col*=(1.-occ*.19)*(1.-.21*light*contact);
  }
  // Small, symmetric glow around high luminance windows and landing lights.
  if(night>.05||dusk>.25){
    vec3 glow=vec3(0.);
    for(int j=0;j<8;j++){
      float a=float(j)*.785398;
      vec2 off=vec2(cos(a),sin(a))*px;
      vec3 b=texture(sceneMap,tc+off*2.3).rgb;
      vec3 c=texture(sceneMap,tc+off*5.1).rgb;
      glow+=b*smoothstep(.32,.81,luma(b))+.54*c*smoothstep(.41,.87,luma(c));
    }
    col+=glow*.058*max(night,dusk*.33);
  }
  col=shaftLight(col,tc,rd,z);
  col*=1.-.037*dot(uv,uv);
  vec3 altered=col-scene.rgb;
  vec3 shiftedMean=lower+rgbToYCoCg(altered);
  col=temporal(col,local,tc,z,1.-scene.a,shiftedMean,upper);
  frag=vec4(max(col,vec3(0.)),log2(1.+z)/17.);
}`
export class Optics {
  constructor(gl, full, common) {
    this.gl = gl
    this.response = new CameraResponse(gl, full, common)
    this.shader = program(gl, full, common + resolve)
    this.frame = gl.createFramebuffer()
    this.color = gl.createTexture()
    this.depth = gl.createTexture()
  }
  begin(width, height, quality, u, revision) {
    const gl = this.gl
    this.enabled = quality > 0
    if (!this.enabled) {
      this.response.release()
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      return
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame)
    if (this.w !== width || this.h !== height) {
      this.w = width
      this.h = height
      for (const depth of [true, false]) {
        const tex = depth ? this.depth : this.color
        gl.activeTexture(depth ? gl.TEXTURE7 : gl.TEXTURE6)
        gl.bindTexture(gl.TEXTURE_2D, tex)
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          depth ? gl.DEPTH_COMPONENT24 : this.response.hdr ? gl.RGBA16F : gl.RGBA8,
          width,
          height,
          0,
          depth ? gl.DEPTH_COMPONENT : gl.RGBA,
          depth ? gl.UNSIGNED_INT : this.response.hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE,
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
      this.enabled = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
      if (!this.enabled) {
        this.w = 0
        gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      }
      gl.activeTexture(gl.TEXTURE0)
    }
    if (this.enabled) this.response.prepare(u, revision + '/' + [width, height, quality].join('/'))
    gl.clear(gl.DEPTH_BUFFER_BIT)
  }
  finish(uniforms, quality) {
    if (!this.enabled) return
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.bindVertexArray(null)
    gl.disable(gl.DEPTH_TEST)
    gl.activeTexture(gl.TEXTURE6)
    gl.bindTexture(gl.TEXTURE_2D, this.color)
    gl.activeTexture(gl.TEXTURE7)
    gl.bindTexture(gl.TEXTURE_2D, this.depth)
    gl.activeTexture(gl.TEXTURE0)
    this.response.process(this.shader, uniforms, quality)
    gl.enable(gl.DEPTH_TEST)
  }
}
