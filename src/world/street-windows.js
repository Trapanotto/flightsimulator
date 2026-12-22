// Artistic zones, not survey boundaries. The flight can start at any local
// origin. Assign the same facade family to every vertex of one building.
const centres = [
  [8.5425, 47.37225, 550, 670], // Zürich
  [7.4498, 46.9483, 780, 245], // Bern
  [8.3068, 47.0529, 390, 255], // Luzern
  [7.589, 47.5571, 515, 635], // Basel
  [6.1483, 46.2019, 455, 330], // Genf
  [7.3596, 46.2338, 325, 345], // Sion
  [6.6345, 46.522, 375, 345], // Lausanne
  [9.3763, 47.4252, 330, 340], // St. Gallen
]
export function districtStyle(grid, x, z, height) {
  if (!grid || height > 40 || height < 3.5) return 0
  const lon = grid.lon + x / grid.east,
    lat = grid.lat - z / grid.north
  for (const [i, [cx, cy, w, h]] of centres.entries()) {
    if ((((lon - cx) * 76000) / w) ** 2 + (((lat - cy) * 111150) / h) ** 2 < 1) return i === 1 ? -2 : -1
  }
  return 0
}

// The outgoing view ray enters at a window, hits one of five room surfaces
// or an interior screen. This makes the sill, floor, shade and recess slide
// relative to each other when the camera moves. All dimensions are metres.
export const roomGLSL = `
float paneRect(vec2 p,vec2 halfSize,float pixel){
 vec2 b=abs(p)-halfSize;
 return 1.-smoothstep(-pixel,pixel,max(b.x,b.y));
}
vec3 roomLight(vec3 viewRay,vec3 normal,vec2 coord,vec2 span,float seed,float commercial,float aa){
 vec2 start=(fract(coord)-.5)*span;
 vec2 halfRoom=span*vec2(.54,.5);
 float depth=mix(2.28,4.76,seed);
 vec3 ray=vec3(dot(viewRay.xz,normalize(vec2(normal.z,-normal.x))),viewRay.y,max(.055,abs(dot(viewRay,normal))));
 vec2 edges=(halfRoom-sign(ray.xy)*start)/max(abs(ray.xy),vec2(.0001));
 float back=depth/ray.z;
 float hit=min(back,min(edges.x,edges.y));
 vec3 surface=vec3(start+ray.xy*hit,ray.z*hit);
 float pixel=max(.011,aa*max(span.x,span.y)*1.25);
 float pair=fract(seed*43.91);
 vec3 paint=mix(vec3(.61,.72,.78),vec3(1.,.881,.665),fract(seed*13.74));
 vec3 finish;
 if(hit==edges.y){
   if(ray.y<0.){
     float slat=abs(fract(surface.x*4.2)-.5);
     finish=mix(vec3(.218,.144,.092),paint*.38,commercial)*(.86+.18*slat);
     finish*=1.-.24*paneRect(surface.xz-vec2(0.,depth*.59),halfRoom*.65,pixel);
   }else{
     finish=paint*.57;
     float panel=paneRect(surface.xz-vec2(0.,depth*.6),vec2(.34,.55),pixel);
     finish+=panel*mix(.14,1.45,commercial);
   }
 }else{
   vec2 wall=hit==back?surface.xy:vec2(surface.z-depth*.5,surface.y);
   float border=halfRoom.y+wall.y;
   finish=mix(paint*.29,paint*.82,smoothstep(.18,.24,border));
   vec2 art=wall-vec2((pair-.5)*.64,.23);
   finish=mix(finish,vec3(.08,.064,.053),paneRect(art,vec2(.54,.37),pixel));
   finish=mix(finish,mix(vec3(.18,.35,.42),vec3(.652,.332,.126),pair),paneRect(art,vec2(.48,.31),pixel));
   finish*=.82+.18*smoothstep(.0,.31,halfRoom.y-abs(wall.y));
 }
 // A table, alternating screens and several pendant shapes stand in
 // front of the back wall. Truncate rays which have already hit a side.
 float front=depth*.49/ray.z;
 if(front<hit){
   vec2 uv=start+ray.xy*front;
   float desk=paneRect(uv-vec2(.0,-.75),vec2(1.,.073),pixel);
   float screen=paneRect(uv-vec2(pair-.5,-.46),vec2(.355,.234),pixel)*step(.48,pair+commercial);
   finish=mix(finish,vec3(.085,.071,.065),desk);
   finish=mix(finish,vec3(.08,.14,.24),screen);
   vec2 pendant=uv-vec2((pair-.5)*.83,.62);
   float cord=paneRect(pendant-vec2(0.,.63),vec2(.016,.52),pixel);
   float shade=paneRect(pendant,vec2(.205-pendant.y*.35,.132),pixel);
   finish=mix(finish,finish*.18,cord);
   finish+=vec3(1.46,1.21,.89)*(shade+.28*exp(-dot(pendant,pendant)*7.))*(1.-commercial);
 }
 return finish*(.61+.44*smoothstep(.1,1.1,surface.z));
}
`
