// Phase and wavelength live in world space. Projected pixel width suppresses
// unresolved slopes at grazing angles, where one pixel spans dozens of metres.
export const wavesGLSL = `
uniform vec2 surfaceWind;
uniform vec3 streamOrigin;
// Measure distance from the paired wakes downstream of the bridge piers.
float pierWake(vec2 p,vec2 start,vec2 span,float count){
 vec2 side=normalize(span);
 vec2 q=p-start;
 float d=dot(q,vec2(side.y,-side.x));
 float lane=dot(q,side)*count/length(span);
 float end=smoothstep(.12,.78,min(lane,count-lane));
 float y=abs(fract(lane+.5)-.5)*length(span)/count;
 float arm=y-1.35-.098*d;
 return end*exp(-abs(arm)*.86)*smoothstep(.3,6.,d)*(1.-smoothstep(12.,62.,d));
}
vec2 rainRings(vec2 p,float timeValue){
 vec2 grid=floor(p),cell=fract(p);
 vec2 noise=fract(sin(vec2(dot(grid,vec2(7.87,51.81)),dot(grid,vec2(31.03,7.47))))*13538.74);
 float age=fract(timeValue+noise.x*7.47);
 vec2 diff=cell-(.27+.46*noise);
 float d=length(diff);
 float ring=d-.232*sqrt(age);
 float shape=cos(ring*147.)*exp(-abs(ring)*38.);
 return diff/max(.018,d)*shape*(1.-smoothstep(.02,1.,age))*smoothstep(.0,.11,age);
}
vec3 lakeNormal(vec2 p,float footprint,float breeze,float waterRain,out float crest){
 vec2 down=dot(surfaceWind,surfaceWind)>.05?normalize(surfaceWind):vec2(.978,.208);
 vec2 crosswind=vec2(-down.y,down.x);
 vec2 q=vec2(dot(p,down),dot(p,crosswind));
 // Change amplitude with the passing front. Keep phase velocity
 // independent of local gusts to prevent the waves jumping in time.
 float steady=frontMotion.w>0.?smoothstep(7.6,17.82,frontMotion.w):breeze;
 float shift=time*(.74+1.41*steady);
 vec2 front=q-vec2(shift*.78,0.);
 float warp=noise3(vec3(front*vec2(.023,.067),.033*time));
 float group=noise3(vec3(front*.013,.027*time+11.));
 float power=mix(.66,1.32,group);
 // Superpose packets of crossing waves rather than translating one noise
 // field. The shorter crests travel more slowly than the long swell.
 vec2 slope=vec2(0.);
 vec2 k=vec2(.536,.183);
 float longWave=dot(k,q)-2.351*time+5.11*warp+1.82*group;
 float swell=cos(longWave);
 float crossing=cos(dot(vec2(.329,-.385),q)-2.168*time+4.45*group-2.24*warp);
 slope+=(.67*k*swell+vec2(.224,-.249)*crossing)*(1.-smoothstep(2.1,9.1,footprint));
 if(frontMotion.w>0.){
   float swellScale=1.-smoothstep(1.7,5.4,footprint);
   vec2 chop=vec2(noise3(vec3(front*vec2(.136,.083),.151*time)),noise3(vec3(front.yx*vec2(.124,.085),.122*time+6.1)))-.5;
   slope=slope*.6*swellScale+chop*1.18*(1.-smoothstep(2.,10.4,footprint));
 }
 float scale=1.-smoothstep(.41,3.94,footprint);
 if(scale>.001){
   float crossWave=dot(vec2(1.47,-.91),q)-4.12*time+5.84*group+1.4*warp;
   slope+=vec2(.461,-.293)*cos(crossWave)*scale;
   float steep=noise3(vec3((q-vec2(.62*shift,-.14*time))*vec2(.48,.217),.19*time));
   slope+=vec2(.72,.34)*(steep-.5)*scale;
 }
 vec2 ripple=vec2(0.);
 float nt=1.-smoothstep(.028,.99,footprint);
 if(nt>.001){
   vec2 v=q-vec2(.297*shift,.07*time);
   float a=noise3(vec3(v*vec2(1.91,.72),time*.42+warp));
   float b=noise3(vec3(v.yx*vec2(1.49,3.67),time*.78+12.37));
   ripple=vec2(a+b-.98,.88*a-1.32*b+.22)*nt;
   if(waterRain>.01&&footprint<.166){
      vec2 rings=rainRings(p*1.76,time*2.87)+rainRings(p.yx*2.62+11.11,time*3.38).yx;
      ripple+=rings*waterRain*(1.-smoothstep(.032,.166,footprint))*2.61;
   }
 }
 float gust=power*(.0054+.039*breeze+.0175*waterRain);
 slope=slope*gust*(.72+.34*breeze)+ripple*(.019+.069*breeze+.075*waterRain);
 vec2 worldSlope=down*slope.x+crosswind*slope.y;
 crest=swell*(1.-smoothstep(.38,5.43,footprint))*gust;
 // Wind-driven whitecaps follow the steep faces of the long waves.
 float breaker=smoothstep(.58,.97,breeze)*smoothstep(.66,.98,swell)*smoothstep(.34,.79,group);
 crest+=breaker*(.47+.53*warp)*(1.-smoothstep(.4,3.1,footprint));
 vec2 local=p-streamOrigin.xy;
 if(streamOrigin.z>.01&&abs(local.x)<205.&&local.y<253.&&local.y> -650.&&footprint<3.6){
   local.x/=streamOrigin.z;
   float river=(1.-smoothstep(153.,252.,local.y))*smoothstep(-649.,-567.,local.y)*(1.-smoothstep(142.,203.,abs(local.x)));
   vec2 flow=normalize(vec2(-.08-.22*smoothstep(-180.,10.,local.y),-1.));
   vec2 side=vec2(-flow.y,flow.x);
   vec2 current=vec2(dot(local,side),dot(local,flow)-1.54*time);
   vec2 r=vec2(noise3(vec3(current*vec2(.81,.21),.21*time)),noise3(vec3(current*vec2(.31,.78),.37*time+4.2)))-.5;
   float wake=pierWake(local,vec2(-113.,-164.2),vec2(82.6,-12.9),4.)+
     pierWake(local,vec2(-92.,179.7),vec2(140.,-35.2),5.);
   float detail=river*(1.-smoothstep(.38,3.6,footprint));
   worldSlope=mix(worldSlope,worldSlope*.61+(side*r.x+flow*r.y)*(.051+.137*wake),detail);
   crest+=wake*detail*(1.02+1.26*r.y);
 }
 return normalize(vec3(worldSlope.x,1.,worldSlope.y));
}
`
