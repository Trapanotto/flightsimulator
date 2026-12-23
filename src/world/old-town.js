// Landmarks anchored to measured mesh bounds, independent of camera origin.
// name, bounds centre, top, tower centre and height of the clock in scene metres.
/** @type {Array<[string, number, number, number, number, number, number]>} */
export const zurichTowers = [
  ['Grossmünster', 8.543983, 47.370103, 472.3, 8.5437621, 47.3702138, 445.1],
  ['Fraumünster', 8.541199, 47.369711, 484.8, 8.5414158, 47.3698035, 445.5],
  ['St. Peter', 8.540972, 47.371127, 478.6, 8.5409728, 47.3711269, 447.8],
  ['Predigerkirche', 8.545358, 47.373856, 496.3, 8.5450971, 47.3739196, 450.2],
]
export function towerAnchor(grid, x, z, top) {
  if (!grid || top < 460 || top > 505) return
  for (const [i, [, lng, lat, highest, cx, cz, clock]] of zurichTowers.entries()) {
    if (Math.abs(top - highest) > 5) continue
    const d = Math.hypot((lng - grid.lon) * grid.east - x, (grid.lat - lat) * grid.north - z)
    if (d < 4)
      return { kind: 4 + i, clock, x: (cx - grid.lon) * grid.east, z: (grid.lat - cz) * grid.north }
  }
}

// Engraved numerals are cached once. Hands remain independent of this mask.
export function numerals() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 768
  const c = canvas.getContext('2d')
  c.fillStyle = '#000'
  c.fillRect(0, 0, 768, 768)
  c.translate(384, 384)
  c.fillStyle = '#fff'
  c.strokeStyle = '#fff'
  c.font = 'bold 96px Georgia, serif'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  for (const [i, text] of [
    'XII',
    'I',
    'II',
    'III',
    'IV',
    'V',
    'VI',
    'VII',
    'VIII',
    'IX',
    'X',
    'XI',
  ].entries()) {
    c.save()
    c.rotate((Math.PI * i) / 6)
    c.fillText(text, 0, -283, 121)
    c.restore()
  }
  for (let i = 0; i < 60; i++) {
    c.rotate(Math.PI / 30)
    if (i % 5 === 0) c.fillRect(-4, -360, 8, 26)
    else c.fillRect(-1.6, -359, 3.2, 14)
  }
  for (const r of [122, 232, 239, 329, 362]) {
    c.beginPath()
    c.lineWidth = r === 122 ? 2 : 5
    c.arc(0, 0, r, 0, Math.PI * 2)
    c.stroke()
  }
  return canvas
}

