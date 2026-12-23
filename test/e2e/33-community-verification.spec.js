// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, FIXTURE_TREE, skipOnboarding, mockCowApi, denyGeolocationUnlessGranted, gotoAndWaitForMap, waitForFrames, waitForUiToSettle, tapCanvasPoint, renderedColor, token, transparent, RING_RESTING_OPACITY } = require("./helpers");
const businessIndex = require("../../data/business-slugs.json");

const PLACE = businessIndex.entries.find((e) => e.key === "pubs" && e.lat != null);

const REPORT_URL = "**/api/community/report";
const OVERLAY_URL = "**/api/community/overlay";


// Far from the thing (or with no location) the check is the quiet row. Unfold it first, as a walker would;
// a no-op once the card is open or answered.
async function openCheck(page) {
  // Wait for the card itself: whether it is the quiet row can only be decided once it is on the page.
  await page.locator("#inspectorBody .community-check").first().waitFor({ state: "attached" });
  const toggle = page.locator("#inspectorBody .community-quiet-toggle");
  if (await toggle.isVisible() && (await toggle.getAttribute("aria-expanded")) !== "true") {
    await toggle.click();
    // The card slides open over a transition; let it finish, so a second call (or the next click) sees the settled card
    // and never taps a control that is still moving or folds the card again.
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await waitForUiToSettle(page);
  }
}

// Open a place's "Something not right?" alternatives and wait until they are really open and still: the click only
// registers once the card is settled, and a choice can only be pressed once its button is visible.
async function openPlaceChoices(page) {
  await openCheck(page);
  const more = page.locator(".community-check-place .community-or");
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".community-check-place .community-choices")).toBeVisible();
  await waitForUiToSettle(page);
}

test.describe("Community tree verification", () => {
  test.beforeEach(async ({ page }) => {
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) })
    );
  });

  test("a tree's detail screen offers the community checks", async ({ page }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator(".community-check")).toContainText("Help check this tree");
    await expect(page.locator("[data-action='community-report']")).toHaveCount(6);
  });

  test("a fresh community overlay pushed by the service worker shows on an open tree without a reload", async ({ page }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.getByLabel(/Verified by \d+ people/)).toHaveCount(0);

    await page.evaluate((recordNumber) => {
      const data = { generatedAt: Date.now(), entries: { [`tree:${recordNumber}`]: { s: "confirmed", n: 3 } } };
      navigator.serviceWorker.dispatchEvent(new MessageEvent("message", { data: { type: "COMMUNITY_UPDATED", data } }));
    }, FIXTURE_TREE.recordNumber);

    await expect(page.getByLabel("Verified by 3 people")).toBeVisible();
  });

  test("a cold load of /community never flashes the Nearby list", async ({ page }) => {
    await page.addInitScript(() => {
      window.__sawNearby = false;
      new MutationObserver(() => {
        if (document.querySelector("[data-overview-type]") && !document.querySelector(".community-action-card")) window.__sawNearby = true;
      }).observe(document, { childList: true, subtree: true });
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (m) => { if (m.type() === "error" && /initiali[sz]ation/.test(m.text())) errors.push(m.text()); });
    await setup(page, "/community");
    await expect(page.locator(".community-action-card")).toBeVisible();
    expect(await page.evaluate(() => window.__sawNearby)).toBe(false);
    expect(errors).toEqual([]);
  });

  // The verify button and the problem chips press with the shared press look (the Nearby row's pressed fill and border)
  // while their labels stay readable on it.
  test("pressing the verify button and a problem chip uses the shared pressed look and keeps the label legible", async ({ page }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await openCheck(page);
    await page.locator(".community-check .community-more").click();
    const channel = (css) => (css.match(/[\d.]+/g) || []).map(Number);
    const lum = ([r, g, b]) => { const [x, y, z] = [r, g, b].map((c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * x + 0.7152 * y + 0.0722 * z; };
    const pressedFill = await token(page, "tile-press-bg");
    const pressedBorder = await token(page, "tile-press-border");
    for (const selector of [".community-check .community-verify", ".community-check .community-choices .community-chip:not(.community-correct)"]) {
      const control = page.locator(selector).first();
      await expect(control).toBeVisible();
      await control.scrollIntoViewIfNeeded();
      const box = await control.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await expect.poll(() => control.evaluate((el) => el.matches(":active"))).toBe(true);
      await waitForUiToSettle(page);
      await expect.poll(() => control.evaluate((el) => getComputedStyle(el).backgroundColor), `${selector} pressed fill`).toBe(pressedFill);
      const look = await control.evaluate((el) => ({ border: getComputedStyle(el).borderTopColor, text: getComputedStyle(el.querySelector("strong")).color }));
      expect(look.border, `${selector} pressed border`).toBe(pressedBorder);
      const [hi, lo] = [lum(channel(look.text)), lum(channel(pressedFill))].sort((x, y) => y - x);
      expect((hi + 0.05) / (lo + 0.05), `${selector} label on the pressed fill`).toBeGreaterThanOrEqual(4.5);
      await page.mouse.move(1, 1);
      await page.mouse.up();
    }
  });

  test("the check block is one box and sits above the Nearest section", async ({ page }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    const box = page.locator(".community-check");
    await openCheck(page);
    await expect(box.locator("[data-action='community-report'][data-status='VERIFIED']")).toBeVisible();
    // "Something not right?" and its choices live inside the same box as the heading and verify action
    await expect(box.locator(".community-or")).toContainText("Something not right?");
    // The verify action stays focused on the decision; the range note explains points separately.
    await expect(box.locator(".community-verify")).toContainText("Verify");
    await expect(box.locator(".community-verify .community-points-chip")).toHaveCount(0);
    // The alternatives stay folded until asked for.
    await expect(box.locator(".community-choices")).toBeHidden();
    await openCheck(page);
    await box.locator(".community-or").click();
    await expect(box.locator(".community-choices")).toBeVisible();
    const boxTop = (await box.boundingBox()).y;
    const nearestTop = (await page.locator('h3.detail-section-heading:has-text("Nearest")').boundingBox()).y;
    expect(boxTop).toBeLessThan(nearestTop);
  });

  test("verifying a tree shows the user's report at once and sends it to the server", async ({ page }) => {
    const posted = [];
    await page.route(REPORT_URL, async (route) => {
      posted.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    // A check returns to Nearby; the browser's back goes to the tree again.
    await page.goBack();
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await expect(page.locator(".community-mine")).toContainText("You reported: Verified here");
    await expect(page.locator(".community-head")).toHaveClass(/community-head-reported/);
    await expect(page.locator(".detail-top-row .community-verified-chip")).toContainText("1");
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toMatchObject({ kind: "tree", target: `tree:${FIXTURE_TREE.recordNumber}`, status: "VERIFIED" });
  });

  test("verifying a tree bumps the verified count at the top of its page straight away", async ({ page }) => {
    await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator(".detail-top-row .community-verified-chip")).toHaveCount(0);
    await page.evaluate((rn) => {
      const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === rn);
      state.userLocation = { latitude: tree.lat ?? tree.latitude, longitude: tree.lon ?? tree.longitude, accuracy: 5, isDefault: false };
    }, FIXTURE_TREE.recordNumber);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    // A check returns to Nearby; the browser's back goes to the tree again.
    await page.goBack();
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await expect(page.locator(".detail-top-row .community-verified-chip")).toContainText("1");
  });

  test("a local verify shows at the top before the server confirms it", async ({ page }) => {
    await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    // A check returns to Nearby; the browser's back goes to the tree again.
    await page.goBack();
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await expect(page.locator(".detail-top-row .community-verified-chip")).toHaveAttribute("aria-label", "You verified this tree");
  });

  test("a tree report the server refuses is shown as not sent and can be sent again", async ({ page }) => {
    let refuse = true;
    const calls = [];
    await page.route(REPORT_URL, (route) => {
      calls.push(route.request().postDataJSON());
      return route.fulfill(refuse
        ? { status: 400, contentType: "application/json", body: JSON.stringify({ error: "that report was not accepted" }) }
        : { status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect.poll(() => calls.length).toBe(1);
    await page.click("#reportToggle");
    await expect(page.locator(".community-log-item .community-pill")).toContainText("Couldn't send");
    await expect(page.locator(".community-log-error")).toContainText("not accepted");
    refuse = false;
    await page.click("[data-action='community-retry']");
    await expect(page.locator(".community-log-item .community-pill")).not.toContainText("Couldn't send");
    // The pill clears the moment the retry starts, before the request reaches the mock.
    await expect.poll(() => calls.length).toBe(2);
    expect(calls[0].id).toBe(calls[1].id);
    await expect(page.locator(".community-log-error")).toHaveCount(0);
  });

  test("keyboard focus moves to the Your Finds heading when Send again is used", async ({ page }) => {
    let refuse = true;
    await page.route(REPORT_URL, (route) => route.fulfill(refuse
      ? { status: 400, contentType: "application/json", body: JSON.stringify({ error: "that report was not accepted" }) }
      : { status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await page.click("#reportToggle");
    const again = page.locator("[data-action='community-retry']");
    await expect(again).toBeVisible();
    await expect(page.locator(".community-log-error")).toContainText("not accepted");
    refuse = false;
    await again.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".community-log-error")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: /Your Finds/ })).toBeFocused();
  });

  test("queued feedback the server refuses is shown as not sent and can be sent again", async ({ page }) => {
    let refuse = true;
    const calls = [];
    await page.route("**/.netlify/functions/report-missing-data", (route) => {
      calls.push(route.request().postDataJSON());
      return route.fulfill(refuse
        ? { status: 400, contentType: "application/json", body: JSON.stringify({ error: "details are required" }) }
        : { status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, issueUrl: "https://github.com/example/repo/issues/3" }) });
    });
    await setup(page, "/community");
    await page.evaluate(() => {
      const payload = { requestId: "fb-test-1", reportType: "bug", details: "The map froze" };
      communityNoteFeedback(payload);
      return outboxAdd({ id: "fb-test-1", url: COMMUNITY_ISSUE_URL, payload }).then(() => outboxFlush());
    });
    await expect.poll(() => calls.length).toBe(1);
    await expect(page.locator(".community-log-item .community-pill")).toContainText("Couldn't send");
    refuse = false;
    await page.click("[data-action='community-retry']");
    await expect.poll(() => calls.length).toBe(2);
    await expect(page.locator(".community-log-item .community-pill")).not.toContainText("Couldn't send");
  });

  test("a report made offline is kept and sent when the connection returns", async ({ page, context }) => {
    const posted = [];
    await page.route(REPORT_URL, async (route) => {
      posted.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await context.setOffline(true);
    await openCheck(page);
    await page.click(".community-or");
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='NOT_HERE']");
    // A check returns to Nearby; the browser's back goes to the tree again.
    await page.goBack();
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await expect(page.locator(".community-mine")).toContainText("No tree found here");
    expect(posted).toHaveLength(0);
    await context.setOffline(false);
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0].status).toBe("NOT_HERE");
  });

  test("the Community screen shows a log of the user's own contributions with their state", async ({ page }) => {
    await page.route(REPORT_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) })
    );
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(page.locator("#inspectorBody .tree-detail")).toHaveCount(0);
    await page.click("#reportToggle");
    await expect(page.locator("#inspectorTitle").last()).toContainText("Community");
    await expect(page.locator(".community-contributions")).toContainText("Your contributions");
    await expect(page.locator(".community-rank")).toContainText("Seedling");
    await expect(page.locator(".community-rank-card .community-level-coin[data-coin='seedling']")).toBeVisible();
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await expect(page.locator(".community-log-item")).toContainText("Verified here");
  });

  test("Your Finds rows show the find's own category icon with the status icon on it", async ({ page }) => {
    await page.addInitScript(({ placeKey }) => {
      if (localStorage.getItem("seeded-cat-icons")) return;
      localStorage.setItem("seeded-cat-icons", "1");
      const now = Date.now();
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        "tree:17338": { id: "cat-icon-tree-01", kind: "tree", status: "VERIFIED", ts: now - 1000 },
        [placeKey]: { id: "cat-icon-place-01", kind: "place", status: "OPEN_CONFIRMED", name: "Bald Faced Stag", ts: now - 2000 },
        "feedback:cat-icon-fb-01": { id: "cat-icon-fb-01", kind: "feedback", status: "FEEDBACK", name: "A note", ts: now - 3000 },
      }));
    }, { placeKey: `place:id:${PLACE.id}` });
    // Open a tree first so the tree and place data are loaded, then go to the Community screen.
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.click("#reportToggle");
    const rows = page.locator(".community-log-item");
    await expect(rows).toHaveCount(3);
    const treeRow = rows.filter({ hasText: "English Oak" });
    await expect(treeRow.locator(".community-log-icon svg")).toBeVisible();
    await expect(treeRow.locator("img[src*='oak']")).toBeVisible();
    const placeRow = rows.filter({ hasText: "Bald Faced Stag" });
    await expect(placeRow.locator(".community-log-icon svg")).toBeVisible();
    await expect(placeRow.locator("img.community-log-cat-icon")).toBeVisible();
    // Feedback has no category, so it shows only the status icon.
    const feedbackRow = rows.filter({ hasText: "A note" });
    await expect(feedbackRow.locator(".community-log-icon svg")).toBeVisible();
    await expect(feedbackRow.locator("img.community-log-cat-icon")).toHaveCount(0);
  });

  test("the Your Finds section is open and the whole tile opens its tree", async ({ page }) => {
    await page.route(REPORT_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) })
    );
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(page.locator("#inspectorBody .tree-detail")).toHaveCount(0);
    await page.click("#reportToggle");
    await expect(page.getByRole("heading", { name: /Your Finds/ })).toBeVisible();
    // The hero stat tile uses the same name as the section.
    await expect(page.locator("#communityContributions").getByText("Your Finds", { exact: true })).toBeVisible();
    await expect(page.locator("#communityLog")).not.toHaveClass(/is-loading/);
    const tile = page.locator(".community-log-item").first();
    await expect(tile).toBeVisible();
    // The name link's ::after covers the whole tile, so a click in its corner opens the tree.
    // The locator click waits for the tile to be stable and scrolls it into view itself.
    await tile.click({ position: { x: 6, y: 6 } });
    await expect(page.locator("#inspectorTitle").last()).not.toContainText("Community");
  });

  test("when signed out, backup lives in the signed-out account card, one Feedback card links to the feedback form, trees link to /nearby/trees", async ({ page }) => {
    await setup(page, "/community");
    await expect(page.locator("#communityAccount .community-recover")).toBeVisible();
    await expect(page.locator("a.community-feedback-link")).toHaveAttribute("href", "/feedback");
    await expect(page.locator(".community-action-row").first()).toHaveAttribute("href", "/nearby/trees");
  });

  test("a reported tree can be changed, which brings the choices back with the current one marked", async ({ page }) => {
    await page.route(REPORT_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) })
    );
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await openCheck(page);
    await page.click(".community-or");
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='NOT_HERE']");
    // A check returns to Nearby; the browser's back goes to the tree again.
    await page.goBack();
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await expect(page.locator("[data-action='community-report']")).toHaveCount(0);
    await expect(page.locator(".detail-top-row .community-status-problem-chip")).toContainText("1");
    await page.click("[data-action='community-change']");
    await expect(page.locator("[data-action='community-report']")).toHaveCount(6);
    await expect(page.locator("[data-action='community-report'][data-status='NOT_HERE']")).toHaveClass(/is-chosen/);
    // Changing an answer opens the alternatives so the current one is in view.
    await expect(page.locator(".community-choices")).toBeVisible();
  });

  test("a local tree problem stays visible in the header after a newer snapshot", async ({ page }) => {
    const target = `tree:${FIXTURE_TREE.recordNumber}`;
    await page.addInitScript((localTarget) => {
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        [localTarget]: { id: "local-tree-problem", status: "NOT_HERE", ts: Date.now() - 60_000 },
      }));
    }, target);
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: Date.now(), entries: {} }) })
    );
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator(".detail-top-row .community-status-problem-chip")).toContainText("1");
    await expect(page.locator(".community-mine")).toContainText("No tree found here");
  });

  test("a local tree verification stays visible in the header after a newer snapshot", async ({ page }) => {
    const target = `tree:${FIXTURE_TREE.recordNumber}`;
    await page.addInitScript((localTarget) => {
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        [localTarget]: { id: "local-tree-verified", status: "VERIFIED", ts: Date.now() - 60_000 },
      }));
    }, target);
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: Date.now(), entries: {} }) })
    );
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator(".detail-top-row .community-verified-chip")).toContainText("1");
    await expect(page.locator(".community-mine")).toContainText("Verified here");
  });

  test("a tree the community has questioned is flagged but keeps its official details", async ({ page }) => {
    await page.unroute(OVERLAY_URL);
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ generatedAt: 1, entries: { [`tree:${FIXTURE_TREE.recordNumber}`]: { s: "questioned", st: "NOT_HERE", n: 2, t: 1 } } }),
      })
    );
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator(".community-badge-questioned")).toContainText("Questioned by the community");
    await expect(page.locator(".detail-top-row .community-status-problem-chip")).toContainText("2");
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
  });

  test("adding a missing tree is a form: nothing is sent or logged until the user submits it", async ({ page }) => {
    const posted = [];
    await page.route(REPORT_URL, async (route) => {
      posted.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await setup(page, "/feedback");
    await page.selectOption("#reportType", "tree");
    await expect(page.locator("#communityAddTreeForm")).toBeVisible();
    await expect(page.locator("#communityLocationStatus")).toContainText("Turn on location");
    await expect(page.locator("#communityAddTreeSubmit")).toBeDisabled();
    expect(posted).toHaveLength(0);
    await expect(page.locator(".community-log-item")).toHaveCount(0);
  });
});

