"use strict";
// Measurements for opt-in surveyed landmark placements. These use the actual
// raised-town mesh and engine scale, rather than a nominal footprint perimeter.
// Road envelopes exaggerate at wide zoom; named, reviewed exceptions retain a
// correct real site and must clear the roads close up.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { engine } = require("../scripts/build-places-map.js");
const { badSurveyedSpots } = require("../scripts/settle-places-map.js");
const read = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, "..", name)));
const cfg = read("data/places-map/buildings.json"), spots = read("places-map/data/spots.json");
const raw = read("places-map/data/shapes.json");
const surveys = new Map(cfg.buildings.filter((b) => b.surveyedSpot).map((b) => [b.id, b]));
const limits = read("docs/research/dec30-map-audit/surveyed-limits.json");
const ZOOMS = [1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24, 40];
const PHONE = 8.5, METRE = 1 / 111.2;
function distance([x,y], [,a,b,c,d]) {
  const u=c-a,v=d-b,s=Math.max(0,Math.min(1,((x-a)*u+(y-b)*v)/(u*u+v*v||1)));
  return Math.hypot(x-a-u*s,y-b-v*s);
}
test("surveyed layouts are source-controlled, dimensionally credible, and clear at eleven zooms", async () => {
  assert.deepEqual(badSurveyedSpots(cfg), []);
  const [{buildWorld},{adjust,parse,seat},{xy,inPoly},{roads},{lines},stature,front,{CAR}] = await Promise.all(
    ["world.js","buildings.js","util.js","heading.js","beside.js","stature.js","frontage.js","constants.js"].map(engine));
  const W = buildWorld(); adjust(W,parse(cfg));
  const realPlatformCases = new Set(["pub-rusty-bike", "pub-toby-carvery-e11"]);
  const platformEngine=await engine("platforms.js"), actualSites=platformEngine.sites(W);
  const all = [...W.marks,...W.locals].filter(m => (surveys.has(m.id) || realPlatformCases.has(m.id)) && m.town && m.k !== "station");
  assert.ok(all.length > 80, "audit covers the approved surveyed landmark sites");
  for (const m of all) seat(W,m);
  const ways = roads(all.map(m=>m.id), slug=>fs.readFileSync(path.join(__dirname,"../data/places-map/towns",slug+".bin")),10);
  const problems = [];
  for (const m of all) {
    const source = surveys.get(m.id), policy = limits[m.id] || {};
    if (source) { assert.deepEqual(spots[m.id], source.surveyedSpot, m.id + ": solver must preserve the surveyed row");
      if (source.settled !== undefined) assert.equal(spots[m.id][2], source.settled, m.id); }
    const pin = xy(m.x,m.y);
    const shift = Math.hypot(m.p[0]-pin[0],m.p[1]-pin[1]) / METRE;
    if (m.exteriorSite) assert.ok(shift <= (policy.pin ?? 15) + .5, m.id+" exterior stays at its measured site");
    if (m.flat) {
      assert.ok(shift <= 5, m.id+" truthful flat frontage or monument at source");
      continue;
    }
    const s=m.outline.shape, model=raw[m.id];
    if (!s || !model) { assert.ok(shift <= (policy.pin ?? 15) + .5, m.id+" procedural monument/source site"); continue; }
    const verts=model.faces.flatMap(f=>{const a=[];for(let i=1;i<f.length;i+=5)a.push([f[i],f[i+1],f[i+2]]);return a;});
    const l=Math.min(...verts.map(p=>p[0])),r=Math.max(...verts.map(p=>p[0])), b=Math.min(...verts.map(p=>p[2])),t=Math.max(...verts.map(p=>p[2]));
    const footprint=s.footprint||[[l,b],[r,b],[r,t],[l,t]];
    const angle=((s.heading||0)-(m.spin||0))*Math.PI/180,n=[Math.sin(angle),Math.cos(angle)];
    for(const z of ZOOMS) {
      if (m.clearFrom && z < m.clearFrom) continue;
      const ppu=PHONE*z;
      const unit=m.H*m.scale*stature.TOWN_POP*(s.size??stature.SHAPE_SIZE)*stature.measuredSize(m,stature.landmark(ppu,PHONE*.4,PHONE,m.life,m.small)*stature.fullSize(m,ppu,PHONE),ppu);
      const q=m.roadAnchor?front.roadPosition(m,unit,ppu):m.hold?m.p.map((v,i)=>v+front.held(m.hold,unit,ppu)[i]):m.p;
      if (z===40) assert.ok(Math.hypot(q[0]-pin[0],q[1]-pin[1])/METRE <= (policy.pin??15)+.5, m.id+" near source centre");
      if (z===40 && m.realWidthMetres) assert.ok(Math.abs(s.wide*unit/METRE-m.realWidthMetres)<.1,m.id+" measured close width");
      const sample=[];
      for(let i=0;i<24;i++)for(let j=0;j<24;j++){
        const v=[l+(r-l)*(i+.5)/24,b+(t-b)*(j+.5)/24];
        if(inPoly(...v,footprint))sample.push([q[0]+unit*(v[0]*n[1]+v[1]*n[0]),q[1]+unit*(-v[0]*n[0]+v[1]*n[1])]);
      }
      assert.ok(sample.length, m.id);
      const reach=unit*Math.max(s.wide,s.deep)+1;
      const vehicles=ways[m.id].filter(row=>row[0]<=3&&distance(q,row)<reach+stature.kerb(ppu,row[0]));
      const railWidth=(CAR.lane+(CAR.W/2)*CAR.K)*stature.line(ppu,PHONE*.4,PHONE,.3);
      const rails=lines(W,q).flatMap(line=>line.pieces.map(p=>[0,p.x,p.y,p.x+p.u*p.long,p.y+p.v*p.long])).filter(row=>distance(q,row)<reach+railWidth);
      const share=predicate=>sample.filter(predicate).length/sample.length;
      const road=share(p=>vehicles.some(row=>distance(p,row)<stature.kerb(ppu,row[0])));
      const rail=share(p=>rails.some(row=>distance(p,row)<railWidth));
      const land=share(p=>!inPoly(...p,m.town.poly));
      const check=(what,value,max)=>{if(value>max+.005)problems.push([m.id,z,what,Math.round(value*100),Math.round(max*100)]);};
      if(source) check("road",road,z>=24?(policy.closeRoad??.1):(policy.road??.1));
      check("rail",rail,policy.rail??.1);
      // Unlike the older nominal wide tube, use the actual visible platform sheet.
      const slim=stature.line(ppu,PHONE*.4,PHONE,.3);
      const rings=actualSites.filter(site=>site.town===m.town && (site.maxSlim==null||slim<=site.maxSlim)).map(site=>{
        const vv=site.shape.faces.flatMap(f=>Array.from({length:(f.length-1)/5},(_,i)=>f.slice(1+i*5,4+i*5)));
        const u=Math.min(...vv.map(v=>v[0])),v=Math.max(...vv.map(v=>v[0])),a=Math.min(...vv.map(v=>v[2])),b=Math.max(...vv.map(v=>v[2]));
        const edge=d=>Array.from({length:21},(_,i)=>platformEngine.drawn(site,u+(v-u)*i/20,d,slim));
        return [...edge(a),...edge(b).reverse()];
      });
      const platform=share(p=>rings.some(ring=>inPoly(...p,ring)));
      check("actual platform",platform,policy.platform??.1);
      if(source&&!m.exteriorSite)check("land",land,policy.land??.25);
    }
  }
  assert.deepEqual(problems, [], "actual mesh footprint exceeds reviewed surveyed envelope");
});
