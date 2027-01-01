'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {CORE,visualCases,parseChangedFiles,candidatePlan,shadowComparison,summary}=require('../scripts/visual-snapshot-plan');

const project='mobile';
const spec=(id,file,line,title,results=[])=>({id,file,line,title,tests:[{projectName:project,results}]});
function fixture(){
  const core=CORE.map(([file,title],i)=>spec('core'+i,file,10+i,title));
  const extra=[
    spec('shared-line',core[0].file,core[0].line,'snapshot: parameterised sibling'),
    spec('admin-one','34-admin-login.spec.js',91,'snapshot: admin login'),
    spec('admin-two','65-admin-overview.spec.js',92,'snapshot: another admin state'),
    spec('admin-mixed','58-beta-snapshots.spec.js',93,'snapshot: admin steps in beta suite'),
    spec('marketing-one','18-homepage.spec.js',94,'snapshot: other homepage'),
    spec('marketing-public','31-public-snapshots.spec.js',95,'snapshot: ledger page'),
    spec('marketing-mixed','38-screen-snapshots.spec.js',96,'snapshot: account mixed suite'),
    spec('catalogue-one','93-design-system.spec.js',97,'snapshot: another catalogue state'),
    spec('unrelated','other.spec.js',98,'snapshot: another screen'),
  ];
  return {suites:[{specs:[...core,...extra]}]};
}
const modified=path=>({status:'M',path});
const plan=(files,event='pull_request',list=fixture())=>candidatePlan(visualCases(list,project),project,event,files);

test('only one explicitly known modified source domain narrows a shadow candidate',()=>{
  const r=plan([modified('admin.html'),modified('js/admin.js')]);
  assert.equal(r.mode,'shadow-candidate');
  assert.equal(r.domain,'admin');
  for(const x of ['admin-one','admin-two','admin-mixed','catalogue-one','shared-line',...CORE.map((_,i)=>'core'+i)])assert.ok(r.ids.includes(x),x);
  assert.ok(!r.ids.includes('unrelated'));
  assert.equal(new Set(r.ids).size,r.ids.length);
});
test('marketing candidate preserves complete public/marketing/consent mixed suites; catalogue is independent',()=>{
  const r=plan([modified('assets/home/home.css')]);
  assert.equal(r.domain,'marketing');
  for(const id of ['marketing-one','marketing-public','marketing-mixed'])assert.ok(r.ids.includes(id));
  assert.ok(!r.ids.includes('admin-one'));
  const c=plan([modified('design-system/design-system.css')]);
  assert.equal(c.domain,'catalogue');
  assert.ok(c.ids.includes('catalogue-one'));
  assert.ok(!c.ids.includes('marketing-one'));
});
test('unknown, shared, empty, mixed and non-modification inputs always choose FULL',()=>{
  for(const files of [null,[],[modified('js/app.js')],[modified('css/base.css')],[modified('data/places-map/a.bin')],
    [modified('assets/home/fonts/a.woff2')],[modified('assets/home/forest-3d.js')],
    [modified('netlify/functions/admin.js')],[modified('test/e2e/34-admin-login.spec.js')],
    [modified('admin.html'),modified('index.html')],[modified('admin.html'),modified('unexpected.txt')],
    [{status:'A',path:'admin.html'}],[{status:'D',path:'admin.html'}],[{status:'R',path:'admin.html'}],
    [modified('../admin.html')],[modified('unknown')]]){
    const r=plan(files);
    assert.equal(r.mode,'full',JSON.stringify(files));
    assert.equal(r.ids.length,visualCases(fixture(),project).length);
  }
});
test('main, scheduled, release and manually dispatched work always full',()=>{
  for(const event of ['push','schedule','release','workflow_dispatch','merge_group',''])assert.equal(plan([modified('admin.html')],event).mode,'full');
});
test('missing or ambiguous stable representative fails open',()=>{
  const a=fixture();a.suites[0].specs.shift();
  assert.equal(plan([modified('admin.html')],'pull_request',a).mode,'full');
  const b=fixture();b.suites[0].specs.push(spec('another-core',CORE[0][0],102,CORE[0][1]));
  assert.equal(plan([modified('admin.html')],'pull_request',b).mode,'full');
});
test('actual git NUL fields safely preserve paths, reject malformed or unrecognised diffs',()=>{
  assert.deepEqual(parseChangedFiles('M\0admin.html\0M\0js/admin.js\0'),[modified('admin.html'),modified('js/admin.js')]);
  assert.throws(()=>parseChangedFiles('M\0'));
  assert.throws(()=>parseChangedFiles(''));
  assert.throws(()=>parseChangedFiles('M\tadmin.html'));
});
test('duplicate identities or incomplete list/report fail visibly without a candidate selector',()=>{
  const a=fixture();a.suites[0].specs.push(a.suites[0].specs[0]);
  assert.throws(()=>visualCases(a,project),/duplicate/i);
  assert.throws(()=>visualCases({},project));
});

