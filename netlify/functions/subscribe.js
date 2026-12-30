/**
 * Mailing-list sign-up endpoint for the marketing homepage.
 *
 * The browser posts here; this function creates the contact in Brevo (single opt-in: the visitor is
 * added to the list straight away, with the consent wording and time recorded). The API key never
 * reaches the client, and the form never posts to a third party directly.
 *
 * Every sign-up joins the beta waiting list; one that ticks the Ledger box joins the Ledger list too. Each list has
 * its own consent attributes, so recording one never replaces the other's record.
 *
 * An existing contact is added to the list and answered with the same neutral success so the response does not
 * reveal membership. updateEnabled is false so creating can never overwrite an existing contact; only a sign-up that
 * newly adds one to a list records that list's consent on the record.
 *
 * The homepage script posts JSON and gets JSON back. A browser posting the form itself (no script, or before
 * it has run) sends urlencoded fields and gets a small HTML page with the same answer.
 *
 * See spec/spec-marketing.md section 9.
 */

"use strict";

const { openStore, putIfNew } = require("./lib/community-store");
const { claimSlot, takenSlots, clientIp } = require("./lib/report-rate-limit");

const API_BASE = "https://api.brevo.com/v3";

// Sign-ups one network may send in a clock hour. Generous: a household or a stall sharing one address fits easily.
const SIGNUPS_PER_IP_PER_HOUR = 20;
const RATE_TIMEOUT_MS = 2000;

let storeOverride = null;
exports.setStore = (store) => { storeOverride = store; };

const API_KEY = process.env.BREVO_API_KEY || "";
const LIST_ID = process.env.BREVO_LIST_ID || "";
const BETA_LIST_ID = process.env.BREVO_BETA_LIST_ID || "";

function requestId(context) {
  return (context && context.awsRequestId) || "unknown";
}

// The exact wording the subscriber consented to, recorded alongside the
// address so the consent record survives later copy changes. The first is for the
// beta waiting list (every sign-up), the second for the Ledger list (box ticked).
const BETA_CONSENT_WORDING =
  "By choosing “Sign up for updates”, you agree to be put on the Epping Forest Finds beta waiting list and to receive emails about the beta.";
const CONSENT_WORDING =
  "By choosing “Sign up for updates”, you agree to receive emails from Epping Forest Finds: news about the app, and weekly Epping Forest Ledger updates.";

/**
 * Deliberately permissive: one @, something either side, a dot in the domain.
 * Stricter patterns reject real addresses, and Brevo validates properly
 * anyway. This only catches obvious rubbish before we make a network call.
 */
function isPlausibleEmail(value) {
  if (typeof value !== "string") return false;
  const email = value.trim();
  if (email.length < 6 || email.length > 254) return false;
  if (/\s/.test(email)) return false;
  return /^[^@]+@[^@.]+(\.[^@.]+)+$/.test(email);
}

/**
 * Bot checks that cost nothing and need no third-party script on the one page
 * that has to load fastest. Returns true when the submission looks automated.
 */
