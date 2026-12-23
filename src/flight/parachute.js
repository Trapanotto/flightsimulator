import { mesh, program } from '../engine/gl.js'
import { skyFillGLSL } from '../engine/environment.js'
import { materialsGLSL } from '../engine/materials.js'
import { basis, cameraMatrix, modelMatrix, sub } from '../engine/math.js'

// One static parameter mesh. The fabric and every suspension point use the
// same deformed surface in the vertex shader, including during deployment.
function rig(gl) {
  const data = [],
    indices = []
  function grid(nx, ny, point) {
    const start = data.length / 8
    for (let j = 0; j <= ny; j++)
      for (let i = 0; i <= nx; i++) {
        data.push(...point(i / nx, j / ny))
        if (i && j) {
          const n = start + j * (nx + 1) + i
          indices.push(n - nx - 2, n - nx - 1, n, n - nx - 2, n, n - 1)
        }
      }
  }
  // Nine cells with a non-load-bearing centre rib in each. A finer mesh
  // wraps the leading edge, leaving the two lips of each air inlet apart.
  const chord = (v) => (1 - Math.cos(Math.PI * v)) * 0.5
  for (const skin of [-1, 1]) grid(144, 26, (u, v) => [2 * u - 1, chord(v), skin, 0, 0, 0, 0, 0])
  for (let i = 0; i <= 18; i++) grid(26, 2, (u, v) => [(i - 9) / 9, chord(u), 2 * v - 1, 1, 0, 0, 0, 0])
  grid(10, 6, (u, v) => [2 * u - 1, 2 * v - 1, 0, 2, 0, 0, 0, 0])
  // Inflatable pilot chute and its bridle, mounted on the centre top skin.
  grid(32, 10, (u, v) => [u, v, 0, 6, 0, 0, 0, 0])
  grid(1, 1, (u, v) => [0, 0, 0, 7, 0, 0, u, 2 * v - 1])
  // A/B lines share a lower cascade, as do C/D. The steering lines run
  // separately from the toggles through the rear risers to the trailing edge.
  for (const side of [-1, 1]) {
    for (const group of [-1, 1, 2]) {
      function line(span, t, start, end, kind = 3) {
        grid(1, 1, (u, v) => [side * span, t, group, kind, start, end, u, 2 * v - 1])
      }
      line(1, 0, 0, 1, group === 2 ? 5 : 4)
      line(1, 0, 1, 2)
      if (group === 2) {
        line(0.72, 1, 2, 3)
        for (const rib of [4, 5, 6, 7, 8, 9]) line(0.72, rib / 9, 3, 4)
      } else {
        for (const rib of [1, 3, 5, 7, 9]) {
          line(rib / 9, 0, 2, 3)
          for (const t of group < 0 ? [0.11, 0.32] : [0.56, 0.785]) line(rib / 9, t, 3, 4)
        }
      }
    }
  }
  return mesh(gl, new Float32Array(data), new Uint16Array(indices), [4, 4])
}

