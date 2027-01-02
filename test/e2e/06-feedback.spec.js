// @ts-check
const { test, expect } = require("@playwright/test");
const { setup, mockEventsApi, FIXTURE_TREE, waitForStableBoundingBox, waitForFrames, waitForUiToSettle } = require("./helpers");

test.describe("Feedback / Report screen", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page, "/feedback");
    await expect(page.locator("#reportDetails")).toBeVisible();
  });

  test("the feedback form is its own page, reached from the Community screen", async ({ page }) => {
    await page.click("#nearbyToggle");
    await page.click("#reportToggle");
    await expect(page.locator("#inspectorTitle").last()).toContainText("Community");
    await expect(page.locator("#reportForm")).toHaveCount(0);
    await page.click(".community-feedback-link");
    await expect(page).toHaveURL(/\/feedback$/);
    await expect(page.locator("#reportDetails")).toBeVisible();
    // the Community tab stays lit on its Feedback page
    await expect(page.locator("#reportToggle")).toHaveClass(/screen-active/);
  });

  test("the feedback page opens with a clearly labelled form", async ({ page }) => {
    await expect(page.locator("#reportToggle")).toHaveClass(/screen-active/);
    await expect(page.locator("#inspectorTitle")).toHaveText("Feedback");
    await expect(page.locator("#reportForm")).toBeVisible();
    await expect(page.locator(".report-intro")).toHaveText(
      "We welcome comments and bug reports. It helps us improve the app for everyone."
    );
  });

  test("report form has a text area for the user's description", async ({ page }) => {
    await expect(page.locator("#reportDetails")).toBeVisible();
  });

  test("the photo control takes a new photo or an existing picture, as its hint says", async ({ page }) => {
    const photo = page.locator("#reportPhoto");
    await expect(photo).toHaveAttribute("accept", "image/*");
    // A capture attribute would send a phone straight to its camera, with no way to a picture already taken.
    await expect(photo).not.toHaveAttribute("capture", /.*/);
    await expect(page.locator("#reportForm")).toContainText("Take a photo of the tree tag");
  });

  test("report form has a Submit button", async ({ page }) => {
    await expect(page.locator("#reportSubmit")).toBeVisible();
  });

  test("report screen stays open when the map canvas is tapped", async ({ page }) => {
    await page.locator("#mapCanvas").click({ position: { x: 200, y: 200 } });
    await expect(page.locator("#reportToggle")).toHaveClass(/screen-active/);
  });

  test("Nearby button closes the report screen and returns to overview", async ({ page }) => {
    await page.click("#nearbyToggle");
    await page.waitForFunction(
      () => document.getElementById("inspectorTitle")?.textContent?.includes("Epping Forest")
    );
    await expect(page.locator("#reportToggle")).not.toHaveClass(/screen-active/);
  });

  test("re-entering Feedback starts at the top of the screen", async ({ page }) => {
    const scroll = page.locator(".inspector-scroll");
    const dimensions = await scroll.evaluate((el) => ({
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
    }));
    expect(dimensions.scrollHeight).toBeGreaterThan(dimensions.clientHeight);

    const scrolledTop = await scroll.evaluate((el) => {
      el.scrollTo(0, el.scrollHeight);
      return el.scrollTop;
    });
    expect(scrolledTop).toBeGreaterThan(0);

    await page.click("#nearbyToggle");
    await expect(page.locator("#nearbyToggle")).toHaveClass(/screen-active/);
    await page.click("#reportToggle");
    await expect(page.locator(".community-feedback-link")).toBeVisible();
    await page.click(".community-feedback-link");
    await expect(page.locator("#reportDetails")).toBeVisible();
    await expect.poll(() => scroll.evaluate((el) => el.scrollTop)).toBe(0);
  });

  test("report form has a Cancel button that returns to overview", async ({ page }) => {
    await page.click("#reportCancel");
    // transitionInspectorBody() briefly creates two #inspectorTitle elements; use waitForFunction
    await page.waitForFunction(
      () => document.getElementById("inspectorTitle")?.textContent?.includes("Epping Forest")
    );
  });

  test("a double-tap on submit only sends one report", async ({ page }) => {
    let requestCount = 0;
    await page.route("**/.netlify/functions/report-missing-data", async (route) => {
      requestCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 200));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, issueNumber: 1, issueUrl: "https://github.com/simonmcmanus/epping-forest-finds/issues/1" }),
      });
    });

    await page.fill("#reportDetails", "Double-tap duplicate test");
    // Two submit events dispatched back-to-back, simulating a double-tap:
    // the second must be ignored while the first is still in flight.
    await page.evaluate(() => {
      const form = document.getElementById("reportForm");
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    await expect(page.locator("#reportStatus")).toContainText("submitted successfully");
    expect(requestCount).toBe(1);
  });

  test("a report written offline is saved and sent automatically when the connection returns", async ({ page, context }) => {
    const posted = [];
    await page.route("**/.netlify/functions/report-missing-data", async (route) => {
      posted.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });

    await context.setOffline(true);
    await page.fill("#reportDetails", "Written with no signal");
    await expect(page.locator("#reportSubmit")).toBeEnabled();
    await page.click("#reportSubmit");
    await expect(page.locator("#reportStatus")).toContainText("sent automatically");
    await expect(page.locator("#reportOutboxNote")).toContainText("1 report waiting to send");
    expect(posted).toHaveLength(0);

    await context.setOffline(false);
    await expect.poll(() => posted.length).toBe(1);
    expect(posted[0].details).toBe("Written with no signal");
    await expect(page.locator("#reportOutboxNote")).toBeHidden();
  });

  test("a submitted report's filed issue is a real clickable link", async ({ page }) => {
    await page.route("**/.netlify/functions/report-missing-data", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, issueNumber: 7, issueUrl: "https://github.com/simonmcmanus/epping-forest-finds/issues/7" }),
      })
    );

    await page.fill("#reportDetails", "Link should be clickable");
    await page.click("#reportSubmit");

    const issueLink = page.locator("#reportStatus a");
    await expect(issueLink).toHaveAttribute("href", "https://github.com/simonmcmanus/epping-forest-finds/issues/7");
    await expect(issueLink).toHaveAttribute("target", "_blank");
  });

  test("a chosen photo is reduced and sent with the report", async ({ page }) => {
    let postedPayload;
    await page.route("**/.netlify/functions/report-missing-data", async (route) => {
      postedPayload = route.request().postDataJSON();
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await page.setInputFiles("#reportPhoto", {
      name: "tree-tag.png",
      mimeType: "image/png",
      buffer: Buffer.from("tiny-image"),
    });
    await page.fill("#reportDetails", "The tag is difficult to read");
    await page.click("#reportSubmit");
    await expect(page.locator("#reportStatus")).toContainText("submitted successfully");
    expect(postedPayload.photo).toMatchObject({ contentType: "image/png" });
    expect(postedPayload.photo.dataUrl).toMatch(/^data:image\/png;base64,/);
  });

  test("a feedback report that fails on the server is saved and says it will be sent later", async ({ page }) => {
    await page.route("**/.netlify/functions/report-missing-data", (route) =>
      route.fulfill({
        status: 502,
        contentType: "application/json",
        body: JSON.stringify({ error: "Failed to reach GitHub API" }),
      })
    );

    await page.fill("#reportDetails", "Saved when the server fails");
    await page.click("#reportSubmit");
    await expect(page.locator("#reportStatus")).toContainText("sent automatically");
    await expect(page.locator("#reportStatus")).not.toContainText("Failed to reach GitHub API");
    await expect(page.locator("#reportOutboxNote")).toContainText("1 report waiting to send");
  });

  test("a report that fails while online is sent again without waiting for the connection to change", async ({ page }) => {
    let sends = 0;
    await page.route("**/.netlify/functions/report-missing-data", (route) => {
      sends += 1;
      return route.fulfill({ status: sends === 1 ? 502 : 200, contentType: "application/json", body: "{}" });
    });

    await page.fill("#reportDetails", "Sent on the second go");
    await page.click("#reportSubmit");
    await expect(page.locator("#reportStatus")).toContainText("sent automatically");
    await expect.poll(() => sends).toBe(2);
    await expect(page.locator("#reportOutboxNote")).toBeHidden();
  });
});

