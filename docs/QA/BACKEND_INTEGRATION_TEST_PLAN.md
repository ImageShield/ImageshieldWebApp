# Flow B: real-backend integration test plan

| | |
|---|---|
| **For** | The backend team (`feat/quiz-drafts`) and whoever runs flow B against dev |
| **Frontend** | `feat/quiz-flow-b-ab-testing` at `a66d022` or later (brought in line with the contract that day) |
| **Contract** | `WEB-CONTRACT-2026-12-23-SAVED-QUIZ-ANSWERS.md` (with §7 added 2026-12-24). Not in this repo; ask the backend team for the current copy. |
| **Status** | **Started 2026-12-24.** The routes are on dev. The save and the waiting step pass against dev; the steps after the email link need a real inbox (section 2). |

Results here are marked **[dev]** only when they were run against `https://dev.imageshield.com`. Everything else in the QA report comes from the local stand-in `tools/dev-api/server.mjs`, which proves only that the frontend matches our reading of the contract.

## 1. Where dev stands

| When (2026-12-24) | Probe | Result |
|---|---|---|
| Morning | `POST /v1/quiz/saved-answers/check` | `404 "no route"`: not deployed yet |
| Afternoon | `check`, `resend`, `score` with an invalid code | `400 VALIDATION_FAILED "resume_code is malformed"`: **deployed** |
| Afternoon | `claim` without a token | `401 UNAUTHORISED` |
| Afternoon | `continue` with an invalid token | `400 VALIDATION_FAILED "continue_token is malformed"` |
| Afternoon | `GET /v1/quiz` with `Origin: http://localhost:3000` | `Access-Control-Allow-Origin: http://localhost:3000`, as the contract says. Other localhost ports are refused. |

**First run against dev, in Chrome, from a switch-on build at `http://localhost:3000`:**

| Step | Result |
|---|---|
| Quiz definition | `200`, `likeness-health-v25` [dev] |
| Save at `c5d3e5c`…`e28baea` | **`400 VALIDATION_FAILED "Unrecognized key(s) in object: 'marketing_email_opt_in'"`**. The screen said "Enter a valid email address". A frontend defect against the contract, recorded as F-21 in the QA report; fixed in `a66d022`. |
| Save at `a66d022` | `201 {resume_code, expires_at}`; body `quiz_version, answers, email, first_name, last_name` only [dev] |
| Check while waiting | `200 {"status":"unverified"}` every 3 s [dev] |
| `/continue` with a malformed token | `400`, shown as "This link has expired" [dev] |

## 2. Entry criteria for the rest of the run

Done:
- ~~`feat/quiz-drafts` on dev~~ (2026-12-24).
- ~~CORS for the test origin~~: dev accepts `http://localhost:3000`, `http://127.0.0.1:3000`, `http://localhost:5173` and `http://127.0.0.1:5173`.

Still needed:
1. **An inbox the testers can open.** The verify link points at dev's API. `@example.test` addresses (used so far) receive nothing.
2. **A way to sign in on dev without a personal phone**: test numbers with a fixed OTP, or the backend team's usual approach. The claim needs a real session.
3. **A continue token**: the backend team's way to make HubSpot (or dev) issue one for a saved code, to test §7 end to end.

## 3. Testing strategy: no switch-on build on shared dev without agreement

A switch-on build (`NEXT_PUBLIC_SIGNUP_AB_TEST=on`) **splits every visitor 50/50**, so the switch stays off on the shared dev frontend unless the team agrees otherwise.

| Option | What it needs | Notes |
|---|---|---|
| **A. A local switch-on build on port 3000** against the dev API | Nothing more: dev already allows `http://localhost:3000` | **Used for the first run.** `NEXT_PUBLIC_SIGNUP_AB_TEST=on NEXT_PUBLIC_IMAGESHIELD_API_URL=https://dev.imageshield.com npx next build && npx next start -p 3000` |
| B. A separate Amplify preview branch with the switch on | A branch deployment, its origin added to dev CORS, and **approval to push** | Realistic HTTPS origin for cookies and HubSpot; before staging |
| C. Switch on for shared dev | Team agreement and a fixed window | Not recommended |

Testers enter flow B with `?flow=b` in a switch-on build. `?flow=a` returns them to flow A.

## 4. Test data and safety rules

- Invented names and team-controlled addresses only. Never a customer's details.
- **The resume code and the continue token are credentials.** Never paste them into tickets, Slack, screenshots or logs. Redact them in evidence.
- One phone number per fresh account. A number that already took the quiz is the "existing account" case (5.5).
- Every email sent counts against the limits (10 an hour per address, 200 an hour per network).

