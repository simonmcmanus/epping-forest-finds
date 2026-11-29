/**
 * Mailing-list sign-up endpoint for the marketing homepage.
 *
 * The browser posts here; this function calls EmailOctopus. The API key never
 * reaches the client, and the form never posts to a third party directly.
 *
 * EmailOctopus is configured for double opt-in. A new contact gets a
 * confirmation email, while an existing contact returns 409 without resending
 * one, so the browser uses the same neutral success wording for both cases.
 *
 * See spec/spec-marketing.md section 9.
 */

"use strict";

const API_BASE = "https://api.emailoctopus.com/lists";

const API_KEY = process.env.EMAILOCTOPUS_API_KEY || "";
const LIST_ID = process.env.EMAILOCTOPUS_LIST_ID || "";

// The exact wording the subscriber consented to, recorded alongside the
// address so the consent record survives later copy changes.
const CONSENT_WORDING =
  "By choosing “Email me updates”, you agree to receive emails from Epping Forest Finds about access to the community features.";

// The optional, separately ticked Ledger checkbox label. Recorded after
// CONSENT_WORDING only when the visitor ticked the box.
const LEDGER_CONSENT_WORDING = "I also want the weekly Epping Forest Ledger by email.";
const LEDGER_TAG = "ledger-updates";

/**
 * Deliberately permissive: one @, something either side, a dot in the domain.
 * Stricter patterns reject real addresses, and EmailOctopus validates properly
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

exports.handler = async (event, context) => {
  const log = logger(context);
  log(`received ${event.httpMethod || "unknown"} request`);

  if (event.httpMethod !== "POST") {
    log("rejected non-POST request");
    return response(405, { error: "Method not allowed" });
  }

  let payload;
  try {
    payload = JSON.parse(event.body || "{}");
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
    return response(400, { error: "Please use the ‘Email me updates’ button to sign up." });
  }

  // Silently accept anything that looks automated: telling a bot it was
  // detected only teaches it what to change.
  if (looksAutomated(payload)) {
    log("silently accepted honeypot submission without contacting EmailOctopus");
    return response(200, { ok: true });
  }

  if (!API_KEY || !LIST_ID) {
    console.error(
      `subscribe [${(context && context.awsRequestId) || "unknown"}]: configuration unavailable ` +
        `(apiKey=${API_KEY ? "present" : "missing"}, listId=${LIST_ID ? "present" : "missing"})`
    );
    return response(500, { error: "Sign-up is temporarily unavailable. Please try again later." });
  }

  const email = payload.email.trim();
  // Only the boolean true is an opt-in; anything else means "not ticked".
  const wantsLedger = payload.ledger === true;
  const consentWording = wantsLedger ? `${CONSENT_WORDING} ${LEDGER_CONSENT_WORDING}` : CONSENT_WORDING;
  const tags = wantsLedger ? ["alpha-waitlist", LEDGER_TAG] : ["alpha-waitlist"];

  try {
    const upstream = await fetch(`${API_BASE}/${encodeURIComponent(LIST_ID)}/contacts`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${API_KEY}`,
      },
      body: JSON.stringify({
        email_address: email,
        fields: { ConsentWording: consentWording },
        tags,
        status: "pending",
      }),
    });

    // An address already on the list is not an error the caller should learn
    // about: a response that distinguishes "new" from "already subscribed"
    // turns this endpoint into a way to test whether an address is a member.
    if (upstream.ok) {
      log(`EmailOctopus created contact with status ${upstream.status}; confirmation requested`);
      return response(200, { ok: true });
    }

    // Known limitation: an existing contact is not updated, so a Ledger tick from an address already on the list is not recorded (fails safe: no Ledger email is sent).
    if (upstream.status === 409) {
      log("EmailOctopus reported an existing contact; no new confirmation was sent");
      return response(200, { ok: true });
    }

    const detail = await upstream.text();
    console.error(
      `subscribe [${(context && context.awsRequestId) || "unknown"}]: ` +
        `EmailOctopus responded ${upstream.status}: ${detail.slice(0, 500)}`
    );
    // EmailOctopus refusing the address itself (400 or 422) is the visitor's to fix: say so, rather than
    // telling them to retry an address that will fail the same way. Any other refusal (a bad key, a
    // rate limit, a server fault) is ours or temporary, so it reads as unavailable.
    if (upstream.status === 400 || upstream.status === 422) {
      return response(400, { error: "We could not add that address. Please check it and try again." });
    }
    return response(502, { error: "Sign-up is temporarily unavailable. Please try again later." });
  } catch (error) {
    console.error(
      `subscribe [${(context && context.awsRequestId) || "unknown"}]: request failed: ` +
        `${error && error.message}`
    );
    return response(502, { error: "Sign-up is temporarily unavailable. Please try again later." });
  }
};

// Exported for tests.
exports.isPlausibleEmail = isPlausibleEmail;
exports.looksAutomated = looksAutomated;
exports.CONSENT_WORDING = CONSENT_WORDING;
exports.LEDGER_CONSENT_WORDING = LEDGER_CONSENT_WORDING;
exports.LEDGER_TAG = LEDGER_TAG;
