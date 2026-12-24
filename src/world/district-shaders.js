import { wallLightGLSL } from './towns.js'
// RG is elevation in decimetres. BA stores the current and previous roof
// coverage. A clear alpha channel still signals missing terrain.
export const terrainPlan = `
layout(location=0) in vec3 point;
uniform vec2 offset;
uniform vec3 atlas;
out float height;
void main(){
 height=point.y;
 gl_Position=vec4((point.xz+offset-atlas.xy)*atlas.z,0.,1.);
}`
export const terrainHeights = `
in float height;
out vec4 frag;
void main(){
 float code=clamp(floor(height*10.+.5),0.,65535.);
 frag=vec4(floor(code/256.)/255.,mod(code,256.)/255.,0.,1./255.);
}`
export const roofPlan = `
layout(location=0) in vec3 point;
layout(location=1) in vec4 attributes;
uniform vec3 atlas;
uniform vec2 reveal;
flat out vec2 alpha;
out vec2 pos;
void main(){
 pos=point.xz;
 alpha=smoothstep(.23*attributes.x,.77+.23*attributes.x,reveal);
 gl_Position=vec4((pos-atlas.xy)*atlas.z,0.,1.);
}`
export const roofMask = `
in vec2 pos;
flat in vec2 alpha;
uniform vec2 urbanRange;
uniform vec4 observer;
out vec4 frag;
void main(){
 vec2 d=vec2(distance(pos,observer.xy),distance(pos,observer.zw));
 vec2 cover=alpha*(1.-smoothstep(.65*urbanRange,urbanRange,d));
 frag=vec4(0.,0.,cover.x,(1.+254.*cover.y)/255.);
}`
export const shellVertex = `
layout(location=0) in vec4 packedXZ;
layout(location=1) in vec2 shape;
uniform highp sampler2D atlasTex;
uniform vec3 atlas;
uniform vec4 district;
uniform float fade,horizon,atlasMix;
out vec2 bounds;
out vec3 p;
flat out vec2 style;
out float elevation;
flat out vec4 roofPhoto;
void main(){
 vec2 centre=district.xy+packedXZ.zw*(district.zw/4096.);
 vec2 tc=.5+.5*(centre-atlas.xy)*atlas.z;
 vec4 sampleAt=textureLod(atlasTex,tc,0.);
 float ground=dot(sampleAt.rg,vec2(6528.,25.5));
 float d=distance(centre,eye.xz);
 float group=floor(shape.y/8192.);
 float seed=fract(shape.y/8192.);
 float end=horizon*(group<.5?1.:group<1.5?.79:.52);
 float alpha=smoothstep(.185*seed,.815+.185*seed,fade)*(1.-smoothstep(end*.664,end,d));
 float previous=max(0.,(sampleAt.a*255.-1.)/254.);
 alpha*=1.-smoothstep(.22,.98,mix(previous,sampleAt.b,atlasMix));
 if(alpha<.005||sampleAt.a<.002||ground<1.||max(abs(tc.x-.5),abs(tc.y-.5))>=.5){
   gl_Position=vec4(2.,2.,2.,1.);
   return;
 }
 style=vec2(seed,alpha);
 roofPhoto=photoRoof(centre,centre,13.);
 bounds=packedXZ.xy/4096.;
 vec2 surface=district.xy+bounds*district.zw;
 // The height sample belongs to the whole footprint. Cap the slope correction
 // at the lower edge to avoid a gap on an inclined road.
 elevation=shape.x*.1;
 p=vec3(surface.x,ground+elevation,surface.y)-eye;
 p.y-=dot(p.xz,p.xz)/12742000.;
 gl_Position=project(p,1.,99000.);
}`
export const shellFragment = `
${wallLightGLSL}
in vec2 bounds;
in vec3 p;
flat in vec2 style;
in float elevation;
flat in vec4 roofPhoto;
uniform vec2 viewport;
uniform sampler2D skyMap,rangeMap;
out vec4 frag;
void main(){
 // Adjacent vector tiles include a buffer. Keep only the half-open core.
 vec3 n=normalize(cross(dFdx(p),dFdy(p)));
 if(min(bounds.x,bounds.y)<0.||max(bounds.x,bounds.y)>=1.)discard;
 float d=length(p);
 float seed=style.x,t=fract(seed*63.17);
 float roof=step(.65,abs(n.y));
 vec3 pos=p+eye;
 vec3 roofTone=t<.29?vec3(.402,.307,.259):t<.48?vec3(.392,.351,.319):t<.72?vec3(.316,.312,.311):vec3(.455,.442,.42);
 roofTone=mix(roofTone,roofPhoto.rgb,.8*roofPhoto.a);
 vec3 base=mix(vec3(.6,.578,.54),vec3(.88,.86,.81),sqrt(seed));
 base*=mix(vec3(1.),t<.22?vec3(1.05,.93,.84):t<.4?vec3(.94,.98,1.02):t<.7?vec3(1.02,1.,.93):vec3(1.),.75);
 float floorNo=elevation*.316;
 float column=(abs(n.x)>abs(n.z)?pos.z:pos.x)*.329+seed;
 vec2 cell=vec2(column,floorNo);
 vec2 uv=abs(fract(cell)-.5);
 float near=1.-smoothstep(1080.,3030.,d);
 float glass=(1.-step(.253,max(uv.x,uv.y)))*near;
 base*=.876+.101*near-.353*glass;
 vec3 col=mix(base*1.04,roofTone*.84,roof)*(.88+.2*fract(seed*184.231));
 float direct=max(0.,dot(n,sun))*(1.-.77*cloudShade(pos));
 vec3 bounce=mix(vec3(.19,.176,.15),vec3(.08,.075,.07),warmth)*(1.-roof)*(1.-.77*cloudShade(pos))*(1.-.6*rain);
 col*=wallLight(n,direct)+light*bounce;
 col*=.815+.185*smoothstep(-1.,6.,elevation);
 if(roof<.5&&dusk>.01){
   float h=fract(sin(dot(floor(cell)+seed,vec2(32.861,9.84)))*721.364);
   vec3 lamp=mix(vec3(1.,.69,.39),vec3(.83,.91,1.),smoothstep(.72,.95,t));
   col+=lamp*litWindows()*(.12*(1.-near)+smoothstep(.45,.95,h)*(.09+.75*glass));
   col+=streetGlow(base,elevation,.36);
 }
 vec2 tc=gl_FragCoord.xy/viewport;
 vec4 sky=texture(skyMap,tc);
 vec4 encoded=texture(rangeMap,tc);
 vec2 cloud=(encoded.xy+encoded.zw/255.)*56000.;
 float end=max(cloud.x+185.,2.*cloud.y-cloud.x);
 float haze=sky.a*smoothstep(cloud.x,end,d);
 vec3 aerial=atmosphere(col,p);
 aerial=mix(aerial,vec3(.509,.611,.716)*light,.25*smoothstep(1200.,7400.,d));
 frag=vec4(mix(aerial,sky.rgb,haze),style.y);
}`

