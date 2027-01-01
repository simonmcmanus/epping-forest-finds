'use strict';
// Shadow planning only: CI ALWAYS executes its original complete visual matrices.
// A candidate subset is evidence for a future pilot, never a filter supplied to
// Playwright. Unknown/shared/mixed changes and non-PR runs choose the full suite.
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {listedTests, locationDurations, planShards} = require('./e2e-shard-plan');
const {classifyVisualResults} = require('./classify-visual-results');

const DOMAIN_INPUTS = {
  admin: [
    'admin.html', 'css/admin.css', 'js/admin.js', 'js/admin-tools.js', 'js/admin-insights.js',
  ],
  marketing: [
    'index.html', 'assets/home/home.css', 'assets/home/story.css', 'assets/home/home.js', 'assets/home/story.js',
  ],
  catalogue: [
    'design-system/index.html', 'design-system/design-system.css', 'design-system/design-system.js',
    'design-system/contents.js', 'design-system/gamification.js', 'design-system/icon-catalogue.js',
    'design-system/field-guide-icons.html', 'design-system/stage.html', 'design-system/stage.js',
    'design-system/stage-sandbox.js', 'design-system/icon-inventory.json',
  ],
};

// Match entire suites, not selected individual screenshots. Shared public pages
// use the marketing CSS; beta sign-in touches admin and public flows. Mixed
// suites on changed test inputs always fall back to full, rather than guessing
// coverage from a changed line. New explicitly named admin/home suites are
// included when those domains are affected. Unknown source paths never narrow.
const DOMAIN_SUITES = {
  admin: [/^\d+-admin-.*\.spec\.js$/, /^58-beta-snapshots\.spec\.js$/, /^93-design-system\.spec\.js$/],
  marketing: [
    /^\d+-homepage(?:-.*)?\.spec\.js$/, /^\d+-public(?:-.*)?\.spec\.js$/,
    /^29-cookie-consent\.spec\.js$/, /^56-beta-access\.spec\.js$/, /^58-beta-snapshots\.spec\.js$/,
    /^69-beta-handoff\.spec\.js$/, /^69-consent-stage-snapshots\.spec\.js$/,
    /^136-contribute-coins\.spec\.js$/, /^38-screen-snapshots\.spec\.js$/,
  ],
  catalogue: [/^93-design-system\.spec\.js$/],
};

// Stable file + test-title contracts. Select every case declared at the same
// source location, because the real Playwright CLI uses file:line selectors.
// If a representative disappears or is renamed, the candidate fails open.
const CORE = [
  ['02-overview.spec.js', 'snapshot: overview state'],
  ['03-selection.spec.js', 'snapshot: tree detail view'],
  ['05-settings.spec.js', 'snapshot: settings screen'],
  ['19-search.spec.js', 'snapshot: search results with a town'],
  ['31-public-snapshots.spec.js', 'snapshot: homepage'],
  ['31-public-snapshots.spec.js', 'snapshot: homepage, dark colour scheme'],
  ['35-community-snapshots.spec.js', 'snapshot: community screen, signed out'],
  ['65-admin-overview.spec.js', 'snapshot: admin overview, populated'],
  ['80-walks-beta.spec.js', 'snapshot: walks page'],
  ['93-design-system.spec.js', 'snapshot: design system guide at rest'],
  ['137-places-map-3d.spec.js', 'snapshot: the whole forest in 3D, light'],
  ['137-places-map-3d.spec.js', 'snapshot: the whole forest in 3D, dark'],
];

function visualCases(report, project) {
  if (!report || !Array.isArray(report.suites)) throw Error('Invalid Playwright report');
  const cases = [];
  function visit(suite) {
    for (const spec of suite.specs || []) for (const test of spec.tests || []) {
      if (test.projectName !== project) continue;
      if (!spec.id || !spec.file || !Number.isInteger(spec.line) || !spec.title) throw Error('Missing test identity or location');
      cases.push({id: spec.id, file: spec.file, line: spec.line, title: spec.title, test, location: `${spec.file}:${spec.line}`});
    }
    for (const child of suite.suites || []) visit(child);
  }
  for (const s of report.suites) visit(s);
  if (new Set(cases.map(c => c.id)).size !== cases.length) throw Error('Duplicate test identities');
  return cases;
}

