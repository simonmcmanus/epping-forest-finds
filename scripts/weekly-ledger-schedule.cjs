'use strict';

const LEDGER_JOB = "Research, propose and open this week's Ledger PR";

// A skipped workflow can itself be green. Count the research job, not the
// workflow conclusion, so skipped retry windows never masquerade as delivery.
module.exports = async function weeklyLedgerSchedule({ github, context, now = new Date() }) {
  if (context.eventName === 'workflow_dispatch') {
    return { run: true, reason: 'Manual run requested.' };
  }
  if (context.eventName !== 'schedule') throw new Error('Unsupported Ledger trigger.');

  // Friday slots exist only because GitHub starts scheduled runs hours late. One
  // that is on time must wait: the edition is dated by the day it is researched.
  // This comes first, as the lookup below would find the previous Saturday.
  if (new Date(now).getUTCDay() === 5) {
    return { run: false, reason: 'Started before Saturday 00:00 UTC; a later slot will attempt the Ledger.' };
  }

  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 1) % 7));
  // A run created late on Friday can research on Saturday, so look a day further
  // back and judge each run by when its research job started.
  const lookback = new Date(start);
  lookback.setUTCDate(lookback.getUTCDate() - 1);
  const branch = context.payload.repository.default_branch;
  const runs = await github.paginate(github.rest.actions.listWorkflowRuns, {
    ...context.repo,
    workflow_id: 'weekly-ledger.yml',
    branch,
    status: 'success',
    created: `${lookback.toISOString()}..${now.toISOString()}`,
    per_page: 100,
  });

  for (const run of runs) {
    const created = new Date(run.created_at);
    if (run.id === context.runId || run.head_branch !== branch ||
        run.conclusion !== 'success' || !(created >= lookback && created <= now)) continue;
    const jobs = await github.paginate(github.rest.actions.listJobsForWorkflowRun, {
      ...context.repo,
      run_id: run.id,
      filter: 'latest',
      per_page: 100,
    });
    if (jobs.some(job => job.name === LEDGER_JOB && job.conclusion === 'success' &&
        new Date(job.started_at || run.created_at) >= start)) {
      return { run: false, reason: `This week's Ledger job already succeeded: ${run.html_url}` };
    }
  }
  return { run: true, reason: 'No successful Ledger job since Saturday 00:00 UTC; attempt or retry.' };
};
