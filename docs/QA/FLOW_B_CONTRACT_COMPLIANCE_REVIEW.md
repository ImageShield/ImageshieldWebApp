# Flow B: contract compliance review

| | |
|---|---|
| **For** | Engineering lead, QA, the backend team, the product owner and privacy |
| **Branch / HEAD** | `feat/quiz-flow-b-ab-testing` at `6d6e94f` (no source change since `99ad031`; `6d6e94f` is docs only) |
| **Contract** | `WEB-CONTRACT-2026-12-23-SAVED-QUIZ-ANSWERS`, the copy shared in the session on 2026-12-24, which includes §7 "Added 2026-12-24". It is not in this repo. If a later revision exists, the sections it changes must be reviewed again. |
| **Date** | 2026-12-24 |
| **Scope** | Review only. No application code was changed. Nothing was pushed, merged or deployed. |
| **Verdict** | **Not ready for staging approval.** The frontend matches most of the contract. However, the end-to-end path is unverified against the real backend after the email link, and there are 4 new low-severity defects and 7 open product or privacy decisions. Section 10 lists what must happen first. |

## How to read this

**Status of each requirement:**

| Status | Meaning |
|---|---|
| **VERIFIED** | The code does what the contract says, and a test that ran proves it (unit, browser against the stand-in, or real dev). |
| **PARTIALLY VERIFIED** | The code does it, but the proof is incomplete: stand-in only, code reading only, or one path of several. |
| **NOT VERIFIED** | No evidence either way. Usually the real backend or an external service is needed. |
| **NON-COMPLIANT** | The code differs from the contract's wording. Each case says whether the difference is deliberate and who has to settle it. |

**Evidence tags:**

| Tag | What it is | Limits |
|---|---|---|
| `[code]` | Read in the source at `6d6e94f`, cited as `file:line`. | Shows intent, not behaviour. |
| `[unit]` | Vitest, re-run during this review: **49 files, 634/634 passed**. `tsc --noEmit` and ESLint also re-run: clean. | Mocks answer instantly. |
| `[browser]` | Chrome (headless, `playwright-core`) against the local stand-in API `tools/dev-api/server.mjs`. The run is from earlier on 2026-12-24 after the contract fixes, with results in `docs/QA/flow-ab-evidence/results/after-contract/`. IDs such as `CN.4` refer to those files. **Not re-run in this review.** | The stand-in is our own reading of the contract. Every external request (GTM, Meta, HubSpot script) is **aborted**, and most runs reject cookies, so no real tag ever ran. |
| `[dev]` | Run against `https://dev.imageshield.com` from a switch-on local build at `http://localhost:3000`. | Only the steps before the email link, plus a malformed continue token. |

---

## 1. Summary

| Area | VERIFIED | PARTIALLY | NOT VERIFIED | NON-COMPLIANT |
|---|---|---|---|---|
| Journey (§2 of this review) | 7 | 5 | 0 | 0 |
| API routes (§3, including 3.7) | 34 | 8 | 1 | 1 |
| `/continue` (§4) | 8 | 6 | 1 | 0 |
| Claim sequence (§5) | 10 | 3 | 1 | 1 |
| Switch and continuation (§6) | 9 | 1 | 1 | 0 |
| Privacy and consent (§7) | 5 | 3 | 3 | 0 |

"VERIFIED (stand-in)" rows count as VERIFIED here. Their limits are stated in each row: the stand-in is our own reading of the contract.

**The two NON-COMPLIANT items are both deliberate and documented:**
- **Code clearing after the claim (§6.4, D-12):** the code is kept while a claim still needs it, not cleared "whatever the claim answered".
- **HubSpot form send gated on cookie-banner marketing consent (§3, D-2):** the contract asks for the send on the first `ready`, with no condition.

**New defects found in this review:** CR-1 to CR-4 in section 9.1, all Low. None blocks dev integration. CR-1 and CR-2 should be fixed before staging.

**The largest gaps are not in the code.** They are in what has never been run against the real backend:
- the email link;
- the score;
- the claim, with all three `email_result` values;
- a real continue token;
- the HubSpot form;
- the GTM container.

---

## 2. The user journey

Quiz → name/email/18+ → save → email verification → score preview → phone + SMS consent → OTP → profile update → claim → full results.

| # | Transition | API call | Where | Status | Evidence |
|---|---|---|---|---|---|
| J-1 | Quiz finished → `/email` (flow B only) | `GET /v1/quiz` (definition) | `QuizFlow.tsx`, `FlowBOnly.tsx:25-32` | VERIFIED | `[browser]` BA.0; `[dev]` quiz `200 likeness-health-v25` |
| J-2 | `/email`: names optional, email required, 18+ required, "See my score" disabled until ticked | none | `EmailForm.tsx:240,261`, `contact.ts:131-158` | VERIFIED | `[unit]` EmailForm tests; `[browser]` BA.1a, BA.1b, BA.1–BA.3 |
| J-3 | "See my score" → save → code to localStorage → `/check-email` | `POST /v1/quiz/saved-answers` | `EmailForm.tsx:99-179`, `saved-answers.ts:222-277` | VERIFIED | `[dev]` save `201`, body is only the five contract fields; `[browser]` BA.9–BA.12 |
| J-4 | `/check-email` waits; the link is opened on the API's page | `POST …/check` every 3 s | `CheckEmail.tsx:138-190` | PARTIALLY VERIFIED | `[dev]` `unverified` every 3 s. **The real email and link were never opened** (no inbox). `[browser]` BB.2–BB.15 against the stand-in. |
| J-5 | `ready` → HubSpot form (once per code) → `/preview` | `POST …/check`; HubSpot Forms API | `CheckEmail.tsx:78-91`, `saved-answers.ts:166-181` | PARTIALLY VERIFIED | `[browser]` BB.15, BB.17–BB.19 with a **mocked** HubSpot endpoint. Form ID unset (D-3). |
| J-6 | `/preview` shows the score; the rest is placeholder shapes | `POST …/score` | `ScorePreview.tsx:76-109,195-217` | PARTIALLY VERIFIED | `[browser]` BC.1–BC.6 (stand-in). Never run against dev. |
| J-7 | Phone + required SMS consent + optional promo SMS → OTP sent | `POST /v1/auth/otp` | `PhoneStepForm.tsx:42-81` | VERIFIED | `[browser]` BD.3–BD.9; existing flow A route |
| J-8 | OTP verified → tokens stored → `GET /v1/me` → profile PATCH | `POST /v1/auth/otp/verify`, `GET /v1/me`, `PATCH /v1/me/profile` | `OtpForm.tsx:122-152`, `browser-auth.ts:151-207,251-280` | PARTIALLY VERIFIED | `[browser]` BE.4 (stand-in). **Never run against dev** (no OTP test number). |
| J-9 | `/calculating` claims (not `POST /v1/quiz/responses`) | `POST …/claim` | `Calculating.tsx:197-201`, `quiz-submit.ts:150-178` | PARTIALLY VERIFIED | `[unit]` Calculating.claim (7); `[browser]` BE.1–BE.6 (stand-in). Never run against dev. |
| J-10 | Claim → full results from the claim's envelope | none (cached envelope) | `quiz-submit.ts:39-46,161`, `ScoreLoader.tsx` | VERIFIED | `[browser]` BE.1, BE.9 |
| J-11 | Code cleared after the claim | none | `quiz-submit.ts:198-201` | VERIFIED (for success) | `[browser]` BE.6, BE.replace.4. Other outcomes: see §5. |
| J-12 | Back from `/score` does not claim or post again | none | `Calculating.tsx:192-196` | VERIFIED | `[browser]` BE.10, BE.keep.4 |