const passed={status:'passed',duration:100};
const pixel={status:'failed',duration:200,errors:[{message:'Error: expect(page).toHaveScreenshot("x.png")\n10 pixels are different'}],attachments:[{name:'x-actual.png',contentType:'image/png'}]};
const missing={status:'failed',duration:300,errors:[{message:"A snapshot doesn't exist at test/x.png, writing actual."}],attachments:[{name:'x-actual.png',contentType:'image/png'}]};
const blocking={status:'failed',duration:1000,errors:[{message:'page never loaded'}]};
function resultFixture(){
  const list=fixture(),report=fixture();
  for(const s of report.suites[0].specs)s.tests[0].results=[passed];
  const extra=report.suites[0].specs.find(s=>s.id==='unrelated');
  extra.tests[0].results=[pixel,missing,blocking];
  return {list,report,project,shard:1,total:1,event:'pull_request',files:[modified('admin.html')],durations:{}};
}
test('shadow compares outside candidate against the existing classifier without changing full evidence',()=>{
  const value=resultFixture();
  const before=JSON.stringify(value);
  const r=shadowComparison(value);
  assert.equal(JSON.stringify(value),before);
  assert.equal(r.mode,'shadow-candidate');
  assert.equal(r.invalid,true);
  assert.ok(r.fullBlocking>0);
  assert.ok(r.plannedCandidate<r.plannedFull);
  assert.equal(r.plannedFull,r.actual);
  assert.deepEqual(r.unexpectedOutside.map(x=>x.kind),['pixel-difference','missing-baseline','blocking']);
  assert.ok(r.actualMs.candidate<r.actualMs.full);
  assert.match(summary(r),/no tests skipped/);
  assert.match(summary(r),/Outside-candidate findings: \*\*3/);
});
test('completed pixel differences and first renders remain advisory but observed outside the candidate',()=>{
  const v=resultFixture();
  v.report.suites[0].specs.find(s=>s.id==='unrelated').tests[0].results=[pixel,missing];
  const r=shadowComparison({...v,exitCode:1});
  assert.equal(r.invalid,false);
  assert.deepEqual(r.unexpectedOutside.map(x=>x.kind),['pixel-difference','missing-baseline']);
});
test('incomplete, extra, global-error and no-result evidence cannot be mistaken for validation',()=>{
  for(const change of [
    v=>v.report.suites[0].specs.pop(),
    v=>v.report.suites[0].specs.push(spec('extra','new.spec.js',4,'snapshot: extra',[passed])),
    v=>v.report.errors=[{message:'browser boot failure'}],
    v=>v.report.suites[0].specs[0].tests[0].results=[],
    v=>v.report.suites[0].specs.forEach(s=>s.tests[0].results=[{status:'skipped'}]),
    v=>v.exitCode=2,
  ]){
    const v=resultFixture();
    v.report.suites[0].specs.find(s=>s.id==='unrelated').tests[0].results=[passed];
    change(v);
    const r=shadowComparison(v);
    assert.equal(r.invalid,true);
    assert.match(summary(r),/not usable for a pilot/);
  }
});
test('full scope has no omitted cases or projected savings',()=>{
  const v=resultFixture();v.files=[modified('app.html')];
  const r=shadowComparison(v);
  assert.equal(r.plannedFull,r.plannedCandidate);
  assert.equal(r.estimatedFullSeconds,r.estimatedCandidateSeconds);
  assert.deepEqual(r.unexpectedOutside,[]);
});
test('CI still invokes full shard selectors and original classifier; shadow never supplies filters',()=>{
  const ci=fs.readFileSync(path.join(__dirname,'../.github/workflows/ci.yml'),'utf8');
  assert.match(ci,/tests=\$\(node scripts\/e2e-shard-plan\.js "\$RUNNER_TEMP\/visual-list\.json" "\$VISUAL_PROJECT" "\$VISUAL_SHARD" 4\)/);
  assert.match(ci,/--update-snapshots=missing --retries=0 --workers=1 \$tests/);
  assert.match(ci,/node scripts\/visual-snapshot-plan\.js.*\|\| echo "::warning::/);
  assert.match(ci,/node scripts\/classify-visual-results\.js "visual-results-\$VISUAL_PROJECT-\$VISUAL_SHARD\.json" "\$status"/);
  assert.doesNotMatch(ci,/tests=\$\(node scripts\/visual-snapshot-plan/);
  assert.match(ci,/name: Visual snapshots \(desktop \+ mobile\)/);
});
