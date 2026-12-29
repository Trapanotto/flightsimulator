import { anisotropyInfo, program } from './gl.js'
import { probeLevels, surfaceUnit } from './environment.js'

// Tileable surface maps, rendered once on the GPU at start-up. Red and
// green hold the tangent-space slope, blue the change in roughness and
// alpha the height. No image files have to be loaded.
export const surfaces = {
  paint: 0,
  brushed: 1,
  leather: 2,
  cloth: 3,
  asphalt: 4,
  render: 5,
  tiles: 6,
  wood: 7,
}
const size = 512
// One program per surface. In a single program the compiler would expand all
// eight patterns for every lookup and take many seconds.
const synthesis = (layer) => `
const int layer=${layer};
in vec2 uv;
out vec4 frag;
float hash(vec2 p){
  vec3 a=fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
// Value noise that repeats after n cells in either direction.
float grain(vec2 p,vec2 n,float seed){
  p*=n;
  vec2 i=floor(p),f=fract(p);
  f=f*f*f*(f*(f*6.-15.)+10.);
  vec4 h=vec4(hash(mod(i,n)+seed),hash(mod(i+vec2(1.,0.),n)+seed),
    hash(mod(i+vec2(0.,1.),n)+seed),hash(mod(i+1.,n)+seed));
  return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);
}
float turbulence(vec2 p,vec2 n,float seed){
  return .5*grain(p,n,seed)+.27*grain(p,2.*n,seed+7.)+.15*grain(p,4.*n,seed+13.)+.08*grain(p,8.*n,seed+29.);
}
// Distance to the closest border between irregular cells.
float cells(vec2 p,float n,float seed){
  p*=n;
  vec2 i=floor(p),f=fract(p);
  float a=9.,b=9.;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    vec2 o=vec2(x,y);
    vec2 k=mod(i+o,n)+seed;
    float d=length(o+vec2(hash(k),hash(k+41.))*.8+.1-f);
    if(d<a){b=a;a=d;}else b=min(b,d);
  }
  return b-a;
}
// x: height, y: roughness offset around .5
vec2 surface(vec2 p){
  if(layer==0)return vec2(.5+.34*(turbulence(p,vec2(24.),3.)-.5),.5+.5*(turbulence(p,vec2(5.),17.)-.5));
  if(layer==1){
    float hair=grain(p,vec2(3.,240.),5.)*.6+grain(p,vec2(7.,120.),9.)*.4;
    return vec2(.5+.5*(hair-.5),.35+.4*hair);
  }
  if(layer==2){
    float pores=smoothstep(0.,.32,cells(p,38.,2.));
    return vec2(pores*.8+.2*turbulence(p,vec2(16.),6.),.62-.3*pores);
  }
  if(layer==3){
    vec2 q=p*64.;
    float over=step(1.,mod(floor(q.x)+floor(q.y),2.));
    vec2 f=abs(fract(q)-.5);
    float thread=over>.5?sqrt(max(0.,1.-4.*f.x*f.x)):sqrt(max(0.,1.-4.*f.y*f.y));
    return vec2(.8*thread+.2*grain(p,vec2(128.),4.),.72);
  }
  if(layer==4){
    float stones=smoothstep(.02,.3,cells(p,46.,8.));
    return vec2(.55*stones+.3*turbulence(p,vec2(12.),2.)+.15*grain(p,vec2(180.),5.),.68-.26*stones);
  }
  if(layer==5){
    float trowel=turbulence(p+vec2(.03*grain(p,vec2(6.),1.),0.),vec2(9.,13.),12.);
    return vec2(.6*trowel+.4*turbulence(p,vec2(70.),15.),.5+.2*(trowel-.5));
  }
  if(layer==6){
    vec2 q=p*vec2(8.,6.);
    q.x+=.5*mod(floor(q.y),2.);
    vec2 f=fract(q);
    float bow=sqrt(max(0.,1.-pow(abs(f.x*2.-1.),2.6)));
    float step_=1.-.75*f.y;
    float tone=hash(mod(floor(q),vec2(8.,6.)));
    return vec2(.62*bow*step_+.2*tone+.12*turbulence(p,vec2(48.),3.),.45+.2*tone);
  }
  vec2 q=vec2(p.x+.012*grain(p,vec2(4.,3.),7.),p.y);
  float fibre=grain(q,vec2(90.,3.),4.)*.55+grain(q,vec2(210.,6.),6.)*.45;
  float gap=smoothstep(0.,.02,abs(fract(p.x*6.)-.5)*-1.+.5);
  return vec2(fibre*.4+.6*gap,.42+.3*fibre);
}
void main(){
  vec2 c=clamp(surface(uv*.5+.5),0.,1.);
  // Height in 16 bits: the slope of an 8-bit height would show steps.
  float h=floor(c.x*65535.+.5);
  frag=vec4(floor(h/256.)/255.,mod(h,256.)/255.,c.y,1.);
}`
const slopes = `
uniform highp sampler2D heights;
uniform float steep;
out vec4 frag;
vec4 at(ivec2 p){return texelFetch(heights,(p+${size})%${size},0);}
float height(ivec2 p){vec4 t=at(p);return (t.r*65280.+t.g*255.)/65535.;}
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  vec2 n=-steep*vec2(height(p+ivec2(1,0))-height(p-ivec2(1,0)),height(p+ivec2(0,1))-height(p-ivec2(0,1)));
  n/=sqrt(1.+dot(n,n));
  frag=vec4(.5+.5*n,at(p).b,height(p));
}`
const steepness = [3.2, 1.4, 2, 2, 2, 2, 2.4, 2]
export function surfaceMaps(gl, full) {
  const patterns = steepness.map((_, i) => program(gl, full, synthesis(i))),
    relief = program(gl, full, slopes)
  const tex = gl.createTexture(),
    frame = gl.createFramebuffer(),
    layers = Object.keys(surfaces).length
  gl.activeTexture(gl.TEXTURE0 + surfaceUnit)
  gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex)
  gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(size) + 1, gl.RGBA8, size, size, layers)
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  const aniso = anisotropyInfo(gl)
  if (aniso)
    gl.texParameterf(
      gl.TEXTURE_2D_ARRAY,
      aniso.ext.TEXTURE_MAX_ANISOTROPY_EXT,
      Math.min(8, aniso.level),
    )
  let done = false
  return () => {
    if (done) return
    done = true
    gl.bindVertexArray(null)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    const heights = gl.createTexture()
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, heights)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, size, size)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
    gl.viewport(0, 0, size, size)
    for (let i = 0; i < layers; i++) {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, heights, 0)
      patterns[i].use({})
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, tex, 0, i)
      relief.use({ heights: 0, steep: steepness[i] })
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.deleteFramebuffer(frame)
    gl.deleteTexture(heights)
    gl.activeTexture(gl.TEXTURE0 + surfaceUnit)
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY)
    gl.activeTexture(gl.TEXTURE0)
  }
}

