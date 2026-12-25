// @ts-check
// BDD: a walker beside something that is not on the Nearby list can say so from the list itself.
const { test, expect } = require("@playwright/test");
const { setup, settleMapIconsAndDraw, waitForUiToSettle, waitForFrames, waitForNearbyListStable } = require("./helpers");

const HERE = { latitude: 51.66512345678, longitude: 0.04512345678, accuracy: 10 };
const toggle = (page) => page.getByRole("button", { name: "Something missing from here?" });

async function captureReports(page, status = 200) {
  /** @type {any[]} */
  const sent = [];
  await page.route("**/.netlify/functions/report-missing-data", async (route) => {
    sent.push(route.request().postDataJSON());
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ ok: true }) });
  });
  return sent;
}

async function pickPlace(page) {
  await page.getByRole("radio", { name: "Place" }).check();
  await page.getByLabel("Name").fill("Test Cafe");
  await page.getByLabel("Type of place").selectOption("Café");
}
const tagField = (page) => page.getByLabel("Tag number");

test.describe("Nearby: something missing from here", () => {
  test.use({ geolocation: HERE, permissions: ["geolocation"] });

  test("a place reported from the Nearby list is filed as a new place and shows in Your Finds", async ({ page }) => {
    const sent = await captureReports(page);
    const ledger = [];
    await page.route("**/api/community/report", async (route) => {
      ledger.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    });
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();

    await toggle(page).click();
    await expect(page.getByText("What's missing?")).toBeVisible();
    await pickPlace(page);
    await expect(page.locator(".nearby-missing-location")).toContainText(/accurate to about 10m/);
    await page.getByLabel("Type of place").selectOption("Pub");

    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText("Test Cafe sent for review");
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0].reportType).toBe("place-check");
    expect(sent[0].placeCheck).toMatchObject({ status: "NEW_PLACE", name: "Test Cafe", category: "Pub" });
    expect(sent[0].location.latitude).toBeCloseTo(51.665123, 5);
    expect(sent[0].location.longitude).toBeCloseTo(0.045123, 5);
    await expect.poll(() => ledger.length).toBe(1);
    expect(ledger[0]).toMatchObject({ kind: "place", status: "NEW_PLACE", id: sent[0].requestId });

    await page.getByRole("button", { name: "Close" }).click();
    await page.click("#reportToggle");
    await expect(page.locator(".community-log-item").filter({ hasText: "Test Cafe" })).toContainText("Reported a missing place");
  });

  test("a place with no type chosen is not filed as anything: the form asks for the type", async ({ page }) => {
    const sent = await captureReports(page);
    await setup(page);
    await toggle(page).click();
    await page.getByRole("radio", { name: "Place" }).check();
    await page.getByLabel("Name").fill("Test Cafe");
    const type = page.getByLabel("Type of place");
    await expect(type).toHaveValue("");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator("#nearbyMissingTypeError")).toContainText("choose the type of place");
    await expect(type).toBeFocused();
    await expect(type).toHaveAttribute("aria-invalid", "true");
    await waitForFrames(page, 20);
    expect(sent).toHaveLength(0);
    await type.selectOption("Café");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0].placeCheck).toMatchObject({ category: "Café" });
  });

  test("a place reported with no signal is saved and sent when the connection returns", async ({ page, context }) => {
    const sent = await captureReports(page);
    await setup(page);
    await toggle(page).click();
    await pickPlace(page);
    await context.setOffline(true);
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText("sent automatically");
    expect(sent).toHaveLength(0);
    await context.setOffline(false);
    await expect.poll(() => sent.filter((body) => body.reportType === "place-check").length).toBe(1);
  });

  test("outside the beta a missing place is filed the same way", async ({ page }) => {
    const sent = await captureReports(page);
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: false })));
    await page.route("**/api/features**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: false }) }));
    await setup(page);
    await toggle(page).click();
    await pickPlace(page);
    await page.getByRole("button", { name: "Send report" }).click();
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0].placeCheck).toMatchObject({ status: "NEW_PLACE", name: "Test Cafe" });
  });

  test("choosing Tree states the tag and stand-by-it rules and the Place choice does not", async ({ page }) => {
    await setup(page);
    await toggle(page).click();
    const panel = page.locator(".nearby-missing");
    await expect(page.getByRole("radio", { name: "Tree" })).toBeChecked();
    await expect(panel).toContainText(/only want trees that have a tag/i);
    await expect(panel).toContainText(/stand next to the tree/i);
    await expect(panel).toContainText(/record your location/i);
    await expect(tagField(page)).toBeVisible();
    await pickPlace(page);
    await expect(tagField(page)).toBeHidden();
    await expect(panel.getByText(/only want trees that have a tag/i)).toBeHidden();
    await page.getByRole("radio", { name: "Tree" }).check();
    await expect(tagField(page)).toBeVisible();
  });

  test("a Tree report without a tag number sends nothing and asks for the tag", async ({ page }) => {
    const sent = await captureReports(page);
    await setup(page);
    await toggle(page).click();
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator("#nearbyMissingTagError")).toContainText(/tag number/i);
    await expect(tagField(page)).toBeFocused();
    await expect(tagField(page)).toHaveAttribute("aria-invalid", "true");
    await waitForFrames(page, 20);
    expect(sent).toHaveLength(0);
  });

  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const photoFile = { name: "tag.png", mimeType: "image/png", buffer: PNG };

  test("the header shows a short title and an icon-only Close at least 44px square that returns focus to the footer", async ({ page }) => {
    await setup(page);
    await toggle(page).click();
    const modal = page.getByRole("dialog", { name: "Report missing" });
    await expect(modal.getByRole("heading", { name: "Report missing" })).toBeVisible();
    const close = modal.getByRole("button", { name: "Close", exact: true });
    await expect(close).toHaveText("");
    await page.evaluate(() => Promise.all(document.querySelector(".nearby-missing-overlay").getAnimations().map((a) => a.finished)));
    const box = await close.boundingBox();
    expect(box && box.width).toBeGreaterThanOrEqual(44);
    expect(box && box.height).toBeGreaterThanOrEqual(44);
    await close.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(toggle(page)).toBeFocused();
  });

  test("every kind offers an optional photo", async ({ page }) => {
    await setup(page);
    await toggle(page).click();
    for (const name of ["Tree", "Place", "Something else"]) {
      await page.getByRole("radio", { name }).check();
      await expect(page.getByLabel(/Photo \(optional\)/)).toBeVisible();
    }
  });

  test("a Place report with a photo sends the photo with the request", async ({ page }) => {
    const sent = await captureReports(page);
    await setup(page);
    await toggle(page).click();
    await pickPlace(page);
    await page.getByLabel(/Photo \(optional\)/).setInputFiles(photoFile);
    await expect(page.locator(".nearby-missing .report-photo-status")).toContainText("tag.png");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0].photo.contentType).toMatch(/^image\//);
    expect(sent[0].photo.dataUrl).toMatch(/^data:image\/[a-z]+;base64,/);
  });

  test("a Tree report with a photo sends the photo with the new-tree request", async ({ page }) => {
    await captureReports(page);
    const community = [];
    await page.route("**/api/community/report", async (route) => {
      community.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await setup(page);
    await toggle(page).click();
    await tagField(page).fill("T-90018");
    await page.getByLabel(/Photo \(optional\)/).setInputFiles(photoFile);
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    await expect.poll(() => community.length).toBe(1);
    expect(community[0]).toMatchObject({ status: "NEW_TREE", tagNumber: "T-90018" });
    expect(community[0].photo.dataUrl).toMatch(/^data:image\/[a-z]+;base64,/);
  });

  test("a Place report without a photo sends no photo", async ({ page }) => {
    const sent = await captureReports(page);
    await setup(page);
    await toggle(page).click();
    await pickPlace(page);
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    await expect.poll(() => sent.length).toBe(1);
    expect("photo" in sent[0] && sent[0].photo != null).toBe(false);
  });

  test("a photo that is not an image is refused with the usual message and nothing is sent", async ({ page }) => {
    const sent = await captureReports(page);
    await setup(page);
    await toggle(page).click();
    await pickPlace(page);
    await page.locator(".nearby-missing .report-photo-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText("Please choose an image file.");
    expect(sent).toHaveLength(0);
  });

  test("a Tree report with a tag and an accurate fix files one new tree with the tag and the fix", async ({ page }) => {
    const sent = await captureReports(page);
    const community = [];
    await page.route("**/api/community/report", async (route) => {
      community.push(route.request().postDataJSON());
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await setup(page);
    await toggle(page).click();
    await tagField(page).fill("T-90017");
    await page.locator(".nearby-missing .report-textarea").fill("Oak by the gate");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    await expect.poll(() => community.length).toBe(1);
    expect(community[0]).toMatchObject({ kind: "tree", status: "NEW_TREE", tagNumber: "T-90017", accuracy: 10, note: "Oak by the gate" });
    expect(community[0].targetLat).toBeCloseTo(51.665123, 5);
    expect(community[0].targetLon).toBeCloseTo(0.045123, 5);
    await waitForFrames(page, 20);
    expect(community).toHaveLength(1);
    expect(sent).toHaveLength(0);
    await expect(page.getByRole("button", { name: "Send report" })).toBeDisabled();
  });

  test("a Tree report without an accurate fix sends nothing and says what to do", async ({ page, context }) => {
    const sent = await captureReports(page);
    const community = [];
    await page.route("**/api/community/report", (route) => { community.push(1); route.fulfill({ status: 200, body: "{}" }); });
    await context.setGeolocation({ latitude: 51.665, longitude: 0.045, accuracy: 300 });
    await setup(page);
    await toggle(page).click();
    await tagField(page).fill("T-90017");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/accurate location/i);
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/Step into the open/);
    await waitForFrames(page, 20);
    expect(sent).toHaveLength(0);
    expect(community).toHaveLength(0);
  });

  test("a Tree tag that is already on the map is refused with the existing message", async ({ page }) => {
    const sent = await captureReports(page);
    const community = [];
    await page.route("**/api/community/report", (route) => { community.push(1); route.fulfill({ status: 200, body: "{}" }); });
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    const known = await page.evaluate(() => String((state.trees.find((t) => t.tagNumber != null && /^[1-9]\d*$/.test(String(t.tagNumber).trim())) || {}).tagNumber));
    await toggle(page).click();
    await tagField(page).fill(known);
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator("#nearbyMissingTagError")).toContainText("already on the map");
    await waitForFrames(page, 20);
    expect(sent).toHaveLength(0);
    expect(community).toHaveLength(0);
  });

  test("a Tree tag typed with the printed leading zero is refused as already on the map", async ({ page }) => {
    const sent = await captureReports(page);
    const community = [];
    await page.route("**/api/community/report", (route) => { community.push(1); route.fulfill({ status: 200, body: "{}" }); });
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    const known = await page.evaluate(() => String((state.trees.find((t) => t.tagNumber != null && /^[1-9]\d*$/.test(String(t.tagNumber).trim())) || {}).tagNumber));
    await toggle(page).click();
    await tagField(page).fill(`0${known}`);
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator("#nearbyMissingTagError")).toContainText("already on the map");
    await waitForFrames(page, 20);
    expect(sent).toHaveLength(0);
    expect(community).toHaveLength(0);
  });

  test("the report names the active category filter", async ({ page }) => {
    const sent = await captureReports(page);
    await setup(page);
    await expect(page.locator("#inspectorBody .filter-rail")).toBeVisible();
    const pressed = await page.locator("#inspectorBody .rail-ico.is-on").first().getAttribute("aria-label");
    await toggle(page).click();
    await page.getByRole("radio", { name: "Something else" }).check();
    await page.locator(".nearby-missing .report-textarea").fill("A gate post");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    expect(sent[0].locationContext.type).toBe("nearby");
    expect(sent[0].locationContext.name).not.toBe("all");
    expect(pressed.length).toBeGreaterThan(0);
  });

  test("without a usable fix nothing is sent and the form says why", async ({ page, context }) => {
    const sent = await captureReports(page);
    await context.clearPermissions();
    await setup(page);
    await toggle(page).click();
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/accurate location/);
    expect(sent).toHaveLength(0);
  });

  test("Cancel returns to the control", async ({ page }) => {
    await setup(page);
    await toggle(page).click();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(toggle(page)).toBeFocused();
  });

  test("the footer control is a comfortable touch target", async ({ page }) => {
    await setup(page);
    // A dataset arriving after setup() rebuilds the Nearby list and its footer, so wait until no late refresh is
    // pending and the control is on screen before reading its box.
    await waitForNearbyListStable(page);
    await expect(toggle(page)).toBeVisible();
    await waitForNearbyListStable(page);
    const box = await toggle(page).boundingBox();
    expect(box && box.height).toBeGreaterThanOrEqual(44);
  });

  test("an open form keeps its text, choice and focus when a rail tap changes the list", async ({ page }) => {
    await setup(page, "/nearby?filters=false");
    await expect(page.locator("#inspectorBody .filter-rail")).toBeVisible();
    await toggle(page).click();
    await page.getByRole("radio", { name: "Something else" }).check();
    const details = page.locator(".nearby-missing .report-textarea");
    await details.fill("A bench with a plaque");
    await details.focus();

    // The panel sits over the list, so a real tap cannot reach the rail; drive the list change directly.
    await page.locator("#inspectorBody [data-rail-key='food']").dispatchEvent("click");
    await page.locator("#inspectorBody [data-rail-sub='pubs']").dispatchEvent("click");
    await expect(page.locator("#inspectorBody [data-rail-sub='pubs']")).toHaveAttribute("aria-pressed", "true");

    await expect(details).toHaveValue("A bench with a plaque");
    await expect(page.getByRole("radio", { name: "Something else" })).toBeChecked();
    await expect(page.getByRole("button", { name: "Send report" })).toBeVisible();
    await expect(page.locator(".nearby-missing")).toHaveCount(1);
  });

  test("an open form survives a location update that reorders the list", async ({ page, context }) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await toggle(page).click();
    const details = page.locator(".nearby-missing .report-textarea");
    await details.fill("Old gate post");
    await details.focus();
    const before = await page.locator("#inspectorBody .nearest-list").first().innerText();

    await context.setGeolocation({ latitude: 51.6712, longitude: 0.0302, accuracy: 10 });
    await expect.poll(async () => page.locator("#inspectorBody .nearest-list").first().innerText(), { timeout: 15000 }).not.toBe(before);

    await expect(details).toHaveValue("Old gate post");
    await expect(details).toBeFocused();
    await expect(page.locator(".nearby-missing")).toHaveCount(1);
  });

  test("the form is a panel of its own and does not jump when a location update reorders the list", async ({ page, context }) => {
    await setup(page);
    await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
    await toggle(page).click();
    const details = page.locator(".nearby-missing .report-textarea");
    await expect(details).toBeVisible();
    // The list does not render the form at all, so nothing it does can move it.
    await expect(page.locator("#inspectorBody .report-form")).toHaveCount(0);
    await details.fill("Old gate post");
    await details.focus();
    await page.evaluate(() => Promise.all(document.querySelector(".nearby-missing-overlay").getAnimations().map((a) => a.finished)));
    const before = await page.locator("#inspectorBody .nearest-list").first().innerText();
    const boxBefore = await details.boundingBox();

    await context.setGeolocation({ latitude: 51.6712, longitude: 0.0302, accuracy: 10 });
    await expect.poll(async () => page.locator("#inspectorBody .nearest-list").first().innerText(), { timeout: 15000 }).not.toBe(before);

    await expect(details).toHaveValue("Old gate post");
    await expect(details).toBeFocused();
    const boxAfter = await details.boundingBox();
    expect(boxAfter).toEqual(boxBefore);
  });

  for (const width of [320, 390, 414]) {
    test(`the report fills the whole screen at ${width}px and hides the Nearby view behind it`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await setup(page);
      await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
      await toggle(page).click();
      const modal = page.getByRole("dialog", { name: /missing/i });
      await expect(modal).toBeVisible();
      await expect(modal.getByRole("heading", { name: "Report missing" })).toBeVisible();
      await expect.poll(() => modal.boundingBox()).toEqual({ x: 0, y: 0, width, height: 700 });
      // Whatever is at the centre and corners of the screen belongs to the modal, not the list or the map.
      const covered = await page.evaluate(() => [[2, 2], [innerWidth / 2, innerHeight / 2], [innerWidth - 2, innerHeight - 2], [innerWidth / 2, innerHeight - 2]]
        .every(([x, y]) => !!document.elementFromPoint(x, y)?.closest(".nearby-missing-overlay")));
      expect(covered).toBe(true);
      const closeBox = await modal.getByRole("button", { name: "Close" }).boundingBox();
      expect(closeBox && closeBox.height).toBeGreaterThanOrEqual(44);
      expect(closeBox && closeBox.width).toBeGreaterThanOrEqual(44);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
  }

  test("the header Close button returns to the Nearby view with focus on the footer control", async ({ page }) => {
    await setup(page);
    await toggle(page).click();
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(toggle(page)).toBeFocused();
  });

  test("Escape closes the full-screen report and returns focus to the footer control", { tag: "@desktop" }, async ({ page }) => {
    await setup(page);
    await toggle(page).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(toggle(page)).toBeFocused();
  });

  /** Redraws the Nearby list now, the way a location fix or late data does, and says whether the footer control was replaced. */
  const rebuildList = (page) => page.evaluate(() => {
    const before = document.querySelector("#inspectorBody [data-action='nearby-missing']");
    _overviewListKey = undefined;
    selectOverview();
    const now = document.querySelector("#inspectorBody [data-action='nearby-missing']");
    return Boolean(before && now) && before !== now && !before.isConnected;
  });
  const closeReport = async (page) => {
    await setup(page);
    await waitForNearbyListStable(page);
    await toggle(page).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(toggle(page)).toBeFocused();
  };
  /** Lets real time pass after the close, with the reader doing nothing. */
  const idle = async (page, ms) => {
    const from = await page.evaluate(() => performance.now());
    await page.waitForFunction(([start, wait]) => performance.now() - start > wait, [from, ms]);
  };

  for (const [when, ms] of [["straight away", 0], ["well over a second later", 1500]]) {
    test(`after the report closes, a list rebuild ${when} keeps focus on the footer control and the list where it was`, async ({ page }) => {
      await closeReport(page);
      await idle(page, ms);
      const scrollTop = () => page.evaluate(() => document.querySelector(".inspector-scroll").scrollTop);
      const at = await scrollTop();
      for (let i = 0; i < 2; i += 1) {
        expect(await rebuildList(page), "the rebuild replaced the control").toBe(true);
        await expect(toggle(page)).toBeFocused();
      }
      expect(await scrollTop(), "giving focus back does not scroll the list").toBe(at);
    });
  }

  test("after the report closes, a location fix that rebuilds the list later keeps focus on the footer control", async ({ page, context }) => {
    await closeReport(page);
    await idle(page, 1500);
    const list = page.locator("#inspectorBody .nearest-list").first();
    const before = await list.innerText();
    await context.setGeolocation({ latitude: 51.6712, longitude: 0.0302, accuracy: 10 });
    await expect.poll(() => list.innerText()).not.toBe(before);
    await expect(toggle(page)).toBeFocused();
  });

  test("after the report closes, a list rebuild never takes focus back from where the reader has put it", async ({ page }) => {
    await closeReport(page);
    // Off every control (a tap on plain text), straight after the close.
    await toggle(page).evaluate((el) => el.blur());
    expect(await rebuildList(page)).toBe(true);
    await waitForFrames(page, 3);
    await expect(toggle(page)).not.toBeFocused();
    // Onto another control.
    await page.locator("#settingsToggle").focus();
    expect(await rebuildList(page)).toBe(true);
    await waitForFrames(page, 3);
    await expect(page.locator("#settingsToggle")).toBeFocused();
  });

  test("the report animates in and out with transform and opacity, then leaves the page", async ({ page }) => {
    // The slide is transform keyframes only with motion on; reduced motion swaps in opacity-only ones.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await setup(page);
    await expect(toggle(page)).toBeVisible();
    const entry = await page.evaluate(() => {
      document.querySelector("[data-action='nearby-missing']").click();
      const overlay = document.querySelector(".nearby-missing-overlay");
      const props = (overlay ? overlay.getAnimations() : []).flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k)));
      return { count: props.length, transform: props.includes("transform"), opacity: props.includes("opacity"), layout: props.some((p) => /^(top|left|width|height|margin|padding)/.test(p)) };
    });
    expect(entry.transform).toBe(true);
    expect(entry.opacity).toBe(true);
    expect(entry.layout).toBe(false);
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("radio", { name: "Tree" })).toBeFocused();
    const exit = await page.evaluate(async () => {
      await Promise.all(document.querySelector(".nearby-missing-overlay").getAnimations().map((a) => a.finished.catch(() => {})));
      document.querySelector(".nearby-missing-close").click();
      const overlay = document.querySelector(".nearby-missing-overlay");
      return { stillThere: !!overlay, animating: !!overlay && overlay.getAnimations().length > 0, pointer: overlay ? getComputedStyle(overlay).pointerEvents : "gone" };
    });
    expect(exit.stillThere).toBe(true);
    expect(exit.animating).toBe(true);
    expect(exit.pointer).toBe("none");
    await expect(dialog).toHaveCount(0);
    await expect(toggle(page)).toBeFocused();
    await expect(page.locator("body")).not.toHaveClass(/nearby-missing-open/);
  });

  test("reduced motion: the report opens and closes without a transform animation", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await setup(page);
    await expect(toggle(page)).toBeVisible();
    const props = await page.evaluate(() => {
      document.querySelector("[data-action='nearby-missing']").click();
      return document.querySelector(".nearby-missing-overlay").getAnimations().flatMap((a) => a.effect.getKeyframes().flatMap((k) => Object.keys(k)));
    });
    expect(props).not.toContain("transform");
    await expect(page.getByRole("dialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(toggle(page)).toBeFocused();
  });

  for (const width of [320, 390, 414]) {
    test(`the report stays inside a ${width}px wide viewport with no sideways scroll`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await setup(page);
      await toggle(page).click();
      const dialog = page.getByRole("dialog");
      await expect(dialog.getByRole("button", { name: "Send report" })).toBeVisible();
      await expect.poll(() => dialog.evaluate((el) => {
        const body = el.querySelector(".nearby-missing");
        const r = el.getBoundingClientRect();
        const inside = Array.from(el.querySelectorAll("input, textarea, button")).every((c) => {
          const b = c.getBoundingClientRect();
          return !b.width || (b.left >= 0 && b.right <= window.innerWidth + 0.5);
        });
        return r.left === 0 && Math.round(r.width) === window.innerWidth && body.scrollWidth <= body.clientWidth && inside;
      })).toBe(true);
    });
  }

  test("page scroll is locked while the report is open and restored after closing", async ({ page }) => {
    await setup(page);
    const overflow = () => page.evaluate(() => getComputedStyle(document.documentElement).overflow + "/" + getComputedStyle(document.body).overflow);
    const before = await overflow();
    expect(before).not.toBe("hidden/hidden");
    await toggle(page).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    expect(await overflow()).toBe("hidden/hidden");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await overflow()).toBe(before);
  });

  test("a second press after a successful send files nothing more and Cancel reads Close", async ({ page }) => {
    const sent = await captureReports(page);
    await setup(page);
    await toggle(page).click();
    await pickPlace(page);
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    await expect(page.getByRole("button", { name: "Send report" })).toBeDisabled();
    await page.getByRole("button", { name: "Send report" }).click({ force: true });
    await waitForFrames(page, 20);
    await expect.poll(() => sent.length).toBe(1);
    await expect(page.getByRole("button", { name: "Close" })).toBeVisible();
  });

  test("Tab and Shift+Tab stay inside the report after a send, when Send is disabled and Cancel is hidden", async ({ page }) => {
    await captureReports(page);
    await setup(page);
    await toggle(page).click();
    await pickPlace(page);
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    await expect(page.getByRole("button", { name: "Send report" })).toBeDisabled();
    const where = () => page.evaluate(() => {
      const a = document.activeElement;
      const r = a && a.getBoundingClientRect();
      return { inside: !!(a && a.closest(".nearby-missing-overlay")), visible: !!(a && r.width > 0 && r.height > 0 && !a.closest("[hidden]")) };
    });
    await page.locator(".nearby-missing .report-textarea").focus();
    await page.keyboard.press("Tab");
    expect(await where()).toEqual({ inside: true, visible: true });
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).first().focus();
    await page.keyboard.press("Shift+Tab");
    expect(await where()).toEqual({ inside: true, visible: true });
    await expect(page.getByRole("dialog").getByRole("button", { name: "Close" }).first()).not.toBeFocused();
  });

  test("a walker can close the form after a send and report a second missing item", async ({ page }) => {
    const sent = await captureReports(page);
    await setup(page);
    await toggle(page).click();
    await pickPlace(page);
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    await expect.poll(() => sent.length).toBe(1);

    await page.getByRole("button", { name: "Close" }).click();
    await toggle(page).click();
    await page.getByRole("radio", { name: "Something else" }).check();
    await page.locator(".nearby-missing .report-textarea").fill("A second thing, an old gate post");
    await expect(page.getByRole("button", { name: "Send report" })).toBeEnabled();
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[1].details).toContain("old gate post");
    expect(sent[1].requestId).toBeTruthy();
    expect(sent[1].requestId).not.toBe(sent[0].requestId);
  });

  test("the location line follows the fix while the form is open", async ({ page, context }) => {
    await context.setGeolocation({ latitude: 51.665, longitude: 0.045, accuracy: 300 });
    await setup(page);
    await toggle(page).click();
    const line = page.locator(".nearby-missing-location");
    await expect(line).toContainText(/only accurate to/);
    await context.setGeolocation({ latitude: 51.6655, longitude: 0.0457, accuracy: 6 });
    await expect(line).toContainText(/accurate to about 6m/, { timeout: 15000 });
  });

  test("an empty Something else report focuses the details and marks them invalid", async ({ page }) => {
    await setup(page);
    await toggle(page).click();
    await page.getByRole("radio", { name: "Something else" }).check();
    await page.getByRole("button", { name: "Send report" }).click();
    const details = page.locator(".nearby-missing .report-textarea");
    await expect(details).toBeFocused();
    await expect(details).toHaveAttribute("aria-invalid", "true");
    const describedBy = await details.getAttribute("aria-describedby");
    await expect(page.locator(`#${describedBy}`)).toContainText(/say what is missing/i);
  });

  test("the correction button's disabled hint is never dimmed below readable contrast", async ({ page }) => {
    await setup(page);
    const result = await page.evaluate(() => {
      const host = document.createElement("div");
      host.style.background = "#fff";
      host.innerHTML = '<button class="community-chip community-correct" type="button" aria-disabled="true"><span class="community-chip-icon"></span><span class="community-chip-label"><strong>I\'m standing next to this tree</strong><small>Turn on location, then stand next to the tree</small></span></button>';
      document.body.appendChild(host);
      const button = host.querySelector("button");
      const small = host.querySelector("small");
      const lum = (rgb) => {
        const [r, g, b] = rgb.match(/[\d.]+/g).slice(0, 3).map(Number).map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const fg = lum(getComputedStyle(small).color);
      // The button sits on the host's white; where it paints no fill of its own, the host's background is what the hint is read against.
      const fill = getComputedStyle(button).backgroundColor;
      const clear = (() => { const probe = document.createElement("span"); probe.style.color = "transparent"; host.appendChild(probe); const c = getComputedStyle(probe).color; probe.remove(); return c; })();
      const bg = lum(fill === clear ? getComputedStyle(host).backgroundColor : fill);
      const opacity = Number(getComputedStyle(button).opacity);
      const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      host.remove();
      return { opacity, ratio };
    });
    expect(result.opacity).toBe(1);
    expect(result.ratio).toBeGreaterThanOrEqual(4.5);
  });
});

