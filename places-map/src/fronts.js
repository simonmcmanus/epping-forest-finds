/* The painted fronts of shops, houses and large buildings and a painted flat roof, for a town seen from close to. They are
   one sheet of 1024 by 800 pixels, data/places-map/close/fronts.webp, so that a wall takes one read of one picture: eight
   shops, a terrace of six houses, a large building of five bays, and the roof, each with 16 pixels of itself round it that
   keep its neighbours out of it when it is drawn small. Glass is half see-through on it, which is how the shaders know the
   windows that are lit at night. */
export const SHEET = 'close/fronts';

/* Each strip, in heights of the strip: its ground floor, the storey that is painted again for every one more, where the top
   storey starts, and how wide one front (or bay) is. So a wall of any number of storeys is whole ones, none out of shape */
const STRIPS = [
  [0.412, 0.263, 0.675, 0.376],
  [0.5345, 0.404, 0.5345, 0.505],
  [0.379, 0.324, 0.703, 0.588],
];
export const [SHOPS, HOUSES, BAYS] = STRIPS.keys();
/* round the corner and at the back: the wall over a terrace's doors again on every storey, one window to so many map units */
export const SIDES = 3;
export const WINDOW = 0.037;
/* a wall less wide than this much of a front has none */
const NARROW = 0.45;
/* How a strip goes on a wall `long` and `tall` with `k` storeys: how many fronts, how high up the strip it comes, and how
   much of a front is seen where there is not room for a whole one. Null where it is too narrow */
export function laid(strip, k, long, tall) {
  if (strip === SIDES) return { n: Math.max(1, Math.round(long / WINDOW)), high: k, part: 1 };
  const [ground, more, top, wide] = STRIPS[strip];
  const high = k < 2 ? ground : ground + (k - 2) * more + 1 - top;
  const room = (long * high) / (tall * wide);
  return room < NARROW ? null : { n: Math.max(1, Math.floor(room + 0.586)), high, part: Math.min(1, room / 0.7) };
}

const vec = (v) => `vec${v.length}(${v.map((n) => n.toFixed(4)).join()})`;
export const STRIP = `
  vec4 strip(float s){return s<.5?${vec(STRIPS[0])}:s<1.5?${vec(STRIPS[1])}:s<2.5?${vec(STRIPS[2])}:vec4(0.,1.,0.,1.);}
  float highOf(vec4 p,float k){return p.y>.9?k:k<1.5?p.x:p.x+(k-2.)*p.y+1.-p.z;}`;
/* The one read of the sheet. `at`: how many fronts along the wall and how high up the strip, `ax` and `ay` how that changes
   from pixel to pixel, `own` the building's own chance. `glass` comes back as how much of the pixel is a window, and `lit`
   as whether there is a light on in that room */
export const PAINTED = `${STRIP}
  uniform sampler2D fronts;uniform float close;
  float glass,lamp;
  float dice(vec2 c){return fract(sin(dot(c,vec2(12.9,78.2)))*4375.5);}
  float bay(float i){return i<.5?0.:i<1.5?128.2:i<2.5?251.6:i<3.5?386.3:i<4.5?503.6:672.;}
  vec4 sheet(vec2 px,vec2 ax,vec2 ay){const vec2 one=vec2(1./1024.,1./800.);return textureGrad(fronts,px*one,ax*one,ay*one);}
  /* brick of another colour: only the brick, by how red it is, and with its own light and dark */
  vec3 rebrick(vec3 c,vec3 to,float lo,float hi,float mean){float g=c.g/max(c.r,.001);return mix(c,to*(dot(c,vec3(.3,.6,.1))/mean),smoothstep(lo-.12,lo,g)*(1.-smoothstep(hi,hi+.12,g)));}
  vec3 painted(float s,float k,vec2 at,vec2 ax,vec2 ay,float own){
    vec4 p=strip(s);
    float top=highOf(p,k),last=1.-p.z,n=floor(at.x),f=at.x-n,up=at.y;
    bool crown=k>1.5&&up>top-last&&s<2.5;
    float v=up<p.x?up:crown?up-top+1.:p.x+mod(up-p.x,p.y);
    float floor1=up<p.x?0.:crown?k-1.:1.+floor((up-p.x)/p.y);
    vec2 px,size;
    /* one of its windows, and the plain wall beside that on either hand */
    if(s>2.5){floor1=floor(up);size=vec2(96.,-88.);px=vec2(16.+mod(n,6.)*112.+clamp(41.+(f-.5)*96.,17.,63.),clamp(406.-(up-floor1)*88.,320.,405.));}
    else if(s<.5){px=vec2(16.+mod(n+floor(own*8.),8.)*128.+f*96.,272.-v*256.);size=vec2(96.,-256.);}
    else if(s<1.5){px=vec2(16.+(mod(n+floor(own*6.),6.)+f)*112.,528.-v*224.);size=vec2(112.,-224.);}
    else{float i=mod(n+floor(own*5.),5.);px=vec2(16.+mix(bay(i),bay(i+1.),f),784.-v*224.);size=vec2(134.4,-224.);}
    vec4 c=sheet(px,ax*size,ay*size);
    glass=clamp((1.-c.a)*2.,0.,1.);
    /* a shop's ground floor is one room, and a bay one a storey; elsewhere every window is its own */
    float room=s<.5&&floor1<.5?.5:s>1.5?.5:step(.6-.1*step(s,.5),f);
    lamp=step(s<.5&&floor1<.5?.22:s<1.5?.55:.48,dice(vec2(n*2.+room*2.+own*61.,floor1+own*17.)))*(.75+.4*dice(vec2(n+own*23.,floor1*3.)));
    return c.rgb;
  }`;
