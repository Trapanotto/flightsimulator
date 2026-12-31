// Screen-space passes shared by the landscape and everything that belongs to
// the player's own aircraft: ambient occlusion, contact shadows, velocities,
// temporal anti-aliasing and motion blur.

// The landscape is drawn with a near plane of 1 m. The aircraft and its
// effects use the last 90 % of a second depth buffer (0.035 to 400 m), the
// seated cockpit the first 10 % (0.012 to 8 m).
export const depthGLSL = `
uniform highp sampler2D depthMap,nearMap;
float worldMetres(float d){return 99000./(99000.-98999.*d);}
float closeMetres(float d){
  return d<.1?.024/(2.003-20.*d):.070006/(1.000175-((d-.1)/.45-1.));
}
float metresAt(vec2 tc){
  float d=textureLod(nearMap,tc,0.).r;
  return d<1.?closeMetres(d):worldMetres(textureLod(depthMap,tc,0.).r);
}
float depthCode(float z){return log2(1.+z)/17.;}
`
export const halfDepth =
  depthGLSL +
  `
in vec2 uv;
out vec4 frag;
void main(){
  // Alternate the chosen pixel so that both sides of an edge survive.
  ivec2 at=ivec2(gl_FragCoord.xy);
  ivec2 p=min(at*2+ivec2((at.x+at.y)&1,at.y&1),textureSize(depthMap,0)-1);
  float d=texelFetch(nearMap,p,0).r;
  frag=vec4(d<1.?closeMetres(d):worldMetres(texelFetch(depthMap,p,0).r),0.,0.,1.);
}`