// Visual snapshots of the footer control and each state of its form. Baselines are written by CI, never by
// hand. The report endpoint is mocked, the clock is fixed and the fix is a fixed position and accuracy, so
// nothing here depends on the network, the day or the GPS.
const NOW = new Date("2026-06-13T11:00:00Z");

async function settle(page) {
  await waitForUiToSettle(page);
  await settleMapIconsAndDraw(page);
}

async function openNearbyList(page, { located = true } = {}) {
  await page.clock.setFixedTime(NOW);
  await setup(page);
  // Without a fix there is no walking-distance list yet, only the footer control to wait on.
  if (located) await expect(page.locator("#inspectorBody .nearest-item").first()).toBeVisible();
  else await expect(toggle(page)).toBeVisible();
  // Late dataset arrivals rebuild the list (and the footer toggle); wait for that to finish before touching it.
  await waitForNearbyListStable(page);
}

test.describe("Nearby missing snapshots", () => {
  test.use({ geolocation: HERE, permissions: ["geolocation"] });

  test("snapshot: nearby list footer, something missing", async ({ page }) => {
    await captureReports(page);
    await openNearbyList(page);
    // Let the list finish re-rendering (hydration, ordering) before scrolling: the toggle is rebuilt with it.
    await settle(page);
    await toggle(page).scrollIntoViewIfNeeded();
    await expect(toggle(page)).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-missing-footer.png", { fullPage: false });
  });

  for (const [kind, name] of [["Place", "place"], ["Something else", "other"]]) {
    test(`snapshot: nearby missing form, ${name}`, async ({ page }) => {
      await captureReports(page);
      await openNearbyList(page);
      await toggle(page).click();
      await page.getByRole("radio", { name: kind }).check();
      await expect(page.locator(".nearby-missing-location")).toContainText(/accurate to about 10m/);
      await settle(page);
      await expect(page).toHaveScreenshot(`nearby-missing-form-${name}.png`, { fullPage: false });
    });
  }

  test("snapshot: nearby missing place, name not given", async ({ page }) => {
    await captureReports(page);
    await openNearbyList(page);
    await toggle(page).click();
    await page.getByRole("radio", { name: "Place" }).check();
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator("#nearbyMissingNameError")).toContainText("place's name");
    await expect(page.locator("#nearbyMissingNameError")).toBeInViewport();
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-missing-place-no-name.png", { fullPage: false });
  });

  test("snapshot: nearby missing place, type not chosen", async ({ page }) => {
    await captureReports(page);
    await openNearbyList(page);
    await toggle(page).click();
    await page.getByRole("radio", { name: "Place" }).check();
    await page.getByLabel("Name").fill("Test Cafe");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator("#nearbyMissingTypeError")).toContainText("type of place");
    await expect(page.locator("#nearbyMissingTypeError")).toBeInViewport();
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-missing-place-no-type.png", { fullPage: false });
  });

  test("snapshot: nearby missing place, sent for review", async ({ page }) => {
    await captureReports(page);
    await page.route("**/api/community/report", (route) => route.fulfill({ status: 200, contentType: "application/json", body: "{}" }));
    await openNearbyList(page);
    await toggle(page).click();
    await pickPlace(page);
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText("sent for review");
    await page.locator(".nearby-missing .report-status").scrollIntoViewIfNeeded();
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-missing-place-sent.png", { fullPage: false });
  });

  test("snapshot: nearby missing form, accurate location", async ({ page }) => {
    await captureReports(page);
    await openNearbyList(page);
    await toggle(page).click();
    await expect(page.locator(".nearby-missing-location")).toContainText(/accurate to about 10m/);
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-missing-form-accurate.png", { fullPage: false });
  });

  test("snapshot: nearby missing form, no location", async ({ page, context }) => {
    await captureReports(page);
    await context.clearPermissions();
    await openNearbyList(page, { located: false });
    await toggle(page).click();
    await expect(page.locator(".nearby-missing-location")).toContainText("Turn on location and stand where it is missing");
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-missing-form-no-location.png", { fullPage: false });
  });

  test("snapshot: nearby missing place, at the place ticked with no location", async ({ page, context }) => {
    await captureReports(page);
    await context.clearPermissions();
    await openNearbyList(page, { located: false });
    await toggle(page).click();
    await page.getByRole("radio", { name: "Place" }).check();
    await expect(page.getByRole("checkbox", { name: HERE_BOX })).toBeChecked();
    await expect(page.locator(".nearby-missing-location")).toContainText("Not there? Untick");
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-missing-place-here-no-location.png", { fullPage: false });
  });

  test("snapshot: nearby missing form, details required", async ({ page }) => {
    await captureReports(page);
    await openNearbyList(page);
    await toggle(page).click();
    await page.getByRole("radio", { name: "Something else" }).check();
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator("#nearbyMissingDetailsError")).toContainText("Please say what is missing.");
    await expect(page.locator(".nearby-missing .report-textarea")).toHaveAttribute("aria-invalid", "true");
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-missing-form-details-required.png", { fullPage: false });
  });

  test("snapshot: nearby missing form, sending", async ({ page }) => {
    /** @type {() => void} */
    let release = () => {};
    const held = new Promise((resolve) => { release = () => resolve(undefined); });
    await page.route("**/.netlify/functions/report-missing-data", async (route) => {
      await held;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true }) });
    });
    await openNearbyList(page);
    await toggle(page).click();
    await page.getByRole("radio", { name: "Something else" }).check();
    await page.locator(".nearby-missing .report-textarea").fill("A gate post");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText("Sending report");
    await expect(page.getByRole("button", { name: "Send report" })).toBeDisabled();
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-missing-form-sending.png", { fullPage: false });
    release();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
  });

  test("snapshot: nearby missing form, report sent", async ({ page }) => {
    await captureReports(page);
    await openNearbyList(page);
    await toggle(page).click();
    await page.getByRole("radio", { name: "Something else" }).check();
    await page.locator(".nearby-missing .report-textarea").fill("A gate post");
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/review/i);
    await expect(page.getByRole("button", { name: "Close" })).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-missing-form-sent.png", { fullPage: false });
  });

  test("snapshot: nearby missing form, offline queued", async ({ page, context }) => {
    await captureReports(page);
    await openNearbyList(page);
    await context.setOffline(true);
    await page.waitForFunction(() => navigator.onLine === false);
    await toggle(page).click();
    await expect(page.locator(".nearby-missing .report-offline-note")).toBeVisible();
    await pickPlace(page);
    await page.getByRole("button", { name: "Send report" }).click();
    await expect(page.locator(".nearby-missing .report-status")).toContainText(/saved|queued|back online/i);
    await expect(page.getByRole("button", { name: "Close" })).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot("nearby-missing-form-offline-queued.png", { fullPage: false });
  });
});