**Error states along the way:** covered per route in section 3.

**Known journey loops still open** (from the QA report; re-read in code, still present):
- **F-16:** browser Back from `/preview` lands on `/email` in "change" mode, because `/check-email` was replaced by `/preview` in history. Submitting there saves again and re-emails an already-verified address. `EmailForm.tsx:81-97`.
- **F-19:** if `/check` says `ready` but `/score` says `SAVED_ANSWERS_EMAIL_UNVERIFIED` (replica lag), `/check-email` and `/preview` can bounce between each other. `CheckEmail.tsx:81-85`, `ScorePreview.tsx:101`.

---

## 3. The seven routes

Every route is called through `call()` in `src/lib/api-client.ts`. That function adds `Authorization` only when `authenticated: true` (`api-client.ts:121-126`). The six anonymous routes never pass it.

### 3.1 Save: `POST /v1/quiz/saved-answers`

| Requirement (contract §1) | Implementation | Status | Evidence |
|---|---|---|---|
| No `Authorization` | `call()` without `authenticated` (`saved-answers.ts:225`) | VERIFIED | `[unit]` "posts … nothing else - with no Authorization"; `[dev]` |
| Body is only `quiz_version, answers, email, first_name, last_name`; an unknown field is a 400 | `saved-answers.ts:226-234`; names only when non-blank | VERIFIED | `[unit]`; `[browser]` BA.10, BA.16; `[dev]` `201` at `a66d022` (F-21 was the opposite) |
| Names optional, at most 100 characters, blank counts as none | Trimmed and capped at **80** (`contact.ts:53,153-154`); blank not sent | VERIFIED | Stricter than the contract on purpose (same cap as flow A). `[browser]` BA.3, BA.11 |
| Called at "See my score" | `EmailForm.tsx:137` | VERIFIED | `[browser]` BA.9 (one save on a double click) |
| `201` → `resume_code` to localStorage with the first name | `EmailForm.tsx:159-164`, `saved-answers.ts:90-97` | VERIFIED | `[browser]` BA.12 |
| `expires_at` 30 days; past it, drop without a call | `readSaved` drops on expiry (`saved-answers.ts:81-85`) | VERIFIED | `[unit]` "drops an expired code without a call"; `[browser]` BC.10 |
| Answers also kept in session storage until the claim | `funnel-state.ts` (answers untouched by the save) | VERIFIED | `[code]`; `[browser]` BB.25 (Change email re-uses them) |
| 400 `QUIZ_VERSION_INACTIVE` → reload the quiz and ask again | `saved-answers.ts:238-244`; `EmailForm.tsx:145-152` invalidates the definition and notes why | VERIFIED | `[browser]` BA.17–BA.19 |
| 400 `VALIDATION_FAILED` naming `email` → "Enter a valid email address"; anything else is a bug | Matched on `^\s*email\b` (`saved-answers.ts:248`); others → the generic save error | VERIFIED | `[unit]` (unrecognized-key case → failed); `[dev]` F-21 history |
| 400 `UNRECOGNISED_ANSWER` → a bug | Generic save error | VERIFIED | `[unit]` |
| 429 → "Too many attempts. Try again in N minutes" from `retry_after` | `rateLimitMessage` (`saved-answers.ts:193-199,251-253`) | VERIFIED | `[unit]`; `[browser]` BA.5 |
| 502 `EMAIL_DELIVERY_FAILED` → the contract's sentence | `saved-answers.ts:254-259`, exact text | PARTIALLY VERIFIED | `[unit]`. Real 502 never seen on dev. |
| 500 → nothing kept; try once more | Generic error, the button re-enabled for a manual retry | VERIFIED | `[browser]` BA.4 |
| Name/email step excluded from HubSpot capture | `data-hs-do-not-collect="true"` (`EmailForm.tsx:182`) | VERIFIED | `[browser]` BA.15, BA.14 |
| Duplicate requests | Button disabled while sending (`EmailForm.tsx:102,261`) | VERIFIED | `[browser]` BA.9 |
| Existing-user scenario | Not applicable before sign-in | — | — |

**Known open item: F-15.** A `201` without `expires_at` is stored, then dropped on the next read, because `isSaved` needs a string. `saved-answers.ts:51-61`. The contract always sends it, so this is Low.

### 3.2 Resend: `POST /v1/quiz/saved-answers/resend`

| Requirement (contract §2) | Implementation | Status | Evidence |
|---|---|---|---|
| No `Authorization`; body `{ resume_code }` | `saved-answers.ts:316-322` | VERIFIED | `[unit]` "sends the code in the body only" |
| `sent` → "We've sent it again." | `CheckEmail.tsx:211-215` | VERIFIED | `[browser]` BB.6 |
| `ready` → score; `retake`/`gone` → drop the code, start the quiz | `settle` (`CheckEmail.tsx:78-91`) | PARTIALLY VERIFIED | `[code]`; the `ready` path shares `settle` with the polling (BB.15). No browser run made a resend answer `retake` or `gone`. |
| Button disabled 30 s after each send | `RESEND_COOLDOWN_S = 30`, also on arrival (`CheckEmail.tsx:27,53,192-196`) | VERIFIED | `[browser]` BB.7 |
| 429 → minutes; 502 → "We couldn't send the email. Try again in a minute." | `saved-answers.ts:327-333` | VERIFIED | `[unit]` "maps a resend's rate limit to minutes" |
| Earlier links still work | Backend behaviour | NOT VERIFIED | `[browser]` BB.31 is a NOTE: the stand-in can't prove it; needs dev + inbox |

### 3.3 Check: `POST /v1/quiz/saved-answers/check`