function parseChangedFiles(output) {
  if (typeof output !== 'string' || !output.endsWith('\0')) throw Error('Unrecognised git diff');
  const fields = output.slice(0, -1).split('\0');
  if (fields.length % 2) throw Error('Incomplete git diff');
  const files = [];
  for (let i = 0; i < fields.length; i += 2) files.push({status: fields[i], path: fields[i + 1]});
  return files;
}
function changedFiles(event) {
  if (event !== 'pull_request') return null;
  try {
    return parseChangedFiles(execFileSync('git', ['diff', '--name-status', '--no-renames', '-z', 'HEAD^1', 'HEAD'], {encoding:'utf8'}));
  } catch { return null; }
}

function candidatePlan(cases, project, event, files) {
  const full = reason => ({mode:'full', reason, domain:null, ids:cases.map(c=>c.id)});
  if (event !== 'pull_request') return full('Non-PR, scheduled, main or manual run');
  if (!Array.isArray(files) || !files.length) return full('Unknown or empty change scope');
  const affected = new Set();
  for (const f of files) {
    if (f?.status !== 'M' || typeof f.path !== 'string') return full('Added, deleted, renamed or unknown path');
    const domains = Object.entries(DOMAIN_INPUTS).filter(([,paths]) => paths.includes(f.path));
    if (domains.length !== 1) return full('Shared or unknown input');
    affected.add(domains[0][0]);
  }
  if (affected.size !== 1) return full('Mixed domains');
  const domain = [...affected][0];
  const locationSet = new Set();
  for (const [file, title] of CORE) {
    const matches = cases.filter(c => c.file === file && c.title === title);
    if (matches.length !== 1) return full(`Core representative missing or ambiguous: ${file}, ${title}`);
    locationSet.add(matches[0].location);
  }
  const domainCases = cases.filter(c=>DOMAIN_SUITES[domain].some(pattern=>pattern.test(c.file)));
  if (!domainCases.length) return full('No affected-domain snapshots in list');
  for (const c of domainCases) locationSet.add(c.location);
  const ids = cases.filter(c=>locationSet.has(c.location)).map(c=>c.id);
  if (!ids.length) return full('Empty candidate');
  return {mode:'shadow-candidate', reason:'Single explicitly scoped domain plus all core representatives and source-line siblings', domain, ids};
}

// Use the same duration weights as the current full shard planner. This is
// estimated runner work, not a promise of wall-clock improvement.
function shadowComparison({list,report,project,shard,total,event,files,durations,exitCode=0}) {
  const cases = visualCases(list,project);
  if (!cases.length) throw Error('No listed visual tests');
  if (!Number.isInteger(shard) || shard < 1 || shard > total) throw Error('Invalid shard');
  const tests = listedTests(list,project);
  const fullPlan = planShards(tests,durations,total);
  const locations = new Set(fullPlan[shard-1]);
  const plan = candidatePlan(cases,project,event,files);
  const candidate = new Set(plan.ids);
  const expected = cases.filter(c=>locations.has(c.location));
  const expectedIds = new Set(expected.map(c=>c.id));
  const actual = visualCases(report,project);
  const actualIds = new Set(actual.map(c=>c.id));
  const missingExpected = expected.filter(c=>!actualIds.has(c.id)).map(c=>c.id);
  const unexpected = actual.filter(c=>!expectedIds.has(c.id)).map(c=>c.id);
  const fullVerdict = classifyVisualResults(report,exitCode);
  const invalid = missingExpected.length > 0 || unexpected.length > 0 || fullVerdict.blocking.length > 0;
  const unexpectedOutside = [];
  const actualMs = {full:0,candidate:0};
  let attempts = 0;
  for (const c of actual) {
    const results = c.test.results || [];
    if (!results.length) {
      if (!candidate.has(c.id)) unexpectedOutside.push({file:c.file,title:c.title,kind:'no-result'});
      continue;
    }
    for (const result of results) {
      attempts++;
      const ms = Number.isFinite(result.duration) && result.duration > 0 ? result.duration : 0;
      actualMs.full += ms;
      if (candidate.has(c.id)) actualMs.candidate += ms;
    }
    if (!candidate.has(c.id)) {
      // Exactly the existing classifier's judgement for a completed case.
      const verdict=classifyVisualResults({suites:[{specs:[{title:c.title,tests:[c.test]}]}]},0);
      for (const [kind,items] of [['pixel-difference',verdict.differences],['missing-baseline',verdict.missing || []],['blocking',verdict.blocking]]) {
        // All-skipped single-case reports are valid if the overall full run
        // had comparisons. The existing full classifier owns that invariant.
        if (kind==='blocking' && results.every(r=>r.status==='skipped')) continue;
        if (items.length) unexpectedOutside.push({file:c.file,title:c.title,kind});
      }
    }
  }
  const {groups}=locationDurations(tests,durations);
  const chosen = expected.filter(c=>candidate.has(c.id));
  const chosenLocations=new Set(chosen.map(c=>c.location));
  return {
    mode:plan.mode,reason:plan.reason,domain:plan.domain,project,shard,total,
    plannedFull:expected.length,plannedCandidate:chosen.length,actual:actual.length,attempts,
    estimatedFullSeconds:[...locations].reduce((s,loc)=>s+groups.get(loc),0),
    estimatedCandidateSeconds:[...chosenLocations].reduce((s,loc)=>s+groups.get(loc),0),
    actualMs,invalid,fullBlocking:fullVerdict.blocking.length,missingExpected,unexpected,unexpectedOutside,
  };
}

