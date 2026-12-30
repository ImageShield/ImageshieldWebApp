# Flow A/B sign-up test: open decisions

| | |
|---|---|
| **For** | The product owner, privacy, and the backend team |
| **Branch** | `feat/quiz-flow-b-ab-testing` |
| **Rule** | The frontend hasn't decided any of these. Each stays as it is today until its owner decides. The proposals are options for discussion; none of them is implemented. |

Findings IDs (F-nn) refer to the [QA report](FLOW_AB_QA_REPORT.md), section 8.

## Summary

| # | Decision | Owner | Blocks | Status |
|---|---|---|---|---|
| D-1 | SMS consent persistence in flow B (F-04) | Owner + privacy + backend | Staging | Open (the contract sends no box to the API) |
| D-2 | HubSpot form send: gate on cookie-banner marketing consent? (F-07) | Owner + privacy | Staging | Open (narrowed: the "Email me" box is gone) |
| D-3 | HubSpot form ID for the flow B email form | Marketing / HubSpot admin | Staging | Form ID received 2026-12-28; to be set in Amplify and tested |
| D-4 | Shared-device resume-code policy (F-08) | Owner + backend + privacy | Staging | Open |
| D-5 | `?flow=` overrides in a production build | Owner | Production | Open |
| D-6 | Name optionality on `/email` (F-17) | Contract | — | **Settled by the contract**: both optional (`a66d022`) |
| D-7 | New copy | Owner | Staging | Open |
| D-8 | How flow B is tested on dev | Owner + backend + QA | Dev integration | Open |
| D-9 | Primary metric and test length | Owner + analytics | Production | Open |
| D-10 | Overwriting an existing account's first name | Owner | Staging | Open |
| D-11 | `/continue` in a build with the switch off | Owner | Production | Open |
| D-12 | When to clear the code after the claim (contract §6.4) | Backend + owner | Staging | Open |
| D-13 | Lawful basis for marketing's "come back" emails (contract §7) | Owner + privacy + marketing | Staging | Open (from the compliance review) |
| D-14 | Analytics for visitors who continue on a second device | Owner + analytics | Production | Open (from the compliance review) |
| D-15 | Inbox button for addresses on custom domains | Owner + backend | — | Open |
| D-16 | Browsers without localStorage are always flow A: exclude them from the analysis? | Owner + analytics | Production | Open |
| D-17 | Should installing the app without entering the number on `/preview` carry the quiz over? | Owner + backend + app | Production | Open (messaging round) |

## D-1. SMS consent persistence (F-04, Medium)

**Today:**
- Flow A's details form records the verification-SMS consent, and the optional promotional-SMS opt-in, through HubSpot collected-forms.
- Flow B asks for the same consents on `/preview`, but its forms are excluded from HubSpot capture (`data-hs-do-not-collect`) and no API field carries them. **Flow B records neither consent.**
- The contract says "No box is sent to us, here or at the save, as today", so the API isn't the intended record. Where flow B's consent is recorded is still a privacy question.

**Options:**
1. A backend field: send both booleans with the OTP start or with the claim. Needs a contract change.
2. HubSpot Forms API fields on the flow B submission (needs D-3), sent at the phone step.
3. Keep flow B's phone form out of HubSpot capture, but store consent server-side only.

**Needed:** privacy's view on which record is authoritative, then a backend decision.

## D-2. HubSpot processing vs the marketing-email opt-in (F-07, Medium)

**Today:** the browser sends HubSpot `firstname` + `email` through the Forms API on the first `ready`, **only if the cookie banner's marketing consent was given**. No `legalConsentOptions` is sent.

The contract (§3) asks for the send on the first `ready` and says HubSpot's "Set Contact Source" workflow reads it. It doesn't mention consent. The backend's own sync sends the contact either way. The "Email me" box was removed in `a66d022`: the contract has no field for it, and dev refused the save while it was sent.

