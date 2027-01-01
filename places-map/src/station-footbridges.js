/* Measured pedestrian crossings at Theydon Bois station. The crossing rows
   themselves remain generated from OSM ways; these two opt into the original
   bridge architecture rather than the generic solid concrete footbridge.

   Local axes are a: across the railway (west to east), q: along the railway
   (north to south), h: above the map ground. Each face has the same
   [a,q,h] convention used by bridges.js. All bars and steps are actual
   geometry; the viewer can see through the lattice and under the deck. */
// Midpoint of the centroids of the two surveyed platform footprints
// (OSM ways 142169427 and 142169430). Only the platform pair uses this
// anchor, so the actual footbridge stairs meet it; the station building
// and Nearby identifier retain their existing coordinates and dimensions.
export const THEYDON_PLATFORM_CENTRE = [0.1033519405, 51.6718472507];

export const THEYDON_BRIDGES = [
  { id: 'bridge-theydon-bois-public', town: 'theydon-bois', osmWay: 23326290,
    lon: 0.10298295, lat: 51.6711152, x: 42.21, y: -31.11, kind: 'public' },
  { id: 'bridge-theydon-bois-platform', town: 'theydon-bois', osmWay: 571670852,
    lon: 0.1033948, lat: 51.67193675, x: 42.43, y: -31.94, kind: 'lattice' },
];

/* Match the generated crossing at the existing exact way, not a new pin
   or station building. The tolerance is only about 8 m, much smaller than
   the ~91 m separating the two structures. */
export const stationFootbridge = (c) => c.how === 'foot' ? THEYDON_BRIDGES.find((b) =>
  b.town === c.town && Math.hypot(c.x - b.x, c.y - b.y) < 0.07) : null;

const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const subtract = (a, b) => a.map((v, i) => v - b[i]);
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit = (p) => p.map((v) => v/(Math.hypot(...p)||1));
const add = (a, b, s = 1) => a.map((v, i) => v + b[i]*s);

/* Deck and stair dimensions follow railway exaggeration while retaining
   distinct real layouts. The public bridge reaches the cutting banks; the
   station bridge lands on the platforms themselves. The stairs are short
   open steel flights: no solid walls, no substitute ramps through roads.
   The central span is always above the tallest train. */
export function stationBridgeDimensions(kind, { slim, big, deep = 0, open = slim, bed = .12, roof = 1.66 }) {
  const rail = -deep*open;
  const tall = bed + roof*big;
  const deck = rail+tall+Math.max(.015,.19*big);
  const w = Math.max(.008,.18*slim);
  const over = kind === 'lattice' ? 1.22*slim+.43*Math.max(slim,.13) : (1.8+.4*deep)*slim;
  const foot = kind === 'lattice' ? rail+.3*Math.max(slim,.1)+.002 : .002;
  const width = Math.max(.012, .28*slim);
  const run = kind === 'lattice' ? Math.min(.27,Math.max(.085,1.22*slim)) : Math.min(.25,Math.max(.09,1.15*slim));
  return { rail, tall, deck, w, over, foot, width, run,
    thick: Math.max(.004,.065*big), post: Math.max(.0025,.036*slim),
    wall: kind === 'lattice' ? Math.max(.035,.59*big) : Math.max(.045,.82*big) };
}

/* The same source geometry is used by the map and to render transparent
   elevation art. A face is [four corners, original paint colour, shade].
   Small bars are narrow prisms rather than opaque pictures, retaining
   the diamond openings or wire mesh from every camera angle. */