// Horizon-based visibility after Jimenez et al. (GTAO), followed by a short
// march towards the sun. Red: open sky, green: blocked sunlight.
export const occlusionPass = `
uniform highp sampler2D halfMap;
uniform vec2 lens,extent;
uniform vec3 lamp;
uniform float slices,marches,phase,day;
in vec2 uv;
out vec4 frag;
const float PI=3.14159265;
vec3 place(vec2 tc){
  return vec3((tc*2.-1.)*lens,1.)*textureLod(halfMap,tc,0.).r;
}
float noiseAt(vec2 p){return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715))));}
void main(){
  vec2 tc=.5+.5*uv,px=1./extent;
  vec3 p=place(tc);
  float z=p.z;
  frag=vec4(1.,0.,0.,1.);
  if(z>900.)return;
  vec3 l=p-place(tc-vec2(px.x,0.)),r=place(tc+vec2(px.x,0.))-p;
  vec3 d=p-place(tc-vec2(0.,px.y)),t=place(tc+vec2(0.,px.y))-p;
  vec3 ex=abs(l.z)<abs(r.z)?l:r,ey=abs(d.z)<abs(t.z)?d:t;
  vec3 v=-normalize(p),n=normalize(cross(ex,ey));
  if(dot(n,v)<0.)n=-n;
  float radius=clamp(z*.11,.09,3.4);
  float pixels=radius/(z*lens.y)*.5*extent.y;
  float jitter=noiseAt(gl_FragCoord.xy+phase*5.588);
  float jitter2=fract(jitter*7.13+phase*.618);
  float fade=smoothstep(1.2,3.5,pixels)*(1.-smoothstep(500.,900.,z));
  float open=1.;
  if(fade>0.){
    pixels=min(pixels,72.);
    float sum=0.;
    for(int i=0;i<3;i++){
      if(float(i)>=slices)break;
      float phi=(float(i)+jitter)*PI/slices;
      vec2 dir=vec2(cos(phi),sin(phi));
      vec3 along=vec3(dir,0.);
      vec3 ortho=along-v*dot(along,v);
      vec3 axis=normalize(cross(along,v));
      vec3 flatN=n-axis*dot(n,axis);
      float len=max(.001,length(flatN));
      float cn=clamp(dot(flatN,v)/len,0.,1.);
      float bend=sign(dot(ortho,flatN))*acos(cn);
      float sn=sin(bend);
      for(int side=0;side<2;side++){
        float way=side==0?-1.:1.;
        float top=cos(bend+way*PI*.5);
        float low=top;
        for(int j=0;j<4;j++){
          float s=(float(j)+jitter2)*.25;
          vec3 q=place(tc+way*dir*px*(1.+s*s*pixels))-p;
          float dist=length(q);
          float near=1.-smoothstep(.35,1.,dist/radius);
          top=max(top,mix(low,dot(q,v)/max(.0001,dist),near));
        }
        float h=bend+clamp(way*acos(clamp(top,-1.,1.))-bend,-PI*.5,PI*.5);
        sum+=len*.25*(cn+2.*h*sn-cos(2.*h-bend));
      }
    }
    open=mix(1.,clamp(sum/slices,0.,1.),fade);
  }
  float blocked=0.;
  float facing=dot(n,lamp);
  if(day>.02&&facing>.03&&z<420.){
    float reach=clamp(z*.045,.05,6.);
    vec3 from=p+n*(z*.0011+.0012);
    float limit=max(.02,reach*.42);
    for(int i=0;i<10;i++){
      if(float(i)>=marches)break;
      float s=(float(i)+.25+.75*jitter)/marches;
      vec3 q=from+lamp*reach*s*s;
      vec2 at=.5+.5*q.xy/(lens*max(.01,q.z));
      if(max(abs(at.x-.5),abs(at.y-.5))>.499)break;
      float gap=q.z-textureLod(halfMap,at,0.).r;
      if(gap>z*.0012+.0006&&gap<limit){blocked=1.-smoothstep(.45,1.,s);break;}
    }
    blocked*=smoothstep(.03,.16,facing)*(1.-smoothstep(240.,420.,z));
  }
  frag=vec4(open,blocked,0.,1.);
}`
// Average the rotating pattern over 4 x 4 samples of the same surface.
export const occlusionFilter = `
uniform highp sampler2D halfMap,source;
in vec2 uv;
out vec4 frag;
void main(){
  ivec2 at=ivec2(gl_FragCoord.xy),last=textureSize(halfMap,0)-1;
  float z=texelFetch(halfMap,at,0).r;
  vec2 sum=vec2(0.);
  float total=.0001;
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    ivec2 p=clamp(at+ivec2(x,y),ivec2(0),last);
    float w=max(0.,1.-abs(texelFetch(halfMap,p,0).r-z)/(z*.03+.004));
    sum+=w*texelFetch(source,p,0).rg;
    total+=w;
  }
  frag=vec4(sum/total,0.,1.);
}`

// xy: movement on the screen since the previous frame, z: depth now,
// w: depth that the same surface had in the previous frame.
const motionGLSL =
  depthGLSL +
  `
uniform vec2 lens,lastLens;
uniform mat3 worldTurn,nearTurn;
uniform vec3 worldShift,nearShift;
vec4 motionAt(vec2 tc){
  float d=textureLod(nearMap,tc,0.).r;
  bool own=d<1.;
  float z=own?closeMetres(d):worldMetres(textureLod(depthMap,tc,0.).r);
  vec3 p=vec3((tc*2.-1.)*lens,1.)*z;
  vec3 q=own?nearTurn*p+nearShift:worldTurn*p+worldShift;
  if(q.z<.005)return vec4(0.,0.,depthCode(z),0.);
  return vec4(tc-(.5+.5*q.xy/(lastLens*q.z)),depthCode(z),depthCode(q.z));
}
`
export const velocityPass =
  motionGLSL +
  `
in vec2 uv;
out vec4 frag;
void main(){frag=motionAt(.5+.5*uv);}`

