const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { render } = require('../.github/scripts/render-visual-section.cjs');
const Reporter = require('../.github/scripts/visual-reporter.cjs');
const { mergeProject } = require('../.github/scripts/merge-visual-evidence.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'visual-review-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
const options = { repository: 'owner/repo', sha: 'tested-sha', runUrl: 'https://github.com/owner/repo/actions/runs/123' };
function manifest(root, project, tests, added = []) {
  const dir = path.join(root, `visual-evidence-${project}`);
  fs.mkdirSync(dir, { recursive: true });
  for (const item of [...tests.flatMap((test) => test.images), ...added]) fs.writeFileSync(path.join(dir, item.file), item.file);
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ version: 1, project, status: 'failed', tests, added }));
}

test('review shows added screenshots, final differences and failed captures with device and revision context', (t) => {
  const root = fixture(t);
  manifest(root, 'mobile', [
    { name: 'search', status: 'failed', images: [
      { name: 'search-actual.png', file: 'actual.png' },
      { name: 'search-expected.png', file: 'before.png' },
      { name: 'search-diff.png', file: 'diff.png' },
    ] },
    { name: 'setup timed out', status: 'failed', images: [] },
    { name: 'map', status: 'passed', flaky: true, images: [] },
  ], [{ name: 'new-screen-mobile-linux.png', file: 'new.png' }]);
  manifest(root, 'desktop', [{ name: 'search', status: 'passed', images: [] }]);
  const output = path.join(root, 'published');
  const section = render(root, output, options);
  assert.match(section, /tested-sha/);
  assert.match(section, /1 changed · 1 added screenshots · 1 flaky · 1 failed captures/);
  assert.match(section, /new-screen-mobile-linux.png/);
  assert.match(section, /Capture failed/);
  assert.match(section, /Before/);
  assert.match(section, /<summary>Pixel diffs/);
  assert.match(section, /\*\*desktop:\*\* 1 passed/);
  assert.equal(fs.readdirSync(output).length, 4);
  assert.deepEqual(fs.readdirSync(output).map((file) => fs.readFileSync(path.join(output, file), 'utf8')).sort(), ['actual.png', 'before.png', 'diff.png', 'new.png']);
});

// These assertions exercise the generated GitHub publication contract, not renderer source.
function comparisonRows(section) {
  return [...section.matchAll(/<tr><th colspan="2" align="left">([^<]*)<\/th><\/tr>\s*<tr>(.*?)<\/tr>/gs)]
    .map((match) => ({ label: match[1], cells: [...match[2].matchAll(/<td([^>]*)>(.*?)<\/td>/gs)] }));
}

test('changed and added screenshots publish equally sized top-aligned linked comparisons on both devices', (t) => {
  const root = fixture(t);
  for (const project of ['mobile', 'desktop']) {
    manifest(root, project, [
      { name: 'search', status: 'failed', images: [
        { name: 'search-actual.png', file: 'actual.png' },
        { name: 'search-expected.png', file: 'before.png' },
      ] },
      { name: 'missing baseline', status: 'failed', images: [
        { name: 'missing-actual.png', file: 'missing.png' },
      ] },
      { name: 'failed capture', status: 'failed', images: [] },
    ], [{ name: `added-${project}-linux.png`, file: 'added.png' }]);
  }
  const output = path.join(root, 'published');
  const rows = comparisonRows(render(root, output, options));
  assert.deepEqual(rows.map((row) => row.label), [
    'search', 'missing', 'failed capture', 'added-mobile-linux.png',
    'search', 'missing', 'failed capture', 'added-desktop-linux.png',
  ], 'screen labels have their own rows, separate from the image columns');
  let thumbnails = 0;
  for (const row of rows) {
    assert.equal(row.cells.length, 2);
    for (const cell of row.cells) {
      assert.match(cell[1], /\bvalign="top"/);
      assert.match(cell[1], /\bwidth="50%"/);
      for (const image of cell[2].matchAll(/<a href="([^"]*)"><img ([^>]+)><\/a>/g)) {
        thumbnails++;
        const attributes = Object.fromEntries([...image[2].matchAll(/([a-z]+)="([^"]*)"/g)].map((attribute) => [attribute[1], attribute[2]]));
        assert.equal(attributes.width, '360');
        assert.equal(attributes.height, undefined, 'height remains intrinsic to preserve the aspect ratio');
        assert.equal(attributes.src, image[1], 'thumbnail opens the same full-resolution image');
        assert.match(attributes.alt, /^(Before|After)$/);
        assert.match(image[1], /^https:\/\/raw\.githubusercontent\.com\/owner\/repo\/__VISUAL_SHA__\/pr-[^/]+\/(mobile|desktop)-\d+\.png$/);
        const file = image[1].split('/').pop();
        assert.ok(fs.existsSync(path.join(output, file)), 'linked image is published');
      }
    }
  }
  assert.equal(thumbnails, 8, 'before, after, missing-baseline actual, and added images for each device');
  assert.match(rows[1].cells[0][2], /Baseline unavailable/);
  assert.match(rows[2].cells[0][2], /Capture failed/);
  assert.match(rows[3].cells[0][2], /Added/);
});

