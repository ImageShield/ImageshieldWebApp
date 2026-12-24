"use client";

/**
 * Why flow b sent the visitor back to question 1, said once on the quiz they land on
 * (QA F-10).
 *
 * Flow b restarts the quiz from four screens - /email, /check-email, /preview and
 * /calculating - when the quiz changed under the saved answers (QUIZ_VERSION_INACTIVE)
 * or the saved answers are gone (expired, claimed elsewhere, never existed). Without a
 * word, a visitor who was one step from their score finds themselves on question 1
 * and reads it as a bug.
 *
 * Held in memory, like the claim's email notice: the restart is a client-side
 * navigation, so the module survives it, and a reload of the quiz afterwards should not
 * say it again. Nothing here is personal - only which of two sentences to show.
 *
 * Not set when the visitor chose "Start again" themselves, and never set in flow a.
 */
export type RestartReason = "updated" | "expired";

/* "updated" is the sentence the API's retake has always carried. "expired" is new copy
   and is listed for product approval in docs/QA/OPEN_DECISIONS.md. */
export const RESTART_MESSAGES: Record<RestartReason, string> = {
  updated: "The quiz has been updated. Please answer it again.",
  expired: "Your saved answers are no longer available. Please take the quiz again.",
};

let pending: RestartReason | null = null;

/** Records why the quiz is being restarted, for the quiz screen to say. */
export function noteRestart(reason: RestartReason): void {
  pending = reason;
}

/** What to tell the visitor on the quiz, once: the next call answers null. */
export function consumeRestartNotice(): string | null {
  const reason = pending;
  pending = null;
  return reason === null ? null : RESTART_MESSAGES[reason];
}