const HERE_BOX = "I'm at this place now";
const send = (page) => page.getByRole("button", { name: "Send report" }).click();
const footStatus = (page) => page.locator(".nearby-missing .report-status");
const openFrom = async (page, from) => {
  if (from === "feedback") {
    await setup(page, "/feedback");
    await page.getByRole("button", { name: "Something missing from the map?" }).click();
  } else {
    await setup(page);
    await toggle(page).click();
  }
};

// The message sits under its field, is on screen, is tied to the field and the field takes the error border.
async function expectFieldError(page, field, text) {
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  const id = await field.getAttribute("aria-describedby");
  const message = page.locator(`#${id}`);
  await expect(message).toContainText(text);
  await expect(message).toBeInViewport({ ratio: 1 });
  const [fieldBox, messageBox] = [await field.boundingBox(), await message.boundingBox()];
  expect(messageBox.y - (fieldBox.y + fieldBox.height)).toBeGreaterThanOrEqual(0);
  expect(messageBox.y - (fieldBox.y + fieldBox.height)).toBeLessThan(24);
  const wanted = await field.evaluate((el) => {
    const probe = document.createElement("i");
    probe.style.color = "var(--status-error)";
    el.parentElement.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });
  await expect(field).toHaveCSS("border-top-color", wanted);
  await expect(footStatus(page)).toHaveText("");
}

