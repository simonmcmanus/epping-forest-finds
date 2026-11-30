/**
 * The one place a contact is created on the EmailOctopus list. Used by the homepage sign-up
 * (subscribe.js) and by the beta sign-in's optional Ledger tick (auth-callback.js), so the request
 * shape (tags, recorded consent wording, pending status for double opt-in) cannot drift between them.
 *
 * It never logs or returns the address. Callers decide how to map the outcome.
 */

"use strict";

const API_BASE = "https://api.emailoctopus.com/lists";
const LEDGER_TAG = "ledger-updates";
const WAITLIST_TAG = "alpha-waitlist";

/**
 * Adds `email` to the list as a pending contact (EmailOctopus then sends the double opt-in email).
 * Returns the upstream Response, or throws if the request itself fails (network, timeout).
 * `timeoutMs` bounds the call when given.
 */
async function createContact({ email, consentWording, ledger, apiKey, listId, timeoutMs }) {
  const options = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      email_address: email,
      fields: { ConsentWording: consentWording },
      tags: ledger === true ? [WAITLIST_TAG, LEDGER_TAG] : [WAITLIST_TAG],
      status: "pending",
    }),
  };
  if (timeoutMs) options.signal = AbortSignal.timeout(timeoutMs);
  return fetch(`${API_BASE}/${encodeURIComponent(listId)}/contacts`, options);
}

module.exports = { createContact, LEDGER_TAG, WAITLIST_TAG, API_BASE };
