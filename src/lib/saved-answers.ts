"use client";

/**
 * Flow b's saved answers: the quiz kept with the API under a resume code until the
 * email is verified and the phone is proved (WEB-CONTRACT-2026-12-23-SAVED-QUIZ-ANSWERS).
 *
 *   save    POST /v1/quiz/saved-answers           at "See my score"; emails a link
 *   resend  POST /v1/quiz/saved-answers/resend    the link again
 *   check   POST /v1/quiz/saved-answers/check     has the link been opened?
 *   score   POST /v1/quiz/saved-answers/score     the score, once it has
 *   claim   POST /v1/quiz/saved-answers/claim     after the code: the answers become
 *                                                 the account's quiz
 *
 * THE RESUME CODE IS A PASSWORD. Once the email is verified, whoever holds it can see
 * the score and claim the answers into their own account. So it lives in localStorage
 * only (it has to outlive the tab: the link is often opened on another device or in the
 * mail app, and the visitor comes back later), it goes to the API only in a request
 * body, and it goes nowhere else - not to HubSpot, analytics, the Meta Pixel, a log, a
 * link or a URL. Nothing in this module logs.
 *
 * Kept beside it, and cleared with it: the first name (written to the profile after the
 * code), the last name (for the HubSpot form send), the email (for the "we've sent a link to" screen and the HubSpot form send,
 * both of which can happen in a later visit than the one that saved), and whether this
 * browser has already sent HubSpot the form.
 */

import { trackStep } from "./analytics";
import { ApiFailure, call, callAsUser } from "./api-client";
import { countedFlow, currentFlow } from "./flow";
import { submitEmailForm } from "./hubspot-form";
import type { QuizAnswers } from "./quiz";
import type { RestartReason } from "./restart-notice";
import type { ScoreEnvelope } from "./score";
import { withVisit } from "./visit";

const KEY = "imageshield.saved-answers.v1";

export type SavedAnswers = {
  code: string;
  /** ISO instant, 30 days after the save. Past it the code is dead. */
  expiresAt: string;
  firstName: string;
  /** For the HubSpot send. Missing on codes kept before 2026-12-28. */
  lastName?: string;
  email: string;
  /** Set once this browser has sent HubSpot the name and email (first `ready`). */
  hubspotSent?: boolean;
  /** Set once `email_verified` is on record for this code, from any tab (QA F-14). */
  verifiedCounted?: boolean;
  /** Set once `score_preview_shown` is on record for this code, from any tab (QA F-14). */
  previewCounted?: boolean;
};

const isSaved = (value: unknown): value is SavedAnswers => {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.code === "string" &&
    v.code !== "" &&
    typeof v.expiresAt === "string" &&
    typeof v.firstName === "string" &&
    typeof v.email === "string"
  );
};

/**
 * The saved answers this browser holds, or null. An expired code is dropped here,
 * without a call: the API would only answer `gone`.
 */
export function readSaved(now: number = Date.now()): SavedAnswers | null {
  if (typeof window === "undefined") return null;
  let parsed: unknown;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isSaved(parsed)) {
    dropSaved();
    return null;
  }
  const expires = Date.parse(parsed.expiresAt);
  if (!Number.isNaN(expires) && expires <= now) {
    dropSaved();
    return null;
  }
  return parsed;
}

/** Keeps the code on this device. False when it can't be kept (storage full or refused). */
export function writeSaved(saved: SavedAnswers): boolean {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(saved));
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether this device can keep a code at all - asked before the answers are saved, so
 * no email goes out that this browser could never follow up (QA F-06). Writes and
 * removes a throwaway key under the same prefix.
 */
export function canKeepSaved(): boolean {
  try {
    window.localStorage.setItem(`${KEY}.probe`, "1");
    window.localStorage.removeItem(`${KEY}.probe`);
    return true;
  } catch {
    return false;
  }
}

