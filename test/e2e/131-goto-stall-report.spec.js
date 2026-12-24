// @ts-check
// A page load that stalls leaves a "goto-stall.txt" attachment saying what the page was doing (goto-stall-report.js), without
// changing how the test ends. The pages here are stand-ins served by route, so nothing of the app is involved.
const { test, expect } = require("@playwright/test");
const { gotoWithStallReport } = require("./goto-stall-report");

const STAND_IN = "**/stalled-page";

const serve = (page, html) => page.route(STAND_IN, (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Stand-in</title>${html}` }));

const reports = () => test.info().attachments.filter((a) => a.name === "goto-stall.txt").map((a) => String(a.body));

test("a page stuck in a loop after DOMContentLoaded is reported by the name of the looping function, and the load still succeeds once it ends", async ({ page }) => {
  await serve(page, `<img src="/held-picture.png"><script>
    function spinTheWheel(until) { while (performance.now() < until) Math.sqrt(until); }
    document.addEventListener("DOMContentLoaded", () => setTimeout(() => spinTheWheel(performance.now() + 4000), 50));
  </script>`);
  await page.route("**/held-picture.png", (route) => setTimeout(() => route.fulfill({ contentType: "image/png", body: "" }).catch(() => {}), 2000));
  const response = await gotoWithStallReport(page, "/stalled-page", { stalledAfterMs: 1500 });
  expect(response?.status(), "the load itself is unaffected").toBe(200);
  expect(reports(), "one report").toHaveLength(1);
  expect(reports()[0]).toContain("at spinTheWheel (");
  expect(await page.evaluate(() => document.title), "the page is not left paused").toBe("Stand-in");
});

test("a load held up by a request that never answers is reported by that request, with the page idle", async ({ page }) => {
  let release = () => {};
  const released = new Promise((resolve) => { release = () => resolve(undefined); });
  await serve(page, '<script src="/held-script.js"></script>');
  await page.route("**/held-script.js", async (route) => { await released; await route.fulfill({ contentType: "text/javascript", body: "window.arrived = true" }); });
  const loading = gotoWithStallReport(page, "/stalled-page", { stalledAfterMs: 500 });
  await expect.poll(reports).toHaveLength(1);
  release();
  await loading;
  expect(reports()[0]).toContain("none running, the page answers CDP and is idle");
  expect(reports()[0]).toContain("Requests outstanding: 1\n");
  expect(reports()[0]).toMatch(/GET \S+\/held-script\.js \(script, \d+ ms, no answer yet\)/);
  expect(await page.evaluate(() => "arrived" in window), "the held script still runs").toBe(true);
});

test("a load that times out keeps its own error and is reported", async ({ page }) => {
  page.setDefaultNavigationTimeout(1000);
  await serve(page, '<script src="/held-script.js"></script>');
  await page.route("**/held-script.js", () => {});
  await expect(gotoWithStallReport(page, "/stalled-page")).rejects.toThrow(/page\.goto: Timeout 1000ms exceeded/);
  expect(reports()).toHaveLength(1);
  expect(reports()[0]).toContain("/held-script.js");
});

test("a load that finishes leaves no report", async ({ page }) => {
  await serve(page, "<p>Ready</p>");
  await gotoWithStallReport(page, "/stalled-page");
  expect(reports()).toHaveLength(0);
});

/** Stands in for the page's CDP session: `answer` decides how each command, or the opening ("open"), is answered. */
function fakeDebugger(page, answer) {
  const sent = /** @type {string[]} */ ([]);
  const send = async (/** @type {string} */ method) => { sent.push(method); return answer(method); };
  const session = { send, on: () => {}, detach: () => send("detach") };
  // @ts-ignore only what goto-stall-report.js uses
  page.context().newCDPSession = async () => { await send("open"); return session; };
  return sent;
}

test("a load that succeeds near the deadline returns without waiting for the report under way", async ({ page }) => {
  let release = () => {};
  const released = new Promise((resolve) => { release = () => resolve(undefined); });
  await serve(page, '<script src="/held-script.js"></script>');
  await page.route("**/held-script.js", async (route) => { await released; await route.fulfill({ contentType: "text/javascript", body: "" }); });
  // The page is let go as the report asks it to pause; the pause itself is never answered, so the report has to wait it out.
  const sent = fakeDebugger(page, (method) => {
    if (method !== "Debugger.pause") return undefined;
    release();
    return new Promise(() => {});
  });
  let settled = false;
  let report = /** @type {Promise<void> | null} */ (null);
  const onReport = (/** @type {Promise<void>} */ begun) => { report = begun.then(() => { settled = true; }); };
  const response = await gotoWithStallReport(page, "/stalled-page", { stalledAfterMs: 500, msLeft: 9000, onReport });
  expect(response?.status()).toBe(200);
  expect(sent, "a report was under way").toContain("Debugger.pause");
  expect(settled, "the load returned while it was still under way").toBe(false);
  await expect.poll(() => sent, "the page is let go").toContain("detach");
  await report;
  expect(settled, "the report has run its course").toBe(true);
  expect(reports(), "and it is dropped, not written late").toHaveLength(0);
});

test("a load with too little time left for a report is not touched", async ({ page }) => {
  await serve(page, "<p>Ready</p>");
  const sent = fakeDebugger(page, () => undefined);
  const response = await gotoWithStallReport(page, "/stalled-page", { msLeft: 3000 });
  expect(response?.status()).toBe(200);
  expect(sent, "no debugger is opened").toEqual([]);
  expect(reports()).toHaveLength(0);
});

test("a load does not wait for a debugger that is slow to open, and its late failure goes unnoticed", async ({ page }) => {
  let opened = false;
  let requestedAfterOpening = null;
  await page.route(STAND_IN, (route) => { requestedAfterOpening = opened; return route.fulfill({ contentType: "text/html", body: "Ready" }); });
  const sent = fakeDebugger(page, async (method) => {
    if (method === "open") { await new Promise((resolve) => setTimeout(resolve, 900)); opened = true; return; }
    if (method === "Debugger.enable") await new Promise((resolve) => setTimeout(resolve, 900));
    throw new Error("Target page, context or browser has been closed");
  });
  await gotoWithStallReport(page, "/stalled-page");
  expect(requestedAfterOpening, "the page was asked for before the debugger had opened").toBe(false);
  // Letting go of the page is the last thing it does, and that fails too. Node raises a failure nobody handled before it runs
  // the next setImmediate, and the runner then fails this test.
  await expect.poll(() => sent, "the debugger failed to open and was let go").toContain("detach");
  await new Promise((resolve) => setImmediate(resolve));
});