const vertex = `
layout(location=0) in vec4 param;
layout(location=1) in vec4 segment;
uniform mat3 view, rotation;
uniform vec3 offset, leftShoulder, rightShoulder, leftHand, rightHand;
uniform vec2 lens;
uniform float fill, bank, clock, pixel;
out vec3 P,N,uv;
flat out float part;
const float pi=3.14159265;
float reach,spread,pressure;
vec3 axis, aft;

vec3 wing(float x,float t,float skin){
  float q=x*x;
  float arc=.78*x;
  float rib=9.*x;
  float puff=abs(sin(pi*rib));
  float opened=smoothstep(.28+.20*q,.82+.16*q,fill);
  float chord=2.72*(1.-.23*q);
  float bulge=sqrt(max(.0,t*(1.-t)));
  float edge=1.-t;
  float foil=.105*edge+.211*sqrt(max(.0,t))*edge+.092*bulge;
  float chamber=(foil+puff*(.046*edge+.054*bulge))*skin;
  float z=(t-.5)*chord+.19*q+.105*max(0.,-skin)*exp(-26.*t);
  float y=.19*t+.53*t*edge-.08+chamber*(.08+.92*opened);
  // A toggle pulls only the outboard portion of the trailing edge.
  float brake=smoothstep(.16,.82,abs(x))*max(0.,sign(x)*bank);
  y-=(.075+.56*brake)*smoothstep(.63,1.,t);
  z-=.14*brake*t*t;
  float crease=sin(29.*t+8.*x+clock*5.)*sin(19.*x-7.*t);
  y+=.014*crease*bulge+.018*sin(6.*x-clock*4.3)*t*t;
  float width=spread*(.82+.18*opened);
  float roll=5.06*width;
  float side=(roll+y*width)*sin(arc);
  float altitude=(.33+5.31*reach)+roll*(cos(arc)-1.)+y*cos(arc);
  // End cells unfurl from a pleated streamer as the lines reach tension.
  altitude-=q*(1.-opened)*reach*1.25;
  side+=(1.-opened)*(.054*sin(35.*x+10.*t)+.05*crease);
  z=z*(.065+.935*opened)+.09*(1.-opened)*sin(48.*x+clock*12.);
  return vec3(side,.29,.12)+axis*(altitude-.29)+aft*z;
}
vec3 slider(float side,float group){
  float height=.65*reach+3.26*(1.-smoothstep(.42,.97,fill))*reach;
  return vec3(side*(.155+.14*pressure),.39,.055)+
    axis*height+aft*(group*(.04+.107*pressure));
}
vec3 suspension(float node){
  float side=sign(param.x);
  float group=min(1.,param.z);
  bool brake=param.z>1.;
  vec3 shoulder=side<0.?leftShoulder:rightShoulder;
  if(node<.5){
    if(!brake)return shoulder;
    return mix(shoulder,side<0.?leftHand:rightHand,smoothstep(.29,.77,fill));
  }
  vec3 ring=shoulder+vec3(side*.088,0.,0.)+axis*(.12+.38*reach)+aft*(group*.091);
  if(node<1.5)return ring;
  vec3 eyelet=slider(.86*side,.78*group);
  if(node<2.5)return eyelet;
  if(node<3.5){
    vec3 goal=wing(param.x,brake?1.:(group<0.?.215:.6725),-1.);
    return mix(eyelet,goal,brake?.58:.68);
  }
  return brake?wing(side*param.y,1.,-1.):wing(param.x,param.y,-1.);
}
void main(){
  reach=smoothstep(.055,.43,fill);
  spread=.048+.952*smoothstep(.25,.92,fill);
  pressure=smoothstep(.41,.93,fill);
  float angle=1.04*(1.-smoothstep(.07,.70,fill))+.025*sin(clock*1.84);
  axis=vec3(0.,cos(angle),sin(angle));
  aft=vec3(0.,-axis.z,axis.y);
  uv=param.xyz;
  part=param.w;
  N=vec3(0.);
  if(part<1.5){
    vec3 p=wing(param.x,param.y,param.z);
    if(part<.5){
      vec3 dx=wing(param.x+.002,param.y,param.z)-wing(param.x-.002,param.y,param.z);
      vec3 dt=wing(param.x,min(1.,param.y+.003),param.z)-wing(param.x,max(0.,param.y-.003),param.z);
      N=rotation*normalize(cross(dx,dt));
    }
    P=offset+rotation*p;
  }else if(part<2.5){
    vec3 p=slider(param.x,param.y)+axis*(.051*(1.-param.x*param.x)*(1.-param.y*param.y));
    P=offset+rotation*p;
  }else if(part>5.5){
    // The pilot chute leads the bag to line stretch, then loses pressure
    // and trails behind the wing instead of hovering over a full canopy.
    float travel=smoothstep(.0,.18,fill);
    float collapse=smoothstep(.4,.76,fill);
    float turn=.42*(1.-reach)+collapse*(.13+.051*sin(clock*3.3)-.34*bank);
    float sink=.226+.035*sin(clock*5.6);
    vec3 flow=normalize(axis*(1.-(1.+sink)*collapse)+aft*collapse+vec3(turn,0.,0.));
    vec3 top=wing(0.,.49,1.);
    vec3 tether=top+flow*travel*(1.08+.38*collapse);
    if(part<6.5){
      float a=param.x*2.*pi;
      vec3 r=normalize(cross(flow,axis-aft));
      vec3 radial=r*cos(a)+cross(r,flow)*sin(a);
      float width=travel*(.322-.295*collapse);
      float pleat=.94+.06*abs(sin(a*4.));
      vec3 p=tether+flow*travel*(.236+.305*collapse)*param.y;
      p+=radial*width*pleat*sin(pi*pow(param.y,1.6));
      P=offset+rotation*p;
    }else{
      P=offset+rotation*mix(top,tether,segment.z);
      vec3 side=cross(P,rotation*flow);
      side*=inversesqrt(max(1.e-12,dot(side,side)));
      P+=side*segment.w*max(.006,pixel*length(P)*.4);
    }
  }else{
    vec3 a=rotation*suspension(segment.x)+offset;
    vec3 b=rotation*suspension(segment.y)+offset;
    vec3 d=b-a;
    P=mix(a,b,segment.z);
    vec3 side=cross(P,d);
    side*=inversesqrt(max(1.e-12,dot(side,side)));
    float radius=part>3.5&&part<4.5?.017:part>4.5?.004:.0028;
    // Subpixel lines retain partial coverage on a normal MSAA framebuffer.
    P+=side*segment.w*max(radius,pixel*length(P)*.31);
    uv=vec3(segment.z,segment.w,param.z);
  }
  vec3 p=view*P;
  gl_Position=vec4(p.xy/lens,1.000175*p.z-.070006,p.z);
}`