## 5. Cases by endpoint

For each case, the **expected** column is the contract as the frontend reads it. If dev answers differently, log it in section 7 as a **contract mismatch**, not a frontend defect, unless the frontend breaks on a response that does match the contract.

Shared conventions the frontend relies on:
- Errors have the shape `{"error": "<CODE>", "message": "<text>"}`.
- A 429 carries `retry_after`, in seconds.
- All saved-answers routes are anonymous except `/claim`.

### 5.1 `POST /v1/quiz/saved-answers`: save the answers and send the email

Request, from [saved-answers.ts](../../src/lib/saved-answers.ts):

```json
{ "quiz_version": "<live>", "answers": { "...": "..." }, "email": "x@team.example",
  "first_name": "Sam", "last_name": "Lee" }
```

`first_name` and `last_name` are optional and left out when blank. Nothing else is sent: the API refuses an unknown field. The 18+ box is ticked on this screen but not sent.

| ID | Case | Expected response | Expected frontend behaviour |
|---|---|---|---|
| S-1 | Valid save, names given | `201 {resume_code, expires_at}`; one email ("Verify your email address for ImageShield", valid 60 min) | Stores the code; goes to `/check-email`; `details_submitted` (flow b). **[dev] `201`, 2026-12-24** (email to an `example.test` address, not checked) |
| S-2 | No names | `201` | As S-1; the preview greets "There" |
| S-3 | An extra field | `400 VALIDATION_FAILED` naming it | Generic save error, not "Enter a valid email address". **[dev] seen at `e28baea` (F-21), fixed** |
| S-4 | Retired `quiz_version` | `400 QUIZ_VERSION_INACTIVE` | Back to question 1, with "The quiz has been updated. Please answer it again." |
| S-5 | Invalid email | `400 VALIDATION_FAILED`, message mentioning email | "Enter a valid email address" |
| S-6 | Invalid answers | `400 UNRECOGNISED_ANSWER` | "We couldn't save your answers. Please try again." |
| S-7 | Under-18 answer | Rejected? **Confirm the code.** | The frontend sends the visitor to `/not-eligible` before saving, so this only matters if the client check is bypassed |
| S-8 | Rate limit | `429 RATE_LIMITED` with `retry_after` (200 an hour per network, 10 an hour per address) | "Too many attempts. Try again in N minutes." |
| S-9 | Undeliverable address | `502 EMAIL_DELIVERY_FAILED` | "We couldn't send an email to this address. Check it and try again." |
| S-10 | Response without `expires_at` | Shouldn't happen | Known frontend weakness F-15. Report it if seen |
| S-11 | CORS from the test origin | Preflight `204` | The save goes through |

### 5.2 `POST /v1/quiz/saved-answers/check`: has the link been opened?

Request: `{ "resume_code": "<code>" }`. Called every 3 s while `/check-email` is visible, and at once when it becomes visible again.

| ID | Case | Expected response | Expected frontend behaviour |
|---|---|---|---|
| C-1 | Link not opened | `200 {"status":"unverified"}` | Keeps waiting. **[dev] `unverified` every 3 s, 2026-12-24** |
| C-2 | Link opened | `200 {"status":"ready"}` | `/preview` within one poll; `email_verified` once per code; HubSpot form send (if configured and marketing consent was given) |
| C-3 | Quiz retired since the save | `200 {"status":"retake"}` | Question 1, with "The quiz has been updated…" |
| C-4 | Code expired, claimed, or never existed | `200 {"status":"gone"}` | Question 1, with "Your saved answers are no longer available…" |
| C-5 | Malformed code | `400 VALIDATION_FAILED` | Treated as `gone` (C-4). [dev] the 400 confirmed by curl |
| C-6 | 500 or offline | `5xx` | Keeps waiting, then asks again |
| C-7 | Rate limit under polling | Should never trigger at one request per 3 s per tab. **Confirm the limit** | — |

### 5.3 `POST /v1/quiz/saved-answers/resend`: send the link again

Request: `{ "resume_code": "<code>" }`. The button sits behind a 30 s cooldown.

| ID | Case | Expected response | Expected frontend behaviour |
|---|---|---|---|
| R-1 | Still unverified | `200 {"status":"sent"}`; a second email | "We've sent it again."; cooldown restarts |
| R-2 | Already verified | `200 {"status":"ready"}` | Straight to `/preview` |
| R-3 | Retired or gone | `200 {"status":"retake"}` / `{"status":"gone"}` | As C-3 / C-4 |
| R-4 | Rate limit | `429 RATE_LIMITED` with `retry_after` | Rate-limit message |
| R-5 | Delivery failure | `502 EMAIL_DELIVERY_FAILED` | "We couldn't send the email. Try again in a minute." |
| R-6 | Earlier link after a resend | Still works until it expires (contract) | — |

