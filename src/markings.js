// All three marks are specified in local metres. Each has two centre
// coordinates and a single side length. Never stretch one axis to fit a UV island.
export function tailMark(height, base, root, sweep, chord, taper) {
  const u = 0.475
  const width = chord * (1 - (1 - taper) * u)
  const side = Math.min(0.456 * height, (0.533 * width) / (1 + 0.34 * Math.abs(sweep / height)))
  return [base + u * height, root + sweep * u + width * 0.455, side]
}
export function wingMark(width, root, sweep, chord, taper) {
  const u = 0.894
  const localChord = chord * (1 + (taper - 1) * u)
  const side = Math.min(0.152 * width, (0.556 * localChord) / (1 + 0.39 * Math.abs(sweep / width)))
  return [width * u, root + sweep * u + localChord * 0.435, side]
}
export const markingsGLSL = `
uniform vec3 wingMark,finMark,hullMark,tailColour;
uniform vec4 wordmark;
uniform vec2 cockpitShape;
// Intersect the curved fuselage with the lower sill, header and a common
// sloping pillar. Signed distances keep both panes flush even at grazing angles.
float roundedJoin(float a,float b,float r){
 vec2 p=vec2(a,b)+r;
 return length(max(p,0.))+min(0.,max(p.x,p.y))-r;
}
float windshield(vec3 position){
 vec3 p=position* cockpitShape.y;
 float x=abs(p.x), y=p.y,z=p.z;
 float kind=cockpitShape.x;
 bool tbm=kind==1., jet=kind==2., big=kind==3.;
 float sill=tbm?.306:jet?.196:big?.164:-.02;
 float head=tbm?.794:jet?.519:big?.402:.812;
 float nose=tbm?-2.532:jet?-4.475:big?-4.713:-4.459;
 float header=tbm?-1.594:jet?-3.937:big?-4.367:-3.639;
 float front=tbm?-2.027:jet?-3.998:big?-4.241:-3.525;
 float rear=tbm?-.906:jet?-2.923:big?-3.716:-2.285;
 float fraction=(y-sill)/(head-sill);
 float rake=tbm?.529:jet?.398:big?.221:.237;
 float pillar=(z-front-fraction*rake)*inversesqrt(1.+pow(rake/(head-sill),2.));
 float radius=tbm?.049:jet?.039:big?.017:.076;
 float bow=(nose+x*x*(tbm?1.59:jet?1.63:big?2.37:1.35)-z)*.61;
 float roof=z-header-x*x*(tbm?.54:jet?1.24:big?1.61:.28);
 float lower=max(bow,sill-y);
 float top=roundedJoin(roof,pillar,radius);
 float wind=roundedJoin(lower,top,radius);
 wind=max(wind,(big?.012:.022)-x);
 float bar=big?.044:tbm?.072:.079;
 float side=roundedJoin(bar-pillar,z-rear+(fraction-.5)*(tbm?.039:.097),radius);
 side=roundedJoin(side,max(sill-y,y-head),radius);
 if(big||jet)side=max(side,(big?.014:.022)-abs(z-rear+(big?.148:.314)-.036*fraction));
 return min(wind,side);
}
float edgeMask(float dist){
 float aa=max(.0001,fwidth(dist)*.57);
 return 1.-smoothstep(-aa,aa,dist);
}
vec3 lettering(sampler2D atlas,vec3 base,vec3 point,vec2 tex){
 // The ink follows the aircraft, independent of skin UV density and of panel seams.
 // Recover the rest position from the paint atlas for moving door panels.
 vec2 rest=(tex*2048.-vec2(1024.,296.))/vec2(200.,-191.)/cockpitShape.y;
 vec2 p=(rest-wordmark.xy)/abs(wordmark.zw);
 vec2 mask=vec2(.75,.625)-vec2(sign(point.x)*p.x*.48,p.y*.0635);
 float ink=texture(atlas,mask).r;
 vec3 dye=wordmark.w>0.?vec3(1.):vec3(.024,.071,.155);
 // Fade when the letters cover less than two pixels instead of aliasing
 // the neighbouring atlas regions into a solid rectangle.
 float visibility=1.-smoothstep(.28,.7,fwidth(p.y));
 return mix(base,dye,ink*visibility*step(max(abs(p.x),abs(p.y)),.51));
}
vec3 insignia(sampler2D atlas,vec3 point,vec2 tex){
 vec3 base=texture(atlas,tex).rgb;
 if(tex.y<.25)base=lettering(atlas,base,point,tex);
 bool plane=tex.y<.25;
 vec3 mark=plane?hullMark:(tex.y>.5?finMark:wingMark);
 if(mark.z<=.0)return base;
 vec2 metric=plane||tex.y>.5?point.yz:vec2(abs(point.x),point.z);
 vec2 a=abs(metric-mark.xy)/mark.z;
 float major=max(a.x,a.y),minor=min(a.x,a.y);
 if(plane)base=mix(base,vec3(.894,.022,.076),edgeMask(major-.694));
 // Each arm is seven units long and six wide, overall size 20 by 20.
 float crossMask=edgeMask(max(major-.5,minor-.15));
 return mix(base,vec3(.985,.992,1.),crossMask);
}`
