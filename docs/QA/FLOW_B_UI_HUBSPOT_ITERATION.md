# Flow B: UI consistency, email verification, the 50/50 split and HubSpot

| | |
|---|---|
| **For** | Product owner, the stakeholder group, marketing (HubSpot), the backend team and privacy |
| **Branch** | `feat/quiz-flow-b-ab-testing`, on top of `6d6e94f`; committed together with the CR-1, CR-2 and CR-4 fixes |
| **Superseded** | The `/check-email` layout described below was replaced in the merge `dd1b9a8` by teammate commit `0b1a2e6`'s layout; its logic is identical. See `FLOW_B_MESSAGING_ROUND.md`. |
| **Date** | 2026-12-24 |
| **Rules kept** | No backend contract change. Flow B's journey and verification logic unchanged. Flow A unchanged. CR-1, CR-2 and CR-4 kept. Nothing committed, pushed, merged or deployed. |

## 1. Complete versus blocked

| # | Requirement | State |
|---|---|---|
| 1 | Match Flow B's UI to Flow A | **Complete.** One screen needed work (`/check-email`); the others already use Flow A's components (section 2) |
| 2 | Better email-verification screen | **Complete** (section 3) |
| 3 | Open-the-inbox action | **Complete as far as the contract allows.** Gmail, Outlook, Yahoo Mail and iCloud Mail buttons. Anything wider is a decision (D-15, section 4). |
| 4 | 50/50 split | **Already correct; no change** (section 5). One analysis caveat (D-16). |
| 5 | HubSpot in Flow B | **Implemented in code at the earliest safe point, but not live.** Blocked on the form ID (D-3), the consent decision (D-2) and HubSpot configuration (section 6). No code change was needed. |

---

## 2. Flow A versus Flow B, screen by screen

Compared in the code and in screenshots of both flows, before and after: `flow-ab-evidence/screenshots/ui-iteration/`.