function looksAutomated({ website }) {
  return Boolean(website);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

// What the confirmation says, matching the two paragraphs in index.html.
const LEDGER_CONFIRMATION =
  "Thanks. You’ll get the weekly Epping Forest Ledger from <strong>Epping Forest Finds</strong>, and news about the app. You can unsubscribe from any email.";
const BETA_CONFIRMATION =
  "Thanks. You’re on the <strong>Epping Forest Finds</strong> beta waiting list, and we’ll email you about the beta. You can unsubscribe from any email.";

// The page shown to a browser that posted the form itself. It reuses the homepage's wording and styles, and never
// repeats the address.
function htmlResponse(statusCode, body, ledger) {
  const main = body.ok
    ? `<div class="inbox-copy">
        <h1>You’re signed up</h1>
        <p>${ledger ? LEDGER_CONFIRMATION : BETA_CONFIRMATION}</p>
        <p><a href="/">Back to the homepage</a></p>
      </div>`
    : `<div class="inbox-copy">
        <h1>Be in the know</h1>
        <p class="form-msg is-error" role="alert">${escapeHtml(body.error)}</p>
        <p><a href="/#signup">Back to the homepage</a></p>
      </div>`;
  return {
    statusCode,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    body: `<!doctype html>
<html lang="en" class="home">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <title>${body.ok ? "You’re signed up" : "Sign-up"} | Epping Forest Finds</title>
  <link rel="icon" href="/assets/home/favicon.png" type="image/png">
  <link rel="stylesheet" href="/assets/home/home.css">
</head>
<body>
  <header class="site-head">
    <a class="brand" href="/">
      <img class="brand-mark" src="/assets/home/map-icons/oak.png" alt="" width="44" height="44">
      <span>Epping Forest Finds</span>
    </a>
  </header>
  <main>
    <section class="signup">
      ${main}
    </section>
  </main>
</body>
</html>
`,
  };
}

function isFormPost(headers = {}) {
  const name = Object.keys(headers).find((key) => key.toLowerCase() === "content-type");
  return Boolean(name) && /^application\/x-www-form-urlencoded\b/i.test(String(headers[name]));
}

// The Ledger box: true from the script, "yes" (or a bare checkbox's "on") from a posted form.
const wantsLedger = (value) => value === true || value === "yes" || value === "on";

// A posted form carries consent as the value of the "Sign up for updates" button.
function formPayload(body) {
  const fields = new URLSearchParams(body);
  return {
    email: fields.get("email"),
    consent: fields.get("consent") === "yes",
    website: fields.get("website") || "",
    ledger: wantsLedger(fields.get("ledger")),
  };
}

const decodedBody = (event) =>
  event.isBase64Encoded ? Buffer.from(event.body || "", "base64").toString("utf8") : event.body;

// Takes one of this network's sign-ups for the hour. False when there is none left.
async function takeSignUp(store, ip) {
  const slot = { prefix: "ips", name: "subscribe-try", value: ip, limit: SIGNUPS_PER_IP_PER_HOUR, now: Date.now() };
  return Boolean(await claimSlot(store, { ...slot, skip: await takenSlots(store, slot) }));
}

// True when this network has used up its hour, or when the answer is late and a slot has already come back taken
// (a burst trying one slot after another). Otherwise it fails open: no address, or a store that cannot be opened,
// listed or written, or does not answer in time, lets the sign-up through.
async function overLimit(event) {
  const ip = clientIp(event);
  if (!ip) return false;
  let timer;
  let taken = false;
  let refusedLate = false;
  try {
    const store = storeOverride || openStore(event);
    const watched = {
      list: (prefix) => store.list(prefix),
      async putIfNew(key, value) {
        // A try already refused takes no more of the hour's slots.
        if (refusedLate) throw new Error("abandoned");
        const created = await putIfNew(store, key, value);
        if (!created) taken = true;
        return created;
      },
    };
    const check = takeSignUp(watched, ip).then((got) => !got);
    const late = new Promise((resolve) => {
      timer = setTimeout(() => { refusedLate = taken; resolve(taken); }, RATE_TIMEOUT_MS);
    });
    return await Promise.race([check, late]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function response(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
    body: JSON.stringify(body),
  };
}

function logger(context) {
  const requestId = (context && context.awsRequestId) || "unknown";
  return (message) => console.info(`subscribe [${requestId}]: ${message}`);
}

const BREVO_HEADERS = () => ({ "Content-Type": "application/json", Accept: "application/json", "api-key": API_KEY });

// The two lists, each with the attributes its consent is recorded in.
const betaList = () => ({ id: Number(BETA_LIST_ID), wordingKey: "BETA_CONSENT_WORDING", atKey: "BETA_CONSENT_AT", wording: BETA_CONSENT_WORDING });
const ledgerList = () => ({ id: Number(LIST_ID), wordingKey: "CONSENT_WORDING", atKey: "CONSENT_AT", wording: CONSENT_WORDING });

const consentAttributes = (list) => ({ [list.wordingKey]: list.wording, [list.atKey]: new Date().toISOString() });

// The consent given by an existing contact who has just joined a list. They are on it whatever happens here, so a
// failure is only logged (status alone: never the address, URL or response text). The short time limit stops a hung
// request from timing the function out after the person has been added.
async function recordConsent(email, list, id) {
  try {
    const recorded = await fetch(`${API_BASE}/contacts/${encodeURIComponent(email)}`, {
      method: "PUT",
      headers: BREVO_HEADERS(),
      body: JSON.stringify({ attributes: consentAttributes(list) }),
      signal: AbortSignal.timeout(3000),
    });
    if (!recorded.ok) console.error(`subscribe [${id}]: Brevo consent record responded ${recorded.status}`);
  } catch {
    console.error(`subscribe [${id}]: Brevo consent record request failed`);
  }
}

// Puts an existing contact on one list. False when Brevo could not do it.
async function addExisting(email, list, id) {
  const added = await fetch(`${API_BASE}/contacts/lists/${list.id}/contacts/add`, {
    method: "POST",
    headers: BREVO_HEADERS(),
    body: JSON.stringify({ emails: [email] }),
  });
  // A 400 here is Brevo saying they are already on it.
  if (added.ok) await recordConsent(email, list, id);
  if (added.ok || added.status === 400) return true;
  console.error(`subscribe [${id}]: Brevo list add responded ${added.status}`);
  return false;
}

async function signUp(event, context, form) {
  const log = logger(context);
  log(`received ${event.httpMethod || "unknown"} request`);

  if (event.httpMethod !== "POST") {
    log("rejected non-POST request");
    return response(405, { error: "Method not allowed" });
  }

  const body = decodedBody(event);
  let payload;
  try {
    payload = form ? formPayload(body || "") : JSON.parse(body || "{}");
  } catch {
    log("rejected invalid JSON body");
    return response(400, { error: "Invalid request" });
  }

  if (!payload || typeof payload !== "object") {
    log("rejected a body that is not an object");
    return response(400, { error: "Invalid request" });
  }

  if (!isPlausibleEmail(payload.email)) {
    log("rejected invalid email format");
    return response(400, { error: "Please enter a valid email address." });
  }

  if (payload.consent !== true) {
    log("rejected missing consent");
    return response(400, { error: "Please use the ‘Sign up for updates’ button to sign up." });
  }

  // Silently accept anything that looks automated: telling a bot it was
  // detected only teaches it what to change.
  if (looksAutomated(payload)) {
    log("silently accepted honeypot submission without contacting Brevo");
    return response(200, { ok: true });
  }

  // formPayload has already turned a posted box into a boolean; JSON must send one.
  const ledger = payload.ledger === true;
  const usable = (id) => Boolean(id) && Number.isInteger(Number(id));

  if (!API_KEY || !usable(BETA_LIST_ID) || (ledger && !usable(LIST_ID))) {
    console.error(
      `subscribe [${(context && context.awsRequestId) || "unknown"}]: configuration unavailable ` +
        `(apiKey=${API_KEY ? "present" : "missing"}, listId=${LIST_ID ? "present" : "missing"}, ` +
        `betaListId=${BETA_LIST_ID ? "present" : "missing"})`
    );
    return response(500, { error: "Sign-up is temporarily unavailable. Please try again later." });
  }

  if (await overLimit(event)) {
    log("refused a sign-up over the hourly limit");
    return response(429, { error: "Too many tries. Try again in an hour." });
  }

  const email = payload.email.trim();
  const lists = ledger ? [betaList(), ledgerList()] : [betaList()];

  try {
    const upstream = await fetch(`${API_BASE}/contacts`, {
      method: "POST",
      headers: BREVO_HEADERS(),
      body: JSON.stringify({
        email,
        listIds: lists.map((list) => list.id),
        attributes: Object.assign({}, ...lists.map(consentAttributes)),
        updateEnabled: false,
      }),
    });

    // Log the status code only: never the key, the address or Brevo's response text.
    if (upstream.ok) {
      log(`Brevo accepted the sign-up with status ${upstream.status}`);
      return response(200, { ok: true });
    }

    let code = "";
    try {
      const detail = await upstream.json();
      code = detail && typeof detail.code === "string" ? detail.code : "";
    } catch {
      code = "";
    }
    console.error(`subscribe [${requestId(context)}]: Brevo responded ${upstream.status}`);

    // UNVERIFIED: Brevo's real response for a contact that already exists is not confirmed. Create
    // Contact documents 400 duplicate_parameter (with updateEnabled false), so that is treated as the
    // existing-contact answer. It gets the same neutral success as a new address, so this endpoint
    // cannot be used to test whether an address is a member. Confirm against a live account.
    if (upstream.status === 400 && code === "duplicate_parameter") {
      log("Brevo reported an existing contact");
      // The contact may exist without being on our lists.
      for (const list of lists) {
        if (!(await addExisting(email, list, requestId(context)))) {
          return response(502, { error: "Sign-up is temporarily unavailable. Please try again later." });
        }
      }
      return response(200, { ok: true });
    }
    // Brevo refusing the address itself is the visitor's to fix. Any other refusal (bad key, rate
    // limit, server fault) is ours or temporary, so it reads as unavailable.
    if (upstream.status === 400 && code === "invalid_parameter") {
      return response(400, { error: "We could not add that address. Please check it and try again." });
    }
    return response(502, { error: "Sign-up is temporarily unavailable. Please try again later." });
  } catch {
    console.error(`subscribe [${requestId(context)}]: request to Brevo failed`);
    return response(502, { error: "Sign-up is temporarily unavailable. Please try again later." });
  }
};

exports.handler = async (event, context) => {
  const form = event.httpMethod === "POST" && isFormPost(event.headers);
  const result = await signUp(event, context, form);
  if (!form) return result;
  return htmlResponse(result.statusCode, JSON.parse(result.body), formPayload(decodedBody(event) || "").ledger);
};

// Exported for tests.
exports.isPlausibleEmail = isPlausibleEmail;
exports.looksAutomated = looksAutomated;
exports.CONSENT_WORDING = CONSENT_WORDING;
exports.BETA_CONSENT_WORDING = BETA_CONSENT_WORDING;
