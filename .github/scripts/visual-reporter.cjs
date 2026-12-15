const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

function hasPixelDifference(result) {
  const errors = result.errors?.length ? result.errors : result.error ? [result.error] : [];
  const images = (result.attachments || []).filter((item) => item.contentType === 'image/png');
  return errors.length > 0 && images.some((item) => /(?:^|[-_])actual(?:[.-]|$)/.test(item.name || '')) &&
    errors.every((error) => {
      const message = (error.message || error.value || '').replace(/\u001b\[[0-9;]*m/g, '');
      return /expect\([^\n]*\)\.toHaveScreenshot\(/.test(message) &&
        /\d+ pixels? .*different|Expected an image .*received an image|Expected an image .*received /s.test(message);
    });
}

// Playwright prints "N pixels (ratio R of all image pixels) are different." for a completed comparison. Keeping the
// ratio lets the PR section put the largest visual changes first instead of listing every comparison equally.
function pixelDifferenceStats(result) {
  const messages = (result.errors?.length ? result.errors : result.error ? [result.error] : [])
    .map((error) => (error.message || error.value || '').replace(/\u001b\[[0-9;]*m/g, ''));
  for (const message of messages) {
    const match = message.match(/(\d+) pixels? \(ratio ([\d.]+) of all image pixels\) are different/);
    if (match) return { pixels: Number(match[1]), ratio: Number(match[2]) };
  }
  return {};
}

// Playwright prints the ratio to two decimals, so a 0.4% change reads 0.00 or 0.01. The exact share comes from
// the changed pixel count over the actual image's dimensions (read from its PNG header).
function exactRatio(pixels, actualPath) {
  try {
    const header = Buffer.alloc(24);
    const fd = fs.openSync(actualPath, 'r');
    try { fs.readSync(fd, header, 0, 24, 0); } finally { fs.closeSync(fd); }
    const area = header.readUInt32BE(16) * header.readUInt32BE(20);
    return area > 0 ? pixels / area : undefined;
  } catch { return undefined; }
}

// The first line of the failure, so a capture failure says why it could not be compared.
function firstErrorLine(result) {
  const message = (result.errors?.[0]?.message || result.error?.message || '').replace(/\u001b\[[0-9;]*m/g, '');
  const line = message.split('\n').map((text) => text.trim()).find(Boolean) || '';
  return line.length > 240 ? `${line.slice(0, 237)}...` : line;
}

class VisualReporter {
  constructor() {
    this.entries = new Map();
    this.imageIndex = 0;
    this.errors = [];
    this.dir = process.env.VISUAL_EVIDENCE_DIR;
    this.project = process.env.VISUAL_PROJECT;
    this.tracked = new Set(execFileSync('git', ['ls-files', 'test/e2e/__screenshots__'], { encoding: 'utf8' }).trim().split('\n'));
    fs.mkdirSync(this.dir, { recursive: true });
  }
  onTestEnd(test, result) {
    const previous = this.entries.get(test.id);
    const images = [];
    const missingBaseline = Boolean(result.errors?.some((error) => /A snapshot doesn't exist/.test(error.message || '')));
    const pixelDifference = hasPixelDifference(result);
    for (const attachment of result.attachments) {
      if (!attachment.path || !/-(expected|actual|diff)\.png$/.test(attachment.name)) continue;
      const file = `${this.imageIndex++}.png`;
      fs.copyFileSync(attachment.path, path.join(this.dir, file));
      images.push({ name: attachment.name, file });
    }
    const stats = pixelDifferenceStats(result);
    const actual = result.attachments.find((item) => item.path && /-actual\.png$/.test(item.name));
    if (stats.pixels !== undefined && actual) stats.ratio = exactRatio(stats.pixels, actual.path) ?? stats.ratio;
    const error = result.status === 'passed' || result.status === 'skipped' ? '' : firstErrorLine(result);
    this.entries.set(test.id, {
      name: test.titlePath().slice(1).join(' / '),
      status: result.status === 'skipped' ? 'skipped' : result.status === test.expectedStatus ? 'passed' : 'failed',
      missingBaseline,
      pixelDifference,
      flaky: Boolean(previous && ((previous.status === 'failed' && !previous.missingBaseline) || previous.flaky)),
      images,
      ...(stats.ratio !== undefined ? { diffRatio: stats.ratio, diffPixels: stats.pixels } : {}),
      ...(error ? { error } : {}),
    });
  }
  onError(error) {
    this.errors.push(error.message || String(error));
  }
  onEnd(result) {
    const added = [];
    const prefix = 'test/e2e/__screenshots__/';
    for (const file of fs.readdirSync(prefix)) {
      if (!file.endsWith(`-${this.project}-linux.png`) || this.tracked.has(prefix + file)) continue;
      const target = `added-${added.length}.png`;
      fs.copyFileSync(prefix + file, path.join(this.dir, target));
      added.push({ name: file, file: target });
    }
    // Pixel mismatches are intentionally advisory: classify-visual-results.js emits the warning
    // and the publisher preserves the before/after/diff evidence. Launch, setup, assertion and
    // timeout failures remain blocking here.
    const blockingFailure = [...this.entries.values()].some((entry) =>
      entry.status === 'failed' && !entry.missingBaseline && !entry.pixelDifference);
    const advisoryOnlyFailure = result.status === 'failed' && this.entries.size > 0
      && !this.errors.length && !blockingFailure;
    const status = result.status === 'skipped' ? 'skipped'
      : result.status === 'passed' ? 'passed'
      : result.status === 'failed' && advisoryOnlyFailure ? 'passed' : 'failed';
    fs.writeFileSync(path.join(this.dir, 'manifest.json'), JSON.stringify({
      version: 1, project: this.project, status,
      tests: [...this.entries.values()], added, errors: this.errors,
    }));
  }
}
module.exports = VisualReporter;
module.exports.pixelDifferenceStats = pixelDifferenceStats;
module.exports.exactRatio = exactRatio;
