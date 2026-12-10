// Decides whether a failed final-head review should be tried again: only when the reviewer stopped on its own
// usage or rate limit, which clears with time. Anything else (authentication, schema, a real error) is not retried,
// so a broken setup fails fast instead of waiting. Currently only unit-tested (test/review-retry.test.js); no workflow in .github/workflows/ calls it yet.
// Only the bounded final-result error fields of the execution file are read; their text is never printed.
const fs = require('node:fs');

// Keep in step with the 'usage-or-rate-limit' category of the diagnostic step in ci.yml.
const USAGE_OR_RATE_LIMIT = /\b429\b|rate.?limit|usage.?limit|hit.{0,30}limit|limit.{0,30}(?:reached|reset)|exceeded.{0,30}limit|quota|credits?|billing/i;

function finalErrorText(messages) {
  if (!Array.isArray(messages)) return '';
  const result = [...messages].reverse().find((message) => message?.type === 'result');
  if (!result) return '';
  const errors = Array.isArray(result.errors) ? result.errors.slice(0, 8) : [];
  return [result.result, ...errors.map((error) => (typeof error === 'string' ? error : error?.message))]
    .filter((value) => typeof value === 'string').map((value) => value.slice(0, 8192)).join('\n').slice(0, 8192);
}

const isUsageOrRateLimit = (messages) => USAGE_OR_RATE_LIMIT.test(finalErrorText(messages));

function shouldRetryFile(file) {
  try {
    if (!file || !fs.existsSync(file) || fs.statSync(file).size > 16 * 1024 * 1024) return false;
    return isUsageOrRateLimit(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch { return false; }
}

module.exports = { isUsageOrRateLimit, shouldRetryFile };

if (require.main === module) {
  const retry = shouldRetryFile(process.argv[2]);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `retry=${retry}\n`);
  console.log(retry ? 'The reviewer hit its usage or rate limit; it will be tried again after a wait.' : 'Not a usage or rate limit failure; no retry.');
}
