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