/** For when the device can't keep the code. Shown on the email screen; nothing is sent. */
export const STORAGE_BLOCKED_MESSAGE =
  "Your browser isn't letting this site save your progress, which this step needs. Allow cookies and site data for this site, then try again.";

/** Forgets the code, the name, the email and the HubSpot and analytics marks together. */
export function dropSaved(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}

type Marks = Pick<SavedAnswers, "hubspotSent" | "verifiedCounted" | "previewCounted">;

/**
 * Notes something done for `code` beside it - but only if this device still holds that
 * code. A send that answers after the answers were saved again under a new code must
 * not mark the new one as done.
 */
function markOnCode(code: string, marks: Marks): void {
  const saved = readSaved();
  if (saved !== null && saved.code === code) writeSaved({ ...saved, ...marks });
}

/* Read again rather than trusting the caller's copy: another tab may have counted it
   since that copy was read. */
const alreadyCounted = (code: string, mark: "verifiedCounted" | "previewCounted"): boolean => {
  const saved = readSaved();
  return saved !== null && saved.code === code && saved[mark] === true;
};

/**
 * The saved answers flow b is working with, or null - including when this browser is in
 * flow a, so a code left over from a forced `?flow=b` never steers flow a's screens.
 */
export function savedAnswersInPlay(): SavedAnswers | null {
  return currentFlow() === "b" ? readSaved() : null;
}

let hubspotInFlight: Promise<void> | null = null;

/**
 * Everything that happens the first time this browser sees `ready` for a code: the
 * `email_verified` step for analytics and the HubSpot form send, each once per code and
 * remembered beside it, so a second tab doesn't repeat them (QA F-14). Safe to call from
 * every screen that sees `ready`; concurrent calls share one send. Never blocks a
 * screen: nothing awaits it.
 *
 * The step is remembered only once it is actually on record: a tab without analytics
 * consent leaves it for a tab that has it.
 */
export function noteEmailVerified(saved: SavedAnswers): void {
  const { code } = saved;
  if (!alreadyCounted(code, "verifiedCounted") && trackStep("email_verified")) {
    markOnCode(code, { verifiedCounted: true });
  }
  /* A code from marketing's continue link (contract §7) comes without the name and
     email: HubSpot already has this contact, and there is nothing to send it. */
  if (saved.hubspotSent || hubspotInFlight !== null || saved.email === "") return;
  hubspotInFlight = submitEmailForm({
    firstName: saved.firstName,
    lastName: saved.lastName ?? "",
    email: saved.email,
    flow: countedFlow(),
  })
    .then((sent) => {
      if (sent) markOnCode(code, { hubspotSent: true });
    })
    .finally(() => {
      hubspotInFlight = null;
    });
}

/** `score_preview_shown` for this code, once across tabs - as `email_verified` above. */
export function notePreviewShown(code: string): void {
  if (!alreadyCounted(code, "previewCounted") && trackStep("score_preview_shown")) {
    markOnCode(code, { previewCounted: true });
  }
}

/* ── Shared failure handling ─────────────────────────────────────────────── */

/** "Too many attempts. Try again in N minutes", from `retry_after` in seconds. */
export function rateLimitMessage(retryAfter: number | null): string {
  if (retryAfter === null || retryAfter <= 0) {
    return "Too many attempts. Try again in a few minutes.";
  }
  const minutes = Math.max(1, Math.ceil(retryAfter / 60));
  return `Too many attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`;
}

/* ── Save ─────────────────────────────────────────────────────────────────── */

export type SaveInput = {
  quizVersion: string;
  answers: QuizAnswers;
  email: string;
  firstName: string;
  lastName: string;
};

export type SaveResult =
  | { ok: true; code: string; expiresAt: string }
  | {
      ok: false;
      /** retake: the quiz changed while they answered it. */
      reason: "retake" | "email" | "failed";
      error: string;
    };

