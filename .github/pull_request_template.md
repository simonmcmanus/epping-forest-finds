## Summary

<!-- Keep the description concise and easy to scan. In 1–3 short bullets, explain who benefits,
     what changes for them, and why it matters. For internal changes, state the practical benefit.
     Include implementation details only when needed to understand an impact or risk.
     Link related issues: write `Closes #N` (one per line) for each issue this PR fully fixes, so
     GitHub closes it on merge, and a plain `#N` for issues only related to it. Delete optional sections that do not apply. -->

## How to test

<!-- Give repeatable steps for this PR, including any setup, test data or permissions needed.
     Link the relevant preview page with nuke=true. Give an observable expected result per step.
     For changes without an app flow, describe how to verify the changed document or workflow. -->

1. Open …
2. Do … → expect …

## Areas to check

<!-- Replace the prompts with a short checklist specific to this change. Keep only relevant areas:
     affected journeys and nearby regressions; validation, loading, empty and error states;
     mobile layout and accessibility; offline/reconnect behaviour; permissions and privacy.
     Highlight any known limitation or risk that needs reviewer attention. -->

- [ ] …

## UX risk

<!-- Every PR states how much it changes what a user sees, does or relies on. The lead ticks one level
     and gives the reason on the line below. Use the examples as a guide, not a checklist. -->

| Level | When it applies | Examples | This PR |
| --- | --- | --- | --- |
| High | Changes how users move through the app, a core journey, or something they rely on (places, saved data, offline) | Navigation, map or list behaviour, permission asks, offline or sync, features added or removed | |
| Medium | Changes one screen, panel, flow or state, or copy a user reads, without moving other journeys | A new empty or error state, form validation, a button's label or placement | |
| Low | No user-visible behaviour change, or a minor visual or copy fix | Refactors, tests, build or CI, data-only corrections, spacing or colour tweaks | |

**Reason:** <one line on what users will notice, or why nothing changes for them>

## Visual changes

<!-- If this PR changes any toHaveScreenshot() baseline, list each changed snapshot by name and embed
     its before and after images, linked to the commit each came from:
     | Before | After |
     | --- | --- |
     | ![before](https://raw.githubusercontent.com/<owner>/<repo>/<before-sha>/test/e2e/__screenshots__/<name>.png) | ![after](https://raw.githubusercontent.com/<owner>/<repo>/<after-sha>/test/e2e/__screenshots__/<name>.png) |
     CI fills this section automatically. Delete it only if nothing visual changed. -->

## Verification

<!-- Briefly list checks actually run and their results; distinguish local checks from CI and link
     the CI run. State anything not tested and why. Remove checks that do not apply. -->

- [ ] Unit tests passed (`npm run test:unit`)
- [ ] Relevant browser coverage passed
- [ ] Spec updated, or this is implementation/data-only

## Follow-ups

<!-- Link GitHub issues filed for out-of-scope work, or write "none". Use `Closes #N` only for issues fully fixed here. -->

## Specialist review

<!-- List every local or on-demand specialist that reviewed this PR. Record the head SHA each one
     reviewed; if you push again, rerun only the affected specialists and update the SHA.
     Use "not selected" with the reason for any specialist whose risk does not apply. Selection is the
     lead's call: "not selected" is a finished state and never holds the PR back from ready.
     An on-demand run can be requested with a PR comment: `@claude review <specialist-name>`. -->

| Specialist | Status | Reviewed SHA | Verdict / link |
| --- | --- | --- | --- |
| reviewer (correctness, tests) | not run | | |
| accessibility-reviewer | not selected | | |
| design-reviewer | not selected | | |
| offline-reviewer | not selected | | |
| performance-reviewer | not selected | | |
| progressive-enhancement-reviewer | not selected | | |
| security-reviewer | not selected | | |
| snapshot-reviewer | not selected | | |
| transition-reviewer | not selected | | |
| ux-reviewer | not selected | | |

## Claude session

<!-- If a Claude Code session produced this PR, link it so the owner can jump back into it: the same URL
     as the `Claude-Session:` trailer on the commits. Keep it when rewriting the body. Delete this
     section for a PR no session produced. -->

https://claude.ai/code/session_…

## Deploy preview

Netlify replaces this section with links for the deploy preview once it is ready.

<!-- preview-links:start -->
_Waiting for Netlify’s deploy preview…_
<!-- preview-links:end -->