test.describe("Public issue notice", () => {
  test("the Feedback form says the report is published on a public GitHub page, and links to the terms", async ({ page }) => {
    await setup(page, "/feedback");
    const notice = page.locator("#reportForm .community-public-notice");
    await expect(notice).toContainText("public GitHub page");
    await expect(notice).toContainText("Community ID are never included");
    await expect(notice.locator("a")).toHaveAttribute("href", "/terms.html#community-reports");
    await expect(notice.locator("a")).toHaveAttribute("target", "_blank");
  });

  test("the terms explain what a public issue holds and where the notice links to", async ({ page }) => {
    await page.goto("/terms.html");
    const section = page.locator("#community-reports");
    await expect(section).toBeVisible();
    const body = page.locator("body");
    for (const phrase of ["address of the page you were on", "user agent", "a photo", "approved beta testers", "carry a beta marker", "no public leaderboard", "keeps the earlier versions"]) {
      await expect(body).toContainText(phrase);
    }
  });
});

// No Playwright engine here can trigger a genuine iOS on-screen keyboard (playwright.config.js
// only defines Chromium desktop/mobile projects). `window.visualViewport` is replaced with a
// small controllable fake before the app boots, so a "keyboard open" can be simulated exactly as
// iOS Safari reports it: `visualViewport.height` shrinks while `window.innerHeight` (the layout
// viewport the inspector sheet is positioned against) stays the same.
async function installFakeVisualViewport(page) {
  await page.addInitScript(() => {
    class FakeVisualViewport extends EventTarget {
      constructor() {
        super();
        this.height = window.innerHeight;
        this.width = window.innerWidth;
        this.offsetTop = 0;
        this.offsetLeft = 0;
      }
    }
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: new FakeVisualViewport(),
    });
  });
}

// What the user can actually see of the textarea: its box clipped to the scrolling area of the
// sheet (`.inspector-scroll` is `overflow: auto`). The raw bounding box is the *layout* box,
// which on a short landscape screen runs on past the bottom of the sheet even though those
// pixels are clipped and never drawn -- asserting on it fails a view that is behaving correctly.
async function visibleTextareaBand(page) {
  return page.evaluate(() => {
    const textarea = document.getElementById("reportDetails");
    const scroll = document.getElementById("inspector").querySelector(".inspector-scroll");
    const box = textarea.getBoundingClientRect();
    const clip = scroll ? scroll.getBoundingClientRect() : box;
    const top = Math.max(box.top, clip.top);
    const bottom = Math.min(box.bottom, clip.bottom);
    return { top, bottom, height: Math.max(0, bottom - top) };
  });
}

async function simulateKeyboardInset(page, insetPx) {
  await page.evaluate((inset) => {
    window.visualViewport.height = window.innerHeight - inset;
    window.visualViewport.dispatchEvent(new Event("resize"));
  }, insetPx);
}