export const copseVertex = `
layout(location=0) in vec4 tree;
uniform highp sampler2D atlasTex;
uniform vec3 atlas;
uniform vec4 district;
uniform float fade,horizon;
uniform vec2 viewport;
out vec3 p,shade;
out vec2 crown;
flat out vec3 traits;
const vec2 corners[6]=vec2[6](vec2(-1.,-1.),vec2(1.,-1.),vec2(1.,1.),vec2(-1.,-1.),vec2(1.,1.),vec2(-1.,1.));
void main(){
 vec2 centre=district.xy+tree.xy*(district.zw/4096.);
 vec2 tc=.5+.5*(centre-atlas.xy)*atlas.z;
 vec4 tex=textureLod(atlasTex,tc,0.);
 float ground=dot(tex.rg,vec2(6528.,25.5));
 float d=distance(centre,eye.xz);
 float id=tree.w/32767.;
 float dist=length(vec2(d,ground-eye.y));
 float pixels=tree.z*viewport.y/(2.*lens.y*max(1.,dist));
 float alpha=fade*smoothstep(633.,1320.,d)*(1.-smoothstep(.51*horizon,.835*horizon,d));
 alpha*=smoothstep(1.4,7.2,pixels)*(1.-smoothstep(2090.,2380.,ground));
 if(alpha<.01||tex.a<.002||ground<1.||ground>2380.||max(abs(tc.x-.5),abs(tc.y-.5))>=.5){
   gl_Position=vec4(2.,2.,2.,1.);return;
 }
 vec2 toEye=normalize(eye.xz-centre);
 crown=corners[gl_VertexID%6];
 float stand=standTone(centre);
 float fir=step(fract(id*8.347),coniferShare(ground,stand));
 float larch=fir*step(1.-larchShare(ground,stand),fract(id*31.71));
 float w=tree.z*(.232+.116*fract(id*23.33)-fir*.048);
 vec2 xz=centre+vec2(toEye.y,-toEye.x)*w*crown.x;
 p=vec3(xz.x,ground+tree.z*(.534+crown.y*.47),xz.y)-eye;
 p.y-=dot(p.xz,p.xz)/12742000.;
 // Keep distant tree colours within the exposure of their near meshes.
 // A stand shares a tint so unrelated bright dots never pepper the hills.
 float variety=.63*stand+.37*fract(id*77.33);
 shade=crownColor(fir,larch,variety)*light;
 traits=vec3(fir,alpha,id);
 gl_Position=project(p,1.,99000.);
}`
export const copseFragment = `
in vec3 p,shade;
in vec2 crown;
flat in vec3 traits;
out vec4 frag;
void main(){
 float fir=traits.x;
 vec2 footprint=fwidth(crown);
 float aa=clamp(max(footprint.x,footprint.y)*.52,.025,.52);
 float leaves=aa<.42?noise3(vec3(crown*4.3,traits.z*85.))-.5:0.;
 leaves*=1.-smoothstep(.08,.42,aa);
 // Broadleaf crowns bulge where a limb reaches out and open up between them.
 float limbs=aa<.42?(1.-fir)*(1.-smoothstep(.2,.42,aa))*(noise3(vec3(crown*1.9,traits.z*61.))-.5):0.;
 float w=mix(.883-.42*pow(abs(crown.y),2.74),.59-.413*crown.y,fir);
 float edge=mix(length(crown*vec2(1.,.91)),abs(crown.x)+crown.y*.36+.291,fir);
 float coverage=1.-smoothstep(-aa,aa,max(abs(crown.x)-w,edge-.965)-.372*leaves-.75*limbs);
 float alpha=traits.y*coverage;
 if(alpha<.024)discard;
 float diffuse=.89+.206*crown.y+.34*leaves+.7*limbs+.18*dot(normalize(vec3(crown,.53)),view*sun);
 vec3 col=shade*diffuse*skyRatio(normalize(vec3(0.,.8,0.)-.6*normalize(p)))+vec3(.01,.017,.029)*light;
 col*=mix(vec3(1.),vec3(.76,.86,1.),warmth*(1.-rain));
 frag=vec4(atmosphere(col,p),alpha);
}`