test.describe("Community tree verification with location shared", () => {
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

  test("a cold load of /community next to a tree never flashes the Nearby list over the Community screen", async ({ page }) => {
    await page.addInitScript(() => {
      window.__sawNearby = false;
      new MutationObserver(() => {
        if (document.querySelector("[data-overview-type]") && !document.querySelector(".community-action-card")) window.__sawNearby = true;
      }).observe(document, { childList: true, subtree: true });
    });
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    await setup(page, "/community");
    await expect(page.locator(".community-action-card")).toBeVisible();
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.nearestTree);
    await waitForFrames(page, 100);
    expect(await page.evaluate(() => window.__sawNearby)).toBe(false);
  });

  test("a missing tree needs its tag number, then goes off with the user's own accurate position", async ({ page }) => {
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) })
    );
    const posted = [];
    await page.route(REPORT_URL, async (route) => {
      posted.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await setup(page, "/feedback");
    await page.selectOption("#reportType", "tree");
    await expect(page.locator("#communityLocationStatus")).toContainText("accurate to");
    await expect(page.locator("#communityAddTreeSubmit")).toBeDisabled();
    await page.fill("#communityTagInput", "T-9001");
    await expect(page.locator("#communityAddTreeSubmit")).toBeEnabled();
    expect(posted).toHaveLength(0);
    await page.click("#communityAddTreeSubmit");
    await expect(page.locator(".community-add-tree .community-mine")).toContainText("Tree T-9001 saved");
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toMatchObject({ kind: "tree", status: "NEW_TREE", tagNumber: "T-9001" });
    expect(posted[0].lat).toBeCloseTo(51.665, 2);
    expect(posted[0].accuracy).toBeLessThanOrEqual(30);
    // The report shows in the log on the Community screen.
    await page.click("#reportToggle");
    await expect(page.getByRole("heading", { name: /Your Finds/ })).toBeVisible();
    await expect(page.locator(".community-log-item").first()).toBeVisible();
    await expect(page.locator(".community-log-item").filter({ hasText: "Tree T-9001" })).toBeVisible();
  });

  test("the Community screen highlights what the user has marked on the map, and only there", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        "tree:900001": { id: "m1", status: "VERIFIED", ts: Date.now(), lat: 51.6663, lon: 0.045 },
        "tree:900002": { id: "m2", status: "NOT_HERE", ts: Date.now(), lat: 51.6637, lon: 0.045 },
        "new:T-1": { id: "m3", status: "NEW_TREE", ts: Date.now(), lat: 51.665, lon: 0.0473, name: "Tree T-1" },
      }));
    });
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {}, reports: [] }) })
    );
    await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, body: "{}" }));
    await setup(page, "/community");
    const legend = page.locator(".community-legend");
    await expect(legend).toContainText("Verified");
    await expect(legend).toContainText("Reported wrong");
    await expect(legend).toContainText("Added by you");
    expect(await page.evaluate(() => communityMapMarks().map((m) => m.kind).sort())).toEqual(["added", "questioned", "verified"]);

    // The verified mark is a green disc on the map; sample just beside its tick. Only that mark is drawn for
    // this check, so a neighbour's disc can never sit over the sampled pixel.
    await page.evaluate(() => {
      const verified = communityMapMarks().filter((m) => m.kind === "verified");
      window.communityMapMarks = () => verified;
      requestDraw();
    });
    const sampleVerified = () => page.evaluate(() => {
      const mark = communityMapMarks().find((m) => m.kind === "verified");
      const p = worldToScreen(projectLonLat(mark.lon, mark.lat));
      const dpr = pixelRatio();
      const k = state.canvasMotion.scale;
      const data = els.canvas.getContext("2d").getImageData(Math.round((p.x + 7 * dpr) * k), Math.round(p.y * k), 1, 1).data;
      return { r: data[0], g: data[1], b: data[2], a: data[3] };
    });
    // The mark's own green (#2f8a4f), not the map's.
    const isMarkGreen = (c) => Math.abs(c.r - 47) < 8 && Math.abs(c.g - 138) < 8 && Math.abs(c.b - 79) < 8;
    await expect.poll(async () => isMarkGreen(await sampleVerified())).toBe(true);

    // ...and it is gone again once the user leaves the Community screen.
    await page.click("#nearbyToggle");
    await expect.poll(async () => isMarkGreen(await sampleVerified())).toBe(false);
  });

  test("tapping a single community mark on the map opens that tree's panel", async ({ page }) => {
    await page.addInitScript((record) => {
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        [`tree:${record}`]: { id: "tap1", status: "VERIFIED", ts: Date.now() },
      }));
    }, FIXTURE_TREE.recordNumber);
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {}, reports: [] }) })
    );
    await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, body: "{}" }));
    await setup(page, "/community");
    await page.evaluate(() => fitCommunityOwnMarks({ animate: false }));
    await waitForUiToSettle(page);
    await expect.poll(() => page.evaluate(() => buildActiveMapMarkers(worldToScreen, false).map((m) => m.items.length))).toEqual([1]);
    const at = await page.evaluate(() => {
      const mark = buildActiveMapMarkers(worldToScreen, false)[0];
      return { x: mark.screenPt.x, y: mark.screenPt.y };
    });
    await tapCanvasPoint(page, at);
    await expect(page.locator("#inspectorTitle")).toHaveText(FIXTURE_TREE.commonName);
  });

  async function tapLoneCommunityMark(page, local) {
    await page.addInitScript((value) => localStorage.setItem("ff-community-local-v1", JSON.stringify(value)), local);
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {}, reports: [] }) })
    );
    await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, body: "{}" }));
    await setup(page, "/community");
    await page.evaluate(() => fitCommunityOwnMarks({ animate: false }));
    await waitForUiToSettle(page);
    await expect.poll(() => page.evaluate(() => buildActiveMapMarkers(worldToScreen, false).map((m) => m.items.length))).toEqual([1]);
    const at = await page.evaluate(() => {
      const mark = buildActiveMapMarkers(worldToScreen, false)[0];
      return { x: mark.screenPt.x, y: mark.screenPt.y };
    });
    await tapCanvasPoint(page, at);
  }

  test("tapping a single community place mark on the map opens that place's panel", async ({ page }) => {
    await tapLoneCommunityMark(page, {
      [`place:id:${PLACE.id}`]: { id: "tapplace1", status: "OPEN_CONFIRMED", ts: Date.now(), kind: "place", name: PLACE.name, lat: PLACE.lat, lon: PLACE.lon },
    });
    await expect(page.locator("#inspectorTitle")).toHaveText(PLACE.name);
  });

  test("tapping an untagged added-tree community mark on the map opens no panel", async ({ page }) => {
    await tapLoneCommunityMark(page, {
      "new:51.665000,0.045000": { id: "tapnew1", status: "NEW_TREE", ts: Date.now(), lat: 51.665, lon: 0.045 },
    });
    await waitForUiToSettle(page);
    await expect(page.locator("#inspectorTitle")).toHaveText("Community");
  });

  test("a mark saved in another tab appears on the Community screen without reopening it", async ({ page, context }) => {
    const log = (extra) => ({
      "tree:900001": { id: "m1", status: "VERIFIED", ts: 1, lat: 51.6663, lon: 0.045 },
      ...extra,
    });
    await page.addInitScript((value) => { if (!localStorage.getItem("ff-community-local-v1")) localStorage.setItem("ff-community-local-v1", JSON.stringify(value)); }, log());
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {}, reports: [] }) }));
    await setup(page, "/community");
    const drawnMarks = () => page.evaluate(() => Object.values(activeIconLookup()).reduce((sum, set) => sum + set.size, 0));
    await expect.poll(drawnMarks).toBe(1);

    // A second tab of the same site saves another report; this tab only hears the browser's storage event.
    const other = await context.newPage();
    await other.route("**/*", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>other tab</title>" }));
    await other.goto(new URL("/other-tab", page.url()).href);
    await other.evaluate((value) => localStorage.setItem("ff-community-local-v1", JSON.stringify(value)),
      log({ "new:T-2": { id: "m2", status: "NEW_TREE", ts: 1, lat: 51.665, lon: 0.0473, name: "Tree T-2" } }));
    await expect.poll(drawnMarks).toBe(2);
    await other.close();
  });

  test.describe("marks are grouped by the map's own clustering", () => {
    // Six marks within a few hundred metres of each other, relative to the framing (all three kinds), and two single marks several kilometres
    // either side, so the framing that shows all of them puts the six under one badge.
    const SIX = [[0, 0, "VERIFIED"], [1, 0, "VERIFIED"], [0, 1, "NOT_HERE"], [1, 1, "NOT_HERE"], [2, 0.5, "NEW_TREE"], [-1, 0.5, "VERIFIED"]];
    const seed = (extra, step = 4e-3) => {
      const local = {};
      SIX.forEach(([dLat, dLon, status], i) => {
        local[status === "NEW_TREE" ? `new:T-${i}` : `tree:90010${i}`] = { id: `g${i}`, status, ts: 1, lat: 51.665 + dLat * step, lon: 0.045 + dLon * step };
      });
      if (extra) {
        local["tree:900200"] = { id: "n1", status: "VERIFIED", ts: 1, lat: 51.745, lon: 0.045 };
        local["tree:900201"] = { id: "s1", status: "NOT_HERE", ts: 1, lat: 51.585, lon: 0.045 };
      }
      return local;
    };
    async function open(page, local) {
      await page.addInitScript((value) => localStorage.setItem("ff-community-local-v1", JSON.stringify(value)), local);
      await page.route(OVERLAY_URL, (route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {}, reports: [] }) }));
      await setup(page, "/community");
      await page.evaluate(() => fitCommunityOwnMarks({ animate: true }));
      await waitForUiToSettle(page);
      await expect.poll(() => markerSizes(page)).not.toEqual([]);
    }
    const markerSizes = (page) => page.evaluate(() =>
      buildActiveMapMarkers(worldToScreen, false).map((m) => m.items.length).sort((a, b) => b - a));
    // Where the biggest marker's face is, in canvas pixels.
    const groupFace = (page) => page.evaluate(() => {
      const group = buildActiveMapMarkers(worldToScreen, false).sort((a, b) => b.items.length - a.items.length)[0];
      const g = clusterBadgeGeometry(group.screenPt.x, group.screenPt.y, group.items.length, pixelRatio(), 1);
      return { x: g.left + g.width / 2, y: (g.top + g.bottom) / 2, count: group.items.length };
    });
    const clientOf = (page, p) => page.evaluate((pt) => {
      const rect = (els.mapStage || els.canvas).getBoundingClientRect();
      return { x: rect.left + (pt.x - state.canvasInsetX) / pixelRatio(), y: rect.top + (pt.y - state.canvasInsetY) / pixelRatio() };
    }, p);

    test("marks standing close together show as one group with their count, singles stay single", async ({ page }) => {
      await open(page, seed(true));
      expect(await markerSizes(page)).toEqual([6, 1, 1]);
      const painted = await page.evaluate(() => {
        const texts = [];
        const original = CanvasRenderingContext2D.prototype.fillText;
        CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) { texts.push(String(text)); return original.call(this, text, ...rest); };
        try { draw(); } finally { CanvasRenderingContext2D.prototype.fillText = original; }
        return texts;
      });
      expect(painted).toContain("6");
      const kinds = await page.evaluate(() => buildActiveMapMarkers(worldToScreen, false)
        .find((m) => m.items.length === 6).items.map((i) => i.kind).sort().join());
      expect(kinds).toBe("added,questioned,questioned,verified,verified,verified");
    });

    test("marks far apart stay individual discs", async ({ page }) => {
      await open(page, { "tree:900300": { id: "f1", status: "VERIFIED", ts: 1, lat: 51.665, lon: 0.045 },
        "tree:900301": { id: "f2", status: "NOT_HERE", ts: 1, lat: 51.675, lon: 0.045 },
        "new:T-far": { id: "f3", status: "NEW_TREE", ts: 1, lat: 51.655, lon: 0.045 } });
      expect(await markerSizes(page)).toEqual([1, 1, 1]);
    });

    test("panning moves the group with the map and never regroups it", async ({ page }) => {
      await open(page, seed(true));
      const before = await page.evaluate(() => {
        window.__before = buildActiveMapMarkers(worldToScreen, false).map((m) => ({ items: m.items.slice(), x: m.screenPt.x, y: m.screenPt.y }));
        return { tx: state.viewport.tx, ty: state.viewport.ty };
      });
      const face = await groupFace(page);
      const at = await clientOf(page, face);
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      // Towards the middle of the data: the Community camera opens centred on the marks, which on a wide screen can leave
      // the view already past the pan limit on one side, so a drag further out (revealing more blank map) is held by
      // design, while one towards the data moves the map. The direction is read from where the view sits.
      const toward = await page.evaluate(() => {
        const rect = bestVisibleCanvasRect();
        const centre = rawScreenToWorld(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return { x: centre.x < (state.bounds.minX + state.bounds.maxX) / 2 ? -1 : 1, y: centre.y > (state.bounds.minY + state.bounds.maxY) / 2 ? 1 : -1 };
      });
      await page.mouse.move(at.x + toward.x * 40, at.y + toward.y * 24, { steps: 6 });
      await page.mouse.up();
      await expect.poll(() => page.evaluate((b) => state.viewport.tx !== b.tx, before)).toBe(true);
      const result = await page.evaluate((b) => {
        const dx = state.viewport.tx - b.tx, dy = state.viewport.ty - b.ty;
        const now = buildActiveMapMarkers(worldToScreen, false);
        return now.map((m, i) => ({
          sameItems: m.items.length === window.__before[i].items.length && m.items.every((item, j) => item === window.__before[i].items[j]),
          movedBy: [Math.round(m.screenPt.x - window.__before[i].x - dx), Math.round(m.screenPt.y - window.__before[i].y - dy)],
        }));
      }, before);
      expect(result).toHaveLength(3);
      for (const marker of result) {
        expect(marker.sameItems).toBe(true);
        expect(marker.movedBy).toEqual([0, 0]);
      }
    });

    test("the pointer shows a hand over a group of marks", async ({ page }) => {
      await open(page, seed(true));
      const at = await clientOf(page, await groupFace(page));
      await page.mouse.move(at.x, at.y);
      await expect.poll(() => page.evaluate(() => els.canvas.style.cursor)).toBe("pointer");
    });

    async function tapGroupAndExpectItsMembersToSeparate(page) {
      const before = await page.evaluate(() => ({ scale: state.viewport.scale, radius: state.walkingDistanceMinutes }));
      const face = await groupFace(page);
      expect(face.count).toBe(6);
      await tapCanvasPoint(page, face);
      await waitForUiToSettle(page);
      await expect.poll(() => page.evaluate(() => {
        const markers = buildActiveMapMarkers(worldToScreen, false);
        return markers.length > 3 && markers.every((m) => m.items.length < 6);
      })).toBe(true);
      const after = await page.evaluate(() => ({
        scale: state.viewport.scale, radius: state.walkingDistanceMinutes, path: location.pathname,
        selected: state.selected && state.selected.type, anchor: state.nearbyAnchor, expanded: state.clusterExpanded,
        title: document.getElementById("inspectorTitle").textContent,
      }));
      expect(after.scale).toBeGreaterThan(before.scale);
      expect(after).toMatchObject({ radius: before.radius, path: "/community", selected: "community", anchor: null, expanded: null, title: "Community" });
    }

    test("tapping a group zooms in until its members separate and stays on the Community screen", async ({ page }) => {
      await open(page, seed(true));
      await tapGroupAndExpectItsMembersToSeparate(page);
    });

    test.describe("with motion", () => {
      test.use({ contextOptions: { reducedMotion: "no-preference" } });
      test("tapping a group glides in until its members separate and stays on the Community screen", async ({ page }) => {
        await open(page, seed(true));
        await tapGroupAndExpectItsMembersToSeparate(page);
      });
    });

    // Two marks a fixed number of screen pixels apart, placed by hand so the test controls the layout.
    async function frameTwoMarks(page, px) {
      await page.evaluate((px) => {
        stopViewportAnimation();
        const d = 1e-3, scale = px * pixelRatio() / d, c = projectLonLat(0.0455, 51.665);
        state.emojiScaleAnimated = 1;
        state.viewport = { scale, tx: els.canvas.width / 2 - c.x * scale, ty: els.canvas.height / 2 - c.y * scale };
        requestDraw();
      }, px);
    }

    test("re-entering the Community screen groups its marks from scratch", async ({ page }) => {
      await open(page, { "tree:900400": { id: "r1", status: "VERIFIED", ts: 1, lat: 51.665, lon: 0.045 },
        "tree:900401": { id: "r2", status: "NOT_HERE", ts: 1, lat: 51.665, lon: 0.046 } });
      // 24 px apart overlaps the two painted pins (about 50 px wide) deeply, so they merge.
      await frameTwoMarks(page, 24);
      await expect.poll(() => markerSizes(page)).toEqual([2]);
      await frameTwoMarks(page, 54);
      // Zooming a little, to 54 px apart (a few px clear of touching, inside the 6 px split margin), keeps the
      // group together (grouping memory)...
      await expect.poll(() => markerSizes(page)).toEqual([2]);
      await page.click("#nearbyToggle");
      await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
      // ...but a new visit at the same scale starts clean, and the two marks are separate.
      await frameTwoMarks(page, 54);
      await page.click("#reportToggle");
      await expect(page.locator(".community-action-card")).toBeVisible();
      await expect.poll(() => markerSizes(page)).toEqual([1, 1]);
    });

    test.describe("at the forest, with the user's location shared", () => {
      test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"], contextOptions: { reducedMotion: "no-preference" } });

      async function openAtForest(page, { step = 1.5e-3, scale = 6000 } = {}) {
        await page.addInitScript((value) => localStorage.setItem("ff-community-local-v1", JSON.stringify(value)), seed(false, step));
        await page.route(OVERLAY_URL, (route) =>
          route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {}, reports: [] }) }));
        await setup(page, "/community");
        await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
        await waitForUiToSettle(page);
        // The walker has pinched out to see the area, so the six marks are one group.
        await page.evaluate(({ scale, step }) => {
          stopViewportAnimation();
          const c = projectLonLat(0.045 + step / 2, 51.665 + step / 2);
          const r = bestVisibleCanvasRect({ assumeInspectorOpen: true });
          state.viewport = { scale, tx: r.x + r.width / 2 - c.x * scale, ty: r.y + r.height / 2 - c.y * scale };
          requestDraw();
        }, { scale, step });
        await expect.poll(() => markerSizes(page)).toEqual([6]);
      }
      const membersSeparateAndOnScreen = (page) => page.evaluate(() => {
        const markers = buildActiveMapMarkers(worldToScreen, false);
        const six = markers.filter((m) => m.items.every((i) => i.key.startsWith("tree:90010") || i.key.startsWith("new:T-")));
        const onScreen = six.every((m) => m.screenPt.x > 0 && m.screenPt.y > 0 && m.screenPt.x < state.canvasLogicalWidth && m.screenPt.y < state.canvasLogicalHeight);
        return markers.length > 1 && six.length > 1 && six.every((m) => m.items.length < 6) && onScreen;
      });

      test("a position update after the zoom does not undo it", async ({ page, context }) => {
        await openAtForest(page);
        await tapCanvasPoint(page, await groupFace(page));
        await waitForUiToSettle(page);
        await expect.poll(() => membersSeparateAndOnScreen(page)).toBe(true);
        const zoomed = await page.evaluate(() => {
          window.__moves = 0;
          const original = window.moveCamera;
          window.moveCamera = (...args) => { window.__moves += 1; return original(...args); };
          return { scale: state.viewport.scale, lat: state.userLocation.latitude };
        });
        await context.setGeolocation({ latitude: 51.6652, longitude: 0.0452, accuracy: 10 });
        await expect.poll(() => page.evaluate((lat) => state.userLocation.latitude !== lat, zoomed.lat)).toBe(true);
        await waitForFrames(page, 60);
        await waitForUiToSettle(page);
        expect(await page.evaluate(() => window.__moves)).toBe(0);
        expect(await page.evaluate(() => state.viewport.scale)).toBeGreaterThanOrEqual(zoomed.scale * 0.999);
      });

      test("with the sheet minimised, tapping a group still lands it in the visible map in one move", async ({ page }) => {
        await openAtForest(page);
        await page.evaluate(() => { setInspectorMinimized(true); });
        await waitForUiToSettle(page);
        await page.evaluate(() => {
          window.__moves = 0;
          const original = window.moveCamera;
          window.moveCamera = (...args) => { window.__moves += 1; return original(...args); };
        });
        await tapCanvasPoint(page, await groupFace(page));
        await waitForUiToSettle(page);
        await waitForFrames(page, 30);
        await waitForUiToSettle(page);
        await expect.poll(() => membersSeparateAndOnScreen(page)).toBe(true);
        expect(await page.evaluate(() => window.__moves)).toBe(1);
        const visible = await page.evaluate(() => {
          const r = bestVisibleCanvasRect();
          return buildActiveMapMarkers(worldToScreen, false).every((m) => m.screenPt.x >= r.x && m.screenPt.x <= r.x + r.width && m.screenPt.y >= r.y && m.screenPt.y <= r.y + r.height);
        });
        expect(visible).toBe(true);
      });

      test("a tap on open ground while the marks are hidden for the glide changes nothing", async ({ page }) => {
        await openAtForest(page);
        const before = await page.evaluate(() => ({ minimized: els.inspector.classList.contains("minimized"), history: history.length }));
        await tapCanvasPoint(page, await groupFace(page));
        // Press open ground in the frame the old marks have finished fading, with the camera still gliding.
        await page.evaluate(() => new Promise((resolve) => {
          const canvas = els.canvas;
          canvas.setPointerCapture = () => {};
          canvas.releasePointerCapture = () => {};
          const tick = () => {
            if (!(markerGroupingPaused() && mapPinFadeOpacity() < 0.01)) return requestAnimationFrame(tick);
            const rect = (els.mapStage || canvas).getBoundingClientRect();
            const clientX = rect.left + (canvas.width * 0.5 - state.canvasInsetX) / pixelRatio();
            const clientY = rect.top + (canvas.height * 0.12 - state.canvasInsetY) / pixelRatio();
            for (const type of ["pointerdown", "pointerup"]) {
              canvas.dispatchEvent(new PointerEvent(type, { pointerId: 2002, clientX, clientY, bubbles: true, cancelable: true, pointerType: "touch" }));
            }
            resolve(true);
          };
          tick();
        }));
        await waitForUiToSettle(page);
        const after = await page.evaluate(() => ({
          anchor: state.nearbyAnchor, selected: state.selected && state.selected.type, path: location.pathname,
          minimized: els.inspector.classList.contains("minimized"), history: history.length,
        }));
        expect(after).toEqual({ anchor: null, selected: "community", path: "/community", minimized: before.minimized, history: before.history });
      });

      test("the zoom never dips below the starting scale on the way in", async ({ page }) => {
        await openAtForest(page);
        const start = await page.evaluate(() => state.viewport.scale);
        await page.evaluate(() => {
          window.__minScale = state.viewport.scale;
          const watch = () => { window.__minScale = Math.min(window.__minScale, state.viewport.scale); requestAnimationFrame(watch); };
          watch();
        });
        await tapCanvasPoint(page, await groupFace(page));
        await waitForUiToSettle(page);
        await expect.poll(() => membersSeparateAndOnScreen(page)).toBe(true);
        expect(await page.evaluate(() => window.__minScale)).toBeGreaterThanOrEqual(start * 0.999);
      });

      test("with a compass heading, a tapped group ends on screen and separated", async ({ page }) => {
        await openAtForest(page);
        await page.evaluate(() => {
          state.compassHeadingTarget = 30; state.compassHeading = 30; state.renderedNavigationHeading = 30;
          state.compassLastEventAt = performance.now();
          alignHeadingUpNavigationViewport({ force: true });
          draw();
        });
        await expect.poll(() => markerSizes(page)).not.toEqual([]);
        await tapCanvasPoint(page, await page.evaluate(() => {
          const toScreen = worldToScreenForOverlay;
          const g = buildActiveMapMarkers(toScreen, true).sort((a, b) => b.items.length - a.items.length)[0];
          const b = clusterBadgeGeometry(g.screenPt.x, g.screenPt.y, g.items.length, pixelRatio(), 1);
          return { x: b.left + b.width / 2, y: (b.top + b.bottom) / 2 };
        }));
        await waitForUiToSettle(page);
        await expect.poll(() => page.evaluate(() => {
          const toScreen = worldToScreenForOverlay;
          const markers = buildActiveMapMarkers(toScreen, true);
          const six = markers.filter((m) => m.items.every((i) => i.key.startsWith("tree:90010") || i.key.startsWith("new:T-")));
          return markers.length > 1 && six.length > 1 && six.every((m) => m.items.length < 6
            && m.screenPt.x > 0 && m.screenPt.y > 0 && m.screenPt.x < state.canvasLogicalWidth && m.screenPt.y < state.canvasLogicalHeight);
        })).toBe(true);
        expect(await page.evaluate(() => location.pathname)).toBe("/community");
      });

      test("tilted, a tapped group ends on screen and separated", async ({ page }) => {
        await openAtForest(page, { step: 3e-3, scale: 2800 });
        await page.evaluate(() => {
          state.compassHeadingTarget = 0; state.compassHeading = 0; state.renderedNavigationHeading = 0;
          state.compassLastEventAt = performance.now();
          state.tiltBetaTarget = 40; state.tiltBetaSmoothed = 40;
          alignHeadingUpNavigationViewport({ force: true });
          draw();
        });
        expect(await page.evaluate(() => tiltActive())).toBe(true);
        const groupFaceTilted = () => page.evaluate(() => {
          const g = buildActiveMapMarkers(worldToScreenForOverlayTilted, true).sort((a, b) => b.items.length - a.items.length)[0];
          const b = clusterBadgeGeometry(g.screenPt.x, g.screenPt.y, g.items.length, pixelRatio(), Math.max(0.65, tiltPinScale(g.worldPt)));
          return { x: b.left + b.width / 2, y: (b.top + b.bottom) / 2, count: g.items.length };
        });
        await expect.poll(async () => (await groupFaceTilted()).count).toBeGreaterThanOrEqual(4);
        const before = (await groupFaceTilted()).count;
        await tapCanvasPoint(page, await groupFaceTilted());
        await waitForUiToSettle(page);
        await expect.poll(() => page.evaluate((before) => {
          const markers = buildActiveMapMarkers(worldToScreenForOverlayTilted, true);
          const six = markers.filter((m) => m.items.every((i) => i.key.startsWith("tree:90010") || i.key.startsWith("new:T-")));
          return six.length > 1 && six.every((m) => m.items.length < before
            && m.screenPt.x > 0 && m.screenPt.y > 0 && m.screenPt.x < state.canvasLogicalWidth && m.screenPt.y < state.canvasLogicalHeight);
        }, before)).toBe(true);
        expect(await page.evaluate(() => location.pathname)).toBe("/community");
      });

      // Marks about three metres apart: they only separate well past the usual 220x zoom ceiling (the tap goes on
      // to the free-pan ceiling). A pointer is a painted pin about 50 px wide, so marks closer than the ceiling can
      // pull apart to that width stay one group however far the camera goes.
      test("a tapped group of very tight marks still ends on screen and separated", async ({ page }) => {
        await openAtForest(page, { step: 3e-5, scale: 6000 });
        await expect.poll(() => markerSizes(page)).toEqual([6]);
        await tapCanvasPoint(page, await groupFace(page));
        await waitForUiToSettle(page);
        await waitForFrames(page, 30);
        await waitForUiToSettle(page);
        await expect.poll(() => membersSeparateAndOnScreen(page)).toBe(true);
        expect(await page.evaluate(() => location.pathname)).toBe("/community");
      });

      // The ring's wash darkens everything beyond the walking radius on Nearby; the Community screen has no ring.
      test("the Community map draws no walking-radius ring, while Nearby does", async ({ page }) => {
        await openAtForest(page);
        const sample = () => page.evaluate(() => {
          stopViewportAnimation();
          const c = projectLonLat(0.045, 51.665);
          const scale = 6000, r = bestVisibleCanvasRect({ assumeInspectorOpen: true });
          state.viewport = { scale, tx: r.x + r.width / 2 - c.x * scale, ty: r.y + r.height / 2 - c.y * scale };
          draw();
          const x = Math.round(els.canvas.width * 0.04), y = Math.round(els.canvas.height * 0.04);
          const d = els.canvas.getContext("2d").getImageData(x, y, 1, 1).data;
          return d[0] + d[1] + d[2];
        });
        const community = await sample();
        await page.click("#nearbyToggle");
        await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
        await waitForUiToSettle(page);
        const nearby = await sample();
        // Same ground, same view: only the ring's wash differs.
        expect(nearby).toBeLessThan(community - 20);
      });

      for (const freePan of [false, true]) {
        test(`tilted${freePan ? " and dragged, " : ", "} a tapped group of very tight marks still ends on screen and separated`, async ({ page }) => {
          await openAtForest(page, { step: 8e-6, scale: 6000 });
          await page.evaluate(() => {
            state.compassHeadingTarget = 0; state.compassHeading = 0; state.renderedNavigationHeading = 0;
            state.compassLastEventAt = performance.now();
            state.tiltBetaTarget = 40; state.tiltBetaSmoothed = 40;
            alignHeadingUpNavigationViewport({ force: true });
            draw();
          });
          expect(await page.evaluate(() => tiltActive())).toBe(true);
          // A dragged map holds the tilt's perspective pivot where it was drawn (beginFreePan), instead of on the user.
          if (freePan) {
            await page.evaluate(() => {
              beginFreePan();
              // ...then the ground slides under that held pivot, as a drag does.
              state.viewport.tx += 240 * pixelRatio();
              state.viewport.ty += 200 * pixelRatio();
              setInspectorMinimized(true);
              draw();
            });
            await waitForUiToSettle(page);
            expect(await page.evaluate(() => state.freePan)).toBe(true);
          }
          const sixMarkers = () => page.evaluate(() =>
            buildActiveMapMarkers(worldToScreenForOverlayTilted, true)
              .filter((m) => m.items.every((i) => i.key.startsWith("tree:90010") || i.key.startsWith("new:T-")))
              .map((m) => ({ n: m.items.length, x: m.screenPt.x, y: m.screenPt.y, w: state.canvasLogicalWidth, h: state.canvasLogicalHeight })));
          await expect.poll(async () => (await sixMarkers()).map((m) => m.n)).toEqual([6]);
          await tapCanvasPoint(page, await page.evaluate(() => {
            const g = buildActiveMapMarkers(worldToScreenForOverlayTilted, true).sort((a, b) => b.items.length - a.items.length)[0];
            const b = clusterBadgeGeometry(g.screenPt.x, g.screenPt.y, g.items.length, pixelRatio(), Math.max(0.65, tiltPinScale(g.worldPt)));
            return { x: b.left + b.width / 2, y: (b.top + b.bottom) / 2 };
          }));
          await waitForUiToSettle(page);
          await waitForFrames(page, 30);
          await waitForUiToSettle(page);
          await expect.poll(async () => {
            const marks = await sixMarkers();
            return marks.length > 1 && marks.every((m) => m.n < 6 && m.x > 0 && m.y > 0 && m.x < m.w && m.y < m.h);
          }, { timeout: 15000 }).toBe(true);
          // ...and, with the pivot held away from the camera, the group is centred on the visible map to within a few px.
          if (freePan) {
            const off = await page.evaluate(() => {
              const r = bestVisibleCanvasRect();
              const items = buildActiveMapMarkers(worldToScreenForOverlayTilted, true)
                .filter((m) => m.items.every((i) => i.key.startsWith("tree:90010") || i.key.startsWith("new:T-")))
                .flatMap((m) => m.items);
              const c = { x: items.reduce((a, i) => a + i.point.x, 0) / items.length, y: items.reduce((a, i) => a + i.point.y, 0) / items.length };
              const d = worldToScreenForOverlayTilted(c);
              return { x: d.x - (r.x + r.width / 2), y: d.y - (r.y + r.height / 2), freePan: state.freePan };
            });
            expect(Math.abs(off.x)).toBeLessThan(3);
            expect(Math.abs(off.y)).toBeLessThan(3);
          }
          // ...and inside the map the sheet leaves visible, not just inside the canvas.
          expect(await page.evaluate(() => {
            const r = bestVisibleCanvasRect();
            return buildActiveMapMarkers(worldToScreenForOverlayTilted, true)
              .filter((m) => m.items.every((i) => i.key.startsWith("tree:90010") || i.key.startsWith("new:T-")))
              .every((m) => m.screenPt.x >= r.x && m.screenPt.x <= r.x + r.width && m.screenPt.y >= r.y && m.screenPt.y <= r.y + r.height);
          })).toBe(true);
          expect(await page.evaluate(() => location.pathname)).toBe("/community");
        });
      }

      test("tapping Nearby right after a group tap glides out to Nearby's own framing", async ({ page }) => {
        await openAtForest(page);
        // Nearby's framing at this spot, for comparison.
        await page.click("#nearbyToggle");
        await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
        await waitForUiToSettle(page);
        const nearby = await page.evaluate(() => state.viewport.scale);
        await page.click("#reportToggle");
        await expect(page.locator(".community-action-card")).toBeVisible();
        await waitForUiToSettle(page);
        await page.evaluate(() => {
          stopViewportAnimation();
          const scale = 6000, c = projectLonLat(0.0457, 51.6655);
          const r = bestVisibleCanvasRect({ assumeInspectorOpen: true });
          state.viewport = { scale, tx: r.x + r.width / 2 - c.x * scale, ty: r.y + r.height / 2 - c.y * scale };
          requestDraw();
        });
        await expect.poll(() => markerSizes(page)).toEqual([6]);
        await tapCanvasPoint(page, await groupFace(page));
        expect(await page.evaluate(() => state.viewportAnimationTo && state.viewportAnimationTo.scale)).toBeGreaterThan(0);
        await page.click("#nearbyToggle");
        await expect.poll(() => page.evaluate(() => state.selected)).toBeNull();
        await waitForUiToSettle(page);
        const landed = await page.evaluate(() => state.viewport.scale);
        expect(Math.abs(landed / nearby - 1)).toBeLessThan(0.02);
      });
    });
  });

  test("a tag that is already on the map is not added again", async ({ page }) => {
    const posted = [];
    await page.route(REPORT_URL, (route) => { posted.push(1); route.fulfill({ status: 200, body: "{}" }); });
    await setup(page, "/feedback");
    await page.selectOption("#reportType", "tree");
    await page.fill("#communityTagInput", FIXTURE_TREE.tagNumber);
    await page.click("#communityAddTreeSubmit");
    await expect(page.locator("#communityAddTreeStatus")).toContainText("already on the map");
    expect(posted).toHaveLength(0);
  });
});

