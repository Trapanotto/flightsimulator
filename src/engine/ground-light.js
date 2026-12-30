import { gearLayout } from '../aircraft/undercarriage.js'

// Local axes and contact points for soft occlusion below the landing gear.
// This is independent of the sun projection, including at dusk or in rain.
const _contactFrame = new Float32Array(4)
const _axles = new Float32Array(4)
const _contactResult = { contactFrame: _contactFrame, axles: _axles }
export function contactLight(f, dir) {
  const spec = f.spec,
    g = gearLayout(spec),
    k = spec.length * 0.1
  const delta = Math.max(0, f.pos[1] - f.ground - spec.clearance)
  const strength = f.wreck || spec.id === 'heli' ? 0 : Math.max(0, 1 - delta / 1.6) * f.gearPos
  const tail = spec.id === 'extra' || spec.id === 'bi'
  const front = spec.id === 'sail' ? 3.97 : tail ? 3.96 : spec.id === 'liner' ? -3.329 : -3.29
  _contactFrame[0] = dir.r[0]
  _contactFrame[1] = dir.r[2]
  _contactFrame[2] = k
  _contactFrame[3] = strength
  _axles[0] = g.x
  _axles[1] = g.z
  _axles[2] = front * k
  _axles[3] = g.r
  return _contactResult
}
export const groundLightGLSL = `
uniform sampler2D mask;
uniform vec3 lightX,lightY;
uniform float shadowAmount;
uniform vec3 aircraft,lamp;
uniform vec4 contactFrame,axles;
uniform float flash,fireGlow;
uniform vec4 firelight;
uniform vec4 burnOrigin;
vec3 planeLighting(vec3 color,vec3 p){
  vec3 planeDelta=aircraft-p;
  if(lamp.y<1.){
    float forward=dot(-planeDelta,lamp);
    float distanceToCone=length(planeDelta+forward*lamp);
    float ratio=distanceToCone/max(1.,forward);
    // A hot spot with soft edges that loses strength with distance. It
    // lights the surface, so rubber stays dark and the markings shine.
    float coreBeam=exp(-ratio*ratio/.0036)*(1.-smoothstep(90.,320.,forward));
    float taxiFlood=exp(-ratio*ratio/.04)*(1.-smoothstep(40.,190.,forward));
    float falloff=pow(26./max(26.,forward),1.15);
    vec3 surface=min(vec3(1.),color/max(.09,light*.82));
    float beamPower=mix(.05,1.55,night)*(1.+.4*rain)*smoothstep(1.,6.,forward);
    color+=surface*vec3(1.,.94,.82)*(coreBeam*.8+taxiFlood*.34)*falloff*beamPower;
  }
  if(shadowAmount>0.&&planeDelta.y>0.){
    vec2 suv=.5-.5*vec2(dot(planeDelta,lightX),dot(planeDelta,lightY));
    if(max(abs(suv.x-.5),abs(suv.y-.5))<.5){
      float shade=textureLod(mask,suv,2.85+(1.-shadowAmount)*4.1).r;
      color*=1.-shade*shadowAmount*(.55-.44*rain);
    }
  }
  if(flash+fireGlow>0.){
    vec3 scrape=aircraft-burnOrigin.xyz;
    vec3 fromOrigin=p-burnOrigin.xyz;
    float along=clamp(dot(fromOrigin,scrape)/max(.001,dot(scrape,scrape)),0.,1.);
    vec3 offset=fromOrigin-scrape*along;
    float size=burnOrigin.w*mix(1.,.31,smoothstep(.0,.75,along));
    if(dot(offset,offset)<size*size){
      float grain=.69*noise3(p*1.3)+.31*noise3(p*10.6);
      float charred=1.-smoothstep(.0,.91,length(offset)/size+.43*(grain-.5));
      color*=1.-charred*(.89-.28*grain);
    }
    vec3 toBall=(firelight.xyz-p)/(2.+firelight.w);
    float energy=flash/(1.+1.5*dot(toBall,toBall))+fireGlow/(1.+dot(planeDelta,planeDelta)*.095);
    color+=vec3(1.,.387,.092)*energy;
  }

  if(contactFrame.w>.01&&dot(planeDelta,planeDelta)<576.){
    vec2 q=vec2(dot(planeDelta.xz,contactFrame.xy),dot(planeDelta.xz,vec2(contactFrame.y,-contactFrame.x)));
    vec2 hub=(vec2(abs(q.x),q.y)-axles.xy)/axles.w;
    vec2 nose=(q-vec2(0.,axles.z))/axles.w;
    vec2 cabin=q/(contactFrame.z*vec2(1.44,3.76));
    float ambient=.22*exp(-dot(cabin,cabin));
    ambient+=.66*exp(-dot(hub*vec2(1.16,.8),hub))+.58*exp(-dot(nose,nose)*1.37);
    color*=1.-min(.8,ambient)*contactFrame.w;
  }
  return color;
}`
