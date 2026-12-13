import { landscapeGLSL } from './landlight.js'
import { program } from './gl.js'
import { viewGLSL } from './sky.js'

// One instanced mesh per I3DM tile. The vertex shader builds a trunk and
// irregular crown from the ground point and measured height of each tree.
const vert =
  viewGLSL +
  `
layout(location=0) in vec4 tree;
out vec3 p;
out vec3 tint;
out vec2 branch;
uniform float reduced;
out float layer;
out float evergreen;
float random(vec2 key){return fract(sin(dot(key,vec2(.4368,3.072)))*43427.356);}
const int corners[6]=int[6](0,1,2,1,3,2);
const float levels[7]=float[7](0.,.246,.278,.389,.641,.865,1.);
const float broad[7]=float[7](.019,.012,.143,.225,.264,.183,.015);
const float fir[7]=float[7](.019,.012,.173,.204,.142,.079,.004);
void main(){
  int quad=gl_VertexID/6;
  int corner=corners[gl_VertexID%6];
  int sides=reduced>.5?4:7;
  int k=min(6,quad/sides+(corner>>1));
  if(reduced>.5)k=k==0?0:k==1?3:k==2?4:6;
  int i=(quad+(corner&1))%sides;
  float id=random(tree.xz);
  float pine=step(.64-smoothstep(620.,1700.,tree.y)*.53,id);
  evergreen=pine;
  float variation=random(tree.xz+vec2(float(k),float(i)));
  float angle=float(i)*6.2831853/float(sides)+float(k)*.36+id*3.1;
  float species=random(tree.zx+29.);
  float rad=mix(broad[k],fir[k],pine)*(.72+.53*variation)*(.81+.43*species);
  vec2 lateral=vec2(cos(angle),sin(angle));
  branch=vec2(float(i),float(k));
  layer=levels[k]+(variation-.5)*.092;
  if(k>1&&k<6)layer+=.105*(species-.5);
  // Outer clusters interrupt the silhouette of the inner canopy. Each clump
  // uses a short radial plane, with the same wind field as the main branches.
  if(reduced<.5&&quad>=42){
    float j=float(quad-42);
    float rng=random(tree.xz+j*.17);
    float side=float(corner&1)-.5;
    float root=fract(j*.618034+id);
    float y=mix(.32,.88,root);
    float a=j*2.39996+id*7.;
    vec2 axis=vec2(cos(a),sin(a));
    float r=mix(.236-.376*pow(abs(y-.63),1.46),.268*(1.02-y),pine);
    float span=mix(.255,.218,pine)*(.63+.76*rng);
    layer=y+(float(corner>>1)-.43)*span;
    vec2 pos=axis*r*(.81+.36*species)+vec2(axis.y,-axis.x)*side*span;
    rad=length(pos);
    lateral=pos/max(.001,rad);
    branch=vec2(side+.5,float(corner>>1));
    k=4;
  }
  p=tree.xyz+tree.w*vec3(lateral.x*rad,layer,lateral.y*rad)-eye;
  float breeze=sin(time*1.35+tree.x*.071+tree.z*.093)+.54*sin(time*2.7+id*18.);
  p.xz+=vec2(1.,.35)*breeze*windSpeed*.00156*tree.w*layer*layer;
  p.y-=dot(p.xz,p.xz)/12742000.;
  gl_Position=project(p,1.,99000.);
  vec3 deciduous=mix(vec3(.105,.216,.119),vec3(.293,.368,.137),species);
  vec3 green=mix(deciduous,mix(vec3(.069,.142,.102),vec3(.141,.245,.182),species),pine);
  vec3 n=normalize(vec3(lateral.x,layer*2.-.9,lateral.y));
  tint=mix(vec3(.165,.111,.067),green,step(2.,float(k)))*(.68+variation*.43+id*.14)
        *(.54+layer*.412+max(0.,dot(n,sun))*.57)*light;
}`
const frag =
  viewGLSL +
  landscapeGLSL +
  `
in vec3 p,tint;
in float layer;
in float evergreen;
in vec2 branch;
uniform float incident,reveal,urbanRange;
out vec4 frag;
void main(){
  vec3 point=p+eye;
  float alpha=reveal*(1.-smoothstep(.64*urbanRange,urbanRange,length(p.xz)));
  if(alpha<=.003)discard;
  float dist=length(p);
  float close=1.-smoothstep(95.,590.,dist);
  if(incident>.5 && dist<11.)discard;
  float leaves=noise3(point*1.67);
  float fine=close>0.?noise3(point*7.69)+.47*noise3(point*23.3):.75;
  if(layer>.265){
    float group=noise3(point*vec3(.814,1.413,.94));
    float edge=abs(fract(branch.y)-.5);
    float tier=fract(layer*6.8+.22*group+.106*leaves);
    float needles=evergreen*close*(1.-smoothstep(.04,.237,tier));
    float density=.5*leaves+.33*group+.23*fine-.12*edge-.206*needles;
    if(close>.1){
      float twigs=noise3(point*vec3(3.76,6.64,3.76));
      density+=(twigs-.5)*.213*close;
    }
    float mask=0.;
    if(branch.x<=1.&&branch.y<=1.)mask=.63*smoothstep(.25,.615,length(branch-.5));
    if(density<.413+.179*close+mask)discard;
    vec3 col=tint*mix(.47,1.46,density)*(.6+.52*fine)*(1.-.22*needles);
    col+=vec3(.145,.132,.054)*smoothstep(.81,1.17,fine)*layer*close*light;
    float back=pow(max(0.,dot(normalize(p),sun)),5.);
    float coverShade=landShadow(point,vec3(0.,1.,0.));
    col*=1.-coverShade*.36;
    col+=tint*vec3(.78,.874,.246)*back*fine*layer*(1.-coverShade);
    frag=vec4(atmosphere(col,p),alpha);
  } else{
    float bark=noise3(point*vec3(24.,2.,24.));
    frag=vec4(atmosphere(tint*(.56+.78*bark),p),alpha);
  }
}`
export const forestShader = (gl) => program(gl, vert, frag)
export function vegetation(gl, instances) {
  const vao = gl.createVertexArray(),
    buf = gl.createBuffer(),
    count = instances.length / 4
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, instances, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0)
  gl.vertexAttribDivisor(0, 1)
  gl.bindVertexArray(null)
  return {
    trees: true,
    count,
    cast() {
      gl.bindVertexArray(vao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 18, count)
    },
    draw(far) {
      gl.bindVertexArray(vao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, far ? 6 * 3 * 4 : 6 * (6 * 7 + 12), count)
    },
    dispose() {
      gl.deleteBuffer(buf)
      gl.deleteVertexArray(vao)
    },
  }
}