test.describe("Feedback / Report screen — keyboard avoidance (VisualViewport)", () => {
  test.beforeEach(async ({ page }) => {
    await installFakeVisualViewport(page);
    await setup(page);
  });

  test("portrait bottom sheet: repositions above the simulated keyboard and keeps the textarea visible", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click("#reportToggle");
    await page.click(".community-feedback-link");
    await expect(page.locator("#reportDetails")).toBeVisible();

    // The sheet's height eases (css/map-ui.css, `transition: height 420ms`) from its desktop footprint
    // to the portrait one after the viewport resize. Let the sheet itself land before measuring the
    // textarea, raising the keyboard or focusing it. Two boxes read 50ms apart can match on a loaded
    // machine because no frame ran between them (the ease has not moved, or has not started), and a
    // focus that scrolls the textarea into view against the not-yet-final sheet leaves it clipped to a
    // sliver once the sheet lands. waitForUiToSettle waits on the transition itself (no running
    // animation for several frames), not on two matching readings.
    await waitForUiToSettle(page);
    const beforeBox = await waitForStableBoundingBox(page.locator("#reportDetails"));
    const insetPx = 260;
    await simulateKeyboardInset(page, insetPx);

    await expect(page.locator("#inspector")).toHaveClass(/keyboard-avoiding/);
    const afterBox = await waitForStableBoundingBox(page.locator("#reportDetails"));
    // The sheet (and the textarea inside it) shifts up by the keyboard inset, so the
    // textarea stays above the simulated keyboard's top edge.
    expect(beforeBox.y - afterBox.y).toBeGreaterThan(insetPx - 20);

    await page.locator("#reportDetails").focus();
    // Focusing scrolls the textarea into view, so wait for the layout to land on the answer instead of
    // reading it once, mid-scroll. A genuine failure still fails: the poll gives up after the timeout.
    await expect.poll(async () => (await visibleTextareaBand(page)).bottom, {
      message: "the visible textarea must clear the keyboard",
    }).toBeLessThanOrEqual(844 - insetPx + 2);
    await expect.poll(async () => (await visibleTextareaBand(page)).height, {
      message: "and enough of it must be left to type into",
    }).toBeGreaterThan(60);

    // Closing the keyboard clears the avoidance state
    await simulateKeyboardInset(page, 0);
    await expect(page.locator("#inspector")).not.toHaveClass(/keyboard-avoiding/);
  });

  test("landscape bottom-sheet layout: repositions above the simulated keyboard and keeps the textarea visible", async ({ browser, baseURL }) => {
    // The landscape bottom-sheet layout additionally requires a coarse (touch) pointer —
    // see the `(orientation: landscape) and (pointer: coarse) and (max-height: 500px)` query
    // in css/map-ui.css — which needs a dedicated touch-enabled context. A manually created
    // context does not inherit the project's `use` config, so baseURL/serviceWorkers are
    // repeated here to match playwright.config.js.
    const context = await browser.newContext({
      baseURL,
      serviceWorkers: "block",
      viewport: { width: 700, height: 380 },
      hasTouch: true,
    });
    const page = await context.newPage();
    await installFakeVisualViewport(page);
    await setup(page);
    await page.click("#reportToggle");
    await page.click(".community-feedback-link");
    await expect(page.locator("#reportDetails")).toBeVisible();

    const beforeBox = await waitForStableBoundingBox(page.locator("#reportDetails"));
    const insetPx = 180;
    await simulateKeyboardInset(page, insetPx);

    await expect(page.locator("#inspector")).toHaveClass(/keyboard-avoiding/);
    const afterBox = await waitForStableBoundingBox(page.locator("#reportDetails"));
    expect(beforeBox.y - afterBox.y).toBeGreaterThan(insetPx - 20);

    // Focus it, the way tapping it does: 380px of screen minus a 180px keyboard leaves a sheet
    // shorter than the textarea, so the form starts scrolled above it and the browser scrolls it
    // into view on focus. What matters is that the part on screen then clears the keyboard --
    // measuring the unclipped layout box instead reported the textarea 100px into the keyboard
    // while the pixels actually drawn ended a comfortable 11px above it.
    await page.locator("#reportDetails").focus();
    // Focusing scrolls the textarea into view, so wait for the layout to land on the answer instead of
    // reading it once, mid-scroll. A genuine failure still fails: the poll gives up after the timeout.
    await expect.poll(async () => (await visibleTextareaBand(page)).bottom, {
      message: "the visible textarea must clear the keyboard",
    }).toBeLessThanOrEqual(380 - insetPx + 2);
    await expect.poll(async () => (await visibleTextareaBand(page)).height, {
      message: "and enough of it must be left to type into",
    }).toBeGreaterThan(60);

    await context.close();
  });

  test("is scoped to screens with a text input — Settings is unaffected by the simulated keyboard", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsWalkMins")).toBeVisible();

    await simulateKeyboardInset(page, 260);
    await expect(page.locator("#inspector")).not.toHaveClass(/keyboard-avoiding/);
  });

  for (const [width, inset, offset] of [[390, 260, 0], [390, 300, 0], [320, 340, 35]]) {
    test(`Search editing leaves a usable map: ${width}px, ${inset}px keyboard, offset ${offset}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.click("#searchToggle");
      await page.fill("#mapSearchInput", "Railway Bell");
      await expect(page.locator("#mapSearchResults .nearest-item").first()).toContainText("Railway Bell");
      await page.locator("#mapSearchInput").focus();
      const before = await waitForStableBoundingBox(page.locator("#inspector"));
      await page.evaluate(({ inset, offset }) => {
        window.visualViewport.offsetTop = offset;
        window.visualViewport.height = window.innerHeight - inset;
        window.visualViewport.dispatchEvent(new Event("resize"));
      }, { inset, offset });
      await expect(page.locator("#inspector")).toHaveClass(/search-keyboard-editing/);
      await expect(page.locator("#mapSearchDone")).toBeVisible();
      await expect(page.locator(".inspector-actions")).toBeHidden();
      const sheet = await waitForStableBoundingBox(page.locator("#inspector"));
      expect(sheet.y - offset).toBeGreaterThan(180);
      expect(sheet.y + sheet.height).toBeLessThanOrEqual(844 - inset + offset);
      expect(sheet.height).toBeLessThan(before.height);
      const field = await page.locator("#mapSearchInput").boundingBox();
      const done = await page.locator("#mapSearchDone").boundingBox();
      expect(field.height).toBeGreaterThanOrEqual(44);
      expect(done.height).toBeGreaterThanOrEqual(44);
      expect(field.x + field.width).toBeLessThanOrEqual(done.x);
      const result = await page.locator("#mapSearchResults .nearest-item").first().boundingBox();
      expect(Math.min(result.y + result.height, sheet.y + sheet.height) - Math.max(result.y, sheet.y)).toBeGreaterThan(35);
      await expect(page.locator("#mapSearchInput")).toHaveValue("Railway Bell");
      if (inset === 300) {
        // Delayed pointer-up: the browser moves focus on pointer-down. On a busy device the
        // original focusout retries can both be spent before Done actually handles the click.
        await page.mouse.move(done.x + done.width / 2, done.y + done.height / 2);
        await page.mouse.down();
        await expect(page.locator("#mapSearchInput")).not.toBeFocused();
        await page.waitForTimeout(450);
        await page.mouse.up();
      } else await page.locator("#mapSearchDone").click();
      // iOS can close without sending a final viewport event. focusout's retry must restore.
      await page.evaluate(() => {
        window.visualViewport.offsetTop = 0;
        window.visualViewport.height = window.innerHeight;
      });
      await expect(page.locator("#inspector")).not.toHaveClass(/keyboard-avoiding/);
      await expect(page.locator(".inspector-actions")).toBeVisible();
      await expect(page.locator("#mapSearchInput")).not.toBeFocused();
      await expect(page.locator("#mapSearchInput")).toHaveValue("Railway Bell");
      await expect(page).toHaveURL(/nearby\/search/);
      await expect.poll(async () => (await page.locator("#inspector").boundingBox()).height).toBeCloseTo(before.height, 0);
    });
  }

  test("Search Done retries do not dismiss a quickly refocused editor", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Railway Bell");
    await expect(page.locator("#mapSearchResults .nearest-item").first()).toContainText("Railway Bell");
    await simulateKeyboardInset(page, 300);
    await expect(page.locator("#inspector")).toHaveClass(/search-keyboard-editing/);
    await page.evaluate(() => {
      document.getElementById("mapSearchDone").click();
      document.getElementById("mapSearchInput").focus();
      // The closing keyboard reports a full viewport briefly without an event,
      // as the new keyboard starts opening. Stale Done checks must not dismiss it.
      window.visualViewport.height = window.innerHeight;
    });
    await page.waitForTimeout(500);
    await expect(page.locator("#mapSearchInput")).toBeFocused();
    await expect(page.locator("#inspector")).toHaveClass(/search-keyboard-editing/);
    await expect(page.locator("#mapSearchInput")).toHaveValue("Railway Bell");
    await simulateKeyboardInset(page, 300);
    await page.locator("#mapSearchDone").click();
    await simulateKeyboardInset(page, 0);
    await expect(page.locator("#inspector")).not.toHaveClass(/keyboard-avoiding/);
    await expect(page.locator(".inspector-actions")).toBeVisible();
  });

  test("Search sheet follows the keyboard without bouncing down then up", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click("#searchToggle");
    await page.locator("#mapSearchInput").focus();
    const resting = await waitForStableBoundingBox(page.locator("#inspector"));
    const positions = await page.evaluate(() => {
      const sheet = document.getElementById("inspector"), out = [];
      for (const height of [740, 610, 480, 360, 320]) {
        window.visualViewport.offsetTop = 52;
        window.visualViewport.height = height;
        window.visualViewport.dispatchEvent(new Event("resize"));
        const bounds = sheet.getBoundingClientRect();
        out.push({ top: bounds.top, bottom: bounds.bottom, keyboard: height + 52 });
      }
      return out;
    });
    expect(positions[0].top).toBeLessThanOrEqual(resting.y + 1);
    for (let i = 1; i < positions.length; i++) expect(positions[i].top).toBeLessThanOrEqual(positions[i - 1].top + 1);
    for (const frame of positions) expect(frame.bottom).toBeLessThanOrEqual(frame.keyboard);
    expect(positions.at(-1).top - 52).toBeGreaterThan(100);
    await page.locator("#mapSearchDone").click();
    const closing = await page.evaluate(() => {
      const sheet = document.getElementById("inspector"), out = [];
      for (const height of [410, 540, 680, window.innerHeight]) {
        window.visualViewport.offsetTop = height === window.innerHeight ? 0 : 52;
        window.visualViewport.height = height;
        window.visualViewport.dispatchEvent(new Event("resize"));
        out.push(sheet.getBoundingClientRect().top);
      }
      return out;
    });
    for (let i = 1; i < closing.length; i++) expect(closing[i]).toBeGreaterThanOrEqual(closing[i - 1] - 1);
    expect(Math.max(...closing)).toBeLessThanOrEqual(resting.y + 1);
    await expect(page.locator("#inspector")).not.toHaveClass(/search-keyboard-editing/);
    await expect.poll(async () => (await page.locator("#inspector").boundingBox()).y).toBeCloseTo(resting.y, 0);
  });

  test("Find tag keyboard shows only the numeric editor and restores the same sheet after submit", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click("#searchToggle");
    const tag = page.locator("#mapTagInput");
    const general = page.locator("#mapSearchInput");
    const normal = await waitForStableBoundingBox(page.locator("#inspector"));
    await tag.fill("15597");
    await simulateKeyboardInset(page, 300);
    await expect(page.locator("#inspector")).toHaveClass(/search-keyboard-editing/);
    await expect(general).toBeHidden();
    const field = await tag.boundingBox();
    const button = await page.locator("#mapTagFind").boundingBox();
    const sheet = await waitForStableBoundingBox(page.locator("#inspector"));
    expect(sheet.y).toBeGreaterThan(180);
    expect(field.y + field.height).toBeLessThanOrEqual(544);
    expect(button.y + button.height).toBeLessThanOrEqual(544);
    await tag.press("Enter");
    await simulateKeyboardInset(page, 0);
    await expect(page.locator("#inspector")).not.toHaveClass(/keyboard-avoiding/);
    await expect(general).toHaveValue("15597");
    await expect(page.locator("#mapSearchResults [data-search-type='tree']")).toHaveCount(2);
    expect(await page.evaluate(() => state.selected)).toBeNull();
    const after = await waitForStableBoundingBox(page.locator("#inspector"));
    expect(Math.abs(after.height - normal.height)).toBeLessThan(2);
  });

  test("Search keyboard Enter commits the query, preserves manual camera and does not open a result", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Railway Bell");
    await page.locator("#mapSearchInput").focus();
    await simulateKeyboardInset(page, 300);
    await expect(page.locator("#inspector")).toHaveClass(/search-keyboard-editing/);
    await expect(page.locator("#mapSearchResults .nearest-item").first()).toContainText("Railway Bell");
    await page.waitForFunction(() => searchCameraFitTimer === null && state.viewportAnimationTo == null);
    // Zoom first, then drag the exposed map with an actual pointer, not an internal camera call.
    const sheet = await page.locator("#inspector").boundingBox();
    const y = sheet.y / 2;
    const initial = await page.evaluate(() => ({ ...state.viewport }));
    await page.mouse.move(195, y);
    await page.mouse.wheel(0, -400);
    await page.waitForFunction((scale) => state.viewport.scale > scale && !state.viewportAnimationTo, initial.scale);
    const zoomed = await page.evaluate(() => ({ ...state.viewport }));
    await page.mouse.move(150, y);
    await page.mouse.down();
    await page.mouse.move(230, y + 35, { steps: 8 });
    await page.mouse.up();
    await page.waitForFunction((before) => searchCameraMoved &&
      Math.hypot(state.viewport.tx - before.tx, state.viewport.ty - before.ty) > 5 && !state.viewportAnimationTo, zoomed);
    await page.locator("#mapSearchInput").focus();
    const camera = await page.evaluate(() => ({ ...state.viewport }));
    await page.locator("#mapSearchInput").press("Enter");
    await page.evaluate(() => { window.visualViewport.height = window.innerHeight; });
    await expect(page.locator("#inspector")).not.toHaveClass(/keyboard-avoiding/);
    await expect(page.locator("#mapSearchInput")).not.toBeFocused();
    await expect(page.locator("#mapSearchInput")).toHaveValue("Railway Bell");
    await expect(page).toHaveURL(/nearby\/search/);
    await page.waitForTimeout(650);
    expect(await page.evaluate(() => ({ ...state.viewport }))).toEqual(camera);
  });

  test("Search editor remains reachable in a short landscape viewport", async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, serviceWorkers: "block", viewport: { width: 700, height: 380 }, hasTouch: true });
    const page = await context.newPage();
    await installFakeVisualViewport(page);
    await setup(page);
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Railway Bell");
    await page.locator("#mapSearchInput").focus();
    await simulateKeyboardInset(page, 180);
    await expect(page.locator("#inspector")).toHaveClass(/search-keyboard-editing/);
    const field = await page.locator("#mapSearchInput").boundingBox();
    const done = await page.locator("#mapSearchDone").boundingBox();
    expect(field.y).toBeGreaterThanOrEqual(0);
    expect(field.y + field.height).toBeLessThanOrEqual(200);
    expect(done.y + done.height).toBeLessThanOrEqual(200);
    await page.locator("#mapSearchDone").click();
    await simulateKeyboardInset(page, 0);
    await expect(page.locator("#inspector")).not.toHaveClass(/keyboard-avoiding/);
    await expect(page.locator("#mapSearchInput")).toHaveValue("Railway Bell");
    await expect(page).toHaveURL(/nearby\/search/);
    await context.close();
  });

  test("Search screen: tapping a result with the keyboard up keeps the place selected and framed when the keyboard closes", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Railway Bell");
    await page.locator("#mapSearchInput").focus();
    await simulateKeyboardInset(page, 260);
    await expect(page.locator("#inspector")).toHaveClass(/keyboard-avoiding/);
    await expect(page.locator("#mapSearchResults .nearest-item").first()).toContainText("Railway Bell");

    // Count whole-map refits from here on; opening a result frames the place itself, never the bounds.
    await page.evaluate(() => {
      window.__fitToBoundsCalls = 0;
      const original = window.fitToBounds;
      window.fitToBounds = function (...args) {
        window.__fitToBoundsCalls += 1;
        return original.apply(this, args);
      };
      document.querySelector("#mapSearchResults .nearest-item").click();
      // The keyboard closes with no final viewport event, as on iOS.
      window.visualViewport.height = window.innerHeight;
      document.getElementById("mapSearchInput")?.blur();
    });

    await expect(page.locator("#inspectorTitle")).toContainText("Railway Bell");
    await expect(page.locator("#inspector")).not.toHaveClass(/keyboard-avoiding/);
    // Outlast the 350 ms focusout re-read and the frames after it.
    await page.waitForTimeout(700);
    await waitForFrames(page, 3);

    await expect(page.locator("#inspectorTitle")).toContainText("Railway Bell");
    expect(await page.evaluate(() => window.__fitToBoundsCalls)).toBe(0);
  });
});

test.describe("Reporting a mistake from a weekly report", () => {
  test("a #report link opens the report form straight away", async ({ page }) => {
    await setup(page, "/feedback");
    await expect(page.locator("#reportForm")).toBeVisible();
    await expect(page.locator("#reportToggle")).toHaveClass(/screen-active/);
  });

  test("the link says which report the reader was looking at", async ({ page }) => {
    await setup(page, "/feedback#report=Mistake%20in%20the%20Epping%20Forest%20Ledger%20for%2015%20September%202026");
    await expect(page.locator("#reportDetails")).toHaveValue(
      /Mistake in the Epping Forest Ledger for 15 September 2026/
    );
  });

  test("an unsaved draft of the reader's own is never overwritten by the link", async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        "forest-finds-report-draft-v1",
        JSON.stringify({ details: "Half-written note I came back to" })
      );
    });
    await setup(page, "/feedback#report=Mistake%20in%20the%20ledger");
    await expect(page.locator("#reportDetails")).toHaveValue("Half-written note I came back to");
  });
});

// Someone outside the beta has no check card, so "Noticed a problem" is their way to report.
async function outsideBeta(page) {
  await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: false })));
  await page.route("**/api/features**", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: false }) }));
}

test.describe("Reporting a problem with a selected location", () => {
  test.beforeEach(async ({ page }) => {
    await outsideBeta(page);
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
  });

  test("a tree's detail view offers to report a problem with it", async ({ page }) => {
    await expect(page.locator("[data-action='report-issue']")).toContainText("Noticed a problem with this location?");
  });

  test("the problem description box has an accessible name", async ({ page }) => {
    await page.click("[data-action='report-issue']");
    await expect(page.getByRole("textbox", { name: "Describe the problem" })).toBeVisible();
  });

  test("clicking it opens an inline form without leaving the tree's detail screen", async ({ page }) => {
    await page.click("[data-action='report-issue']");
    await expect(page.locator(".report-issue textarea")).toBeVisible();
    // Still the tree's own detail screen -- this isn't the full Report screen.
    await expect(page.locator("#inspectorTitle")).toContainText(FIXTURE_TREE.commonName);
    await expect(page.locator("#reportToggle")).not.toHaveClass(/screen-active/);
  });

  test("Cancel collapses the inline form back to the link", async ({ page }) => {
    await page.click("[data-action='report-issue']");
    await page.fill(".report-issue textarea", "Some notes I changed my mind about");
    await page.click("[data-action='cancel-location-issue']");
    await expect(page.locator("[data-action='report-issue']")).toBeVisible();
    await expect(page.locator(".report-issue textarea")).toHaveCount(0);
  });

  test("a location report that fails on the server is saved and says it will be sent later", async ({ page }) => {
    await page.route("**/.netlify/functions/report-missing-data", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "GitHub is unavailable, try again later" }),
      })
    );

    await page.click("[data-action='report-issue']");
    await page.fill(".report-issue textarea", "Wrong spot, saved when the server fails");
    await page.click("[data-action='submit-location-issue']");
    await expect(page.locator(".report-issue .report-status")).toContainText("sent automatically");
    await expect(page.locator(".report-issue .report-status")).not.toContainText("GitHub is unavailable");
  });

  test("submitting sends the flagged tree's own coordinates and identity, not the reporter's GPS fix", async ({ page }) => {
    let postedPayload = null;
    await page.route("**/.netlify/functions/report-missing-data", async (route) => {
      postedPayload = route.request().postDataJSON();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ok: true, issueNumber: 1, issueUrl: "https://github.com/simonmcmanus/epping-forest-finds/issues/1" }),
      });
    });

    await page.click("[data-action='report-issue']");
    await page.fill(".report-issue textarea", "This tree is shown in the wrong spot");
    await page.click("[data-action='submit-location-issue']");

    await expect(page.locator(".report-issue .report-status")).toContainText("submitted successfully");
    expect(postedPayload.reportType).toBe("location-issue");
    expect(postedPayload.details).toBe("This tree is shown in the wrong spot");
    expect(postedPayload.locationContext).toMatchObject({ type: "Veteran tree", name: FIXTURE_TREE.commonName });
    expect(postedPayload.location.latitude).toEqual(expect.any(Number));
    expect(postedPayload.location.longitude).toEqual(expect.any(Number));

    // The filed issue's URL is a real link, not text the user has to select and copy.
    const issueLink = page.locator(".report-issue .report-status a");
    await expect(issueLink).toHaveAttribute("href", "https://github.com/simonmcmanus/epping-forest-finds/issues/1");
    await expect(issueLink).toHaveAttribute("target", "_blank");
  });

  test("a second report made in the same open form gets its own request id", async ({ page }) => {
    const posted = [];
    await page.route("**/.netlify/functions/report-missing-data", async (route) => {
      posted.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, issueNumber: posted.length, issueUrl: `https://github.com/simonmcmanus/epping-forest-finds/issues/${posted.length}` }) });
    });

    await page.click("[data-action='report-issue']");
    await page.fill(".report-issue textarea", "First problem");
    await page.click("[data-action='submit-location-issue']");
    await expect(page.locator(".report-issue .report-status")).toContainText("submitted successfully");
    await page.fill(".report-issue textarea", "A different problem");
    await page.click("[data-action='submit-location-issue']");
    await expect.poll(() => posted.length).toBe(2);
    expect(posted[0].requestId).toBeTruthy();
    expect(posted[1].requestId).toBeTruthy();
    expect(posted[1].requestId).not.toBe(posted[0].requestId);
  });

  test("an empty submission is rejected without a network request", async ({ page }) => {
    let requestSent = false;
    await page.route("**/.netlify/functions/report-missing-data", async (route) => {
      requestSent = true;
      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });

    await page.click("[data-action='report-issue']");
    await page.click("[data-action='submit-location-issue']");
    await expect(page.locator(".report-issue .report-status")).toContainText("describe the problem");
    expect(requestSent).toBe(false);
  });
});