function summary(r) {
  const clean = value => String(value).replace(/[\r\n|]/g,' ').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const rows = [
    '### Visual coverage shadow comparison (no tests skipped)',
    `**Executed**: original full shard ${r.project} ${r.shard}/${r.total}. **Candidate**: ${r.mode} (${clean(r.domain || 'all domains')}). ${clean(r.reason)}.`,
    '',
    '| | Full | Candidate (not executed) |',
    '|---|---:|---:|',
    `| Planned test identities | ${r.plannedFull} | ${r.plannedCandidate} |`,
    `| Estimated runner work | ${Math.round(r.estimatedFullSeconds)}s | ${Math.round(r.estimatedCandidateSeconds)}s |`,
    `| Observed test-duration sum | ${Math.round(r.actualMs.full/1000)}s | ${Math.round(r.actualMs.candidate/1000)}s |`,
    '',
    `Actual full report: ${r.actual} identities; ${r.attempts} attempts; ${r.fullBlocking} blocking full-report findings. ${r.invalid ? 'Incomplete, mismatched or blocking full evidence: not usable for a pilot.' : 'All expected identities present.'}`,
    `Outside-candidate findings: **${r.unexpectedOutside.length}**. Every finding still has the original full-run evidence; this report does not change the check or publisher.`,
  ];
  for (const c of r.unexpectedOutside.slice(0,30)) rows.push(`- ${clean(c.kind)}: ${clean(c.file)} — ${clean(c.title)}`);
  if (r.unexpectedOutside.length>30) rows.push(`- Plus ${r.unexpectedOutside.length-30} more (see full report).`);
  return rows.join('\n')+'\n';
}
if (require.main===module) {
  const [listPath,reportPath,project,shard,total,event,rawExit]=process.argv.slice(2);
  try {
    const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
    const exitCode=Number(rawExit);
    if (!Number.isInteger(exitCode) || exitCode<0) throw Error('Missing or invalid Playwright exit status');
    const r=shadowComparison({list:read(listPath),report:read(reportPath),project,shard:Number(shard),total:Number(total),event,exitCode,
      files:changedFiles(event),durations:read(path.join(__dirname,'e2e-shard-durations.json'))});
    const report=summary(r);
    console.log(report);
    if(process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,report);
  } catch(error) {
    console.error('Visual shadow report unavailable: '+error.message);
    process.exitCode=1;
  }
}
module.exports={DOMAIN_INPUTS,DOMAIN_SUITES,CORE,visualCases,parseChangedFiles,candidatePlan,shadowComparison,summary};