test.describe("Missing report: field messages sit under the field", () => {
  test.use({ geolocation: HERE, permissions: ["geolocation"] });

  test("an empty tag, name, type and details each show their message under the field, on screen", async ({ page }) => {
    await openFrom(page, "nearby");
    await send(page);
    await expectFieldError(page, tagField(page), "A tag number is needed");
    await page.getByRole("radio", { name: "Place" }).check();
    await send(page);
    await expectFieldError(page, page.getByLabel("Name"), "place's name");
    await page.getByLabel("Name").fill("Test Cafe");
    await send(page);
    await expectFieldError(page, page.getByLabel("Type of place"), "choose the type of place");
    await page.getByRole("radio", { name: "Something else" }).check();
    await send(page);
    await expectFieldError(page, page.locator(".nearby-missing .report-textarea"), "say what is missing");
  });

  test("a field message goes when the field is edited or the kind changes", async ({ page }) => {
    await openFrom(page, "nearby");
    await send(page);
    await expect(page.getByText("A tag number is needed")).toBeVisible();
    await tagField(page).fill("1");
    await expect(page.getByText("A tag number is needed")).toBeHidden();
    await expect(tagField(page)).not.toHaveAttribute("aria-invalid", "true");
    await tagField(page).fill("");
    await send(page);
    await page.getByRole("radio", { name: "Something else" }).check();
    await send(page);
    await expect(page.getByText("Please say what is missing.")).toBeVisible();
    await page.getByRole("radio", { name: "Tree" }).check();
    await expect(page.getByText("A tag number is needed")).toBeHidden();
    await expect(tagField(page)).not.toHaveAttribute("aria-invalid", "true");
    await page.getByRole("radio", { name: "Something else" }).check();
    await expect(page.getByText("Please say what is missing.")).toBeHidden();
  });

  test("the location failure goes once the fix is good", async ({ page, context }) => {
    await context.setGeolocation({ latitude: 51.665, longitude: 0.045, accuracy: 300 });
    await openFrom(page, "nearby");
    await tagField(page).fill("T-90017");
    await send(page);
    await expect(footStatus(page)).toContainText("We need a close, accurate location");
    await context.setGeolocation({ latitude: 51.6655, longitude: 0.0457, accuracy: 6 });
    await expect(footStatus(page)).toHaveText("", { timeout: 15000 });
  });

  test("the location line is announced when it turns good or waiting, not as the accuracy changes", async ({ page, context }) => {
    await openFrom(page, "nearby");
    const line = page.locator(".nearby-missing-location");
    const announce = page.locator(".nearby-missing-announce");
    await expect(line).not.toHaveAttribute("aria-live", /./);
    await expect(announce).toHaveAttribute("aria-live", "polite");
    await expect(announce).toHaveText("");
    await context.setGeolocation({ latitude: 51.6655, longitude: 0.0457, accuracy: 6 });
    await expect(line).toContainText("about 6m", { timeout: 15000 });
    await expect(announce).toHaveText("");
    await context.setGeolocation({ latitude: 51.6655, longitude: 0.0457, accuracy: 300 });
    await expect(announce).toContainText("only accurate to 300m", { timeout: 15000 });
    await context.setGeolocation({ latitude: 51.6655, longitude: 0.0457, accuracy: 8 });
    await expect(announce).toContainText(/accurate to about \d+m/, { timeout: 15000 });
  });

  test("with the box unticked, screen readers hear the new line once and nothing about the location after that", async ({ page, context }) => {
    await openFrom(page, "nearby");
    await page.getByRole("radio", { name: "Place" }).check();
    const announce = page.locator(".nearby-missing-announce");
    const here = page.getByRole("checkbox", { name: HERE_BOX });
    await here.uncheck();
    const away = "Tell us where it is in the details. We won't send your position.";
    await expect(page.locator(".nearby-missing-where")).toHaveText(away);
    await expect(announce).toHaveText(away);
    await announce.evaluate((el) => {
      window.__heard = [];
      new MutationObserver(() => window.__heard.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
    });
    const line = page.locator(".nearby-missing-location");
    await context.setGeolocation({ latitude: 51.6655, longitude: 0.0457, accuracy: 300 });
    await expect(line).toContainText("only accurate to 300m", { timeout: 15000 });
    expect(await page.evaluate(() => window.__heard)).toEqual([]);
    await here.check();
    await expect(announce).toContainText("only accurate to 300m");
    expect(await page.evaluate(() => window.__heard)).toHaveLength(1);
  });

  test("the public notice names a map position only when one is sent", async ({ page }) => {
    await openFrom(page, "nearby");
    const notice = page.locator(".nearby-missing .community-public-notice");
    await page.getByRole("radio", { name: "Place" }).check();
    await expect(notice).toContainText("a map position");
    await page.getByRole("checkbox", { name: HERE_BOX }).uncheck();
    await expect(notice).toContainText("any photo, the app version");
    await expect(notice).not.toContainText("map position");
    await page.getByRole("radio", { name: "Something else" }).check();
    await expect(notice).toContainText("a map position");
  });
});

test.describe("Missing place: am I at it?", () => {
  test.use({ geolocation: HERE, permissions: ["geolocation"] });

  test("from Nearby the box starts ticked; unticked, it goes for review with no position and no coins, and Details is needed", async ({ page }) => {
    const sent = await captureReports(page);
    const ledger = [];
    await page.route("**/api/community/report", (route) => { ledger.push(1); route.fulfill({ status: 200, body: "{}" }); });
    await openFrom(page, "nearby");
    await pickPlace(page);
    const here = page.getByRole("checkbox", { name: HERE_BOX });
    await expect(here).toBeChecked();
    await here.uncheck();
    await expect(page.locator(".nearby-missing-location")).toBeHidden();
    await expect(page.locator(".nearby-missing-where")).toContainText("Tell us where it is");
    await expect(page.locator(".nearby-missing-details-hint")).toHaveText("(needed)");
    await send(page);
    await expectFieldError(page, page.locator(".nearby-missing .report-textarea"), "say where it is");
    expect(sent).toHaveLength(0);
    await page.locator(".nearby-missing .report-textarea").fill("Behind the church");
    await send(page);
    await expect(footStatus(page)).toContainText(/review/i);
    expect(sent).toHaveLength(1);
    expect(sent[0].reportType).toBe("missing-from-nearby");
    expect("location" in sent[0]).toBe(false);
    expect(sent[0].details).toContain("Behind the church");
    await waitForFrames(page, 20);
    expect(ledger).toHaveLength(0);
  });

  test("a report that carries no position does not send one inside the page address either", async ({ page }) => {
    const sent = await captureReports(page);
    await setup(page, "/nearby#near=51.66500,0.04500");
    await toggle(page).click();
    await pickPlace(page);
    await page.getByRole("checkbox", { name: HERE_BOX }).uncheck();
    await page.locator(".nearby-missing .report-textarea").fill("Behind the church");
    await send(page);
    await expect.poll(() => sent.length).toBe(1);
    expect("location" in sent[0]).toBe(false);
    expect(sent[0].pageUrl).not.toMatch(/[?#]|51\.665/);
  });

  test("ticked with no good fix it is refused and says how to send it anyway", async ({ page, context }) => {
    const sent = await captureReports(page);
    await context.setGeolocation({ latitude: 51.665, longitude: 0.045, accuracy: 300 });
    await openFrom(page, "nearby");
    await pickPlace(page);
    await expect(page.getByRole("checkbox", { name: HERE_BOX })).toBeChecked();
    await send(page);
    await expect(footStatus(page)).toContainText("Not there? Untick");
    expect(sent).toHaveLength(0);
    await page.getByRole("checkbox", { name: HERE_BOX }).uncheck();
    await expect(footStatus(page)).toHaveText("");
    await page.locator(".nearby-missing .report-textarea").fill("By the pond");
    await send(page);
    await expect.poll(() => sent.length).toBe(1);
    expect("location" in sent[0]).toBe(false);
  });

  test("from Feedback the box starts unticked and ticking it files the place where the walker stands", async ({ page }) => {
    const sent = await captureReports(page);
    await openFrom(page, "feedback");
    await pickPlace(page);
    const here = page.getByRole("checkbox", { name: HERE_BOX });
    await expect(here).not.toBeChecked();
    await here.check();
    await expect(page.locator(".nearby-missing-location")).toContainText("We'll mark the place where you're standing");
    await send(page);
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0].placeCheck).toMatchObject({ status: "NEW_PLACE" });
  });
});

test.describe("Missing report from Feedback with location off", () => {
  test("a place and something else are sent for review with no position, and Details is needed", async ({ page }) => {
    const sent = await captureReports(page);
    await openFrom(page, "feedback");
    for (const [kind, message] of [["Place", "say where it is"], ["Something else", "say what is missing"]]) {
      await page.getByRole("radio", { name: kind }).check();
      if (kind === "Place") {
        await page.getByLabel("Name").fill("Test Cafe");
        await page.getByLabel("Type of place").selectOption("Café");
      }
      await expect(page.locator(".nearby-missing-details-hint")).toHaveText("(needed)");
      await send(page);
      await expectFieldError(page, page.locator(".nearby-missing .report-textarea"), message);
    }
    await page.locator(".nearby-missing .report-textarea").fill("An old gate post by the car park");
    await send(page);
    await expect(footStatus(page)).toContainText(/review/i);
    expect(sent).toHaveLength(1);
    expect("location" in sent[0]).toBe(false);
    expect(sent[0].locationContext.type).toBe("feedback");
  });

  test("the public notice names no map position for something that has none to send", async ({ page }) => {
    await openFrom(page, "feedback");
    for (const kind of ["Place", "Something else"]) {
      await page.getByRole("radio", { name: kind }).check();
      const notice = page.locator(".nearby-missing .community-public-notice");
      await expect(notice).toContainText("any photo, the app version");
      await expect(notice).not.toContainText("map position");
    }
  });

  test("a tree still needs the walker at it and says so", async ({ page }) => {
    const sent = await captureReports(page);
    await openFrom(page, "feedback");
    await tagField(page).fill("T-90017");
    await send(page);
    await expect(footStatus(page)).toContainText("Trees need you to be standing at the tree. Choose Place if you're not there.");
    expect(sent).toHaveLength(0);
  });
});
