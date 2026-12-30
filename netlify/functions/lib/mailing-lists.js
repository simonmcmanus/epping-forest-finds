/**
 * The two Brevo mailing lists and the one way an address is put on them, shared by the homepage sign-up
 * (subscribe.js) and the beta invite page's sign-in (auth-callback.js).
 *
 * updateEnabled is false so creating can never overwrite an existing contact; only a call that newly adds one to a list
 * records that list's consent on the record. Logs carry a status only: never the key, the address or Brevo's text.
 */

"use strict";

const API_BASE = "https://api.brevo.com/v3";

// The exact wording the subscriber consented to, recorded alongside the
// address so the consent record survives later copy changes. The first is for the
// beta waiting list, the second for the Ledger list (box ticked).
const BETA_CONSENT_WORDING =
  "By signing up, you’re on the beta waiting list, and we’ll email you about the beta. Unsubscribe from any email.";
const CONSENT_WORDING =
  "By choosing “Sign up for updates”, you agree to receive emails from Epping Forest Finds: news about the app, and weekly Epping Forest Ledger updates.";

// The two lists, each with the attributes its consent is recorded in.
const betaList = (id) => ({ id: Number(id), wordingKey: "BETA_CONSENT_WORDING", atKey: "BETA_CONSENT_AT", wording: BETA_CONSENT_WORDING });
const ledgerList = (id) => ({ id: Number(id), wordingKey: "CONSENT_WORDING", atKey: "CONSENT_AT", wording: CONSENT_WORDING });

const consentAttributes = (list) => ({ [list.wordingKey]: list.wording, [list.atKey]: new Date().toISOString() });

const brevoHeaders = (apiKey) => ({ "Content-Type": "application/json", Accept: "application/json", "api-key": apiKey });

// The consent given by an existing contact who has just joined a list. They are on it whatever happens here, so a
// failure is only logged. The short time limit stops a hung request from timing the function out after the person has
// been added.
async function recordConsent({ apiKey, email, list, tag, signal }) {
  try {
    const recorded = await fetch(`${API_BASE}/contacts/${encodeURIComponent(email)}`, {
      method: "PUT",
      headers: brevoHeaders(apiKey),
      body: JSON.stringify({ attributes: consentAttributes(list) }),
      signal: signal || AbortSignal.timeout(3000),
    });
    if (!recorded.ok) console.error(`${tag}: Brevo consent record responded ${recorded.status}`);
  } catch {
    console.error(`${tag}: Brevo consent record request failed`);
  }
}

// Puts an existing contact on one list. False when Brevo could not do it.
async function addExisting({ apiKey, email, list, tag, signal }) {
  const added = await fetch(`${API_BASE}/contacts/lists/${list.id}/contacts/add`, {
    method: "POST",
    headers: brevoHeaders(apiKey),
    body: JSON.stringify({ emails: [email] }),
    signal,
  });
  // A 400 here is Brevo saying they are already on it.
  if (added.ok) await recordConsent({ apiKey, email, list, tag, signal });
  if (added.ok || added.status === 400) return true;
  console.error(`${tag}: Brevo list add responded ${added.status}`);
  return false;
}

// Puts an address on the lists. Answers "added", "invalid" (Brevo refused the address) or "unavailable"; never throws.
// `signal`, when given, is one time limit for every request made.
async function addContact({ apiKey, email, lists, tag, log, signal }) {
  try {
    const upstream = await fetch(`${API_BASE}/contacts`, {
      method: "POST",
      headers: brevoHeaders(apiKey),
      body: JSON.stringify({
        email,
        listIds: lists.map((list) => list.id),
        attributes: Object.assign({}, ...lists.map(consentAttributes)),
        updateEnabled: false,
      }),
      signal,
    });

    if (upstream.ok) {
      log(`Brevo accepted the sign-up with status ${upstream.status}`);
      return "added";
    }

    let code = "";
    try {
      const detail = await upstream.json();
      code = detail && typeof detail.code === "string" ? detail.code : "";
    } catch {
      code = "";
    }
    console.error(`${tag}: Brevo responded ${upstream.status}`);

    // UNVERIFIED: Brevo's real response for a contact that already exists is not confirmed. Create
    // Contact documents 400 duplicate_parameter (with updateEnabled false), so that is treated as the
    // existing-contact answer. It gets the same neutral success as a new address, so the sign-up endpoint
    // cannot be used to test whether an address is a member. Confirm against a live account.
    if (upstream.status === 400 && code === "duplicate_parameter") {
      log("Brevo reported an existing contact");
      // The contact may exist without being on our lists.
      for (const list of lists) {
        if (!(await addExisting({ apiKey, email, list, tag, signal }))) return "unavailable";
      }
      return "added";
    }
    // Brevo refusing the address itself is the visitor's to fix. Any other refusal (bad key, rate
    // limit, server fault) is ours or temporary, so it reads as unavailable.
    return upstream.status === 400 && code === "invalid_parameter" ? "invalid" : "unavailable";
  } catch {
    console.error(`${tag}: request to Brevo failed`);
    return "unavailable";
  }
}

module.exports = { BETA_CONSENT_WORDING, CONSENT_WORDING, betaList, ledgerList, addContact };