test.describe("Reporting a problem with a landmark", () => {
  test("a landmark's detail view also offers the report-a-problem link", async ({ page }) => {
    await outsideBeta(page);
    await setup(page);
    await page.click("#searchToggle");
    await page.fill("#mapSearchInput", "Railway Bell");
    await page.locator("#mapSearchResults .nearest-item").first().click();
    await expect(page.locator("[data-action='report-issue']")).toContainText("Noticed a problem with this location?");
  });
});

test.describe("Feedback sends without making the user wait", () => {
  test.beforeEach(async ({ page }) => {
    await setup(page, "/feedback");
    await expect(page.locator("#reportDetails")).toBeVisible();
  });

  test("tapping Submit answers at once, and a send that gets no reply is kept for later", async ({ page }) => {
    // A request that never answers, as on a half-connected network.
    await page.route("**/.netlify/functions/report-missing-data", () => {});
    // The bounded wait is 8s of real time, longer than the default assertion timeout locally, so a
    // test that merely waits for it races its own timeout. Hand the page a clock and move it on
    // once the in-flight state has been seen: the wait then ends on observable state, not on elapsed time.
    await page.clock.install();

    await page.fill("#reportDetails", "Sent over a weak signal");
    await page.click("#reportSubmit");
    await expect(page.locator("#reportStatus")).toContainText("Saving your report");
    await expect(page.locator("#reportSubmit")).toBeDisabled();

    // After the send's bounded wait the report is parked in the outbox and the user is told so.
    await page.clock.fastForward(8500);
    await expect(page.locator("#reportStatus")).toContainText("sent automatically");
    await expect(page.locator("#reportOutboxNote")).toContainText("1 report waiting to send");
    await expect(page.locator("#reportSubmit")).toBeEnabled();
  });
});

