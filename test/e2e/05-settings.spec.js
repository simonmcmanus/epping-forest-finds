// @ts-check
const { test, expect } = require("@playwright/test");
const { installPhoneMotion, setup, settleMapIconsAndDraw, waitForMapData, waitForNearbyListStable, waitForUiToSettle } = require("./helpers");

// The 3D offer is a phone's: touch screen and a motion sensor once access is granted.
test.beforeEach(async ({ page }) => {
  await installPhoneMotion(page);
});

test.describe("Settings screen", () => {
  test.beforeEach(async ({ page }) => {
    // A beta member who is not signed in: fixed so the access block never depends on the live server.
    await page.route("**/api/features**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: false }) }));
    await setup(page);
    await page.click("#settingsToggle");
    // Wait for the settings panel to render
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
  });

  test("settings button opens the settings screen", async ({ page }) => {
    await expect(page.locator("#settingsToggle")).toHaveClass(/screen-active/);
  });

  test("the Settings header shows the restrained settings glyph", async ({ page }) => {
    const icon = page.locator("#inspectorTitleEmoji svg.header-ui-icon--settings");
    await expect(icon).toBeVisible();
    // Half the 84px sign size used by the town and forest panels.
    await expect.poll(async () => Math.round((await icon.boundingBox())?.height || 0)).toBe(42);
    expect(Math.round((await icon.boundingBox())?.width || 0)).toBe(42);
  });

  test("the sections read Your account, Walking radius, Map setup, Appearance, Reminders, Privacy, About", async ({ page }) => {
    await expect(page.locator("h3.settings-section-title").filter({ visible: true })).toHaveText(
      ["Your account", "Walking radius", "Map setup", "Appearance", "Reminders", "Privacy", "About"]);
  });

  test("a beta member who is not signed in is offered Sign in and no sign-up link", async ({ page }) => {
    const access = page.locator("#settingsAccount");
    await expect(access).toContainText("You have early access to Community");
    await expect(access.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(access.getByRole("link", { name: "Join the waiting list" })).toHaveCount(0);
  });

  test("Settings About links to the story of how the app was built", async ({ page }) => {
    const about = page.locator(".settings-section").filter({ has: page.getByRole("heading", { name: "About", exact: true }) });
    const story = about.getByRole("link", { name: "How Epping Forest Finds was built", exact: true });
    await expect(story).toHaveAttribute("href", "https://simonmcmanus.com/posts/building-epping-forest-finds/");
    await expect(story).toHaveAttribute("target", "_blank");
    await expect(story).toHaveAttribute("rel", "noopener noreferrer");
  });

  test("settings screen shows a walking radius slider", async ({ page }) => {
    await expect(page.locator("#settingsWalkMins")).toHaveAttribute("type", "range");
  });

  // Sets the slider's value directly and fires "input" the way a real drag would, rather than
  // relying on Playwright's fill() (built for text-like inputs, not always reliable on range).
  async function setWalkSlider(page, value) {
    await page.locator("#settingsWalkMins").evaluate((el, v) => {
      el.value = String(v);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);
  }

  test("dragging the walking radius slider updates the live minute label", async ({ page }) => {
    const max = await page.locator("#settingsWalkMins").getAttribute("max");
    await setWalkSlider(page, max);
    await expect(page.locator("#settingsWalkMinsValue")).toHaveText(`${max} min`);
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(Number(max));
  });

  test("moving the walking radius slider to a mid value updates the label, radius and screen-reader text", async ({ page }) => {
    const slider = page.locator("#settingsWalkMins");
    await setWalkSlider(page, "10");
    await expect(page.locator("#settingsWalkMinsValue")).toHaveText("10 min");
    await expect(slider).toHaveAttribute("aria-valuetext", "10 min");
    expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(10);
    await setWalkSlider(page, await slider.getAttribute("min"));
    await expect(page.locator("#settingsWalkMinsValue")).not.toHaveText("10 min");
    await expect(page.locator(".settings-presets, .walk-radius-ticks")).toHaveCount(0);
  });

  test("opening Settings with the radius already at its floor does not show the limit note", async ({ page }) => {
    const min = Number(await page.locator("#settingsWalkMins").getAttribute("min"));
    await page.evaluate((floor) => { state.walkingDistanceMinutes = floor; }, min);
    await page.click("#nearbyToggle");
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsWalkMins")).toHaveValue(String(min));
    await expect(page.locator("#settingsWalkMinsFloorNote")).toBeHidden();
  });

  test("dragging the walking radius slider down to its floor reveals the limit note", async ({ page }) => {
    const slider = page.locator("#settingsWalkMins");
    const min = await slider.getAttribute("min");
    const max = await slider.getAttribute("max");

    await setWalkSlider(page, min);
    await expect(page.locator("#settingsWalkMinsFloorNote")).toBeVisible();

    await setWalkSlider(page, max);
    await expect(page.locator("#settingsWalkMinsFloorNote")).toBeHidden();
  });

  test.describe("3D map", () => {
    test.use({ geolocation: { latitude: 51.6538, longitude: 0.0400, accuracy: 10 }, permissions: ["geolocation"] });

    // Pitch the phone the way the orientation sensor does, then let the smoothing loop paint.
    async function pitchPhone(page, beta) {
      return page.evaluate(async (b) => {
        const event = new Event("deviceorientation");
        event.alpha = null;
        event.beta = b;
        event.gamma = 0;
        window.dispatchEvent(event);
        for (let frame = 0; frame < 18; frame += 1) {
          await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        }
        return state.renderedTiltRotateXDeg;
      }, beta);
    }

    // Lift the phone and watch the painted tilt over about a second (60 frames); the largest value seen.
    const maxTiltWhileLifted = (page, beta) => page.evaluate(async (b) => {
      const event = new Event("deviceorientation");
      event.alpha = null; event.beta = b; event.gamma = 0;
      window.dispatchEvent(event);
      let max = state.renderedTiltRotateXDeg;
      for (let frame = 0; frame < 60; frame += 1) {
        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        max = Math.max(max, state.renderedTiltRotateXDeg);
      }
      return max;
    }, beta);
    const tiltDeg = (page) => page.evaluate(() => state.renderedTiltRotateXDeg);
    const mode3d = (page, value) => page.locator(`input[name="settingsMap3d"][value="${value}"]`);

    test("3D view defaults to Auto, and Auto and Always retain phone-driven 2D perspective", async ({ page }) => {
      await expect(mode3d(page, "auto")).toBeChecked();
      await pitchPhone(page, 55);
      await expect.poll(() => tiltDeg(page), { message: "the default Auto map tilts when lifted" }).toBeGreaterThan(55);
      await mode3d(page, "always").check();
      await expect.poll(() => tiltDeg(page)).toBeGreaterThan(55);
      await mode3d(page, "off").check();
      await expect.poll(() => tiltDeg(page)).toBe(0);
      await mode3d(page, "auto").check();
      await expect.poll(() => tiltDeg(page), { message: "Auto resumes the already held phone angle" }).toBeGreaterThan(55);
      expect(await page.evaluate(() => localStorage.getItem("ff-3d-off-v1"))).toBeNull();
    });

    test("turning 3D view off flattens the map, keeps it flat when the phone is lifted, and is remembered", async ({ page }) => {
      await mode3d(page, "always").check();
      await pitchPhone(page, 55);
      await expect.poll(() => tiltDeg(page), { message: "tilted while Always is chosen" }).toBeGreaterThan(55);
      await mode3d(page, "off").check();
      await expect.poll(() => tiltDeg(page), { message: "the map settles flat" }).toBe(0);
      expect(await maxTiltWhileLifted(page, 70), "lifting the phone no longer tilts the map").toBe(0);
      await page.reload();
      await waitForUiToSettle(page);
      await page.click("#settingsToggle");
      await expect(mode3d(page, "off")).toBeChecked();
      expect(await maxTiltWhileLifted(page, 70), "still flat after a reload").toBe(0);
      await mode3d(page, "always").check();
      await expect.poll(() => tiltDeg(page), { message: "switching it back on tilts the map again" }).toBeGreaterThan(55);
    });

    test("snapshot: settings 3D view off", async ({ page }) => {
      await mode3d(page, "off").check();
      await page.waitForFunction(() => state.renderedTiltRotateXDeg === 0);
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot("settings-3d-view-off.png", {
        fullPage: false,
        mask: [page.locator("#appVersionDisplay")],
      });
    });

    test("with 3D off, the map still turns with the phone so the radar keeps pointing ahead", async ({ page }) => {
      await mode3d(page, "off").check();
      // Rotation the user actually sees: the angle the map was last drawn at, plus the CSS
      // spin applied on top of that bitmap between redraws.
      const paintedRotation = () => page.evaluate(() => {
        const drawn = Number.isFinite(state.renderedNavigationHeading) ? -state.renderedNavigationHeading : 0;
        const css = /rotate\((-?[\d.]+)deg\)/.exec(els.canvas.style.transform || "");
        return normalizeDegrees(drawn + (css ? Number(css[1]) : 0));
      });
      // Back on Nearby with the map idle -- its last draw happened before the first compass
      // reading, as on a phone that has only just been picked up.
      await page.click("#nearbyToggle");
      await waitForUiToSettle(page);
      await page.waitForFunction(() => {
        window.__idleFrames = state.animationFrame ? 0 : (window.__idleFrames || 0) + 1;
        return window.__idleFrames >= 90;
      }, null, { polling: "raf" });
      await page.evaluate(async () => {
        const face = async (alpha) => {
          for (let i = 0; i < 40; i += 1) {
            window.dispatchEvent(new DeviceOrientationEvent("deviceorientationabsolute", {
              alpha, beta: 50, gamma: 0, absolute: true,
            })); // phone held up
            await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
            const expectedHeading = (360 - alpha) % 360;
            if (i >= 5 && Number.isFinite(state.compassHeading)
              && Math.abs(shortestCompassDelta(state.compassHeading, expectedHeading)) < 1) break;
          }
        };
        // The first reading faces north, so heading-up switches on without the camera fit
        // changing -- nothing else asks for a redraw -- and only then does the walker turn.
        await face(0);
        await face(270); // facing east
      });
      expect(await page.evaluate(() => state.map3dEnabled), "full 3D is off").toBe(false);
      expect(await page.evaluate(() => tiltRotateXDeg())).toBeLessThanOrEqual(70);
      await expect.poll(async () => {
        const deg = await paintedRotation();
        return Math.round(Math.abs(((deg - 270) + 540) % 360 - 180)); // distance from -90 (=270)
      }, { message: "facing east turns the map a quarter-turn anticlockwise" }).toBeLessThan(5);
    });

    test("the phone's pitch gives the gentle tilt only, however far it is lifted", async ({ page }) => {
      await mode3d(page, "always").check();
      await pitchPhone(page, 55);
      await expect.poll(() => page.evaluate(() => state.renderedTiltRotateXDeg), { message: "normal viewing angle shows noticeable depth" }).toBeGreaterThan(55);
      const upright = await pitchPhone(page, 85);
      expect(upright, "held upright, the tilt stays at the gentle cap").toBeLessThanOrEqual(70);
      expect(await page.evaluate(() => state.map3dEnabled), "full 3D stays off").toBe(false);
      expect(await page.evaluate(() => isBehindTiltHeading({ x: state.userLocation.point.x, y: state.userLocation.point.y + 100 })), "surrounding items remain visible").toBe(false);
      await pitchPhone(page, 0);
      await page.waitForFunction(() => state.renderedTiltRotateXDeg === 0);
    });
  });

  test.describe("With a find closer than a minute's walk", () => {
    test.use({ geolocation: { latitude: 51.665, longitude: 0.045, accuracy: 10 }, permissions: ["geolocation"] });

    test("the slider reaches below a minute and reads the radius in seconds", async ({ page, context }) => {
      // Stand beside whatever is nearest, so the closest thing to the user is seconds away.
      const spot = await page.evaluate(() => {
        const nearest = nearestFallbackEntriesForActiveFilter(state.userLocation.latitude, state.userLocation.longitude)[0];
        return { latitude: nearest.item.latitude + 0.0002, longitude: nearest.item.longitude };
      });
      await context.setGeolocation({ ...spot, accuracy: 5 });
      await page.waitForFunction(
        (target) => Math.abs(state.userLocation.latitude - target.latitude) < 0.00005,
        spot
      );

      // The form is built when the screen opens, so re-open it on the new position.
      await page.click("#nearbyToggle");
      await page.click("#settingsToggle");
      const slider = page.locator("#settingsWalkMins");
      await expect(slider).toBeVisible();

      const min = Number(await slider.getAttribute("min"));
      expect(min).toBeLessThan(1);
      expect(Number(await slider.getAttribute("step"))).toBe(0.25);

      await setWalkSlider(page, min);
      await expect(page.locator("#settingsWalkMinsValue")).toHaveText(`${Math.round(min * 60)} sec`);
      expect(await page.evaluate(() => state.walkingDistanceMinutes)).toBe(min);
    });
  });

  test("settings screen shows the app version in the About section", async ({ page }) => {
    await expect(page.locator("#appVersionDisplay")).toBeVisible();
    // Should start with 'v' — e.g. "v120"
    await expect(page.locator("#appVersionDisplay")).toContainText("v");
  });

  test("a single update banner appears once an update is ready and one tap restarts", async ({ page }) => {
    await expect(page.locator("#updateBanner")).toHaveCount(0);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(() => { _markDataUpdateAvailable(); });
    await expect(page.locator("#updateBanner")).toBeVisible();
    await expect(page.locator("#updateBanner")).toHaveClass(/is-visible/);
    // The exit only animates from a settled entrance.
    await expect.poll(() => page.evaluate(() => {
      const banner = document.getElementById("updateBanner");
      return banner.getAnimations({ subtree: true }).length === 0 && getComputedStyle(banner).opacity === "1";
    })).toBe(true);
    await expect(page.locator("#updateBanner")).toContainText("New map data");
    // The restart reloads the page moments after the tap, taking the banner with it. So the page
    // records the exit as it starts, in storage that outlives the reload.
    await page.evaluate(() => {
      window.__reloadMarker = true;
      const banner = document.getElementById("updateBanner");
      const observer = new MutationObserver(() => {
        if (!banner.classList.contains("is-exiting")) return;
        observer.disconnect();
        const exiting = banner.getAnimations().map((animation) => animation.transitionProperty).sort();
        sessionStorage.setItem("test-update-banner-exit", JSON.stringify(exiting));
      });
      observer.observe(banner, { attributeFilter: ["class"] });
    });
    await page.click("#updateBannerButton");
    await page.waitForFunction(() => !window.__reloadMarker);
    const exitTransitions = await page.evaluate(() => JSON.parse(sessionStorage.getItem("test-update-banner-exit")));
    expect(exitTransitions).toEqual(expect.arrayContaining(["opacity", "transform"]));
  });

  test("a failed restart restores the banner, focus, and retry state", async ({ page }) => {
    await page.evaluate(() => {
      state.swWaiting = { postMessage() { throw new Error("activation failed"); } };
      _markSwUpdateAvailable(state.swWaiting);
    });
    const button = page.locator("#updateBannerButton");
    await expect(button).toBeVisible();
    await button.focus();
    await button.click();
    await page.waitForFunction(() => state.swWaiting === null);
    await expect(button).toBeEnabled();
    await expect(button).toBeFocused();
    await expect(page.locator("#updateBanner")).toHaveClass(/is-visible/);
  });

  test("reduced motion dismisses the banner without waiting for the exit transition", async ({ page }) => {
    await page.evaluate(() => {
      state.swWaiting = { postMessage() {} };
      _markSwUpdateAvailable(state.swWaiting);
    });
    const banner = page.locator("#updateBanner");
    await expect(banner).toBeVisible();
    await page.click("#updateBannerButton");
    await expect(banner).toHaveClass(/is-dismissed/);
  });

  test("data arriving while a waiting worker is still preparing does not show the banner early", async ({ page }) => {
    await page.evaluate(() => {
      state.swWaiting = { postMessage() {} };
      _markDataUpdateAvailable();
    });
    await expect(page.locator("#updateBanner")).toHaveCount(0);
    await page.evaluate(() => { _markSwUpdateAvailable(state.swWaiting); });
    await expect(page.locator("#updateBanner")).toBeVisible();
    await expect(page.locator("#updateBanner")).toContainText("Update ready");
    await expect(page.locator("#updateBanner")).toHaveCount(1);
  });

  test("snapshot: update ready banner", async ({ page }) => {
    await page.evaluate(() => { _markDataUpdateAvailable(); });
    await expect(page.locator("#updateBanner")).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("update-ready-banner.png", { fullPage: false });
  });

  test("settings screen offers a one-tap reload once new map data has already downloaded", async ({ page }) => {
    await expect(page.locator("#dataUpdateNote")).toBeHidden();

    await page.evaluate(() => { state.dataUpdateAvailable = true; });
    // The form is built when the screen opens, so re-open it to pick up the flag.
    await page.click("#nearbyToggle");
    await page.click("#settingsToggle");
    await expect(page.locator("#dataUpdateNote")).toBeVisible();
    await expect(page.locator("#dataUpdateReloadButton")).toBeVisible();

    // A real reload clears the JS realm, so a window property set just before the click
    // disappearing is proof the click actually triggered one (the refresh-scope tests below
    // use the same "survives/doesn't survive reload" idiom via sessionStorage).
    await page.evaluate(() => { window.__reloadMarker = true; });
    await page.click("#dataUpdateReloadButton");
    await page.waitForFunction(() => window.__reloadMarker === undefined, undefined, { timeout: 20_000 });
  });

  test("settings screen stays open when the map canvas is tapped", async ({ page }) => {
    // Open ground: a fixed point can land on a road or pin whenever the opening fit changes, and tapping one of those
    // opens it (and so leaves Settings) by design. Find a spot where the app's own hit test finds nothing.
    const spot = await page.evaluate(() => {
      const rect = document.getElementById("mapCanvas").getBoundingClientRect();
      const dpr = pixelRatio();
      for (let y = 150; y < rect.height - 150; y += 15) {
        for (let x = 30; x < rect.width - 30; x += 15) {
          const screen = { x: x * dpr, y: y * dpr };
          if (findHit(screen, screenToWorld(screen.x, screen.y)).type === "none" && !findMapLabelHit(screen)) return { x, y };
        }
      }
      return null;
    });
    expect(spot, "the map has some open ground to tap").not.toBeNull();
    await page.locator("#mapCanvas").click({ position: spot });
    await expect(page.locator("#settingsToggle")).toHaveClass(/screen-active/);
  });

  test("nearby button returns to overview from settings", async ({ page }) => {
    await page.click("#nearbyToggle");
    // transitionInspectorBody() briefly creates two #inspectorTitle elements; use waitForFunction
    await page.waitForFunction(
      () => document.getElementById("inspectorTitle")?.textContent?.includes("Epping Forest")
    );
  });

  test("the refresh buttons stay tucked in Troubleshooting until it is opened", async ({ page }) => {
    await expect(page.locator("#settingsTroubleshooting")).not.toHaveAttribute("open", "");
    for (const id of ["#refreshDataButton", "#refreshAppButton", "#refreshAllButton"]) {
      await expect(page.locator(id)).toBeHidden();
    }
    await page.locator("#settingsTroubleshooting summary").click();
    for (const id of ["#refreshDataButton", "#refreshAppButton", "#refreshAllButton"]) {
      await expect(page.locator(id)).toBeVisible();
    }
    await expect(page.locator("#settingsTroubleshooting")).not.toContainText("Tester ID");
  });

  test("settings screen offers separate data, app and combined refresh buttons", async ({ page }) => {
    await page.locator("#settingsTroubleshooting summary").click();
    await expect(page.locator("#refreshDataButton")).toHaveText("Refresh data");
    await expect(page.locator("#refreshAppButton")).toHaveText("Refresh app");
    await expect(page.locator("#refreshAllButton")).toHaveText("Refresh both");
  });

  test("going offline disables every refresh button and explains why", async ({ page, context }) => {
    await page.locator("#settingsTroubleshooting summary").click();
    await context.setOffline(true);
    // The buttons react to the browser's own online/offline events while Settings is open.
    await expect(page.locator("#refreshOfflineNote")).toBeVisible();
    for (const id of ["#refreshDataButton", "#refreshAppButton", "#refreshAllButton"]) {
      await expect(page.locator(id)).toBeDisabled();
    }
    await expect(page.locator("#appUpdateStatusText")).toContainText("You're offline");
    await expect(page.locator("#appUpdateButton")).toBeDisabled();

    await context.setOffline(false);
    await expect(page.locator("#refreshOfflineNote")).toBeHidden();
    await expect(page.locator("#refreshDataButton")).toBeEnabled();
  });

  test.describe("update status", () => {
    // Service workers are blocked in these tests, so the browser's registration and the incoming
    // worker are stood in for at that boundary; everything above it is the real Settings code.
    // update() makes `installing` a fake worker when `newRelease` is set, the way a browser
    // reports a newer sw.js; the fake records what the page posts to it.
    async function stubRegistration(page, { newRelease = false, checkFails = false } = {}) {
      await page.evaluate(({ newRelease, checkFails }) => {
        window.__workerMessages = [];
        const worker = new EventTarget();
        worker.state = "installing";
        worker.postMessage = (message) => window.__workerMessages.push(message);
        window.__incomingWorker = worker;
        const registration = {
          installing: null,
          waiting: null,
          update: async () => {
            if (checkFails) throw new TypeError("Failed to fetch");
            if (newRelease) registration.installing = worker;
          },
        };
        const serviceWorker = navigator.serviceWorker;
        Object.defineProperty(serviceWorker, "controller", { configurable: true, value: { postMessage() {} } });
        Object.defineProperty(serviceWorker, "getRegistration", { configurable: true, value: async () => registration });
        const realKeys = caches.keys.bind(caches);
        caches.keys = async () => [...(await realKeys()), "forest-finds-app-v999999"];
      }, { newRelease, checkFails });
    }

    // What the page actually paints for a CSS colour or token, so no literal is pinned here.
    const paintOf = (page, colour) => page.evaluate((colour) => {
      const probe = document.body.appendChild(document.createElement("div"));
      probe.style.backgroundColor = colour;
      const painted = getComputedStyle(probe).backgroundColor;
      probe.remove();
      return painted;
    }, colour);

    test("before any check, Settings says updates are checked automatically and offers a check", async ({ page }) => {
      await expect(page.locator("#appUpdateStatusText")).toHaveText("Updates are checked automatically while the app is open.");
      await expect(page.locator("#appUpdateButton")).toHaveText("Check for updates");
    });

    test("checking for updates with nothing newer says the app is on the latest version", async ({ page }) => {
      await stubRegistration(page);
      await page.click("#appUpdateButton");
      await expect(page.locator("#appUpdateStatusText")).toContainText("You have the latest version.");
      await expect(page.locator("#appUpdateCheckedAt")).toContainText("Checked at");
      await expect(page.locator("#appUpdateButton")).toBeEnabled();
    });

    test("a newer version shows as downloading, then ready, and Restart switches to it", async ({ page }) => {
      await stubRegistration(page, { newRelease: true });
      await page.click("#appUpdateButton");
      await expect(page.locator("#appUpdateStatusText")).toContainText("Downloading update v999999");
      await expect(page.locator("#appUpdateButton")).toHaveText("Downloading…");
      await expect(page.locator("#appUpdateButton")).toBeDisabled();

      // The worker finishes installing, then fetches its own map data before it is announced.
      await page.evaluate(() => {
        window.__incomingWorker.state = "installed";
        window.__incomingWorker.dispatchEvent(new Event("statechange"));
      });
      await page.waitForFunction(() => window.__workerMessages.some((m) => m.type === "SYNC_DATA"));
      await expect(page.locator("#appUpdateStatusText")).toContainText("Downloading update v999999");
      // Quiet (no fill) until there is something to restart into. Pointer off the button, so no hover tint.
      await page.mouse.move(0, 0);
      await expect(page.locator("#appUpdateButton")).toHaveCSS("background-color", await paintOf(page, "transparent"));

      await page.evaluate(() => {
        const sync = window.__workerMessages.find((m) => m.type === "SYNC_DATA");
        navigator.serviceWorker.dispatchEvent(new MessageEvent("message", {
          data: { type: "DATA_SYNC_COMPLETE", requestId: sync.requestId, ok: true, changed: 0, failed: 0 },
        }));
      });
      await expect(page.locator("#appUpdateStatusText")).toHaveText("Update v999999 has downloaded. Restart to start using it.");
      await expect(page.locator("#appUpdateButton")).toHaveText("Restart now");
      // Now the screen's primary action: the gold fill (--cta).
      await expect(page.locator("#appUpdateButton")).toHaveCSS("background-color", await paintOf(page, "var(--cta)"));

      await page.click("#appUpdateButton");
      await page.waitForFunction(() => window.__workerMessages.some((m) => m.type === "SKIP_WAITING"));
    });

    test("snapshot: settings update check failed", async ({ page }) => {
      await page.clock.setFixedTime(new Date("2026-06-13T11:00:00Z"));
      await stubRegistration(page, { checkFails: true });
      await page.click("#appUpdateButton");
      await expect(page.locator("#appUpdateStatusText")).toContainText("Couldn't finish checking for updates");
      await expect(page.locator("#appUpdateButton")).toHaveText("Try again");
      await page.locator("#appUpdateStatus").scrollIntoViewIfNeeded();
      // Pointer off the button, so no hover tint.
      await page.mouse.move(0, 0);
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot("settings-update-check-failed.png", {
        fullPage: false,
        mask: [page.locator("#appVersionDisplay")],
      });
    });

    test("an update that fails to download says so and offers to try again", async ({ page }) => {
      await stubRegistration(page, { newRelease: true });
      await page.click("#appUpdateButton");
      await expect(page.locator("#appUpdateButton")).toHaveText("Downloading…");
      await page.evaluate(() => {
        window.__incomingWorker.state = "redundant";
        window.__incomingWorker.dispatchEvent(new Event("statechange"));
      });
      await expect(page.locator("#appUpdateStatusText")).toContainText("Couldn't finish checking for updates");
      await expect(page.locator("#appUpdateButton")).toHaveText("Try again");
    });

    // The page's first controllerchange is the first install claiming it (no worker controlled
    // the page at load here), so the second is a newer release taking over from elsewhere.
    async function activateReleaseElsewhere(page) {
      await page.evaluate(() => {
        navigator.serviceWorker.dispatchEvent(new Event("controllerchange"));
        navigator.serviceWorker.dispatchEvent(new Event("controllerchange"));
      });
    }

    test("a release already switched on in another tab restarts with one tap", async ({ page }) => {
      await activateReleaseElsewhere(page);
      await expect(page.locator("#appUpdateButton")).toHaveText("Restart now");
      await page.evaluate(() => { window.__reloadMarker = true; });
      await page.click("#appUpdateButton");
      await page.waitForFunction(() => window.__reloadMarker === undefined);
    });

    test("snapshot: settings update ready", async ({ page }) => {
      await activateReleaseElsewhere(page);
      await expect(page.locator("#appUpdateButton")).toHaveText("Restart now");
      await page.locator("#appUpdateStatus").scrollIntoViewIfNeeded();
      await waitForUiToSettle(page);
      await settleMapIconsAndDraw(page);
      await expect(page).toHaveScreenshot("settings-update-ready.png", {
        fullPage: false,
        mask: [page.locator("#appVersionDisplay")],
      });
    });
  });

  test.describe("refresh scopes", () => {
    // Refreshes now keep the existing caches until the replacement is ready. The Cache Storage
    // and service-worker APIs are stubbed in the live page — Settings is already open at this
    // point, and setupPwa has long since read what it needs.
    async function stubCacheApis(page) {
      await page.locator("#settingsTroubleshooting summary").click();
      await page.evaluate(() => {
        sessionStorage.removeItem("refresh-log");
        const record = (entry) => {
          const log = JSON.parse(sessionStorage.getItem("refresh-log") || "[]");
          log.push(entry);
          sessionStorage.setItem("refresh-log", JSON.stringify(log));
        };
        const names = ["forest-finds-app-v99", "forest-finds-data-v9", "another-apps-cache-v1"];
        Object.defineProperty(window, "caches", {
          configurable: true,
          value: {
            keys: async () => names.slice(),
            delete: async (name) => { record(`deleted:${name}`); return true; },
            match: async () => undefined,
          },
        });
        if (navigator.serviceWorker) {
          const serviceWorker = navigator.serviceWorker;
          const controller = { postMessage: (message) => {
            record(`message:${message.type}`);
            if (message.type === "SYNC_DATA") {
              setTimeout(() => serviceWorker.dispatchEvent(new MessageEvent("message", {
                data: { type: "DATA_SYNC_COMPLETE", requestId: message.requestId, ok: true, changed: 0, failed: 0 },
              })), 0);
            }
          } };
          Object.defineProperty(serviceWorker, "controller", { configurable: true, value: controller });
          Object.defineProperty(serviceWorker, "ready", {
            configurable: true,
            value: Promise.resolve({ waiting: null, installing: null, update: async () => {} }),
          });
          Object.defineProperty(serviceWorker, "getRegistrations", {
            configurable: true,
            value: async () => [{ unregister: async () => { record("unregistered"); return true; } }],
          });
          Object.defineProperty(serviceWorker, "getRegistration", {
            configurable: true,
            value: async () => ({ waiting: null, installing: null, update: async () => {} }),
          });
        }
        // Nothing was cleared yet, but the buttons only act when the browser reports being
        // online — make that explicit so an offline test runner can't turn these into no-ops.
        Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
      });
    }

    async function clickRefreshAndReadLog(page, buttonId) {
      await stubCacheApis(page);
      await page.click(buttonId);
      // waitForFunction survives the location.reload() the button ends with; the log entries
      // are written to sessionStorage before that, so they are still there afterwards.
      // The button ends with location.reload(), and any single call into the page can land while
      // the old document is being torn down ("Execution context was destroyed"). Poll until one
      // read gets through; the log is in sessionStorage, so it survives the reload.
      let log = [];
      await expect.poll(async () => {
        try {
          log = await page.evaluate(() => JSON.parse(sessionStorage.getItem("refresh-log") || "[]"));
        } catch (error) {
          return 0;
        }
        return log.length;
      }).toBeGreaterThan(0);
      return log;
    }

    test("refreshing the data downloads successfully without deleting the offline caches", async ({ page }) => {
      const log = await clickRefreshAndReadLog(page, "#refreshDataButton");
      expect(log).toContain("message:SYNC_DATA");
      expect(log).not.toContain("deleted:");
      expect(log).not.toContain("unregistered");
      expect(log).not.toContain("deleted:another-apps-cache-v1");
    });

    // The log lives in sessionStorage and survives the location.reload() the button ends with, but a
    // single call into the page can land mid-reload ("Execution context was destroyed"), so poll.
    async function logOnceContains(page, entry) {
      let log = [];
      await expect.poll(async () => {
        try {
          log = await page.evaluate(() => JSON.parse(sessionStorage.getItem("refresh-log") || "[]"));
        } catch (error) {
          return false;
        }
        return log.includes(entry);
      }).toBe(true);
      return log;
    }

    test("refreshing the app clears the cached app but keeps the data and other apps' caches", async ({ page }) => {
      await stubCacheApis(page);
      await page.click("#refreshAppButton");
      const log = await logOnceContains(page, "deleted:forest-finds-app-v99");
      expect(log).toContain("unregistered");
      expect(log).not.toContain("message:SYNC_DATA");
      expect(log).not.toContain("deleted:forest-finds-data-v9");
      expect(log).not.toContain("deleted:another-apps-cache-v1");
    });

    test("refreshing both downloads the data, then clears the app and data caches but not other apps'", async ({ page }) => {
      await stubCacheApis(page);
      await page.click("#refreshAllButton");
      const log = await logOnceContains(page, "deleted:forest-finds-data-v9");
      expect(log).toContain("message:SYNC_DATA");
      expect(log).toContain("unregistered");
      expect(log).toContain("deleted:forest-finds-app-v99");
      expect(log).not.toContain("deleted:another-apps-cache-v1");
    });
  });

  test("the walking radius section says what the walking time does and how to look around another spot", async ({ page }) => {
    const section = page.locator(".settings-walking");
    await expect(section).toContainText("Nearby lists finds within this walking time.");
    await expect(section).toContainText("Press and hold the map on Nearby to look around another spot.");
    await expect(section).not.toContainText("circle");
  });

  test("snapshot: settings walking radius at floor", async ({ page }) => {
    const slider = page.locator("#settingsWalkMins");
    await setWalkSlider(page, await slider.getAttribute("min"));
    await expect(page.locator("#settingsWalkMinsFloorNote")).toBeVisible();
    await expect(page.locator("#settingsWalkMinsFloorNote")).toContainText("This is as close as it gets");
    await page.locator("#settingsWalkMinsFloorNote").scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("settings-walking-radius-floor.png", {
      fullPage: false,
      mask: [page.locator("#appVersionDisplay")],
    });
  });

  test("the Settings Map setup row opens the guided setup and closing it keeps Settings on screen", async ({ page }) => {
    await page.evaluate(() => { window.__gaScreens = []; const orig = trackGaScreenView; trackGaScreenView = (name) => { window.__gaScreens.push(name); return orig(name); }; });
    await page.getByRole("button", { name: "Map setup" }).click();
    await expect(page.getByRole("dialog", { name: "Map setup" })).toBeVisible();
    expect(await page.evaluate(() => window.__gaScreens)).toContain("Map setup");
    await page.getByRole("button", { name: "Close map setup" }).click();
    await expect(page.locator("#onboardingOverlay")).toBeHidden();
    await expect(page.locator("#inspectorTitle").last()).toHaveText("Settings");
    await expect(page).toHaveURL(/\/settings$/);
  });

  test("snapshot: settings Map setup row", async ({ page }) => {
    const button = page.locator("#settingsMapSetupButton");
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeVisible();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("settings-map-setup-row.png", {
      fullPage: false,
      mask: [page.locator("#appVersionDisplay")],
    });
  });

  test("snapshot: settings screen", async ({ page }) => {
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    // The version moves with every release:
    // mask just those two values so the baseline only changes when the screen does.
    await expect(page).toHaveScreenshot("settings-screen.png", {
      fullPage: false,
      mask: [page.locator("#appVersionDisplay")],
    });
  });
});

test.describe("Settings Your account", () => {
  const json = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });

  // Opens Settings with a given feature answer and sign-in state, both fixed so the block is deterministic.
  async function openAccess(page, { community, signedIn = false }) {
    await page.addInitScript((value) => localStorage.setItem("ff-features-v1", JSON.stringify({ community: value })), community);
    await page.route("**/api/features**", (route) => route.fulfill(json({ community })));
    await page.route("**/api/auth/me", (route) =>
      route.fulfill(json(signedIn ? { signedIn: true, name: "Sam", account: "acct-aaaa" } : { signedIn: false })));
    await page.route("**/api/auth/link", (route) => route.fulfill(json({ ok: true })));
    await setup(page, "/settings");
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
  }

  // Opens Settings with no cached feature answer and a features request that never answers (or, with featuresFail, fails).
  // The shared setup() seeds the answer unless the key is already present; a stored null reads as "no answer yet".
  // With `hold` the page-load account check is refused (aborted) at once, and the helper waits until that refusal has
  // happened and the app has no account request in flight; the next check (the one opening Settings makes) is then
  // withheld until release() is called. Holding the page-load one would let its own 6 second timeout end
  // it on a slow machine before Settings was even opened.
  // Returns { accountAnswered, release }: a promise for the account answer being served and the function that lets it through.
  async function openAnswerPending(page, { signedIn = false, hold = false, path = "/settings", featuresFail = false, linkHeld = false } = {}) {
    let answered;
    let release;
    const gate = hold ? new Promise((resolve) => { release = resolve; }) : null;
    const accountAnswered = new Promise((resolve) => { answered = resolve; });
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", "null"));
    // By default the feature request never answers; with featuresFail it fails at once, so its settled re-render runs.
    await page.route("**/api/features**", featuresFail ? (route) => route.abort() : () => {});
    // With hold, the account request the app makes just after load (a 1 second timer) is refused at once rather than
    // held: left in flight it would be the one Settings joins, and its 6 second timeout (started then, so under load
    // already spent by the time Settings opens) would end it as "failed" before the held answer. Settings then asks
    // afresh and that request is the one held, so its timeout starts when Settings opens. Settings is not opened until
    // that request has been refused and the app's account refresh has settled, so the refused one is always the boot one.
    let loadRequestSeen = !hold;
    let bootRefused;
    const bootRequestRefused = new Promise((resolve) => { bootRefused = resolve; });
    await page.route("**/api/auth/me", async (route) => {
      if (!loadRequestSeen) { loadRequestSeen = true; await route.abort(); bootRefused(); return; }
      if (gate) await gate;
      try { await route.fulfill(json(signedIn ? { signedIn: true, name: "Sam", account: "acct-aaaa" } : { signedIn: false })); } catch {} // a request the client already gave up on
      answered();
    });
    // The device link is answered at once unless linkHeld: then it waits for releaseLink(), so a test can show the
    // signed-in line does not depend on it.
    let releaseLink;
    const linkGate = linkHeld ? new Promise((resolve) => { releaseLink = resolve; }) : null;
    await page.route("**/api/auth/link", async (route) => {
      if (linkGate) await linkGate;
      try { await route.fulfill(json({ ok: true })); } catch {}
    });
    await setup(page, path);
    if (hold) {
      await bootRequestRefused;
      await expect.poll(() => page.evaluate(() => communityAccountInflight === null)).toBe(true);
    }
    if (path === "/settings") await expect(page.locator("#settingsWalkMins")).toBeVisible();
    return { accountAnswered, release, releaseLink };
  }

  async function snapshotAccess(page, name) {
    await page.locator("#settingsAccount").scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot(name, {
      fullPage: false,
      mask: [page.locator("#appVersionDisplay")],
    });
  }

  // Short phone viewports: a 4.7" iPhone, and a current iPhone with Safari's bars showing.
  for (const [who, community, width, height] of [["someone who is not invited", false, 375, 667], ["a beta member", true, 390, 664]]) {
    test(`on a short phone screen ${who} sees a prominent Sign in as soon as Settings opens`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openAccess(page, { community });
      await waitForUiToSettle(page);
      const signIn = page.locator("#settingsSignIn");
      // Without scrolling: wholly inside the viewport and the panel, with nothing drawn over it.
      await expect(signIn).toBeInViewport({ ratio: 1 });
      await expect.poll(() => signIn.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.x + box.width / 2, box.bottom - 2));
      })).toBe(true);
      expect((await signIn.boundingBox())?.height || 0).toBeGreaterThanOrEqual(44);
      // Filled, not the outlined quiet button.
      const fill = (locator) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(await fill(signIn)).not.toBe(await fill(page.locator("#settingsMapSetupButton")));
    });
  }

  test("someone who is not invited is offered Sign in first, then email updates", async ({ page }) => {
    await openAccess(page, { community: false });
    const access = page.locator("#settingsAccount");
    await expect(access).toContainText("Already in the beta? Sign in with the same account you used to join.");
    await expect(access).toContainText("Not in the beta yet? You can also choose to get the weekly Ledger by email.");
    await expect(access).not.toContainText("early access");
    const link = access.getByRole("link", { name: "Join the waiting list" });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute("href", "/#signup");
    await expect(access.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/api/auth/login?return=/settings");
  });

  test("the Join the waiting list link opens the homepage signup in a new tab and leaves the app on Settings", async ({ page }) => {
    await openAccess(page, { community: false });
    const link = page.locator("#settingsAccount").getByRole("link", { name: "Join the waiting list" });
    const [popup] = await Promise.all([page.waitForEvent("popup", { timeout: 5000 }), link.click()]);
    await popup.waitForURL(/\/#signup$/);
    await popup.waitForLoadState("domcontentloaded");
    expect(popup.url()).toMatch(/\/#signup$/);
    await expect(popup.locator("#signup")).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/settings");
  });

  test("a beta member who is not signed in sees Sign in and no email updates prompt", async ({ page }) => {
    await openAccess(page, { community: true });
    const access = page.locator("#settingsAccount");
    await expect(access).toContainText("You have early access to Community. Sign in to keep your coins on any device.");
    await expect(access).not.toContainText("Join the waiting list");
    await expect(access.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(access.getByRole("link", { name: "Join the waiting list" })).toHaveCount(0);
  });

  test("a signed-in person sees who they are, Sign out and no sign-up link", async ({ page }) => {
    await openAccess(page, { community: true, signedIn: true });
    const access = page.locator("#settingsAccount");
    await expect(access).toContainText("Signed in as Sam");
    await expect(access).toContainText("You have early access to Community.");
    await expect(access.getByRole("link", { name: "Sign out" })).toBeVisible();
    await expect(access.getByRole("link", { name: "Join the waiting list" })).toHaveCount(0);
  });

  const NOT_IN_BETA = "This account is not in the beta. If you joined with a different one, sign out and sign in with that one.";
  const OFFLINE_SIGN_IN = "You're offline. Signing in needs an internet connection.";

  test("a signed-in person whose account is not in the beta is told so once the feature answer has arrived", async ({ page }) => {
    let releaseFeatures;
    const gate = new Promise((resolve) => { releaseFeatures = resolve; });
    // A stored "off" answer from earlier: it must not be what the person is told from.
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: false, at: Date.now() - 60000, v: 2 })));
    await page.route("**/api/features**", async (route) => {
      await gate;
      try { await route.fulfill(json({ community: false })); } catch {} // a request the client already gave up on
    });
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: true, name: "Sam", account: "acct-aaaa" })));
    await page.route("**/api/auth/link", (route) => route.fulfill(json({ ok: true })));
    await setup(page, "/nearby");
    await page.click("#settingsToggle");
    const access = page.locator("#settingsAccount");
    await expect(access).toContainText("Signed in as Sam");
    await expect(access).not.toContainText(NOT_IN_BETA);
    releaseFeatures();
    await expect(access).toContainText(NOT_IN_BETA);
    await expect(access.getByRole("link", { name: "Sign out" })).toBeVisible();
  });

  for (const [when, fail] of [
    ["the feature request fails", (page) => page.route("**/api/features**", (route) => route.abort())],
    ["the server answers with an error", (page) => page.route("**/api/features**", (route) => route.fulfill({ status: 503 }))],
  ]) {
    test(`a signed-in person is not told they are outside the beta from a stored answer when ${when}`, async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: false, at: Date.now() - 60000, v: 2 })));
      await fail(page);
      await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: true, name: "Sam", account: "acct-aaaa" })));
      await page.route("**/api/auth/link", (route) => route.fulfill(json({ ok: true })));
      await setup(page, "/settings");
      const access = page.locator("#settingsAccount");
      await expect(access).toContainText("Signed in as Sam");
      await expect.poll(() => page.evaluate(() => communityFeaturesInflight === null)).toBe(true);
      await page.evaluate(() => new Promise((r) => setTimeout(r, 0)));
      await expect(access).not.toContainText(NOT_IN_BETA);
    });
  }

  test("a signed-in beta member is not told their account is outside the beta", async ({ page }) => {
    await openAccess(page, { community: true, signedIn: true });
    const access = page.locator("#settingsAccount");
    await expect(access).toContainText("You have early access to Community.");
    await expect.poll(() => page.evaluate(() => communityFeaturesInflight === null)).toBe(true);
    await expect(access).not.toContainText(NOT_IN_BETA);
  });

  const OFFLINE_SIGN_OUT = "You're offline. Signing out needs an internet connection.";
  for (const [control, signedIn, noteText, doing] of [["Sign in", false, OFFLINE_SIGN_IN, "signing in"], ["Merge another sign-in", true, OFFLINE_SIGN_IN, "signing in"], ["Sign out", true, OFFLINE_SIGN_OUT, "signing out"]]) {
    test(`offline, tapping ${control} stays in the app and says ${doing} needs a connection`, async ({ page, context }) => {
      const logins = [];
      page.on("request", (req) => { if (/\/api\/auth\/(login|logout)/.test(req.url())) logins.push(req.url()); });
      await openAccess(page, { community: true, signedIn });
      const access = page.locator("#settingsAccount");
      const link = access.getByRole("link", { name: control });
      await expect(link).toBeVisible();
      await context.setOffline(true);
      await link.click();
      const note = access.getByRole("status").filter({ hasText: noteText });
      await expect(note).toBeVisible();
      await expect(note).toBeInViewport({ ratio: 1 });
      // The message stays beside the control pressed, not below the Delete account block.
      const remove = access.getByRole("button", { name: "Delete account" });
      if (signedIn) expect((await note.boundingBox()).y).toBeLessThan((await remove.boundingBox()).y);
      expect(new URL(page.url()).pathname).toBe("/settings");
      await expect(link).toBeVisible();
      expect(logins).toEqual([]);
      await context.setOffline(false);
      await expect(access).not.toContainText(noteText);
    });
  }

  test("the block updates when the feature answer arrives after Settings opens", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: false })));
    await page.route("**/api/features**", (route) => route.fulfill(json({ community: true })));
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
    await setup(page, "/settings");
    await expect(page.locator("#settingsAccount")).toContainText("You have early access to Community");
    await expect(page.locator("#settingsAccount").getByRole("link", { name: "Join the waiting list" })).toHaveCount(0);
  });

  test("no sign-up while the feature answer is still pending", async ({ page }) => {
    const { accountAnswered } = await openAnswerPending(page);
    const access = page.locator("#settingsAccount");
    await expect(access.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(access).toContainText("Sign in to keep your Community coins on any device. You can still use the app without signing in.");
    await expect(access.getByRole("link", { name: "Join the waiting list" })).toHaveCount(0);
    await accountAnswered;
    await expect(access.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(access).not.toContainText("weekly Ledger by email");
    await expect(access.getByRole("link", { name: "Join the waiting list" })).toHaveCount(0);
  });

  test("no sign-up after the feature request fails and the block has re-rendered", async ({ page }) => {
    const failed = page.waitForEvent("requestfailed", { predicate: (r) => r.url().includes("/api/features"), timeout: 10000 });
    const { accountAnswered } = await openAnswerPending(page, { featuresFail: true });
    await failed;
    await accountAnswered;
    const access = page.locator("#settingsAccount");
    // The first render has run once the sign-in copy is there; only then is the settled re-render registered.
    await expect(access.getByRole("link", { name: "Sign in" })).toBeVisible();
    // The feature request has settled once nothing is in flight. The re-render is a promise callback on that
    // request, so one task later it has run (the render leaves identical markup alone, so no mutation shows it).
    await expect.poll(() => page.evaluate(() => communityFeaturesInflight === null)).toBe(true);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 0)));
    await expect(access).toContainText("Sign in to keep your Community coins on any device. You can still use the app without signing in.");
    await expect(access).not.toContainText("weekly Ledger by email");
    await expect(access.getByRole("link", { name: "Join the waiting list" })).toHaveCount(0);
  });

  test("keyboard focus on Sign out survives the feature answer settling with the same markup", async ({ page }) => {
    let releaseFeatures;
    const featuresGate = new Promise((resolve) => { releaseFeatures = resolve; });
    let featuresServed;
    const served = new Promise((resolve) => { featuresServed = resolve; });
    await page.addInitScript(() => localStorage.setItem("ff-features-v1", JSON.stringify({ community: true })));
    await page.route("**/api/features**", async (route) => {
      await featuresGate;
      try { await route.fulfill(json({ community: true })); } catch {} // a request the client already gave up on
      featuresServed();
    });
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: true, name: "Sam", account: "acct-aaaa" })));
    // Open Settings from the app so its own feature request is the one held, not one from page load.
    await setup(page, "/nearby");
    await page.click("#settingsToggle");
    const signOut = page.locator("#settingsAccount").getByRole("link", { name: "Sign out" });
    await expect(signOut).toBeVisible();
    await signOut.focus();
    await expect(signOut).toBeFocused();
    releaseFeatures();
    await served;
    // Joining the same request means this continues after the Settings block has handled the answer.
    await page.evaluate(async () => { await communityRefreshFeatures(); await new Promise((r) => setTimeout(r, 0)); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); });
    await expect(signOut).toBeFocused();
  });

  test("a signed-in person sees who they are without waiting for a feature answer that never comes", async ({ page }) => {
    // Settings is opened while both answers are outstanding, then the account answers. The check is ordering, not
    // speed: when the account line appears, the feature request opened with Settings must still be pending (neither
    // answered nor timed out), so the line did not wait for it. No wall-clock bound is placed on the line itself.
    const { accountAnswered, release, releaseLink } = await openAnswerPending(page, { signedIn: true, hold: true, path: "/nearby", linkHeld: true });
    const featureRequests = [];
    const settled = new Set();
    page.on("request", (req) => { if (req.url().includes("/api/features")) featureRequests.push(req); });
    page.on("requestfailed", (req) => settled.add(req));
    page.on("requestfinished", (req) => settled.add(req));
    // Forget the feature request made at page load, so opening Settings starts a fresh one.
    await page.evaluate(() => { communityFeaturesInflight = null; });
    const before = featureRequests.length;
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
    await expect.poll(() => featureRequests.length).toBeGreaterThan(before);
    const settingsFeatureRequest = featureRequests[before];
    release();
    await accountAnswered;
    const access = page.locator("#settingsAccount");
    await expect(access).toContainText("Signed in as Sam");
    await expect(access.getByRole("link", { name: "Sign out" })).toBeVisible();
    expect(settled.has(settingsFeatureRequest), "the feature request had already ended when the account line showed").toBe(false);
    // The device link has still not answered: the name did not wait for it, and it stays once the link finishes.
    releaseLink();
    await expect(access).toContainText("Signed in as Sam");
  });

  test("snapshot: settings access feature answer pending", async ({ page }) => {
    await openAnswerPending(page);
    await expect(page.locator("#settingsSignIn")).toBeVisible();
    await snapshotAccess(page, "settings-access-feature-answer-pending.png");
  });

  test("snapshot: settings access not invited", async ({ page }) => {
    await openAccess(page, { community: false });
    await expect(page.locator("#settingsSignup")).toBeVisible();
    await snapshotAccess(page, "settings-access-not-invited.png");
  });

  test("snapshot: settings access beta member", async ({ page }) => {
    await openAccess(page, { community: true });
    await expect(page.locator("#settingsSignIn")).toBeVisible();
    await snapshotAccess(page, "settings-access-beta-member.png");
  });

  test("snapshot: settings access signed in", async ({ page }) => {
    await openAccess(page, { community: true, signedIn: true });
    await expect(page.locator("#settingsSignOut")).toBeVisible();
    await snapshotAccess(page, "settings-access-signed-in.png");
  });

  test("snapshot: settings access signed in not in the beta", async ({ page }) => {
    await openAccess(page, { community: false, signedIn: true });
    await expect(page.locator("#settingsAccount")).toContainText(NOT_IN_BETA);
    await snapshotAccess(page, "settings-access-signed-in-not-in-beta.png");
  });

  test("snapshot: settings access offline sign in", async ({ page, context }) => {
    await openAccess(page, { community: false });
    await context.setOffline(true);
    await page.locator("#settingsSignIn").click();
    await expect(page.locator("#settingsAccount")).toContainText(OFFLINE_SIGN_IN);
    await snapshotAccess(page, "settings-access-offline-sign-in.png");
  });

  test("snapshot: settings access offline sign out", async ({ page, context }) => {
    await openAccess(page, { community: true, signedIn: true });
    await context.setOffline(true);
    await page.locator("#settingsSignOut").click();
    await expect(page.locator("#settingsAccount")).toContainText(OFFLINE_SIGN_OUT);
    await snapshotAccess(page, "settings-access-offline-sign-out.png");
  });

  const CONFIRM_TEXT = "Delete your account? This removes your sign-in, coins, reports and photos from our servers. It can't be undone.";
  const DONE_TEXT = "Your account has been deleted and you have been signed out.";
  const FAILED_TEXT = "We couldn't delete everything. Try again.";
  const OFFLINE_DELETE = "You're offline. Deleting your account needs an internet connection.";

  // Signed in until the delete endpoint says the account is gone. `answers` are its responses in turn (the last repeats);
  // returns what was posted, and release() when `hold` keeps the answer back.
  async function openSignedIn(page, { answers = [{ deleted: true }], community = true, hold = false } = {}) {
    const posted = [];
    let gone = false;
    let release = () => {};
    const gate = hold ? new Promise((resolve) => { release = resolve; }) : null;
    await openAccess(page, { community, signedIn: true });
    await page.route("**/api/auth/me", (route) =>
      route.fulfill(json(gone ? { signedIn: false } : { signedIn: true, name: "Sam", account: "acct-aaaa" })));
    await page.route("**/api/auth/delete-account", async (route) => {
      const request = route.request();
      posted.push({ method: request.method(), body: request.postDataJSON() });
      const answer = answers[Math.min(posted.length, answers.length) - 1];
      if (gate) await gate;
      gone = gone || answer.deleted === true;
      await route.fulfill({ ...json(answer), status: answer.status || 200 });
    });
    await expect(page.locator("#settingsAccount")).toContainText("Signed in as Sam");
    return { posted, release };
  }

  const askToDelete = (page) => page.locator("#settingsAccount").getByRole("button", { name: "Delete account" }).click();
  const confirmDelete = (page) => page.getByRole("button", { name: "Yes, delete it" }).click();

  test("Delete account asks first, and Keep it or Escape sends nothing", async ({ page }) => {
    const { posted } = await openSignedIn(page);
    const access = page.locator("#settingsAccount");
    await expect(access).toContainText("Delete your account and everything we hold for it.");
    await askToDelete(page);
    const dialog = access.getByRole("alertdialog", { name: "Delete your account?" });
    await expect(dialog).toContainText(CONFIRM_TEXT);
    await expect(dialog.getByRole("button", { name: "Keep it" })).toBeFocused();
    await dialog.getByRole("button", { name: "Keep it" }).click();
    await expect(dialog).toBeHidden();
    await expect(access.getByRole("button", { name: "Delete account" })).toBeFocused();
    await askToDelete(page);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(posted).toEqual([]);
  });

  test("confirming deletes the account, signs out and forgets what this device held for it", async ({ page }) => {
    const { posted } = await openSignedIn(page);
    // A report that cannot be sent yet: it is waiting on this device when the account goes.
    await page.route("**/api/community/report", (route) => route.abort());
    const deviceId = await page.evaluate(async () => {
      const id = communityDeviceId();
      communityWriteLocal({ "tree:1": { id: "r1", status: "VERIFIED", ts: Date.now() } });
      await outboxAdd({ id: "queued-1", url: "/api/community/report", payload: { id: "queued-1", deviceId: id } });
      return id;
    });
    await askToDelete(page);
    await confirmDelete(page);
    const access = page.locator("#settingsAccount");
    await expect(access.getByRole("status").filter({ hasText: DONE_TEXT })).toBeVisible();
    await expect(access.getByRole("link", { name: "Sign in" })).toBeVisible();
    await expect(access).not.toContainText("Signed in as");
    await expect(access.getByRole("button", { name: "Delete account" })).toBeHidden();
    expect(posted).toEqual([{ method: "POST", body: { confirm: "delete" } }]);
    const left = await page.evaluate(async (id) => ({
      queued: (await outboxList()).length,
      stored: Object.entries(localStorage).filter(([key, value]) => key.includes(id) || String(value).includes(id) || String(value).includes("acct-aaaa") || String(value).includes("tree:1")).map(([key]) => key),
      newId: communityDeviceId() !== id,
    }), deviceId);
    expect(left).toEqual({ queued: 0, stored: [], newId: true });
  });

  // Safari before 16 (the iOS app runs from 15.0) has no AbortSignal.timeout.
  test("Delete account works on a browser without AbortSignal.timeout", async ({ page }) => {
    await page.addInitScript(() => { delete AbortSignal.timeout; });
    const { posted } = await openSignedIn(page);
    await askToDelete(page);
    await confirmDelete(page);
    await expect(page.locator("#settingsAccount")).toContainText(DONE_TEXT);
    expect(posted).toHaveLength(1);
  });

  test("while it is deleting, both buttons are disabled", async ({ page }) => {
    const { release } = await openSignedIn(page, { hold: true });
    await askToDelete(page);
    await confirmDelete(page);
    await expect(page.getByRole("button", { name: "Deleting…" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Keep it" })).toBeDisabled();
    release();
    await expect(page.locator("#settingsAccount")).toContainText(DONE_TEXT);
  });

  test("an unfinished deletion is carried on until it is done", async ({ page }) => {
    const { posted } = await openSignedIn(page, { answers: [{ deleted: false }, { deleted: true }] });
    await askToDelete(page);
    await confirmDelete(page);
    await expect(page.locator("#settingsAccount")).toContainText(DONE_TEXT);
    expect(posted).toHaveLength(2);
  });

  test("a deletion that fails keeps you signed in and can be tried again", async ({ page }) => {
    const answers = [{ status: 503, deleted: false }];
    await openSignedIn(page, { answers });
    await askToDelete(page);
    await confirmDelete(page);
    const access = page.locator("#settingsAccount");
    await expect(access.getByRole("status").filter({ hasText: FAILED_TEXT })).toBeVisible();
    await expect(access).toContainText("Signed in as Sam");
    await expect(access).not.toContainText(DONE_TEXT);
    answers[0] = { deleted: true };
    await askToDelete(page);
    await confirmDelete(page);
    await expect(access).toContainText(DONE_TEXT);
  });

  test("offline, Delete account is disabled and says why", async ({ page, context }) => {
    await openSignedIn(page);
    await context.setOffline(true);
    const access = page.locator("#settingsAccount");
    await expect(access.getByRole("button", { name: "Delete account" })).toBeDisabled();
    await expect(access).toContainText(OFFLINE_DELETE);
    await context.setOffline(false);
    await expect(access.getByRole("button", { name: "Delete account" })).toBeEnabled();
    await expect(access).not.toContainText(OFFLINE_DELETE);
  });

  test("a sign-in that had already ended says so and shows Sign in", async ({ page }) => {
    await openSignedIn(page);
    // The sign-in ends between opening Settings and confirming: the delete request is the first to find out.
    let ended = false;
    await page.route("**/api/auth/me", (route) =>
      route.fulfill(json(ended ? { signedIn: false } : { signedIn: true, name: "Sam", account: "acct-aaaa" })));
    await page.route("**/api/auth/delete-account", (route) => {
      ended = true;
      return route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
    });
    await askToDelete(page);
    await confirmDelete(page);
    const access = page.locator("#settingsAccount");
    await expect(access).toContainText("Your sign-in ended. Sign in again to delete your account.");
    await expect(access.getByRole("link", { name: "Sign in" })).toBeVisible();
  });

  test("a signed-in person outside the beta can delete their account too", async ({ page }) => {
    await openSignedIn(page, { community: false });
    await expect(page.locator("#settingsAccount")).toContainText(NOT_IN_BETA);
    await askToDelete(page);
    await confirmDelete(page);
    await expect(page.locator("#settingsAccount")).toContainText(DONE_TEXT);
  });

  test("nobody signed in is offered account deletion", async ({ page }) => {
    await openAccess(page, { community: true });
    await expect(page.locator("#settingsSignIn")).toBeVisible();
    await expect(page.getByRole("button", { name: "Delete account" })).toBeHidden();
  });

  test("a second device of a deleted account signs out and forgets what it held", async ({ page }) => {
    await openSignedIn(page);
    await page.evaluate(() => communityWriteLocal({ "tree:1": { id: "r1", status: "VERIFIED", ts: Date.now() } }));
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false, accountDeleted: true })));
    await page.evaluate(() => communityRefreshAccount());
    expect(await page.evaluate(() => Object.values(localStorage).some((value) => value.includes("tree:1")))).toBe(false);
  });

  // What the browser holds for one device id: a report in the log and one waiting to be sent.
  const holdReport = (page, id, deviceId) => page.evaluate(async ({ id, deviceId }) => {
    localStorage.setItem(`ff-community-local-v1${deviceId === communityPrimaryDeviceId() ? "" : `:${deviceId}`}`, JSON.stringify({ [`tree:${id}`]: { id, status: "VERIFIED", ts: Date.now() } }));
    await outboxAdd({ id, url: "/api/community/report", payload: { id, deviceId } });
  }, { id, deviceId });

  const stillHeld = (page, text) => page.evaluate((text) => Object.values(localStorage).some((value) => value.includes(text)), text);

  test("a queued report refused because its device was deleted is dropped, not retried, and the device starts fresh", async ({ page }) => {
    await openSignedIn(page);
    const sent = [];
    await page.route("**/api/community/report", (route) => {
      sent.push(route.request().postDataJSON().id);
      return route.fulfill({ status: 410, contentType: "application/json", body: JSON.stringify({ deviceDeleted: true }) });
    });
    const deviceId = await page.evaluate(() => communityDeviceId());
    await holdReport(page, "stale-1", deviceId);
    await holdReport(page, "stale-2", deviceId);
    await page.evaluate(() => outboxFlush());
    await expect.poll(() => page.evaluate(async () => (await outboxList()).length)).toBe(0);
    await expect.poll(() => page.evaluate(() => communityDeviceId())).not.toBe(deviceId);
    expect(sent).toEqual(["stale-1"]);
    expect(await stillHeld(page, "stale-")).toBe(false);
  });

  test("while one tab is deleting the account, another tab sends nothing that is queued", async ({ page, context }) => {
    const { posted, release } = await openSignedIn(page, { hold: true });
    const other = await context.newPage();
    const sent = [];
    await openSignedIn(other);
    await other.route("**/api/community/report", (route) => { sent.push(route.request().postDataJSON().id); return route.abort(); });
    await askToDelete(page);
    await confirmDelete(page);
    await expect(page.getByRole("button", { name: "Deleting…" })).toBeVisible();
    // The button says so before the queue is held: the request itself only goes out once it is.
    await expect.poll(() => posted.length).toBe(1);
    await other.evaluate(async () => {
      await outboxAdd({ id: "from-other-tab", url: "/api/community/report", payload: { id: "from-other-tab", deviceId: communityDeviceId() } });
      await outboxFlush();
    });
    expect(sent).toEqual([]);
    release();
    await expect(page.locator("#settingsAccount")).toContainText(DONE_TEXT);
    await expect.poll(() => other.evaluate(async () => (await outboxList()).length)).toBe(0);
    expect(sent).toEqual([]);
  });

  test("merged sign-ins used on one browser are both forgotten", async ({ page }) => {
    await openSignedIn(page, { answers: [{ deleted: true, accounts: ["acct-aaaa", "acct-merged"], devices: [] }] });
    await page.route("**/api/community/report", (route) => route.abort());
    // The browser's first id was linked by the sign-in since merged away; this sign-in has its own.
    const ids = await page.evaluate(() => {
      const primary = communityPrimaryDeviceId();
      const own = communityRandomId();
      localStorage.setItem("ff-community-account-devices-v1", JSON.stringify({ "acct-aaaa": own, "acct-merged": primary, "acct-someone-else": "someone_elses_device_id" }));
      localStorage.setItem("ff-community-linked-v1", `${own}|acct-aaaa`);
      return { primary, own };
    });
    await holdReport(page, "merged-away-report", ids.primary);
    await holdReport(page, "own-report", ids.own);
    await holdReport(page, "neighbour-report", "someone_elses_device_id");
    await askToDelete(page);
    await confirmDelete(page);
    await expect(page.locator("#settingsAccount")).toContainText(DONE_TEXT);
    expect(await stillHeld(page, "merged-away-report")).toBe(false);
    expect(await stillHeld(page, "own-report")).toBe(false);
    expect(await stillHeld(page, "neighbour-report")).toBe(true);
    expect(await page.evaluate(async () => (await outboxList()).map((item) => item.id))).toEqual(["neighbour-report"]);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("ff-community-account-devices-v1")))).toEqual({ "acct-someone-else": "someone_elses_device_id" });
  });

  test("when this device cannot be linked to the account, nothing is deleted or forgotten", async ({ page }) => {
    const { posted } = await openSignedIn(page);
    await page.route("**/api/auth/link", (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }));
    await page.evaluate(() => localStorage.removeItem("ff-community-linked-v1"));
    const deviceId = await page.evaluate(() => communityDeviceId());
    await page.route("**/api/community/report", (route) => route.abort());
    await holdReport(page, "unlinked-report", deviceId);
    await askToDelete(page);
    await confirmDelete(page);
    await expect(page.locator("#settingsAccount")).toContainText(FAILED_TEXT);
    expect(posted).toEqual([]);
    expect(await stillHeld(page, "unlinked-report")).toBe(true);
  });

  test("a deletion whose answer is lost is still reported as deleted once the account check says so", async ({ page }) => {
    await openSignedIn(page);
    let gone = false;
    await page.route("**/api/auth/me", (route) =>
      route.fulfill(json(gone ? { signedIn: false, accountDeleted: true, accounts: ["acct-aaaa"], devices: [] } : { signedIn: true, name: "Sam", account: "acct-aaaa" })));
    await page.route("**/api/auth/delete-account", (route) => { gone = true; return route.abort(); });
    await askToDelete(page);
    await confirmDelete(page);
    await expect(page.locator("#settingsAccount")).toContainText(DONE_TEXT);
    await expect(page.locator("#settingsAccount")).not.toContainText("Your sign-in ended");
  });

  test("when nobody can say whether the account was deleted, the queue stays held until the account check answers", async ({ page }) => {
    await openSignedIn(page);
    let down = false;
    const sent = [];
    await page.route("**/api/auth/me", (route) => (down ? route.abort() : route.fulfill(json({ signedIn: true, name: "Sam", account: "acct-aaaa" }))));
    await page.route("**/api/auth/delete-account", (route) => { down = true; return route.abort(); });
    await page.route("**/api/community/report", (route) => {
      sent.push(route.request().postDataJSON().id);
      return route.fulfill(json({ ok: true, ts: Date.now() }));
    });
    await askToDelete(page);
    await confirmDelete(page);
    await expect(page.locator("#settingsAccount")).toContainText(FAILED_TEXT);
    await page.evaluate(async () => {
      await outboxAdd({ id: "waiting", url: "/api/community/report", payload: { id: "waiting", deviceId: communityDeviceId() } });
      await outboxFlush();
    });
    // A reload keeps the hold.
    await page.reload();
    await page.waitForFunction(() => typeof outboxFlush === "function" && typeof communityDeviceId === "function");
    await page.evaluate(() => outboxFlush());
    expect(sent).toEqual([]);
    down = false;
    await page.evaluate(() => outboxFlush());
    await expect.poll(() => sent).toEqual(["waiting"]);
  });

  test("a deleted account elsewhere leaves this browser's own anonymous reports when the server names other devices", async ({ page }) => {
    await openSignedIn(page);
    await page.route("**/api/community/report", (route) => route.abort());
    const own = await page.evaluate(() => {
      localStorage.removeItem("ff-community-account-devices-v1");
      return communityPrimaryDeviceId();
    });
    await holdReport(page, "anonymous-report", own);
    await page.route("**/api/auth/me", (route) =>
      route.fulfill(json({ signedIn: false, accountDeleted: true, accounts: ["acct-aaaa"], devices: ["0".repeat(32)] })));
    await page.evaluate(() => communityRefreshAccount());
    expect(await page.evaluate(() => communityDeviceId())).toBe(own);
    expect(await stillHeld(page, "anonymous-report")).toBe(true);
    expect(await page.evaluate(async () => (await outboxList()).map((item) => item.id))).toEqual(["anonymous-report"]);
  });

  test("a deleted account with no devices leaves this browser's own anonymous reports", async ({ page }) => {
    await openSignedIn(page);
    await page.route("**/api/community/report", (route) => route.abort());
    const own = await page.evaluate(() => {
      localStorage.removeItem("ff-community-account-devices-v1");
      return communityPrimaryDeviceId();
    });
    await holdReport(page, "anonymous-report", own);
    await page.route("**/api/auth/me", (route) =>
      route.fulfill(json({ signedIn: false, accountDeleted: true, accounts: ["acct-aaaa"], devices: [] })));
    await page.evaluate(() => communityRefreshAccount());
    expect(await page.evaluate(() => communityDeviceId())).toBe(own);
    expect(await stillHeld(page, "anonymous-report")).toBe(true);
  });

  test("a recovery code restored in another tab replaces the spare id this tab had taken", async ({ page, context }) => {
    await openSignedIn(page);
    await page.route("**/api/auth/me", (route) => route.fulfill(json({ signedIn: false })));
    await page.evaluate(async () => {
      await communityRefreshAccount();
      localStorage.setItem("ff-community-account-devices-v1", JSON.stringify({ "acct-someone-else": communityPrimaryDeviceId() }));
      await communityForgetDevices(new Set(["some_deleted_device_id"]));
    });
    const spare = await page.evaluate(() => communityDeviceId());
    expect(spare).not.toBe(await page.evaluate(() => communityPrimaryDeviceId()));
    const other = await context.newPage();
    await openAccess(other, { community: true });
    const code = "restoredid1234567890abcd";
    await other.route("**/api/community/**", (route) =>
      route.fulfill(json({ reports: [{ id: "r1", kind: "tree", target: "tree:1", status: "VERIFIED", ts: 1 }] })));
    await other.evaluate(async (code) => {
      const input = document.createElement("input");
      input.id = "communityRestoreInput";
      input.value = code;
      document.body.prepend(input);
      await communityRestore();
    }, code);
    await expect.poll(() => page.evaluate(() => communityDeviceId())).toBe(code);
  });

  // Someone else's account made this browser's first id; the signed-in person has their own. Their report is refused
  // because that id was deleted, and they press Send again.
  for (const [name, afterwards] of [
    ["their account has gone", (route) => route.fulfill(json({ signedIn: false, accountDeleted: true, accounts: ["acct-aaaa"], devices: [] }))],
    ["they are still signed in", (route) => route.fulfill(json({ signedIn: true, name: "Sam", account: "acct-aaaa" }))],
    ["the account check cannot be reached", (route) => route.abort()],
  ]) {
    test(`on a shared browser a report sent again after a deleted-device refusal is not filed as someone else, when ${name}`, async ({ page }) => {
      await openSignedIn(page);
      const ids = await page.evaluate(() => {
        const primary = communityPrimaryDeviceId();
        const own = communityRandomId();
        localStorage.setItem("ff-community-account-devices-v1", JSON.stringify({ "acct-someone-else": primary, "acct-aaaa": own }));
        localStorage.setItem("ff-community-linked-v1", `${own}|acct-aaaa`);
        return { primary, own };
      });
      await page.route("**/api/auth/me", afterwards);
      await page.route("**/api/auth/link", (route) => route.fulfill(json({ ok: true })));
      const filed = [];
      await page.route("**/report-missing-data", (route) => {
        filed.push(route.request().postDataJSON().deviceId);
        return filed.length === 1
          ? route.fulfill({ status: 410, contentType: "application/json", body: JSON.stringify({ deviceDeleted: true }) })
          : route.fulfill(json({ ok: true }));
      });
      const send = (requestId) => page.evaluate((requestId) => sendOrQueueReport({ requestId, reportType: "feedback", details: "Hello" }).then(() => true), requestId);
      await send("first-try");
      await send("second-try");
      expect(filed[0]).toBe(ids.own);
      expect(filed).toHaveLength(2);
      expect([ids.primary, ids.own]).not.toContain(filed[1]);
    });
  }

  test("the privacy page says a report sent while deleting may already be public and how to have it removed", async ({ page }) => {
    await page.goto("/terms.html");
    await expect(page.getByRole("listitem").filter({ hasText: "Something whose sending was never confirmed, or that you sent while deleting your account, may already be public. Email us and we will remove it." })).toBeVisible();
  });

  test("the privacy page says how long sign-in identifiers are kept, merged or not", async ({ page }) => {
    await page.goto("/terms.html");
    await expect(page.getByRole("listitem").filter({ hasText: "Merging sign-ins" })).toContainText("This record has no time limit: we keep it until your account has been deleted.");
    await expect(page.locator("p").filter({ hasText: "If a deletion cannot finish" })).toContainText("whether or not you have merged sign-ins");
    await expect(page.locator("p").filter({ hasText: "If a deletion cannot finish" })).toContainText("for up to about 31 days after your last attempt");
  });

  // `message`, where the state ends in one, must be on screen in the picture: the Delete account block is scrolled to last.
  async function snapshotDelete(page, name, message = "") {
    await page.locator("#settingsAccount").scrollIntoViewIfNeeded();
    await page.locator("#settingsDelete").scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    if (name === "settings-delete-account-done.png" || name === "settings-delete-account-signin-ended.png") {
      // Prior scroll is accidental; both outcomes must use the same account-section framing.
      await page.locator("#settingsAccount").evaluate(el => el.scrollIntoView({ block: "start", behavior: "instant" }));
    }
    await settleMapIconsAndDraw(page);
    if (message) await expect(page.locator("#settingsAccount").getByText(message).last()).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveScreenshot(name, { fullPage: false, mask: [page.locator("#appVersionDisplay")] });
  }

  const deleteButton = (page) => page.locator("#settingsAccount").getByRole("button", { name: "Delete account" });
  const deleteDialog = (page) => page.getByRole("alertdialog", { name: "Delete your account?" });

  test("snapshot: settings delete account button", async ({ page }) => {
    await openSignedIn(page);
    await expect(deleteButton(page)).toBeEnabled();
    await expect(deleteDialog(page)).toBeHidden();
    await snapshotDelete(page, "settings-delete-account-button.png");
  });

  test("snapshot: settings delete account confirm", async ({ page }) => {
    await openSignedIn(page);
    await askToDelete(page);
    await expect(deleteDialog(page)).toContainText(CONFIRM_TEXT);
    await expect(page.getByRole("button", { name: "Yes, delete it" })).toBeEnabled();
    await snapshotDelete(page, "settings-delete-account-confirm.png");
  });

  test("snapshot: settings delete account deleting", async ({ page }) => {
    await openSignedIn(page, { hold: true });
    await askToDelete(page);
    await confirmDelete(page);
    await expect(page.getByRole("button", { name: "Deleting…" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Keep it" })).toBeDisabled();
    await snapshotDelete(page, "settings-delete-account-deleting.png");
  });

  test("snapshot: settings delete account sign-in ended", async ({ page }) => {
    await openSignedIn(page);
    let ended = false;
    await page.route("**/api/auth/me", (route) =>
      route.fulfill(json(ended ? { signedIn: false } : { signedIn: true, name: "Sam", account: "acct-aaaa" })));
    await page.route("**/api/auth/delete-account", (route) => {
      ended = true;
      return route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
    });
    await askToDelete(page);
    await confirmDelete(page);
    await expect(page.locator("#settingsAccount")).toContainText("Your sign-in ended. Sign in again to delete your account.");
    await snapshotDelete(page, "settings-delete-account-signin-ended.png", "Your sign-in ended. Sign in again to delete your account.");
  });

  test("snapshot: settings delete account offline", async ({ page, context }) => {
    await openSignedIn(page);
    await context.setOffline(true);
    await expect(deleteButton(page)).toBeDisabled();
    await expect(page.locator("#settingsAccount")).toContainText(OFFLINE_DELETE);
    await snapshotDelete(page, "settings-delete-account-offline.png", OFFLINE_DELETE);
  });

  test("snapshot: settings delete account offline with the question open", async ({ page, context }) => {
    await openSignedIn(page);
    await askToDelete(page);
    await context.setOffline(true);
    await expect(page.getByRole("button", { name: "Yes, delete it" })).toBeDisabled();
    await expect(deleteDialog(page)).toBeVisible();
    await expect(page.locator("#settingsAccount")).toContainText(OFFLINE_DELETE);
    await snapshotDelete(page, "settings-delete-account-offline-confirm.png", OFFLINE_DELETE);
  });

  test("snapshot: settings delete account done", async ({ page }) => {
    await openSignedIn(page);
    await askToDelete(page);
    await confirmDelete(page);
    await expect(page.locator("#settingsAccount")).toContainText(DONE_TEXT);
    await snapshotDelete(page, "settings-delete-account-done.png", DONE_TEXT);
  });

  test("snapshot: settings delete account failed", async ({ page }) => {
    await openSignedIn(page, { answers: [{ status: 503, deleted: false }] });
    await askToDelete(page);
    await confirmDelete(page);
    await expect(page.locator("#settingsAccount")).toContainText(FAILED_TEXT);
    await snapshotDelete(page, "settings-delete-account-failed.png", FAILED_TEXT);
  });

  // A phone's sheet shows too little with Troubleshooting open to hold all the credits.
  test("snapshot: settings map data credits", async ({ page }) => {
    await openAccess(page, { community: true });
    const credit = (text) => page.locator(".settings-description", { hasText: text });
    await credit("Environment Agency information").evaluate((line) => line.scrollIntoView({ block: "start" }));
    for (const text of ["Environment Agency information", "Epping Forest District Council", "Forestry Commission"]) await expect(credit(text)).toBeInViewport({ ratio: 1 });
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("settings-data-credits.png", { mask: [page.locator("#appVersionDisplay")] });
  });

  test("snapshot: settings troubleshooting open", async ({ page }) => {
    await openAccess(page, { community: true });
    await page.locator("#settingsTroubleshooting summary").click();
    await expect(page.locator("#refreshDataButton")).toBeVisible();
    await page.locator("#settingsTroubleshooting").scrollIntoViewIfNeeded();
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot("settings-troubleshooting-open.png", {
      fullPage: false,
      mask: [page.locator("#appVersionDisplay")],
    });
  });
});

test.describe("?nuke URL parameter", () => {
  // Stubbed before the app boots so the safe update check can be observed. The log lives in
  // sessionStorage and therefore survives any navigation caused by an applied update.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      const record = (entry) => {
        const log = JSON.parse(sessionStorage.getItem("refresh-log") || "[]");
        log.push(entry);
        sessionStorage.setItem("refresh-log", JSON.stringify(log));
      };
      const names = ["forest-finds-app-v99", "forest-finds-data-v9", "another-apps-cache-v1"];
      Object.defineProperty(window, "caches", {
        configurable: true,
        value: {
          keys: async () => names.slice(),
          delete: async (name) => { record(`deleted:${name}`); return true; },
          match: async () => undefined,
        },
      });
      if (navigator.serviceWorker) {
        const serviceWorker = navigator.serviceWorker;
        const controller = { postMessage: (message) => {
          record(`message:${message.type}`);
          if (message.type === "SYNC_DATA" && !window.__nukeSyncSilent) {
            setTimeout(() => serviceWorker.dispatchEvent(new MessageEvent("message", {
              data: { type: "DATA_SYNC_COMPLETE", requestId: message.requestId, ok: !window.__nukeSyncFails, changed: 0, failed: 0 },
            })), 0);
          }
        } };
        serviceWorker.getRegistrations = async () => [{ unregister: async () => { record("unregistered"); return true; } }];
        Object.defineProperty(serviceWorker, "controller", { configurable: true, value: controller });
        Object.defineProperty(serviceWorker, "ready", {
          configurable: true,
          value: Promise.resolve({ waiting: null, installing: null, update: async () => {} }),
        });
      }
      Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
    });
  });

  test("refreshes the app after a complete data download and returns to the URL without the flag", async ({ page }) => {
    await page.goto("/nearby?nuke=all&show=trees");
    await page.waitForFunction(
      () => JSON.parse(sessionStorage.getItem("refresh-log") || "[]").length > 0,
      null,
      { timeout: 20_000 }
    );
    await expect.poll(() => new URL(page.url()).searchParams.has("nuke")).toBe(false);
    const log = await page.evaluate(() => JSON.parse(sessionStorage.getItem("refresh-log") || "[]"));
    expect(log).toContain("message:SYNC_DATA");
    expect(log).toContain("deleted:forest-finds-app-v99");
    expect(log).toContain("deleted:forest-finds-data-v9");
    expect(log).toContain("unregistered");
    expect(log).not.toContain("deleted:another-apps-cache-v1");
    expect(new URL(page.url()).searchParams.get("show")).toBe("trees");
  });

  test("keeps the cached app and worker when the data download fails", async ({ page }) => {
    await page.addInitScript(() => { window.__nukeSyncFails = true; });
    await page.goto("/nearby?nuke=all&show=trees");
    await page.waitForFunction(
      () => JSON.parse(sessionStorage.getItem("refresh-log") || "[]").includes("message:SYNC_DATA"),
      null,
      { timeout: 20_000 }
    );
    await expect.poll(() => new URL(page.url()).searchParams.has("nuke")).toBe(false);
    await expect(page.locator("#settingsToggle")).toBeVisible();
    const log = await page.evaluate(() => JSON.parse(sessionStorage.getItem("refresh-log") || "[]"));
    expect(log.filter((entry) => entry.startsWith("deleted:") || entry === "unregistered")).toEqual([]);
    expect(new URL(page.url()).pathname).toBe("/nearby");
    expect(new URL(page.url()).searchParams.get("show")).toBe("trees");
  });

  const REFRESH_NOTICE = "We couldn't update the app just now, so you're still on the version you had. Try again when you have a better connection.";

  test("tells the reader the app was not updated when the data download times out, then clears on a reload", async ({ page }) => {
    // The worker never answers, so only the 20 second timeout can end the wait; the fake clock
    // jumps it rather than the test sleeping.
    await page.addInitScript(() => { window.__nukeSyncSilent = true; });
    await page.clock.install();
    await page.goto("/nearby?nuke=all");
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem("refresh-log") || "[]").includes("message:SYNC_DATA"));
    await page.clock.fastForward(20_000);
    const notice = page.locator("#refreshNotice");
    await expect(notice).toBeVisible();
    await expect(notice).toHaveText(REFRESH_NOTICE);
    expect(new URL(page.url()).pathname).toBe("/nearby");
    await notice.click();
    await expect(notice).toBeHidden();
    await page.reload();
    await expect(page.locator("#settingsToggle")).toBeVisible();
    await expect(notice).toBeHidden();
  });

  test("says nothing about the update when the refresh succeeded", async ({ page }) => {
    await setup(page, "/nearby?nuke=all");
    // setup() resolves only once boot has finished, which is when the notice would have been shown.
    expect(new URL(page.url()).searchParams.has("nuke")).toBe(false);
    await expect(page.locator("#refreshNotice")).toBeHidden();
  });

  test("the app not updated notice can be dismissed with Escape", async ({ page }) => {
    await page.addInitScript(() => { window.__nukeSyncFails = true; });
    // A fake clock keeps the six second auto dismiss from hiding the notice before Escape does.
    await page.clock.install();
    await page.goto("/nearby?nuke=all");
    const notice = page.locator("#refreshNotice");
    await expect(notice).toBeVisible();
    // A second ahead, so the round trip to pauseAt cannot leave the target in the past.
    const pauseTime = await page.evaluate(() => Date.now() + 1000);
    await page.clock.pauseAt(pauseTime);
    await expect(notice).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(notice).toBeHidden();
  });

  test("snapshot: app not updated notice", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => { window.__nukeSyncFails = true; });
    await page.goto("/nearby?nuke=all");
    const notice = page.locator("#refreshNotice");
    await expect(notice).toBeVisible();
    // The map behind the notice can take longer to load than the six second auto dismiss, so that one timer is
    // cancelled and the capture waits for the finished map. A paused fake clock would freeze that loading.
    await page.evaluate(() => clearTimeout(els.refreshNotice._dismissTimer));
    await waitForMapData(page);
    await waitForNearbyListStable(page);
    await settleMapIconsAndDraw(page);
    await expect(notice).toBeVisible();
    await expect(page).toHaveScreenshot("app-not-updated-notice.png", { fullPage: false });
  });

  test("default ?nuke=true keeps stored data and cookies and skips the data download", async ({ page }) => {
    await page.goto("/nearby");
    await expect(page.locator("#settingsToggle")).toBeVisible();
    await page.evaluate(() => {
      localStorage.setItem("nuke-sentinel", "1");
      document.cookie = "nuke-sentinel=1; path=/";
    });
    await page.goto("/nearby?nuke=true&show=trees");
    await expect.poll(() => new URL(page.url()).searchParams.has("nuke")).toBe(false);
    await expect(page.locator("#settingsToggle")).toBeVisible();
    const left = await page.evaluate(() => ({
      storage: localStorage.getItem("nuke-sentinel"),
      cookie: document.cookie.includes("nuke-sentinel"),
    }));
    expect(left.storage).toBe("1");
    expect(left.cookie).toBe(true);
  });

  test("default ?nuke=true does not wait for a data download, so a slow connection cannot hold it up", async ({ page }) => {
    // The worker never answers a data download; the light refresh must finish regardless, with no
    // 20 second wait and no "not updated" notice.
    await page.addInitScript(() => { window.__nukeSyncSilent = true; });
    await page.goto("/nearby?nuke=true");
    await page.waitForFunction(
      () => JSON.parse(sessionStorage.getItem("refresh-log") || "[]").includes("unregistered"),
      null,
      { timeout: 5_000 }
    );
    await expect.poll(() => new URL(page.url()).searchParams.has("nuke")).toBe(false);
    await expect(page.locator("#settingsToggle")).toBeVisible();
    await expect(page.locator("#refreshNotice")).toBeHidden();
  });

  test("default ?nuke=true removes the app shell and worker but keeps the data cache", async ({ page }) => {
    await page.goto("/nearby?nuke=true");
    await page.waitForFunction(
      () => JSON.parse(sessionStorage.getItem("refresh-log") || "[]").includes("unregistered"),
      null,
      { timeout: 20_000 }
    );
    await expect.poll(() => new URL(page.url()).searchParams.has("nuke")).toBe(false);
    const log = await page.evaluate(() => JSON.parse(sessionStorage.getItem("refresh-log") || "[]"));
    expect(log).toContain("deleted:forest-finds-app-v99");
    expect(log).toContain("unregistered");
    expect(log).not.toContain("deleted:forest-finds-data-v9");
    expect(log).not.toContain("deleted:another-apps-cache-v1");
  });

  test("forgets stored data and cookies so the next visit is a brand-new user", async ({ page }) => {
    await page.goto("/nearby");
    await expect(page.locator("#settingsToggle")).toBeVisible();
    await page.evaluate(() => {
      localStorage.setItem("nuke-sentinel", "1");
      document.cookie = "nuke-sentinel=1; path=/";
    });
    await page.goto("/nearby?nuke=all");
    await expect.poll(() => new URL(page.url()).searchParams.has("nuke")).toBe(false);
    await expect(page.locator("#settingsToggle")).toBeVisible();
    const left = await page.evaluate(() => ({
      storage: localStorage.getItem("nuke-sentinel"),
      cookie: document.cookie.includes("nuke-sentinel"),
    }));
    expect(left).toEqual({ storage: null, cookie: false });
  });

  test("default ?nuke=true also returns to the page that was opened without the flag", async ({ page }) => {
    await page.goto("/find/the-plume-of-feathers/?nuke=true&x=1#top");
    await expect.poll(() => new URL(page.url()).searchParams.has("nuke")).toBe(false);
    await expect.poll(() => new URL(page.url()).pathname).toBe("/find/the-plume-of-feathers/");
    expect(new URL(page.url()).searchParams.has("nukeReturnPath")).toBe(false);
  });

  test("returns to the page that was opened, not always Nearby", async ({ page }) => {
    await page.goto("/settings?nuke=all&x=1");
    await expect.poll(() => new URL(page.url()).searchParams.has("nuke")).toBe(false);
    await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/settings\/?$/);
    expect(new URL(page.url()).searchParams.get("x")).toBe("1");
    expect(new URL(page.url()).searchParams.has("nukeReturnPath")).toBe(false);

    await page.goto("/find/the-plume-of-feathers/?nuke=all&x=1#top");
    await expect.poll(() => new URL(page.url()).searchParams.has("nuke")).toBe(false);
    await expect.poll(() => new URL(page.url()).pathname).toBe("/find/the-plume-of-feathers/");
    expect(new URL(page.url()).searchParams.get("x")).toBe("1");
    expect(new URL(page.url()).searchParams.has("nukeReturnPath")).toBe(false);
    expect(new URL(page.url()).hash).toBe("#top");
  });

  for (const [label, value] of [
    ["a protocol-relative URL", "//evil.example/steal"],
    ["a backslash host", "/\\evil.example"],
    ["a control character", "/a\tb"],
    ["the recovery page itself", "/nuke.html"],
    ["the recovery page with a trailing slash", "/nuke.html/"],
    ["an unparseable host", "//["],
    ["a bare scheme", "http://"],
    ["an empty host with a port", "//:"],
    ["the recovery page in capitals", "/NUKE.HTML"],
    ["the recovery page with an encoded slash", "/nuke.html%2F"],
    ["the recovery page with a path parameter", "/nuke.html;a"],
    ["the recovery page with an encoded dot", "/nuke.html%2e"],
    ["the recovery page with an encoded newline", "/nuke.html%0a"],
    ["a malformed percent escape", "/%zz"],
    ["no return path", null],
  ]) {
    for (const flag of ["true", "all"]) {
      test(`falls back to Nearby for ${label} (nuke=${flag})`, async ({ page, baseURL }) => {
        // The app tidies unknown query parameters once it has booted, so read the URL the recovery
        // page redirected to rather than whatever the address bar settles on afterwards.
        const landed = [];
        page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) landed.push(frame.url()); });
        const query = new URLSearchParams({ nuke: flag, x: "1" });
        if (value !== null) query.set("nukeReturnPath", value);
        await page.goto(`/nuke.html?${query}#top`);
        await expect.poll(() => landed.some((href) => !new URL(href).pathname.startsWith("/nuke.html"))).toBe(true);
        const url = new URL(landed.find((href) => !new URL(href).pathname.startsWith("/nuke.html")));
        expect(url.hostname).toBe(new URL(baseURL).hostname);
        expect(url.pathname).toBe("/nearby");
        expect(url.searchParams.get("x")).toBe("1");
        expect(url.searchParams.has("nuke")).toBe(false);
        expect(url.searchParams.has("nukeReturnPath")).toBe(false);
      });
    }
  }

  test("a page without the flag clears nothing", async ({ page }) => {
    await page.goto("/nearby");
    await expect(page.locator("#settingsToggle")).toBeVisible();
    const log = await page.evaluate(() => JSON.parse(sessionStorage.getItem("refresh-log") || "[]"));
    // A normal boot now performs its background data/update check, so SYNC_DATA is expected;
    // this test is specifically about the nuke recovery path not clearing or unregistering.
    expect(log.filter((entry) => entry.startsWith("deleted:") || entry.startsWith("unregistered"))).toEqual([]);
  });
});


