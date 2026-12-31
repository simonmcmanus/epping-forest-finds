/*
 * Marketing homepage only. Progressive enhancement: the page's copy and the
 * sign-up form work with JavaScript disabled. This adds a quiet scroll reveal
 * and upgrades the sign-up submit to an async call so the visitor stays on the
 * page. See spec/spec-marketing.md §5.
 */

 // The editions index is generated with every report build. Read its first row,
// then its report, so this static homepage can show the newest Ledger without
// duplicating editorial facts that would go stale between weekly runs.
(function () {
  "use strict";

  var preview = document.getElementById("ledgerLatest");
  var latestLink = document.getElementById("latestLedgerLink");
  if (!preview || !latestLink || !window.fetch || !window.DOMParser) return;

  function addStory(list, card, section, label) {
    var item = document.createElement("li");
    item.className = "ledger-story";
    var category = document.createElement("span");
    category.className = "ledger-story-type";
    category.textContent = label;
    var title = document.createElement("h3");
    var link = document.createElement("a");
    link.href = latestLink.pathname + section;
    link.textContent = card.querySelector("h3").textContent.trim();
    title.appendChild(link);
    var meta = document.createElement("p");
    meta.className = "ledger-story-meta";
    var status = card.querySelector(".status-label");
    if (status) {
      var date = document.createElement("span");
      date.className = "ledger-story-status";
      date.textContent = status.textContent.trim();
      meta.appendChild(date);
    }
    var place = card.querySelector(".addr");
    if (place) {
      var location = document.createElement("span");
      location.textContent = place.textContent.trim();
      meta.appendChild(location);
    }
    item.append(category, title, meta);
    list.appendChild(item);
  }

  fetch("/reports/")
    .then(function (response) {
      if (!response.ok) throw new Error("Ledger index unavailable");
      return response.text();
    })
    .then(function (source) {
      var index = new DOMParser().parseFromString(source, "text/html");
      var edition = index.querySelector(".report-link");
      if (!edition) throw new Error("No editions published");
      var editionUrl = new URL(edition.getAttribute("href"), window.location.origin + "/reports/").pathname;
      var date = edition.querySelector(".report-name");
      latestLink.href = editionUrl;
      var exampleLink = document.getElementById("ledgerExampleLink");
      if (exampleLink) exampleLink.href = editionUrl;
      return fetch(editionUrl).then(function (response) {
        if (!response.ok) throw new Error("Latest edition unavailable");
        return response.text();
      }).then(function (reportSource) {
        return { date: date && date.textContent.trim(), report: new DOMParser().parseFromString(reportSource, "text/html") };
      });
    })
    .then(function (latest) {
      var report = latest.report;
      var stories = document.createElement("ul");
      stories.className = "ledger-stories";
      var sections = [["#businesses", "Local find"], ["#road", "Plan your visit"], ["#event", "Coming up"]];
      // the first item of each section, then second ones, so that there are three even in a week without an event
      for (var turn = 0; turn < 3; turn += 1) {
        sections.forEach(function (section) {
          var card = report.querySelectorAll(section[0] + " .card")[turn];
          if (card && stories.children.length < 3) addStory(stories, card, section[0], section[1]);
        });
      }
      if (!stories.children.length) throw new Error("No preview stories");
      var date = document.createElement("p");
      date.className = "ledger-latest-date";
      date.textContent = latest.date || "This week";
      preview.replaceChildren(date, stories);
      preview.hidden = false; // the markup ships hidden: only a real edition is ever shown
    })
    .catch(function () {
      preview.hidden = true;
    });
})();

// Scroll reveal: blocks fade up gently as they enter the viewport. Skipped for
// reduced-motion visitors and browsers without IntersectionObserver, so nothing
// is ever hidden that cannot be shown.
(function () {
  "use strict";

  if (!("IntersectionObserver" in window)) return;
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  var targets = document.querySelectorAll(".rest-card");

  function settle(el) {
    el.classList.remove("reveal", "is-in");
    el.style.transitionDelay = "";
  }

  var observer = new IntersectionObserver(function (entries) {
    entries.forEach(function (entry) {
      if (!entry.isIntersecting) return;
      var el = entry.target;
      observer.unobserve(el);
      el.classList.add("is-in");
      // Once in place, drop the reveal classes so hover styles take over.
      el.addEventListener("transitionend", function done(event) {
        if (event.target !== el || event.propertyName !== "transform") return;
        el.removeEventListener("transitionend", done);
        settle(el);
      });
    });
  }, { rootMargin: "0px 0px -8% 0px" });

  Array.prototype.forEach.call(targets, function (el) {
    // The second card of a row arrives just after the first.
    var delay = (Array.prototype.indexOf.call(el.parentNode.children, el) % 2) * 90;
    if (delay) el.style.transitionDelay = delay + "ms";
    el.classList.add("reveal");
    observer.observe(el);
  });
})();

// A link to a question opens it.
(function () {
  "use strict";

  function openLinked() {
    var question = /^#faq-[a-z-]+$/.test(location.hash) && document.querySelector(location.hash);
    if (question) question.open = true;
  }
  openLinked();
  window.addEventListener("hashchange", openLinked);
})();