### 5.4 `POST /v1/quiz/saved-answers/score`: the preview

Request: `{ "resume_code": "<code>" }`.

| ID | Case | Expected response | Expected frontend behaviour |
|---|---|---|---|
| P-1 | Verified | `200` with the same envelope as `GET /v1/me/score` (`score.live`, `score.band`, …) | Score and band shown; factors and recommendations **not** on the page; `score_preview_shown` once per code |
| P-2 | Not verified | `409 SAVED_ANSWERS_EMAIL_UNVERIFIED` | Back to `/check-email` |
| P-3 | Retired | `409 QUIZ_VERSION_INACTIVE` | Question 1, with "updated" |
| P-4 | Gone | `404 SAVED_ANSWERS_NOT_FOUND` | Question 1, with "no longer available" |
| P-5 | Words under the score | The response carries risk factors and recommendations (contract §4) | Not put on the page before the code; placeholder shapes instead |
| P-6 | Replica lag: `/check` says `ready`, `/score` says unverified | Shouldn't happen | Possible loop between `/check-email` and `/preview` (F-19). Report it if seen |

### 5.5 `POST /v1/quiz/saved-answers/claim`: make the answers the account's quiz

Request, with `Authorization: Bearer <access token>` from the OTP sign-in: `{ "resume_code": "<code>" }`, plus `"replace": true` only after the visitor chooses to replace. A 401 is refreshed and retried once.

| ID | Case | Expected response | Expected frontend behaviour |
|---|---|---|---|
| CL-1 | New account | `201` with the score envelope plus `email_result: "added"` | `/score`; code cleared; email attached to the account |
| CL-2 | Account already has this email | `201`, `email_result: "kept"` | `/score` |
| CL-3 | Email belongs to another account | `201`, `email_result: "in_use"` | `/score` plus "This email is already on another ImageShield account…" |
| CL-4 | Account already took the quiz | `409 QUIZ_ALREADY_TAKEN` | "You took the quiz before" with Replace / Keep |
| CL-5 | Replace | `201` with `replace: true`; the new answers overwrite | `/score` with the new score |
| CL-6 | Keep | No request | `/score` with the earlier score; the new answers are never posted, even on Back |
| CL-7 | Claim twice (double click, second tab) | Second call `404`; then `GET /v1/me/score` `200` | Treated as done: `/score` |
| CL-8 | Gone, with no score on the account | `404`, then `GET /v1/me/score` `404` | Question 1, with "no longer available" |
| CL-9 | Retired | `409 QUIZ_VERSION_INACTIVE` | Question 1, with "updated" |
| CL-10 | Not verified | `409 SAVED_ANSWERS_EMAIL_UNVERIFIED` | Back to `/check-email` |
| CL-11 | Expired access token | `401`, refresh, retry | Claim succeeds without the visitor noticing |
| CL-12 | Replace fails with `500`, then "Try again" | Second call is `replace: true` | Not asked again (fixed in F-11) |
| CL-13 | HubSpot | The claim starts the backend sync; it and the browser's form send are keyed on the same email, so one contact (contract §3) | Check in HubSpot: one contact, first name kept |

### 5.6 `PATCH /v1/me/profile`: the first name after the code

Sent by `verifyOtp` before the claim: `{ "first_name": "Sam" }`, plus `date_of_birth` when the account needs the placeholder. `last_name` is left out.

| ID | Case | Expected | Check |
|---|---|---|---|
| PR-1 | First name only | `200` | `last_name` on record is **not** blanked |
| PR-2 | Existing account with a different first name | `200` | Product: is overwriting the name intended? (see [OPEN_DECISIONS.md](OPEN_DECISIONS.md)) |
| PR-3 | Order | Profile PATCH happens before the claim | HubSpot sync sees the first name |

### 5.7 The verify page (on the API)

| ID | Case | Expected |
|---|---|---|
| V-1 | Open a fresh link | A page saying the email is verified, telling the visitor to go back to the quiz tab. **No resume code in the link or the page.** |
| V-2 | Open it again | A sensible page (already verified) |
| V-3 | Expired link | A sensible page; `/check` stays `unverified` |
| V-4 | Malformed or unknown token | A sensible page; no server error text |
| V-5 | Link opened on another device | `/check` turns `ready` on the original device |
| V-6 | Wording | "Email verified. Go back to the page where you took the quiz to see your score." No link back (contract §2) |

