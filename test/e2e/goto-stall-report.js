const { test } = require("@playwright/test");

/**
 * page.goto() that says why when it stalls (issue #1202: a CI goto hung for the whole test with the page's renderer gone
 * quiet, and left nothing to go on). A goto still running after STALLED_AFTER_MS, or DEADLINE_MARGIN_MS before the test's own
 * deadline if that is sooner, gets one "goto-stall.txt" attachment: the JavaScript the page was running, or that it was not
 * answering at all, and the requests still outstanding.
 *
 * It only ever adds the attachment. The goto keeps waiting afterwards and its result or error is the caller's, untouched;
 * the page is paused for the moment it takes to read the stack and then let go. Every step is bounded, so the report takes
 * at most a few seconds whatever state the page is in.
 */
const STALLED_AFTER_MS = 20_000;
const DEADLINE_MARGIN_MS = 10_000;
const CDP_ANSWER_MS = 1_000;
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

function msUntilReport(info, stalledAfterMs) {
  if (!firstSeen.has(info)) firstSeen.set(info, Date.now());
  if (!info.timeout) return stalledAfterMs;
  const untilDeadline = firstSeen.get(info) + info.timeout - DEADLINE_MARGIN_MS - Date.now();
  return Math.max(0, Math.min(stalledAfterMs, untilDeadline));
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
 * busy in a loop answers Debugger.pause but not Debugger.enable. Null where there is no CDP.
 */
async function openDebugger(page) {
  const session = await answerWithin(page.context().newCDPSession(page));
  if (session === NO_ANSWER) return null;
  if (await answerWithin(session.send("Debugger.enable")) !== NO_ANSWER) return session;
  session.detach().catch(() => {});
  return null;
}

/**
 * Pauses the page, reads its JavaScript call stack and lets it go again. An idle page would only pause at the next script it
 * runs, possibly long after this: every pause is answered with a resume, and the request is withdrawn before returning.
 */
async function describeStack(session) {
  if (!session) return "JavaScript: unknown, no debugger could be attached before the goto";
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

async function gotoWithStallReport(page, path, { stalledAfterMs = STALLED_AFTER_MS } = {}) {
  const info = test.info();
  const reportIn = msUntilReport(info, stalledAfterMs);
  const requests = trackRequests(page);
  const session = await openDebugger(page);
  const startedAt = Date.now();
  let report = null;
  const writeReport = () => {
    report ??= (async () => {
      const waited = `page.goto("${path}") had not finished after ${Date.now() - startedAt} ms`;
      const outstanding = requests.describe();
      const body = [waited, await describeStack(session), outstanding].join("\n\n");
      await info.attach("goto-stall.txt", { body, contentType: "text/plain" });
    })().catch(() => {});
    return report;
  };
  const timer = setTimeout(writeReport, reportIn);
  try {
    return await page.goto(path);
  } catch (error) {
    if (error.name === "TimeoutError") await writeReport();
    throw error;
  } finally {
    clearTimeout(timer);
    await report;
    requests.stop();
    if (session) session.detach().catch(() => {});
  }
}

module.exports = { gotoWithStallReport };