(function () {
  "use strict";

  var form = document.getElementById("signupForm");
  if (!form) return;

  var message = document.getElementById("formMsg");
  var emailField = document.getElementById("email");
  var entry = document.getElementById("signupEntry");
  var stage = document.getElementById("signupStage");
  var confirmation = document.getElementById("signupConfirmation");
  var pending = false;
  var honeypot = document.getElementById("website");
  var ledgerBox = document.getElementById("ledger");
  var submitButton = form.querySelector("button[type=submit]");

  function say(text, kind) {
    if (!message) return;
    message.textContent = text;
    message.className = "form-msg" + (kind ? " is-" + kind : "");
  }

  function finishSending() {
    pending = false;
    form.removeAttribute("aria-busy");
    if (submitButton) submitButton.disabled = false;
  }

  async function showConfirmation(ledger) {
    // Each answer has its own paragraph; the heading is described by the one shown.
    var ledgerText = document.getElementById("confirmationInstructions");
    var betaText = document.getElementById("confirmationBeta");
    ledgerText.hidden = !ledger;
    betaText.hidden = ledger;
    document.getElementById("confirmationHeading").setAttribute("aria-describedby", (ledger ? ledgerText : betaText).id);
    var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var animate = !reduceMotion && typeof stage.animate === "function";
    var oldHeight = stage.getBoundingClientRect().height;
    if (animate) {
      await entry.animate(
        [{ opacity: 1, transform: "translateY(0)" }, { opacity: 0, transform: "translateY(-4px)" }],
        { duration: 140, easing: "ease-out" }
      ).finished.catch(function () {});
    }
    entry.hidden = true;
    confirmation.hidden = false;
    form.removeAttribute("aria-busy");
    form.reset();
    if (animate) {
      stage.animate(
        [{ height: oldHeight + "px" }, { height: stage.getBoundingClientRect().height + "px" }],
        { duration: 420, easing: "cubic-bezier(.2,.7,.2,1)" }
      );
    }
    var heading = document.getElementById("confirmationHeading");
    heading.focus({ preventScroll: true });
    var bounds = confirmation.getBoundingClientRect();
    if (bounds.top < 0 || bounds.bottom > window.innerHeight) {
      confirmation.scrollIntoView({ block: "center", behavior: reduceMotion ? "instant" : "smooth" });
    }
  }

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    if (pending) return;

    var email = (emailField && emailField.value ? emailField.value : "").trim();
    if (!email) {
      say("Please enter your email address.", "error");
      if (emailField) emailField.focus();
      return;
    }
    if (!emailField.validity.valid) {
      say("Please enter a valid email address.", "error");
      emailField.focus();
      return;
    }

    var ledger = Boolean(ledgerBox && ledgerBox.checked);
    pending = true;
    form.setAttribute("aria-busy", "true");
    if (submitButton) submitButton.disabled = true;
    say("Sending…");

    fetch("/api/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: email,
        consent: true,
        website: honeypot ? honeypot.value : "",
        // Left out altogether when unticked.
        ledger: ledger || undefined,
      }),
    })
      .then(function (response) {
        return response.json().then(function (body) {
          return { ok: response.ok, body: body || {} };
        });
      })
      .then(function (result) {
        if (!result.ok) {
          say(result.body.error || "Something went wrong. Please try again.", "error");
          finishSending();
          return;
        }
        // The endpoint answers a new and an existing contact with the same neutral 200, so this
        // panel is shown for both: distinguishing them would reveal whether an address is on the list.
        return showConfirmation(ledger);
      })
      .catch(function () {
        say("Couldn't reach the server. Please try again.", "error");
        finishSending();
      });
  });
})();

// The homepage with no signal (spec-marketing.md §5). Once the page is there and idle, the site's service worker is
// registered, and told what this visit has loaded and shows, to keep. Not while saving data or on a slow connection.
(function () {
  var connection = navigator.connection || {};
  if (!document.querySelector(".story") || !navigator.serviceWorker || connection.saveData || (connection.effectiveType || "4g") !== "4g") return;
  var idle = function (task) {
    (window.requestIdleCallback || setTimeout)(task, { timeout: 3000 });
  };
  var loaded = new Set();
  // The browser's own list of what was loaded stops at 150.
  if (performance.setResourceTimingBufferSize) performance.setResourceTimingBufferSize(600);
  function fill(worker) {
    var root = document.documentElement;
    var back = document.querySelector(".story-back");
    performance.getEntriesByType("resource").forEach(function (entry) { loaded.add(entry.name); });
    document.querySelectorAll("img").forEach(function (img) { loaded.add(img.currentSrc || img.src); });
    worker.postMessage({
      type: "FILL_HOME",
      urls: Array.from(loaded).filter(function (url) { return url.indexOf(location.origin) === 0; }),
      forest: root.classList.contains("story-3d"),
      ground: back && back.clientWidth < 800 ? "phone" : "wide"
    });
  }
  addEventListener("load", function () {
    idle(function () {
      navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" })
        .then(function () { return navigator.serviceWorker.ready; })
        .then(function (registration) {
          idle(function () { fill(registration.active); });
          // and again as the reader leaves, with what they have seen since
          document.addEventListener("visibilitychange", function () {
            if (document.visibilityState === "hidden" && registration.active) fill(registration.active);
          });
        })
        .catch(function () { /* the page works without it */ });
    });
  });
}());
