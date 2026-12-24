// One set of rules for near trees and distant copses, so that a stand never
// changes species or colour while the aircraft approaches. Broadleaf trees
// end in the montane zone; above it spruce gives way to larch and stone pine.
export const speciesGLSL = `
vec3 treeKey(vec2 v){
 vec3 a=fract(v.xyx*vec3(.1031,.11369,.13787));
 a+=dot(a,a.yzx+19.19);
 return fract((a.xxy+a.yzz)*a.zyx);
}
float standTone(vec2 pos){
 return .5+.26*sin(dot(pos,vec2(.017,.009)))+.22*sin(dot(pos,vec2(-.026,.035)));
}
float coniferShare(float altitude,float stand){
 return mix(.34,1.02,smoothstep(520.,1420.,altitude))+.3*(stand-.5)*(1.-smoothstep(1050.,1400.,altitude));
}
float larchShare(float altitude,float stand){
 return (.16+.42*stand)*smoothstep(1150.,1700.,altitude);
}
vec3 crownColor(float pine,float larch,float tone){
 vec3 broadleaf=mix(vec3(.184,.226,.128),vec3(.272,.31,.168),tone);
 vec3 needle=mix(vec3(.125,.163,.115),vec3(.184,.22,.144),tone);
 needle=mix(needle,mix(vec3(.17,.206,.124),vec3(.216,.25,.148),tone),larch);
 return mix(broadleaf,needle,pine);
}
`