export function stationBridgeFaces(kind, dimensions) {
  const { deck, w, over, foot, width, run, thick, post, wall } = dimensions;
  const faces = [];
  const emit = (pts, col, shade = 1) => faces.push({ pts, col, shade });
  const cream = '#e7e3d6', iron = '#3f4844', shadow = '#4c5151';
  const blue = '#77989e', mesh = '#96a6a1', plate = '#91a7aa';
  const tread = '#b6bab7', rust = '#937a60';
  const frame = kind === 'lattice' ? iron : blue;
  const railCol = kind === 'lattice' ? cream : mesh;

  const beam = (a, b, size, col, shade = 1) => {
    if (Math.hypot(...subtract(a,b)) < 1e-7) return;
    const along = unit(subtract(b,a));
    const aside = unit(cross(along, Math.abs(along[2]) > .93 ? [0,1,0] : [0,0,1]));
    const up = unit(cross(along,aside));
    const corners = (v) => [[-1,-1],[1,-1],[1,1],[-1,1]].map(([s,t]) => add(add(v,aside,s*size/2),up,t*size/2));
    const p = corners(a), q = corners(b);
    for(let i=0;i<4;i++) emit([p[i],q[i],q[(i+1)%4],p[(i+1)%4]],col,shade*(i%2?.82:1));
    emit(p,col,shade*.8); emit(q,col,shade);
  };
  // Fine lattice bars are real open surfaces in the plane of the parapet;
  // a single thin strip is enough for a wire, while main beams are prisms.
  const ribbon = (a, b, size, col) => {
    const d=subtract(b,a), n=unit(Math.abs(d[1])<1e-8?[-d[2],0,d[0]]:[0,-d[2],d[1]]);
    emit([add(a,n,-size/2),add(b,n,-size/2),add(b,n,size/2),add(a,n,size/2)],col);
  };
  const slab = (a0,a1,q0,q1,h0,h1,col) => {
    emit([[a0,q0,h1],[a1,q0,h1],[a1,q1,h1],[a0,q1,h1]],col);
    emit([[a0,q0,h0],[a1,q0,h0],[a1,q1,h0],[a0,q1,h0]],shadow,.82);
    for (const q of [q0,q1]) emit([[a0,q,h0],[a1,q,h0],[a1,q,h1],[a0,q,h1]],frame,.86);
    for (const a of [a0,a1]) emit([[a,q0,h0],[a,q1,h0],[a,q1,h1],[a,q0,h1]],frame,.85);
  };
  const deckStrip = (a0,a1,h0,h1) => {
    emit([[a0,-w,h0],[a1,-w,h1],[a1,w,h1],[a0,w,h0]],tread);
    emit([[a0,-w,h0-thick],[a1,-w,h1-thick],[a1,w,h1-thick],[a0,w,h0-thick]],shadow,.9);
    for (const q of [-w,w]) {
      emit([[a0,q,h0-thick],[a1,q,h1-thick],[a1,q,h1],[a0,q,h0]],frame,.9);
      beam([a0,q,h0-thick*.6],[a1,q,h1-thick*.6],post*1.35,frame);
    }
  };
  const riseAway = kind === 'lattice' ? Math.min(wall*.28,(deck-foot)*.13) : Math.min(wall*.14,(deck-foot)*.08);
  const end = deck-riseAway;
  // Historic bridge has a shallow raised central span with sloping shoulders
  // to its two small platform landings. Both ends go down outside train width.
  const shoulder = over*(kind==='lattice'?.78:.82);
  const section = [[-over,end],[-shoulder,deck],[shoulder,deck],[over,end]];
  for(let i=1;i<section.length;i++) {
    const [[a0,h0],[a1,h1]] = [section[i-1],section[i]];
    deckStrip(a0,a1,h0,h1);
    for(const q of [-w,w]) {
      const high0=h0+wall, high1=h1+wall, cell=i===2?(kind==='lattice'?12:5):2;
      beam([a0,q,high0],[a1,q,high1],post*1.5,frame);
      beam([a0,q,h0+post],[a1,q,h1+post],post*1.3,frame);
      // Lower cream spandrel of the old lattice bridge, and blue grey mesh
      // base strip on the public bridge. It is never a filled parapet.
      emit([[a0,q,h0],[a1,q,h1],[a1,q,h1+wall*.12],[a0,q,h0+wall*.12]],kind==='lattice'?cream:plate,.88);
      for(let j=0;j<=cell;j++) {
        const p=mix([a0,q,h0],[a1,q,h1],j/cell);
        beam(p,add(p,[0,0,wall],1),post*(kind==='lattice'?1.05:1.3),frame);
        if(j===cell)break;
        const next=mix([a0,q,h0],[a1,q,h1],(j+1)/cell);
        if(kind==='lattice') {
          // Repeated diamond lattice between the end posts, like the
          // photographed cream cast iron without copying a photo.
          for(let r=0;r<3;r++) {
            const y0=wall*(.16+.27*r), y1=wall*(.16+.27*(r+1));
            const p0=add(p,[0,0,y0]),p1=add(p,[0,0,y1]);
            const q0=add(next,[0,0,y0]),q1=add(next,[0,0,y1]);
            ribbon(p0,q1,post*.55,cream);ribbon(p1,q0,post*.55,cream);
          }
        } else {
          // Wire-mesh infill with larger diagonal blue steel X trusses.
          beam(add(p,[0,0,wall*.07]),add(next,[0,0,wall*.93]),post*1.1,blue);
          beam(add(p,[0,0,wall*.93]),add(next,[0,0,wall*.07]),post*1.1,blue);
          for(let r=1;r<4;r++) {
            const a=mix(p,next,r/4);
            ribbon(add(a,[0,0,wall*.13]),add(a,[0,0,wall*.9]),post*.30,mesh);
            ribbon(add(p,[0,0,wall*r/4]),add(next,[0,0,wall*r/4]),post*.30,mesh);
          }
        }
      }
    }
  }
  // All actual stairs are open treads on stringers, unlike the generic
  // solid stair core. Both flights run toward the south from the historic
  // bridge, north from the separate public bridge, as its OSM steps map.
  const direction = kind === 'lattice' ? 1 : -1;
  for(const sign of [-1,1]) {
    const mid=sign*(over+(kind==='public'?width*.5:0));
    const q0=direction*w, q1=direction*(w+run);
    const a0=mid-width/2,a1=mid+width/2;
    const landing=q0+direction*w*.65;
    const starting=end-(kind==='public'?(end-foot)*.12:0);
    // Small real landing at the end. The public staircase dog-legs outward.
    slab(Math.min(sign*over-width/2,a0),Math.max(sign*over+width/2,a1),Math.min(-w,landing),Math.max(w,landing),starting-thick,starting,tread);
    if(kind==='public') {
      const b0=sign*over,b1=mid;
      emit([[b0,-w,end],[b1,-w,starting],[b1,w,starting],[b0,w,end]],tread);
      for(const q of [-w,w]) beam([b0,q,end+wall*.7],[b1,q,starting+wall*.7],post,blue);
    }
    // Upright crossing supports stand outside the rails and leave a clear opening.
    for(const q of [-w,w]) beam([sign*over,q,foot],[sign*over,q,end],post*1.8,frame,.88);
    const stairs=12;
    const y = (k) => starting+(foot-starting)*k;
    const along = (k) => landing+(q1-landing)*k;
    for(let i=0;i<stairs;i++){
      const k=i/stairs,j=(i+1)/stairs, q2=along(k),q3=along(j), h=y(k),h2=y(j);
      emit([[a0,q2,h],[a1,q2,h],[a1,q3,h],[a0,q3,h]],tread,.95);
      emit([[a0,q3,h],[a1,q3,h],[a1,q3,h2],[a0,q3,h2]],shadow,.88);
    }
    for(const a of [a0,a1]) {
      beam([a,landing,starting-thick],[a,q1,foot],post*1.9,frame,.87);
      beam([a,landing,starting+wall*.72],[a,q1,foot+wall*.72],post*1.4,kind==='lattice'?cream:blue);
      for(let i=0;i<=8;i++){
        const k=i/8,p=[a,along(k),y(k)];
        beam(p,add(p,[0,0,wall*.72]),post,railCol);
        if(i<8){
          const q=[a,along((i+1)/8),y((i+1)/8)];
          beam(add(p,[0,0,wall*.1]),add(q,[0,0,wall*.65]),post*.52,railCol);
          if(kind==='public') beam(add(p,[0,0,wall*.65]),add(q,[0,0,wall*.1]),post*.55,blue);
        }
      }
    }
    // Support under the outside landing and a little weathered underside.
    for(const a of [a0,a1]) beam([a,landing,foot],[a,landing,starting-thick],post*1.3,frame,.8);
    if(kind==='lattice') beam([a0,q0,starting-thick],[a1,q0,starting-thick],post*.9,rust,.78);
  }
  return faces;
}