test.describe("Community place checks", () => {
  const ISSUE_URL = "**/.netlify/functions/report-missing-data";

  test.beforeEach(async ({ page }) => {
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) })
    );
    await setup(page);
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Railway Bell");
    await page.locator("#mapSearchResults .nearest-item").first().click();
    await expect(page.locator(".community-check-place")).toBeVisible();
  });

  test("a place's detail screen has the boxed check above its Nearest and Related sections, with the alternatives folded", async ({ page }) => {
    const box = page.locator(".community-check-place");
    await expect(box).toContainText("Help check this place");
    const nearest = page.locator('h3.detail-section-heading:has-text("Nearest")');
    await expect(nearest).toHaveCount(1);
    expect((await nearest.boundingBox()).y).toBeGreaterThan((await box.boundingBox()).y);
    await expect(box.locator(".community-or")).toContainText("Something not right?");
    await expect(box.locator(".community-choices")).toBeHidden();
    await openCheck(page);
    await box.locator(".community-or").click();
    await expect(box.locator(".community-choices")).toBeVisible();
    await expect(box.locator("[data-action='community-place-choose']")).toHaveCount(6);
  });

  test("the note box for a place report has an accessible name", async ({ page }) => {
    await openPlaceChoices(page);
    await page.click("[data-action='community-place-choose'][data-status='CLOSED']");
    await expect(page.getByRole("textbox", { name: /Closed.*note/i })).toBeVisible();
  });

  test("reporting a closure is filed as an issue for manual review, with an optional note", async ({ page }) => {
    const issues = [];
    await page.route(ISSUE_URL, async (route) => {
      issues.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, issueUrl: "https://github.com/simonmcmanus/epping-forest-finds/issues/42" }) });
    });
    await openPlaceChoices(page);
    await page.click("[data-action='community-place-choose'][data-status='CLOSED']");
    await expect(page.locator(".community-note-input")).toBeVisible();
    // Told before sending that this becomes a public GitHub issue.
    await expect(page.locator(".community-note .community-public-notice")).toContainText("public GitHub page");
    expect(issues).toHaveLength(0);
    await page.fill(".community-note-input", "Shutters down since September");
    await page.click("[data-action='community-send-place']");
    await page.goBack();
    await expect(page.locator(".community-mine")).toContainText("A person will review this");
    await expect.poll(() => issues.length).toBe(1);
    expect(issues[0]).toMatchObject({ reportType: "place-check", placeCheck: { status: "CLOSED" }, details: "Shutters down since September" });
  });

  test("a closure is also sent to the community ledger once, with the place's position and no note", async ({ page }) => {
    const ledger = [];
    await page.route(REPORT_URL, (route) => { ledger.push(route.request().postDataJSON()); return route.fulfill({ status: 200, contentType: "application/json", body: "{}" }); });
    await page.route(ISSUE_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await openPlaceChoices(page);
    await page.click("[data-action='community-place-choose'][data-status='CLOSED']");
    await page.fill(".community-note-input", "Shutters down since September");
    await page.click("[data-action='community-send-place']");
    await expect.poll(() => ledger.length).toBe(1);
    expect(ledger[0]).toMatchObject({ kind: "place", status: "CLOSED" });
    expect(ledger[0].target).toMatch(/^place:/);
    expect(typeof ledger[0].targetLat).toBe("number");
    expect(typeof ledger[0].targetLon).toBe("number");
    expect(ledger[0].note).toBeUndefined();
    // No reporter location here, so none is sent (a missing fix is never turned into 0,0).
    expect(ledger[0].lat).toBeUndefined();
    expect(ledger[0].lon).toBeUndefined();
  });

  test("a closure made offline sends one issue and one ledger report when the connection returns", async ({ page }) => {
    const ledger = [];
    const issues = [];
    await page.route(REPORT_URL, (route) => { ledger.push(route.request().postDataJSON()); return route.fulfill({ status: 200, contentType: "application/json", body: "{}" }); });
    await page.route(ISSUE_URL, (route) => { issues.push(route.request().postDataJSON()); return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }); });
    await openPlaceChoices(page);
    await page.click("[data-action='community-place-choose'][data-status='CLOSED']");
    await expect(page.locator(".community-note-input")).toBeVisible();
    await page.context().setOffline(true);
    // The page has to know it is offline before the report is sent, or it would try the network at once.
    await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
    await page.click("[data-action='community-send-place']");
    // Both copies are held in the outbox (nothing reached the network).
    await expect.poll(() => page.evaluate(async () => (await outboxList()).length)).toBe(2);
    expect(issues).toHaveLength(0);
    expect(ledger).toHaveLength(0);
    await page.context().setOffline(false);
    await expect.poll(() => issues.length).toBe(1);
    await expect.poll(() => ledger.length).toBe(1);
    expect(ledger[0].id).toBe(issues[0].requestId);
  });

  test("a ledger copy the server refuses leaves the visible report as sent for review, never failed", async ({ page }) => {
    const ledger = [];
    await page.route(REPORT_URL, (route) => { ledger.push(1); return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: "bad target" }) }); });
    await page.route(ISSUE_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, issueUrl: "https://github.com/x/y/issues/1" }) }));
    await openPlaceChoices(page);
    await page.click("[data-action='community-place-choose'][data-status='CLOSED']");
    await page.click("[data-action='community-send-place']");
    await expect.poll(() => ledger.length).toBe(1);
    await page.click("#reportToggle");
    // The Your Finds section is always open, so the rows show without a click.
    await expect(page.getByRole("heading", { name: /Your Finds/ })).toBeVisible();
    const row = page.locator(".community-log-item").first();
    await expect(row).toBeVisible();
    await expect(row).toContainText("Sent for review");
    await expect(row).not.toContainText("Couldn't send");
  });

  test("a place move stays an issue only, because the form has no new position for the ledger", async ({ page }) => {
    const ledger = [];
    const issues = [];
    await page.route(REPORT_URL, (route) => { ledger.push(1); return route.fulfill({ status: 200, body: "{}" }); });
    await page.route(ISSUE_URL, (route) => { issues.push(route.request().postDataJSON()); return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }); });
    await openPlaceChoices(page);
    await page.click("[data-action='community-place-choose'][data-status='MOVED']");
    await page.click("[data-action='community-send-place']");
    await expect.poll(() => issues.length).toBe(1);
    expect(ledger).toHaveLength(0);
  });

  test("a report the server refuses is shown as not sent, with the reason, and can be sent again", async ({ page }) => {
    let refuse = true;
    const calls = [];
    await page.route(ISSUE_URL, (route) => {
      calls.push(route.request().postDataJSON());
      return refuse
        ? route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "Resource not accessible by personal access token" }) })
        : route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, issueNumber: 9, issueUrl: "https://github.com/example/repo/issues/9" }) });
    });
    await openPlaceChoices(page);
    await page.click("[data-action='community-place-choose'][data-status='CLOSED']");
    await page.fill(".community-note-input", "Shut for good");
    await page.click("[data-action='community-send-place']");
    await expect.poll(() => calls.length).toBe(1);
    await page.click("#reportToggle");
    await expect(page.locator(".community-log-item .community-pill")).toContainText("Couldn't send");
    await expect(page.locator(".community-log-error")).toContainText("Resource not accessible");
    refuse = false;
    await page.click("[data-action='community-retry']");
    await expect(page.locator(".community-log-item .community-pill")).toContainText("Sent for review");
    await expect(page.locator(".community-issue-link")).toHaveAttribute("href", "https://github.com/example/repo/issues/9");
    expect(calls.length).toBe(2);
    expect(calls[0].requestId).toBe(calls[1].requestId);
  });

  test("a rename needs a few words before it can be sent", async ({ page }) => {
    const issues = [];
    await page.route(ISSUE_URL, (route) => { issues.push(1); route.fulfill({ status: 200, body: "{}" }); });
    await openPlaceChoices(page);
    await page.click("[data-action='community-place-choose'][data-status='RENAMED']");
    // Sending only means something once the rename choice has been applied and its words box is
    // open and focused; wait for that rather than racing the click.
    await expect(page.locator(".community-note-input")).toHaveAttribute("placeholder", "What is it called now?");
    await expect(page.locator(".community-note-input")).toBeFocused();
    await page.click("[data-action='community-send-place']");
    await expect(page.locator(".community-status")).toContainText("Please add a few words");
    expect(issues).toHaveLength(0);
  });

  test("a refreshed community overlay does not wipe the rename prompt or the words already typed", async ({ page }) => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    let overlayRequests = 0;
    await page.unroute(OVERLAY_URL);
    await page.route(OVERLAY_URL, async (route) => {
      overlayRequests += 1;
      await held;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 2, entries: {} }) });
    });
    await openPlaceChoices(page);
    await page.click("[data-action='community-place-choose'][data-status='RENAMED']");
    // Sending only means something once the rename choice has been applied and its words box is open and focused.
    await expect(page.locator(".community-note-input")).toHaveAttribute("placeholder", "What is it called now?");
    await expect(page.locator(".community-note-input")).toBeFocused();
    await page.click("[data-action='community-send-place']");
    await expect(page.locator(".community-status")).toContainText("Please add a few words");
    await page.fill(".community-note-input", "now called Bell Hall");
    // The app asks for a fresh overlay (as it does whenever it becomes visible again) and it lands late.
    const landed = page.waitForResponse((r) => r.url().endsWith("/api/community/overlay") && r.status() === 200);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect.poll(() => overlayRequests).toBe(1);
    release();
    await landed;
    await waitForFrames(page, 30);
    await expect(page.locator(".community-status")).toContainText("Please add a few words");
    await expect(page.locator(".community-note-input")).toHaveValue("now called Bell Hall");
  });

  test("confirming a place returns to Nearby and rewards that place's row", async ({ page }) => {
    await page.evaluate(() => {
      const place = state.selected.item;
      const latitude = Number(place.latitude);
      const longitude = Number(place.longitude);
      state.userLocation = { latitude, longitude, accuracy: 5, isDefault: false, point: projectLonLat(longitude, latitude) };
      state.overviewFilters = [];
    });
    await openCheck(page);
    await page.click("[data-action='community-place-choose'][data-status='OPEN_CONFIRMED']");
    await expect(page.locator(".community-check-place")).toHaveCount(0);
    await expect(page.locator("#communityAnnounce")).toHaveText("Confirmed. Thanks, that's one more checked.");
    await expect(page.locator(".nearest-item[data-overview-type='landmark'].is-just-verified")).toHaveCount(1);
    await expect(page.locator(".nearest-item[data-overview-type='landmark'].is-verified")).toHaveCount(1);
  });

  test("a confirmed place's row ends the reward on its resting green border", async ({ page }) => {
    await page.evaluate(() => {
      const place = state.selected.item;
      const latitude = Number(place.latitude);
      const longitude = Number(place.longitude);
      state.userLocation = { latitude, longitude, accuracy: 5, isDefault: false, point: projectLonLat(longitude, latitude) };
      state.overviewFilters = [];
    });
    await openCheck(page);
    await page.click("[data-action='community-place-choose'][data-status='OPEN_CONFIRMED']");
    const row = page.locator(".nearest-item[data-overview-type='landmark'].is-verified");
    await expect(row).toHaveCount(1);
    // The reward starts once the slide ends, then goes; only then is the resting border what is shown.
    await expect(row).toHaveClass(/is-just-verified/, { timeout: 8000 });
    await expect(row).not.toHaveClass(/is-just-verified/, { timeout: 8000 });
    const resting = await row.evaluate((el) => { const cs = getComputedStyle(el, "::before"); return { opacity: Number(cs.opacity), border: cs.borderTopColor }; });
    expect(resting.border, "the verified green").toBe(await renderedColor(page, "var(--verified-green)"));
    expect(resting.opacity, "the quiet resting ring strength").toBe(RING_RESTING_OPACITY);
  });

  test("confirming a place earns nothing, sends nothing and hides its check card", async ({ page }) => {
    const sent = [];
    await page.route(ISSUE_URL, (route) => { sent.push("issue"); route.fulfill({ status: 200, body: "{}" }); });
    await page.route(REPORT_URL, (route) => { sent.push("report"); route.fulfill({ status: 200, body: "{}" }); });
    await openCheck(page);
    await page.click("[data-action='community-place-choose'][data-status='OPEN_CONFIRMED']");
    // A place check returns to Nearby; the browser's back goes to the place again, now answered.
    await page.goBack();
    await expect(page.locator(".community-check-place")).toHaveCount(1);

    await expect(page.locator(".community-check-place .community-mine")).toContainText("You reported: Confirmed still right");
    await expect(page.locator(".community-place-confirmed-marker")).toContainText("You have verified this location");
    await openCheck(page);
    await page.click(".community-check-place [data-action='community-change']");
    await expect(page.locator(".community-check-place [data-action='community-place-choose'][data-status='OPEN_CONFIRMED']")).toBeVisible();
    await openCheck(page);
    await page.click(".community-check-place [data-action='community-place-choose'][data-status='OPEN_CONFIRMED']");
    // A place check returns to Nearby; the browser's back goes to the place again, now answered.
    await page.goBack();
    await expect(page.locator(".community-check-place")).toHaveCount(1);
    await expect(page.locator(".community-check-place .community-mine")).toContainText("You reported: Confirmed still right");
    await expect(page.locator(".community-check-place [data-action='community-place-choose']")).toHaveCount(0);
    await expect(page.locator(".detail-top-row .community-verified-chip")).toContainText("1");
    await waitForFrames(page, 30);
    expect(sent).toHaveLength(0);
    // and it stays hidden when the place is opened again
    await page.click("#nearbyToggle");
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Railway Bell");
    await page.locator("#mapSearchResults .nearest-item").first().click();
    await expect(page.locator("[data-action='report-issue']")).toBeVisible();
    await expect(page.locator(".community-check-place")).toHaveCount(1);
  });
});

