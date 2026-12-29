const {chromium}=require('playwright');(async()=>{const b=await chromium.launch({executablePath:'/opt/pw-browsers/chromium'});
const c=await b.newContext({viewport:{width:393,height:780},hasTouch:true,isMobile:true});const p=await c.newPage();
p.on('pageerror',e=>console.log('ERR',e.message));
await p.addInitScript(()=>{window.__placesMap3dForce=true;localStorage.setItem('ff-location-v1','denied');
localStorage.setItem('ff-community-local-v1',JSON.stringify({'tree:999999':{id:'r1',status:'VERIFIED',ts:Date.now()-6e4,lat:51.6417,lon:0.0555,name:'A tree'}}));
for(const n of ['drawElements','drawElementsInstanced','drawArrays','drawArraysInstanced'])WebGL2RenderingContext.prototype[n]=()=>{};});
await p.goto('http://localhost:8671/community');
for(let i=0;i<8;i++){await p.waitForTimeout(5000);console.log(await p.evaluate(()=>({m:placesMap3d.mode,o:placesMap3d.ownTown,n:placesMapOwnPlaces().length,dm:placesMapStage().dataset.mode,d:placesMap3d.map&&placesMap3d.map.state.dist,mv:placesMap3d.map&&placesMap3d.map.state.moving})));}
await b.close()})()
