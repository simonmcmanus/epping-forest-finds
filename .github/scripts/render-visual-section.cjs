const fs = require('node:fs');
const path = require('node:path');
const escape = (value) => String(value).replace(/[\r\n|<>`\[\]]/g, ' ').replace(/@/g, '＠');

const html = (value) => escape(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
// Two equal-width columns: Before and After. Each screen's label sits on its own row above its images.
const cell = (content) => `<td valign="top" width="50%">${content}</td>`;
const label = (name) => `<tr><th colspan="2" align="left">${html(name)}</th></tr>`;
const share = (ratio) => (typeof ratio === 'number' ? `${(ratio * 100).toFixed(2)}% of pixels changed` : 'size of change not recorded');
const comparisonHeader = '<thead><tr><th width="50%">Before</th><th width="50%">After</th></tr></thead>';

function render(candidates, destination, { repository, sha, runUrl, prNumber = process.env.PR_NUMBER }) {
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
        changes.push({ stem, ratio: test.diffRatio, expected, actual, diff });
      }
      if (comparisons.length) counts.changed++;
    }
    // Largest share of changed pixels first; a change of unknown size goes last.
    changes.sort((a, b) => (b.ratio ?? -1) - (a.ratio ?? -1));
    const changeRows = changes.map((change) => {
      const after = `${thumbnail(change.actual, 'After')}<br><em>${share(change.ratio)}</em>`
        + (change.diff ? `<details><summary>Pixel diffs</summary>${thumbnail(change.diff, 'Diff')}</details>` : '');
      return `${label(change.stem)}<tr>${cell(change.expected ? thumbnail(change.expected, 'Before') : '<em>Baseline unavailable</em>')}${cell(after)}</tr>`;
    });
    const addedRows = manifest.added.map((added) => `${label(added.name)}<tr>${cell('<em>Added</em>')}${cell(thumbnail(added, 'After'))}</tr>`);
    const summary = [
      counts.changed && `${counts.changed} changed`,
      manifest.added.length && `${manifest.added.length} added screenshots`,
      counts.flaky && `${counts.flaky} flaky`,
      counts.failed && `${counts.failed} failed captures`,
      counts.passed && `${counts.passed} passed`,
      counts.skipped && `${counts.skipped} skipped`,
    ].filter(Boolean);
    lines.push(`**${project}:** ${summary.join(' · ') || 'no screens recorded'}. Run status: **${escape(manifest.status)}**.`, '');
    if (errorRows.length) lines.push('<table>', '<tbody>', ...errorRows, '</tbody>', '</table>', '');
    if (changeRows.length) lines.push('<table>', comparisonHeader, '<tbody>', ...changeRows, '</tbody>', '</table>', '');
    if (failures.length) {
      lines.push(`**${project}: failed captures.** These screens did not reach a comparison, so they say nothing about whether the screen changed.`, '');
      lines.push('<table>', '<tbody>', ...failures, '</tbody>', '</table>', '');
    }
    if (addedRows.length) lines.push('<table>', comparisonHeader, '<tbody>', ...addedRows, '</tbody>', '</table>', '');
  }
  lines.push('<details>', '<summary>Full reports and interpretation</summary>', '', `[Download the separate mobile and desktop Playwright reports from this CI run](${runUrl}).`, '', 'Changed means a screenshot differs from its committed baseline; the percentage is the share of its pixels that differ, so the top rows are the largest visible changes. Flaky means an earlier attempt failed but the final attempt passed; its failed images are omitted. Failed captures did not reach a screenshot comparison, and new screens have no baseline yet. Neither establishes that a screen matches.', '', '</details>');
  return lines.join('\n');
}
module.exports = { render };
if (require.main === module) {
  fs.writeFileSync(path.join(process.env.RUNNER_TEMP, 'visual-section.md'), render(process.env.CANDIDATES, process.env.VISUAL_DEST, {
    repository: process.env.GITHUB_REPOSITORY, sha: process.env.HEAD_SHA, runUrl: process.env.VISUAL_RUN_URL,
  }));
}
