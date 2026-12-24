// Netlify `[build] ignore` command (see netlify.toml).
// Exit 0 skips the build, exit 1 lets it proceed.
//
// Pull request builds always run, draft or not: draft PRs build previews on
// purpose so a change can be tried early. The CI review jobs also run on
// drafts; draft status only holds back the on-demand Claude specialist run
// (claude-specialist.yml), not the preview.
//
// Production app/data merges are intentionally skipped here. The matching
// cache-version workflow commits the release marker and then explicitly calls
// Netlify's build hook, so production deploys contain both the feature and its
// cache invalidation without a redundant, earlier Git-triggered build.
//
// The marker commit itself must build: it changes only the version marker
// files (under js/), and it is the commit that releases the merge.
if (process.env.CONTEXT === "production") {
  skipProductionCacheMergeBuild();
} else {
  // Pull request builds and other branch deploys always build.
  process.exitCode = 1;
}

function skipProductionCacheMergeBuild() {
  const { execFileSync } = require("node:child_process");
  const ref = process.env.COMMIT_REF;
  if (!ref) {
    console.warn("netlify/ignore-draft-pr.js: missing COMMIT_REF — building production deploy");
    process.exitCode = 1;
    return;
  }

  try {
    // What this commit brought to the main line: its diff against the first
    // parent, which for a GitHub merge is the PR's changed paths.
    const changed = execFileSync(
      "git",
      ["diff-tree", "--no-commit-id", "--name-only", "-r", `${ref}^1`, ref],
      { encoding: "utf8" }
    );
    const files = changed.split("\n").filter(Boolean);
    const markers = ["js/app-cache-version.js", "js/data-cache-version.js"];
    if (files.length && files.every((file) => markers.includes(file))) {
      console.log("netlify/ignore-draft-pr.js: cache version bump — building the release");
      process.exitCode = 1;
    } else if (/^(app\.html|manifest\.webmanifest|tree-icon\.svg|css\/|js\/|sw\.js|data\/)/m.test(changed)) {
      console.log("netlify/ignore-draft-pr.js: cache-version workflow will release this production change — skipping Git build");
      process.exitCode = 0;
    } else {
      process.exitCode = 1;
    }
  } catch (err) {
    console.warn(`netlify/ignore-draft-pr.js: ${err.message} — building production deploy`);
    process.exitCode = 1;
  }
}
