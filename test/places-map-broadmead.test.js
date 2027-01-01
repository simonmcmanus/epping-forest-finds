// The six residential blocks form a single, real, recognisable skyline.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { engine } = require('../scripts/build-places-map.js');
const ROOT = path.join(__dirname, '..');
const read = file => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
const footprint = read('docs/research/broadmead-flats/footprints.json');
const marks = read('places-map/data/locals.json').filter(m => m.id.startsWith('broadmead-'));
const shapes = read('places-map/data/shapes.json');
const buildings = read('data/places-map/buildings.json').buildings;
const houses = read('data/local-landmarks-misc.geojson').features;

test('Broadmead has all six true-footprint residential models on Woodford and opens their own places', async () => {
  const [{buildWorld}, {adjust, parse, seat}, {inPoly, xy, distLine}, stature, frontage,{roads}] =
    await Promise.all(['world.js','buildings.js','util.js','stature.js','frontage.js','heading.js'].map(engine));
  const W = buildWorld();
  adjust(W, parse({buildings}));
  for (const m of W.locals) seat(W,m);
  assert.equal(marks.length,6);
  const actual = W.locals.filter(m => m.k === 'tower' && m.id.startsWith('broadmead-'));
  assert.equal(actual.length,6);
  for (const m of actual) {
    const source=footprint.find(f=>f.id===m.id);
    const pin=[m.x,m.y];
    assert.equal(source.levels,12);
    assert.ok(inPoly(...pin,source.footprint),m.id);
    assert.ok(inPoly(...m.p,m.town.poly),m.id);
    assert.equal(m.town.slug,'woodford');
    assert.ok(Math.hypot(...xy(...pin).map((p,i)=>p-m.p[i]))<0.001,m.id);
    assert.ok(m.replaceFootprint);
    assert.ok(shapes[m.id].faces.length>20,m.id);
    const feature=houses.find(f=>f.id===m.link.split('id:')[1]);
    assert.deepEqual(feature.geometry.coordinates,pin);
    assert.equal(feature.properties.access,'private');
    const shape=m.outline.shape;
    const wideAt=ppu=>stature.measuredSize(m,1,ppu)*m.H*m.scale*stature.TOWN_POP*shape.wide*shape.size*111.2;
    assert.ok(Math.abs(wideAt(8.5)-m.realWidthMetres*1.25)<0.001,m.id+' overview width');
    assert.ok(Math.abs(wideAt(36)-m.realWidthMetres)<0.001,m.id+' true width');
    const widest=source.name==='Liston Way'||source.name==='Coopersale Close';
    assert.ok(widest ? m.realWidthMetres>50 && m.realWidthMetres<53 : m.realWidthMetres>28 && m.realWidthMetres<31,m.id);
    // Sample the real source footprint (including the recesses) at actual
    // measured rendered sizes and road-side offsets all the way into town.
    const ways = roads([m.id],slug=>fs.readFileSync(path.join(ROOT,'data/places-map/towns',slug+'.bin')))[m.id];
    const sourcePlan=source.footprint.map(p=>xy(...p));
    const edge=sourcePlan.flatMap((a,i)=>Array.from({length:15},(_,j)=>a.map((v,k)=>v+(sourcePlan[(i+1)%sourcePlan.length][k]-v)*j/14)));
    for (const z of [1,1.5,2,3,4,5,8,12]) {
      const at=frontage.middle(m,m.p,z), factor=wideAt(8.5*z)/m.realWidthMetres;
      const p=edge.map(q=>q.map((v,i)=>at[i]+(v-m.p[i])*factor));
      const hits=(filter)=>p.filter(q=>ways.filter(road=>filter(road[0])).some(([k,x1,y1,x2,y2])=>distLine(...q,[[x1,y1],[x2,y2]],true)<stature.kerb(8.5*z,k))).length/p.length;
      assert.ok(hits(k=>k<4)<=0.1,`${m.id} primary road at ${z}×`);
      assert.ok(hits(k=>k===4)<=0.15,`${m.id} residential road at ${z}×`);
      assert.ok(hits(k=>k===5)<=0.2,`${m.id} service lane at ${z}×`);
      if(z>=5) assert.ok(Math.hypot(...at.map((a,i)=>a-m.p[i]))<0.00001,m.id+' holds exact place close');
    }
    // Scale every unique ground corner and rotate it back to the surveyed footprint;
    // the model retains the distinctive stagger at the actual coordinates.
    const c=Math.cos(shape.heading*Math.PI/180),s=Math.sin(shape.heading*Math.PI/180);
    const ground=shapes[m.id].faces.flatMap(f=>Array.from({length:(f.length-1)/5},(_,i)=>f.slice(1+5*i,6+5*i))).filter(p=>p[1]===0);
    const survey=source.footprint.map(p=>xy(...p));
    const unit=36/111.2;
    for(const p of survey) {
      const nearest=Math.min(...ground.map(([x,,z])=>Math.hypot(p[0]-m.p[0]-(x*c+z*s)*unit,p[1]-m.p[1]-(-x*s+z*c)*unit)));
      assert.ok(nearest<0.002,m.id+' follows survey corner');
    }
  }
});

test('the tower skyline is tall enough to see at overview without expanding its road footprint or close height', async () => {
  const [{pose, shapeBox}, {towerHeight}] = await Promise.all(['shaped.js','stature.js'].map(engine));
  const vec = () => ({set(x,y,z){Object.assign(this,{x,y,z});}});
  const shape=shapes['broadmead-liston-way'];
  const mesh={geometry:{attributes:{position:{}},userData:{}},scale:vec(),position:vec(),rotation:{}};
  const mark={k:'tower',q:[0,0],H:1,solid:{mesh,shape,heading:0,on:true},mesh:{material:{uniforms:{pop:{value:1},give:{value:0}}}}};
  for(const ppu of [8.5,21.5,36,60,120]){
    assert.ok(pose(mark,true,ppu));
    const [x,y,z]=[mesh.scale.x,mesh.scale.y,mesh.scale.z];
    assert.equal(x,shape.size);assert.equal(z,shape.size);
    assert.equal(y,shape.size*towerHeight(mark,ppu));
    assert.ok(Math.max(...shapeBox(mark).map(p=>p[1])) === .85*y, 'tap hull spans rendered height');
  }
  assert.equal(towerHeight(mark,8.5),3);
  assert.equal(towerHeight(mark,21.5),3);
  assert.ok(towerHeight(mark,36)<3 && towerHeight(mark,36)>1);
  assert.equal(towerHeight(mark,60),1);
  assert.equal(towerHeight({k:'pub'},8.5),1);
});