test('HTML publication treats entity syntax and quotes in labels and capture errors as literal text', (t) => {
  const root = fixture(t);
  const untrusted = `&lt;img src=x onerror="alert('x')"&gt; @someone`;
  manifest(root, 'mobile', [
    { name: untrusted, status: 'failed', images: [] },
    { name: 'changed', status: 'failed', images: [
      { name: `${untrusted}-expected.png`, file: 'before.png' },
      { name: `${untrusted}-actual.png`, file: 'actual.png' },
    ] },
  ], [{ name: untrusted, file: 'added.png' }]);
  const manifestPath = path.join(root, 'visual-evidence-mobile', 'manifest.json');
  const data = JSON.parse(fs.readFileSync(manifestPath));
  data.errors = [untrusted];
  fs.writeFileSync(manifestPath, JSON.stringify(data));
  const rows = comparisonRows(render(root, path.join(root, 'published'), options));
  const escaped = '&amp;lt;img src=x onerror=&quot;alert(&#39;x&#39;)&quot;&amp;gt; ＠someone';
  assert.equal(rows.length, 4);
  assert.equal(rows[0].label, 'Capture setup');
  assert.equal(rows[0].cells[0][2], `<strong>Failed:</strong> ${escaped}`);
  assert.deepEqual(rows.slice(1).map((row) => row.label), [escaped, escaped, escaped]);
});

test('missing or invalid artifacts explicitly replace results with unavailable evidence', (t) => {
  const root = fixture(t);
  const section = render(root, path.join(root, 'published'), options);
  assert.match(section, /mobile: capture unavailable/);
  assert.match(section, /desktop: capture unavailable/);
  assert.doesNotMatch(section, /!\[/);
  manifest(root, 'mobile', [], [{ name: 'new screen', file: 'missing.png' }]);
  fs.unlinkSync(path.join(root, 'visual-evidence-mobile', 'missing.png'));
  assert.match(render(root, path.join(root, 'published-again'), options), /mobile: capture unavailable/);
});

test('untrusted artifact paths cannot read outside their evidence directory', (t) => {
  const root = fixture(t);
  const dir = path.join(root, 'visual-evidence-mobile');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ version: 1, project: 'mobile', status: 'passed', tests: [], added: [{ name: 'unsafe', file: '../secret.png' }] }));
  assert.match(render(root, path.join(root, 'published'), options), /mobile: capture unavailable/);
});