type SaveResponse = { resume_code: string; expires_at: string };

export async function saveAnswers(input: SaveInput): Promise<SaveResult> {
  let response: SaveResponse;
  try {
    response = await withVisit((visit) =>
      call<SaveResponse>("POST", "/v1/quiz/saved-answers", {
        body: {
          quiz_version: input.quizVersion,
          answers: input.answers,
          email: input.email,
          /* Blank counts as none on the API, so they go only when typed. Nothing else
             goes: the API refuses an unknown field with a 400 (contract §1). */
          ...(input.firstName ? { first_name: input.firstName } : {}),
          ...(input.lastName ? { last_name: input.lastName } : {}),
          ...visit,
        },
      }),
    );
  } catch (error) {
    if (error instanceof ApiFailure) {
      if (error.code === "QUIZ_VERSION_INACTIVE") {
        return {
          ok: false,
          reason: "retake",
          error: "The quiz has been updated. Please answer it again.",
        };
      }
      /* The message starts with the field it names ("email: …"). Matched on that, not
         on the word anywhere: "Unrecognized key 'marketing_email_opt_in'" is not the
         visitor's address being wrong. */
      if (error.code === "VALIDATION_FAILED" && /^\s*email\b/i.test(error.message)) {
        return { ok: false, reason: "email", error: "Enter a valid email address" };
      }
      if (error.status === 429) {
        return { ok: false, reason: "failed", error: rateLimitMessage(error.retryAfter) };
      }
      if (error.code === "EMAIL_DELIVERY_FAILED") {
        return {
          ok: false,
          reason: "email",
          error: "We couldn't send an email to this address. Check it and try again.",
        };
      }
    }
    return {
      ok: false,
      reason: "failed",
      error: "We couldn't save your answers. Please try again.",
    };
  }

  if (typeof response?.resume_code !== "string" || response.resume_code === "") {
    return {
      ok: false,
      reason: "failed",
      error: "We couldn't save your answers. Please try again.",
    };
  }
  return { ok: true, code: response.resume_code, expiresAt: response.expires_at };
}

/* ── Check and resend ────────────────────────────────────────────────────── */

/** Where a saved code stands. `gone` covers expired, claimed and never existed. */
export type SavedStatus = "unverified" | "ready" | "retake" | "gone";

const STATUSES: ReadonlySet<string> = new Set(["unverified", "ready", "retake", "gone"]);

export type CheckResult = { ok: true; status: SavedStatus } | { ok: false };

/**
 * Has the link been opened? `{ ok: false }` is a failure to ask (offline, a 500) -
 * the caller keeps waiting. A malformed code (400) is `gone`, as the contract says.
 */
export async function checkSaved(code: string): Promise<CheckResult> {
  try {
    const response = await call<{ status?: unknown }>(
      "POST",
      "/v1/quiz/saved-answers/check",
      { body: { resume_code: code } },
    );
    const status = response?.status;
    if (typeof status === "string" && STATUSES.has(status)) {
      return { ok: true, status: status as SavedStatus };
    }
    return { ok: false };
  } catch (error) {
    if (error instanceof ApiFailure && error.status === 400) {
      return { ok: true, status: "gone" };
    }
    return { ok: false };
  }
}

export type ResendResult =
  | { ok: true; status: "sent" | "ready" | "retake" | "gone" }
  | { ok: false; error: string };

export async function resendLink(code: string): Promise<ResendResult> {
  try {
    const response = await call<{ status?: unknown }>(
      "POST",
      "/v1/quiz/saved-answers/resend",
      { body: { resume_code: code } },
    );
    const status = response?.status;
    if (status === "sent" || status === "ready" || status === "retake" || status === "gone") {
      return { ok: true, status };
    }
    return { ok: false, error: "We couldn't send the email. Try again in a minute." };
  } catch (error) {
    if (error instanceof ApiFailure) {
      if (error.status === 429) return { ok: false, error: rateLimitMessage(error.retryAfter) };
      if (error.status === 400) return { ok: true, status: "gone" };
    }
    return { ok: false, error: "We couldn't send the email. Try again in a minute." };
  }
}