### 5.8 `POST /v1/quiz/saved-answers/continue`: marketing's link (contract §7)

The page `/continue?t=<token>` takes `t` out of the address bar before anything else runs, sends no referrer, and posts `{ "continue_token": "<t>" }` with no `Authorization`.

| ID | Case | Expected response | Expected frontend behaviour |
|---|---|---|---|
| CO-1 | Fresh token, email verified | `200 {resume_code, expires_at}` | Code stored (replacing any), browser put in flow b, `check` → `ready` → `/preview`; no HubSpot form send |
| CO-2 | Fresh token, email not verified | `200` | `/check-email` |
| CO-3 | Token used before, older email, claimed, or older than 30 days | `404 SAVED_ANSWERS_NOT_FOUND` | "This link has expired" with "Take the quiz" |
| CO-4 | No or mangled token | `400` | As CO-3. **[dev] 2026-12-24** |
| CO-5 | Another device | `200` | Works the same; the original device's code still works |
| CO-6 | Switch off in that build | Not called (token not spent) | "This link has expired" (open decision D-11) |
| CO-7 | Token exposure | — | Token in no URL after load, no referrer, no analytics, no log; only in the continue body |

## 6. End-to-end journeys in the browser

Run with the switch-on build from section 3. Real Chrome is enough for the first pass, plus Safari on an iPhone before staging.

| ID | Journey |
|---|---|
| E-1 | Fresh visitor, whole flow B: quiz → email → real email → link → preview → phone → OTP → full score |
| E-2 | E-1 with the link opened on a phone and the quiz left open on a laptop |
| E-3 | Close the tab after saving, return the next day: "Welcome back" → continue |
| E-4 | Existing account (a number that already took the quiz): replace, and separately keep |
| E-5 | The quiz version changes mid-flow (backend switches the version during the run): the "updated" notice at each step |
| E-6 | Expired code (backend shortens the expiry, or waits): the "no longer available" notice |
| E-7 | Analytics with GTM Preview on the test origin: every event carries `flow`; `email_verified` and `score_preview_shown` once per code |
| E-8 | HubSpot: once the real form ID is set, one submission per code, only `firstname` + `email`, no code anywhere |
| E-9 | Flow A on the same build (`?flow=a`): unchanged |
| E-10 | Marketing's continue link on a phone, after taking the quiz on a laptop |

The automated scripts in `docs/QA/flow-ab-evidence/scripts/` can drive most of this. Set `BASE` to the test build, and change `API` in `lib.mjs` to the dev API. Two catches:
- They read verify links and continue tokens from the stand-in's log, which doesn't exist on dev. On dev, open the links from the inbox by hand.
- They use fixed OTP `123456`. Replace it with dev's test-number code.

## 7. Contract mismatch log (kept apart from frontend defects)

Record every difference between dev and the contract here. Frontend defects go in the [QA report](FLOW_AB_QA_REPORT.md)'s findings table, not here. A row only moves to the QA report once both sides agree the contract is right and the frontend is wrong.

| # | Date | Endpoint / case | Contract says | Dev does | Impact on the frontend | Owner | Resolution |
|---|---|---|---|---|---|---|---|
| — | — | *(none so far. The one difference found on dev, the refused `marketing_email_opt_in`, was the frontend's: F-21)* | | | | | |

## 8. Questions for the backend team

Answered by the contract, so no longer asked: CORS on dev; the email wording and its 60-minute life; error codes and statuses; rate limits; the 30-day code; the words in `/score`; the claim's HubSpot sync; the verify page.

Still open:
1. Test phone numbers with a fixed OTP on dev, so the claim can be tested without a personal phone.
2. How to get a continue token on dev for a saved code (§7).
3. `PATCH /v1/me/profile` with only `first_name`: is `last_name` left alone?
4. Is there an under-18 rejection on the save? (The site turns under-18 answers away before saving.)
5. §6 step 4 says to clear the code "whatever the claim answered". But after `QUIZ_ALREADY_TAKEN` the replace needs the code, and after a `401` the retried claim needs it. The site keeps it until the claim has settled. Is that the intent?
6. Please add the contract to this repo, or confirm where the current copy lives.

## 9. Exit criteria for READY FOR STAGING (integration part)

- Every case in section 5 has been run against dev, with its result recorded.
- Every contract mismatch in section 7 has been resolved, or accepted in writing.
- E-1 to E-9 pass, including real email in Chrome and in iOS Safari.
- No resume code in any URL, log, analytics payload or HubSpot submission (re-check BA.12, BB.14, BB.18).
- The decisions in [OPEN_DECISIONS.md](OPEN_DECISIONS.md) are made, and any code they need is merged.
