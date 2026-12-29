export async function readPacked(name) {
  const r = await fetch(import.meta.env.BASE_URL + name + '.bin')
  if (!r.ok) throw Error(name + ' ' + r.status)
  return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
}
export function townLights(gl, lazy = false) {
  const tex = gl.createTexture()
  const upload = (w, h, data) => {
    gl.activeTexture(gl.TEXTURE0 + 16)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, data)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.activeTexture(gl.TEXTURE0)
  }
  upload(4, 4, new Uint8Array(16))
  let started = false
  const load = () => {
    if (started) return
    started = true
    readPacked('settlements')
      .then((b) => {
        if (b.byteLength !== 4096 * 3072) throw Error('Lichtdaten')
        upload(4096, 3072, new Uint8Array(b))
      })
      .catch((e) => console.warn('Siedlungen', e))
  }
  if (!lazy) load()
  return load
}
// Walls receive the same evening light as the terrain around them: blue in
// the shade of a mountain, orange where the low sun still reaches them.
export const wallLightGLSL = `
vec3 wallLight(vec3 n,float direct){
 vec3 skylight=mix(vec3(.483,.51,.56),vec3(.36,.43,.58),warmth);
 vec3 beam=sunTint()*mix(vec3(.59,.577,.57),vec3(.76,.72,.69),warmth);
 vec3 sum=skylight*skyRatio(n)+beam*direct;
 // Once the valley lies in shade its walls turn as blue as its meadows.
 float shade=warmth*(1.-rain)*smoothstep(.025,.18,sun.y)*(1.-smoothstep(.02,.4,direct));
 return light*sum*mix(vec3(1.),vec3(.7,.83,.99),shade);
}
vec3 streetGlow(vec3 base,float height,float amount){
 return base*vec3(1.,.735,.45)*max(night,.15*dusk*dusk)*amount*exp(-max(0.,height)*.17);
}
float litWindows(){return max(dusk*dusk*.3,night);}`
export const townsGLSL = `
uniform sampler2D towns;
uniform vec4 geoUV;
float pinHash(vec2 p){
 vec3 a=fract(p.xyx*vec3(.11473,.14313,.0973));
 a+=dot(a,a.yzx+39.38);
 return fract((a.x+a.y)*a.z);
}
// Asphalt and paving are grey in the photograph, unlike gardens and water.
// Street lamps on tall masts light them in overlapping, warm white pools.
vec3 streetLights(vec3 p,vec3 raw,float density,float d){
 float lum=dot(raw,vec3(.3,.59,.11));
 float chroma=max(raw.r,max(raw.g,raw.b))-min(raw.r,min(raw.g,raw.b));
 float paved=(1.-smoothstep(.05,.17,chroma+.6*max(0.,raw.g-max(raw.r,raw.b))))*smoothstep(.13,.3,lum);
 vec2 cell=mat2(.89,.456,-.456,.89)*p.xz/27.;
 float pool=.34;
 vec3 tint=vec3(1.,.68,.36);
 float detail=1.-smoothstep(900.,2600.,d);
 if(detail>.001){
  vec2 base=floor(cell-.5);
  float sum=0.,heads=0.;
  for(int i=0;i<4;i++){
   vec2 id=base+vec2(float(i&1),float(i>>1));
   float a=pinHash(id),b=pinHash(id+57.);
   vec2 to=(cell-id-.5-.5*(vec2(a,b)-.5))*27.;
   float r2=dot(to,to),on=step(.16,fract(a*7.3+b));
   sum+=on*(exp(-r2/34.)+.22*exp(-r2/190.));
   heads+=on*exp(-r2/max(.5,d*d*.0000022));
  }
  pool=mix(pool,.035+.92*sum+2.6*heads*(.25+.75*paved),detail);
 }
 tint=mix(tint,vec3(1.,.8,.57),step(.66,pinHash(floor(cell/7.))));
 // Lamplit asphalt stays dark. Only paint and pale stone catch the eye.
 return tint*pool*(.2+.8*paved)*(.17+1.25*lum*lum)*density;
}
vec3 cityLights(vec3 p,vec3 n,float d,float water,vec3 raw){
 float awake=max(night,.6*dusk);
 if(awake<.01||water>.95||p.y>2980.)return vec3(0.);
 vec2 tc=p.xz*geoUV.zw+geoUV.xy;
 float settlement=textureLod(towns,tc,.13).r;
 float glow=textureLod(towns,tc,2.86).r;
 if(glow<.001&&settlement<.001)return vec3(0.);
 vec2 rot=mat2(.89,.456,-.456,.89)*p.xz;
 // Stagger points in metre-sized cells so lights stay fixed in a turn.
 vec2 cell=rot/vec2(16.6,21.8);
 vec2 block=floor(cell);
 float id=pinHash(block),seed=pinHash(block+16.);
 vec2 local=fract(cell)-.5+.61*(vec2(id,seed)-.5);
 float r=length(local);
 float lamp=smoothstep(.04,.23,settlement*.87+pinHash(block+32.)-.84);
 float radius=clamp(.035+d*.000008,.045,.19);
 float core=exp(-r*r/(radius*radius));
 float point=core*1.91+.62*exp(-r*7.15);
 vec3 tint=mix(vec3(1.,.546,.174),vec3(.761,.868,1.),smoothstep(.62,.98,id));
 vec3 lights=lamp*point*tint+vec3(.145,.078,.038)*settlement+vec3(.07,.042,.019)*glow;
 lights*=.35+.65*smoothstep(1100.,3200.,d);
 lights+=.78*streetLights(p,raw,smoothstep(.015,.2,glow),d);
 return lights*(1.-water)*awake*smoothstep(.39,.89,n.y);
}`