/* ── Score ────────────────────────────────────────────────────────────────── */

export type PreviewResult =
  | { ok: true; envelope: ScoreEnvelope }
  | { ok: false; reason: "unverified" | "retake" | "gone" | "failed" };

/** The score these answers get, before sign-up. Stored nowhere, so it can be asked again. */
export async function fetchPreview(code: string): Promise<PreviewResult> {
  try {
    const envelope = await call<ScoreEnvelope>("POST", "/v1/quiz/saved-answers/score", {
      body: { resume_code: code },
    });
    return { ok: true, envelope };
  } catch (error) {
    if (error instanceof ApiFailure) {
      if (error.code === "SAVED_ANSWERS_EMAIL_UNVERIFIED") return { ok: false, reason: "unverified" };
      if (error.code === "QUIZ_VERSION_INACTIVE") return { ok: false, reason: "retake" };
      if (error.code === "SAVED_ANSWERS_NOT_FOUND" || error.status === 400) {
        return { ok: false, reason: "gone" };
      }
    }
    return { ok: false, reason: "failed" };
  }
}

/* ── Continue from marketing's email (contract §7) ──────────────────────── */

export type ContinueResult =
  | { ok: true; code: string; expiresAt: string }
  /** expired: used, from an older email, claimed, or past 30 days - or a mangled token. */
  | { ok: false; reason: "expired" | "failed" };

/**
 * Trades the one-time token in marketing's `/continue?t=` link for a resume code. The
 * token goes to this route and nowhere else, in the body. A 400 (no or a mangled token)
 * is treated as the 404, as the contract asks.
 */
export async function continueSaved(token: string): Promise<ContinueResult> {
  try {
    const response = await call<{ resume_code?: unknown; expires_at?: unknown }>(
      "POST",
      "/v1/quiz/saved-answers/continue",
      { body: { continue_token: token } },
    );
    if (typeof response?.resume_code !== "string" || response.resume_code === "") {
      return { ok: false, reason: "failed" };
    }
    return {
      ok: true,
      code: response.resume_code,
      expiresAt: typeof response.expires_at === "string" ? response.expires_at : "",
    };
  } catch (error) {
    if (error instanceof ApiFailure && (error.status === 404 || error.status === 400)) {
      return { ok: false, reason: "expired" };
    }
    return { ok: false, reason: "failed" };
  }
}

/* ── Claim ────────────────────────────────────────────────────────────────── */

export type EmailResult = "added" | "kept" | "in_use";

export type ClaimResult =
  | { ok: true; envelope: ScoreEnvelope; emailResult: EmailResult | null }
  | {
      ok: false;
      /**
       * already-taken  they took the quiz before on this number: ask whether to replace
       * done           the answers were already claimed and the account has a score
       *                (a double click, a second tab) - show it
       * unverified     should not happen after `ready`: back to "Check your email"
       * signed-out     the session could not be refreshed
       * failed         anything else; try again
       */
      reason: "already-taken" | "done" | "unverified" | "signed-out" | "failed";
      error: string;
    }
  /** The code is gone or the quiz moved: start the quiz, saying which (QA F-10). */
  | { ok: false; reason: "retake"; why: RestartReason; error: string };

type ClaimResponse = ScoreEnvelope & { response_id?: string; email_result?: unknown };

const asEmailResult = (value: unknown): EmailResult | null =>
  value === "added" || value === "kept" || value === "in_use" ? value : null;

/**
 * Claims the saved answers into the signed-in account. `callAsUser` refreshes an
 * expired access token and retries once, which is the contract's 401 handling.
 *
 * No Idempotency-Key: a repeat answers 404, and a 404 here is resolved by asking
 * whether the account already has a score.
 */
