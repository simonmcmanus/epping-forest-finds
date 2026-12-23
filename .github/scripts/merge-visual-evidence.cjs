// Joins the per-shard folders CI's visual jobs upload, `visual-evidence-<project>-<shard>`, into the one
// `visual-evidence-<project>` folder render-visual-section.cjs reads for each project.
//
// CLI: node .github/scripts/merge-visual-evidence.cjs <candidates folder> <shards per project>
// A shard that left no readable manifest is recorded as an error, so the PR description says part of the run is
// missing instead of presenting the shards that did finish as the whole result.
const fs = require('node:fs');
const path = require('node:path');

function readManifest(dir) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    return Array.isArray(manifest.tests) && Array.isArray(manifest.added) ? manifest : null;
  } catch { return null; }
}

function mergeProject(candidates, project, shards) {
  const target = path.join(candidates, `visual-evidence-${project}`);
  const merged = { version: 1, project, status: 'passed', tests: [], added: [], errors: [] };
  const statuses = [];
  fs.mkdirSync(target, { recursive: true });
  for (let shard = 1; shard <= shards; shard++) {
    const dir = path.join(candidates, `visual-evidence-${project}-${shard}`);
    const manifest = readManifest(dir);
    if (!manifest) {
      merged.errors.push(`Shard ${shard} of ${shards} left no results, so its screens are not covered here`);
      statuses.push('failed');
      continue;
    }
    // Every shard numbers its images from 0, so the shard number keeps them apart.
    const move = (item) => {
      const file = `s${shard}-${item.file}`;
      fs.renameSync(path.join(dir, item.file), path.join(target, file));
      return { ...item, file };
    };
    merged.tests.push(...manifest.tests.map((test) => ({ ...test, images: test.images.map(move) })));
    merged.added.push(...manifest.added.map(move));
    merged.errors.push(...(manifest.errors || []));
    statuses.push(manifest.status);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  if (statuses.includes('failed')) merged.status = 'failed';
  else if (statuses.every((status) => status === 'skipped')) merged.status = 'skipped';
  fs.writeFileSync(path.join(target, 'manifest.json'), JSON.stringify(merged));
  return merged;
}

module.exports = { mergeProject };

if (require.main === module) {
  const [candidates, rawShards] = process.argv.slice(2);
  const shards = Number(rawShards);
  if (!candidates || !Number.isInteger(shards) || shards < 1) {
    console.error('Usage: merge-visual-evidence.cjs <candidates folder> <shards per project>');
    process.exit(2);
  }
  for (const project of ['mobile', 'desktop']) {
    const merged = mergeProject(candidates, project, shards);
    console.log(`${project}: ${merged.tests.length} tests, ${merged.added.length} new screenshots, ${merged.errors.length} errors, ${merged.status}`);
  }
}