test.describe("Community screen map", () => {
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 8 }, permissions: ["geolocation"] });

  test("shows only what the user has marked: no ordinary pins are drawn underneath, and they come back on Nearby", async ({ page }) => {
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    await setup(page);
    const pinCount = () => page.evaluate(() => { const l = activeIconLookup(); return l.tree.size + l.landmark.size + l.cow.size + l.path.size + l.water.size; });
    await expect.poll(pinCount).toBeGreaterThan(0);
    await page.click("#reportToggle");
    await expect(page.locator(".community-contributions")).toBeVisible();
    expect(await pinCount()).toBe(0);
    await page.click("#nearbyToggle");
    await expect.poll(pinCount).toBeGreaterThan(0);
  });
});

test.describe("Community screen layout", () => {
  test("the check-trees card carries a short line that links out to the full explanation", async ({ page }) => {
    await setup(page, "/community");
    const intro = page.locator("a.community-intro");
    await expect(intro).toContainText("Help keep the map right");
    await expect(intro).toHaveAttribute("href", "/contribute");
    await expect(intro).toHaveAttribute("target", "_blank");
    // minimal space: a single compact row, not a paragraph
    expect((await intro.boundingBox()).height).toBeLessThan(70);
    await expect(page.locator(".community-action-card .community-action-row")).toHaveAttribute("href", "/nearby/trees");
  });

  for (const [count, shown] of [[0, true], [2, true], [3, false], [5, false]]) {
    test(`the check-trees row is ${shown ? "shown" : "hidden"} with ${count} finds, and the intro line stays`, async ({ page }) => {
      await page.addInitScript(({ count }) => {
        if (localStorage.getItem("seeded-check-row")) return;
        localStorage.setItem("seeded-check-row", "1");
        const log = {};
        for (let i = 1; i <= count; i++) log[`tree:${i}`] = { id: `check-row-${i}`, kind: "tree", status: "VERIFIED", ts: Date.now() - i * 60_000 };
        localStorage.setItem("ff-community-local-v1", JSON.stringify(log));
      }, { count });
      await setup(page, "/community");
      await expect(page.locator(".community-log-item")).toHaveCount(count);
      const row = page.locator(".community-action-row");
      if (shown) { await expect(row).toBeVisible(); await expect(row).not.toHaveAttribute("hidden"); }
      else { await expect(row).toBeHidden(); await expect(row).toHaveAttribute("hidden", ""); }
      await expect(page.locator("a.community-intro")).toBeVisible();
      await expect(page.locator("a.community-intro")).toContainText("Help keep the map right");
    });
  }

  test("the check-trees row hides without a reload when a third find is added while Community is open", async ({ page }) => {
    await page.addInitScript(() => {
      if (localStorage.getItem("seeded-check-row-live")) return;
      localStorage.setItem("seeded-check-row-live", "1");
      const log = {};
      for (let i = 1; i <= 2; i++) log[`tree:${i}`] = { id: `live-${i}`, kind: "tree", status: "VERIFIED", ts: Date.now() - i * 60_000 };
      localStorage.setItem("ff-community-local-v1", JSON.stringify(log));
    });
    await setup(page, "/community");
    await expect(page.locator(".community-log-item")).toHaveCount(2);
    const row = page.locator(".community-action-row");
    await expect(row).toBeVisible();
    // A new report lands the way the app does it: the record changes, then the outbox change redraws the screen.
    await page.evaluate(() => {
      const log = JSON.parse(localStorage.getItem("ff-community-local-v1"));
      log["tree:3"] = { id: "live-3", kind: "tree", status: "VERIFIED", ts: Date.now() };
      localStorage.setItem("ff-community-local-v1", JSON.stringify(log));
      window.dispatchEvent(new Event("outbox:change"));
    });
    await expect(page.locator(".community-log-item")).toHaveCount(3);
    await expect(row).toBeHidden();
    await expect(row).toHaveAttribute("hidden", "");
    await expect(page.locator("a.community-intro")).toBeVisible();
  });

  test("the sheet opens at the same height as on other screens, so the map is not squeezed", async ({ page }) => {
    // The bottom sheet only exists in the phone layout; on desktop the inspector is a side panel.
    test.skip(page.viewportSize().width > 760, "phone layout only");
    await setup(page, "/settings");
    const settingsHeight = (await page.locator("#inspector").boundingBox()).height;
    await page.click("#reportToggle");
    await expect(page.locator(".community-action-card")).toBeVisible();
    // Every screen shares one expanded footprint (css/map-ui.css), so Community must not grow
    // past Settings and take map away.
    await expect.poll(async () => (await page.locator("#inspector").boundingBox()).height).toBeCloseTo(settingsHeight, 0);
  });
});

test.describe("Public community pages", () => {
  test("/contribute explains how checks work and links to the report and the app", async ({ page }) => {
    await page.goto("/contribute");
    await expect(page.locator("h1")).toHaveText("How community checks work");
    await expect(page.locator('a[href="/reports/tree-report"]').first()).toBeVisible();
    await expect(page.locator('a[href="/community"]').first()).toBeVisible();
  });

  test("/reports/tree-report is a public report with CSV and GeoJSON downloads", async ({ page, request }) => {
    await page.goto("/reports/tree-report");
    await expect(page.locator("h1")).toHaveText("Community-reported tree discrepancies");
    await expect(page.locator("h2", { hasText: "Questioned trees" })).toBeVisible();
    await expect(page.locator('a[href="?format=csv"]')).toBeVisible();
    const csv = await request.get("/reports/tree-report?format=csv");
    expect(csv.status()).toBe(200);
    expect(csv.headers()["content-type"]).toContain("text/csv");
    expect(await csv.text()).toMatch(/^section,record_number,tag_number/);
    const geo = await request.get("/reports/tree-report?format=geojson");
    expect((await geo.json()).type).toBe("FeatureCollection");
  });
});

test.describe("Nudges to check a tree you are standing next to", () => {
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

  // Puts the user right next to the first tree in the data, with a good real fix.
  async function standNextToATree(page) {
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault && state.trees.length > 0);
    await page.evaluate(() => {
      // This describe isolates the proximity nudge from the first-location adventure prompt.
      localStorage.setItem("ff-tree-adventure-seen-v1", "1");
      const adventure = document.getElementById("adventureBanner");
      if (adventure) adventure.hidden = true;
      localStorage.removeItem("ff-community-nudge-seen-v1");
      localStorage.removeItem("ff-community-nudges-off-v1");
      localStorage.removeItem("ff-community-local-v1");
      const tree = state.trees[0];
      state.userLocation = { ...state.userLocation, accuracy: 8, isDefault: false };
      state.nearestTree = { tree, metres: 6 };
      // Later GPS ticks recompute the nearest tree from the real mock position; keep it this one.
      window.nearestTreesTo = () => [{ tree, metres: 6 }];
      // The Nearby list's top row is this tree too, with the list rebuilt from the pinned figures.
      window.nearbyTreesWithinDistance = () => [{ tree, metres: 6 }];
      window.nearbyCowsWithinDistance = () => []; // the mocked cow herd is not nearer than the tree
      _overviewItemsCache = null;
      state.overviewFilters = [];
    });
  }

  test.beforeEach(async ({ page }) => {
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
  });

  test("on the Nearby screen the really-close tree's top row says what checking it earns, once, with no overlay", async ({ page }) => {
    await setup(page);
    await standNextToATree(page);
    await page.evaluate(() => communityNudgeCheck());
    const row = page.locator("#inspectorBody .nearest-list > li:first-child .nearest-item");
    await expect(row).toHaveClass(/is-cue/);
    await expect(row.locator(".nearest-cue")).toHaveText(/You.re really close, earn \+\d+ now/);
    // The figure is the one a verify pays (the same one the check card shows), never a fixed number.
    const earns = await page.evaluate(() => communityVerifyPoints(communityPayoutKind(communityTreeTarget(state.trees[0]))));
    await expect(row.locator(".nearest-cue")).toContainText(`earn +${earns} now`);
    await expect(page.locator("#communityNudge")).toHaveCount(0);
    // It is the ordinary row (name, distance, icon), not a second card.
    await expect(row.locator(".nearest-icon")).toBeVisible();
    await expect(row.locator(".nearest-meta")).toBeVisible();
    await expect(page.locator("#inspectorBody .nearest-item.is-cue")).toHaveCount(1);
    // Once: after it has gone, the same tree is not cued again the same day.
    await page.evaluate(() => { nearbyCueClear(); communityNudgeLastAt = 0; communityNudgeCheck(); });
    await expect(page.locator(".nearest-cue")).toHaveCount(0);
  });

  test("the cue is not shown away from the Nearby list, and the tree is not marked as seen", async ({ page }) => {
    await setup(page);
    await standNextToATree(page);
    await page.click("#reportToggle");
    await expect(page.locator(".community-contributions")).toBeVisible();
    await page.evaluate(() => communityNudgeCheck());
    await expect(page.locator(".nearest-cue")).toHaveCount(0);
    await expect(page.locator("#communityNudge")).toHaveCount(0);
    expect(await page.evaluate(() => JSON.stringify(communityNudgeSeen()))).toBe("{}");
  });

  test("tapping the cued row opens the tree with its check card", async ({ page }) => {
    await setup(page);
    await standNextToATree(page);
    await page.evaluate(() => communityNudgeCheck());
    await page.locator("#inspectorBody .nearest-item.is-cue").click();
    await expect(page.locator(".community-check")).toHaveCount(1);
    await expect(page.locator(".nearest-cue")).toHaveCount(0);
  });

  test("already on the tree's page there is no prompt, only a pulse on the check card", async ({ page }) => {
    await setup(page);
    await standNextToATree(page);
    await page.evaluate(() => { focusOverviewItem("tree", treeHashKey(state.trees[0])); });
    await expect(page.locator(".community-check")).toHaveCount(1);
    await standNextToATree(page);
    await page.evaluate(() => communityNudgeCheck());
    await expect(page.locator(".community-check.community-nudge-pulse")).toHaveCount(1);
    await expect(page.locator(".nearest-cue")).toHaveCount(0);
  });

  test("nudges stay quiet when turned off in Settings", async ({ page }) => {
    await setup(page, "/settings");
    await page.uncheck("#communityNudgeToggle");
    await standNextToATree(page);
    await page.click("#nearbyToggle");
    await expect(page.locator("#inspectorBody .nearest-list .nearest-item").first()).toBeVisible();
    await page.evaluate(() => { localStorage.setItem("ff-community-nudges-off-v1", "1"); communityNudgeCheck(); });
    await expect(page.locator(".nearest-cue")).toHaveCount(0);
  });
});

test.describe("Recovery code", () => {
  test("the code can be copied, and restoring brings back the score and reports of that code", async ({ page }) => {
    await page.route(/\/api\/community\/overlay\?me=restoredid1234567890abcd&list=1/, (route) =>
      route.fulfill({
        status: 200, contentType: "application/json",
        body: JSON.stringify({ generatedAt: 1, reports: [{ id: "r-old-1", kind: "tree", target: "tree:77", status: "VERIFIED", ts: 1, outcome: "confirmed" }] }),
      }));
    await page.route(/\/api\/community\/overlay\?me=restoredid1234567890abcd$/, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ points: 12, reports: 1, verified: 1, confirmed: 1, validated: 0, fixed: 0 }) }));
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    await setup(page, "/community");
    await page.click(".community-recover summary");
    const shown = (await page.locator("#communityRecoveryCode").innerText()).trim();
    expect(shown).toMatch(/^([a-z0-9]{4}-){5}[a-z0-9]{4}$/);
    expect(await page.evaluate(() => localStorage.getItem("ff-community-device-v1"))).toBe(shown.replace(/-/g, ""));

    await page.fill("#communityRestoreInput", "nonsense!");
    await page.click("[data-action='community-restore']");
    await expect(page.locator("#communityRecoveryStatus")).toContainText("doesn't look like a recovery code");

    await page.fill("#communityRestoreInput", "restoredid1234567890abcd");
    await page.click("[data-action='community-restore']");
    await expect(page.locator("#communityRecoveryStatus")).toContainText("Restored. 1 report found");
    expect(await page.evaluate(() => localStorage.getItem("ff-community-device-v1"))).toBe("restoredid1234567890abcd");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await expect(page.locator(".community-rank-points")).toContainText("12 coins");
  });
});

test.describe("Reporting from too far away", () => {
  test.beforeEach(async ({ page }) => {
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    await page.route(REPORT_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
  });

  test.describe("with location shared but not at the tree", () => {
    test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 8 }, permissions: ["geolocation"] });

    test("an ordinary tree says how far away you are and what this check is worth once you are close", async ({ page }) => {
      await page.route(OVERLAY_URL, (route) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: { [`tree:${FIXTURE_TREE.recordNumber}`]: { s: "confirmed", n: 2, t: 1 } } }) }));
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
      await expect(page.locator(".community-range")).toContainText("Worth +2 when you're within 10m");
      await expect(page.locator(".community-range")).not.toContainText("0 coins");
    });

    test("it says how far away you are, still lets you report, and notes that it will not earn coins", async ({ page }) => {
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
      const note = page.locator(".community-range");
      // A never-checked tree: the card's sentence carries the points, so the quiet row only says how far and to walk within 10 m.
      await expect(page.locator(".community-quiet-toggle [data-community-sub] .community-sub-line").nth(1)).toHaveText("Walk within 10m to verify");
      await openCheck(page);
      await page.click("[data-action='community-report'][data-status='VERIFIED']");
      await page.goBack();
      await expect(page.locator(".community-mine")).toContainText("You reported: Verified here");
      await page.click("#reportToggle");
      await expect(page.locator(".community-log-item .community-pill")).toContainText("Too far to count");
    });
  });

  test("with no location an ordinary tree says what a check is worth once you are within 10m", async ({ page }) => {
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: { [`tree:${FIXTURE_TREE.recordNumber}`]: { s: "confirmed", n: 2, t: 1 } } }) }));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator(".community-range")).toContainText("Worth +2 when you're within 10m");
    await expect(page.locator(".community-range")).not.toContainText("0 coins");
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    // A check returns to Nearby; the browser's back goes to the tree again.
    await page.goBack();
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await expect(page.locator(".community-mine")).toContainText("You reported: Verified here");
  });

  test("with no location a never-checked tree asks for location rather than quoting points", async ({ page }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator(".community-range")).toContainText("Turn on location. Walk within 10m to earn coins.");
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    // A check returns to Nearby; the browser's back goes to the tree again.
    await page.goBack();
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await expect(page.locator(".community-mine")).toContainText("You reported: Verified here");
  });
});

test.describe("Community reports on a place", () => {
  test("a place that people have raised issues about links to them, filtered by label", async ({ page }) => {
    await page.route("https://api.github.com/search/issues**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ total_count: 2, items: [{ state: "open", title: "The place may have closed" }, { state: "closed", title: "Opening hours need checking" }] }) }));
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, `/nearby#place=id:${PLACE.id}`);
    const status = page.locator(".community-place-status");
    await expect(status).toBeVisible();
    await expect(status).toContainText("Community reports");
    await expect(status).toContainText("2 reports");
    await expect(status).toContainText("1 open");
    await status.locator("summary").click();
    await expect(status).toContainText("The place may have closed");
    await expect(status).toContainText("Opening hours need checking");
    const href = await status.locator("a").getAttribute("href");
    expect(decodeURIComponent(href)).toContain("label:place-check");
    expect(decodeURIComponent(href)).toContain(`place-key:place:id:${PLACE.id}`);
  });

  test("a place with no issues shows nothing extra", async ({ page }) => {
    await page.route("https://api.github.com/search/issues**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ total_count: 0, items: [] }) }));
    await skipOnboarding(page);
    await mockCowApi(page);
    await gotoAndWaitForMap(page, `/nearby#place=id:${PLACE.id}`);
    await expect(page.locator(".community-place-status-slot")).toHaveCount(1);
    await expect(page.locator(".community-place-status")).toHaveCount(0);
  });
});

test.describe("Verified badge on a tree", () => {
  test("one person verifying a tree shows a tappable count beside the walking distance", async ({ page }) => {
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: { [`tree:${FIXTURE_TREE.recordNumber}`]: { s: "verified", n: 1, t: 1 } } }) }));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    const chip = page.locator(".detail-top-row .community-verified-chip");
    await expect(chip).toHaveAttribute("aria-label", "Verified by 1 person");
    await expect(chip).toContainText("1");
    const detail = page.locator(".community-verified-detail");
    await expect(detail).toBeHidden();
    await chip.click();
    await expect(detail).toContainText("1 person has confirmed this tree is where the map says it is");
  });
});