| Flow B screen | Flow A reference | Differences found | Action |
|---|---|---|---|
| `/email` | `/details` | None that matter. Same `FunnelShell`, `Field` inputs and icons, `AdultConfirm` box, and Back + primary button row with the same sizes. | None |
| `/check-email` | `/otp` (Flow A's own waiting step) | The heading and body said the same thing twice. The body was 16px dark text where Flow A uses 14/21 grey with the value in bold. Instructions were one sentence. Unknown providers got a bare sentence with no structure. The grey "Keep this page open" box was a pattern used nowhere else in the funnel. The resend and "Change email" links were stacked loosely with uneven gaps. | **Reworked** (section 3) |
| `/preview` | `/score` | Uses the result page's heading, gauge, scale and type. The phone card reuses Flow A's `PhoneField` and `SmsConsent`. The placeholder rows under the card are the contract's blur (§4). | None |
| `/otp`, `/calculating`, `/score` | Shared with Flow A | Same screens | None |
| `/continue` | `FunnelShell` | Same shell and button styles | None |

---

## 3. The email-verification screen

**Files:**
- `src/components/funnel/CheckEmail.tsx`: markup only. Polling, resend, cooldown and navigation are unchanged.
- `src/app/check-email/page.tsx`: the subtitle.

| Before | After |
|---|---|
| `screenshots/ui-iteration/before/B-check-email-gmail-desktop.png` | `screenshots/ui-iteration/after/B-check-email-gmail-desktop.png` |
| `…/before/B-check-email-example-phone.png` | `…/after/B-check-email-example-phone.png` |
| (no resend state captured) | `…/after/B-check-email-resent-desktop.png`, `…-phone.png` |
| (no 30-minute state captured) | `…/after/B-check-email-timed-out-desktop.png`, `…-phone.png` |

**What changed, and the Flow A pattern each change follows:**

1. **Heading and subtitle.** "Check your email" / "Verify your email address to see your Likeness Health Score. It only takes a moment." The subtitle no longer repeats the body.
2. **The address.** "We've sent a link to **sam@example.com**. Open it to see your score." (the contract's sentence), with **Change email** inline. This is laid out exactly like the code screen's "Sent to **+1…** Use a different number": 14/21 grey, the value in semibold ink, the fix right beside it. Long addresses wrap only where they must. Without answers in the tab, **Start again** takes Change email's place, as before.
3. **Instructions: three numbered steps** in a white card with the fields' soft border:
   1. "Open the email from ImageShield in your inbox. It's called 'Verify your email address for ImageShield'."
   2. "Select 'Verify my email address' in the email."
   3. "Keep this page open. After you open the link, come back here." (the contract's sentence)

   The subject and button names are the real email's (contract §1). Under the card: "Can't find it? Check your spam or junk folder, or send it again below."
4. **The inbox button** is in Flow A's primary pill: 56px, 317px wide on desktop, full width on a phone (section 4).
5. **Status.** "Waiting for you to open the link…" with a small pulsing dot (it doesn't pulse when the system asks for reduced motion). After 30 minutes: "We've stopped checking by ourselves. Opened the link? Let us know." plus the **I've opened the link** primary button. The inbox button then steps down to Flow A's white secondary pill.
6. **Resend**, as the code screen's "Resend code": a text button under the status line.
   - **Counting down:** "Send it again in 30s".
   - **Loading:** "Sending…" (disabled, `aria-busy`).
   - **Success:** "We've sent it again."
   - **Errors, as alerts:** "Too many attempts. Try again in N minutes." for 429, and "We couldn't send the email. Try again in a minute." for 502 or a network failure. These texts were already in the contract-backed code.

**Accessibility:**
- Status changes are announced through a polite live region; errors use `role="alert"`.
- The steps are an ordered list.
- The inbox link keeps the accessible name "Open Gmail" and is described as "Opens in a new tab".

---

## 4. Opening the inbox

**What it does:**
- **Gmail / Googlemail:** "Open Gmail" → `https://mail.google.com/`
- **Outlook, Hotmail, Live, MSN:** "Open Outlook" → `https://outlook.live.com/mail/`
- **Yahoo:** "Open Yahoo Mail" → `https://mail.yahoo.com/`
- **iCloud, me.com, mac.com:** "Open iCloud Mail" → `https://www.icloud.com/mail`

The provider is picked from the part after `@`, case-insensitively (contract §2). The button opens a **new tab** (`target="_blank" rel="noopener noreferrer"`), so the quiz page keeps waiting. When the visitor comes back, the page checks at once (`visibilitychange`). On a phone, the Gmail link usually opens the Gmail app, and coming back to the browser returns to the same page. The verification link itself is untouched.

**Why there is no generic "Open your email" button:**
- No web link opens "whatever mail this person uses".
- `mailto:` opens a **new message**, not the inbox: it would look broken.
- `message://` opens Apple Mail on iOS and macOS only.
- Guessing Gmail for every address would be wrong for most custom domains.

For other addresses the screen shows the numbered steps instead. That is also what contract §2 specifies ("anything else: no button").

**D-15 (new, owner): addresses on custom domains.** Many custom domains run on Google Workspace or Microsoft 365, where "Open Gmail" or "Open Outlook" would work. Options:
1. Keep the contract's behaviour (today).
2. Show a small row of the four webmail links under the steps for unknown domains.
3. Look up the domain's mail servers through a backend endpoint to pick the button. That needs a new backend endpoint, so it is **not proposed without the backend team**.

Option 2 departs from the contract's table and needs the backend team's agreement as well as the owner's.

---

## 5. The 50/50 split: audit

**Verdict: already correct. No change made, and no second mechanism added.**

| Requirement | Implementation | Evidence |
|---|---|---|
| 50% of eligible new visitors get A, 50% get B | `currentFlow()` draws `Math.random() < 0.5 ? "a" : "b"` once and stores it (`src/lib/flow.ts:76-92`). It is called on the first page of any visit by `FlowCapture` in the root layout (`src/components/FlowCapture.tsx`). | `[unit]` flow.test "picks a on a low draw and b on a high one". `[browser]` P4.1: **151 A / 149 B over 300 fresh browsers** (`results/after-contract/phase4.json`) |
| Persistent for returning visitors | Stored in localStorage `imageshield.flow.v1` (`a` or `b` only); a stored value is returned as-is | `[unit]` "keeps the first pick…"; `[browser]` P4.2 (persists across pages and refreshes), P4.3 (across a browser restart) |
| No random switching during a journey | The draw happens only when nothing is stored. Only three things change a stored flow: (a) `?flow=a`/`?flow=b`, for testing (D-5); (b) a successful marketing `/continue` link moves that browser to B, and since the CR-1 fix **only after the API accepts the token**; (c) the switch turned off moves everyone to A without erasing their stored flow, so switching back on restores it. | `[unit]` flow.test (11), ContinueLink CR-1 tests; `[browser]` P4.6, P4.rollback, CR1.1–CR1.4 |
| Feature switch / emergency disable | `NEXT_PUBLIC_SIGNUP_AB_TEST` must be `on`; otherwise everyone gets A, `?flow=b` is ignored and nothing new is stored | `[browser]` P4.7, P4.bypass, P4.off/*, P4.offcalls, P4.offgate |

**Caveats for the analysis, not defects:**
- **D-16 (new, owner + analytics): browsers that refuse localStorage always get flow A** (`flow.ts:83`). Flow B can't work without storage (QA F-06), so these browsers aren't eligible for B. The split among eligible browsers is 50/50, but flow A's numbers also include these always-A browsers. Decide whether the analysis excludes them; today they are not marked.
- The assignment happens on the first page of a visit, including visitors who never start the quiz. Compare flows from `quiz_start` or `quiz_complete`, as the events doc already suggests, not from assignment.

---

## 6. HubSpot in Flow B

### 6.1 What exists today

| Point in Flow B | HubSpot behaviour | Where |
|---|---|---|
| Name/email step (`/email`) | **Not captured**: the form is excluded from HubSpot's collected-forms script | `EmailForm.tsx:182` (`data-hs-do-not-collect="true"`); `[browser]` BA.14, BA.15 |
| Email verified (first `ready` seen by this browser) | **Forms API submission** of `firstname` + `email`, once per resume code, remembered in localStorage. Sent only with cookie-banner **marketing consent**, and only when a form ID is configured. `pageUri` has no query string; the resume code is never sent. | `saved-answers.ts:166-181`, `hubspot-form.ts`; `[unit]` hubspot-form (6); `[browser]` BB.17–BB.19 (mocked endpoint) |
| Email verified, server side | The backend sends HubSpot the contact (score, "email verified", quiz date), keyed on the same email (contract §3) | Backend; **not verified on dev** |
| Phone step (`/preview`) | **Not captured**; no hidden phone field | `PhoneStepForm.tsx:84,92`; `[browser]` BD.1, BD.2 |
| After the code (claim) | No browser send. The claim puts the person into the backend's HubSpot sync, which links the contact by its verified email (contract §6). The profile's first name is written first, so the sync doesn't blank it (CR-4 fix). | `quiz-submit.ts`, `browser-auth.ts` |
| Marketing `/continue` device | No form send: the device has no name or email, and HubSpot sent the link | `saved-answers.ts:173`; `[browser]` CN.6 |

**Today, in any build, nothing reaches HubSpot from the browser:** `NEXT_PUBLIC_HUBSPOT_EMAIL_FORM_ID` is unset (D-3).

### 6.2 The earliest safe point

**The first time this browser sees `ready`, meaning the email address is verified.** That is where the code already sends.

- **Earlier is unsafe.** At the name/email step the address is unverified. Capturing there is the Flow A problem: contacts created for people who never verified.
- **Later loses people.** Sending only after the phone code would leave out everyone who verified their email but stopped at the phone step. Contract §3 asks for the send at `ready` because HubSpot's "Set Contact Source" workflow reads it.

So Flow B creates **no unverified contacts**: every browser send, and the backend's send, happens after the email is proven.

**Duplicates:**
- One send per resume code per browser: a localStorage mark, written only once HubSpot accepts. Concurrent screens share one in-flight send.
- A second tab or a revisit doesn't resend.
- The continued device doesn't send.
- The browser send and the backend send are keyed on the same email, which HubSpot uses to dedupe contacts.
- "Change email" before verification produces a send only for the address that is actually verified.

### 6.3 Gaps and dependencies

None of these can be closed in the frontend without a decision or access.

| # | Gap | Owner | Needed |
|---|---|---|---|
| H-1 | **Form GUID** (D-3) | HubSpot admin / marketing | The form to submit to. Then set it in Amplify per environment (build-time value). |
| H-2 | **Field mapping** | HubSpot admin | Confirm the form accepts contact properties `firstname` and `email` (object `0-1`), as sent. Any extra property, such as a flow or source marker, needs a contract or marketing decision first. |
| H-3 | **Consent gate** (D-2) | Owner + privacy | Today the send needs cookie-banner marketing consent, matching the banner's promise. Without consent, "Set Contact Source" doesn't run for that person, though the backend still sends the contact. Keep the gate, or send as the contract reads? |
| H-4 | **GDPR / legal consent options** | HubSpot admin + privacy | Does the form require `legalConsentOptions`? Which subscription types? No marketing-email opt-in exists in Flow B (removed: the contract has no field for it). |
| H-5 | **Workflows** | Marketing | "Set Contact Source" must read this form. The "come back and finish" workflow (§7) builds `https://quiz.imageshield.com/continue?t=<token>` and is paused when the switch is off. Its lawful basis is D-13. |
| H-6 | **Backend sync** | Backend team | Verify on dev that the backend sends the contact at verification and syncs it at the claim. Confirm the property names it owns (score, "email verified", quiz date). Answer B-7: a continued device has no first name to write before the claim. |
| H-7 | **SMS consents** (D-1) | Owner + privacy + backend | Flow B records neither SMS consent: not in HubSpot (the phone form is excluded) and not through the API. A backend field or a HubSpot form field is needed. Both are contract or config changes. |
| H-8 | **Flow A's pre-verification capture** | Owner | Flow A's `/details` is still captured by HubSpot's collected-forms script before the code: the unverified-contact problem. Moving Flow A to "send after the code through the backend" needs a backend integration that doesn't exist in the contract. Flow A is **not changed** here, by instruction. |

**Not implemented, on purpose:**
- No new endpoint.
- No send before verification.
- No change to the consent gate.
- No extra HubSpot fields.

Each of those needs H-1 to H-7 first.

---

## 7. Tests and evidence

| Check | Result | Where |
|---|---|---|
| New check-email tests | **12 added.** 9 fail on the old screen and pass on the new one; 3 guard existing resend states. | `unit/ui-check-email-new-tests-on-old-screen.txt` |
| Full unit suite | **665/665** (653 before + 12) | `unit/ui-iteration-full-suite.txt` |
| Type check, lint | `tsc --noEmit` exit 0; ESLint exit 0 | — |
| Production build, switch on | exit 0 | `results/ui-iteration/build-switch-on.txt` |
| Production build, switch off (the default production configuration) | exit 0 | `results/ui-iteration/build-switch-off.txt` |
| Browser regression (switch-on build, stand-in API) | flowB1 63 / 0 / 2, flowB2 43 / 0 / 5: same as before the change. CR-1 checks 4 / 0. | `results/ui-iteration/` |
| Screenshots | Flow A `/details`, `/otp`; Flow B `/email`, `/check-email` (Gmail and other), resend sent, 30-minute stop, `/preview`. Desktop 1280 and phone 390, before and after. | `screenshots/ui-iteration/{before,after}/`; scripts `scripts/ui-shots.mjs`, `scripts/ui-states.mjs` |

**Not captured in a screenshot:** the resend error state (the stand-in can't be made to answer 429 or 502). It is covered by the two unit tests.

## 8. New copy (added to D-7)

- **Subtitle:** "Verify your email address to see your Likeness Health Score. It only takes a moment."
- **Steps:** "It's called 'Verify your email address for ImageShield'." and "Select 'Verify my email address' in the email."
- **Under the steps:** "Can't find it? Check your spam or junk folder, or send it again below."
- **After 30 minutes:** "We've stopped checking by ourselves. Opened the link? Let us know."
- **Screen readers only:** "Opens in a new tab".