// Vehicles and other aircraft move on their own. They are drawn once more
// into the velocity buffer with their previous position.
export const moverVertex = `
layout(location=0) in vec3 point;
uniform mat3 view,clipView,lastView,pose,lastPose;
uniform vec3 place,lastPlace;
uniform vec2 lens,lastLens;
out vec4 now,before;
void main(){
  vec3 p=pose*point+place,q=lastPose*point+lastPlace;
  p.y-=dot(p.xz,p.xz)/12742000.;
  q.y-=dot(q.xz,q.xz)/12742000.;
  vec3 v=view*p,c=clipView*p,w=lastView*q;
  now=vec4(v.xy/lens,v.z,v.z);
  before=vec4(w.xy/lastLens,w.z,w.z);
  gl_Position=vec4(c.xy/lens,(99001.*c.z-198000.)/98999.,c.z);
}`
export const moverFragment = `
uniform highp sampler2D nearMap;
in vec4 now,before;
out vec4 frag;
void main(){
  if(before.w<.1||texelFetch(nearMap,ivec2(gl_FragCoord.xy),0).r<1.)discard;
  frag=vec4(.5*(now.xy/now.w-before.xy/before.w),log2(1.+now.z)/17.,log2(1.+before.z)/17.);
}`

export const temporalPass = (buffered) => `
${buffered ? 'uniform highp sampler2D motionMap;' : motionGLSL}
uniform highp sampler2D litMap,historyMap,shadeMap,halfMap;
uniform vec2 extent;
uniform float retain,shading,day;
in vec2 uv;
out vec4 frag;
float luma(vec3 v){return dot(v,vec3(.2126,.7152,.0722));}
vec3 cleanRGB(vec3 v){return any(isnan(v))||any(isinf(v))?vec3(0.):max(v,vec3(0.));}
vec3 toYCoCg(vec3 c){return vec3(.25*c.r+.5*c.g+.25*c.b,.5*c.r-.5*c.b,-.25*c.r+.5*c.g-.25*c.b);}
vec3 toRGB(vec3 c){float t=c.x-c.z;return vec3(t+c.y,c.x+c.z,t-c.y);}
vec4 motion(vec2 tc){return ${buffered ? 'textureLod(motionMap,tc,0.)' : 'motionAt(tc)'};}
// Bicubic lookup in five taps. Bilinear history would blur every frame anew.
vec3 history(vec2 tc){
  vec2 at=tc*extent,mid=floor(at-.5)+.5,f=at-mid;
  vec2 a=f*(-.5+f*(1.-.5*f)),b=1.+f*f*(-2.5+1.5*f),c=f*(.5+f*(2.-1.5*f)),d=f*f*(-.5+.5*f);
  vec2 bc=b+c,m=(mid+c/bc)/extent,l=(mid-1.)/extent,h=(mid+2.)/extent;
  vec4 s=vec4(cleanRGB(textureLod(historyMap,m,0.).rgb),1.)*bc.x*bc.y;
  s+=vec4(cleanRGB(textureLod(historyMap,vec2(m.x,l.y),0.).rgb),1.)*bc.x*a.y;
  s+=vec4(cleanRGB(textureLod(historyMap,vec2(l.x,m.y),0.).rgb),1.)*a.x*bc.y;
  s+=vec4(cleanRGB(textureLod(historyMap,vec2(h.x,m.y),0.).rgb),1.)*d.x*bc.y;
  s+=vec4(cleanRGB(textureLod(historyMap,vec2(m.x,h.y),0.).rgb),1.)*bc.x*d.y;
  return cleanRGB(s.rgb/max(s.w,1e-4));
}
void main(){
  vec2 tc=.5+.5*uv,px=1./extent;
  vec4 lit=textureLod(litMap,tc,0.);
  vec3 c=cleanRGB(lit.rgb);
  vec3 yc=toYCoCg(c),m1=yc,m2=yc*yc,ring=vec3(0.);
  for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
    if(x==0&&y==0)continue;
    vec3 s=cleanRGB(textureLod(litMap,tc+px*vec2(x,y),0.).rgb);
    ring+=s;
    s=toYCoCg(s);
    m1+=s;
    m2+=s*s;
  }
  vec3 mean=m1/9.,spread=sqrt(max(m2/9.-mean*mean,vec3(0.)));
  vec4 here=motion(tc),front=here;
  float trust=lit.a;
  for(int i=0;i<4;i++){
    vec2 at=tc+px*vec2(i<2?-1.:1.,i%2==0?-1.:1.);
    vec4 s=motion(at);
    // The rim of a solid body over water is as steady as the body.
    if(s.z<front.z-.004)trust=max(trust,textureLod(litMap,at,0.).a);
    if(s.z<front.z)front=s;
  }
  float shade=1.;
  if(shading>0.&&here.z<.58){
    // Four half-size neighbours, limited to the surface of this pixel.
    float z=exp2(here.z*17.)-1.;
    vec2 size=vec2(textureSize(shadeMap,0)),at=tc*size-.5,f=fract(at);
    ivec2 base=ivec2(floor(at)),last=ivec2(size)-1;
    vec2 sum=vec2(0.);
    float total=0.;
    for(int i=0;i<4;i++){
      ivec2 o=ivec2(i&1,i>>1),p=clamp(base+o,ivec2(0),last);
      vec2 k=mix(1.-f,f,vec2(o));
      float w=(k.x*k.y+.001)/(.002+abs(texelFetch(halfMap,p,0).r-z)/z);
      sum+=w*texelFetch(shadeMap,p,0).rg;
      total+=w;
    }
    sum/=total;
    float bright=luma(c);
    // Interreflection keeps creases in pale surfaces lighter than in dark ones.
    float open=sqrt(mix(sum.x,1.,.35*min(1.,bright)));
    shade=mix(1.,open,.86*shading)*(1.-.46*day*shading*sum.y);
  }
  vec2 from=tc-front.xy;
  float moved=length(front.xy*extent);
  float keep=retain*step(max(abs(from.x-.5),abs(from.y-.5)),.5);
  if(keep>0.){
    float old=textureLod(historyMap,from,0.).a;
    // Compare with this pixel too: thin foreground may have left it.
    float error=min(abs(old-front.w),abs(old-here.w))*17.;
    keep*=1.-smoothstep(.06,.24,error);
    // Waves, rain and whirling blades have no velocity of their own.
    keep*=clamp(trust,0.,1.);
    keep*=1.-.12*smoothstep(4.,60.,moved);
  }
  float edge=max(spread.x-.02,0.);
  if(keep<.3*retain||retain<=0.){
    // Newly revealed: smooth hard edges within this frame only.
    float a=smoothstep(.02,.12,edge)*.42;
    c=mix(c,ring/8.,a);
  }
  c*=shade;
  if(keep>0.){
    vec3 past=toYCoCg(history(from));
    mean*=vec3(shade);
    spread*=shade;
    float reach=mix(1.25,1.,smoothstep(1.,20.,moved));
    vec3 extentY=reach*spread+vec3(.004,.003,.003);
    vec3 offset=past-mean;
    vec3 unit=abs(offset/extentY);
    float over=max(unit.x,max(unit.y,unit.z));
    if(over>1.)past=mean+offset/over;
    vec3 old=cleanRGB(toRGB(past));
    // Weight by brightness so that single glints cannot flicker.
    float wa=(1.-keep)/(1.+luma(c)),wb=keep/(1.+luma(old));
    c=(c*wa+old*wb)/(wa+wb);
  }
  // The closest depth marks silhouettes in every phase of the jitter.
  frag=vec4(c,front.z);
}`