test.describe("Reported clue on Nearby list rows", () => {
  const CLUE = ".nearest-community-slot";
  const seedLocal = async (page, local, { enabled = true } = {}) => {
    await page.addInitScript(({ local, enabled }) => {
      if (localStorage.getItem("seeded-clue")) return;
      localStorage.setItem("seeded-clue", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
      if (!enabled) localStorage.setItem("ff-features-v1", JSON.stringify({ community: false }));
    }, { local, enabled });
    if (!enabled) await page.route("**/api/features**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: false }) }));
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
  };
  // Stand at the tree (or the place) the way a GPS fix would and let the Nearby list build.
  const standAt = (page, lat, lon) => page.evaluate(({ lat, lon }) => {
    state.userLocation = { latitude: lat, longitude: lon, accuracy: 5, isDefault: false };
    state.overviewFilters = [];
    selectOverview();
  }, { lat, lon });
  const standAtTree = (page) => page.evaluate((rn) => {
    const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === rn);
    return { lat: Number(tree.latitude), lon: Number(tree.longitude) };
  }, FIXTURE_TREE.recordNumber).then(({ lat, lon }) => standAt(page, lat, lon));
  const treeRow = (page) => page.locator(`.nearest-item[data-overview-type="tree"][data-overview-key="${FIXTURE_TREE.hashKey}"]`);

  test("a tree you verified shows a verified clue on its Nearby row, and others show none", async ({ page }) => {
    await seedLocal(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { id: "a", status: "VERIFIED", ts: Date.now() } });
    await setup(page, "/nearby");
    await standAtTree(page);
    const row = treeRow(page);
    await expect(row).toBeVisible();
    await expect(row.locator(CLUE)).toContainText("Verified by you");
    await expect(row.locator("button")).toHaveCount(0);
    // Only the one tree carries a report clue (the others may carry the quiet high-value wording, which is not one).
    await expect(page.locator(".nearest-item .nearest-community-clue")).toHaveCount(1);
  });

  test("a tree you reported a problem with shows a problem clue", async ({ page }) => {
    await seedLocal(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { id: "a", status: "NOT_HERE", ts: Date.now() } });
    await setup(page, "/nearby");
    await standAtTree(page);
    await expect(treeRow(page).locator(CLUE)).toContainText("Problem reported by you");
  });

  test("with no report there is no clue", async ({ page }) => {
    await seedLocal(page, {});
    await setup(page, "/nearby");
    await standAtTree(page);
    await expect(treeRow(page)).toBeVisible();
    await expect(page.locator(".nearest-item .nearest-community-clue")).toHaveCount(0);
  });

  test("with community off there is no clue even with a saved report", async ({ page }) => {
    await seedLocal(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { id: "a", status: "VERIFIED", ts: Date.now() } }, { enabled: false });
    await setup(page, "/nearby");
    await standAtTree(page);
    await expect(treeRow(page)).toBeVisible();
    await expect(page.locator(`.nearest-item ${CLUE}:not(:empty)`)).toHaveCount(0);
  });

  const overlay = (page, entries) => page.route(OVERLAY_URL, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries }) }));

  test("a tree others verified shows a community clue, different from your own", async ({ page }) => {
    await seedLocal(page, {});
    await overlay(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { s: "confirmed", n: 3, t: 1 } });
    await setup(page, "/nearby");
    await standAtTree(page);
    const clue = treeRow(page).locator(CLUE);
    await expect(clue).toContainText("Verified by 3 people");
    await expect(clue).not.toContainText("Verified by you");
    await expect(treeRow(page).locator("button")).toHaveCount(0);
  });

  test("one person verifying a tree reads as 1 person on its row", async ({ page }) => {
    await seedLocal(page, {});
    await overlay(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { s: "verified", n: 1, t: 1 } });
    await setup(page, "/nearby");
    await standAtTree(page);
    await expect(treeRow(page).locator(CLUE)).toContainText("Verified by 1 person");
  });

  test("a tree others reported a problem with shows a community problem clue", async ({ page }) => {
    await seedLocal(page, {});
    await overlay(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { s: "questioned", st: "NOT_HERE", n: 2, t: 1 } });
    await setup(page, "/nearby");
    await standAtTree(page);
    await expect(treeRow(page).locator(CLUE)).toContainText("Problem reported by 2 people");
  });

  test("your own report keeps its text and the community count shows beside it", async ({ page }) => {
    await seedLocal(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { id: "a", status: "VERIFIED", ts: 1 } });
    await overlay(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { s: "confirmed", n: 3, t: 1 } });
    await setup(page, "/nearby");
    await standAtTree(page);
    const clue = treeRow(page).locator(CLUE);
    await expect(clue).toContainText("Verified by you");
    await expect(clue).toContainText("Verified by 3 people");
  });

  test("a place others confirmed shows a community clue on its row", async ({ page }) => {
    await seedLocal(page, {});
    await overlay(page, { [`place:id:${PLACE.id}`]: { s: "confirmed", n: 2, t: 1 } });
    await setup(page, "/nearby");
    await standAt(page, PLACE.lat, PLACE.lon);
    const row = page.locator(`.nearest-item[data-overview-type="landmark"][data-overview-key="id:${PLACE.id}"]`);
    await expect(row.locator(CLUE)).toContainText("Verified by 2 people");
  });

  test("with community off an overlay entry shows no clue", async ({ page }) => {
    await seedLocal(page, {}, { enabled: false });
    await overlay(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { s: "confirmed", n: 3, t: 1 } });
    await setup(page, "/nearby");
    await standAtTree(page);
    await expect(treeRow(page)).toBeVisible();
    await expect(page.locator(`.nearest-item ${CLUE}:not(:empty)`)).toHaveCount(0);
  });

  test("a place you confirmed shows a verified clue on its Nearby row", async ({ page }) => {
    await seedLocal(page, { [`place:id:${PLACE.id}`]: { id: "p", status: "OPEN_CONFIRMED", ts: Date.now() } });
    await setup(page, "/nearby");
    await standAt(page, PLACE.lat, PLACE.lon);
    const row = page.locator(`.nearest-item[data-overview-type="landmark"][data-overview-key="id:${PLACE.id}"]`);
    await expect(row.locator(CLUE)).toContainText("Verified by you");
  });

  test("a report made from the tree's detail screen shows on its row when it returns to Nearby", async ({ page }) => {
    await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await seedLocal(page, {});
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(page.locator("#inspectorBody .tree-detail")).toHaveCount(0);
    await standAt(page, ...(await page.evaluate((rn) => {
      const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === rn);
      return [Number(tree.latitude), Number(tree.longitude)];
    }, FIXTURE_TREE.recordNumber)));
    await expect(treeRow(page).locator(CLUE)).toContainText("Verified by you");
  });

  test("a tree you verified from its detail still shows the clue on its Nearby row after Back", async ({ page }) => {
    await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await seedLocal(page, {});
    await setup(page, "/nearby");
    await standAtTree(page);
    await expect(treeRow(page)).toBeVisible();
    await treeRow(page).click();
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    // Verifying returns to the list; Back steps to the tree again (now answered), and Back once more to the list.
    await expect(page.locator("#inspectorBody .tree-detail")).toHaveCount(0);
    await expect(treeRow(page).locator(CLUE)).toContainText("Verified by you");
    const back = page.locator("#inspectorBack");
    await expect(back).toBeEnabled();
    await back.click();
    await expect(page.locator("#inspectorBody .tree-detail .community-mine")).toBeVisible();
    await expect(back).toBeEnabled();
    await back.click();
    await expect(page.locator("#inspectorBody .tree-detail")).toHaveCount(0);
    await expect(treeRow(page).locator(CLUE)).toContainText("Verified by you");
  });

  test("a saved report's clue appears on an open Nearby row once a cold feature gate answers", async ({ page }) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    // The feature requests the app has made that are still held. The app abandons a request after 6s, which a
    // starved CPU can reach before the test releases the gate, so release only while one is still live.
    const held = new Set();
    page.on("requestfailed", (request) => held.delete(request));
    await page.route("**/api/features**", async (route) => {
      held.add(route.request());
      await gate;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: true }) });
    });
    await seedLocal(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { id: "a", status: "VERIFIED", ts: Date.now() } });
    // Cold cache: the helper pre-seeds the community flag, so drop that one write (this init script runs first).
    await page.addInitScript(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "ff-features-v1" && !window.__allowFeaturesCache) return;
        return set.call(this, key, value);
      };
    });
    await setup(page, "/nearby");
    await standAtTree(page);
    const row = treeRow(page);
    await expect(row).toBeVisible();
    await expect(row.locator(CLUE)).toHaveText("");
    await row.evaluate((el) => { el.dataset.sameNode = "1"; });
    // Ask again: this joins the boot request while it is in flight, and a failed boot request falls back to a fresh one.
    await page.evaluate(() => { communityRefreshFeatures(); });
    await expect.poll(() => held.size).toBeGreaterThan(0);
    release();
    await expect(row.locator(CLUE)).toContainText("Verified by you");
    await expect(row).toHaveAttribute("data-same-node", "1");
  });

  test("a tree detail that is already open gets its check block once a cold feature gate answers", async ({ page }) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    // The app abandons a request after 6s, which a starved CPU can reach before the detail is open, so
    // release only while a request is still live.
    const held = new Set();
    page.on("requestfailed", (request) => held.delete(request));
    await page.route("**/api/features**", async (route) => {
      held.add(route.request());
      await gate;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: true }) });
    });
    // Cold cache: the helper pre-seeds the community flag, so drop that one write (this init script runs first).
    await page.addInitScript(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "ff-features-v1" && !window.__allowFeaturesCache) return;
        return set.call(this, key, value);
      };
    });
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator("#inspectorBody .tree-detail")).toBeVisible();
    await expect(page.locator("#inspectorBody .community-check")).toHaveCount(0);
    // Ask again: this joins the boot request while it is in flight, and a failed boot request falls back to a fresh one.
    await page.evaluate(() => { communityRefreshFeatures(); });
    await expect.poll(() => held.size).toBeGreaterThan(0);
    release();
    await expect(page.locator("#inspectorBody .community-check")).toContainText("Help check this tree");
  });

  test("a failed cold feature request is retried for a caller that joined it, so the clue still appears", async ({ page }) => {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let requests = 0;
    await page.route("**/api/features**", async (route) => {
      requests += 1;
      if (requests === 1) {
        await gate;
        await route.abort("timedout");
        return;
      }
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: true }) });
    });
    await seedLocal(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { id: "a", status: "VERIFIED", ts: Date.now() } });
    await page.addInitScript(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "ff-features-v1" && !window.__allowFeaturesCache) return;
        return set.call(this, key, value);
      };
    });
    await setup(page, "/nearby");
    await standAtTree(page);
    const row = treeRow(page);
    await expect(row).toBeVisible();
    await expect(row.locator(CLUE)).toHaveText("");
    await row.evaluate((el) => { el.dataset.sameNode = "1"; });
    await page.evaluate(() => { communityRefreshFeatures(); });
    release();
    await expect(row.locator(CLUE)).toContainText("Verified by you");
    await expect(row).toHaveAttribute("data-same-node", "1");
  });

  test("a failed cold feature request on a first visit is retried by the boot check, and the clue appears once the retry answers", async ({ page }) => {
    let requests = 0;
    await page.route("**/api/features**", async (route) => {
      requests += 1;
      if (requests === 1) await route.abort("timedout");
      else await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: true }) });
    });
    await seedLocal(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { id: "a", status: "VERIFIED", ts: Date.now() } });
    await page.addInitScript(() => {
      // Keep the first-location adventure prompt (which asks for the gate again) out of this test.
      localStorage.setItem("ff-tree-adventure-seen-v1", "1");
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "ff-features-v1" && !window.__allowFeaturesCache) return;
        return set.call(this, key, value);
      };
    });
    await setup(page, "/nearby");
    await standAtTree(page);
    const row = treeRow(page);
    await expect(row).toBeVisible();
    // With no stored answer the boot check keeps asking (communityEnsureFeatures), so a first visitor in the beta still gets it.
    await expect.poll(() => requests, { message: "the failed boot request is asked again" }).toBeGreaterThanOrEqual(2);
    await expect(row.locator(CLUE)).toContainText("Verified by you");
  });

  test("a report saved while the list is open appears on the row without re-rendering it", async ({ page }) => {
    await seedLocal(page, {});
    await setup(page, "/nearby");
    await standAtTree(page);
    const row = treeRow(page);
    await expect(row).toBeVisible();
    await expect(row.locator(".nearest-community-clue")).toHaveCount(0);
    await row.evaluate((el) => { el.dataset.sameNode = "1"; });
    await page.evaluate((rn) => {
      communityWriteLocal({ ...communityReadLocal(), [`tree:${rn}`]: { id: "a", status: "VERIFIED", ts: Date.now() } });
      communityRefreshStatusSlots();
    }, FIXTURE_TREE.recordNumber);
    await expect(row.locator(CLUE)).toContainText("Verified by you");
    await expect(row).toHaveAttribute("data-same-node", "1");
  });

  // The ring marks the user's OWN report only: green for a verify or a confirm, amber for a problem report.
  // The ::before the browser has resolved is read back, so these assert the ring a walker sees.
  const ring = (row) => row.evaluate((el) => {
    const cs = getComputedStyle(el, "::before");
    return { content: cs.content, opacity: Number(cs.opacity), border: cs.borderTopColor, width: cs.borderTopWidth, background: cs.backgroundColor };
  });
  const RESTING_GREEN = "var(--verified-green)";
  const RESTING_AMBER = "var(--reported-amber)";
  // A resting ring is drawn, in the status colour, as thick as the row's own border, unfilled, and quieter than full strength.
  const expectRestingRing = async (row, token) => {
    const page = row.page();
    const [seen, ownWidth, want, clear] = await Promise.all([ring(row), row.evaluate((el) => getComputedStyle(el).borderTopWidth), renderedColor(page, token), renderedColor(page, "transparent")]);
    expect(seen.content, "a ring is drawn").not.toBe("none");
    expect(seen.border).toBe(want);
    expect(seen.width, "as thick as the row's own border").toBe(ownWidth);
    expect(seen.opacity, "the quiet resting ring strength").toBe(RING_RESTING_OPACITY);
    expect(seen.background).toBe(clear);
  };
  const placeRow = (page) => page.locator(`.nearest-item[data-overview-type="landmark"][data-overview-key="id:${PLACE.id}"]`);

  test("a tree you reported as a problem earlier shows the resting amber ring on its Nearby row, with no reward", async ({ page }) => {
    await seedLocal(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { id: "a", status: "NOT_HERE", ts: Date.now() } });
    await setup(page, "/nearby");
    await standAtTree(page);
    const row = treeRow(page);
    await expect(row.locator(CLUE)).toContainText("Problem reported by you");
    await expect(row).toHaveClass(/is-reported/);
    await expect(row).not.toHaveClass(/is-verified|is-just-/);
    await expectRestingRing(row, RESTING_AMBER);
    await expect(page.locator("#communityThanks")).toHaveCount(0);
  });

  test("a tree you reported as moved earlier shows the resting amber ring on its Nearby row, with no reward", async ({ page }) => {
    await seedLocal(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { id: "a", status: "MOVED", ts: Date.now() } });
    await setup(page, "/nearby");
    await standAtTree(page);
    const row = treeRow(page);
    await expect(row.locator(CLUE)).toContainText("Problem reported by you");
    await expect(row).toHaveClass(/is-reported/);
    await expect(row).not.toHaveClass(/is-verified|is-just-/);
    await expectRestingRing(row, RESTING_AMBER);
    await expect(page.locator("#communityThanks")).toHaveCount(0);
  });

  test("a place you reported closed earlier shows the resting amber ring on its Nearby row", async ({ page }) => {
    await seedLocal(page, { [`place:id:${PLACE.id}`]: { id: "p", status: "CLOSED", ts: Date.now() } });
    await setup(page, "/nearby");
    await standAt(page, PLACE.lat, PLACE.lon);
    const row = placeRow(page);
    await expect(row.locator(CLUE)).toContainText("Problem reported by you");
    await expect(row).toHaveClass(/is-reported/);
    await expect(row).not.toHaveClass(/is-verified|is-just-/);
    await expectRestingRing(row, RESTING_AMBER);
  });

  for (const [what, entry, clue] of [
    ["a problem", { s: "questioned", st: "NOT_HERE", n: 2, t: 1 }, "Problem reported by 2 people"],
    ["a verify", { s: "confirmed", n: 3, t: 1 }, "Verified by 3 people"],
  ]) {
    test(`a tree only other people have reported ${what} on has no ring on its Nearby row`, async ({ page }) => {
      await seedLocal(page, {});
      await overlay(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: entry });
      await setup(page, "/nearby");
      await standAtTree(page);
      const row = treeRow(page);
      await expect(row.locator(CLUE)).toContainText(clue);
      await expect(row).not.toHaveClass(/is-verified|is-reported/);
      expect((await ring(row)).content).toBe("none");
    });
  }

  test("a row on screen swaps its green ring for the amber one, and back, as your report changes", async ({ page }) => {
    await seedLocal(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { id: "a", status: "VERIFIED", ts: Date.now() } });
    await setup(page, "/nearby");
    await standAtTree(page);
    const row = treeRow(page);
    await expect(row).toHaveClass(/is-verified/);
    await expectRestingRing(row, RESTING_GREEN);
    await row.evaluate((el) => { el.dataset.sameNode = "1"; });
    for (const [status, clue, now, gone, expected] of [
      ["NOT_HERE", "Problem reported by you", "is-reported", "is-verified", RESTING_AMBER],
      ["VERIFIED", "Verified by you", "is-verified", "is-reported", RESTING_GREEN],
    ]) {
      await page.evaluate(({ rn, status }) => {
        communityWriteLocal({ ...communityReadLocal(), [`tree:${rn}`]: { id: "a", status, ts: Date.now() } });
        communityRefreshStatusSlots();
      }, { rn: FIXTURE_TREE.recordNumber, status });
      await expect(row.locator(CLUE)).toContainText(clue);
      await expect(row).toHaveClass(new RegExp(now));
      await expect(row).not.toHaveClass(new RegExp(gone));
      await expectRestingRing(row, expected);
    }
    await expect(row).toHaveAttribute("data-same-node", "1");
  });

  test.describe("after a Moved correction from the tree's detail screen", () => {
    test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 5 }, permissions: ["geolocation"] });

    test("the tree's Nearby row shows the amber reported ring and a verified tree's row does not", async ({ page }) => {
      await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
      await seedLocal(page, {});
      await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
      await openCheck(page);
      const more = page.locator("#inspectorBody .community-check .community-more");
      if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
      const moved = page.getByRole("button", { name: /I'm standing next to this tree/ });
      await expect(moved).toBeVisible();
      await expect(moved).not.toHaveAttribute("aria-disabled", "true");
      await moved.click();
      // A check made on the tree's own screen returns to Nearby.
      await expect(page.locator("#inspectorBody .tree-detail")).toHaveCount(0);
      await standAtTree(page);
      const row = treeRow(page);
      await expect(row).toBeVisible();
      await expect(row.locator(CLUE)).toContainText("Problem reported by you");
      await expectRestingRing(row, RESTING_AMBER);
      // Another tree this walker verified keeps the green ring, never the amber one.
      const otherKey = await page.locator('.nearest-item[data-overview-type="tree"]').evaluateAll(
        (rows, own) => rows.map((r) => r.dataset.overviewKey).find((k) => k !== own), FIXTURE_TREE.hashKey);
      expect(otherKey, "Nearby lists a second tree").toBeTruthy();
      const otherRow = page.locator(`.nearest-item[data-overview-type="tree"][data-overview-key="${otherKey}"]`);
      const target = await otherRow.locator(CLUE).getAttribute("data-community-clue-target");
      // Seeds the stored record to prove the row styling for a verified tree; the Verify flow is covered by the Verify test above.
      await page.evaluate((t) => {
        communityWriteLocal({ ...communityReadLocal(), [t]: { id: "v", status: "VERIFIED", ts: Date.now() } });
        communityRefreshStatusSlots();
      }, target);
      await expect(otherRow.locator(CLUE)).toContainText("Verified by you");
      await expectRestingRing(otherRow, RESTING_GREEN);
      await expect(row.locator(CLUE)).toContainText("Problem reported by you");
      await expectRestingRing(row, RESTING_AMBER);
    });
  });

  // A report that could not be sent is still the user's own answer, saved on the device, so its row keeps ringing in the
  // colour of its clue: amber for a failed problem report, green for a failed verify. The row is not left unmarked.
  for (const [what, status, cls, expected, clue] of [
    ["problem report", "NOT_HERE", /is-reported/, RESTING_AMBER, "Problem reported by you"],
    ["verify", "VERIFIED", /is-verified/, RESTING_GREEN, "Verified by you"],
  ]) {
    test(`a failed ${what} still rings its Nearby row in the colour of its clue`, async ({ page }) => {
      await seedLocal(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { id: "a", status, ts: Date.now(), failed: "That report was refused." } });
      await setup(page, "/nearby");
      await standAtTree(page);
      const row = treeRow(page);
      await expect(row.locator(CLUE)).toContainText(clue);
      await expect(row).toHaveClass(cls);
      await expectRestingRing(row, expected);
    });
  }

  // Your Finds tiles follow the Nearby convention: the same ring colour for the same status of the user's own check.
  test("Your Finds tiles wear the same green and amber ring as the Nearby rows for the same status", async ({ page }) => {
    await page.addInitScript(({ now }) => {
      if (localStorage.getItem("seeded-finds-ring")) return;
      localStorage.setItem("seeded-finds-ring", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        "tree:1": { id: "ring-verified", kind: "tree", status: "VERIFIED", ts: now - 60_000 },
        "tree:2": { id: "ring-reported", kind: "tree", status: "NOT_HERE", ts: now - 120_000 },
        "feedback:ring-fb": { id: "ring-fb", kind: "feedback", status: "FEEDBACK", name: "A note", ts: now - 180_000 },
      }));
    }, { now: Date.now() });
    await setup(page, "/community");
    const tiles = page.locator(".community-log-item");
    await expect(tiles).toHaveCount(3);
    const tileState = (tile) => tile.evaluate((el) => ({ own: getComputedStyle(el).borderTopColor, ring: getComputedStyle(el, "::before").content === "none" ? null : { opacity: Number(getComputedStyle(el, "::before").opacity), border: getComputedStyle(el, "::before").borderTopColor, width: getComputedStyle(el, "::before").borderTopWidth } }));
    const clear = await renderedColor(page, "transparent");
    const expectRing = async (tile, token) => {
      const state = await tileState(tile);
      expect(state.own, "the tile keeps no border colour under its ring").toBe(clear);
      expect(state.ring.border).toBe(await renderedColor(page, token));
      await expectRestingRing(tile, token);
    };
    await expectRing(tiles.filter({ hasText: "Verified here" }).first(), RESTING_GREEN);
    await expectRing(tiles.filter({ hasText: "No tree found here" }), RESTING_AMBER);
    const note = await tileState(tiles.filter({ hasText: "A note" }));
    expect(note.ring).toBeNull();
    expect(note.own).not.toBe(await transparent(page));
  });
  // The ring is drawn over the row's own 1px border, so a coloured border underneath (the green hover and pressed
  // border) would tint it: amber went olive. A ring row keeps no border colour of its own, so the ring shows as it rests.
  for (const [what, status, cls, expected] of [
    ["reported", "NOT_HERE", /is-reported/, RESTING_AMBER],
    ["verified", "VERIFIED", /is-verified/, RESTING_GREEN],
  ]) {
    test(`a ${what} row's ring keeps its own colour while the row is hovered and pressed`, async ({ page }) => {
      await seedLocal(page, { [`tree:${FIXTURE_TREE.recordNumber}`]: { id: "a", status, ts: Date.now() } });
      await setup(page, "/nearby");
      await standAtTree(page);
      const row = treeRow(page);
      await expect(row).toHaveClass(cls);
      const look = () => row.evaluate((el) => ({ border: getComputedStyle(el).borderTopColor, background: getComputedStyle(el).backgroundColor }));
      const NO_BORDER = await renderedColor(page, "transparent");
      await page.mouse.move(1, 1);
      await waitForUiToSettle(page);
      const rest = await look();
      expect(rest.border).toBe(NO_BORDER);
      await expectRestingRing(row, expected);
      await row.hover();
      await expect.poll(async () => (await look()).background, "hovering still changes the fill").not.toBe(rest.background);
      await waitForUiToSettle(page);
      const hovered = await look();
      expect(hovered.border, "no coloured border under the ring while hovered").toBe(NO_BORDER);
      await expectRestingRing(row, expected);
      await page.mouse.down();
      await expect.poll(() => row.evaluate((el) => el.matches(":active"))).toBe(true);
      await waitForUiToSettle(page);
      const pressed = await look();
      expect(pressed.border, "no coloured border under the ring while pressed").toBe(NO_BORDER);
      expect(pressed.background, "pressing still changes the fill again").not.toBe(hovered.background);
      await expectRestingRing(row, expected);
      await page.mouse.move(1, 1);
      await page.mouse.up();
    });
  }
});

