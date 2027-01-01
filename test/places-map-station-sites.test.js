// Existing station art at independently mapped entrances and platform sites.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { engine } = require('../scripts/build-places-map.js');
const SITES = require('../places-map/data/station-sites.json');
const SHAPES = require('../places-map/data/shapes.json');
const SPOTS = require('../places-map/data/spots.json');
const OWNER = require('../data/places-map/buildings.json');
const TOWNS = require('../data/towns.json');
const root = path.join(__dirname,'..');
const METRES=111.2;
const cfg = Object.fromEntries(OWNER.buildings.map(b=>[b.id,b]));
async function world(){
  const [{buildWorld},{adjust,parse,seat}] = await Promise.all(['world.js','buildings.js'].map(engine));
  const W=buildWorld(); adjust(W,parse(OWNER)); for(const m of W.locals)seat(W,m);
  return W;
}

test('22 existing station artwork models retain their own places, source dimensions and local measured sites', async()=>{
  const [W,{xy},{measuredSize,TOWN_POP,SHAPE_SIZE}] = await Promise.all([world(),engine('util.js'),engine('stature.js')]);
  assert.equal(Object.keys(SITES).length,22);
  for(const [id,src] of Object.entries(SITES)){
    const m=[...W.marks,...W.locals].find(x=>x.id===id), shape=SHAPES[id], c=cfg[id];
    assert.ok(m && shape.faces.length,id);
    assert.deepEqual([m.x,m.y],src.pin,id+' canonical entrance pin');
    assert.deepEqual(c.surveyedSpot,SPOTS[id],id+' durable placement row');
    assert.ok(Math.hypot(...m.p.map((v,i)=>v-src.visualSpot[i]))<0.0001,id+' rendered location');
    const source=xy(...src.centre);
    assert.ok(Math.hypot(...m.p.map((v,i)=>v-source[i]))*METRES<=20,id+' remains near its correct source footprint');
    assert.equal(m.fixedRealWidth,true);
    for(const ppu of [8.5,21.5,60,102,200]){
      const factor=m.H*m.scale*TOWN_POP*(shape.size??SHAPE_SIZE)*measuredSize(m,1,ppu);
      assert.ok(Math.abs(shape.wide*factor*METRES-src.widthMetres)<.02,id+' measured width');
      assert.ok(Math.abs(shape.deep*factor*METRES-src.depthMetres)<.02,id+' measured depth');
      assert.ok(Math.abs(shape.high*factor*METRES-src.illustrativeHeightMetres)<.02,id+' illustrative roof height');
    }
    assert.equal(shape.heading,src.heading,id+' follows actual source wall orientation');
  }
  const red=SITES['station-redbridge'];
  assert.equal(cfg['station-redbridge'].exteriorSite,true);
  assert.ok(!W.townOf(xy(...red.centre)), 'Redbridge is not moved onto Wanstead land');
});

test('the measured platform source and station entrance are independent, even at a junction or town edge',async()=>{
  const [W,{sites,freeAt,ends,CLOSE},{xy}] = await Promise.all([world(),engine('platforms.js'),engine('util.js')]);
  const all=sites(W);
  for(const [id,src] of Object.entries(SITES)){
    if(!src.platformCentre){assert.ok(!all.some(s=>s.id===id),id+' no dedicated platform sheet');continue;}
    const matches=all.filter(s=>s.id===id);
    assert.ok(matches.length,id+' has at least one accurately placed platform sheet');
    const truth=xy(...src.platformCentre);
    for(const site of matches){
      const point=W.where(site.r,site.sourceAlong);
      assert.ok(Math.hypot(...point.map((n,i)=>n-truth[i]))*METRES<=22,id+' platform rail source centre');
      assert.ok(site.half*2*METRES<=src.platformLengthMetres+.1,id+' visible length does not exceed source');
      if(!site.clipped)assert.ok(Math.abs(site.half*2*METRES-src.platformLengthMetres)<.1,id+' exact physical length');
      assert.ok(site.maxSlim>=CLOSE && freeAt(W,site,site.half,site.maxSlim),id+' clear wherever it is drawn');
      assert.ok(site.r.runs.some(run=>run.t===site.town && run.a<=site.s-site.half+1e-6 && run.b>=site.s+site.half-1e-6),id+' stays on its own visible rail run');
      assert.ok(site.shape.faces.length,id+' real platform geometry');
    }
  }
  assert.ok(all.filter(s=>s.id==='station-woodford').every(s=>s.clipped),'only mapped Woodford platform part is raised there');
  assert.ok(all.filter(s=>s.id==='station-leyton').every(s=>s.town.slug==='leytonstone'),'Leyton platform remains on actual Leytonstone rail run');
});

test('a second look at the platforms of one world gets the same placements without working them out again', async()=>{
  const [W,{sites}] = await Promise.all([world(),engine('platforms.js')]);
  const where=W.where;
  let asked=0;
  W.where=(...of)=>{ asked++; return where(...of); };
  const first=sites(W);
  assert.ok(asked>0);
  const told=(all)=>all.map(({W:_,r,town,shape,...rest})=>({...rest,line:r.n,town:town.slug,shape}));
  const wanted=structuredClone(told(first));
  // What one caller hangs on a placement is its own.
  first[0].mesh={};
  asked=0;
  const second=sites(W);
  assert.equal(asked,0,'the line was asked about again');
  assert.equal(second[0].mesh,undefined);
  assert.deepEqual(told(second),wanted);
});

test('platforms keep the same clearance from the trains, however little of each line is measured', async()=>{
  const [W,{off,keeps}] = await Promise.all([world(),engine('platforms.js')]);
  let near=0, far=0;
  for(const route of W.routes) for(const other of W.routes) for(let d=0; d<route.len; d+=route.len/97) {
    const [x,y]=W.where(route,d);
    for(const step of [0,0.02,0.1,0.4,1.5]) for(const gap of [0.01,0.06,0.3,1]) {
      const point=[x+step,y-step];
      const clear=off(other,point)>=gap;
      assert.equal(keeps(other,point,gap),clear);
      clear ? far++ : near++;
    }
  }
  assert.ok(near && far);
});


test('Loughton station has a restrained forest-wide silhouette but its town and measured size are unchanged', async()=>{
  const [W, stature, {parse}] = await Promise.all([world(),engine('stature.js'),engine('buildings.js')]);
  const m=W.marks.find(x=>x.id==='station-loughton');
  const [far,town]=[2,8.5];
  const usual=stature.sized(m,far,far,town);
  const distant=stature.overviewSize(m,usual,far,far,town);
  assert.ok(distant>=usual*.45 && distant<=usual*.55, 'the whole-forest footprint is roughly halved');
  const midway=stature.overviewSize(m,usual,4,far,town);
  assert.ok(midway>distant && midway<usual, 'the building returns gradually to ordinary scale');
  assert.equal(stature.overviewSize(m,usual,town,far,town),usual);
  assert.equal(stature.overviewSize(m,usual,200,far,town),usual);
  for(const other of W.marks.filter(x=>x!==m)){
    assert.equal(stature.overviewSize(other,usual,far,far,town),usual,other.id+' unaffected');
  }
  for(const bad of [null,0,-1,'half']){
    assert.equal(parse({buildings:[{id:m.id,overviewScale:bad}]}).get(m.id).overviewScale,1);
  }
});
