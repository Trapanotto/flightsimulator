import { landscapeGLSL } from '../engine/landlight.js'
import { program } from '../engine/gl.js'
import { viewGLSL } from '../engine/sky.js'
import { partitionForest, drawStands } from './forest-batches.js'
import { snowGLSL } from '../engine/snow-cover.js'

// Both LODs share exactly the same closed crown. Top-down views see the
// whorls near its tip as well as the sides. Branches and trunks can recede
// continuously before their indices are omitted at the tile boundary.
const sides = 5
const tip = 5 * sides
const sprays = 26
const saplings = 5
const rootStart = tip + 1 + (sprays + saplings) * 6
const indices = []
function quad(a, b, c, d) {
  indices.push(a, b, c, b, d, c)
}
function ring(first) {
  for (let i = 0; i < sides; i++) {
    const a = first + i
    const b = first + ((i + 1) % sides)
    quad(a, b, a + sides, b + sides)
  }
}
ring(sides)
ring(2 * sides)
ring(3 * sides)
for (let i = 0; i < sides; i++) indices.push(4 * sides + i, 4 * sides + ((i + 1) % sides), tip)
const farCount = indices.length
ring(0)
for (let j = 0; j < sprays + saplings; j++) {
  const a = tip + 1 + j * 6
  quad(a, a + 1, a + 3, a + 4)
  quad(a + 1, a + 2, a + 4, a + 5)
}
for (let j = 0; j < 5; j++) {
  const a = rootStart + j * 5
  indices.push(a, a + 1, a + 3, a + 3, a + 1, a + 4, a, a + 3, a + 2, a + 2, a + 3, a + 4)
}
const elements = new Uint8Array(indices)
const meshes = new WeakMap()