test.describe("Optimistic score", () => {
  const seed = async (page, { local, score }) => {
    await page.addInitScript(({ local, score }) => {
      if (localStorage.getItem("seeded")) return;
      localStorage.setItem("seeded", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
      localStorage.setItem("ff-community-score-v1", JSON.stringify(score));
    }, { local, score });
    await page.route(/\/api\/community\/overlay\?me=[^&]*$/, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(score) }));
  };

  test("a report newer than the server's score is added to the points and verified count", async ({ page }) => {
    const score = { points: 4, verified: 3, confirmed: 0, generatedAt: 1 };
    await seed(page, { local: { "tree:1": { id: "a", status: "VERIFIED", ts: Date.now() } }, score });
    await setup(page, "/community");
    await expect(page.locator(".community-rank-points")).toContainText("5 coins");
    await expect(page.locator(".community-stats div").first().locator("strong")).toHaveText("4");
  });

  test("once the server's score is newer than the report it is not counted twice", async ({ page }) => {
    const score = { points: 5, verified: 4, confirmed: 0, generatedAt: Date.now() + 60000 };
    await seed(page, { local: { "tree:1": { id: "a", status: "VERIFIED", ts: Date.now() } }, score });
    await setup(page, "/community");
    await expect(page.locator(".community-rank-points")).toContainText("5 coins");
    await expect(page.locator(".community-stats div").first().locator("strong")).toHaveText("4");
  });

  test("a correction or a report from too far away adds nothing until the server says so", async ({ page }) => {
    const score = { points: 0, verified: 0, confirmed: 0, generatedAt: 1 };
    await seed(page, { local: {
      "tree:1": { id: "a", status: "NOT_HERE", ts: Date.now() },
      "tree:2": { id: "b", status: "VERIFIED", ts: Date.now(), far: true },
    }, score });
    await setup(page, "/community");
    await expect(page.locator(".community-rank-points")).toContainText("0 coins");
  });
});

test.describe("Trees added by walkers", () => {
  test("a tree another walker added is not drawn on the ordinary map", async ({ page }) => {
    const entries = {
      "new:tree:tag:T-77": { s: "new-confirmed", st: "NEW_TREE", n: 2, tag: "T-77", lat: 51.665, lon: 0.045, t: 1 },
      "tree:1": { s: "verified", n: 1, t: 1 },
    };
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries }) }));
    await setup(page, "/nearby");
    await expect.poll(() => page.evaluate(() => communityOverlayNewTreeMarks().length)).toBe(1);
    expect(await page.evaluate(() => communityOverlayNewTreeMarks()[0].kind)).toBe("added");
    const calls = await page.evaluate(() => {
      let count = 0;
      const original = window.communityOverlayNewTreeMarks;
      window.communityOverlayNewTreeMarks = () => { count += 1; return original(); };
      draw();
      return count;
    });
    expect(calls).toBe(0);
  });
});

test.describe("Feedback form field sizing", () => {
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

  test("single-line place fields are one line tall, not textarea-sized", async ({ page }) => {
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    await setup(page, "/feedback");
    await page.selectOption("#reportType", "place");
    const name = page.locator("#communityPlaceName");
    const note = page.locator("#communityPlaceNote");
    await expect(name).toBeVisible();
    const nameBox = await name.boundingBox();
    const noteBox = await note.boundingBox();
    expect(nameBox.height).toBeLessThan(60);
    expect(noteBox.height).toBeLessThan(60);
  });
});

test.describe("Add a missing place", () => {
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

  test("needs a name and a good fix, then files a place report and logs it", async ({ page }) => {
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    const posted = [];
    const ledger = [];
    await page.route(REPORT_URL, (route) => { ledger.push(route.request().postDataJSON()); return route.fulfill({ status: 200, contentType: "application/json", body: "{}" }); });
    await page.route("**/.netlify/functions/report-missing-data", async (route) => {
      posted.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, issueUrl: "https://github.com/x/y/issues/1" }) });
    });
    await setup(page, "/feedback");
    await page.selectOption("#reportType", "place");
    await expect(page.locator("#communityPlaceLocationStatus")).toContainText("accurate to");
    await expect(page.locator("#communityAddPlaceSubmit")).toBeDisabled();
    await expect(page.locator("#communityAddPlaceForm .community-public-notice")).toContainText("public GitHub page");
    await page.fill("#communityPlaceName", "The Test Tavern");
    await page.selectOption("#communityPlaceType", "Pub");
    await expect(page.locator("#communityAddPlaceSubmit")).toBeEnabled();
    expect(posted).toHaveLength(0);
    await page.click("#communityAddPlaceSubmit");
    await expect(page.locator(".community-add-place .community-mine")).toContainText("The Test Tavern sent for review");
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0].placeCheck).toMatchObject({ status: "NEW_PLACE", name: "The Test Tavern", category: "Pub" });
    expect(posted[0].placeCheck.key).toMatch(/^new:51\.665\d*,0\.045\d*$/);
    // It is also filed in the community ledger, positioned at the reporter's fix, under the same request id.
    await expect.poll(() => ledger.length).toBe(1);
    expect(ledger[0]).toMatchObject({ kind: "place", status: "NEW_PLACE", id: posted[0].requestId });
    expect(ledger[0].lat).toBeCloseTo(51.665, 3);
    expect(ledger[0].lon).toBeCloseTo(0.045, 3);
    // The report shows in the log on the Community screen.
    await page.click("#reportToggle");
    await expect(page.getByRole("heading", { name: /Your Finds/ })).toBeVisible();
    await expect(page.locator(".community-log-item").first()).toBeVisible();
    await expect(page.locator(".community-log-item").filter({ hasText: "The Test Tavern" })).toContainText("Reported a missing place");
  });
});

test.describe("Badges and streaks", () => {
  test("streaks are off and earned badges are small pictures that open a close look", async ({ page }) => {
    const now = Date.now();
    const day = 86400000;
    const local = {
      "tree:1": { id: "a", status: "VERIFIED", ts: now },
      "tree:2": { id: "b", status: "VERIFIED", ts: now - day },
      "new:T": { id: "c", status: "NEW_TREE", ts: now - 2 * day },
    };
    await page.addInitScript((local) => {
      if (localStorage.getItem("seeded")) return;
      localStorage.setItem("seeded", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
    }, local);
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    await setup(page, "/community");
    await expect(page.locator(".community-streak-row")).toHaveCount(0);
    await expect(page.locator(".community-badges-section")).toBeHidden();
    await expect(page.locator(".community-badge-chip")).toHaveCount(2);
    await expect(page.locator(".community-badge-chip").first()).toHaveAttribute("title", "First check");
    expect((await page.locator(".community-badge-chip").first().boundingBox()).width).toBeGreaterThanOrEqual(36);
    // The badges sit on a line of their own under the rank row, and tapping one names it.
    const rankBox = await page.locator(".community-rank-card").boundingBox();
    expect((await page.locator(".community-badge-chip").first().boundingBox()).y).toBeGreaterThan(rankBox.y + rankBox.height - 2);
    // Tapping one opens a close look at it, with how it is earned (covered in 75-badge-moment.spec.js).
    await page.locator(".community-badge-chip").first().click();
    const look = page.getByRole("dialog", { name: /First check/ });
    await expect(look).toBeVisible();
    await expect(look).toContainText("Verify a tree from within 10m.");
    await look.getByRole("button", { name: "Close", exact: true }).last().click();
    await expect(look).toHaveCount(0);
  });

  test("the pinned needs-attention reports and the filter", async ({ page }) => {
    const now = Date.now();
    const local = {
      "tree:1": { id: "a1", status: "VERIFIED", ts: now - 3000 },
      "tree:2": { id: "b2", status: "VERIFIED", ts: now - 2000 },
      "tree:3": { id: "c3", status: "NOT_HERE", ts: now - 1000, failed: "That report was refused." },
    };
    await page.addInitScript((local) => {
      if (localStorage.getItem("seeded")) return;
      localStorage.setItem("seeded", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
    }, local);
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    await setup(page, "/community");
    // Couldn't-send rows come first even though they are the newest or oldest.
    // The Your Finds section is always open, so the rows show without a click.
    await expect(page.getByRole("heading", { name: /Your Finds/ })).toBeVisible();
    await expect(page.locator(".community-log-item").first()).toBeVisible();
    await expect(page.locator(".community-log-item").first()).toContainText("Couldn't send");
    await expect(page.locator(".community-log-status").first()).toContainText("Today");
    await page.click("[data-action='community-log-filter'][data-filter='attention']");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    // The third filter is "Completed", not "Confirmed": it also holds City-validated, fixed and checked-in rows.
    await expect(page.locator("[data-action='community-log-filter'][data-filter='done']")).toHaveText("Completed");
    await page.click("[data-action='community-log-filter'][data-filter='done']");
    await expect(page.locator(".community-log-item .community-pill", { hasText: /Couldn't send|Waiting to send|Being reviewed/ })).toHaveCount(0);
    await page.click("[data-action='community-log-filter'][data-filter='all']");
    await expect(page.locator(".community-log-item")).toHaveCount(3);
  });

  test("keyboard focus stays on a filter button after the log redraws", async ({ page }) => {
    const now = Date.now();
    const local = {
      "tree:1": { id: "a1", status: "VERIFIED", ts: now - 3000 },
      "tree:2": { id: "b2", status: "VERIFIED", ts: now - 2000 },
      "tree:3": { id: "c3", status: "NOT_HERE", ts: now - 1000, failed: "That report was refused." },
    };
    await page.addInitScript((local) => {
      if (localStorage.getItem("seeded")) return;
      localStorage.setItem("seeded", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify(local));
    }, local);
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    await setup(page, "/community");
    const attention = page.locator("[data-action='community-log-filter'][data-filter='attention']");
    await attention.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(".community-log-item")).toHaveCount(1);
    await expect(attention).toHaveAttribute("aria-pressed", "true");
    await expect(attention).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Space");
    await expect(page.locator("[data-action='community-log-filter'][data-filter='done']")).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("[data-action='community-log-filter'][data-filter='done']")).toBeFocused();
  });
});

test.describe("Trees added by walkers: shared links", () => {
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 8 }, permissions: ["geolocation"] });

  test("a shared #addedtree link opens on a cold load, once the overlay is here", async ({ page }) => {
    const entries = { "new:tree:tag:T-77": { s: "new", st: "NEW_TREE", n: 1, tag: "T-77", lat: 51.6651, lon: 0.0451, t: 1 } };
    // A slow overlay: the route would be resolved first if boot did not wait for it.
    await page.route(OVERLAY_URL, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries }) });
    });
    await setup(page, "/nearby#addedtree=T-77");
    await expect(page.locator("#inspectorTitle")).toHaveText("Tree T-77");
    await expect(page.locator("#inspectorBody")).toContainText("Waiting for a second walker");
    expect(await page.evaluate(() => window.location.hash)).toBe("#addedtree=T-77");
  });
});

test.describe("Local dev server", () => {
  test("a POST to a Netlify function reaches it with its body (report-missing-data)", async ({ request }) => {
    const response = await request.post("/.netlify/functions/report-missing-data", {
      data: { reportType: "place-check", placeCheck: { status: "OPEN_CONFIRMED", key: "place:id:1", name: "x" } },
    });
    // Without the body the function would see an empty report and answer "Details are required".
    expect(response.status()).toBe(400);
    expect((await response.json()).error).toBe("Invalid place check");
  });
});

test.describe("Outbox when the browser has no IndexedDB", () => {
  const noIndexedDb = (page, { blockFallback = false } = {}) => page.addInitScript((blockFallback) => {
    indexedDB.open = () => { throw new Error("IndexedDB unavailable"); };
    if (blockFallback) {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "ff-outbox-fallback-v1") throw new Error("quota");
        return original.call(this, key, value);
      };
    }
  }, blockFallback);

  test("a queued report is kept in local storage and sent after a reload", async ({ page, context }) => {
    const posted = [];
    let refused = 0;
    let acceptReports = false;
    await page.route(REPORT_URL, (route) => {
      if (!acceptReports) { refused += 1; return route.abort(); }
      posted.push(route.request().postDataJSON());
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    await noIndexedDb(page);
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await context.setOffline(true);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect.poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem("ff-outbox-fallback-v1")) || []).length)).toBe(1);
    expect(posted).toHaveLength(0);
    // Coming back online sends at once. Refuse that attempt, so the report is still queued when the
    // page reloads and the reloaded page's send is the only one -- otherwise the reload can land
    // between a successful send and the queued copy's removal, and the report goes twice.
    await context.setOffline(false);
    await expect.poll(() => refused).toBeGreaterThan(0);
    acceptReports = true;
    await page.reload();
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0]).toMatchObject({ status: "VERIFIED", target: `tree:${FIXTURE_TREE.recordNumber}` });
    await expect.poll(() => page.evaluate(() => localStorage.getItem("ff-outbox-fallback-v1"))).toBeNull();
  });

  test("when nothing can keep it, the Community screen says waiting reports will not survive closing the app", async ({ page, context }) => {
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    await noIndexedDb(page, { blockFallback: true });
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await context.setOffline(true);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await page.click("#reportToggle");
    await expect(page.locator(".community-log-error").first()).toContainText("can't save waiting reports");
    expect(await page.evaluate(() => outboxIsDurable())).toBe(false);
  });
});

test.describe("Community log links to places", () => {
  test("a reported place in the contributions log links to its own /find/ page", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        "place:id:manual/onest": { id: "onestreport01", status: "DETAILS_CHANGED", ts: Date.now(), kind: "place", name: "Onest", lat: 51.6552041, lon: 0.0657308, slug: "onest" },
      }));
    });
    await setup(page, "/community");
    await expect(page.locator(".community-log-item a", { hasText: "Onest" })).toHaveAttribute("href", "/find/onest/");
  });

  test("an older place entry without a slug links to the place on the map", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        "place:id:manual/onest": { id: "onestreport02", status: "DETAILS_CHANGED", ts: Date.now(), kind: "place", name: "Onest", lat: 51.6552041, lon: 0.0657308 },
      }));
    });
    await setup(page, "/community");
    await expect(page.locator(".community-log-item a", { hasText: "Onest" })).toHaveAttribute("href", "/nearby#place=id:manual/onest");
  });
});

test.describe("Community log names its trees", () => {
  test("a tree's name and species icon replace its Tree # placeholder when the tree data lands after the screen is open", async ({ page }) => {
    const json = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    await page.route(/\/api\/community\/overlay/, (route) => {
      const list = new URL(route.request().url()).searchParams.get("list");
      return route.fulfill(json(list ? { generatedAt: 1, reports: [] } : { points: 1, reports: 1, verified: 1, confirmed: 0, validated: 0, fixed: 0, generatedAt: 1 }));
    });
    await page.route(/\/api\/auth\/me/, (route) => route.fulfill(json({ signedIn: false })));
    // The tree dataset is held back until the test lets it through, so the screen opens before any tree is known.
    let release;
    const treesHeld = new Promise((resolve) => { release = resolve; });
    await page.route(/\/data\/trees\/chunk-/, async (route) => { await treesHeld; await route.continue(); });
    await page.addInitScript(() => {
      // Twelve finds, newest first, so the log is long enough to scroll.
      const log = {};
      for (let n = 1; n <= 12; n++) log["tree:" + n] = { id: "names-late-tree-" + String(n).padStart(2, "0"), kind: "tree", status: "VERIFIED", ts: Date.now() - n * 60_000 };
      localStorage.setItem("ff-community-local-v1", JSON.stringify(log));
    });
    await skipOnboarding(page);
    await mockCowApi(page);
    await denyGeolocationUnlessGranted(page);
    await page.goto("/community");

    const name = page.locator(".community-log-item .community-log-name");
    await expect(name).toHaveCount(12);
    await expect(name.first()).toHaveText("Tree #1");
    await expect(page.locator(".community-log-item .community-log-cat img").first()).not.toHaveAttribute("src", /trees\/oak\.png$/);
    // The reader opens the third find's points explanation and scrolls down the log while it still reads "Tree #3".
    const toggle = page.locator(".community-log-item .community-find-toggle").nth(2);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const scroller = page.locator(".inspector-scroll");
    await scroller.evaluate((el) => { el.scrollTop = 120; });
    const scrolled = await scroller.evaluate((el) => el.scrollTop);
    expect(scrolled, "the log is long enough to scroll").toBeGreaterThan(0);

    release();

    // No reopening and no reload: the open screen redraws once the names are known, and keeps what the reader did.
    await expect(name.first()).toHaveText("English Oak");
    await expect(name.nth(2)).toHaveText("Common Beech");
    await expect(page.locator(".community-log-item .community-log-cat img").first()).toHaveAttribute("src", /trees\/oak\.png$/);
    await expect(page.locator("ul.community-log")).toHaveCount(1);
    await expect(name).toHaveCount(12);
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(toggle).toBeFocused();
    expect(await scroller.evaluate((el) => el.scrollTop), "the scroll offset is kept").toBe(scrolled);
  });
});

test.describe("Community screen when the user is away from the forest", () => {
  // Central London: a real fix, but nowhere near the map.
  test.use({ geolocation: { latitude: 51.5074, longitude: -0.1278, accuracy: 10 }, permissions: ["geolocation"] });

  test("it frames the user's own marks and does not show or follow where they are", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        "tree:900001": { id: "m1", status: "VERIFIED", ts: Date.now(), lat: 51.6663, lon: 0.045 },
        "new:T-1": { id: "m3", status: "NEW_TREE", ts: Date.now(), lat: 51.665, lon: 0.0473, name: "Tree T-1" },
      }));
    });
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {}, reports: [] }) }));
    await setup(page, "/community");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    expect(await page.evaluate(() => state.userInMapArea)).toBe(false);
    expect(await page.evaluate(() => communityFramesOwnMarksOnly())).toBe(true);
    // Every mark is on screen, and the user (far off the map) is not what the camera is centred on.
    await expect.poll(() => page.evaluate(() => {
      const canvas = els.canvas || els.overlayCanvas;
      const onScreen = (p) => p.x >= 0 && p.y >= 0 && p.x <= canvas.width && p.y <= canvas.height;
      const marks = communityMapMarks().map((m) => worldToScreen(projectLonLat(m.lon, m.lat)));
      return marks.length === 2 && marks.every(onScreen) && !onScreen(worldToScreen(state.userLocation.point));
    })).toBe(true);
  });

  test("remote history that arrives after the screen opened is drawn and framed", async ({ page }) => {
    // Nothing saved on this device; the account's other device reported a tree at the forest.
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {}, reports: [] }) }));
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: true, name: "Sam", account: "acct-aaaa" }) }));
    await page.route("**/api/auth/link", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{\"ok\":true}" }));
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route(/\/api\/community\/overlay\?me=[^&]*&list=1/, async (route) => {
      await held;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, reports: [
        { id: "other-device-0001", kind: "tree", target: "tree:900001", status: "VERIFIED", ts: Date.now() - 1000, lat: 51.6663, lon: 0.045, outcome: "pending" },
      ] }) });
    });
    await setup(page, "/community");
    await page.waitForFunction(() => state.userLocation && !state.userLocation.isDefault);
    // The first framing has happened with no marks; only now does the other device's history arrive.
    await waitForFrames(page, 90);
    expect(await page.evaluate(() => communityMapMarks().length)).toBe(0);
    // With no marks the camera shows the whole forest.
    expect(await page.evaluate(() => state.viewport.scale / state.baseFitScale)).toBeLessThan(1.5);
    release();
    await expect.poll(() => page.evaluate(() => communityMapMarks().length)).toBe(1);
    // ...and once the history lands the camera moves in on it.
    await expect.poll(() => page.evaluate(() => !state.userInMapArea && state.viewport.scale / state.baseFitScale > 1.5)).toBe(true);
  });
});

