// Removes login records at Auth0 when an account is deleted (auth-delete-account.js, App Store 5.1.1(v)), through the
// Management API with a machine-to-machine application that holds the delete:users permission and nothing else.
// Errors name the step and HTTP status only: never a subject id, token or secret.
const TIMEOUT_MS = 4000;

// Null unless a key is set, so a deploy without one deletes nothing at Auth0. The Management API is only at the tenant
// domain, so AUTH0_MGMT_DOMAIN is needed when AUTH0_DOMAIN is a custom domain.
function managementConfig(env = process.env) {
  const { AUTH0_MGMT_CLIENT_ID: clientId, AUTH0_MGMT_CLIENT_SECRET: clientSecret } = env;
  const domain = env.AUTH0_MGMT_DOMAIN || env.AUTH0_DOMAIN;
  return domain && clientId && clientSecret ? { domain, clientId, clientSecret } : null;
}

function failure(step, status) {
  const error = new Error(`Auth0 ${step} answered ${status}`);
  error.name = `Auth0 ${step} ${status}`;
  return error;
}

// One at a time, for the Management API's rate limit. A user already gone (404) is done, so a repeat finishes.
async function deleteUsers(subs, { domain, clientId, clientSecret }) {
  if (!subs.length) return;
  const answer = await fetch(`https://${domain}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret, audience: `https://${domain}/api/v2/` }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!answer.ok) throw failure("token", answer.status);
  const { access_token: token } = await answer.json();
  for (const sub of subs) {
    const removed = await fetch(`https://${domain}/api/v2/users/${encodeURIComponent(sub)}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (removed.status !== 204 && removed.status !== 404) throw failure("delete", removed.status);
  }
}

module.exports = { managementConfig, deleteUsers };
