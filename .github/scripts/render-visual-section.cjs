const fs = require('node:fs');
const path = require('node:path');
const escape = (value) => String(value).replace(/[\r\n|<>`\[\]]/g, ' ').replace(/@/g, '＠');

const html = (value) => escape(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
// Two equal-width columns: Before and After. Each screen's label sits on its own row above its images.
const cell = (content) => `<td valign="top" width="50%">${content}</td>`;
const label = (name) => `<tr><th colspan="2" align="left">${html(name)}</th></tr>`;
const share = (ratio) => (typeof ratio === 'number' ? `${(ratio * 100).toFixed(2)}% of pixels changed` : 'size of change not recorded');
// A change smaller than this share of the screenshot is not something a person would notice (a few stray
// antialiasing or font-hinting pixels). It stays out of the PR description and is listed by name only.
const MIN_VISIBLE_RATIO = 0.0015;
// Past this many changes the description lists the rest by name, so the largest ones are what gets read.
const MAX_SHOWN = 8;
// Files whose edits can move pixels in a snapshot. Starts from the "Files in this PR that can change a snapshot" step in ci.yml, plus beta.html and contribute/, and narrows scripts/ to the page generators.
const PIXEL_RELEVANT = /^(?:(?:index|app|admin|terms|beta)\.html|cookie-consent\.js|sw\.js|(?:css|js|data|assets|reports|netlify|contribute)\/.*|scripts\/(?:generate-|lib\/).*|test\/e2e\/__screenshots__\/.*)$/;
const touchesPixels = (files) => files.some((file) => PIXEL_RELEVANT.test(file));
// The design system page's screenshots (test/e2e/93-design-system.spec.js) never go into a PR description. The tests,
// their baselines and the report artifacts are unaffected.
const isDesignSystem = (name) => name.startsWith('design-system-');
const comparisonHeader = '<thead><tr><th width="50%">Before</th><th width="50%">After</th></tr></thead>';

// changedFiles: the PR's changed paths, or null when unknown (then nothing is filtered by scope).
function render(candidates, destination, {
  repository, sha, runUrl, prNumber = process.env.PR_NUMBER, changedFiles = null,
  minRatio = MIN_VISIBLE_RATIO, maxShown = MAX_SHOWN,
}) {
  const scoped = Array.isArray(changedFiles);
  const prTouchesPixels = !scoped || touchesPixels(changedFiles);
  fs.mkdirSync(destination, { recursive: true });
  const lines = ['### Visual review', '', `Tested commit: \`${sha}\` · [CI run and reports](${runUrl})`, ''];
  let imageIndex = 0;
  for (const project of ['mobile', 'desktop']) {
    const manifestPath = path.join(candidates, `visual-evidence-${project}`, 'manifest.json');
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch { /* Missing evidence must remain visible. */ }
    const validImage = (item) => item && typeof item === 'object' && !Array.isArray(item)
      && typeof item.name === 'string' && typeof item.file === 'string' && /^[\w-]+\.png$/.test(item.file)
      && fs.existsSync(path.join(path.dirname(manifestPath), item.file))
      && fs.lstatSync(path.join(path.dirname(manifestPath), item.file)).isFile();
    const valid = manifest && manifest.version === 1 && manifest.project === project
      && typeof manifest.status === 'string'
      && Array.isArray(manifest.tests) && Array.isArray(manifest.added)
      && manifest.tests.every((test) => test && typeof test === 'object' && !Array.isArray(test)
        && typeof test.name === 'string'
        && ['passed', 'failed', 'skipped'].includes(test.status)
        && Array.isArray(test.images) && test.images.every(validImage)
        && (test.diffRatio === undefined || typeof test.diffRatio === 'number')
        && (test.error === undefined || typeof test.error === 'string'))
      && manifest.added.every(validImage)
      && (manifest.errors === undefined || (Array.isArray(manifest.errors) && manifest.errors.every((error) => typeof error === 'string')));
    if (!valid) {
      lines.push(`**${project}: capture unavailable.** Results for this run could not be read.`, '');
      continue;
    }
    const image = (item) => {
      if (!/^[\w-]+\.png$/.test(item.file)) throw new Error('Invalid evidence filename');
      const name = `${project}-${imageIndex++}.png`;
      fs.copyFileSync(path.join(path.dirname(manifestPath), item.file), path.join(destination, name));
      return `https://raw.githubusercontent.com/${repository}/__VISUAL_SHA__/pr-${prNumber}/${name}`;
    };
    const thumbnail = (item, alt) => {
      const url = html(image(item));
      return `<a href="${url}"><img src="${url}" alt="${alt}" width="360"></a>`;
    };
    const counts = { passed: 0, changed: 0, flaky: 0, failed: 0, skipped: 0 };
    const errorRows = (manifest.errors || []).map((error) => `${label('Capture setup')}<tr>${cell(`<strong>Failed:</strong> ${html(error)}`)}${cell('—')}</tr>`);
    counts.failed += errorRows.length;
    const changes = [];
    const failures = [];
    for (const test of manifest.tests) {
      if (test.status === 'passed') { counts[test.flaky ? 'flaky' : 'passed']++; continue; }
      if (test.status === 'skipped') { counts.skipped++; continue; }
      const actuals = test.images.filter((item) => item.name.endsWith('-actual.png'));
      if (!actuals.length) {
        counts.failed++;
        failures.push(`${label(test.name)}<tr>${cell('<em>Capture failed</em>')}${cell(html(test.error || 'no reason recorded; see the CI report'))}</tr>`);
        continue;
      }
      const comparisons = actuals.filter((item) => !manifest.added.some((added) =>
        added.name === `${item.name.slice(0, -'-actual.png'.length)}-${project}-linux.png`));
      for (const actual of comparisons) {
        const stem = actual.name.slice(0, -'-actual.png'.length);
        const expected = test.images.find((item) => item.name === `${stem}-expected.png`);
        const diff = test.images.find((item) => item.name === `${stem}-diff.png`);
        // One ratio describes the test's first comparison only, so it is trusted only when the test has one.
        if (isDesignSystem(stem)) continue;
        changes.push({ stem, ratio: comparisons.length === 1 ? test.diffRatio : undefined, expected, actual, diff });
      }
      if (comparisons.length) counts.changed++;
    }
    // Largest share of changed pixels first; a change of unknown size goes last.
    changes.sort((a, b) => (b.ratio ?? -1) - (a.ratio ?? -1));
    // Only changes a person could notice and this PR could have caused are shown with images.
    const noticeable = changes.filter((change) => change.ratio === undefined || change.ratio >= minRatio);
    const shown = prTouchesPixels ? noticeable.slice(0, maxShown) : [];
    const hidden = changes.filter((change) => !shown.includes(change));
    counts.changed = shown.length;
    const changeRows = shown.map((change) => {
      const after = `${thumbnail(change.actual, 'After')}<br><em>${share(change.ratio)}</em>`
        + (change.diff ? `<details><summary>Pixel diffs</summary>${thumbnail(change.diff, 'Diff')}</details>` : '');
      return `${label(change.stem)}<tr>${cell(change.expected ? thumbnail(change.expected, 'Before') : '<em>Baseline unavailable</em>')}${cell(after)}</tr>`;
    });
    const added = manifest.added.filter((item) => !isDesignSystem(item.name));
    const addedRows = added.map((added) => `${label(added.name)}<tr>${cell('<em>Added</em>')}${cell(thumbnail(added, 'After'))}</tr>`);
    const summary = [
      counts.changed && `${counts.changed} changed`,
      hidden.length && `${hidden.length} hidden`,
      added.length && `${added.length} added screenshots`,
      counts.flaky && `${counts.flaky} flaky`,
      counts.failed && `${counts.failed} failed captures`,
      counts.passed && `${counts.passed} passed`,
      counts.skipped && `${counts.skipped} skipped`,
    ].filter(Boolean);
    lines.push(`**${project}:** ${summary.join(' · ') || 'no screens recorded'}. Run status: **${escape(manifest.status)}**.`, '');
    if (errorRows.length) lines.push('<table>', '<tbody>', ...errorRows, '</tbody>', '</table>', '');
    if (changeRows.length) lines.push('<table>', comparisonHeader, '<tbody>', ...changeRows, '</tbody>', '</table>', '');
    if (hidden.length) {
      const reason = !prTouchesPixels
        ? 'This PR changes no app, style, data or generated-page files, so these differences come from baseline drift or rendering noise, not from this change.'
        : `Below ${(minRatio * 100).toFixed(2)}% of pixels (not visible to a person) or beyond the ${maxShown} largest changes.`;
      lines.push(`<details><summary>${hidden.length} screenshot difference${hidden.length === 1 ? '' : 's'} not shown</summary>`, '', reason, '',
        ...hidden.map((change) => `- ${html(change.stem)} (${share(change.ratio)})`), '', '</details>', '');
    }
    if (failures.length) {
      lines.push(`**${project}: failed captures.** These screens did not reach a comparison, so they say nothing about whether the screen changed.`, '');
      lines.push('<table>', '<tbody>', ...failures, '</tbody>', '</table>', '');
    }
    if (addedRows.length) lines.push('<table>', comparisonHeader, '<tbody>', ...addedRows, '</tbody>', '</table>', '');
  }
  lines.push('<details>', '<summary>Full reports and interpretation</summary>', '', `[Download the separate mobile and desktop Playwright reports from this CI run](${runUrl}).`, '', 'Changed means a screenshot differs from its committed baseline by a visible amount, and the PR touches files that can move pixels; the percentage is the share of its pixels that differ, so the top rows are the largest visible changes. Smaller differences, differences on a PR that touches no rendering files, and anything past the largest few are listed by name only. Flaky means an earlier attempt failed but the final attempt passed; its failed images are omitted. Failed captures did not reach a screenshot comparison, and new screens have no baseline yet. Neither establishes that a screen matches.', '', '</details>');
  return lines.join('\n');
}
// One path per line; a missing or unreadable list means the scope is unknown, so nothing is hidden for it.
function readChangedFiles(file) {
  if (!file) return null;
  try { return fs.readFileSync(file, 'utf8').split('\n').map((line) => line.trim()).filter(Boolean); } catch { return null; }
}
module.exports = { render, touchesPixels, isDesignSystem };
if (require.main === module) {
  fs.writeFileSync(path.join(process.env.RUNNER_TEMP, 'visual-section.md'), render(process.env.CANDIDATES, process.env.VISUAL_DEST, {
    repository: process.env.GITHUB_REPOSITORY, sha: process.env.HEAD_SHA, runUrl: process.env.VISUAL_RUN_URL,
    changedFiles: readChangedFiles(process.env.PR_CHANGED_FILES),
  }));
}
