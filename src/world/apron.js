// Local game layouts in metres, traced against the sim's Swissimage backdrop.
// The lane bends and service bays are hand designed, not survey coordinates.
const layouts = {
  LSZH: {
    id: 1,
    lane: -204,
    half: 13,
    exits: [24, 701, 1390, 1760],
    dock: 1758,
    width: 264,
    spacing: 40,
    depth: 82,
    tag: 'E',
    radius: 33,
  },
  LSZS: {
    id: 2,
    lane: 94,
    half: 7,
    exits: [48, 342, 941, 1748],
    dock: 342,
    width: 63,
    spacing: 33,
    depth: 54,
    tag: 'S',
    radius: 18,
  },
}
export function apronFor(code) {
  return layouts[code] ?? null
}
export function runwayWindsocks(s) {
  const len = s.length ?? 1200
  const width = s.width ?? 30
  const offset = Math.min(180, len * 0.2)
  return [
    { a: offset, b: width * 0.5 + 26 },
    { a: len - offset, b: width * 0.5 + 26 },
  ]
}
export function apronStart(code) {
  const v = apronFor(code)
  return v
    ? { along: v.dock + 0.72 * v.spacing, side: -v.width - v.depth * 0.53, turn: Math.PI * 0.5 }
    : null
}
export function localPosition(s, a, b) {
  return [s.x + s.dx * a - s.dz * b, s.z + s.dz * a + s.dx * b]
}
export function crossings(s, a, side) {
  const v = apronFor(s.code)
  if (!v) return false
  if (Math.sign(side) === Math.sign(v.lane))
    return v.exits.some((e) => Math.abs(e - a) < v.half + v.radius)
  return Math.abs(v.dock - a) < v.half + v.radius
}
export function apronPlan(s) {
  const layout = apronFor(s.code)
  if (!layout) return null
  const { lane, half, exits, dock, width, spacing, depth, tag, radius } = layout
  const direction = Math.sign(lane),
    lights = [],
    signs = [],
    stands = [],
    masts = []
  const lamp = (a, b, kind, height) => lights.push({ a, b, kind, height })
  const step = layout.id === 1 ? 28 : 20
  const [a0, , , a1] = exits
  const hold = (a, sign) => {
    const b = sign * (s.width * 0.5 + half + 5)
    for (let d = -Math.floor(half / 3); d <= Math.floor(half / 3); d++) lamp(a + d * 3, b, 13, 0.09)
    for (const side of [-1, 1]) {
      const edge = a + side * (half + 1.1)
      lamp(edge, b - 0.22, 14, 0.74)
      lamp(edge, b + 0.22, 15, 0.74)
    }
  }
  for (let j = 0; j <= Math.floor((a1 - a0) / step); j++) {
    const a = a0 + j * step
    const clear = exits.every((e) => Math.abs(e - a) > radius * 0.72 + half)
    if (clear) lamp(a, lane - direction * (half + 0.6), 10, 0.27)
    if (lane > 0 || a < dock - 35) lamp(a, lane + direction * (half + 0.6), 10, 0.27)
    lamp(a, lane, 11, 0.067)
  }
  for (const [i, e] of exits.entries()) {
    hold(e, direction)
    const signOffset = s.width * 0.5 + 9
    signs.push({
      a: e + (e < 85 ? 1 : -1) * (radius + half),
      b: direction * signOffset,
      label: tag + (i + 1),
      arrow: direction,
    })
    for (let b = s.width / 2 + 8; b < Math.abs(lane) - half; b += step * 0.7) {
      lamp(e, b * direction, 11, 0.065)
      if (b > Math.abs(lane) - radius - half) continue
      for (const sign of [-1, 1]) lamp(e + sign * (half + 0.76), b * direction, 10, 0.27)
    }
  }
  if (lane > 0) {
    hold(dock, -1)
    signs.push({ a: dock - radius - half, b: -s.width / 2 - 7, label: 'P', arrow: -1 })
    for (let d = s.width / 2 + 7; d < width; d += 12) lamp(dock, -d, 11, 0.067)
  }
  for (let i = 0; i < 4; i++) {
    const a = dock + (i + 0.72) * spacing
    stands.push({ a, b: -width - depth * 0.54, label: tag + (i + 5) })
  }
  for (const k of [0.1, 2.2, 4.3]) {
    const a = dock + k * spacing,
      b = -width - depth + 4
    masts.push({ a, b })
    lamp(a, b, 12, layout.id === 1 ? 15 : 8)
  }
  // Keep the sleeves clear of approach lights, the taxi path and crossings.
  const windsocks = [
    { a: 160, b: s.width * 0.5 + 31 },
    { a: dock - 93, b: -width - depth * 0.44 },
    { a: s.length - 186, b: s.width * 0.5 + 31 },
  ]
  return { ...layout, lights, signs, stands, masts, windsocks }
}
// A single terrain shader writes markings and pavement on top of the
// original elevation triangles, so there is no floating decal or z-fighting.
function params(v) {
  const row = (a) => 'vec4(' + a.map((n) => n.toFixed(2)).join(',') + ')'
  return [
    row(v.exits),
    row([v.lane, v.half, v.radius, v.dock]),
    row([v.width, v.depth, v.spacing, v.id === 1 ? 15 : 8]),
  ]
}
const [zExits, zLane, zDock] = params(layouts.LSZH)
const [sExits, sLane, sDock] = params(layouts.LSZS)
export const apronGLSL = `
uniform float apronID;
uniform sampler2D standBoards;
uniform float runwayBusy;
uniform float jetParked;
// Soft box projections in the strip's coordinate frame. This keeps every
// silhouette on the same terrain triangles, including inclined aprons.
float terminalProjection(vec2 origin, vec2 slope, vec2 halfSize, float height, float softness){
  vec2 inv=sign(slope+.00001)/max(abs(slope),vec2(.0001));
  vec2 a=(-halfSize-origin)*inv, b=(halfSize-origin)*inv;
  vec2 nearSide=min(a,b), farSide=max(a,b);
  float start=max(0.,max(nearSide.x,nearSide.y));
  float end=min(height,min(farSide.x,farSide.y));
  return smoothstep(-softness,softness,end-start);
}
float apronCurve(vec2 p,float r){
 return abs(length(max(vec2(0.),r-abs(p)))-r);
}
vec4 apronSurface(vec2 st,vec3 p,float aa,float dist,vec3 rd,float shadow){
 if(apronID<.5||st.x< -364.||st.x>130.||st.y< -6.||st.y>2015.||dist>5700.)discard;
 bool zurich=apronID<1.5;
 vec4 exits=zurich?${zExits}:${sExits};
 vec4 geometry=zurich?${zLane}:${sLane};
 vec4 dock=zurich?${zDock}:${sDock};
 float taxi=geometry.x,hw=geometry.y,r=geometry.z,start=geometry.w;
 float x=st.x*sign(taxi),a=st.y;
 float lane=abs(taxi);
 vec4 dx=abs(a-exits);
 float fromCross=min(min(dx.x,dx.y),min(dx.z,dx.w));
 if(x<0.)fromCross=abs(a-start);
 float along=abs(st.x-taxi);
 float edge=abs(x)-dimensions.y*.5;
 float apronX=-st.x-dock.x, apronY=a-start;
 bool feed=st.x<0.&&abs(apronY)<hw+r;
 float full=rect(vec2(apronX-.5*dock.y,apronY-2.04*dock.z),vec2(dock.y,2.52*dock.z),aa);
 float spur=rect(vec2(apronY,apronX*.5),vec2(hw,zurich?69.:36.),aa);
 float connector=rect(vec2(x-.5*lane,fromCross),vec2(lane*.5,hw),aa);
 float trunk=rect(vec2(along,a-.5*(exits.x+exits.w)),vec2(hw,.5*(exits.w-exits.x)),aa);
 float width=max(max(trunk,connector),max(spur,full));
 float exitCurve=apronCurve(vec2(fromCross,abs(x)),r);
 float entryCurve=apronCurve(vec2(fromCross,along),r);
 bool span=x>0.&&a>exits.x&&a<exits.w;
 if(span&&x<lane&&along<r&&fromCross<r)width=max(width,1.-smoothstep(hw-aa,hw+aa,entryCurve));
 if(width<.01)discard;
 float center=99.;
 if(trunk>.1)center=along;
 if((x>=0.&&x<lane)||feed)center=min(center,fromCross);
 if(abs(x)<r&&fromCross<r)center=min(center,exitCurve);
 if(span&&x<lane&&along<r&&fromCross<r)center=min(center,entryCurve);
 if(abs(x)<r&&fromCross<r)center=exitCurve;
 if(!feed&&x<0.)center=99.;
 float border=min(abs(along-hw),abs(along-hw+.41));
 if(x<lane&&fromCross<r+hw||full>.2)border=99.;
 if(trunk<.2&&full<.1)border=min(abs(fromCross-hw),abs(fromCross-hw+.41));
 aa=max(aa,min(.37,.32*max(fwidth(st.x),fwidth(st.y))));
 float guide=1.-smoothstep(.082-aa,.103+aa,center);
 float paint=max(guide,1.-smoothstep(.048-aa,.085+aa,border));
 float red=0.,white=0.,signBlack=0.;
 if(full>.01){
   float bay=mod(apronY-.22*dock.z,dock.z)-.5*dock.z;
   float stand=abs(bay);
   float head=apronX-dock.y*.64;
   if(apronY>dock.z*.22&&apronY<4.22*dock.z){
     float curve=apronCurve(vec2(apronX-5.,bay),dock.z*.33);
     float taxiLine=abs(bay);
     if(apronX<5.)taxiLine=99.;
     else if(apronX<5.+dock.z*.33&&abs(bay)<dock.z*.33)taxiLine=curve;
     if(head<0.)paint=max(paint,1.-smoothstep(.095-aa,.132+aa,taxiLine));
     paint=max(paint,rect(vec2(head,stand),vec2(.145,2.15),aa));
     paint=max(paint,rect(vec2(head+3.15,stand),vec2(.1,1.4),aa));
     red=rect(vec2(stand-dock.z*.425,head+.06*dock.y),vec2(.152,dock.y*.336),aa);
     red=max(red,rect(vec2(stand,apronX-.916*dock.y),vec2(.425*dock.z,.12),aa));
     white=rect(vec2(stand-dock.z*.392,head+.06*dock.y),vec2(.07,dock.y*.336),aa);
     // Two identifiers in opposite directions. Mip filtering on the same
     // terrain triangles as the paint keeps the labels steady at grazing angles.
     float station=floor(apronY/dock.z-.22);
     vec2 uv=vec2(bay,apronX-.305*dock.y)/vec2(5.1,3.15);
     if(apronX<5.)uv=-vec2(bay,apronX-2.34)/vec2(4.53,2.47);
     if(max(abs(uv.x),abs(uv.y))<.5) {
       vec2 glyph=vec2((mod(station,2.)+.5+uv.x)*.5,
         ((zurich?0.:2.)+floor(station*.5)+.5-uv.y)*.25);
       vec4 ink=texture(standBoards,glyph);
       paint=mix(paint,ink.r,ink.a);
       signBlack=ink.a*(1.-ink.r);
     }
     float crosswalk=rect(vec2(bay+dock.z*.345,apronX-dock.y*.791),vec2(1.02,dock.y*.152),aa);
     white=max(white,crosswalk*rect(vec2(abs(mod(apronX,1.12)-.56),0.),vec2(.266,1.),aa));
     float gap=apronX-.629*dock.y;
     float hatched=rect(vec2(stand-.242*dock.z,gap),vec2(.057*dock.z,2.43),aa);
     float stripe=abs(mod(stand+gap,1.35)-.675);
     red=max(red,hatched*(1.-smoothstep(.094-aa,.132+aa,stripe)));
     red=max(red,hatched*step(-.157,max(abs(stand-dock.z*.242)-.057*dock.z,abs(gap)-2.44)));
   }
   paint=max(paint,1.-smoothstep(.084-aa,.113+aa,abs(apronX-5.)));
   white=max(white,rect(vec2(mod(apronY,4.)-1.,apronX-dock.y*.823),vec2(.96,.09),aa));
 }
 float holdPos=abs(x)-(dimensions.y*.5+hw+5.);
 if(abs(holdPos)<1.4&&fromCross<hw-.28){
   float bar=1.-smoothstep(.084-aa,.122+aa,abs(mod(holdPos,.52)-.26));
   paint=max(paint,bar*(holdPos>0.?1.:step(.6,mod(a,1.25))));
 }
 float rough=(hash(floor(st*28.))-.5)*(1.-smoothstep(.017,.081,aa));
 float macro=noise3(vec3(st*.192,1.6))-.5;
 vec2 panel=st/vec2(5.6,6.24);
 vec2 seam=abs(fract(panel+.5)-.5);
 float crack=(1.-smoothstep(.0,.006+.018*aa,min(seam.x,seam.y)))*.132;
 float dark=.053*(1.-smoothstep(.1,1.01,abs(center-2.3)));
 vec3 surface=mix(vec3(.326,.33,.348),vec3(.544,.553,.57),.82*full);
 surface+=.051*(hash(floor(panel))-.5)+rough*.093+macro*.117-crack-dark;
 float wear=.95-.29*smoothstep(.281,.58,rough+macro*.61);
 surface=mix(surface,vec3(.99,.707,.033),paint*wear);
 surface=mix(surface,vec3(.87,.171,.096),red*wear);
 surface=mix(surface,vec3(.93,.937,.89),white*wear);
 surface=mix(surface,vec3(.051,.049,.046),signBlack*wear);
 if(full>.1 && dist<1450.) {
   vec2 slope=vec2(dot(sun.xz,strip.zw),dot(sun.xz,vec2(strip.w,-strip.z)))/max(.22,sun.y);
   vec2 local=vec2(apronY-dock.z*.72,apronX+dock.x-(zurich?369.4:122.5));
   float shade=terminalProjection(local-vec2(0.,10.),slope,vec2(zurich?55.:49.,10.),zurich?11.:9.,.39+aa);
   vec2 tower=zurich?vec2(68.,20.):vec2(19.5,7.);
   shade=max(shade,terminalProjection(local-tower,slope,vec2(zurich?4.3:2.43),zurich?33.:11.,.55+aa));
   for(int j=0;j<2;j++){
     if(j==0&&jetParked<.5)continue;
     vec2 q=vec2(apronY-dock.z*(j==0?1.72:3.72),apronX-.54*dock.y);
     vec2 rj=j==0?vec2(4.7,6.1):vec2(3.2,4.3);
     surface*=1.-.4*exp(-dot(q/rj,q/rj)*1.33);
     float h=j==0?1.58:1.18;
     float radius=j==0?7.8:5.48;
     vec2 wing=q+slope*(j==0?.89:1.91);
     wing.y+=j==0?abs(wing.x)*.245:.34;
     float skin=rect(q+slope*h,vec2(j==0?.87:.59,j==0?7.29:3.95),.32+aa);
     float airfoil=rect(wing,vec2(radius,(j==0?1.51:.89)-abs(wing.x)*.109),.225+aa);
     shade=max(shade,max(skin,airfoil));
   }
   surface*=1.-shade*.51*(1.-dusk)*(1.-.83*shadow)*(1.-smoothstep(940.,1450.,dist));
   surface+=vec3(1.,.65,.34)*.19*dusk*exp(-max(0.,-local.y-2.)*.213)*(1.-smoothstep(11.,19.,abs(local.x)));
 }
 float wet=rain*smoothstep(-.54,.55,.21+macro+rough*.081);
 surface*=light*mix(vec3(.96,1.,1.04),sunTint(),.55)*(1.-shadow*.22)*(1.-wet*.32);
 if(environmentPower>.5){
   vec3 slab=normalize(vec3(.1*rough,1.,.14*macro));
   surface=sqrt(surface*surface+(1.-shadow)*sunGloss(slab,rd,mix(.6,.18,wet),1.-.7*rain));
 }
 surface=mix(surface,environmentPower>.5?mirrored(reflect(rd,vec3(0.,1.,0.)),.13):airColor(reflect(rd,vec3(0.,1.,0.))),wet*(.076+.32*pow(1.-abs(rd.y),4.)));
 float alongPole=abs(mod(apronY+.95*dock.z,dock.z*2.1)-1.05*dock.z);
 float pool=length(vec2(alongPole,apronX-.744*dock.y));
 surface+=vec3(1.,.893,.698)*dusk*exp(-pool/(dock.w*1.49))*.36*full;
 float green=abs(mod(a-exits.x+(zurich?14.:10.),zurich?28.:20.)-(zurich?14.:10.));
 surface+=vec3(.019,.439,.155)*dusk*exp(-length(vec2(green,along))*.51);
 if(abs(holdPos)<5. && fromCross<hw&&runwayBusy>.5){
   vec2 lamp=vec2(abs(mod(fromCross+1.5,3.)-1.5),holdPos*.52);
   surface+=vec3(.88,.035,.015)*exp(-length(lamp)*2.8)*(.12+dusk+rain*.43);
 }
 float outside=smoothstep(-.38,.25,edge);
 float mask=max(outside,paint*step(abs(x),r)*step(fromCross,r));
 return vec4(atmosphere(planeLighting(surface,p),p-eye),width*mask*(1.-smoothstep(3000.,5700.,dist)));
}
`
