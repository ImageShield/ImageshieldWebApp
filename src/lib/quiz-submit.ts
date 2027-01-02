"use client";

import { answersAlreadyScored, markAnswersScored, readFunnel, writeFunnel } from "./funnel-state";
import { callAsUser, ApiFailure } from "./api-client";
import { retryProfileWrite } from "./browser-auth";
import { hasSession } from "./browser-session";
import { declaresMinor, validateAnswers } from "./quiz";
import type { ScoreEnvelope } from "./score";
import type { RestartReason } from "./restart-notice";
import { claimSaved, dropSaved, readSaved, setEmailNotice } from "./saved-answers";
import { forgetVisit, withVisit } from "./visit";

/**
 * Posting the answers, shared by the two screens that do it.
 *
 * Now calls the backend directly instead of going through `/api/quiz`.
 * Answer validation and under-18 enforcement are done client-side before
 * the request, matching the checks the proxy route used to perform.
 */
export type SubmitOutcome =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "signed-out"
        | "retake"
        | "not-eligible"
        | "failed";
      error: string;
    };

/* ── Cached POST response ───────────────────────────────────────────────────
 *
 * `POST /v1/quiz/responses` returns the same `ScoreEnvelope` that
 * `GET /v1/me/score` does - including `score.risk_factors` and
 * `general_recommendations`. The GET may not carry those fields for every
 * account, so the POST response is the authoritative first copy. It is
 * stashed here and consumed once by `browser-score.ts` when the score page
 * loads; after that a reload falls back to the GET as before.
 */
let cachedEnvelope: ScoreEnvelope | null = null;

/** Returns (and clears) the envelope from the last successful submit, if any. */
export function consumeCachedEnvelope(): ScoreEnvelope | null {
  const envelope = cachedEnvelope;
  cachedEnvelope = null;
  return envelope;
}

/**
 * Reads the live quiz definition from the API (authenticated).
 */
async function readLiveDefinition(): Promise<{ quiz_version: string; questions: readonly { key: string; prompt: string; options: readonly string[]; multi?: boolean; scored?: boolean; required?: boolean; requires?: { key: string; value?: string; values?: readonly string[] } }[] }> {
  return callAsUser<{ quiz_version: string; questions: readonly { key: string; prompt: string; options: readonly string[]; multi?: boolean; scored?: boolean; required?: boolean; requires?: { key: string; value?: string; values?: readonly string[] } }[] }>("GET", "/v1/quiz");
}

export async function submitAnswers(): Promise<SubmitOutcome> {
  if (!hasSession()) {
    return { ok: false, reason: "signed-out", error: "Your session expired. Start again." };
  }

  /* No "does this account already have a score" check here: it also blocked a
     visitor from re-scoring after going back to correct an answer, because the
     score it found was the one their own first submit had just created. Whether a
     write may replace the response on record is the backend's call. */

  // Re-read the live definition to validate answers against.
  let live: { quiz_version: string; questions: readonly { key: string; prompt: string; options: readonly string[]; multi?: boolean; scored?: boolean; required?: boolean; requires?: { key: string; value?: string; values?: readonly string[] } }[] };
  try {
    live = await readLiveDefinition();
  } catch (error) {
    if (error instanceof ApiFailure && error.status === 401) {
      return { ok: false, reason: "signed-out", error: "Your session expired. Start again." };
    }
    return {
      ok: false,
      reason: "failed",
      error: "We couldn't load the quiz just now. Please try again.",
    };
  }

  const parsed = validateAnswers(live, readFunnel().answers);
  if (!parsed.ok) {
    return {
      ok: false,
      reason: "retake",
      error: "The quiz has been updated. Please answer it again.",
    };
  }

  // Under-18 enforcement
  if (declaresMinor(parsed.answers)) {
    return {
      ok: false,
      reason: "not-eligible",
      error: "The Likeness Health Score is only available to people aged 18 and over.",
    };
  }

  // Submit answers directly to the backend
  try {
    const envelope = await withVisit((visit) =>
      callAsUser<ScoreEnvelope>("POST", "/v1/quiz/responses", {
        body: { quiz_version: live.quiz_version, answers: parsed.answers, ...visit },
      }),
    );
    cachedEnvelope = envelope;
    forgetVisit();
    markAnswersScored();
  } catch (error) {
    if (error instanceof ApiFailure) {
      if (error.status === 401) {
        return { ok: false, reason: "signed-out", error: "Your session expired. Start again." };
      }
      const message = error.message.trim();
      const sentence = message
        ? (message.charAt(0).toUpperCase() + message.slice(1) + (/[.!?]$/.test(message) ? "" : "."))
        : "We couldn't save your answers. Please try again.";
      return { ok: false, reason: "failed", error: sentence };
    }
    return {
      ok: false,
      reason: "failed",
      error: "We couldn't save your answers. Please try again.",
    };
  }

  return { ok: true };
}