// Longest movement in a block of 20 x 20 pixels, then in its neighbourhood.
export const blockPass = `
uniform highp sampler2D motionMap;
uniform vec2 pace;
uniform float spreadBlocks;
in vec2 uv;
out vec4 frag;
void main(){
  vec2 tc=.5+.5*uv,cell=1./vec2(textureSize(motionMap,0)),best=vec2(0.);
  float top=0.;
  if(spreadBlocks>.5){
    for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){
      vec2 v=textureLod(motionMap,tc+cell*vec2(x,y),0.).xy;
      float k=dot(v,v);
      if(k>top){top=k;best=v;}
    }
  }else for(int y=0;y<5;y++)for(int x=0;x<5;x++){
    vec2 v=textureLod(motionMap,tc+cell*(vec2(x,y)*4.-8.),0.).xy*pace;
    float k=dot(v,v);
    if(k>top){top=k;best=v;}
  }
  float len=sqrt(top);
  frag=vec4(best*min(1.,20./max(.001,len)),0.,1.);
}`
// Reconstruct a short exposure along the dominant movement. A sample counts
// if it moves across this pixel, or lies behind this pixel's own streak.
export const blurPass = `
uniform highp sampler2D source,motionMap,blockMap;
uniform vec2 pace,extent;
uniform float taps,phase;
in vec2 uv;
out vec4 frag;
float cone(float d,float v){return clamp(1.-d/max(.001,v),0.,1.);}
float cylinder(float d,float v){return 1.-smoothstep(.95*v,1.05*v+.001,d);}
void main(){
  vec2 tc=.5+.5*uv;
  vec4 c=textureLod(source,tc,0.);
  vec2 along=textureLod(blockMap,tc,0.).xy;
  frag=c;
  if(dot(along,along)<.36)return;
  vec4 m=textureLod(motionMap,tc,0.);
  float own=max(.5,min(20.,length(m.xy*pace)));
  float jitter=fract(52.9829189*fract(dot(gl_FragCoord.xy+phase*5.588,vec2(.06711056,.00583715))))-.5;
  float weight=1./own;
  vec3 sum=c.rgb*c.rgb*weight;
  for(int i=0;i<12;i++){
    if(float(i)>=taps)break;
    float t=2.*(float(i)+.5+jitter)/taps-1.;
    vec2 at=tc+along*t/extent;
    float d=length(along)*abs(t);
    vec4 s=textureLod(motionMap,at,0.);
    float v=max(.5,min(20.,length(s.xy*pace)));
    float ahead=clamp(1.-(s.z-m.z)*220.,0.,1.),behind=clamp(1.-(m.z-s.z)*220.,0.,1.);
    float w=ahead*cone(d,v)+behind*cone(d,own)+2.*cylinder(d,v)*cylinder(d,own);
    vec3 col=textureLod(source,at,0.).rgb;
    sum+=w*col*col;
    weight+=w;
  }
  frag=vec4(sqrt(max(sum/max(weight,1e-5),vec3(0.))),c.a);
}`

