// Phase and wavelength live in world space. Projected pixel width suppresses
// unresolved slopes at grazing angles, where one pixel spans dozens of metres.
export const wavesGLSL = `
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
 vec2 down=vec2(.978,.208);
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
 float longWave=dot(k,q)-2.351*time+3.71*warp;
 float swell=cos(longWave);
 slope+=k*swell*(1.-smoothstep(2.1,9.1,footprint));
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
 return normalize(vec3(worldSlope.x,1.,worldSlope.y));
}
`