/* ── Flow b: claiming the saved answers ──────────────────────────────────── */

export type ClaimOutcome =
  | { ok: true }
  | {
      ok: false;
      /** already-taken: ask before replacing. unverified: back to "Check your email". */
      reason: "already-taken" | "unverified" | "signed-out" | "failed";
      error: string;
    }
  /** Back to the quiz, and why - which the quiz says once (QA F-10). */
  | { ok: false; reason: "retake"; why: RestartReason; error: string };

/**
 * Flow b's stand-in for `submitAnswers`: after the code, the saved answers become this
 * account's quiz. The profile's first name has already been written by `verifyOtp`,
 * which is the order the contract asks for - the claim starts the HubSpot sync, and a
 * missing first name would blank the one the form gave HubSpot.
 *
 * The code, first name and HubSpot mark are cleared once the claim has answered for
 * good - a score, "already done", or "start again" - and kept while there is still
 * something to do with them: a replace still to be asked, the email still unverified,
 * the session to be renewed, or a failure to retry.
 */
export async function claimSavedAnswers(replace = false): Promise<ClaimOutcome> {
  const saved = readSaved();
  if (saved === null) {
    return { ok: false, reason: "retake", why: "expired", error: "" };
  }
  if (!hasSession()) {
    return { ok: false, reason: "signed-out", error: "Your session expired. Start again." };
  }

  /* The first name has to be on the profile before the claim starts the HubSpot sync
     (contract §6.1). If the write after the code failed, it is made again here, and no
     claim goes out until it has landed - "Try again" repeats both (QA CR-4). A write the
     API refuses outright ("rejected", a 4xx other than 401/408/429) would refuse every
     retry too, so the claim goes ahead without it rather than leave the visitor stuck. */
  const funnel = readFunnel();
  if (funnel.profilePending === true) {
    const written = await retryProfileWrite(
      funnel.contact ?? { firstName: saved.firstName, ageConfirmed: true },
    );
    if (written === "signed-out") {
      return { ok: false, reason: "signed-out", error: "Your session expired. Start again." };
    }
    if (written === "failed") {
      return { ok: false, reason: "failed", error: "We couldn't save your details. Please try again." };
    }
    writeFunnel({ profilePending: undefined });
  }

  const result = await claimSaved(saved.code, replace);
  if (result.ok) {
    cachedEnvelope = result.envelope;
    setEmailNotice(result.emailResult);
    finishSaved();
    forgetVisit();
    markAnswersScored();
    writeFunnel({ linkTexted: true });
    return { ok: true };
  }
  if (result.reason === "done") {
    finishSaved();
    forgetVisit();
    markAnswersScored();
    writeFunnel({ linkTexted: true });
    return { ok: true };
  }
  if (result.reason === "retake") {
    finishSaved();
    writeFunnel({ answers: {} });
    return { ok: false, reason: "retake", why: result.why, error: result.error };
  }
  return { ok: false, reason: result.reason, error: result.error };
}

/** Declines the replace: the account keeps the answers it had. */
export function keepEarlierAnswers(): void {
  finishSaved();
  forgetVisit();
  /* The answers in this tab were turned down: they must never be posted after this,
     least of all by Back from /score landing on /calculating (QA F-03). */
  markAnswersScored();
  /* Texted on the claim that found the earlier quiz, whichever answer they give. */
  writeFunnel({ linkTexted: true });
}

/**
 * Whether /calculating should skip the write and go straight to the score: signed in,
 * and this tab's answers are exactly the ones already settled. Back from /score lands
 * here, and posting again would duplicate the response - or, after "keep my earlier
 * answers", replace the answers the visitor chose to keep (QA F-03, P-01).
 */
export function alreadySettled(): boolean {
  return hasSession() && answersAlreadyScored();
}

function finishSaved(): void {
  dropSaved();
  writeFunnel({ savedDetails: undefined, profilePending: undefined });
}