export async function claimSaved(code: string, replace = false): Promise<ClaimResult> {
  try {
    const response = await callAsUser<ClaimResponse>("POST", "/v1/quiz/saved-answers/claim", {
      body: replace ? { resume_code: code, replace: true } : { resume_code: code },
    });
    const { email_result: emailResult, ...envelope } = response;
    return { ok: true, envelope, emailResult: asEmailResult(emailResult) };
  } catch (error) {
    if (!(error instanceof ApiFailure)) {
      return { ok: false, reason: "failed", error: "We couldn't save your answers. Please try again." };
    }
    if (error.status === 401) {
      return { ok: false, reason: "signed-out", error: "Your session expired. Start again." };
    }
    if (error.code === "QUIZ_ALREADY_TAKEN") {
      return { ok: false, reason: "already-taken", error: "" };
    }
    if (error.code === "SAVED_ANSWERS_EMAIL_UNVERIFIED") {
      return { ok: false, reason: "unverified", error: "" };
    }
    if (error.code === "QUIZ_VERSION_INACTIVE") {
      return {
        ok: false,
        reason: "retake",
        why: "updated",
        error: "The quiz has been updated. Please answer it again.",
      };
    }
    if (error.code === "SAVED_ANSWERS_NOT_FOUND" || error.status === 404) {
      return (await accountHasScore())
        ? { ok: false, reason: "done", error: "" }
        : { ok: false, reason: "retake", why: "expired", error: "" };
    }
    return { ok: false, reason: "failed", error: "We couldn't save your answers. Please try again." };
  }
}

/**
 * After a 404 on the claim: `GET /v1/me/score` 200 means they are done; any 404 means
 * start the quiz. Anything else (offline) is treated as done, so the score screen -
 * which has its own retry and its own way back to the quiz - takes it from there
 * rather than this sending someone with a score back to question one.
 */
async function accountHasScore(): Promise<boolean> {
  try {
    await callAsUser<unknown>("GET", "/v1/me/score");
    return true;
  } catch (error) {
    return !(error instanceof ApiFailure && error.status === 404);
  }
}

/* ── The claim's email notice, carried to the score screen ───────────────── */

let pendingEmailNotice: EmailResult | null = null;

export function setEmailNotice(result: EmailResult | null): void {
  pendingEmailNotice = result;
}

/** What to tell the visitor about their email on the score screen, once. */
export function consumeEmailNotice(): string | null {
  const result = pendingEmailNotice;
  pendingEmailNotice = null;
  return result === "in_use"
    ? "This email is already on another ImageShield account. Your answers are saved to this one."
    : null;
}

/* ── The "open your mail" button ─────────────────────────────────────────── */

export type MailProvider = { label: string; href: string };

const PROVIDERS: ReadonlyArray<{ domains: readonly string[]; provider: MailProvider }> = [
  {
    domains: ["gmail.com", "googlemail.com"],
    provider: { label: "Open Gmail", href: "https://mail.google.com/" },
  },
  {
    domains: ["outlook.com", "hotmail.com", "live.com", "msn.com"],
    provider: { label: "Open Outlook", href: "https://outlook.live.com/mail/" },
  },
  {
    domains: ["yahoo.com"],
    provider: { label: "Open Yahoo Mail", href: "https://mail.yahoo.com/" },
  },
  {
    domains: ["icloud.com", "me.com", "mac.com"],
    provider: { label: "Open iCloud Mail", href: "https://www.icloud.com/mail" },
  },
];

/** The webmail button for this address, picked by the part after `@`, or null. */
export function mailProviderFor(email: string): MailProvider | null {
  const at = email.lastIndexOf("@");
  if (at < 0) return null;
  const domain = email.slice(at + 1).trim().toLowerCase();
  return PROVIDERS.find((p) => p.domains.includes(domain))?.provider ?? null;
}