async function openPlacePage(page) {
  await page.click("#searchToggle");
  await page.fill("#mapSearchInput", "Railway Bell");
  await page.locator("#mapSearchResults .nearest-item").first().click();
  await expect(page.locator("#inspectorBody .place-detail")).toBeVisible();
}

const problemToggle = (page) => page.locator("#inspectorBody [data-action='report-issue']");
const card = (page) => page.locator("#inspectorBody .community-check");

test.describe("One way to report a wrong tree or place", () => {
  test("a beta member has the check card and no second problem link, on a tree and on a place", async ({ page }) => {
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(card(page)).toHaveCount(1);
    await expect(problemToggle(page)).toBeHidden();
    await openPlacePage(page);
    await expect(card(page)).toHaveCount(1);
    await expect(problemToggle(page)).toBeHidden();
  });

  test("someone outside the beta has the problem link and no check card, on a tree and on a place", async ({ page }) => {
    await outsideBeta(page);
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(problemToggle(page)).toBeVisible();
    await expect(card(page)).toHaveCount(0);
    await openPlacePage(page);
    await expect(problemToggle(page)).toBeVisible();
    await expect(card(page)).toHaveCount(0);
  });

  for (const kind of ["tree", "place"]) {
    test(`beta status arriving or leaving while a ${kind} page is open swaps the two without a reload`, async ({ page }) => {
      let community = true;
      let release;
      const gate = new Promise((resolve) => { release = resolve; });
      await page.route("**/api/features**", async (route) => {
        await gate;
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community }) });
      });
      // A first visit: no stored answer until the test allows one.
      await page.addInitScript(() => {
        const set = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key === "ff-features-v1" && !window.__allowFeaturesCache) return;
          return set.call(this, key, value);
        };
      });
      await setup(page, kind === "tree" ? `/nearby#tree=${FIXTURE_TREE.hashKey}` : "/nearby");
      if (kind === "place") await openPlacePage(page);
      await expect(problemToggle(page)).toBeVisible();
      await expect(card(page)).toHaveCount(0);
      release();
      await page.evaluate(() => communityRefreshFeatures());
      await expect(card(page)).toHaveCount(1);
      await expect(problemToggle(page)).toBeHidden();
      community = false;
      await page.evaluate(() => communityRefreshFeatures());
      await expect(card(page)).toHaveCount(0);
      await expect(problemToggle(page)).toBeVisible();
    });
  }

  test("a member can still describe a problem the tree choices do not cover, from inside Something not right?", async ({ page }) => {
    let posted;
    await page.route("**/.netlify/functions/report-missing-data", async (route) => {
      posted = route.request().postDataJSON();
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    const describe = page.getByRole("button", { name: "Something else wrong? Describe it" });
    await expect(describe).toBeHidden();
    const fold = page.locator("#inspectorBody .community-quiet-toggle");
    if (await fold.isVisible()) await fold.click();
    await page.getByRole("button", { name: "Something not right?" }).click();
    await describe.click();
    const box = page.getByRole("textbox", { name: "Describe the problem" });
    await expect(box).toBeFocused();
    await page.locator("[data-action='cancel-location-issue']").click();
    await expect(describe).toBeFocused();
    await expect(problemToggle(page)).toBeHidden();
    await describe.click();
    await box.fill("It is a beech, not an oak");
    await page.locator("[data-action='submit-location-issue']").click();
    await expect.poll(() => posted && posted.reportType).toBe("location-issue");
    expect(posted.details).toBe("It is a beech, not an oak");
  });
});

