"use client";

/**
 * The visit: our API's own record of someone who finished the quiz, in either flow, and
 * of the steps they reach (contract §0, "Record the visit"). It is how the two flows are
 * compared without cookies.
 *
 *   open     POST /v1/quiz/visits           when the quiz ends; answers the visit code
 *   details  POST /v1/quiz/visits/details   flow a: the email and phone, before the code
 *   finish   the code goes on the call that saves the answers, beside the flow
 *
 * NEVER IN THE WAY. No screen waits for these calls and none shows their errors: without
 * a visit code every later call works as it did.
 *
 * THE VISIT CODE IS TREATED LIKE THE RESUME CODE: localStorage and request bodies to our
 * API only - never a URL, analytics, HubSpot or a log. The browser id is too.
 */

import { ApiFailure, call } from "./api-client";
import { countedFlow } from "./flow";
import type { QuizAnswers } from "./quiz";

const KEY = "imageshield.visit.v1";
/** Outlives the visits: retakes from one browser are counted as one visitor. */
const BROWSER_KEY = "imageshield.browser.v1";
/** The API forgets who a visit was after this long, and then refuses its code. */
const LIFETIME_MS = 30 * 24 * 60 * 60_000;

let opening: Promise<void> | null = null;

/** The visit this browser has open, or null. */
export function visitCode(now: number = Date.now()): string | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (raw === null) return null;
    const { code, openedAt } = JSON.parse(raw) as { code?: unknown; openedAt?: unknown };
    if (typeof code === "string" && code !== "" && typeof openedAt === "number") {
      if (now - openedAt < LIFETIME_MS) return code;
    }
  } catch {
    return null;
  }
  forgetVisit();
  return null;
}

/** Once the visitor has signed up, or the API no longer knows the code. */
export function forgetVisit(): void {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // Nothing to clear.
  }
}

/**
 * The random id of this browser, made once and kept. Null when it can't be kept: a new
 * one on every visit would count one visitor many times.
 */
function browserId(): string | null {
  try {
    const kept = window.localStorage.getItem(BROWSER_KEY);
    if (kept) return kept;
    const id = crypto.randomUUID();
    window.localStorage.setItem(BROWSER_KEY, id);
    return window.localStorage.getItem(BROWSER_KEY) === id ? id : null;
  } catch {
    return null;
  }
}

/**
 * Opens a visit for a finished quiz. One per visitor: finishing again after going back a
 * question keeps the visit already open, so nobody is counted twice. The final answers
 * go with the save.
 */
export function openVisit(quizVersion: string, answers: QuizAnswers): void {
  if (opening !== null || visitCode() !== null) return;
  const flow = countedFlow();
  const browser = browserId();
  const send = (fields: { browser_id?: string }) =>
    call<{ visit_code?: unknown }>("POST", "/v1/quiz/visits", {
      body: { quiz_version: quizVersion, answers, ...(flow ? { flow } : {}), ...fields },
    });
  opening = send(browser ? { browser_id: browser } : {})
    /* An API that doesn't take the id yet refuses the whole visit: open it without. */
    .catch((error: unknown) => {
      if (browser !== null && refused(error, "browser_id")) return send({});
      throw error;
    })
    .then((response) => {
      const code = response?.visit_code;
      if (typeof code !== "string" || code === "") return;
      window.localStorage.setItem(KEY, JSON.stringify({ code, openedAt: Date.now() }));
    })
    .catch(() => {})
    .finally(() => {
      opening = null;
    });
}

/** Flow a's details step. Sent again when the visitor comes back and corrects them. */
export async function noteVisitDetails(details: { email: string; phone: string }): Promise<void> {
  await opening;
  const code = visitCode();
  if (code === null) return;
  try {
    await call<void>("POST", "/v1/quiz/visits/details", {
      body: { visit_code: code, email: details.email, phone_e164: details.phone },
    });
  } catch (error) {
    if (error instanceof ApiFailure && error.code === "QUIZ_VISIT_NOT_FOUND") forgetVisit();
  }
}

type VisitFields = { flow?: "a" | "b"; visit_code?: string };

/**
 * Makes one of the two calls that save the quiz answers, with the flow and the visit
 * code beside them. If the API refuses either field, the call is made once more without
 * them: measuring the test must never cost a visitor their quiz.
 */
export async function withVisit<T>(send: (fields: VisitFields) => Promise<T>): Promise<T> {
  const flow = countedFlow();
  const code = visitCode();
  const fields: VisitFields = {
    ...(flow ? { flow } : {}),
    ...(code ? { visit_code: code } : {}),
  };
  try {
    return await send(fields);
  } catch (error) {
    if (Object.keys(fields).length === 0 || !refusedVisit(error)) throw error;
    if (code !== null) forgetVisit();
    return send({});
  }
}

const refusedVisit = (error: unknown): boolean =>
  error instanceof ApiFailure &&
  (error.code === "QUIZ_VISIT_NOT_FOUND" ||
    refused(error, "flow") ||
    refused(error, "visit_code"));

/** Whether the API refused the call over this field: unknown to it, or malformed. */
function refused(error: unknown, field: "flow" | "visit_code" | "browser_id"): boolean {
  return (
    error instanceof ApiFailure &&
    error.code === "VALIDATION_FAILED" &&
    (new RegExp(`^\\s*${field}\\b`).test(error.message) ||
      new RegExp(`unrecognized key.*'${field}'`, "i").test(error.message))
  );
}