**Questions:**
- Keep the cookie-banner gate (some visitors' contact source would then be missing in HubSpot), or send regardless, as the contract reads?
- Does the real form use GDPR consent options, and if so, which subscription types?
- Is a marketing-email opt-in wanted at all in flow B? If so, it needs a backend field first.

**Technical note:** the "sent" mark used to be written to whatever code the device held when the send finished. Since `e28baea` it's written only when the code still matches. The send itself is unchanged.

## D-3. HubSpot form ID (received, not yet live)

**2026-12-28:** Shivani sent the form: `c6dff913-8a6a-441b-acc5-4113e7f18c9b`. Its public definition shows it published, with no CAPTCHA, and with the fields `firstname`, `email` (the only required one), `lastname` and a hidden `imageshield_quiz_flow` (`a` or `b`). Flow B now sends `imageshield_quiz_flow` with the first name, last name and email, leaving the flow out when `?flow=` forced it. That answers 1 and 2 below; 3 to 5 are open.

Until `NEXT_PUBLIC_HUBSPOT_EMAIL_FORM_ID` is set in a build, that build sends nothing to HubSpot from flow B. The portal is `20495177` (in `src/lib/hubspot-form.ts`).

**Needed from the HubSpot admin:**
1. The GUID of the form flow B should submit to, whether new or existing.
2. Its fields: does it accept `firstname` and `email` as they are?
3. Its GDPR / consent settings (feeds D-2).
4. Which workflows and lists it triggers.
5. How it dedupes against contacts the backend sync creates at the claim.

Then set the GUID in Amplify for the test build first (a `NEXT_PUBLIC_` value is inlined at build time), and re-run BB.17 to BB.19 with the real form.

## D-4. Shared-device resume-code policy (F-08, Medium)

**Today:** the resume code lives in localStorage for up to 30 days. Anyone who later uses the same browser can continue the flow ("Welcome back"), see the preview, and sign in with their own phone, which attaches the saved email to their account. Any script on the same origin can read the code.

**Options** (each needs backend agreement):
- a shorter lifetime;
- ask for the email again before continuing;
- confirm the email at the claim;
- clear the code at the end of the session on shared devices.

## D-5. `?flow=` overrides in a production build

**Today:** with the switch off, `?flow=` does nothing (the kill switch, fixed in F-01). With the switch on, `?flow=a|b` forces and keeps a flow in any build, production included.

**Option:** allow overrides only in non-production builds, using a separate build variable.

## D-6. Name optionality (F-17): settled

The contract makes both names optional. Since `a66d022` neither is required; a blank one isn't sent; the preview greets "There"; and nothing is written to the profile after the code.

## D-7. New copy awaiting approval

| Where | Text | Added in |
|---|---|---|
| `/email`, when the browser refuses storage | "Your browser isn't letting this site save your progress, which this step needs. Allow cookies and site data for this site, then try again." | `85308c6` (F-06) |
| Quiz, after flow B finds the saved answers gone | "Your saved answers are no longer available. Please take the quiz again." | `e28baea` (F-10) |
| Quiz, after flow B finds the quiz changed | "The quiz has been updated. Please answer it again." (the existing retake text, now also shown on the quiz) | `e28baea` (F-10) |
| `/calculating`, flow B, when the first-name write before the claim fails again | "We couldn't save your details. Please try again." | CR-4 fix |
| `/check-email` (stakeholder round) | Superseded: the merge `dd1b9a8` kept teammate commit `0b1a2e6`'s layout and copy ("Open the link from ImageShield to see your Likeness Health Score®.", "Waiting for verification", "Didn't get the email? Resend") | `0b1a2e6` |
| `/preview`, phone step (messaging round) | Heading "Enter your mobile number"; "To transfer your score and personalized recommendations from this website to the ImageShield app, we need your mobile number. We'll use it to sign you in to the app." (stakeholder wording, with "In order to" shortened and "authenticate you within the app" made "sign you in to the app"); "After you confirm your number with the code we text you:" and the list "The risk factors that shaped your score", "Recommendations to keep your likeness safe", "Your score, ready in the ImageShield app" | `483747f` |
| `/preview`, app card (messaging round) | "Get the ImageShield app"; "Sign in with your mobile number to see your score and personalized recommendations. Enter your number above first, so your score is waiting for you in the app." | `483747f` |
| `/otp`, flow B only (messaging round) | Subtitle "We've texted you a 6-digit code. Enter it within the next 5 minutes to see your full report and move your score to the ImageShield app."; button "See my full report". Flow A keeps "We have text you a 6-digit code. …" and "Get my score". | `483747f` |
| `/continue` | Heading "Welcome back", "Taking you back to your Likeness Health Score.", "Opening your score…", "Take the quiz to see your Likeness Health Score.", "We couldn't open your link just now. Check your connection and try again." ("This link has expired" and "Take the quiz" come from the contract) | `a66d022` |

Every other flow B screen text was written with the feature in `c5d3e5c`, and should also get a product read before staging.

## D-8. How flow B is tested on dev

A switch-on build splits **every** visitor 50/50, so it shouldn't go on the shared dev frontend without agreement. The options are set out in [BACKEND_INTEGRATION_TEST_PLAN.md](BACKEND_INTEGRATION_TEST_PLAN.md) section 3:
- a separate Amplify preview branch (needs a push, with approval);
- a local build against the dev API (needs dev CORS for localhost);
- the shared dev frontend for an agreed window.

## D-9. Primary metric and test length

`code_verified` (verified phone) or `score_shown` (the Lead), per `quiz_complete`. Choose before launch, with the sample size and a stop rule. See [GTM_GA4_CHECKLIST.md](GTM_GA4_CHECKLIST.md) section 3.

## D-10. Overwriting an existing account's first name

**Today:** after the code, flow B writes the first name typed on `/email` to the profile (`PATCH /v1/me/profile`), as flow A does with its details form. For an existing account, this replaces the name on record.

**Needed:** confirm that is intended.

## D-11. `/continue` in a build with the switch off

**Today:** with the switch off there is no flow B to continue in. The page doesn't spend the one-time token: it shows "This link has expired" with a way to the quiz. Marketing shouldn't be sending these links while the test is off, but a late email could still be opened.

**Options:** keep this; or show a softer "take the quiz" message without the word "expired".

## D-12. When to clear the code after the claim

**The contract (§6.4):** clear the code, the first name and the "sent to HubSpot" mark "whatever the claim answered".

**Today:** cleared once the claim has settled for good (a score, "already done", "keep my earlier answers", or a restart). Kept after `QUIZ_ALREADY_TAKEN` (the replace needs it), after an expired session (the retried claim needs it), after "unverified", and after a failure that can be retried.

**Needed:** the backend team to confirm this is the intent; question 5 in the integration plan.

## D-13. Lawful basis for marketing's "come back" emails

Contract §7 has marketing email people who saved answers but didn't finish. Flow B collects no marketing-email consent (the contract has no field for one). Privacy needs to confirm the basis before the workflow runs. See [FLOW_B_CONTRACT_COMPLIANCE_REVIEW.md](FLOW_B_CONTRACT_COMPLIANCE_REVIEW.md) section 9.3.

## D-14. Analytics for continued visitors

A continue on a second device fires `email_verified` and `score_preview_shown` again, under a new code and a new client. Should those arrivals be marked or excluded? See the compliance review, section 9.3.

## D-15. Inbox button for addresses on custom domains

**Today:** one "Open Inbox" button for every provider (since 2026-12-29; it used to name the provider). It opens Gmail, Outlook, Yahoo Mail or iCloud Mail, picked by the part after `@`, as contract §2 specifies. Other addresses get numbered steps and no button. No web link opens "whatever mail this person uses": `mailto:` opens a new message instead.

**Options:**
1. Keep this.
2. Show the four webmail links in a small row for unknown domains (many custom domains run on Google Workspace or Microsoft 365). This departs from the contract's table.
3. Pick by the domain's mail servers. Needs a new backend endpoint.

See [FLOW_B_UI_HUBSPOT_ITERATION.md](FLOW_B_UI_HUBSPOT_ITERATION.md) section 4.

## D-16. Browsers without localStorage are always flow A

Flow B needs storage for its resume code (F-06), so `currentFlow()` returns A for a browser that refuses localStorage. Among eligible browsers the split is 50/50. Flow A's numbers also include these always-A browsers, and nothing marks them today. Decide whether the analysis excludes them.

## D-17. Installing the app without entering the number

The stakeholder journey offers "install the app **or** enter the mobile number". The saved answers reach an account only through the claim, which needs the code entered on this site. An app installed without that has no way to the answers: the resume code is in this browser's local storage and is never sent anywhere but our API. So the app would start with no score, and the person would take the quiz again there.

`/preview` now offers the app, but its copy says to enter the number first, so nobody is promised a score they won't find. Making the app path stand alone needs a backend and app change (for example, the app claiming saved answers by the email it verifies). Decide whether that is wanted; until then the copy stays as it is.

## Not decisions: known technical items left open

These are tracked in the QA report and don't need an owner decision. They are F-09 (bundle size), F-15, F-16, F-18, F-19, F-20, P-02 and P-03.