// One reflection model for every solid object. Base colours and results are
// display values like all other material outputs of the renderer. The light
// itself is added in linear units.
export const materialsGLSL = `
uniform highp samplerCube environmentMap;
uniform highp sampler2DArray surfaceMaps;
struct Surface{
  vec3 base,normal;
  float metal,rough,ao,sunlit,coat;
};
const float sunPower=1.32;
// Slope of a tileable map projected along the three object axes. The result
// is added to the normal, w changes the roughness.
vec4 relief(vec3 p,vec3 n,float layer,float scale){
  if(environmentPower<.5)return vec4(0.);
  vec3 w=abs(n);
  w*=w;
  w*=w;
  w/=w.x+w.y+w.z;
  p*=scale;
  vec4 a=texture(surfaceMaps,vec3(p.zy,layer));
  vec4 b=texture(surfaceMaps,vec3(p.xz,layer));
  vec4 c=texture(surfaceMaps,vec3(p.xy,layer));
  vec3 q=w.x*vec3(0.,a.y-.5,a.x-.5)+w.y*vec3(b.x-.5,0.,b.y-.5)+w.z*vec3(c.xy-.5,0.);
  return vec4(2.*q,w.x*a.z+w.y*b.z+w.z*c.z-.5);
}
// Scale and bias of the environment for one roughness and viewing angle.
vec2 splitSum(float nv,float rough){
  vec4 r=rough*vec4(-1.,-.0275,-.572,.022)+vec4(1.,.0425,1.04,-.04);
  float a=min(r.x*r.x,exp2(-9.28*nv))*r.x+r.y;
  return vec2(-1.04,1.04)*a+r.zw;
}
float microfacets(float nl,float nv,float nh,float rough){
  float a=rough*rough,a2=a*a;
  float d=nh*nh*(a2-1.)+1.;
  float visible=.5/max(1.e-4,nl*sqrt(nv*nv*(1.-a2)+a2)+nv*sqrt(nl*nl*(1.-a2)+a2));
  return a2/max(1.e-7,d*d)*visible;
}
// Subpixel curvature widens the highlight instead of letting it sparkle.
float steadyRoughness(vec3 n,float rough){
  vec3 dx=dFdx(n),dy=dFdy(n);
  float spread=min(.18,.35*(dot(dx,dx)+dot(dy,dy)));
  float a=rough*rough;
  return sqrt(sqrt(min(1.,a*a+spread)));
}
// fill: diffuse skylight, room: environment at roughness of the base layer,
// film: the same for the clear coat, all linear. rd points away from the eye.
vec3 illuminate(Surface s,vec3 rd,vec3 fill,vec3 room,vec3 film,vec3 lamp,vec3 energy){
  float nv=clamp(-dot(s.normal,rd),.03,1.);
  vec3 h=normalize(lamp-rd);
  float nl=clamp(dot(s.normal,lamp),0.,1.),nh=clamp(dot(s.normal,h),0.,1.),vh=clamp(dot(lamp,h),0.,1.);
  vec3 albedo=s.base*s.base;
  vec3 f0=mix(vec3(.04),albedo,s.metal);
  vec2 ab=splitSum(nv,s.rough);
  // Pigment below lacquer has no air boundary of its own and only scatters.
  float open=1.-s.coat*(1.-s.metal);
  vec3 mirror=(f0*ab.x+ab.y)*open;
  float hidden=clamp(pow(nv+s.ao,exp2(-16.*s.rough-1.))-1.+s.ao,0.,1.);
  vec3 sunlight=energy*s.sunlit*nl;
  float grazing=pow(1.-vh,5.);
  vec3 beam=open*(f0+(1.-f0)*grazing)*min(24.,microfacets(nl,nv,nh,s.rough));
  vec3 result=albedo*(1.-s.metal)*(1.-mirror)*(fill*s.ao+sunlight)+mirror*room*hidden+beam*sunlight;
  if(s.coat>0.){
    // Orange peel and dust keep real lacquer below the ideal at low angles.
    vec2 cd=splitSum(max(nv,.26),.24);
    float shell=.8*s.coat*(.04*cd.x+cd.y);
    result=result*(1.-shell)+shell*film*hidden;
    result+=s.coat*(.04+.96*grazing)*min(40.,microfacets(nl,nv,nh,.12))*sunlight;
  }
  return result;
}
vec3 surroundings(vec3 ray,float rough){
  return textureLod(environmentMap,ray,rough*${probeLevels - 1}.).rgb;
}
vec3 sunEnergy(){
  vec3 tint=mix(vec3(1.,.963,.896),vec3(1.,.596,.296),warmth);
  return sunPower*tint*tint*light*light;
}
// Complete lighting of an object by sun and surroundings, as display value.
vec3 pbr(Surface s,vec3 rd){
  s.rough=clamp(steadyRoughness(s.normal,s.rough),.05,1.);
  vec3 fill=skyFill(s.normal);
  vec3 ray=reflect(rd,s.normal);
  vec3 film=s.coat>0.?surroundings(ray,.09):vec3(0.);
  return sqrt(illuminate(s,rd,fill*fill,surroundings(ray,s.rough),film,sun,sunEnergy()));
}
Surface surfaceOf(vec3 base,vec3 normal,float rough,float metal,float sunlit){
  return Surface(base,normal,metal,rough,1.,sunlit,0.);
}
// Bend a normal by a surface map that is fixed to a turning object.
vec3 grained(mat3 turn,vec3 p,vec3 n,float layer,float scale,float depth,inout float rough){
  vec4 r=relief(p,n*turn,layer,scale);
  rough=clamp(rough*(1.+r.w),.05,1.);
  return normalize(n+turn*r.xyz*depth);
}
// Smooth panes and wet ground in otherwise matt materials.
vec3 mirrored(vec3 ray,float rough){return sqrt(surroundings(ray,rough));}
vec3 sunGloss(vec3 n,vec3 rd,float rough,float sunlit){
  vec3 h=normalize(sun-rd);
  float nl=clamp(dot(n,sun),0.,1.),nv=clamp(-dot(n,rd),.03,1.);
  float f=.04+.96*pow(1.-clamp(dot(sun,h),0.,1.),5.);
  return sunEnergy()*(sunlit*nl*f*min(40.,microfacets(nl,nv,clamp(dot(n,h),0.,1.),rough)));
}
`
