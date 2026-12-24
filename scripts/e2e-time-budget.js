'use strict';
// Flags a change that makes a project's behaviour tests take much longer. The phone suite grew from 320 to 2,600
// tests in seven weeks with nothing pointing at it until a CI run took over half an hour.
//
// It adds up the time scripts/e2e-shard-plan.js plans the shards with (recorded per test in
// scripts/e2e-shard-durations.json, the median for a test with no record yet) and compares it with
// scripts/e2e-time-budget.json, in minutes of test time per project. Over budget is a warning, not a failure: the
// answer is usually to add checks to a test that already has the screen open, and sometimes to raise the budget on
// purpose in the same PR.
//
// CLI: node scripts/e2e-time-budget.js <list.json> <project>
//   <list.json> is `npx playwright test --list --reporter=json` output for that project.

const fs = require('node:fs');
const path = require('node:path');
const {listedTests, locationDurations} = require('./e2e-shard-plan.js');

function checkBudget(tests, durations, budgetMinutes) {
  const {groups, unknown} = locationDurations(tests, durations);
  const minutes = [...groups.values()].reduce((sum, seconds) => sum + seconds, 0) / 60;
  return {tests: tests.length, minutes, unknown, over: minutes > budgetMinutes};
}

function main([listPath, project]) {
  const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  const budget = read(path.join(__dirname, 'e2e-time-budget.json'))[project];
  if (!listPath || !(budget > 0)) throw new Error('usage: node scripts/e2e-time-budget.js <list.json> <project with a budget>');
  const durations = read(path.join(__dirname, 'e2e-shard-durations.json'));
  const result = checkBudget(listedTests(read(listPath), project), durations, budget);
  const summary = `${result.tests} ${project} tests, about ${Math.round(result.minutes)} minutes of test time (budget ${budget})`;
  console.log(summary);
  if (result.over) {
    console.log(`::warning title=Browser tests over their time budget::${summary}. Add checks to a test that already opens the screen, or raise scripts/e2e-time-budget.json on purpose.`);
  }
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

module.exports = {checkBudget};
