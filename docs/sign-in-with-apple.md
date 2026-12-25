# Sign in with Apple: owner setup

Sign in with Apple is one of Auth0's social connections, so it appears on the hosted sign-in page used by the website, the iPhone app and the App Clip. No app code is involved. Behaviour: `spec/spec-community.md`.

`<tenant>` below is the Auth0 tenant domain (the `AUTH0_DOMAIN` value in Netlify). If sign-in uses an Auth0 custom domain, use that instead.

## Apple Developer (Certificates, Identifiers & Profiles)

1. **Identifiers > App IDs > `uk.eppingforestfinds.app`:** enable **Sign in with Apple** and save.
2. **Identifiers > Services IDs > add:** choose an identifier (for example `uk.eppingforestfinds.app.signin`), enable **Sign in with Apple**, choose Configure, pick the App ID above as primary, and set
   - Domains: `<tenant>`
   - Return URL: `https://<tenant>/login/callback`
3. **Keys > add:** enable **Sign in with Apple** for the primary App ID. Download the `.p8` file (Apple offers it once) and note the Key ID. Keep the file out of this repository.

## Auth0 Dashboard

1. **Authentication > Social > Apple:** enter the Services ID as the client ID, Team ID `CD4APQ3QUT`, the Key ID and the contents of the `.p8` key.
2. Request only the **Name** attribute (not Email).
3. Under the connection's **Applications**, enable it for the app's Auth0 application.

## Delete account removes the login (required)

Before checking, set the Auth0 management key on production ("Setting up Auth0 removal" in `docs/community-data-deletion.md`). Without it, deleting an account leaves the Auth0 user, and Apple's access is not revoked.

## Check

- Sign in with Apple on the website, in the iPhone app and in the App Clip. The name shown should be your name or "Walker", never an email address or a random string.
- Delete that account (Settings > Your account) on the production site. The user should leave Auth0 and Apple should email that the Services ID's access was revoked. Auth0 does the revocation when the user is deleted ([support article](https://support.auth0.com/center/s/article/deleted-apple-users-receive-email-service-id-has-revoked-your-sign-in-with-apple-account)).