test('reporter treats new baselines as reviewable evidence rather than a failed run', (t) => {
  const root = fixture(t);
  const originalCwd = process.cwd();
  const originalEnv = { VISUAL_PROJECT: process.env.VISUAL_PROJECT, VISUAL_EVIDENCE_DIR: process.env.VISUAL_EVIDENCE_DIR };
  t.after(() => {
    process.chdir(originalCwd);
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  execFileSync('git', ['init', '--quiet', root]);
  process.chdir(root);
  process.env.VISUAL_PROJECT = 'mobile';
  process.env.VISUAL_EVIDENCE_DIR = path.join(root, 'visual-evidence-mobile');
  fs.mkdirSync('test/e2e/__screenshots__', { recursive: true });
  const actual = path.join(root, 'actual.png');
  fs.writeFileSync(actual, 'new screenshot');
  const reporter = new Reporter();
  reporter.onTestEnd(
    { id: 'new-baseline', expectedStatus: 'passed', titlePath: () => ['root', 'new baseline'] },
    {
      status: 'failed',
      attachments: [{ name: 'screen-actual.png', path: actual }],
      errors: [{ message: "A snapshot doesn't exist at test/e2e/__screenshots__/new-mobile-linux.png, writing actual." }],
    },
  );
  reporter.onEnd({ status: 'failed' });
  const report = JSON.parse(fs.readFileSync(path.join(process.env.VISUAL_EVIDENCE_DIR, 'manifest.json')));
  assert.equal(report.status, 'passed');
  assert.equal(report.tests[0].missingBaseline, true);
});

test('reporter keeps completed pixel differences advisory while preserving their evidence', (t) => {
  const root = fixture(t);
  const originalCwd = process.cwd();
  const originalEnv = { VISUAL_PROJECT: process.env.VISUAL_PROJECT, VISUAL_EVIDENCE_DIR: process.env.VISUAL_EVIDENCE_DIR };
  t.after(() => {
    process.chdir(originalCwd);
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  execFileSync('git', ['init', '--quiet', root]);
  process.chdir(root);
  process.env.VISUAL_PROJECT = 'mobile';
  process.env.VISUAL_EVIDENCE_DIR = path.join(root, 'visual-evidence-mobile');
  fs.mkdirSync('test/e2e/__screenshots__', { recursive: true });
  const actual = path.join(root, 'actual.png');
  fs.writeFileSync(actual, 'changed screenshot');
  const reporter = new Reporter();
  reporter.onTestEnd(
    { id: 'pixel-difference', expectedStatus: 'passed', titlePath: () => ['root', 'pixel difference'] },
    {
      status: 'failed',
      attachments: [{ name: 'screen-actual.png', contentType: 'image/png', path: actual }],
      errors: [{ message: 'expect(page).toHaveScreenshot("screen.png") failed: 12 pixels (ratio 0.01 of all image pixels) are different.' }],
    },
  );
  reporter.onEnd({ status: 'failed' });
  const report = JSON.parse(fs.readFileSync(path.join(process.env.VISUAL_EVIDENCE_DIR, 'manifest.json')));
  assert.equal(report.status, 'passed');
  assert.equal(report.tests[0].pixelDifference, true);
});

test('reporter marks an ordinary completed run as passed', (t) => {
  const root = fixture(t);
  const originalCwd = process.cwd();
  const originalEnv = { VISUAL_PROJECT: process.env.VISUAL_PROJECT, VISUAL_EVIDENCE_DIR: process.env.VISUAL_EVIDENCE_DIR };
  t.after(() => {
    process.chdir(originalCwd);
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  execFileSync('git', ['init', '--quiet', root]);
  process.chdir(root);
  process.env.VISUAL_PROJECT = 'desktop';
  process.env.VISUAL_EVIDENCE_DIR = path.join(root, 'visual-evidence-desktop');
  fs.mkdirSync('test/e2e/__screenshots__', { recursive: true });
  const reporter = new Reporter();
  reporter.onTestEnd(
    { id: 'completed', expectedStatus: 'passed', titlePath: () => ['root', 'completed'] },
    { status: 'passed', attachments: [], errors: [] },
  );
  reporter.onEnd({ status: 'passed' });
  const report = JSON.parse(fs.readFileSync(path.join(process.env.VISUAL_EVIDENCE_DIR, 'manifest.json')));
  assert.equal(report.status, 'passed');
});

test('reporter keeps interrupted runs failed even after earlier tests passed', (t) => {
  const root = fixture(t);
  const originalCwd = process.cwd();
  const originalEnv = { VISUAL_PROJECT: process.env.VISUAL_PROJECT, VISUAL_EVIDENCE_DIR: process.env.VISUAL_EVIDENCE_DIR };
  t.after(() => {
    process.chdir(originalCwd);
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  execFileSync('git', ['init', '--quiet', root]);
  process.chdir(root);
  process.env.VISUAL_PROJECT = 'mobile';
  process.env.VISUAL_EVIDENCE_DIR = path.join(root, 'visual-evidence-mobile');
  fs.mkdirSync('test/e2e/__screenshots__', { recursive: true });
  const reporter = new Reporter();
  reporter.onTestEnd(
    { id: 'completed-before-stop', expectedStatus: 'passed', titlePath: () => ['root', 'completed'] },
    { status: 'passed', attachments: [], errors: [] },
  );
  reporter.onEnd({ status: 'interrupted' });
  const report = JSON.parse(fs.readFileSync(path.join(process.env.VISUAL_EVIDENCE_DIR, 'manifest.json')));
  assert.equal(report.status, 'failed');
});

test('reporter retains final retry outcome and images without collisions, and includes generated baselines', (t) => {
  const root = fixture(t);
  const originalCwd = process.cwd();
  const originalEnv = { VISUAL_PROJECT: process.env.VISUAL_PROJECT, VISUAL_EVIDENCE_DIR: process.env.VISUAL_EVIDENCE_DIR };
  t.after(() => {
    process.chdir(originalCwd);
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  execFileSync('git', ['init', '--quiet', root]);
  process.chdir(root);
  process.env.VISUAL_PROJECT = 'mobile';
  process.env.VISUAL_EVIDENCE_DIR = path.join(root, 'visual-evidence-mobile');
  fs.mkdirSync('test/e2e/__screenshots__', { recursive: true });
  fs.writeFileSync('test/e2e/__screenshots__/existing-mobile-linux.png', 'existing');
  execFileSync('git', ['add', '.']);
  const reporter = new Reporter();
  fs.writeFileSync('test/e2e/__screenshots__/added-mobile-linux.png', 'new image');
  const spec = (id) => ({ id, expectedStatus: 'passed', titlePath: () => ['root', id] });
  const attempt = (status, text, retry = 0) => {
    fs.writeFileSync('actual.png', text);
    return { status, retry, attachments: [{ name: 'screen-actual.png', path: path.join(root, 'actual.png') }] };
  };
  reporter.onTestEnd(spec('flaky'), attempt('failed', 'stale'));
  reporter.onTestEnd(spec('persistent'), attempt('failed', 'first attempt'));
  reporter.onTestEnd(spec('persistent'), attempt('failed', 'final attempt', 1));
  reporter.onTestEnd(spec('another'), attempt('failed', 'another screen'));
  reporter.onTestEnd(spec('flaky'), { status: 'passed', retry: 1, attachments: [] });
  reporter.onError({ message: 'web server exited unexpectedly' });
  reporter.onEnd({ status: 'failed' });
  const report = JSON.parse(fs.readFileSync(path.join(process.env.VISUAL_EVIDENCE_DIR, 'manifest.json')));
  assert.equal(report.tests.find((test) => test.name === 'flaky').status, 'passed');
  assert.equal(report.tests.find((test) => test.name === 'flaky').flaky, true);
  assert.deepEqual(report.added.map((item) => item.name), ['added-mobile-linux.png']);
  const published = path.join(root, 'published');
  const section = render(root, published, options);
  assert.match(section, /1 flaky/);
  assert.match(section, /web server exited unexpectedly/);
  assert.match(section, /1 failed captures/);
  const contents = fs.readdirSync(published).map((file) => fs.readFileSync(path.join(published, file), 'utf8')).sort();
  assert.deepEqual(contents, ['another screen', 'final attempt', 'new image']);
});

const { updateDescription, resetStale } = require('../.github/scripts/update-visual-description.cjs');
function githubFixture() {
  const pr = { state: 'open', head: { sha: 'current', repo: { full_name: 'owner/repo' } }, body: 'Human summary\n\n<!-- preview-links:start -->\nhttps://preview.example/app?nuke=true\n<!-- preview-links:end -->\n<!-- visual-failures:start -->\nold screenshots\n<!-- visual-failures:end -->' };
  const updates = [];
  return { pr, updates, github: { rest: { pulls: {
    get: async () => ({ data: { ...pr } }),
    update: async (request) => { updates.push(request); pr.body = request.body; }, listFiles: () => {},
  } }, paginate: async () => [] } };
}
const context = { repo: { owner: 'owner', repo: 'repo' } };
test('a push during publication prevents stale screenshots from updating the description', async () => {
  const fixture = githubFixture();
  await updateDescription({ ...fixture, context, prNumber: 1, expectedSha: 'older-head', section: 'outdated render' });
  assert.equal(fixture.updates.length, 0);
  fixture.github.paginate = async () => { fixture.pr.head = { ...fixture.pr.head, sha: 'newer-head' }; return []; };
  await updateDescription({ ...fixture, context, prNumber: 1, expectedSha: 'current', section: 'outdated render' });
  assert.equal(fixture.updates.length, 0);
});
test('current evidence replaces old screenshots and preserves human text and the preview block verbatim', async () => {
  const fixture = githubFixture();
  const preview = fixture.pr.body.match(/<!-- preview-links:start -->[\s\S]*?<!-- preview-links:end -->/)[0];
  await updateDescription({ ...fixture, context, prNumber: 1, expectedSha: 'current', section: 'mobile: capture unavailable' });
  assert.equal(fixture.updates.length, 1);
  assert.ok(fixture.updates[0].body.includes(preview));
  assert.match(fixture.updates[0].body, /Human summary/);
  assert.match(fixture.updates[0].body, /capture unavailable/);
  assert.doesNotMatch(fixture.updates[0].body, /old screenshots/);
});

test('untrusted screenshot names and capture errors cannot notify GitHub users or teams', (t) => {
  const root = fixture(t);
  manifest(root, 'mobile', [
    { name: '@someone setup', status: 'failed', images: [] },
    { name: 'map', status: 'failed', images: [{ name: '@org/team-map-actual.png', file: 'map.png' }] },
  ], [{ name: '@another-user-screen.png', file: 'added.png' }]);
  const section = render(root, path.join(root, 'published'), options);
  assert.doesNotMatch(section, /@(someone|org|another-user)/);
  assert.match(section, /＠someone/);
  assert.match(section, /＠org\/team-map/);
  assert.match(section, /＠another-user/);
});

test('a preview update during file pagination is preserved while fresh evidence is still published', async () => {
  const fixture = githubFixture();
  fixture.github.paginate = async () => {
    fixture.pr.body = fixture.pr.body.replace('https://preview.example/app?nuke=true', 'https://new-preview.example/app?nuke=true') + '\nNew human notes';
    return [];
  };
  await updateDescription({ ...fixture, context, prNumber: 1, expectedSha: 'current', section: 'fresh comparisons' });
  assert.equal(fixture.updates.length, 1);
  assert.match(fixture.pr.body, /new-preview.example/);
  assert.match(fixture.pr.body, /New human notes/);
  assert.match(fixture.pr.body, /fresh comparisons/);
});

test('a publisher retries when another writer replaces its visual section', async () => {
  const fixture = githubFixture();
  const originalBody = fixture.pr.body;
  fixture.github.rest.pulls.update = async (request) => {
    fixture.updates.push(request);
    fixture.pr.body = fixture.updates.length === 1 ? originalBody + '\nNetlify ready' : request.body;
  };
  await updateDescription({ ...fixture, context, prNumber: 1, expectedSha: 'current', section: 'fresh comparisons' });
  assert.equal(fixture.updates.length, 2);
  assert.match(fixture.pr.body, /Netlify ready/);
  assert.match(fixture.pr.body, /fresh comparisons/);
});

test('persistent concurrent writers cause an explicit failure after three publication attempts', async () => {
  const fixture = githubFixture();
  fixture.github.rest.pulls.update = async (request) => { fixture.updates.push(request); };
  await assert.rejects(updateDescription({ ...fixture, context, prNumber: 1, expectedSha: 'current', section: 'fresh comparisons' }), /three concurrent PR body edits/);
  assert.equal(fixture.updates.length, 3);
});

test('malformed test entries and nonstring image paths are reported as unavailable capture evidence', (t) => {
  const root = fixture(t);
  const dir = path.join(root, 'visual-evidence-mobile');
  fs.mkdirSync(dir);
  const malformed = [
    { tests: [null], added: [] },
    { tests: [{ name: 'map', status: 'failed', images: [{ name: 'map-actual.png', file: ['map.png'] }] }], added: [] },
    { tests: [], added: [{ name: 'new map', file: ['map.png'] }] },
  ];
  for (const [index, fields] of malformed.entries()) {
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ version: 1, project: 'mobile', status: 'failed', ...fields }));
    const section = render(root, path.join(root, `published-${index}`), options);
    assert.match(section, /mobile: capture unavailable/);
    assert.doesNotMatch(section, /!\[/);
  }
});

function staleFixture(testedSha, files = []) {
  const fixture = githubFixture();
  fixture.pr.head.sha = 'newhead1234567';
  fixture.pr.base = { sha: 'basesha', repo: { full_name: 'owner/repo' } };
  fixture.pr.body = [
    'Human summary',
    '<!-- visual-diffs:start -->\n### Visual changes\n\n| old | row |\n<!-- visual-diffs:end -->',
    `<!-- visual-failures:start -->\n### Visual review\n\nTested commit: \`${testedSha}\` · old screenshots\n<!-- visual-failures:end -->`,
  ].join('\n\n');
  fixture.github.paginate = async () => files;
  return fixture;
}
test('a push replaces screenshots from an earlier commit with a pending notice and rebuilds the changes table', async () => {
  const fixture = staleFixture('oldhead7654321', [{ filename: 'test/e2e/__screenshots__/home.png', status: 'modified' }]);
  await resetStale({ ...fixture, context, prNumber: 1, expectedSha: 'newhead1234567' });
  assert.doesNotMatch(fixture.pr.body, /old screenshots|old \| row/);
  assert.match(fixture.pr.body, /Pending: no visual run has finished on commit `newhead1234567`/);
  assert.match(fixture.pr.body, /\/newhead1234567\/test\/e2e\/__screenshots__\/home\.png/);
  assert.match(fixture.pr.body, /Human summary/);
});
test('evidence already stamped with the current commit is left untouched', async () => {
  const fixture = staleFixture('newhead1234567');
  const before = fixture.pr.body.replace(/<!-- visual-diffs:start -->[\s\S]*?<!-- visual-diffs:end -->/, '<!-- visual-diffs:start -->\n\n<!-- visual-diffs:end -->');
  fixture.pr.body = before;
  await resetStale({ ...fixture, context, prNumber: 1, expectedSha: 'newhead1234567' });
  assert.match(fixture.pr.body, /Tested commit: `newhead1234567` · old screenshots/);
  assert.doesNotMatch(fixture.pr.body, /Pending/);
  assert.equal(fixture.updates.length, 0);
});
test('evidence stamped with a short prefix of the current commit (7+ characters) is left untouched', async () => {
  const fixture = staleFixture('newhead');
  fixture.pr.body = fixture.pr.body.replace(/<!-- visual-diffs:start -->[\s\S]*?<!-- visual-diffs:end -->/, '<!-- visual-diffs:start -->\n\n<!-- visual-diffs:end -->');
  await resetStale({ ...fixture, context, prNumber: 1, expectedSha: 'newhead1234567' });
  assert.match(fixture.pr.body, /Tested commit: `newhead` · old screenshots/);
  assert.doesNotMatch(fixture.pr.body, /Pending/);
  assert.equal(fixture.updates.length, 0);
});
test('a visual review block with no commit stamp is left untouched', async () => {
  const fixture = staleFixture('oldhead7654321');
  fixture.pr.body = fixture.pr.body.replace(/Tested commit: `oldhead7654321` · /, '');
  fixture.pr.body = fixture.pr.body.replace(/<!-- visual-diffs:start -->[\s\S]*?<!-- visual-diffs:end -->/, '<!-- visual-diffs:start -->\n\n<!-- visual-diffs:end -->');
  await resetStale({ ...fixture, context, prNumber: 1, expectedSha: 'newhead1234567' });
  assert.match(fixture.pr.body, /old screenshots/);
  assert.doesNotMatch(fixture.pr.body, /Pending/);
  assert.equal(fixture.updates.length, 0);
});
test('a pending notice for the current commit is not rewritten, and one for an older commit is replaced', async () => {
  const fixture = staleFixture('oldhead7654321');
  await resetStale({ ...fixture, context, prNumber: 1, expectedSha: 'newhead1234567' });
  const settled = fixture.updates.length;
  await resetStale({ ...fixture, context, prNumber: 1, expectedSha: 'newhead1234567' });
  assert.equal(fixture.updates.length, settled);
  assert.match(fixture.pr.body, /Pending: no visual run has finished on commit `newhead1234567`/);
  fixture.pr.head.sha = 'newerhead7654321';
  await resetStale({ ...fixture, context, prNumber: 1, expectedSha: 'newerhead7654321' });
  assert.match(fixture.pr.body, /commit `newerhead7654321`/);
  assert.doesNotMatch(fixture.pr.body, /commit `newhead1234567`/);
});
test('a pending notice is replaced by fresh evidence stamped with the current commit', async () => {
  const fixture = staleFixture('oldhead7654321');
  await resetStale({ ...fixture, context, prNumber: 1, expectedSha: 'newhead1234567' });
  assert.match(fixture.pr.body, /Pending: no visual run/);
  await updateDescription({ ...fixture, context, prNumber: 1, expectedSha: 'newhead1234567', section: '### Visual review\n\nTested commit: `newhead1234567` · fresh screenshots' });
  assert.match(fixture.pr.body, /fresh screenshots/);
  assert.doesNotMatch(fixture.pr.body, /Pending/);
  assert.match(fixture.pr.body, /Human summary/);
});
test('the stale reset skips a closed PR and a head that has moved on', async () => {
  const fixture = staleFixture('oldhead7654321');
  const original = fixture.pr.body;
  await resetStale({ ...fixture, context, prNumber: 1, expectedSha: 'someone-elses-head' });
  fixture.pr.state = 'closed';
  await resetStale({ ...fixture, context, prNumber: 1, expectedSha: 'newhead1234567' });
  assert.equal(fixture.updates.length, 0);
  assert.equal(fixture.pr.body, original);
});
test('the stale reset does not add a visual review block to a description that has none', async () => {
  const fixture = staleFixture('oldhead7654321');
  fixture.pr.body = 'Human summary only';
  await resetStale({ ...fixture, context, prNumber: 1, expectedSha: 'newhead1234567' });
  assert.equal(fixture.pr.body, 'Human summary only');
  assert.equal(fixture.updates.length, 0);
});

test('shards that numbered their images alike publish as one device, each screen with its own images', (t) => {
  const root = fixture(t);
  const changed = (name) => ({ name, status: 'failed', images: [{ name: `${name}-actual.png`, file: '0.png' }, { name: `${name}-expected.png`, file: '1.png' }] });
  for (const [shard, name] of [[1, 'search'], [2, 'settings']]) {
    manifest(root, `mobile-${shard}`, [changed(name), { name: 'map', status: 'passed', images: [] }],
      [{ name: `new-${name}-mobile-linux.png`, file: 'added-0.png' }]);
    for (const file of ['0.png', '1.png', 'added-0.png']) fs.writeFileSync(path.join(root, `visual-evidence-mobile-${shard}`, file), `${name} ${file}`);
  }
  mergeProject(root, 'mobile', 2);
  const output = path.join(root, 'published');
  const section = render(root, output, options);
  assert.match(section, /\*\*mobile:\*\* 2 changed · 2 added screenshots · 2 passed/);
  assert.deepEqual(comparisonRows(section).map((row) => row.label), ['search', 'settings', 'new-search-mobile-linux.png', 'new-settings-mobile-linux.png']);
  const published = fs.readdirSync(output).map((file) => fs.readFileSync(path.join(output, file), 'utf8')).sort();
  assert.deepEqual(published, ['search 0.png', 'search 1.png', 'search added-0.png', 'settings 0.png', 'settings 1.png', 'settings added-0.png']);
});

test('a shard that left no results is reported instead of the rest passing for the whole run', (t) => {
  const root = fixture(t);
  manifest(root, 'desktop-1', [{ name: 'map', status: 'passed', images: [] }]);
  mergeProject(root, 'desktop', 2);
  const section = render(root, path.join(root, 'published'), options);
  assert.match(section, /\*\*desktop:\*\* 1 failed captures · 1 passed\. Run status: \*\*failed\*\*/);
  assert.match(section, /Shard 2 of 2 left no results/);
});

// GitHub refuses to start a `pull_request_target` run in a public repository (startup_failure), so stale
// screenshots would never be cleared. A fork's `pull_request` token cannot write, so forks are skipped.
test('the stale screenshot reset is started by pushes GitHub will run, and skips forks', () => {
  const workflows = path.join(__dirname, '..', '.github', 'workflows');
  for (const file of fs.readdirSync(workflows)) {
    assert.doesNotMatch(fs.readFileSync(path.join(workflows, file), 'utf8'), /^\s*pull_request_target\s*:/m, file);
  }
  const reset = fs.readFileSync(path.join(workflows, 'reset-visual-evidence.yml'), 'utf8');
  assert.match(reset, /^ {2}pull_request:\n {4}types: \[opened, synchronize, reopened, ready_for_review\]$/m);
  assert.match(reset, /^ {4}if: github\.event\.pull_request\.head\.repo\.full_name == github\.repository$/m);
});

test('design system screenshots are neither published nor listed in the visual review, and other screenshots are unchanged', (t) => {
  const root = fixture(t);
  const shots = (stem, prefix) => ['expected', 'actual', 'diff'].map((kind) => ({ name: `${stem}-${kind}.png`, file: `${prefix}-${kind}.png` }));
  for (const project of ['mobile', 'desktop']) {
    manifest(root, project, [
      { name: 'design guide', status: 'failed', diffRatio: 0.2, images: shots('design-system-at-rest', 'guide') },
      // Too small to show with images, so it would otherwise be listed by name.
      { name: 'design icons', status: 'failed', diffRatio: 0.0001, images: shots('design-system-icons-dark', 'icons') },
      { name: 'search', status: 'failed', diffRatio: 0.1, images: shots('search', 'search') },
    ], [{ name: `design-system-new-${project}-linux.png`, file: 'added.png' }]);
  }
  const output = path.join(root, 'published');
  const section = render(root, output, options);
  assert.doesNotMatch(section, /design-system|not shown|added screenshots/);
  assert.deepEqual(comparisonRows(section).map((row) => row.label), ['search', 'search']);
  assert.equal(section.match(/\*\*(?:mobile|desktop):\*\* 1 changed\./g).length, 2);
  assert.deepEqual(fs.readdirSync(output).map((file) => fs.readFileSync(path.join(output, file), 'utf8')).sort(),
    ['search-actual.png', 'search-actual.png', 'search-diff.png', 'search-diff.png', 'search-expected.png', 'search-expected.png']);
});

test('a run where only design system screenshots changed reads as no visual changes', (t) => {
  const root = fixture(t);
  for (const project of ['mobile', 'desktop']) {
    manifest(root, project, [
      { name: 'design guide', status: 'failed', diffRatio: 0.2, images: [{ name: 'design-system-at-rest-actual.png', file: 'actual.png' }] },
      { name: 'home', status: 'passed', images: [] },
    ]);
  }
  const output = path.join(root, 'published');
  const section = render(root, output, options);
  assert.doesNotMatch(section, /design-system|<img|<table|not shown/);
  assert.equal(section.match(/\*\*(?:mobile|desktop):\*\* 1 passed\./g).length, 2);
  assert.deepEqual(fs.readdirSync(output), []);
});

test('the visual changes table leaves out design system baselines, and disappears when nothing else changed', async () => {
  const baseline = (name) => ({ filename: `test/e2e/__screenshots__/${name}.png`, status: 'modified' });
  const mixed = staleFixture('oldhead7654321', [baseline('design-system-at-rest-mobile-linux'), baseline('home')]);
  await resetStale({ ...mixed, context, prNumber: 1, expectedSha: 'newhead1234567' });
  assert.match(mixed.pr.body, /`home`/);
  assert.doesNotMatch(mixed.pr.body, /design-system/);

  const only = staleFixture('oldhead7654321', [baseline('design-system-at-rest-mobile-linux')]);
  await updateDescription({ ...only, context, prNumber: 1, expectedSha: 'newhead1234567', section: 'mobile: 1 passed' });
  assert.doesNotMatch(only.pr.body, /design-system|Visual changes|old \| row/);
});