test.describe("Reporting where a member has no check to answer", () => {
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

  test("once a member has answered a tree's check, the card still offers to describe what else is wrong", async ({ page }) => {
    await page.addInitScript((target) => localStorage.setItem("ff-community-local-v1", JSON.stringify({
      [target]: { id: "answered-tree", status: "VERIFIED", ts: Date.now() - 60_000 },
    })), `tree:${FIXTURE_TREE.recordNumber}`);
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await expect(page.locator(".community-mine")).toContainText("You reported");
    await expect(problemToggle(page)).toBeHidden();
    const describe = page.getByRole("button", { name: "Something else wrong? Describe it" });
    await describe.click();
    await expect(page.getByRole("textbox", { name: "Describe the problem" })).toBeFocused();
    await page.locator("[data-action='cancel-location-issue']").click();
    await expect(describe).toBeFocused();
  });

  test("a beta member on an event, which has no check card, is still offered Noticed a problem", async ({ page }) => {
    await mockEventsApi(page, [{
      id: "live-fair", name: "Autumn Forest Fair", description: "Stalls and a guided walk.", lat: 51.665, lon: 0.045,
      startsAt: new Date(Date.now() - 3_600_000).toISOString(), endsAt: new Date(Date.now() + 3_600_000).toISOString(),
      sourceUrl: "https://example.com/autumn-fair",
    }]);
    await setup(page);
    await page.locator("#inspectorBody .nearest-item", { hasText: "Autumn Forest Fair" }).first().click();
    await expect(page.locator("#inspectorTitle")).toHaveText("Autumn Forest Fair");
    await expect(card(page)).toHaveCount(0);
    await expect(problemToggle(page)).toBeVisible();
    await expect(problemToggle(page)).toContainText("Noticed a problem with this location?");
  });
});