| Requirement (contract §2, §3) | Implementation | Status | Evidence |
|---|---|---|---|
| No `Authorization`; body `{ resume_code }` | `saved-answers.ts:292-298` | VERIFIED | `[unit]`; `[dev]` |
| Every 3 s while visible; at once on `visibilitychange`; stop after 30 min; then "I've opened the link" checks once | `CheckEmail.tsx:22-27,138-190,222-242` | VERIFIED | `[browser]` BB.2–BB.5, BB.28–BB.30; `[dev]` 3 s cadence |
| One request at a time | `inFlight` guard (`CheckEmail.tsx:142,164-173`) | VERIFIED | `[browser]` BB.5 |
| `unverified` while waiting → keep waiting | `settle` ignores it | VERIFIED | `[dev]` |
| `ready` / `retake` / `gone` while waiting | `CheckEmail.tsx:81-88` | PARTIALLY VERIFIED | `ready`: `[browser]` BB.15 (stand-in). `retake`/`gone`: `[code]` and `[unit]` RestartNotice. |
| Arriving with a code: "Continue where you left off" / "Start again"; the screen shows nothing from the quiz | `ResumeGate.tsx:47-106`, on `/quiz` and `/quiz/questions` | VERIFIED | `[browser]` BB.9, BB.9b–BB.9d, BB.10, BB.22 |
| 400 (malformed code) → `gone` | `saved-answers.ts:305-307` | VERIFIED | `[unit]` "treats a malformed code (400) as gone"; `[dev]` probes return 400 for a malformed code |
| A failure to ask is not an answer | `{ok:false}` → keep waiting (`saved-answers.ts:303,308`) | VERIFIED | `[unit]`; `[browser]` BB.26–BB.27 |
| First `ready` in this browser → HubSpot form with first name + email, remembered in localStorage | `noteEmailVerified` (`saved-answers.ts:166-181`), from `CheckEmail`, `ResumeGate` and `ScorePreview` | **NON-COMPLIANT (deliberate, D-2)** | Gated on cookie-banner marketing consent (`hubspot-form.ts:44`). The contract sets no condition. Unset form ID (D-3) means nothing is sent today. Mechanics: `[unit]` hubspot-form (6); `[browser]` BB.17–BB.19 with a mocked endpoint. |

**One thing to note, not a defect:** the gate runs only on `/quiz` and `/quiz/questions`. A visitor arriving on `/` meets it after "Take the quiz". `[code]`

### 3.4 Score: `POST /v1/quiz/saved-answers/score`

| Requirement (contract §4) | Implementation | Status | Evidence |
|---|---|---|---|
| No `Authorization`; after `ready` | `saved-answers.ts:344-348`; `ScorePreview.tsx:83` | PARTIALLY VERIFIED | `[unit]`, `[browser]` BC.4. Not run on dev. |
| Asked again on a return visit (stored nowhere) | Fetched on every mount | VERIFIED | `[browser]` BB.23, BC.7 |
| 409 `SAVED_ANSWERS_EMAIL_UNVERIFIED` → "Check your email" | `saved-answers.ts:352`, `ScorePreview.tsx:101` | VERIFIED | `[browser]` BC.11 |
| 409 `QUIZ_VERSION_INACTIVE` → drop the code, start the quiz | `saved-answers.ts:353`, `ScorePreview.tsx:102` | PARTIALLY VERIFIED | `[code]`, `[unit]` RestartNotice; no browser run |
| 404 `SAVED_ANSWERS_NOT_FOUND` → drop, start the quiz | `saved-answers.ts:354-356` | VERIFIED | `[browser]` BE.11, BC.9 |
| Blur: placeholders, not the real words | `ScorePreview.tsx:195-217`; no factor text rendered | VERIFIED | `[browser]` BC.3 (fixture text absent from the DOM) |
| `score: null` in a `200` | Shown as "couldn't load" with a retry (`ScorePreview.tsx:86-89`) | PARTIALLY VERIFIED | `[code]`. The contract doesn't define it. |

### 3.5 Claim: `POST /v1/quiz/saved-answers/claim`

See section 5.

### 3.6 Continue: `POST /v1/quiz/saved-answers/continue`

See section 4.

### 3.7 The routes the flow re-uses

| Route | Requirement | Status | Evidence |
|---|---|---|---|
| `POST /v1/auth/otp` | Phone only (`phone_e164`) | VERIFIED | `[browser]` BD.9 |
| `POST /v1/auth/otp/verify` | As flow A | PARTIALLY VERIFIED | `[browser]` stand-in; flow A uses it in production |
| `PATCH /v1/me/profile` | `first_name` only, before the claim | PARTIALLY VERIFIED | See section 5 |
| `POST /v1/me/email` | No longer called | VERIFIED | `[browser]` BE.5 |
| `POST /v1/quiz/responses` | Not called in flow B | VERIFIED | `[browser]` BE.5 |
| `GET /v1/me/score` | After a claim 404, and on "keep my earlier answers" | VERIFIED | `[unit]` saved-answers claim-404 tests; `[browser]` BE.keep.2 |
| `POST /v1/auth/refresh` | On a claim 401 | VERIFIED | `[browser]` BE.2 (one refresh, one retry) |

---

## 4. `/continue` (priority)

**The pieces:**
- **`src/app/continue/page.tsx`:** metadata `referrer: "no-referrer"`, `robots` noindex, and an inline script that takes `t` during HTML parsing.
- **`next.config.ts:34-39`:** a `Referrer-Policy: no-referrer` response header.
- **`src/components/funnel/ContinueLink.tsx`:** sends the token, stores the code and routes the visitor.
- **`src/lib/saved-answers.ts:374-395`:** the call itself.