const vert =
  viewGLSL +
  `
layout(location=0) in vec4 tree;
uniform vec2 viewport;
uniform float detailRange;
out vec3 p,localPos,tint,normal;
out vec2 branch;
out float layer;
flat out float pine,pixels,detail,spray,larch,shrub;

vec3 seeds(vec2 v){
  vec3 a=fract(v.xyx*vec3(.1031,.11369,.13787));
  a+=dot(a,a.yzx+19.19);
  return fract((a.xxy+a.yzz)*a.zyx);
}
const float heights[6]=float[6](-.05,.235,.32,.56,.81,1.);
const float broad[6]=float[6](.018,.012,.152,.269,.214,0.);
const float fir[6]=float[6](.016,.01,.195,.151,.077,0.);
void main(){
  vec3 offset=tree.xyz-eye;
  float distanceToTree=length(offset);
  pixels=tree.w*viewport.y/(2.*lens.y*max(1.,distanceToTree));
  detail=1.-smoothstep(.52*detailRange,.96*detailRange,distanceToTree);
  if(pixels<=1.35||(gl_VertexID>${tip}&&detail<=0.)){
    gl_Position=vec4(2.,2.,2.,1.);
    return;
  }
  vec3 key=seeds(tree.xz);
  // Nearby stands share their palette. Increase the conifer fraction with
  // altitude while retaining gaps of lighter deciduous foliage.
  float stand=.5+.26*sin(dot(tree.xz,vec2(.017,.009)))+.22*sin(dot(tree.xz,vec2(-.026,.035)));
  pine=step(.65-.52*smoothstep(570.,1600.,tree.y)+.31*(stand-.5),key.x);
  float variety=fract(key.z*9.37+key.x*2.73);
  // Slender poplars in valley stands, more open, golden-green larches
  // above the montane zone. All silhouettes share the same LOD shell.
  float poplar=(1.-pine)*step(.74+.19*stand,variety)*(1.-smoothstep(730.,1320.,tree.y));
  larch=pine*step(.84-.37*stand,variety)*smoothstep(910.,1680.,tree.y);
  float width=(.81+.46*key.z)*(1.-.49*poplar-.15*larch);
  float spin=key.y*6.2831853;
  float base=(key.y-.5)*.184+.045*larch;
  float radius,angle,facing;
  vec2 xz;
  branch=vec2(0.);
  int id=gl_VertexID;
  spray=step(float(${tip + 1}),float(id));
  shrub=step(float(${tip + 1 + 6 * sprays}),float(id));
  bool root=id>=${rootStart};
  if(root){
    // Taper the buttress below the terrain. No freestanding horizontal
    // root cards are visible when a trunk is rooted on a steep slope.
    shrub=0.;
    spray=0.;
    int part=(id-${rootStart})%5;
    float j=float((id-${rootStart})/5);
    float seed=fract(j*.381966+key.z);
    float emerge=1.-smoothstep(39.,108.,distanceToTree);
    angle=spin+j*1.256637+seed*.51;
    vec2 outward=vec2(cos(angle),sin(angle));
    vec2 side=vec2(outward.y,-outward.x);
    float along=part==0?.009:part==3?.042:part==4?.109:.014;
    float widthAt=part==1?-.018:part==2?.018:.002;
    layer=(part==0?.147:part==3?.017:part==4?-.073:-.024)*emerge;
    xz=emerge*(outward*along*(.76+.45*seed)+side*widthAt);
    facing=part==3?1.23:.18;
  }else if(id<=${tip}){
    int k=id/${sides};
    float i=float(id%${sides});
    float v=fract(key.y*12.7+float(k)*.382+i*.618+key.z*i)-.5;
    layer=heights[k]+(k>0&&k<5?base+.079*v:0.);
    angle=spin+i*6.2831853/float(${sides})+.37*float(k);
    radius=mix(broad[k],fir[k],pine)*width*(1.+v*.33);
    if(k<2)radius*=detail;
    else radius*=1.-detail*(.19+.066*pine+.081*larch);
    xz=vec2(cos(angle),sin(angle))*radius;
    facing=k==5?1.:k<2?0.:(layer-.51)*2.7+.31*pine;
  }else{
    int card=(id-${tip + 1})/6;
    float j=float(card);
    int vertex=(id-${tip + 1})%6;
    vec2 uv=vec2(float(vertex%3)*.5,float(vertex/3));
    float seed=fract(j*.618034+key.z);
    angle=spin+j*2.39996;
    float h=mix(.358,.318,pine)+mix(.537,.637,pine)*j/float(${sprays})+base*.56;
    float reach=width*mix(.259-1.02*(h-.61)*(h-.61),.26*(1.025-h),pine);
    float span=mix(.222,.294*(1.12-h),pine)*(.69+.61*seed)*(1.-.34*poplar);
    // Folded, drooping fans on spruce. Tilt rounded hardwood clumps
    // out along the crown so their upper faces are visible from above.
    vec2 radial=vec2(cos(angle),sin(angle));
    branch=uv*2.-1.;
    float fold=abs(branch.x);
    if(shrub>.5){
      // Low whortleberry and young growth at sheltered roots. Shrink
      // the entire fan below its own silhouette before the LOD change.
      float bush=detail*step(.39,key.y)*(.73+.52*key.x);
      radius=bush*(.069+.051*seed+.029*uv.y);
      layer=bush*(.117*uv.y*(.48+.55*seed)-.035*fold-.014);
      span=.123*bush;
      facing=.08+.89*uv.y;
    }else if(pine>.5){
      radius=reach*(.41+uv.y*.95)*detail;
      layer=h+detail*span*((-.28+.36*(seed-.5)+.52*larch)*(uv.y-.47)+.167-.48*fold);
      facing=.68+.38*uv.y-.87*fold;
    }else{
      radius=detail*reach*(1.165-.29*fold+branch.y*((.63-h)*1.57+.41*(seed-.5)));
      layer=h+detail*span*(.691*branch.y+.36*(seed-.5)-.185*fold);
      facing=(h-.46)*2.84+branch.y*.81;
      angle+=branch.x*.72;
    }
    xz=radial*radius+vec2(radial.y,-radial.x)*detail*span*branch.x*mix(.61,.69,uv.y);
  }
  xz+=vec2(key.z-.5,key.x-.5)*layer*layer*.112;
  // Sample leaf textures in the unbent branch frame, not sliding through
  // a volume in world space when the wind moves the top of the tree.
  localPos=tree.w*vec3(xz.x,layer,xz.y)+key*49.;
  p=offset+tree.w*vec3(xz.x,layer,xz.y);
  float gust=sin(time*1.35+tree.x*.071+tree.z*.093)+.54*sin(time*2.7+spin);
  p.xz+=windAxis*gust*min(29.,windSpeed)*.00146*tree.w*layer*layer*detail;
  p.y-=dot(p.xz,p.xz)/12742000.;
  gl_Position=project(p,1.,99000.);
  normal=id==${tip}?vec3(0.,1.,0.):normalize(vec3(cos(angle),facing,sin(angle)));
  float grove=stand*.63+key.z*.37;
  vec3 hardwood=mix(vec3(.122,.192,.112),vec3(.287,.334,.139),grove);
  vec3 needle=mix(vec3(.075,.139,.124),vec3(.129,.205,.119),grove);
  needle=mix(needle,vec3(.192,.262,.11)*(.84+.44*grove),larch);
  vec3 leaves=mix(hardwood,needle,pine)*(.86+.26*key.y);
  leaves=mix(leaves,vec3(.194,.254,.101)*(.74+.46*grove),shrub);
  leaves*=mix(.938,1.11,fract(key.x*13.68+floor(float(id-${tip + 1})/6.)*.62)*spray);
  tint=mix(vec3(.241,.191,.151),leaves,root?0.:step(float(2*${sides}),float(id)));
}`
const frag =
  viewGLSL +
  snowGLSL +
  landscapeGLSL +
  `
in vec3 p,localPos,tint,normal;
in vec2 branch;
in float layer;
flat in float pine,pixels,detail,spray,larch,shrub;
uniform float incident,reveal,urbanRange;
out vec4 frag;
void main(){
  float dist=length(p);
  if(incident>.5&&dist<11.)discard;
  // Projected height controls the handoff to the underlying orthophoto.
  // Avoid sparse, bright subpixel dots even directly below the camera.
  float resolved=smoothstep(1.35,10.,pixels);
  float alpha=reveal*resolved*(1.-smoothstep(.56*urbanRange,urbanRange,length(p.xz)));
  if(alpha<.006)discard;
  vec3 point=p+eye;
  vec3 n=normalize(normal);
  float scatter=0.;
  float occlusion=.57+.41*smoothstep(.24,.94,layer);
  if(layer>.26||spray>.5){
    float visible=smoothstep(9.,56.,pixels);
    float fine=smoothstep(72.,235.,pixels);
    // Fade cutouts with their projected size. The distant shell always
    // stays continuous so the canopy neither sparkles nor turns hollow.
    if(visible>.001){
      vec3 q=localPos;
      float clump=noise3(q*vec3(.72,1.17,.72));
      float leaf=noise3(q*vec3(2.36,3.84,2.36));
      float twigs=fine>.001?noise3(q*vec3(11.5,17.8,11.5)):.5;
      float whorl=fract(layer*8.4+.43*clump+.23*leaf);
      float tier=pine*(1.-smoothstep(.086,.341,whorl));
      float density=.39*clump+.33*leaf+.28*twigs-.077*tier;
      float fringe=smoothstep(.29,1.04,dot(branch,branch)+.47*(clump-.5));
      float edge=1.-smoothstep(.11,.79,abs(dot(p/dist,n)));
      float side=1.-smoothstep(.19,.78,abs(dot(normalize(p.xz+vec2(.001)),normalize(n.xz+vec2(.001)))));
      edge=max(edge,side*(1.-smoothstep(.24,.75,abs(p.y)/dist)));
      float threshold=.19+.122*fine+.356*fringe+mix(.249,.169,spray)*edge;
      threshold+=.046*larch+.056*shrub;
      if(shrub>.5){
        float fruit=noise3(q*vec3(3.9,4.8,3.9));
        threshold+=.23*(.473-fruit);
        n=normalize(n+.34*vec3(twigs-.5,fruit-.5,leaf-.5));
      }
      alpha*=mix(1.,smoothstep(threshold-.067,threshold+.052,density),visible);
      if(alpha<.012)discard;
      occlusion*=1.+visible*((density-.46)*1.63-.19*tier+.127*spray);
      scatter=visible*(.15+.38*fine)*(.65+twigs)*(1.+.5*larch);
    }
  }else{
    float bark=detail>.01?noise3(localPos*vec3(22.,1.86,22.)):.5;
    occlusion*=.65+.7*bark;
    if(dist<86.){
      float groove=noise3(localPos*vec3(42.,3.1,42.)+.57*bark);
      float barkScale=1.-smoothstep(34.,86.,dist);
      occlusion*=1.+barkScale*((groove-.5)*.72-.28*(1.-smoothstep(.064,.149,abs(bark-.36))));
      n=normalize(n+barkScale*vec3(.3*(bark-.5),.144,.34*(groove-.5)));
    }
  }
  // Match the orthophoto's mountain shadow, blue skylight and warm sun.
  // Diffuse transmission through leaves is small below a shaded ridge.
  float shadow=landShadow(point,vec3(0.,1.,0.));
  float sunlight=(1.-shadow)*(1.-cloudShade(point));
  float exposure=max(0.,dot(n,sun)*.76+.24);
  // Enhanced backlit subsurface translucency through foliage crowns.
  float viewSun=max(0.,dot(p/max(.1,dist),sun));
  float rim=pow(viewSun,4.2)*scatter+.16*pow(viewSun,6.)*(1.-pine*.35)*smoothstep(.25,.95,layer);
  vec3 sky=mix(vec3(.57,.67,.796),vec3(.534,.601,.77),warmth);
  vec3 sunLeaf=sunTint()*vec3(.69,.60,.44)*exposure+mix(vec3(.62,.72,.28),vec3(.96,.74,.32),warmth)*rim;
  vec3 diffuse=sky*(.80+.20*n.y)+sunLeaf*sunlight*(1.-.74*rain);
  vec3 col=(tint*diffuse*occlusion+vec3(.012,.024,.044))*light;
  float settling=settledSnow(point,rain);
  if(settling>.035&&(layer>.26||spray>.5)){
    float patches=noise3(localPos*.83);
    float upward=smoothstep(-.1,.72,n.y+.28*patches+.17*layer);
    float frosted=smoothstep(.29,.82,settling*(upward+.29*patches));
    col=mix(col,vec3(.754,.801,.864)*diffuse*light*occlusion,frosted*.82);
  }
  float duskShade=warmth*(1.-rain)*smoothstep(.025,.18,sun.y)*(1.-sunlight*smoothstep(.03,.58,exposure));
  col*=mix(vec3(1.),vec3(.67,.825,1.06),duskShade);
  col+=vec3(.016,.041,.089)*duskShade;
  col*=mix(vec3(1.),vec3(.711,.93,1.58),night);
  frag=vec4(atmosphere(col,p),alpha);
}`
export const forestShader = (gl) => program(gl, vert, frag)
export function vegetation(gl, instances) {
  const { points, groups } = partitionForest(instances)
  const vao = gl.createVertexArray(),
    buf = gl.createBuffer(),
    count = instances.length / 4
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, buf)
  gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0)
  gl.vertexAttribDivisor(0, 1)
  let shared = meshes.get(gl)
  if (!shared) {
    shared = { buffer: gl.createBuffer(), users: 0 }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, shared.buffer)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, elements, gl.STATIC_DRAW)
    meshes.set(gl, shared)
  } else gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, shared.buffer)
  shared.users++
  gl.bindVertexArray(null)
  let offset = 0
  const position = (first) => {
    if (first === offset) return
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 16 * first)
    offset = first
  }
  const span = (first, n, far) => {
    position(first)
    gl.drawElementsInstanced(gl.TRIANGLES, far ? farCount : elements.length, gl.UNSIGNED_BYTE, 0, n)
  }
  return {
    trees: true,
    count,
    cast() {
      gl.bindVertexArray(vao)
      position(0)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 18, count)
    },
    draw(far, cam, range, detailRange) {
      gl.bindVertexArray(vao)
      if (groups && cam) drawStands(groups, cam, range, detailRange, span)
      else span(0, count, far)
    },
    dispose() {
      gl.deleteBuffer(buf)
      gl.deleteVertexArray(vao)
      if (!--shared.users) {
        gl.deleteBuffer(shared.buffer)
        meshes.delete(gl)
      }
    },
  }
}