test.describe("Describe it on a place says where it goes", () => {
  test("the problem form carries the public page notice before it is sent", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: false })));
    await page.route("**/api/features**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: false }) }));
    await setup(page, `/nearby#tree=${FIXTURE_TREE.hashKey}`);
    await page.click("[data-action='report-issue']");
    await expect(page.locator(".report-issue .community-public-notice")).toContainText("public GitHub page");
  });
});

test.describe("Feedback leads to the one missing form", () => {
  test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

  const TAG_PHOTO = { name: "tag.png", mimeType: "image/png", buffer: Buffer.from("tag-image") };
  const link = (page) => page.getByRole("button", { name: "Something missing from the map?" });

  test.beforeEach(async ({ page }) => {
    await setup(page, "/feedback");
    await expect(page.locator("#reportDetails")).toBeVisible();
  });

  test("Feedback has no type picker, and its link opens the missing form and takes focus back on close", async ({ page }) => {
    await expect(page.locator("#reportType")).toHaveCount(0);
    await link(page).click();
    const dialog = page.getByRole("dialog", { name: "Report missing" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("radio", { name: "Tree" })).toBeChecked();
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(link(page)).toBeFocused();
    const box = await link(page).boundingBox();
    expect(box && box.height).toBeGreaterThanOrEqual(44);
  });

  test("the header and the Community card say missing things can be reported too", async ({ page }) => {
    await expect(page.locator("#inspectorType")).toHaveText("Report a bug, send a comment or tell us what's missing");
    await page.click("#reportToggle");
    await page.goto("/community");
    await expect(page.locator(".community-feedback-link")).toContainText("Report a bug, send a comment or tell us what's missing");
  });

  test("a missing tree report can carry a photo of its tag", async ({ page }) => {
    let posted;
    await page.route("**/api/community/report", async (route) => {
      posted = route.request().postDataJSON();
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await link(page).click();
    await page.getByLabel("Tag number").fill("99901");
    await page.getByRole("dialog").getByLabel(/Photo \(optional\)/).setInputFiles(TAG_PHOTO);
    await page.getByRole("button", { name: "Send report" }).click();

    await expect.poll(() => posted && posted.kind).toBe("tree");
    expect(posted.tagNumber).toBe("99901");
    expect(posted.photo).toMatchObject({ contentType: "image/png" });
    expect(posted.photo.dataUrl).toMatch(/^data:image\/png;base64,/);
  });

  test("tapping Send report twice files one tree", async ({ page }) => {
    const posted = [];
    await page.route("**/api/community/report", async (route) => {
      posted.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });

    await link(page).click();
    await page.getByLabel("Tag number").fill("99902");
    // Both taps land before the first submission has had a chance to finish.
    await page.getByRole("button", { name: "Send report" }).evaluate((button) => { button.click(); button.click(); });

    await expect(page.getByRole("dialog")).toContainText("Thank you. We will review it.");
    await expect.poll(() => posted.length).toBeGreaterThan(0);
    // A second report would be queued right behind the first: let the outbox empty before counting.
    await expect.poll(() => page.evaluate(async () => (await outboxList()).length)).toBe(0);
    expect(posted).toHaveLength(1);
  });

  test("a missing place report can carry a photo of the entrance or sign", async ({ page }) => {
    let posted;
    await page.route("**/.netlify/functions/report-missing-data", async (route) => {
      posted = route.request().postDataJSON();
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await link(page).click();
    await page.getByRole("radio", { name: "Place" }).check();
    await page.getByLabel("Name").fill("The Test Cafe");
    await page.getByLabel("Type of place").selectOption("Café");
    await page.getByRole("checkbox", { name: "I'm at this place now" }).check();
    await page.getByRole("dialog").getByLabel(/Photo \(optional\)/).setInputFiles(TAG_PHOTO);
    await page.getByRole("button", { name: "Send report" }).click();

    await expect.poll(() => posted && posted.reportType).toBe("place-check");
    expect(posted.placeCheck).toMatchObject({ status: "NEW_PLACE", name: "The Test Cafe" });
    expect(posted.photo).toMatchObject({ contentType: "image/png" });
  });
});

test.describe("Feedback keeps where you are to itself", () => {
  test.use({ geolocation: { latitude: 51.66, longitude: 0.04 }, permissions: ["geolocation"] });

  test("sends no position, even with location on, and its public notice does not mention one", async ({ page }) => {
    const posted = [];
    await page.route("**/.netlify/functions/report-missing-data", async (route) => {
      posted.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await setup(page, "/feedback?radius=10");
    await expect(page.locator("#reportDetails")).toBeVisible();
    await expect(page.locator("#reportForm .community-public-notice")).toContainText("public GitHub page");
    await expect(page.locator("#reportForm .community-public-notice")).not.toContainText("map position");

    await page.fill("#reportDetails", "A gate is broken");
    await page.click("#reportSubmit");
    await expect(page.locator("#reportStatus")).toContainText("submitted successfully");
    expect(posted[0]).not.toHaveProperty("location");
    expect(posted[0].pageUrl).not.toMatch(/[?#]|51\.66/);
  });
});
