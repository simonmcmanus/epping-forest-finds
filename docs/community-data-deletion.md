# Deleting someone's Community data

The privacy page (`/terms.html`, section 13) says a person can ask us to delete their Community reports, score and account link. This is the procedure. The code is `netlify/functions/community-delete.js` and `lib/community-delete.js`; it is covered by unit tests.

## 1. Check who is asking
Email requests come to the address on the privacy page with "Privacy request" in the subject. Ask for the **recovery code** shown on their Community screen (Back up or restore your progress). Possession of the code is the proof, the same trust the app itself uses. If they have ever signed in, even once and even with only one linked device, send `"includeAccount": true` below: one code is then enough for every device on the account, and it is the only way their display name records (the name they chose and the one their sign-in provider gave) are removed. Omit it only for someone who has never signed in.

## 2. Run the deletion
`ADMIN_PASSWORD` is the same one the admin dashboard uses. Use the production site for real requests.

```
curl -X POST https://<site>/api/community/delete \
  -H "Authorization: Bearer $ADMIN_PASSWORD" \
  -H "Content-Type: application/json" \
  -d '{"deviceId":"<recovery code, no dashes>","confirm":"delete","includeAccount":true,"redactIssues":true}'
```

- `confirm` must be `"delete"`: this cannot be undone.
- `includeAccount: true` is what the request of anyone who has signed in needs (even once, even with one linked device). It also removes every other device on the same account, its link records and the account's display name records (`accountname/`, `accountdefault/`). Leave it out only for someone who has never signed in: without it only the one device goes and the display names stay.
- `redactIssues: true` edits and closes the public GitHub issues filed from their place changes and feedback (the body becomes "The reporter asked for this report to be removed."). It is honoured only on the production deploy and needs `GITHUB_TOKEN`; otherwise the issue numbers are returned under `issues.pending`.

The recovery code is shown with dashes in the app; remove them (and lowercase it) before sending.

## 3. What it removes
From the Community store: the reports, the per-device index, the device's link and the account's membership markers, and, only with `includeAccount`, the account's display-name records (`accountname/` for the name they chose, `accountdefault/` for the name their sign-in provider gave; these are removed first, so a retry still finds them, and deleting one device without `includeAccount` leaves them), the per-day counters, the reporter references that credit rewards, the reward records, and the device's entry in its score shard. It then rebuilds the snapshot, so the overlay (the combined results other people see) and the scores no longer include them. The response is a count of each (`names` is how many of the two display-name records were removed), plus `issues.redacted`, `issues.pending` and `issues.failed`.

## 4. What you have to do by hand
- **Issues listed under `pending` or `failed`:** open each on GitHub and edit or close it. They contain no device id, but their text is the person's.
- **Auth0:** if they signed in, delete their user in the Auth0 dashboard. The deletion above removes our link to it, not Auth0's record. If they are still signed in, their next visit to the Community screen stores the provider's name as the default display name again from their session cookie; signing out, or the end of the 30-day session, stops that.
- **Not covered here:** usage tracking events (privacy page section 1, own retention), Google Analytics, and the mailing list (EmailOctopus, section 12). Handle those through their own routes if the request includes them.

## 5. Reply
Tell the person it is done and what was and was not covered. Ask them to **sign out on every device** (Community screen, or Settings, Account) before or right after the deletion: while they stay signed in, their next visit to the Community screen stores their provider's name as the default display name again (see the Auth0 note above), and each device's remembered account is re-linked. Keep no copy of the recovery code.

## Open policy questions (owner / legal)
The retention wording on the privacy page ("kept until you ask us to delete them") is a commitment, as is the promise to act on a request. Whether to add a retention period, and any response-time promise, are decisions for the owner. The usage-tracking data's 24-month retention (section 5) is a separate, older commitment with no purge job in this repository.
