"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isUsageOrRateLimit, shouldRetryFile } = require("../scripts/review-retry");

const failed = (...errors) => [{ type: "assistant", message: "429 in the transcript only" }, { type: "result", is_error: true, errors }];

test("the final-head review is retried only when the reviewer stopped on its usage or rate limit", () => {
  for (const error of ["429 Too Many Requests", "You have hit your limit; resets this afternoon", "usage limit reached", "rate limit exceeded"]) {
    assert.equal(isUsageOrRateLimit(failed(error)), true, error);
  }
  for (const error of ["401 authentication failed", "invalid JSON schema", "unknown option --bad", "503 connection failed", "unexplained failure"]) {
    assert.equal(isUsageOrRateLimit(failed(error)), false, error);
  }
});

test("only the final result is read, so a limit mentioned earlier in the transcript does not trigger a retry", () => {
  assert.equal(isUsageOrRateLimit([{ type: "result", result: "429 usage limit" }, { type: "assistant", message: "x" }]), true);
  assert.equal(isUsageOrRateLimit([{ type: "assistant", message: "rate limit" }]), false);
  assert.equal(isUsageOrRateLimit({}), false);
});

test("a missing, oversized-looking or malformed execution file means no retry", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "review-retry-"));
  try {
    assert.equal(shouldRetryFile(path.join(dir, "missing.json")), false);
    const bad = path.join(dir, "bad.json");
    fs.writeFileSync(bad, "not json");
    assert.equal(shouldRetryFile(bad), false);
    const limited = path.join(dir, "limited.json");
    fs.writeFileSync(limited, JSON.stringify(failed("429 rate limit")));
    assert.equal(shouldRetryFile(limited), true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