test.describe("Reward on Nearby after a tree check", () => {
  const ROW = `.nearest-item[data-overview-type="tree"][data-overview-key="${FIXTURE_TREE.hashKey}"]`;

  // Open the tree's page as a walker standing at it, with the report endpoint answering.
  async function openTreeAtTree(page) {
    await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.evaluate((rn) => {
      const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === rn);
      const latitude = Number(tree.latitude);
      const longitude = Number(tree.longitude);
      state.userLocation = { latitude, longitude, accuracy: 5, isDefault: false, point: projectLonLat(longitude, latitude) };
      state.overviewFilters = [];
      // A real GPS fix presents the card for the new distance; do the same, rather than leave it to whichever
      // presentation pass happens to run next.
      communityUpdatePresentation();
    }, FIXTURE_TREE.recordNumber);
    // Standing at the tree promotes the folded quiet row to the full card. Wait for that to finish, so no
    // helper reads the card (or presses its toggle) while it is still turning over.
    await expect(page.locator("#inspectorBody .community-here-cue")).toBeVisible();
    await expect(page.locator("#inspectorBody .community-quiet-toggle")).toBeHidden();
    await waitForUiToSettle(page);
  }

  test("verifying a tree returns to Nearby, where that tree's row is marked just verified and the thanks is announced", async ({ page }) => {
    await openTreeAtTree(page);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(page.locator("#inspectorBody .tree-detail")).toHaveCount(0);
    await expect(page.locator("#inspectorBody .nearest-list")).toBeVisible();
    await expect(page.locator(ROW)).toHaveClass(/is-just-verified/);
    await expect(page.locator(ROW)).toHaveClass(/is-verified/);
    await expect(page.locator(`${ROW} .nearest-community-slot`)).toContainText("Verified by you");
    await expect(page.locator("#communityAnnounce")).toHaveText("Verified. Thanks, that's one more checked.");
    // The celebration ends on its own; the tint stays.
    await expect(page.locator(ROW)).not.toHaveClass(/is-just-verified/);
    await expect(page.locator(ROW)).toHaveClass(/is-verified/);
  });

  test("the reward survives the Nearby list being rebuilt while it plays, and still ends", async ({ page }) => {
    await openTreeAtTree(page);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(page.locator(ROW)).toHaveClass(/is-just-verified/);
    // A reorder or hydration pass rebuilds the row without the reward class (the resting tint is redone by the app).
    await page.evaluate((selector) => {
      const old = document.querySelector(selector);
      const fresh = old.cloneNode(true);
      fresh.classList.remove("is-just-verified", "is-just-reported");
      window.__rebuiltRow = fresh;
      old.replaceWith(fresh);
    }, ROW);
    await expect(page.locator(ROW)).toHaveClass(/is-just-verified/);
    expect(await page.evaluate((selector) => document.querySelector(selector) === window.__rebuiltRow, ROW)).toBe(true);
    await expect(page.locator(ROW)).not.toHaveClass(/is-just-verified/, { timeout: 6000 });
    await expect(page.locator(ROW)).toHaveClass(/is-verified/);
  });

  test("a rebuilt row is not rewarded once the user has left Nearby", async ({ page }) => {
    await openTreeAtTree(page);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(page.locator(ROW)).toHaveClass(/is-just-verified/);
    await page.evaluate(() => { state.filterScreenOpen = true; });
    await page.evaluate((selector) => {
      const old = document.querySelector(selector);
      const fresh = old.cloneNode(true);
      fresh.classList.remove("is-just-verified", "is-just-reported");
      old.replaceWith(fresh);
    }, ROW);
    await page.waitForTimeout(300);
    await expect(page.locator(ROW)).not.toHaveClass(/is-just-verified/);
  });

  test("the reward flashes a full-strength green border on a verified row", async ({ page }) => {
    await openTreeAtTree(page);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(page.locator(ROW)).toHaveClass(/is-just-verified/);
    const border = await page.locator(ROW).evaluate((el) => { const cs = getComputedStyle(el, "::before"); return { color: cs.borderTopColor, width: cs.borderTopWidth, bg: cs.backgroundColor }; });
    expect(border.color).toBe(await renderedColor(page, "var(--verified-green)"));
    expect(border.width, "as thick as the row's own border").toBe(await page.locator(ROW).evaluate((el) => getComputedStyle(el).borderTopWidth));
    expect(border.bg).toBe(await renderedColor(page, "transparent"));
  });

  test("a problem report returns to Nearby with a pulse and the row keeps a resting amber ring, not the green one", async ({ page }) => {
    await openTreeAtTree(page);
    await openCheck(page);
    await page.click(".community-or");
    await page.click("[data-action='community-report'][data-status='NOT_HERE']");
    await expect(page.locator("#inspectorBody .tree-detail")).toHaveCount(0);
    await expect(page.locator(ROW)).toHaveClass(/is-just-reported/);
    await expect(page.locator(ROW)).not.toHaveClass(/is-verified|is-just-verified/);
    await expect(page.locator(`${ROW} .nearest-community-slot`)).toContainText("Problem reported by you");
    await expect(page.locator("#communityAnnounce")).toHaveText("Thanks, reported.");
    // The flash is over, but the report stays marked: a quiet amber ring, the pair of a verified row's green one.
    await expect(page.locator(ROW)).not.toHaveClass(/is-just-reported/);
    await expect(page.locator(ROW)).toHaveClass(/is-reported/);
    await expect(page.locator(ROW)).not.toHaveClass(/is-verified/);
    const resting = await page.locator(ROW).evaluate((el) => { const cs = getComputedStyle(el, "::before"); return { opacity: Number(cs.opacity), border: cs.borderTopColor, width: cs.borderTopWidth, bg: cs.backgroundColor }; });
    expect(resting.border, "the reported amber, not the verified green").toBe(await renderedColor(page, "var(--reported-amber)"));
    expect(resting.width, "as thick as the row's own border").toBe(await page.locator(ROW).evaluate((el) => getComputedStyle(el).borderTopWidth));
    expect(resting.bg).toBe(await renderedColor(page, "transparent"));
    expect(resting.opacity, "the quiet resting ring strength").toBe(RING_RESTING_OPACITY);
  });

  test("the reward flashes an amber border on a row you reported, as heavy as the verified row's green one", async ({ page }) => {
    await openTreeAtTree(page);
    await openCheck(page);
    await page.click(".community-or");
    await page.click("[data-action='community-report'][data-status='NOT_HERE']");
    await expect(page.locator(ROW)).toHaveClass(/is-just-reported/);
    const border = await page.locator(ROW).evaluate((el) => { const cs = getComputedStyle(el, "::before"); return { color: cs.borderTopColor, width: cs.borderTopWidth, bg: cs.backgroundColor }; });
    expect(border.color).toBe(await renderedColor(page, "var(--reported-amber)"));
    expect(border.width, "as heavy as the verified row's green one").toBe(await page.locator(ROW).evaluate((el) => getComputedStyle(el).borderTopWidth));
    expect(border.bg).toBe(await renderedColor(page, "transparent"));
    // The row already carries the report's ring, so the flash ends on it instead of fading to nothing.
    await expect(page.locator(ROW)).toHaveClass(/is-reported/);
  });

  test("with reduced motion a reported row gets a static amber border and then rests on its amber ring", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTreeAtTree(page);
    await openCheck(page);
    await page.click(".community-or");
    await page.click("[data-action='community-report'][data-status='NOT_HERE']");
    await expect(page.locator(ROW)).toHaveClass(/is-just-reported/);
    const motion = await page.locator(ROW).evaluate((el) => {
      const cs = getComputedStyle(el, "::before");
      return { row: getComputedStyle(el).animationName, ring: cs.animationName, opacity: Number(cs.opacity), border: cs.borderTopColor };
    });
    expect(motion).toMatchObject({ row: "none", ring: "none", opacity: 1 });
    expect(motion.border).toBe(await renderedColor(page, "var(--reported-amber)"));
    await expect(page.locator(ROW)).not.toHaveClass(/is-just-reported/, { timeout: 5000 });
    await expect(page.locator(ROW)).toHaveClass(/is-reported/);
    const resting = await page.locator(ROW).evaluate((el) => { const cs = getComputedStyle(el, "::before"); return { opacity: Number(cs.opacity), border: cs.borderTopColor }; });
    expect(resting.border).toBe(await renderedColor(page, "var(--reported-amber)"));
    expect(resting.opacity, "the static border settles to the quiet resting strength, quieter than it was shown").toBe(RING_RESTING_OPACITY);
    expect(resting.opacity).toBeLessThan(motion.opacity);
  });

  test("with reduced motion the verified row gets a static tint and no scale or badge animation", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openTreeAtTree(page);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(page.locator(ROW)).toHaveClass(/is-just-verified/);
    const motion = await page.locator(ROW).evaluate((el) => {
      const names = (node, pseudo) => getComputedStyle(node, pseudo).animationName;
      return {
        row: names(el),
        badge: names(el.querySelector(".nearest-community-clue")),
        ring: names(el.querySelector(".nearest-community-clue"), "::after"),
      };
    });
    expect(motion.row).toBe("none");
    expect(motion.badge).toBe("none");
    expect(motion.ring).toBe("none");
    // Once the reward is over the row keeps its quieter resting green border.
    await expect(page.locator(ROW)).not.toHaveClass(/is-just-verified/, { timeout: 5000 });
    await expect(page.locator(ROW)).toHaveClass(/is-verified/);
    const resting = await page.locator(ROW).evaluate((el) => { const cs = getComputedStyle(el, "::before"); return { opacity: Number(cs.opacity), border: cs.borderTopColor, width: cs.borderTopWidth, bg: cs.backgroundColor }; });
    expect(resting.opacity, "the quiet resting strength, quieter than the static reward border").toBe(RING_RESTING_OPACITY);
    expect(resting.border).toBe(await renderedColor(page, "var(--verified-green)"));
    expect(resting.width, "as thick as the row's own border").toBe(await page.locator(ROW).evaluate((el) => getComputedStyle(el).borderTopWidth));
    expect(resting.bg).toBe(await renderedColor(page, "transparent"));
    await expect(page.locator("#communityAnnounce")).toHaveText("Verified. Thanks, that's one more checked.");
  });

  test.describe("with motion allowed", () => {
    test.use({ contextOptions: { reducedMotion: "no-preference" } });

    test("leaving Nearby mid-slide never leaves a stale reward class or a thanks line", async ({ page }) => {
      await openTreeAtTree(page);
      await openCheck(page);
      // Arm the watchers before the click, so the test reacts to observable state rather than sampling at a
      // timing-dependent moment (the slide is short and a starved CPU can outlast it).
      await page.evaluate(() => {
        // Remember if a reward class or the thanks line ever appears, even briefly.
        window.__sawReward = false;
        window.__slideWasRunning = false;
        new MutationObserver(() => {
          if (document.getElementById("communityThanks") || document.querySelector(".is-just-verified, .is-just-reported")) window.__sawReward = true;
        }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
        // The moment the return slide's outgoing screen is attached, open Filters (which also lists the rows)
        // while that slide is genuinely running. The screen-state guard must stop the reward playing there.
        const slideWatcher = new MutationObserver((records) => {
          const added = records.some((r) => Array.from(r.addedNodes).some((n) => n instanceof HTMLElement && n.classList.contains("inspector-screen-ghost")));
          if (!added) return;
          slideWatcher.disconnect();
          // The ghost was attached just now, so the slide is running right now.
          window.__slideWasRunning = true;
          openFiltersScreen();
        });
        slideWatcher.observe(document.body, { childList: true, subtree: true });
      });
      await page.click("[data-action='community-report'][data-status='VERIFIED']");
      await expect.poll(() => page.evaluate(() => window.__slideWasRunning)).toBe(true);
      // The Filters screen really opened (so the guard, not a missing screen, is what is tested).
      await expect.poll(() => page.evaluate(() => state.filterScreenOpen)).toBe(true);
      await expect(page.locator("#inspectorBody .nearest-list")).toBeVisible();
      await waitForFrames(page, 40);
      await expect(page.locator(".nearest-item.is-just-verified, .nearest-item.is-just-reported")).toHaveCount(0);
      await expect(page.locator("#communityThanks")).toHaveCount(0);
      expect(await page.evaluate(() => window.__sawReward)).toBe(false);
    });

    test("the row pulses, then its badge pulses a beat later", async ({ page }) => {
      await openTreeAtTree(page);
      await openCheck(page);
      // The reward class is cleared when the wash ends, so a later read can find it gone on a starved CPU.
      // Read the motion in the same task that adds the class, while the class is on the row.
      await page.evaluate((rowSelector) => {
        window.__rewardMotion = null;
        const read = () => {
          const el = document.querySelector(rowSelector);
          const badge = el && el.querySelector(".nearest-community-clue");
          if (!el || !badge || !el.classList.contains("is-just-verified")) return false;
          const row = getComputedStyle(el);
          const b = getComputedStyle(badge);
          window.__rewardMotion = { row: row.animationName, badge: b.animationName, badgeDelay: b.animationDelay, ring: getComputedStyle(badge, "::after").animationName };
          return true;
        };
        const watcher = new MutationObserver(() => { if (read()) watcher.disconnect(); });
        watcher.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
      }, ROW);
      await page.click("[data-action='community-report'][data-status='VERIFIED']");
      await expect.poll(() => page.evaluate(() => window.__rewardMotion)).not.toBeNull();
      const motion = await page.evaluate(() => window.__rewardMotion);
      expect(motion.row).not.toBe("none");
      expect(motion.badge).not.toBe("none");
      expect(motion.ring).not.toBe("none");
      expect(parseFloat(motion.badgeDelay)).toBeGreaterThan(0);
    });
  });

  test("a second check on another tree rewards only that tree's row", async ({ page }) => {
    await openTreeAtTree(page);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(page.locator(ROW)).toHaveClass(/is-just-verified/);
    await expect(page.locator(ROW)).not.toHaveClass(/is-just-verified/);
    const other = page.locator(`.nearest-item[data-overview-type="tree"]:not([data-overview-key="${FIXTURE_TREE.hashKey}"])`).first();
    const otherKey = await other.getAttribute("data-overview-key");
    await other.click();
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    const otherRow = page.locator(`.nearest-item[data-overview-key="${otherKey}"]`);
    await expect(otherRow).toHaveClass(/is-just-verified/);
    await expect(page.locator(".nearest-item.is-just-verified")).toHaveCount(1);
    // The first tree stays marked as verified, quietly.
    await expect(page.locator(ROW)).toHaveClass(/is-verified/);
    await expect(page.locator(ROW)).not.toHaveClass(/is-just-verified/);
  });

  test("the thanks is also shown as visible text above the Nearby list, and goes away by itself", async ({ page }) => {
    await openTreeAtTree(page);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(page.locator("#communityThanks")).toBeVisible();
    await expect(page.locator("#communityThanks")).toHaveText("Verified. Thanks, that's one more checked.");
    await expect(page.locator("#communityThanks")).toHaveCount(0, { timeout: 12000 });
  });

  test("a verify from far away says it earns no points", async ({ page }) => {
    await openTreeAtTree(page);
    await page.evaluate(() => { state.userLocation = { ...state.userLocation, latitude: state.userLocation.latitude + 0.05, point: projectLonLat(state.userLocation.longitude, state.userLocation.latitude + 0.05) }; });
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(page.locator("#communityThanks")).toHaveText("Verified. No coins from this distance.");
  });

  test("a pointer tap on Verify does not move focus onto the row", async ({ page }) => {
    await openTreeAtTree(page);
    await openCheck(page);
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(page.locator(ROW)).toHaveClass(/is-just-verified/);
    expect(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains("nearest-item"))).toBe(false);
  });

  test("Verify from the keyboard puts focus on the row", async ({ page }) => {
    await openTreeAtTree(page);
    await openCheck(page);
    await page.locator("[data-action='community-report'][data-status='VERIFIED']").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(ROW)).toBeFocused();
  });

  test("a pointer press held for over a second on Verify does not move focus onto the row", async ({ page }) => {
    await openTreeAtTree(page);
    await openCheck(page);
    // The unfolding card is still sliding down for a moment; press only once it has stopped, or the press starts on
    // the button and ends on whatever slid under the pointer.
    await waitForUiToSettle(page);
    const verify = page.locator("[data-action='community-report'][data-status='VERIFIED']");
    // Standing at the tree promotes the card, which moves Verify. Hover waits for it to stop moving, so
    // the press lands on the button and not on whatever slid into its place.
    await page.evaluate(() => {
      window.__sawJustVerified = false;
      new MutationObserver(() => { if (document.querySelector(".nearest-item.is-just-verified")) window.__sawJustVerified = true; })
        .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    });
    await verify.hover();
    await page.mouse.down();
    const heldFrom = await page.evaluate(() => performance.now());
    await page.waitForFunction((t0) => performance.now() - t0 >= 1200, heldFrom);
    await page.mouse.up();
    // The press must have navigated to Nearby; otherwise fail here, plainly.
    await expect(page.locator(ROW), "the press on Verify should return to Nearby").toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__sawJustVerified)).toBe(true);
    expect(await page.evaluate(() => document.activeElement && document.activeElement.classList.contains("nearest-item"))).toBe(false);
  });

  // Standing 60 m from the tree (approaching: the full card in the usual slot), then arriving while a press is held.
  async function openTreeApproaching(page) {
    await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await page.route(OVERLAY_URL, (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) }));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.evaluate((rn) => {
      const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === rn);
      const latitude = Number(tree.latitude) + 0.00055;
      const longitude = Number(tree.longitude);
      state.userLocation = { latitude, longitude, accuracy: 5, isDefault: false, point: projectLonLat(longitude, latitude) };
      state.overviewFilters = [];
      communityUpdatePresentation();
    }, FIXTURE_TREE.recordNumber);
    await expect(page.locator("#inspectorBody .community-check")).toHaveAttribute("data-tier", "approaching");
    await waitForUiToSettle(page);
  }
  async function arriveAtTree(page) {
    await page.evaluate((rn) => {
      const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === rn);
      const latitude = Number(tree.latitude);
      const longitude = Number(tree.longitude);
      state.userLocation = { latitude, longitude, accuracy: 5, isDefault: false, point: projectLonLat(longitude, latitude) };
      communityUpdatePresentation();
    }, FIXTURE_TREE.recordNumber);
  }

  test("a press held on Verify keeps the card in place when the walker arrives, and releasing on Verify verifies", async ({ page }) => {
    await openTreeApproaching(page);
    const card = page.locator("#inspectorBody .community-check");
    const verify = card.locator("[data-action='community-report'][data-status='VERIFIED']");
    await verify.scrollIntoViewIfNeeded();
    await page.evaluate(() => { const s = document.querySelector("#inspectorBody .community-check").closest(".inspector-scroll"); s.scrollTop += 120; });
    await waitForUiToSettle(page);
    const vb = await verify.boundingBox();
    await page.mouse.move(vb.x + vb.width / 2, vb.y + vb.height / 2);
    await page.mouse.down();
    await arriveAtTree(page);
    // Held past the usual 1.5 s quiet window: the card must still not have moved under the press.
    await page.waitForTimeout(2000);
    await arriveAtTree(page);
    await expect(card).toHaveAttribute("data-tier", "approaching");
    await page.mouse.up();
    await expect(page.locator(ROW), "releasing on Verify should verify and return to Nearby").toBeVisible();
  });

  test("the card promotion that was due during a press is applied after it", async ({ page }) => {
    await openTreeApproaching(page);
    const card = page.locator("#inspectorBody .community-check");
    await card.locator(".community-title").scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    const hb = await card.locator(".community-title").boundingBox();
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2);
    await page.mouse.down();
    await arriveAtTree(page);
    await page.waitForTimeout(1800);
    await expect(card).toHaveAttribute("data-tier", "approaching");
    await page.mouse.move(1, 1);
    await page.mouse.up();
    await expect(card).toHaveAttribute("data-tier", "near", { timeout: 6000 });
  });

  test("Verify activated from the keyboard after an earlier tap still moves focus onto the row", async ({ page }) => {
    await openTreeAtTree(page);
    await openCheck(page);
    await page.click(".community-or");
    await page.locator("[data-action='community-report'][data-status='VERIFIED']").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator(ROW)).toBeFocused();
  });

  test("keyboard Verify on a tree missing from the list lands on the Nearby heading", async ({ page }) => {
    await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await openCheck(page);
    await page.evaluate(() => { state.overviewFilters = ["cows"]; });
    await page.locator("[data-action='community-report'][data-status='VERIFIED']").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("#inspectorTitle")).toBeFocused();
  });

  test("a row that is not in the Nearby list is skipped without an error", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await openCheck(page);
    await page.evaluate(() => { state.overviewFilters = ["cows"]; });
    await page.click("[data-action='community-report'][data-status='VERIFIED']");
    await expect(page.locator("#inspectorBody .tree-detail")).toHaveCount(0);
    await expect(page.locator("#communityAnnounce")).toHaveText("Verified. No coins from this distance.");
    expect(errors).toEqual([]);
  });
});