| # | Requirement (contract §7, "Rules for the code") | Implementation | Status | Evidence |
|---|---|---|---|---|
| CN-a | Works on **any** browser or device | Doesn't need prior state. `joinFlowB()` puts the browser in flow B (`ContinueLink.tsx:54`, `flow.ts:100-104`). | PARTIALLY VERIFIED | `[browser]` CN.2, CN.3: a second context that was in flow A lands on `/preview`. Stand-in only. **Real token never tested** (no way to get one on dev). |
| CN-b | Reads the one-time token | The inline script reads `t` (`page.tsx:20`). Fallback for a client navigation: `takeToken` (`ContinueLink.tsx:30-42`). | VERIFIED | `[unit]` "uses the token the page's script already took"; `[browser]` CN.2 |
| CN-c | Removed from the address bar straight away (`history.replaceState`), before analytics, the Meta Pixel or anything else | The parse-time inline script calls `replaceState` before React hydrates. GTM and HubSpot are `next/script` with the default `afterInteractive`, which runs after hydration (`TrackingScripts.tsx:45,58`). | PARTIALLY VERIFIED | `[browser]` CN.4: no URL carries the token after load. **No run had tags loaded:** external requests were aborted and consent was not given in the CN context. That analytics and the Pixel never see `t` is shown by load order (`[code]`), not by a run with GTM and the Pixel live. |
| CN-d | No referrer | Header `Referrer-Policy: no-referrer` plus the meta tag | PARTIALLY VERIFIED | `[browser]` CN.1, CN.4 against `next start` (F-24 found and fixed here). **Not verified on Amplify:** the header comes from `next.config.ts` `headers()` and must be confirmed on the hosted build. |
| CN-e | Sent only in the API request body, no `Authorization` | `call()` with `{ continue_token }` (`saved-answers.ts:376-380`) | VERIFIED | `[unit]` "trades the token, in the body and with no Authorization"; `[browser]` CN.4 |
| CN-f | Not in the dataLayer, logs, HubSpot | Nothing logs. No HubSpot send for a continued code (`saved-answers.ts:173`). | VERIFIED (first-party) | `[browser]` CN.6, CN.7; `[unit]` ContinueLink "sends HubSpot no form". Hosting access logs: see N-8. |
| CN-g | `200` → store the code exactly as after a save (replacing any), then `check` → `ready` → score → phone step | `writeSaved` (`ContinueLink.tsx:62`) then `checkSaved` (`:68-77`) | VERIFIED (stand-in) | `[browser]` CN.2, CN.3, CN.5; `[unit]` |
| CN-h | `404` → "This link has expired" + a button to take the quiz | `continueSaved` → `expired` (`saved-answers.ts:390-392`); UI at `ContinueLink.tsx:127-141` | VERIFIED (stand-in) | `[unit]` it.each 404; `[browser]` CN.8 |
| CN-i | `400` (none, mangled) → as 404 | Blank or missing token → expired with no call (`ContinueLink.tsx:50`); 400 → expired | VERIFIED | `[unit]` it.each 400, "no token"; `[dev]` malformed → `400` → "This link has expired" |
| CN-j | Single use: reuse shows expired | Server-side | PARTIALLY VERIFIED | `[browser]` CN.8 (the stand-in is single-use). Real backend not tested. |
| CN-k | The original device's code keeps working | Not touched | PARTIALLY VERIFIED | `[browser]` CN.9 (stand-in) |
| CN-l | The continued code claims like any other | Same claim path | NOT VERIFIED | Never claimed from a continued code, even in the stand-in run. |
| CN-m | Continues through check, score preview and OTP | `unverified` → `/check-email`; `retake` → quiz with a note; `gone` → expired; check failure → `/preview` (`ContinueLink.tsx:68-77`) | PARTIALLY VERIFIED | `[unit]` unverified and retake paths; `[browser]` up to the preview. The OTP from a continued device was not run. |
| CN-n | Failure to reach the route | "We couldn't open your link just now…" + Try again (`ContinueLink.tsx:144-163`) | VERIFIED | `[unit]` "offers a retry" |
| CN-o | Crawlers | `robots: noindex` and the robots.txt disallow | VERIFIED | `[unit]` robots.test |

### 4.1 Problems found in `/continue`

- **CR-1, browser reassigned before the token is checked (Low):**
  - **The defect:** `open()` calls `joinFlowB()` (`ContinueLink.tsx:54`) before `continueSaved` (`:56`). A browser in flow A that opens a used, old or mangled link ends on "This link has expired" but stays in flow B for good. A fresh device is also moved, after `FlowCapture` has already drawn its 50/50 pick.
  - **Why it matters:** the test's assignment gets polluted by people who never continued.
  - **The fix to discuss:** check storage first, then call `joinFlowB()` only after a `200`.
- **CR-2, storage refused after the token was spent (Low):**
  - **The defect:** if `writeSaved` fails after a `200` (`ContinueLink.tsx:62-63`), the visitor sees the storage-blocked message and a "Try again". That button re-sends a token the API has already spent, so it can only end on "expired".
  - **Why it's unlikely:** `joinFlowB()` has just proved storage writable.
- **CR-3, missing `expires_at` (Low):** a `200` without `expires_at` is stored with `expiresAt: ""` (`saved-answers.ts:387`), which `readSaved` never expires. This is the opposite of F-15 for the save.
- **Note, not a defect:** the token arrives in the page request's query string, by the contract's design. It is therefore in the hosting access logs (Amplify / CloudFront), in HubSpot's click tracking (which minted it), and in the browser's own history entry for the arrival. See N-8 and N-9.

---

## 5. The claim sequence

**Required order (contract §6):**
1. `PATCH /v1/me/profile` `{ first_name }`;
2. claim;
3. render the full page from the claim;
4. clear the code, the first name and the HubSpot mark.

| # | Requirement | Implementation | Status | Evidence |
|---|---|---|---|---|
| CL-1 | PATCH **before** the claim | `verifyOtp` awaits `saveLead` before resolving (`browser-auth.ts:199`). The claim starts only on `/calculating`, after navigation (`OtpForm.tsx:122-152`). | PARTIALLY VERIFIED | Order guaranteed by `[code]`. `[unit]` browser-auth, flow B body. `[browser]` BE.4 checks the PATCH body, **not the order.** No test asserts PATCH-then-claim. |
| CL-2 | PATCH carries only `first_name` (plus the existing birth-date placeholder when missing) | `browser-auth.ts:258-261` | VERIFIED | `[unit]`; `[browser]` BE.4 |
| CL-3 | A failed PATCH must not let the claim blank the HubSpot first name | `saveLead` **swallows** errors (`browser-auth.ts:277-279`) and the claim goes ahead | **PARTIALLY VERIFIED, defect CR-4** | See 9.1 |
| CL-4 | Claim with `Authorization: Bearer`, body `{ resume_code }` or `{ resume_code, replace: true }`, no `Idempotency-Key` | `callAsUser` (`saved-answers.ts:433-435`) | VERIFIED | `[unit]`; `[browser]` BE.3 |
| CL-5 | `201` → render the full page from it | Cached envelope (`quiz-submit.ts:161`) | VERIFIED | `[browser]` BE.1, BE.9 |
| CL-6 | `email_result: added` / `kept` → nothing | `consumeEmailNotice` returns null (`saved-answers.ts:492-498`) | PARTIALLY VERIFIED | `[unit]` "speaks only for in_use". `added`: `[browser]` BE.inuse.1. **`kept` never produced in a run.** None of the three tested on dev. |
| CL-7 | `in_use` → the contract's sentence | Shown above the report (`ScoreLoader.tsx:37`, `ScoreResult`) | VERIFIED (stand-in) | `[browser]` BE.inuse.2 |
| CL-8 | 404 → `GET /v1/me/score`: `200` done; any `404` start the quiz | `accountHasScore` (`saved-answers.ts:459-481`) | VERIFIED, with one documented difference | `[unit]` both 404 tests. **Difference:** a network or 5xx failure of that GET counts as "done" and goes to `/score`, which has its own retry. The contract lists only 200 and 404. |
| CL-9 | 409 `QUIZ_ALREADY_TAKEN` → ask; Yes → `replace: true`; No → drop the code, show `/v1/me/score` | `Calculating.tsx:235-272`, `quiz-submit.ts:181-186` | VERIFIED (stand-in) | `[unit]` Calculating.claim, Calculating.replace; `[browser]` BE.keep.1–4, BE.replace.1–4 |
| CL-10 | 409 `QUIZ_VERSION_INACTIVE` → start the quiz | `saved-answers.ts:451-458` | VERIFIED | `[unit]` RestartNotice |
| CL-11 | 409 `SAVED_ANSWERS_EMAIL_UNVERIFIED` → "Check your email" | `Calculating.tsx:104-106` | VERIFIED | `[unit]` |
| CL-12 | 401 → refresh, claim again | `callAsUser` refreshes and retries once (`api-client.ts:212-231`); a second 401 → back to `/preview` with the code kept | VERIFIED (stand-in) | `[browser]` BE.2 (claims=2, refresh=1) |
| CL-13 | Clear the code etc. "**whatever the claim answered**" | Cleared on success, "done", "keep earlier", restart. **Kept** after `QUIZ_ALREADY_TAKEN`, an expired session, `unverified` and a retryable failure (`quiz-submit.ts:150-178`). | **NON-COMPLIANT (deliberate, D-12)** | The literal rule contradicts §5's replace and unverified paths, which need the code. Backend question 5 in the integration plan. |
| CL-14 | The claim sends the "quiz completed" messages; the site sends none of its own | No other call | VERIFIED | `[browser]` BE.5 |
| CL-15 | Whole sequence against dev | — | NOT VERIFIED | Needs an OTP test number and an inbox |