test.describe("Settings 3D view row (iPhone browsers)", () => {
  async function openSettings(page, { compass }) {
    await page.route("**/api/features**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ community: true }) }));
    await page.route("**/api/auth/me", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ signedIn: false }) }));
    await page.addInitScript((stored) => {
      if (!window.DeviceOrientationEvent) window.DeviceOrientationEvent = class {};
      window.DeviceOrientationEvent.requestPermission = () => Promise.resolve("denied");
      if (stored) localStorage.setItem("forest-finds-compass-permission-v1", stored);
    }, compass);
    await setup(page);
    await page.click("#settingsToggle");
    await expect(page.locator("#settingsWalkMins")).toBeVisible();
  }

  async function snapshotSettings(page, name) {
    await waitForUiToSettle(page);
    await settleMapIconsAndDraw(page);
    await expect(page).toHaveScreenshot(name, {
      fullPage: false,
      mask: [page.locator("#appVersionDisplay")],
    });
  }

  test("snapshot: settings 3D view offer", async ({ page }) => {
    await openSettings(page, { compass: null });
    const button = page.getByRole("button", { name: "Turn on 3D view" });
    await button.scrollIntoViewIfNeeded();
    await expect(button).toBeVisible();
    await snapshotSettings(page, "settings-3d-view-offer.png");
  });

  test("snapshot: settings 3D view turned down", async ({ page }) => {
    await openSettings(page, { compass: "denied" });
    const note = page.getByText("Motion access was turned down.");
    await note.scrollIntoViewIfNeeded();
    await expect(note).toBeVisible();
    await snapshotSettings(page, "settings-3d-view-turned-down.png");
  });
});