// Each find under "Your Finds" is its own tile in the Nearby list's style, with the same hover, pressed and focus states.
// Only a tile with a link reacts: a tile with nothing to open does not pretend to be a button. The colours the browser has
// resolved are read back, so these assert what a walker sees.
test.describe("Your Finds tiles", () => {
  const rgba = (css) => {
    const [r, g, b, a = 1] = /** @type {string[]} */ (css.match(/[\d.]+/g)).map(Number);
    return { r, g, b, a };
  };

  async function openYourFinds(page) {
    const json = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
    await page.route(/\/api\/community\/overlay\?me=/, (route) => {
      const url = new URL(route.request().url());
      return route.fulfill(json(url.searchParams.get("list") ? { generatedAt: 1, reports: [] } : { points: 1, reports: 1, verified: 1, confirmed: 0, validated: 0, fixed: 0, generatedAt: 1 }));
    });
    // A refused report, so the tree's tile has "Send again"; nothing is ever really sent.
    await page.route(REPORT_URL, (route) => route.abort());
    const now = Date.now();
    await page.addInitScript(({ now, treeKey, placeKey }) => {
      if (localStorage.getItem("seeded-finds-tiles")) return;
      localStorage.setItem("seeded-finds-tiles", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        [treeKey]: { id: "tile-tree", kind: "tree", status: "NOT_HERE", ts: now - 60_000, failed: "That report was refused." },
        [placeKey]: { id: "tile-place", kind: "place", status: "CLOSED", name: "Bald Faced Stag", ts: now - 120_000, issueUrl: "https://github.com/example/example/issues/1" },
        "feedback:tile-note": { id: "tile-note", kind: "feedback", status: "FEEDBACK", name: "A note", ts: now - 180_000 },
      }));
    }, { now, treeKey: `tree:${FIXTURE_TREE.recordNumber}`, placeKey: `place:id:${PLACE.id}` });
    // The tree's page first, so the tree and place data are loaded and the tiles link; then the Community screen.
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    // The screen redraws its list when the score and the report list land, so let both land before a tile is pressed.
    const landed = Promise.all([
      page.waitForResponse((r) => /community\/overlay\?me=/.test(r.url()) && !r.url().includes("list=")),
      page.waitForResponse((r) => /community\/overlay\?me=/.test(r.url()) && r.url().includes("list=")),
    ]);
    await page.click("#reportToggle");
    await landed;
    await expect(page.locator(".community-log-item")).toHaveCount(3);
    await waitForUiToSettle(page);
    await waitForFrames(page, 10);
    return {
      tree: page.locator(".community-log-item").filter({ hasText: "Couldn't send" }),
      place: page.locator(".community-log-item").filter({ hasText: "Bald Faced Stag" }),
      note: page.locator(".community-log-item").filter({ hasText: "A note" }),
    };
  }

  /** What the tile looks like right now, once its transitions have ended. */
  async function looks(page, tile) {
    await waitForUiToSettle(page);
    await expect.poll(() => tile.evaluate((el) => el.getAnimations().length)).toBe(0);
    return tile.evaluate((el) => {
      const cs = getComputedStyle(el);
      return { background: cs.backgroundColor, border: cs.borderTopColor, width: el.getBoundingClientRect().width };
    });
  }

  async function holdDown(page, target, position) {
    await target.hover(position ? { position } : undefined);
    await page.mouse.down();
    await expect.poll(() => target.evaluate((el) => el.matches(":active"))).toBe(true);
  }

  async function letGo(page) {
    // Off the tile first, so releasing does not open or send anything.
    await page.mouse.move(1, 1);
    await page.mouse.up();
  }

  test("a Your Finds tile with a link fills with a green tint and keeps its ring while pressed, as a Nearby row does", async ({ page }) => {
    const { place } = await openYourFinds(page);
    await page.mouse.move(1, 1);
    const rest = await looks(page, place);
    await place.hover({ position: { x: 8, y: 8 } });
    const hover = await looks(page, place);
    await holdDown(page, place, { x: 8, y: 8 });
    const pressed = await looks(page, place);
    await letGo(page);
    expect(hover.background, "hovering changes the fill").not.toBe(rest.background);
    expect(pressed.background, "pressing changes it again").not.toBe(hover.background);
    const fill = rgba(pressed.background);
    expect(fill.g, "the pressed fill leans green").toBeGreaterThan(fill.r);
    expect(fill.g).toBeGreaterThan(fill.b);
    // The place is a reported row, so it wears the amber ring: its own border stays transparent while pressed, as a
    // ringed Nearby row's does, and the ring (not the border) carries the colour.
    expect(rgba(pressed.border).a, "the pressed border is transparent, so the ring shows").toBe(0);
    expect(rgba(hover.border).a, "the hovered border is transparent, so the ring shows").toBe(0);
  });

  test("a Your Finds tile with no link does not react to hover or pressing", async ({ page }) => {
    const { note } = await openYourFinds(page);
    await expect(note.locator("a")).toHaveCount(0);
    await page.mouse.move(1, 1);
    const rest = await looks(page, note);
    await note.hover();
    expect(await looks(page, note), "hovering it changes nothing").toEqual(rest);
    await holdDown(page, note);
    expect(await looks(page, note), "pressing it changes nothing").toEqual(rest);
    await letGo(page);
  });

  test("pressing a tile's Send again or View on GitHub does not press the tile itself", async ({ page }) => {
    const { tree, place } = await openYourFinds(page);
    // Pressing the tile's body is what presses it.
    await holdDown(page, tree, { x: 8, y: 8 });
    const pressedFill = (await looks(page, tree)).background;
    await letGo(page);
    // Pressing the secondary controls is not: the tile stays as hovered, and neither control is activated.
    await tree.hover();
    const hoverFill = (await looks(page, tree)).background;
    expect(hoverFill).not.toBe(pressedFill);
    await holdDown(page, tree.getByRole("button", { name: "Send again" }));
    expect((await looks(page, tree)).background, "Send again held down").toBe(hoverFill);
    await letGo(page);
    await place.hover();
    const placeHover = (await looks(page, place)).background;
    await holdDown(page, place.getByRole("link", { name: "View on GitHub" }));
    expect((await looks(page, place)).background, "View on GitHub held down").toBe(placeHover);
    await letGo(page);
  });

  test("keyboard focus on a tile's link outlines the whole tile, not just the name", async ({ page }) => {
    const { place } = await openYourFinds(page);
    const link = place.locator(".community-log-name a");
    await place.scrollIntoViewIfNeeded();
    for (let i = 0; i < 80 && !(await link.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(link).toBeFocused();
    await expect.poll(() => place.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
    expect(await link.evaluate((el) => getComputedStyle(el).outlineStyle), "the name text carries no ring of its own").toBe("none");
  });

  test("a keyboard-focused Your Finds tile has a solid ring in the tree ink, thicker than its border and clear of the tile", async ({ page }) => {
    const { place } = await openYourFinds(page);
    const link = place.locator(".community-log-name a");
    await place.scrollIntoViewIfNeeded();
    for (let i = 0; i < 80 && !(await link.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(link).toBeFocused();
    await expect.poll(() => place.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
    await expect.poll(() => place.evaluate((el) => getComputedStyle(el).outlineColor), "the tree ink").toBe(await renderedColor(page, "var(--tree)"));
    const seen = await place.evaluate((el) => { const cs = getComputedStyle(el); return { width: cs.outlineWidth, color: cs.outlineColor, offset: cs.outlineOffset, own: cs.borderTopWidth }; });
    expect(parseFloat(seen.width), "a ring thicker than the tile's own border").toBeGreaterThan(parseFloat(seen.own));
    expect(parseFloat(seen.offset), "clear of the tile, not touching it").toBeGreaterThan(0);
    expect(await link.evaluate((el) => getComputedStyle(el).outlineStyle), "the link itself has no ring of its own").toBe("none");
  });

  for (const [motion, expected] of [["no-preference", "matrix(0.985, 0, 0, 0.985, 0, 0)"], ["reduce", "none"]]) {
    test(`a pressed Your Finds tile ${expected === "none" ? "keeps its pressed fill and ring but does not sink" : "sinks a little"} when the visitor's motion preference is ${motion}`, async ({ page }) => {
      const { place } = await openYourFinds(page);
      await page.emulateMedia({ reducedMotion: /** @type {"no-preference" | "reduce"} */ (motion) });
      await page.mouse.move(1, 1);
      await looks(page, place);
      await holdDown(page, place, { x: 8, y: 8 });
      await looks(page, place);
      await expect(place).toHaveCSS("background-color", await token(page, "tile-press-bg"));
      // The place is a reported row, so it wears the amber ring and its own border stays transparent while pressed.
      await expect(place).toHaveCSS("border-top-color", await transparent(page));
      await expect(place).toHaveCSS("transform", expected);
      await letGo(page);
    });
  }

  for (const [motion, expected] of [["no-preference", "matrix(1, 0, 0, 1, 0, -1)"], ["reduce", "none"]]) {
    test(`a hovered Your Finds tile ${expected === "none" ? "keeps its ring but does not lift" : "lifts a pixel"} when the visitor's motion preference is ${motion}`, async ({ page }) => {
      const { place } = await openYourFinds(page);
      await page.emulateMedia({ reducedMotion: /** @type {"no-preference" | "reduce"} */ (motion) });
      await place.scrollIntoViewIfNeeded();
      const box = await place.boundingBox();
      await page.mouse.move(box.x + 8, box.y + 8);
      // The tile is hovered, and being a ringed (reported) tile its own border stays transparent so the ring shows.
      await expect.poll(() => place.evaluate((el) => el.matches(":hover"))).toBe(true);
      await expect(place).toHaveCSS("border-top-color", await transparent(page));
      await waitForUiToSettle(page);
      await expect(place).toHaveCSS("transform", expected);
      await page.mouse.move(1, 1);
    });
  }
});

// A Your Finds tile is the Nearby row's shape: the icon beside the name, the status line and the outcome pill in one
// text column, so the status ("Verified here · Today") has the full width and never breaks beside a pill. Measured
// from the rendered boxes at the project's own width (a phone and a desktop panel).
test.describe("Your Finds tile layout", () => {
  const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
  const REVIEW_ID = "lay-review-03";

  async function openFinds(page, { holdSignIn = false } = {}) {
    const now = Date.now();
    // The finds live on the device. A device that already holds them draws them at once (cache first), so to reach the
    // genuine loading skeleton the held test starts with nothing stored and the finds are stored just before the answer.
    const seedFinds = ({ now }) => {
      if (localStorage.getItem("seeded-tile-layout")) return;
      localStorage.setItem("seeded-tile-layout", "1");
      localStorage.setItem("ff-community-local-v1", JSON.stringify({
        "tree:3": { id: "lay-review-03", kind: "tree", status: "VERIFIED", ts: now - 180_000 },
        "tree:4": { id: "lay-pending-04", kind: "tree", status: "VERIFIED", ts: now - 86_400_000 },
        "tree:5": { id: "lay-moved-05", kind: "tree", status: "MOVED", ts: now - 3 * 86_400_000 },
        "tree:6": { id: "lay-closed-06", kind: "tree", status: "NOT_HERE", ts: now - 7 * 86_400_000 },
      }));
    };
    if (!holdSignIn) await page.addInitScript(seedFinds, { now });
    await page.route(OVERLAY_URL, (route) => route.fulfill(json({ generatedAt: 1, entries: {} })));
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
    // Held: the sign-in request is left pending without the app's own few-seconds give-up (a route that waits is
    // cut off by it on a slow machine), so the skeleton stays until the test lets it answer.
    if (holdSignIn) {
      await page.addInitScript(() => {
        const realFetch = window.fetch.bind(window);
        const waiting = [];
        window.__answerSignIn = () => waiting.splice(0).forEach((answer) => answer());
        window.fetch = (input, init) => {
          const url = typeof input === "string" ? input : input && input.url;
          if (url && new URL(url, location.href).pathname === "/api/auth/me") {
            return new Promise((resolve) => waiting.push(() => resolve(new Response(JSON.stringify({ signedIn: false }), { status: 200, headers: { "content-type": "application/json" } }))));
          }
          return realFetch(input, init);
        };
      });
    }
    await page.route(/\/api\/community\/overlay\?me=/, (route) => {
      const url = new URL(route.request().url());
      return route.fulfill(json(url.searchParams.get("list")
        ? { generatedAt: 1, reports: [{ id: REVIEW_ID, kind: "tree", target: "tree:3", status: "VERIFIED", ts: now - 180_000, outcome: "review" }] }
        : { points: 1, reports: 4, verified: 2, confirmed: 0, validated: 0, fixed: 0, generatedAt: 1 }));
    });
    await setup(page, "/community");
    return async () => {
      if (holdSignIn) await page.evaluate(seedFinds, { now });
      await page.evaluate(() => window.__answerSignIn());
    };
  }

  const boxes = (locator) => locator.evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, height: r.height, radius: getComputedStyle(el).borderTopLeftRadius };
  }));

  test("each Your Finds status line stays on one line beside its pill, and the pill sits under the text, not under the icon", async ({ page }) => {
    await openFinds(page);
    const tiles = page.locator(".community-log-item");
    await expect(tiles).toHaveCount(4);
    await expect(page.locator(".community-pill")).toHaveText(["Being reviewed", "Awaiting a second opinion", "Awaiting a second opinion", "Awaiting a second opinion"]);
    await waitForUiToSettle(page);
    const measured = await tiles.evaluateAll((els) => els.map((el) => {
      const status = el.querySelector(".community-log-status");
      const lineHeight = parseFloat(getComputedStyle(status).lineHeight);
      const main = el.querySelector(".community-log-main").getBoundingClientRect();
      const pill = el.querySelector(".community-pill").getBoundingClientRect();
      const icon = el.querySelector(".community-log-icon").getBoundingClientRect();
      return { text: status.textContent, lines: Math.round(status.getBoundingClientRect().height / lineHeight), pillLeft: pill.left, mainLeft: main.left, iconRight: icon.right, height: el.getBoundingClientRect().height };
    }));
    for (const tile of measured) {
      expect(tile.lines, `"${tile.text}" is one line, so no "·" is left hanging at the end of a line`).toBe(1);
      expect(Math.abs(tile.pillLeft - tile.mainLeft), `the pill lines up with the text of "${tile.text}"`).toBeLessThanOrEqual(1);
      expect(tile.pillLeft, "and starts clear of the icon").toBeGreaterThan(tile.iconRight);
    }
    const heights = measured.map((tile) => tile.height);
    expect(Math.max(...heights) - Math.min(...heights), `every tile is the same height: ${measured.map((tile) => `${tile.text}=${tile.height}`).join("; ")}`).toBeLessThanOrEqual(1);
  });

  test("each Your Finds tile carries its icon at the top, beside the name", async ({ page }) => {
    await openFinds(page);
    const tiles = page.locator(".community-log-item");
    await expect(tiles).toHaveCount(4);
    await waitForUiToSettle(page);
    const measured = await tiles.evaluateAll((els) => els.map((el) => {
      const icon = el.querySelector(".community-log-icon").getBoundingClientRect();
      return { gap: icon.top - el.querySelector(".community-log-name").getBoundingClientRect().top, size: [icon.width, icon.height] };
    }));
    for (const tile of measured) {
      expect(Math.abs(tile.gap), "the icon's top lines up with the name's").toBeLessThanOrEqual(2);
      expect(tile.size).toEqual([32, 32]);
    }
  });

  test("the Your Finds loading skeleton stays when walk checkpoints arrive before sign-in answers", async ({ page }) => {
    let release;
    const held = new Promise((resolve) => { release = resolve; });
    await page.route("**/data/walk-checkpoints.json", async (route) => {
      await held;
      return route.continue();
    });
    const answerSignIn = await openFinds(page, { holdSignIn: true });
    const skeleton = page.locator(".community-skel-rows span").first();
    await expect(skeleton).toBeVisible();
    // Another screen's walk figures would ask for the checkpoints; ask here so the request is certainly in flight.
    await page.evaluate(() => ensureWalkCheckpointsLoaded());
    release();
    // The loader redraws the screen in the same task that stores the data, so once it is stored the redraw has happened.
    await page.waitForFunction(() => walkCheckpointsData !== null);
    await expect(skeleton).toBeVisible();
    await expect(page.locator("#communityContributions")).toHaveAttribute("aria-busy", "true");
    await expect(page.getByText("No reports yet")).toHaveCount(0);
    await answerSignIn();
    await expect(page.locator(".community-log-item")).toHaveCount(4);
  });

  test("the focus ring of a Your Finds points toggle stays inside its tile", async ({ page }) => {
    await openFinds(page);
    const tiles = page.locator(".community-log-item");
    await expect(tiles).toHaveCount(4);
    await waitForUiToSettle(page);
    const toggle = tiles.nth(1).locator(".community-find-toggle");
    await page.keyboard.press("Tab");
    await toggle.focus();
    await expect.poll(() => toggle.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
    const measured = await toggle.evaluate((el) => {
      // The ring is drawn by the button or by its ::after, whichever carries the outline.
      const after = getComputedStyle(el, "::after");
      const onAfter = after.content !== "none" && after.outlineStyle !== "none";
      const style = onAfter ? after : getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const bottom = rect.bottom - (onAfter ? parseFloat(after.bottom) : 0) + parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
      return { drawn: style.outlineStyle, bottom, tileBottom: el.closest(".community-log-item").getBoundingClientRect().bottom, height: rect.height };
    });
    expect(measured.drawn).toBe("solid");
    expect(measured.bottom, "the ring does not cross the tile's border").toBeLessThanOrEqual(measured.tileBottom);
    expect(measured.height, "the target keeps its full height").toBeGreaterThanOrEqual(44);
  });

  test("the Your Finds loading skeleton has the height, radius and spacing of a loaded tile", async ({ page }) => {
    const release = await openFinds(page, { holdSignIn: true });
    await expect(page.locator(".community-skel-rows span").first()).toBeVisible();
    const skeleton = await boxes(page.locator(".community-skel-rows span"));
    expect(skeleton).toHaveLength(2);
    await release();
    const tiles = page.locator(".community-log-item");
    await expect(tiles).toHaveCount(4);
    await waitForUiToSettle(page);
    const loaded = await boxes(tiles);
    expect(skeleton[0].height, "a placeholder row is as tall as a loaded tile").toBe(loaded[0].height);
    expect(skeleton[0].radius, "with the same corners").toBe(loaded[0].radius);
    expect(skeleton[1].top - skeleton[0].top, "and the same gap between rows").toBe(loaded[1].top - loaded[0].top);
  });
});

// The shared overlay answers late (here, only when released). A card in use is never rebuilt under the walker:
// an opened choice stays open and clickable, and a press that is still held still lands on Verify.
test.describe("A late overlay does not disturb a card in use", () => {
  async function gatedOverlay(page) {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    await page.route(OVERLAY_URL, async (route) => {
      await gate;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ generatedAt: 1, entries: {} }) });
    });
    await page.route(REPORT_URL, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    return release;
  }

  test("opened choices stay open and clickable when the overlay lands", async ({ page }) => {
    const release = await gatedOverlay(page);
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await openCheck(page);
    await page.click(".community-or");
    const chip = page.locator("[data-action='community-report'][data-status='NOT_HERE']");
    await expect(chip).toBeVisible();
    release();
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    await expect(chip).toBeVisible();
    await page.click("[data-action='community-report'][data-status='NOT_HERE']");
    await page.goBack();
    await expect(page.locator(".community-mine")).toContainText("No tree found here");
  });

  test("a press held on Verify still lands when the overlay arrives during it", async ({ page }) => {
    const release = await gatedOverlay(page);
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.evaluate((rn) => {
      const tree = state.trees.find((t) => String(t.recordNumber ?? t.id) === rn);
      const latitude = Number(tree.latitude);
      const longitude = Number(tree.longitude);
      state.userLocation = { latitude, longitude, accuracy: 5, isDefault: false, point: projectLonLat(longitude, latitude) };
      state.overviewFilters = [];
      communityNudgeCheck();
    }, FIXTURE_TREE.recordNumber);
    await expect(page.locator("#inspectorBody .community-check")).toHaveAttribute("data-tier", "near");
    await waitForUiToSettle(page);
    await page.locator("[data-action='community-report'][data-status='VERIFIED']").hover();
    await page.mouse.down();
    release();
    await page.waitForFunction(() => communityOverlay.generatedAt > 0);
    await waitForFrames(page, 20);
    await page.mouse.up();
    await expect(page.locator("#inspectorBody .tree-detail"), "the press on Verify should have navigated").toHaveCount(0);
  });
});
