'use strict';
// One bounded, changed-domain smoke run before asking for the full CI fan-out.
// Full unit/E2E/visual checks are still the merge verdict. This is not a replacement.
const {spawnSync} = require('node:child_process');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const DOCS = /^(?:docs|plans|reviews)\/|^[^/]+\.md$/;
const smoke = (project, file, title) => ({project, file: `${file}.spec.js`, title});
const DOMAINS = {
  boot: {rules: [], units: [], smoke: [smoke('mobile', '01-boot-no-init-errors', 'boots the map without start-up script errors')]},
  navigation: {
    rules: [/^app\.html$/, /^css\/(?:inspector|nav|search|settings|base).*\.css$/, /^js\/(?:nav|router|search|settings|community|inspector|section-tabs).*\.js$/, /^test\/e2e\/(?:02-overview|03-selection|04-filters|05-settings|07-navigation|30-find-pages|65-community-points-hud|74-contrast-audit|137-places-map-3d)\.spec\.js$/],
    units: ['test/section-tabs.test.js'], smoke: [
      smoke('mobile', '02-overview', 'labelled navigation stays readable and separate'),
      smoke('mobile', '65-community-points-hud', 'at 320 px the pill stays on screen'),
      smoke('mobile', '65-community-points-hud', 'at 320 px with the text at 200% the pill stays on screen'),
      smoke('mobile', '74-contrast-audit', 'dark, reduced motion: a tab selected from the keyboard'),
      smoke('desktop', '137-places-map-3d', "the town's page is as it was served in every frame"),
      smoke('desktop', '137-places-map-3d', "a member of the beta has Community in the bar"),
      smoke('desktop', '07-navigation', 'the nav row stays reachable with a place selected, and the rail drops out of the order'),
      smoke('desktop', '30-find-pages', 'the top-level nav is real links that work with JavaScript disabled'),
    ],
  },
  map: {
    rules: [/^places-map\//, /^js\/(?:places-map|map|tilt).*\.js$/, /^data\/places-map\//, /^test\/e2e\/137-places-map-3d\.spec\.js$/],
    units: ['test/places-map-wayside.test.js'], smoke: [
      smoke('mobile', '137-places-map-3d', 'laid flat the forest, a town and a place'),
      smoke('mobile', '137-places-map-3d', 'from far off the woods stand'),
      smoke('desktop', '137-places-map-3d', 'from far off the woods stand'),
      smoke('desktop', '137-places-map-3d', 'on raised Walthamstow from close to'),
    ],
  },
  homepage: {
    rules: [/^index\.html$/, /^assets\/home\//, /^js\/(?:home|places-town-still).*\.js$/, /^css\/home.*\.css$/, /^scripts\/(?:sync-homepage-counts|render-places-map-stills)\.js$/, /^test\/e2e\/18-homepage.*\.spec\.js$/],
    units: ['test/home-counts.test.js'], smoke: [smoke('mobile', '18-homepage-story', 'on a slow line a page that is opened at the cows')],
  },
  walks: {
    rules: [/^js\/walk.*\.js$/, /^data\/walk/, /^test\/e2e\/(?:80-walks-beta|81-walk-.*|83-walk-events)\.spec\.js$/],
    units: ['test/walk-coin-chip.test.js'], smoke: [smoke('mobile', '80-walks-beta', "/walks: a walk card's badge picture is the same node after a new location fix"), smoke('mobile', '80-walks-beta', "/places/loughton/walks/: a walk card's badge picture is the same node after a new location fix")],
  },
  offline: {
    rules: [/^sw\.js$/, /^js\/(?:offline|places-map-offline).*\.js$/, /^test\/e2e\/(?:05-offline-save-status|99-loading-states)\.spec\.js$/],
    units: ['test/places-map-offline.test.js'], smoke: [smoke('mobile', '05-offline-save-status', 'going offline part way through says what is missing')],
  },
};
const BASE_UNITS = ['test/design-system.test.js', 'test/playwright-config.test.js', 'test/ci-preflight.test.js'];
function planFor(files) {
  const substantive = [...new Set(files || [])].filter(f => !DOCS.test(f));
  if (files?.length && !substantive.length) return {domains: [], units: [], smoke: [], unknown: []};
  const selected = new Set(['boot']);
  const unknown = substantive.filter(file => {
    const matches = Object.entries(DOMAINS).filter(([, domain]) => domain.rules.some(rule => rule.test(file)));
    matches.forEach(([name]) => selected.add(name));
    return !matches.length;
  });
  // Unknown/empty base or unclassified changes run the conservative full smoke set, not an empty plan.
  if (!substantive.length || unknown.length) Object.keys(DOMAINS).forEach(name => selected.add(name));
  const domains = Object.keys(DOMAINS).filter(name => selected.has(name));
  return {domains, unknown, units: [...new Set([...BASE_UNITS, ...domains.flatMap(name => DOMAINS[name].units)])], smoke: domains.flatMap(name => DOMAINS[name].smoke)};
}
function changedFiles(base = 'origin/main', run = spawnSync) {
  // Compare the branch's merge-base and the actual worktree (includes staged + unstaged), plus untracked files.
  const git = args => run('git', args, {cwd: ROOT, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024});
  const root = git(['merge-base', base, 'HEAD']);
  if (root.status !== 0) return null;
  const changed = git(['diff', '--no-renames', '--name-only', '-z', root.stdout.trim(), '--']);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z']);
  if (changed.status !== 0 || untracked.status !== 0) return null;
  return [...new Set((changed.stdout + untracked.stdout).split('\0').filter(Boolean))];
}
function browserArgs(plan, project) {
  const rows = plan.smoke.filter(t => t.project === project);
  if (!rows.length) return null;
  return {rows, args: ['node_modules/@playwright/test/cli.js', 'test', '--project', project, '--workers', '1', '--grep-invert', 'snapshot:', '--grep', rows.map(r => `(?:${r.title})`).join('|'), ...new Set(rows.map(r => `test/e2e/${r.file}`))]};
}
function listedSpecs(report) {
  const specs = [];
  const visit = suite => { specs.push(...(suite.specs || [])); (suite.suites || []).forEach(visit); };
  (report.suites || []).forEach(visit);
  return specs;
}
function matchedTests(report, rows, project) {
  const specs = listedSpecs(report);
  return rows.filter(row => !specs.some(spec => path.basename(spec.file) === row.file && new RegExp(row.title).test(spec.title) && spec.tests?.some(t => t.projectName === project)));
}
function command(args, {run = spawnSync, capture = false} = {}) {
  const result = run(process.execPath, args, {cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: capture ? 'pipe' : 'inherit'});
  if (result.error || result.status !== 0) throw new Error(`Preflight failed: ${args.join(' ')}${result.signal ? ` (${result.signal})` : ''}${capture ? `\n${result.stdout || ''}${result.stderr || ''}` : ''}`, {cause: result.error});
  return result.stdout;
}
function execute(plan, {listOnly = false, build = false, run = spawnSync} = {}) {
  if (!plan.units.length) return;
  if (!listOnly) {
    command(['--test', ...plan.units], {run});
    // CI mirrors the full suite build. Locally, Playwright's global setup generates the pages;
    // avoid stamping/stripping tracked assets in an actively edited checkout unless explicitly requested.
    if (build) {
      const result = run('npm', ['run', 'build'], {cwd: ROOT, stdio: 'inherit'});
      if (result.error || result.status !== 0) throw new Error('Preflight build failed', {cause: result.error});
    }
  }
  for (const project of ['mobile', 'desktop']) {
    const browser = browserArgs(plan, project);
    if (!browser) continue;
    const report = JSON.parse(command([...browser.args, '--list', '--reporter=json'], {run, capture: true}));
    const missing = matchedTests(report, browser.rows, project);
    if (missing.length) throw new Error(`Preflight smoke selection uncovered in ${project}: ${missing.map(t => t.title).join('; ')}`);
    const count = listedSpecs(report).flatMap(spec => spec.tests || []).filter(test => test.projectName === project).length;
    console.log(`Preflight ${project}: ${count} listed tests; every smoke rule matched.`);
    if (!listOnly) command(browser.args, {run});
  }
}
function main(args) {
  let base = 'origin/main', planOnly = false, listOnly = false, build = false, all = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--base' && args[i+1]) base = args[++i];
    else if (args[i] === '--all') all = true;
    else if (args[i] === '--plan') planOnly = true;
    else if (args[i] === '--list') listOnly = true;
    else if (args[i] === '--build') build = true;
    else throw new Error(`Unknown preflight argument: ${args[i]}`);
  }
  const files = all ? null : changedFiles(base);
  const plan = planFor(files);
  console.log(JSON.stringify({base, files, ...plan}, null, 2));
  if (!planOnly) execute(plan, {listOnly, build});
}
if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = {planFor, changedFiles, browserArgs, matchedTests, execute};