// Column-major 3 x 3 helpers for the movement between two frames.
export const transpose = (m) => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]
export const turn = (m, v) => [0, 1, 2].map((i) => m[i] * v[0] + m[i + 3] * v[1] + m[i + 6] * v[2])
export const multiply = (a, b) => [0, 3, 6].flatMap((k) => turn(a, [b[k], b[k + 1], b[k + 2]]))
export const still = { turn: [1, 0, 0, 0, 1, 0, 0, 0, 1], shift: [0, 0, 0] }

// Where was a point of the landscape, given in view space, one frame ago?
export function worldMotion(now, before) {
  return {
    turn: multiply(before.view, transpose(now.view)),
    shift: turn(
      before.view,
      [0, 1, 2].map((i) => now.eye[i] - before.eye[i]),
    ),
  }
}
// The same for a point fixed to the aircraft. `pose` maps its axes to the
// world, `pos` is its origin. The cockpit moves with it as one rigid body.
export function rigidMotion(now, before) {
  const swing = multiply(before.pose, transpose(now.pose))
  const relative = turn(
    swing,
    [0, 1, 2].map((i) => now.pos[i] - now.eye[i]),
  )
  return {
    turn: multiply(before.view, multiply(swing, transpose(now.view))),
    shift: turn(
      before.view,
      [0, 1, 2].map((i) => before.pos[i] - before.eye[i] - relative[i]),
    ),
  }
}
