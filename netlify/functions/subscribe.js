/**
 * Mailing-list sign-up endpoint for the marketing homepage.
 *
 * The browser posts here; this function asks Brevo to start a double opt-in: Brevo emails the visitor
 * the configured template, and the address joins the list only when they click its confirm link
 * (DOIurl), so nobody can subscribe someone else's address. The consent wording and time are recorded
 * as contact attributes. The API key never reaches the client, and the form never posts to a third
 * party directly.
 *
 * An existing contact is answered with the same neutral success so the response does not reveal
 * membership.
 *
 * See spec/spec-marketing.md section 9.
 */

"use strict";

const API_BASE = "https://api.brevo.com/v3";

const API_KEY = process.env.BREVO_API_KEY || "";
const LIST_ID = process.env.BREVO_LIST_ID || "";
const DOI_TEMPLATE_ID = process.env.BREVO_DOI_TEMPLATE_ID || "";
// Where Brevo sends the visitor after they click the confirm link in the double opt-in email.
const REDIRECTION_URL = "https://www.eppingforestfinds.uk/";
const NEUTRAL_SUCCESS = { ok: true, confirmationRequired: true };

function requestId(context) {
  return (context && context.awsRequestId) || "unknown";
}

// The exact wording the subscriber consented to, recorded alongside the
// address so the consent record survives later copy changes.
const CONSENT_WORDING =
  "By choosing “Email me updates”, you agree to receive emails from Epping Forest Finds about access to the community features and weekly Epping Forest Ledger updates.";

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
    log("silently accepted honeypot submission without contacting Brevo");
    return response(200, { ok: true });
  }

  if (
    !API_KEY ||
    !LIST_ID ||
    !Number.isInteger(Number(LIST_ID)) ||
    !DOI_TEMPLATE_ID ||
    !Number.isInteger(Number(DOI_TEMPLATE_ID))
  ) {
    console.error(
      `subscribe [${(context && context.awsRequestId) || "unknown"}]: configuration unavailable ` +
        `(apiKey=${API_KEY ? "present" : "missing"}, listId=${LIST_ID ? "present" : "missing"}, ` +
        `doiTemplateId=${DOI_TEMPLATE_ID ? "present" : "missing"})`
    );
    return response(500, { error: "Sign-up is temporarily unavailable. Please try again later." });
  }

  const email = payload.email.trim();

  try {
    const upstream = await fetch(`${API_BASE}/contacts/doubleOptinConfirmation`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", "api-key": API_KEY },
      body: JSON.stringify({
        email,
        includeListIds: [Number(LIST_ID)],
        templateId: Number(DOI_TEMPLATE_ID),
        redirectionUrl: REDIRECTION_URL,
        attributes: { CONSENT_WORDING, CONSENT_AT: new Date().toISOString() },
      }),
    });

    // Log the status code only: never the key, the address or Brevo's response text.
    if (upstream.ok) {
      log(`Brevo accepted the sign-up with status ${upstream.status}`);
      return response(200, NEUTRAL_SUCCESS);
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
    // Contact documents 400 duplicate_parameter; the double opt-in endpoint is assumed alike, so that is treated as the
    // existing-contact answer. It gets the same neutral success as a new address, so this endpoint
    // cannot be used to test whether an address is a member. Confirm against a live account.
    if (upstream.status === 400 && code === "duplicate_parameter") {
      log("Brevo reported an existing contact; existing record left untouched");
      return response(200, NEUTRAL_SUCCESS);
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

// Exported for tests.
exports.isPlausibleEmail = isPlausibleEmail;
exports.looksAutomated = looksAutomated;
exports.CONSENT_WORDING = CONSENT_WORDING;
