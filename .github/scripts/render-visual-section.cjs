const fs = require('node:fs');
const path = require('node:path');
const escape = (value) => String(value).replace(/[\r\n|<>`\[\]]/g, ' ').replace(/@/g, '＠');

const html = (value) => escape(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const cell = (content) => `<td valign="top" width="33%">${content}</td>`;
const heading = (name) => `<tr><th colspan="3" align="left">${html(name)}</th></tr>`;
const share = (ratio) => (typeof ratio === 'number' ? `${(ratio * 100).toFixed(2)}% of pixels changed` : 'size of change not recorded');

function render(candidates, destination, { repository, sha, runUrl }) {
  fs.mkdirSync(destination, { recursive: true });
  const lines = ['### Visual review', '', `Tested commit: \`${sha}\` · [CI run and reports](${runUrl})`, ''];
  const details = [];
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
      return `https://raw.githubusercontent.com/${repository}/__VISUAL_SHA__/pr-${process.env.PR_NUMBER}/${name}`;
    };
    const thumbnail = (item, label) => {
      const url = html(image(item));
      return `<a href="${url}"><img src="${url}" alt="${label}" width="280"></a>`;
    };
    const counts = { passed: 0, changed: 0, flaky: 0, failed: (manifest.errors || []).length, skipped: 0 };
    const captureRows = (manifest.errors || []).map((error) => `<tr><td colspan="3">${html(error)}</td></tr>`);
    const changes = [];
    const failures = [];
    for (const test of manifest.tests) {
      if (test.status === 'passed') { counts[test.flaky ? 'flaky' : 'passed']++; continue; }
      if (test.status === 'skipped') { counts.skipped++; continue; }
      const actuals = test.images.filter((item) => item.name.endsWith('-actual.png'));
      if (!actuals.length) {
        counts.failed++;
        failures.push({ name: test.name, reason: test.error || 'no reason recorded; see the CI report' });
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
    lines.push(`**${project}:** ${counts.changed} changed · ${counts.passed} unchanged · ${counts.flaky} flaky · ${counts.failed} could not be compared · ${manifest.added.length} new · ${counts.skipped} skipped. Run status: **${escape(manifest.status)}**.`, '');
    if (changes.length) {
      const rows = changes.flatMap((change) => [
        heading(`${change.stem} — ${share(change.ratio)}`),
        `<tr>${cell(change.expected ? thumbnail(change.expected, 'Before') : '<em>Baseline unavailable</em>')}${cell(thumbnail(change.actual, 'After'))}${cell(change.diff ? thumbnail(change.diff, 'Diff') : '—')}</tr>`,
      ]);
      lines.push('<table>', '<thead><tr><th width="33%">Before</th><th width="33%">After</th><th width="33%">Diff</th></tr></thead>', '<tbody>', ...rows, '</tbody>', '</table>', '');
    }
    if (failures.length) {
      lines.push(`**${project}: could not be compared.** These screens did not reach a comparison, so they say nothing about whether the screen changed.`, '');
      const rows = failures.map((failure) => `${heading(failure.name)}<tr><td colspan="3">${html(failure.reason)}</td></tr>`);
      lines.push('<table>', '<tbody>', ...rows, ...captureRows.map((row) => row), '</tbody>', '</table>', '');
    } else if (captureRows.length) {
      lines.push('<table>', '<tbody>', ...captureRows, '</tbody>', '</table>', '');
    }
    if (manifest.added.length) {
      const rows = manifest.added.flatMap((added) => [heading(`${added.name} — new screen`), `<tr>${cell('<em>Added</em>')}${cell(thumbnail(added, 'After'))}${cell('—')}</tr>`]);
      lines.push('<table>', '<thead><tr><th width="33%">Before</th><th width="33%">After</th><th width="33%">Diff</th></tr></thead>', '<tbody>', ...rows, '</tbody>', '</table>', '');
    }
  }
  lines.push('<details>', '<summary>Full reports and interpretation</summary>', '', `[Download the separate mobile and desktop Playwright reports from this CI run](${runUrl}).`, '', 'Changed means a screenshot differs from its committed baseline; the percentage is the share of its pixels that differ, so the top rows are the largest visible changes. Flaky means an earlier attempt failed but the final attempt passed; its failed images are omitted. Could-not-be-compared screens did not reach a screenshot comparison, and new screens have no baseline yet. Neither establishes that a screen matches.', '', '</details>');
  return lines.join('\n');
}
module.exports = { render };
if (require.main === module) {
  fs.writeFileSync(path.join(process.env.RUNNER_TEMP, 'visual-section.md'), render(process.env.CANDIDATES, process.env.VISUAL_DEST, {
    repository: process.env.GITHUB_REPOSITORY, sha: process.env.HEAD_SHA, runUrl: process.env.VISUAL_RUN_URL,
  }));
}
