"use strict";
const fs = require("node:fs");
const test = require("node:test");
const assert = require("node:assert/strict");
const { engine } = require("../scripts/build-places-map.js");
const { badSurveyedSpots } = require("../scripts/settle-places-map.js");
const ID = "church-woodford", SITE = "manual/st-marys-south-woodford";
const cfg = require("../data/places-map/buildings.json");
const spot = require("../places-map/data/spots.json")[ID];
const shape = require("../places-map/data/shapes.json")[ID];

test("the surveyed Anglican St Mary’s in South Woodford retains the original marker and a unique public church panel", async () => {
  const [{ MARKS, mainShapeWanted }, { xy, inPoly }] = await Promise.all([engine("monuments.js"), engine("util.js")]);
  const m = MARKS.find(m => m.id === ID);
  assert.ok(m && m.t === "woodford");
  assert.equal(MARKS.filter(m => m.id === ID).length, 1);
  assert.equal(m.link, "/nearby#place=id:" + SITE);
  assert.ok(m.shapeClose, "manual zoom remains 3D");
  const town = {slug:"woodford"}, mark = {...m,town};
  assert.ok(mainShapeWanted(mark,town,false,null,false), "raised town shows 3D");
  assert.ok(mainShapeWanted(mark,null,true,null,false), "close browsing still shows 3D");
  assert.ok(!mainShapeWanted(mark,town,true,mark,true), "Nearby dive retains the normal flat map");
  const places = require("../data/boot-places.json").places;
  const records = places.filter(p=>p.id===SITE || p.id==="way/58960422");
  assert.equal(records.length,1,"only canonical public church record, not duplicate");
  assert.equal(records[0].id,SITE);
  assert.ok(records[0].aliasIds.includes("way/58960422"));
  assert.equal(records[0].category,"church");
  assert.equal(records[0].osmId,58960422);
  assert.ok(Math.hypot(records[0].longitude-m.x,records[0].latitude-m.y)<.000002);
  const p=xy(m.x,m.y);
  assert.ok(Math.hypot(spot[0]-p[0],spot[1]-p[1])*111.2<.1);
  const t=require("../data/towns.json").towns.find(t=>t.slug==="woodford");
  assert.ok(inPoly(...p,t.border.map(q=>xy(...q))),"point is within Woodford's existing boundary");
});

test("St Mary's mesh has a real plan width, genuine west tower and no invented spire", async () => {
  const [{ parse }, stature] = await Promise.all([engine("buildings.js"), engine("stature.js")]);
  const b=cfg.buildings.find(b=>b.id===ID), own=parse(cfg).get(ID);
  assert.deepEqual(badSurveyedSpots(cfg),[]);
  assert.deepEqual(spot,b.surveyedSpot);
  assert.equal(shape.heading,112);
  assert.equal(shape.footprint.length,17);
  assert.ok(shape.faces.length>200,"solid towers, separate porches, buttresses and frontage");
  assert.equal(own.latePhysicalWidth,true);
  assert.equal(own.realWidthMetres,23.8);
  const mark={H:5,scale:1,outline:{shape},latePhysicalWidth:true,realWidthMetres:23.8};
  const unit=mark.H*stature.TOWN_POP*shape.size*stature.measuredSize(mark,.15,340);
  assert.ok(Math.abs(unit*shape.wide*111.2-23.80)<.03);
  assert.ok(Math.abs(unit*shape.deep*111.2-36.72)<.03);
  // Tower is at the west end (negative z); a much lower gable stands at the
  // east-facing modern front. This would catch a flipped or generic church model.
  const v=shape.faces.flatMap(f=>Array.from({length:(f.length-1)/5},(_,i)=>f.slice(1+i*5,4+i*5)));
  assert.ok(Math.max(...v.filter(p=>p[2]<-.60).map(p=>p[1]))>.93,"west tower has visible capped corner turrets");
  assert.ok(Math.max(...v.filter(p=>p[2]>.55).map(p=>p[1]))<.73,"east gable is below west tower");
  assert.ok(v.filter(p=>p[1]>.90).every(p=>p[2]<-.55),"no spire on the nave or east front");
  for(const view of ["front","side","back"]){
    const f=fs.readFileSync("assets/towns/landmarks/"+ID+"-"+view+".png");
    assert.equal(f.readUInt32BE(16),512);assert.equal(f.readUInt32BE(20),512);assert.equal(f[25],6);
  }
  assert.ok(fs.statSync("data/places-map/shaped/"+ID+".webp").size<=131072);
});
