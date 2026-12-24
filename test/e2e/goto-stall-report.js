const { test } = require("@playwright/test");

/**
 * page.goto() that says why when it stalls (issue #1202: a CI goto hung for the whole test with the page's renderer gone
 * quiet, and left nothing to go on). A goto still running after STALLED_AFTER_MS, or DEADLINE_MARGIN_MS before the test's own
 * deadline if that is sooner, gets one "goto-stall.txt" attachment: the JavaScript the page was running, or that it was not
 * answering at all, and the requests still outstanding.
 *
 * It only ever adds the attachment, never time that could decide the test. A goto that succeeds returns at once and drops
 * whatever report was under way; a goto that starts too near the deadline for a report to finish gets none; and the goto never
 * waits more than DEBUGGER_HEAD_START_MS for the debugger. Its result or error is the caller's, untouched; the page is paused
 * for the moment it takes to read the stack and then let go.
 */
const STALLED_AFTER_MS = 20_000;
const DEADLINE_MARGIN_MS = 10_000;
// Close to the deadline a goto still gets this long before it counts as stalled.
const MIN_STALL_MS = 2_000;
// Up to four CDP answers and the attachment: a report is only begun with this long left.
const REPORT_MS = 5_000;
const CDP_ANSWER_MS = 1_000;
const DEBUGGER_HEAD_START_MS = 250;
const MAX_REQUESTS = 40;

const NO_ANSWER = Symbol("no answer");

/** Resolves to the promise's value, or to NO_ANSWER if it fails or takes longer than `ms`. Never rejects. */
function answerWithin(promise, ms = CDP_ANSWER_MS) {
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(NO_ANSWER), ms); });
  return Promise.race([promise.catch(() => NO_ANSWER), late]).finally(() => clearTimeout(timer));
}

// When each test was first seen here (its set-up is the first thing it does), to judge how near its deadline is.
const firstSeen = new WeakMap();

function msUntilDeadline(info) {
  if (!firstSeen.has(info)) firstSeen.set(info, Date.now());
  return info.timeout ? firstSeen.get(info) + info.timeout - Date.now() : Infinity;
}

/** How long the goto may run before it is reported, or null when a report could not finish before the deadline. */
function msUntilReport(msLeft, stalledAfterMs) {
  const wait = Math.min(stalledAfterMs, Math.max(MIN_STALL_MS, msLeft - DEADLINE_MARGIN_MS));
  return wait + REPORT_MS <= msLeft ? wait : null;
}

/** Follows the page's requests until stop(). describe() lists those with no end yet, oldest first. */
function trackRequests(page) {
  const open = new Map();
  const listeners = {
    request: (request) => open.set(request, { at: Date.now(), answered: false }),
    response: (response) => { const entry = open.get(response.request()); if (entry) entry.answered = true; },
    requestfinished: (request) => open.delete(request),
    requestfailed: (request) => open.delete(request),
  };
  for (const [event, listener] of Object.entries(listeners)) page.on(event, listener);
  return {
    stop: () => { for (const [event, listener] of Object.entries(listeners)) page.off(event, listener); },
    describe: () => {
      if (!open.size) return "Requests outstanding: none";
      const lines = [...open].slice(0, MAX_REQUESTS).map(([request, { at, answered }]) =>
        `  ${request.method()} ${request.url()} (${request.resourceType()}, ${Date.now() - at} ms, ${answered ? "answered, body not finished" : "no answer yet"})`);
      if (open.size > MAX_REQUESTS) lines.push(`  and ${open.size - MAX_REQUESTS} more`);
      return [`Requests outstanding: ${open.size}`, ...lines].join("\n");
    },
  };
}

/**
 * A CDP session that can still interrupt the page once it is stuck. The debugger has to be switched on beforehand: a page
 * busy in a loop answers Debugger.pause but not Debugger.enable. Null where there is no CDP. Never rejects, but may take as
 * long as the browser likes: callers bound their own wait.
 */
async function openDebugger(page) {
  let session = null;
  try {
    session = await page.context().newCDPSession(page);
    await session.send("Debugger.enable");
    return session;
  } catch {
    closeDebugger(session);
    return null;
  }
}

/** Lets go of the page, resuming it if it is paused, without waiting for the answer. */
function closeDebugger(session) {
  if (session) session.detach().catch(() => {});
}

/**
 * Pauses the page, reads its JavaScript call stack and lets it go again. An idle page would only pause at the next script it
 * runs, possibly long after this: every pause is answered with a resume, and the request is withdrawn before returning.
 */
async function describeStack(session) {
  if (!session || session === NO_ANSWER) return "JavaScript: unknown, no debugger could be attached";
  const paused = new Promise((resolve) => session.on("Debugger.paused", (event) => {
    session.send("Debugger.resume").catch(() => {});
    resolve(event);
  }));
  const accepted = await answerWithin(session.send("Debugger.pause"));
  if (accepted === NO_ANSWER) return "JavaScript: unknown, the page's renderer did not answer CDP (its main thread is stuck outside JavaScript, or the process is stopped)";
  const event = await answerWithin(paused);
  await answerWithin(session.send("Debugger.disable"));
  if (event === NO_ANSWER) return "JavaScript: none running, the page answers CDP and is idle";
  const frames = event.callFrames.map(({ functionName, url, location }) =>
    `  at ${functionName || "(anonymous)"} (${url || "inline"}:${location.lineNumber + 1}:${(location.columnNumber || 0) + 1})`);
  return ["JavaScript running when paused:", ...frames].join("\n");
}

/** `onReport` is handed the promise of the report when one is begun: it settles once the report is written or dropped, and never rejects. */
async function gotoWithStallReport(page, path, { stalledAfterMs = STALLED_AFTER_MS, msLeft = msUntilDeadline(test.info()), onReport = (_report) => {} } = {}) {
  const reportIn = msUntilReport(msLeft, stalledAfterMs);
  if (reportIn === null) return page.goto(path);
  const info = test.info();
  const requests = trackRequests(page);
  const opening = openDebugger(page);
  await answerWithin(opening, DEBUGGER_HEAD_START_MS);
  const startedAt = Date.now();
  let loaded = false;
  let report = null;
  const writeReport = () => {
    if (report) return;
    report = (async () => {
      const waited = `page.goto("${path}") had not finished after ${Date.now() - startedAt} ms`;
      const outstanding = requests.describe();
      const body = [waited, await describeStack(await answerWithin(opening)), outstanding].join("\n\n");
      if (!loaded) await info.attach("goto-stall.txt", { body, contentType: "text/plain" });
    })().catch(() => {});
    onReport(report);
  };
  const timer = setTimeout(writeReport, reportIn);
  try {
    const response = await page.goto(path);
    loaded = true;
    return response;
  } catch (error) {
    // The goto has failed whatever happens next: a report has until the test's own deadline, no longer.
    const left = msLeft - (Date.now() - startedAt);
    if (error.name === "TimeoutError" && left >= REPORT_MS) writeReport();
    if (report && left > 0) await answerWithin(report, Math.min(left, REPORT_MS));
    throw error;
  } finally {
    clearTimeout(timer);
    requests.stop();
    opening.then(closeDebugger);
  }
}

module.exports = { gotoWithStallReport };