**Existing-account cases.** The replace and keep paths are covered above. "Expired token" means the access token, handled by CL-12; for an expired resume code, see CL-8.

---

## 6. The switch and continuation

**The switch** is `NEXT_PUBLIC_SIGNUP_AB_TEST`, read at build time (`flow.ts:35-37`).

| # | Scenario | Behaviour | Status | Evidence |
|---|---|---|---|---|
| SW-1 | Switch OFF, fresh visitor | Flow A, nothing stored | VERIFIED | `[browser]` P4.7; `[unit]` flow.test |
| SW-2 | Switch OFF, `?flow=b` | Ignored, nothing stored | VERIFIED | `[browser]` P4.bypass |
| SW-3 | Switch OFF, stored `b` + code | Flow A; `/email`, `/check-email`, `/preview` hand over to `/details`; no saved-answers call; no "Welcome back" | VERIFIED | `[browser]` P4.rollback, P4.off/*, P4.offcalls, P4.offgate; `[unit]` FlowBKillSwitch |
| SW-4 | Switch ON, fresh visitor | 50/50 on the first page (`FlowCapture.tsx:11-16`) | VERIFIED | `[browser]` P4.1 (300 browsers), P4.2, P4.3 |
| SW-5 | Switch ON, existing A | Stays A; `?flow=b` moves it (D-5) | VERIFIED | `[browser]` P4.6 |
| SW-6 | Switch ON, existing B | Stays B | VERIFIED | `[browser]` P4.2, P4.3 |
| SW-7 | Direct `/email`, `/check-email`, `/preview` with no state | Flow B: on to `/quiz/questions` (via `/email` for the last two). Flow A: `/details`, then the quiz. A fresh visitor is assigned on that page. | VERIFIED | `[browser]` BC.12 (NOTE entries record the destinations) |
| SW-8 | Switch ON, `/continue` on a flow A browser | Moved to B; works | VERIFIED (stand-in) | `[browser]` CN.3. See CR-1 for the failure case. |
| SW-9 | Switch OFF, `/continue` | No call; the token is not spent; shows "This link has expired" | PARTIALLY VERIFIED | `[unit]` "keeps the kill switch"; no browser run on a switch-off build |
| SW-10 | Switch turned off while visitors are mid-flow B | They become flow A; their codes stay in storage but are not used; their emailed links can't finish | VERIFIED (behaviour) | `[browser]` P4.rollback |
| SW-11 | Marketing sending `/continue` links while the switch is off | Every link reads "expired" | NOT VERIFIED (operational) | No rule links HubSpot's workflow to the switch |

### 6.1 D-11: what the switch is for, and what it costs

**What the switch protects** (`flow.ts:19-27`, QA F-01):
1. No visitor reaches flow B unless the `saved-answers` routes are live and trusted in that environment.
2. One build-time change takes **everyone** out of flow B, including stored assignments and `?flow=b`. It is an emergency stop, for a broken backend or for a security problem in flow B such as a code leak.

**What it costs today:**
- A legitimate visitor with a valid continue token, sent by marketing, is told the link "has expired". That is untrue: the token is unspent, and the same link would work if the switch came back on.
- Visitors who were mid-flow B when the switch went off lose the way to finish.

**Proposal. Not implemented; the owner decides.**

1. **Split the switch's two jobs with three values, not a second flag:**

   | Value | Who gets flow B | `/continue` | Use |
   |---|---|---|---|
   | `on` | 50/50 for new visitors; stored assignments kept | Works | The test is running |
   | `drain` *(new)* | **No new flow B**: fresh visitors and `?flow=b` get A. Browsers already in B, with a code, can finish. | Works, and joins flow B **only after** the API returns `200` | Test stopped or paused for business reasons; the backend is still trusted |
   | `off` | Nobody (as today) | Calls nothing, spends nothing, says so honestly (below) | Emergency stop: backend broken or unsafe |

   - **Why three values and not a separate `CONTINUE_LINKS` flag:** a combination like "continue on, flow B off" would send visitors to screens the build refuses to render. One variable can't be set inconsistently.
   - **Security:** `off` keeps today's guarantee unchanged. `drain` adds no new way in: a continue only proceeds on a token the API itself has validated, and fresh visitors can no longer be drawn into B.
2. **Honest copy with the switch off:** replace "This link has expired" with something like "We can't open this link right now. Take the quiz to see your Likeness Health Score." The copy needs approval (D-7).
3. **Fix CR-1 whatever is chosen:** join flow B only after a successful continue.
4. **An operational rule to agree with marketing:** the HubSpot "come back and finish" workflow runs only while the switch is `on` (or `drain`), and is paused **before** a build with `off` ships. If possible, the backend should also stop minting tokens while it is paused.

---

## 7. Privacy and consent

| # | Item | What the code does | Persisted where | Status | Evidence |
|---|---|---|---|---|---|
| PC-1 | 18+ confirmation | Required on `/email`, blocks the save (`EmailForm.tsx:102,240,261`). Not sent (contract §1). After the code, the existing birth-date placeholder is written if the profile has none (`browser-auth.ts:252-261`). On a **continued** device the box was never shown: `PhoneStepForm` passes `ageConfirmed: true` (`PhoneStepForm.tsx:71`), relying on the original device's tick, which the save required. | **Nowhere as a consent record.** Only implied by the placeholder birth date (same as flow A). | VERIFIED (as the contract asks) | `[browser]` BA.1a, BD.5; `[unit]` |
| PC-2 | SMS verification consent (required) | Required to enable the button (`PhoneStepForm.tsx:42`) | **Nowhere.** The form is excluded from HubSpot capture and no API field carries it. Flow A records it through HubSpot collected forms. | PARTIALLY VERIFIED: contract-compliant; privacy gap (D-1, F-04) | `[browser]` BD.10 (NOTE) |
| PC-3 | Promotional SMS opt-in (optional) | Optional box (`PhoneStepForm.tsx:34,94-100`) | **Nowhere.** A visitor can tick it and nothing records it. | PARTIALLY VERIFIED: contract-compliant; privacy gap (D-1) | `[browser]` BD.6, BD.10 |
| PC-4 | HubSpot contact creation | Browser form send on the first `ready`, only with marketing cookie consent and a configured form ID (`hubspot-form.ts:43-44`). The backend's sync creates the contact anyway. | HubSpot (backend sync); the form send not configured | NOT VERIFIED | Form ID unset (D-3); backend sync not observable from here |
| PC-5 | Marketing email opt-in | None in flow B (removed in `a66d022`: the contract has no field for it) | — | VERIFIED (as the contract asks) | `[browser]` BA.1b |
| PC-6 | Marketing emails under §7 | Marketing emails flow B visitors "to come back and finish". Flow B collects **no** marketing-email consent. | — | NOT VERIFIED: lawful basis undecided | New open question (section 9.3, D-13) |
| PC-7 | Cookie consent: analytics | `track()` returns early without analytics consent (`analytics.ts`, `track`); GTM rendered only with it (`TrackingScripts.tsx:44-45`) | Consent cookie (existing) | VERIFIED | `[browser]` BE.7; `[unit]` analytics tests |
| PC-8 | Cookie consent: marketing | HubSpot script and form send only with it (`TrackingScripts.tsx:55-59`, `hubspot-form.ts:44`) | — | VERIFIED | `[unit]` "sends nothing without marketing consent" |
| PC-9 | Meta Pixel | Not in this repo; assumed to run inside GTM container `GTM-NM7B8G3X` | — | NOT VERIFIED | No run has loaded the real container |
| PC-10 | Analytics payloads | Step events carry only `flow` + attribution; no code, email, phone or token | — | VERIFIED | `[browser]` BE.8, CN.7; `[unit]` analytics.flow |
| PC-11 | Resume code storage and retention | localStorage only. Dropped client-side at `expires_at` (30 days), on claim, "Start again", `gone`/`retake`. Never in a URL. | localStorage, up to 30 days; server side per backend | PARTIALLY VERIFIED | `[browser]` BA.12, BC.6, BC.10, BE.6. Shared-device exposure is open (D-4, F-08). Server retention is backend-owned and not verifiable here. |

**Consent collected but never persisted** (the question asked):

| Consent | Asked where | Recorded |
|---|---|---|
| 18+ confirmation | `/email` | Not as consent. Only implied by the placeholder birth date, written after the code. |
| SMS verification consent | `/preview` | **No** (flow A: via HubSpot collected forms) |
| Promotional SMS opt-in | `/preview` | **No** (flow A: via HubSpot collected forms) |

---

## 8. Earlier QA findings, re-checked

Re-checked against the code at `6d6e94f`, and against the tests re-run today where a test exists.

| Finding | Reported status | Re-check |
|---|---|---|
| F-01 switch not a guard | Fixed | **Confirmed fixed.** `currentFlow` returns `a` before reading storage or `?flow` (`flow.ts:81`); `FlowBOnly` guards the screens. `[unit]`, `[browser]` P4.* |
| F-02 blank `/quiz/questions` | Fixed | **Confirmed.** `ResumeGate.tsx:47-73` sets no stage before the check. `[browser]` BB.9c |
| F-03 / P-01 re-post from Back | Fixed | **Confirmed.** `Calculating.tsx:192-196`, `quiz-submit.ts:194-196`. `[browser]` BE.10, BE.keep.4 |
| F-04 SMS consent not recorded | Open: decision | **Still open** (PC-2, PC-3) |
| F-05 polling multiplied | Fixed | **Confirmed.** `CheckEmail.tsx:138-190`. `[browser]` BB.2–BB.5 |
| F-06 blocked storage | Fixed | **Confirmed.** `canKeepSaved` (`EmailForm.tsx:129`); `currentFlow` → A without storage |
| F-07 HubSpot gate | Open: decision | **Still open** (D-2); recorded above as NON-COMPLIANT (deliberate) |
| F-08 code as a 30-day bearer credential | Open: decision | **Still open** (D-4) |
| F-09 bundle +54 KB | Open | Not re-measured in this review |
| F-10, F-11, F-14 | Fixed | **Confirmed** by code and `[unit]` RestartNotice (8), Calculating.replace (2), StepEventsPerCode (5) |
| F-12, F-13 | Fixed | **Confirmed** (with F-05, F-01) |
| F-15 save without `expires_at` | Open | **Still open**; see also CR-3 |
| F-16 Back from `/preview` re-saves | Open | **Still open** (section 2) |
| F-17 names optional | Fixed | **Confirmed.** `contact.ts:138-143` |
| F-18 field errors not tied to fields | Open | **Still open** (`[browser]` AX.5 NOTE) |
| F-19 check/score loop | Open | **Still open** (section 2) |
| F-20 no offline message on `/check-email` | Open | **Still open**: a failed check is silent (`CheckEmail.tsx:108-109`) |
| F-21 `marketing_email_opt_in` refused | Fixed | **Confirmed.** Body at `saved-answers.ts:226-234`; `[dev]` `201` |
| F-22 18+ on the wrong step | Fixed | **Confirmed.** `[browser]` BA.1a, BD.5 |
| F-23 no `/continue` | Fixed | **Confirmed present.** Proven against the stand-in only (section 4) |
| F-24 token in `Referer` | Fixed | **Confirmed locally** (`[browser]` CN.4 rerun). Not confirmed on Amplify (N-7). |
| P-02, P-03 (pre-existing, flow A) | Open | **Still open**: browser A3.4 and A3.5 FAIL, as on `main` |

**`docs/quiz-analytics/SIGNUP_AB_TEST_EVENTS.md`:** matches the code. It covers four step events with `flow`, the once-per-code dedupe for `email_verified` and `score_preview_shown`, and the GTM trigger regex. One gap is in recommendation R-5.

**`docs/QA/OPEN_DECISIONS.md`:** D-1 to D-12 are still accurate. This review adds D-13 and D-14 (section 9.3).

---

## 9. Classified results

### 9.1 Confirmed implementation defects

None is Critical, High or Medium. These are new in this review; earlier open ones are listed after the table.

| ID | Severity | Defect | Where | Failure scenario |
|---|---|---|---|---|
| CR-1 | Low | `/continue` puts the browser in flow B **before** the token is checked | `ContinueLink.tsx:54-57` | A flow A browser opens a used marketing link: "This link has expired", and the browser is now flow B for the rest of the test. This pollutes the A/B split. |
| CR-2 | Low | After a `200`, a refused storage write offers a "Try again" that re-sends a spent token | `ContinueLink.tsx:62-63,155` | Storage throws on write after the probe passed. "Try again" → `404` → "expired", though the person had a valid link. |
| CR-3 | Low | A continue `200` without `expires_at` stores `""`, which never expires client-side | `saved-answers.ts:387` | The backend omits the field. The code is kept past 30 days until the API answers `gone`. |
| CR-4 | Low | A failed `PATCH /v1/me/profile` doesn't stop or repeat itself before the claim | `browser-auth.ts:263-279`, `OtpForm.tsx:122-152` | The PATCH fails (network or 5xx) and the claim runs anyway. Per contract §6, the HubSpot sync then blanks the first name the form gave HubSpot. |
| CR-5 | Info | Stale comment: says `/email` has an "email me" box and `/preview` asks the 18+ box | `funnel.ts:51-55` | Misleads the next developer; no runtime effect |

**Still open from the QA report:** F-15, F-16, F-18, F-19, F-20 (all Low); F-09 (bundle size); P-02 and P-03 (pre-existing).

#### Fixes made after this review (on top of `6d6e94f`, committed with the UI round)

| ID | Fix | Regression tests | Evidence |
|---|---|---|---|
| CR-1 | `open()` checks storage with `canKeepSaved()`, which stores nothing. The token is sent, and the browser joins flow B in `carryOn()`, **only after a `200`**. A refused, failed or blocked link leaves the stored flow as it was. | `ContinueLink.test.tsx` "/continue and the browser's flow (QA CR-1)": 5 tests | `[browser]` CR1.1–CR1.4 (`results/after-cr-fixes/cr.json`, script `scripts/cr.mjs`) |
| CR-2 | A `blocked` outcome holds the code once the token is spent. "Try again" stores that code (`carryOn(held)`) and **never re-sends the token**. Nothing is left half-written: the code is stored before the flow, and dropped if the flow can't be stored. | `ContinueLink.test.tsx` "(QA CR-2)": 1 test | `[unit]` |
| CR-4 | `verifyOtp` returns `profileSaved`. In flow B, `OtpForm` notes a failed write as `profilePending`. `claimSavedAnswers` then makes the write again (`retryProfileWrite`) and **sends no claim until it lands**: "failed" shows "We couldn't save your details. Please try again." with Try again, and "signed-out" goes back to `/preview`. Flow A is unchanged: its write is still one attempt, a failure still skips the email, and nothing waits on it. | `browser-auth.test.ts` (7), `OtpForm.test.tsx` (3), new `Calculating.profile.test.tsx` (3), which asserts the PATCH-then-claim order (also R-3) | `[unit]` |

- **Before the fix:** 14 of the new tests failed (`unit/cr-fixes-before.txt`).
- **After:** the 4 regression files pass 40/40 (`unit/cr-fixes-after-regression-files.txt`). The full suite passes **653/653** (`unit/cr-fixes-after-full-suite.txt`), and `tsc` and ESLint are clean.
- **Browser, against a switch-on build and the stand-in:** flowB1 63 pass / 0 fail / 2 notes, and flowB2 43 / 0 / 5. These are the same totals as before the fix; all of CN.1–CN.9 pass (`results/after-cr-fixes/`).
- **CR-4 has no browser check:** the stand-in can't be made to fail a profile write.
- **New copy for D-7:** "We couldn't save your details. Please try again."

**Follow-up from the pre-commit code review (CR-4).** As first written, every profile-write error except 401 counted as "failed", so a write the API refuses outright (for example a 422 on `first_name`) blocked the claim on every Try again. That left the visitor stuck with no score. Now `writeProfile` answers **"rejected"** for any 4xx other than 401, 408 and 429. After "rejected", `claimSavedAnswers` clears `profilePending` and claims anyway, as it did before CR-4: a retry would get the same refusal. Network errors, 5xx, 408 and 429 still hold the claim for Try again.

- **Regression tests:**
  - `browser-auth.test.ts`: +8, covering 400, 403, 409 and 422 as rejected; 408, 429, 500 and a network error as failed.
  - `Calculating.profile.test.tsx`: +1, a 422 followed by the claim.
- **Before the fix:** 5 of these failed (`unit/review-fix-before.txt`).
- **After:** the full suite passes **674/674** (`unit/review-fix-full-suite.txt`), `tsc` and ESLint are clean, and the switch-on production build succeeds (`results/ui-iteration/build-switch-on-after-review-fix.txt`).
- **Trade-off:** after a rejected write the claim's HubSpot sync may blank the first name the form gave, the same risk as B-7. The backend should say which `PATCH /v1/me/profile` refusals are possible for a name the email form accepts.

### 9.2 Missing backend verification

Each of these needs the real backend: an inbox, an OTP test number, a continue token.

| ID | What has not been proven against dev |
|---|---|
| B-1 | The verify email arrives (subject, button, 60-minute life), the link verifies, and `/check` flips to `ready` |
| B-2 | `/score` returns the `GET /v1/me/score` shape with words; 409 and 404 cases |
| B-3 | `resend`: `sent`, `ready`, `retake`, `gone`; earlier links still work after a resend (BB.31) |
| B-4 | Claim: `added`, `kept`, `in_use`; `QUIZ_ALREADY_TAKEN` → replace; 404 after a double claim; 401 → refresh |
| B-5 | `PATCH /v1/me/profile` with only `first_name` leaves `last_name` alone (integration plan question 3) |
| B-6 | A real continue token: `200`, single use, `404` on reuse, works on a second device, the code claims |
| B-7 | **First name on a continued claim.** A continued device has no first name, so no PATCH is sent and the claim's HubSpot sync may blank the first name the original device's form gave. The backend holds `first_name` from the save (§1) but says it "does not become the account's name". It should return `first_name` from `/continue`, or use it at the claim. **Contract gap; ask the backend.** |
| B-8 | §6.4 clearing intent (D-12; integration plan question 5) |
| B-9 | Rate limits (200/h per network, 10/h per address) and the 502 path on save and resend |
| B-10 | Email security scanners that run JavaScript (some corporate link-detonation services do) may spend the one-time token before the person clicks. The person then sees "expired". The backend should say how tokens are spent and whether that is acceptable. |

### 9.3 Missing product decisions

| ID | Decision | Owner |
|---|---|---|
| D-1 | Where flow B's SMS verification and promotional SMS consents are recorded (PC-2, PC-3) | Owner + privacy + backend |
| D-2 | HubSpot form send: keep the cookie-banner gate, or send as the contract reads (§3) | Owner + privacy |
| D-4 | Shared-device policy for the 30-day resume code | Owner + backend + privacy |
| D-5 | `?flow=` in production builds | Owner |
| D-7 | All new flow B copy, including `/continue` | Owner |
| D-9 | Primary metric and test length | Owner + analytics |
| D-10 | Overwriting an existing account's first name | Owner |
| D-11 | `/continue` with the switch off (proposal in 6.1) | Owner |
| D-12 | When to clear the code after the claim | Backend + owner |
| **D-13 (new)** | **Lawful basis for marketing's "come back" emails (§7).** Flow B collects no marketing-email consent, but §7 has marketing email these people. | Owner + privacy + marketing |
| **D-14 (new)** | **Analytics for continued visitors.** A continue on a second device fires `email_verified` and `score_preview_shown` again, under a new code and client. The funnel's middle steps are counted twice and start without `quiz_complete`. Mark or exclude continued arrivals? | Owner + analytics |

### 9.4 Missing external service configuration

| ID | Item |
|---|---|
| N-1 | **HubSpot form GUID** (`NEXT_PUBLIC_HUBSPOT_EMAIL_FORM_ID`) is unset, so no form is sent (D-3). Its fields, GDPR settings and workflows are also unknown. |
| N-2 | **GTM container:** the trigger regex, `DLV - flow`, the GA4 parameter and custom dimension (`GTM_GA4_CHECKLIST.md`). Until then the four step events and `flow` don't reach GA4. |
| N-3 | **Meta Pixel / Lead tag** in GTM: carry `flow`; confirm it reads no URL query on `/continue` |
| N-4 | **HubSpot "come back and finish" workflow:** builds `https://quiz.imageshield.com/continue?t=<token>` with the right host per environment; paused when the switch is off (6.1) |
| N-5 | **Dev test access:** a test inbox, OTP test numbers, and a way to mint continue tokens |
| N-6 | **Amplify env per environment:** `NEXT_PUBLIC_SIGNUP_AB_TEST`, `NEXT_PUBLIC_IMAGESHIELD_API_URL`, the HubSpot form ID. These are inlined at build time. |
| N-7 | **Amplify serves `Referrer-Policy: no-referrer` on `/continue`** (from `next.config.ts` `headers()`): confirm on a hosted build |
| N-8 | **Hosting access logs** (Amplify / CloudFront) record `?t=`: decide retention or query-string logging |
| N-9 | **Production CORS** for `https://quiz.imageshield.com` on the seven routes (the contract says it's already allowed; not verified) |

### 9.5 Recommendations

| ID | Recommendation | Why |
|---|---|---|
| R-1 | Fix CR-1 and CR-2 together: probe storage, call `continueSaved`, and join flow B only on `200`. After a spent token, show the storage message without a retry that can't work. | Keeps the A/B split clean |
| R-2 | Fix CR-4: retry the profile PATCH once. If it still fails, carry the first name to `/calculating` and PATCH again before the claim, or hold the claim with a retry. | The contract's ordering exists to protect HubSpot data |
| R-3 | Add a test that asserts PATCH-before-claim order from the request log; the evidence already has timestamps | CL-1 is currently proven by reading only |
| R-4 | Add a browser run on `/continue` **with analytics and marketing consent granted** and a recording stub in place of GTM and the Pixel. Assert that no `page_location`, `dl`, `document.referrer` or `fbq` payload holds `t`. | Turns CN-c from "by load order" into evidence |
| R-5 | Decide D-14 before launch. For example, add a `continued: true` parameter to the step events from a continued code, or skip `email_verified` for it. | Funnel metrics |
| R-6 | Implement the three-value switch from 6.1 once the owner agrees | Keeps the emergency stop and lets legitimate continuations finish |
| R-7 | Add the contract to the repo, or link its source of truth (integration plan question 6), and pin its revision in this review | This review depends on a copy shared in chat |
| R-8 | Clean up CR-5 and close F-15/CR-3 with one rule for a missing `expires_at` | Consistency |
| R-9 | Optionally keep tracking scripts off `/continue` entirely (like `/not-eligible`, `not-eligible.ts:81-83`) | Defence in depth for the one page whose URL holds a credential |

---

## 10. Before staging approval

**Staging must not be approved yet.** The following must happen first, in this order:

1. **Finish the integration run against dev** (`BACKEND_INTEGRATION_TEST_PLAN.md` sections 5 and 9), with a test inbox, OTP test numbers and a minted continue token (N-5). It must cover at least B-1 to B-6, including:
   - all three `email_result` values;
   - replace, keep and double claim;
   - a real token on a second device, through to the claim.

   Record any mismatch in the plan's section 7, separately from frontend defects.
2. **Get a backend answer on B-7** (first name on a continued claim) and on D-12 (code clearing). If B-7 needs a contract change, implement it before staging.
3. **Fix CR-1, CR-2 and CR-4** with regression tests. **Done** (section 9.1, "Fixes made after this review"). CR-3 and CR-5 are still open.
4. **Get owner and privacy decisions on D-1, D-2, D-11, D-13 and D-14**, plus copy approval (D-7). D-1 and D-13 are the privacy blockers: the SMS consents are collected and not recorded, and there is no consent basis for §7's marketing emails.
5. **Configure the external services:**
   - the HubSpot form ID (N-1) and its workflow rule (N-4);
   - the GTM changes (N-2, N-3).

   Then re-run BB.17 to BB.19 and the consent-granted `/continue` run (R-4).
6. **On the staging build itself:**
   - confirm the `Referrer-Policy` header (N-7);
   - confirm production CORS (N-9);
   - confirm each environment's switch value (N-6).

   Run the switch-off checks (P4.*, SW-9) on that build too.

Production readiness is **not** claimed here. Production additionally needs D-5, D-9 and a decided test length.