const fragment = `
in vec3 P,N,uv;
flat in float part;
uniform vec3 sun;
uniform float light, pulse, warmth;
${skyFillGLSL}${materialsGLSL}
out vec4 frag;
const vec3 midnight=vec3(.046,.095,.172);
const vec3 scarlet=vec3(.886,.047,.088);
const vec3 pearl=vec3(.952,.946,.895);
const vec3 copper=vec3(1.,.405,.095);
float band(float d,float width){
  float pixel=max(.0001,.58*fwidth(d));
  return 1.-smoothstep(width-pixel,width+pixel,abs(d));
}
void main(){
  vec3 eye=normalize(P);
  float s=abs(uv.x), t=uv.y;
  vec3 dye;
  if(part>6.5){
    frag=vec4(midnight*light,1.);
    return;
  }
  if(part>2.5&&part<5.5){
    float u=uv.x,v=abs(uv.y);
    dye=mix(vec3(.31,.344,.40),vec3(.86,.831,.75),.7+.28*dot(eye,sun));
    if(uv.z>1.)dye=vec3(.99,.58,.21);
    if(part>3.5&&part<4.5){
      dye=mix(midnight,vec3(.145,.168,.19),.5+.5*sin(v*11.));
      dye=mix(dye,copper,.63*band(v-.72,.08));
      float buckle=max(band(u-.154,.044),band(u-.952,.036));
      dye=mix(dye,mix(vec3(.29,.34,.41),pearl,.57+.4*cos(63.*u)),buckle);
    }
    if(part>4.5)dye=mix(copper,vec3(1.,.83,.28),band(uv.x,.19));
    frag=vec4(dye*(.21+.79*light+.34*pulse),1.);
    return;
  }
  vec3 n=part<.5?normalize(N):normalize(cross(dFdx(P),dFdy(P)));
  if(dot(eye,n)>0.)n=-n;
  float occlusion=1.;
  if(part>5.5){
    dye=mix(pearl,scarlet,band(fract(uv.x*8.+.5)-.5,.049));
    if(t<.59){
      if(abs(sin(25.133*uv.x))>.18&&fract(t*24.)>.18)discard;
      dye=midnight;
    }
  }else if(part<.5){
    // Racing panels follow the curved chord. The cross uses local metres
    // so its arms keep equal proportions over the central cell.
    float stripe=s-.205*t*t+.105*t;
    dye=mix(scarlet,vec3(.985,.16,.082),smoothstep(.04,.59,s)*.8);
    dye=mix(dye,midnight,smoothstep(.574,.58,stripe));
    dye=mix(dye,pearl,band(stripe-.541,.029));
    dye=mix(dye,copper,band(stripe-.478,.008));
    dye=mix(dye,scarlet,band(stripe-.78,.047));
    dye=mix(dye,copper,band(stripe-.842,.008));
    dye=mix(dye,midnight,max(band(s-1.,.018),band(t-1.,.039)));
    vec2 p=abs(vec2(uv.x*3.947,(t-.505)*2.72));
    float crest=band(max(max(p.x,p.y),min(p.x,p.y)*3.34),.342);
    dye=mix(dye,pearl,crest);
    float rib=abs(fract(9.*s+.5)-.5);
    float cable=abs(fract((9.*s+1.)*.5+.5)-.5);
    float line=min(min(abs(t-.11),abs(t-.32)),min(abs(t-.56),abs(t-.785)));
    float tab=1.-smoothstep(.0,.075,cable+line*1.6);
    if(uv.z>0.)tab=1.-smoothstep(.0,.042,length(vec2(s, .69*(t-.49))));
    float pip=band(t-.015,.009);
    float seam=band(rib,.017);
    float seamEdge=band(rib-.025,.006);
    float fold=sin(82.*t+14.*rib+sin(70.*s+8.*t))*sin(92.*s-14.*t);
    float crease=sin(29.*rib+8.*t+9.*fold*tab);
    dye*=1.+.044*fold+.039*crease+.094*seamEdge-.22*seam;
    dye=mix(dye,midnight,tab*.58);
    dye=mix(dye,pearl,pip*.51);
    occlusion=.79+.21*smoothstep(.0,.29,rib);
    occlusion*=.83+.17*smoothstep(.0,.14,t);
  }else if(part<1.5){
    dye=midnight;
    if(s<.99){
      // Crossports are cut in the interior ribs only.
      if(length(vec2((fract(t*4.)-.5)*3.4,uv.z*1.79))<.88&&t<.73)discard;
      dye=scarlet*.51;
      occlusion=.6;
    }else dye=mix(dye,copper,band(t-.42,.024));
  }else{
    dye=mix(midnight,scarlet,band(s,.78));
    float grommet=length(vec2((s-.86)*2.,abs(t)-.78));
    dye=mix(dye,pearl,band(grommet-.12,.052));
    if(grommet<.07)discard;
  }
  float diffuse=dot(n,sun);
  float transmission=max(-diffuse,0.);
  float rim=pow(1.-abs(dot(n,eye)),3.);
  float gleam=pow(max(dot(reflect(eye,n),sun),0.),19.);
  vec3 colour=dye*(.56+.11*n.y+.46*max(0.,diffuse)+.42*transmission*vec3(1.,.84,.72));
  colour+=vec3(.115,.126,.144)*rim+.115*gleam;
  if(environmentPower>.5){
    // Coated ripstop: a soft sheen, and sunlight that shines through.
    Surface s=surfaceOf(dye,n,.56,0.,1.);
    s.ao=occlusion;
    vec3 cloth=pbr(s,eye);
    vec3 through=dye*dye*sunEnergy()*vec3(1.,.84,.72)*.42*transmission;
    frag=vec4(sqrt(cloth*cloth+through*occlusion)+.4*pulse*dye,1.);
    return;
  }
  frag=vec4(colour*occlusion*(.18+.87*light+.4*pulse),1.);
}`

export class Parachute {
  constructor(gl) {
    this.gl = gl
    this.shader = program(gl, vertex, fragment)
    this.rig = null
  }
  draw(person, cam, uniforms, anchors) {
    if (person.inflation <= 0.001 || person.landed) return
    this.rig ??= rig(this.gl)
    const [leftShoulder, rightShoulder, leftHand, rightHand] = anchors
    this.shader.use({
      ...uniforms,
      view: uniforms.view ?? cameraMatrix(cam),
      rotation: modelMatrix(basis(person.heading, 0, person.bank)),
      offset: sub(person.pos, cam.pos),
      lens: [cam.aspect * cam.tan, cam.tan],
      sun: uniforms.sun,
      light: uniforms.light,
      pulse: uniforms.pulse ?? 0,
      pixel: (2 * cam.tan) / this.gl.drawingBufferHeight,
      clock: person.time,
      bank: person.bank * 2,
      fill: person.inflation,
      leftShoulder,
      rightShoulder,
      leftHand,
      rightHand,
    })
    this.rig.draw()
  }
}