export const landmarkMaterials = `
uniform float civilHour;
uniform highp sampler2D numerals;
float handDistance(vec2 p,float angle,float reach){
 vec2 axis=vec2(sin(angle),cos(angle));
 return length(p-axis*clamp(dot(p,axis),-.115,reach));
}
vec3 dial(vec3 stone,vec2 p, float aa, float isWhite,vec3 ambient){
 float r=length(p);
 if(r>1.12+aa)return stone;
 vec3 midnight=vec3(.048,.087,.131);
 vec3 gold=vec3(.965,.759,.311)*(.50+.52*ambient)+dusk*vec3(.29,.19,.045);
 vec3 dark=midnight*(1.+ambient);
 vec3 ink=mix(gold,dark,isWhite);
 vec3 dialColor=mix(dark,vec3(.947,.902,.78)*(.48+.52*ambient)+dusk*vec3(.28,.206,.103),isWhite);
 vec3 col=mix(dialColor,gold,smoothstep(.94-aa,.97+aa,r));
 col=mix(col,dark,smoothstep(1.015-aa,1.043+aa,r));
 float tau=6.2831853;
 float ticks=textureLod(numerals,p*vec2(.5,-.5)+.5,max(0.,log2(aa*594.))).r;
 float minute=handDistance(p,tau*fract(civilHour),.926);
 float hour=handDistance(p,tau*civilHour/12.,.609);
 float hands=1.-smoothstep(-aa,aa+.012,min(min(minute-.023,hour-.039),r-.071));
 hands=max(hands,1.-smoothstep(.025,.027+aa,abs(r-.428)+hour*.41));
 col=mix(col,ink,max(hands,ticks*(1.-smoothstep(.943,.964,r))));
 col=mix(col,gold,1.-smoothstep(.026,.039+aa,r));
 return mix(col,stone,smoothstep(1.064-aa,1.08+aa,r));
}
vec3 oldTown(vec3 n,vec3 q,float type,vec3 ambient,float d,vec4 seen){
 bool twin=type<4.5;
 bool green=type>4.5&&type<5.5;
 bool peter=type>5.5&&type<6.5;
 vec2 centre=vec2(-5.315,7.285);
 vec2 rel=q.xz;
 if(twin)rel-=dot(rel,centre)>0.?centre:-centre;
 float radial=length(rel);
 float y=q.y;
 float x=dot(rel,vec2(n.z,-n.x))/max(.02,length(n.xz));
 float aa=clamp(d*.00051,.012,.24);
 bool tower=radial<(peter?8.7:twin?6.7:5.85);
 bool cap=tower&&y>(twin?13.5:green?5.4:peter?10.7:12.6);
 bool roof=abs(n.y)>.32;
 vec3 stone=twin?vec3(.654,.624,.568):peter?vec3(.817,.769,.643):green?vec3(.751,.723,.617):vec3(.838,.798,.719);
 float grain=noise3(q*.47);
 float v=fract(y*1.86);
 float line=smoothstep(.41,.49,abs(v-.5))*max(0.,1.-aa*5.);
 float joint=abs(fract(x*.86+.5*mod(floor(y*1.86),2.))-.5);
 stone*=.84+.23*grain-.187*line-.12*smoothstep(.456,.486,joint)*max(0.,1.-aa*5.);
 if(cap||roof){
   vec3 tile=green?vec3(.215,.422,.381):twin&&cap?vec3(.233,.25,.255):cap?vec3(.239,.245,.252):mix(vec3(.408,.307,.252),seen.rgb,.92*seen.a);
   float seam=smoothstep(.427,.499,abs(fract(x*2.42)-.5));
   float metal=green||cap?1.:0.;
   return tile*(.875+.22*grain-.143*seam-.12*line)*ambient+vec3(.105,.115,.109)*metal*pow(max(0.,dot(sun,n)),9.)*light;
 }
 float ledge=1.-smoothstep(.106,.25+aa,min(abs(y-5.03),abs(y+5.07)));
 float buttress=1.-smoothstep(.091,.194+aa,abs(fract(x*.18)-.5));
 stone*=1.+.145*ledge-.121*buttress;
 if(tower&&abs(y)<5.&&type<6.5&&(!twin||dot(q.xz,centre)<0.)){
   float size=peter?4.32:green?2.66:2.87;
   return dial(stone*ambient,vec2(x,y)/size,aa/size,peter?1.:0.,ambient);
 }
 bool bell=tower && y>4.86;
 float row=bell?5.55:tower?-18.4:twin?-21.55:-28.8;
 float pitch=bell?2.41:tower?3.1:4.84;
 float cx=(fract(x/pitch+.5)-.5)*pitch;
 float u=y-row;
 float radius=bell?.785:tower?.535:1.18;
 float height=bell?3.27:tower?6.38:8.6;
 float pane=max(-u,length(vec2(cx,max(0.,u-height)))-radius);
 float edge=1.-smoothstep(.16-aa,.36+aa,pane);
 float inner=1.-smoothstep(-aa,aa,pane);
 float mullion=1.-smoothstep(.037,.09+aa,abs(cx));
 float lattice=smoothstep(.422,.485,abs(fract(u*(bell?4.7:.64))-.5));
 vec3 glass=vec3(.091,.124,.155)*(.85+.29*grain);
 glass+=dusk*(bell?.18:.87)*vec3(.807,.441,.124)*(.44+.56*grain);
 vec3 wall=mix(stone,stone*.688,edge);
 return mix(wall*ambient,glass,inner*(1.-.87*mullion)*(1.-lattice*.45));
}
`
