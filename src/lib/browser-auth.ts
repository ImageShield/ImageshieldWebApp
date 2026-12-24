"use client";

/**
 * Browser-side OTP authentication and lead saving, replacing the server-side
 * route handlers that used to proxy these calls.
 */

import { call, callAsUser, ApiFailure, presentableFailure } from "./api-client";
import { adoptTokens, type TokenPair } from "./browser-session";
import type { Contact } from "./contact";

export type OtpChallenge = {
  challenge_id: string;
  expires_at: string;
  resend_after: string;
};

type Onboarding = {
  next_step: string | null;
  blocking_coverage?: string[];
  profile_complete?: boolean;
  quiz_completed?: boolean;
  seat_claimed?: boolean;
  consent_signed?: boolean;
  enrolled?: boolean;
  email_verified?: boolean;
  photos_uploaded?: boolean;
  notifications_enabled?: boolean;
  skipped_steps?: string[];
};

type Me = {
  account: { phone_e164: string; status: string };
  person: {
    person_id: string;
    first_name: string | null;
    last_name: string | null;
    email: string | null;
    email_verified: boolean;
    date_of_birth: string | null;
    employer_name: string | null;
    occupation: string | null;
    school_name: string | null;
  };
  onboarding: Onboarding;
  score: {
    live?: number;
    total_score?: number;
    band: string;
    computed_at: string;
  } | null;
};

/** The placeholder birth date the backend requires. See profile.ts for context. */
const SYNTHETIC_ADULT_DOB = "2005-01-01";

/** Converts `resend_after` ISO timestamp to seconds. */
export function resendCooldownSeconds(challenge: OtpChallenge): number | null {
  const at = Date.parse(challenge.resend_after);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.ceil((at - Date.now()) / 1000));
}

/** Whether this failure is about a deleted account's phone cooldown. */
function deletedAccountMessage(cause: unknown): string | null {
  if (!(cause instanceof ApiFailure)) return null;
  if (cause.code === "PHONE_COOLDOWN") {
    return `This number belonged to a recently deleted account. It can open a new one shortly.`;
  }
  if (cause.code === "ACCOUNT_DELETING") {
    return "This account is being deleted. Once deletion finishes and its waiting period passes, the number can start a new account.";
  }
  return null;
}

/** The stored score on the Me object, if any. */
function storedScoreOf(me: Me): boolean {
  const stored = me.score;
  const live = stored?.live ?? stored?.total_score;
  return stored !== null && typeof live === "number" && Number.isFinite(live);
}

/* ── OTP start ─────────────────────────────────────────────────────────────── */

export type OtpStartResult =
  | { ok: true; phone: string; challengeId: string; resendAfter: number | null }
  | { ok: false; error: string; status: number; blocked?: boolean };

export async function startOtp(contact: Pick<Contact, "phone">): Promise<OtpStartResult> {
  let challenge: OtpChallenge;
  try {
    challenge = await call<OtpChallenge>("POST", "/v1/auth/otp", {
      body: { phone_e164: contact.phone },
    });
  } catch (error) {
    const deleted = deletedAccountMessage(error);
    if (deleted) return { ok: false, error: deleted, status: 409, blocked: true };

    if (error instanceof ApiFailure) {
      if (error.status === 429) {
        return {
          ok: false,
          error: presentableFailure(
            error,
            "Too many codes requested. Try again in a few minutes.",
          ),
          status: 429,
        };
      }
      if (error.status === 400) {
        return {
          ok: false,
          error: "Enter your number with its country code",
          status: 400,
        };
      }
    }
    return {
      ok: false,
      error: "Couldn't send your code. Please try again.",
      status: 502,
    };
  }

  return {
    ok: true,
    phone: contact.phone,
    challengeId: challenge.challenge_id,
    resendAfter: resendCooldownSeconds(challenge),
  };
}

/* ── OTP verify ────────────────────────────────────────────────────────────── */

export type OtpVerifyResult =
  | {
      ok: true;
      quizAlreadyTaken: boolean;
      /**
       * Whether the profile write after the code landed (or there was nothing to write).
       * Flow b must have the first name on the profile before its claim, so a false here
       * is made good before claiming (`retryProfileWrite`, QA CR-4). Flow a carries on
       * as it always has.
       */
      profileSaved: boolean;
    }
  | { ok: false; error: string; status: number; blocked?: boolean };

/**
 * What is written to the profile after the code. `lastName` and `email` are left out by
 * flow b, which must not touch either: the claim adds its verified email, and a
 * `last_name: ""` would blank a name HubSpot already holds.
 */
export type LeadContact = {
  firstName: string;
  lastName?: string;
  email?: string;
  ageConfirmed: boolean;
};

export async function verifyOtp(
  challengeId: string,
  code: string,
  contact: LeadContact,
): Promise<OtpVerifyResult> {
  // Verify the OTP
  let pair: TokenPair & { onboarding?: Onboarding };
  try {
    pair = await call<TokenPair & { onboarding?: Onboarding }>(
      "POST",
      "/v1/auth/otp/verify",
      { body: { challenge_id: challengeId, code } },
    );
  } catch (error) {
    const deleted = deletedAccountMessage(error);
    if (deleted) return { ok: false, error: deleted, status: 409, blocked: true };

    if (error instanceof ApiFailure) {
      if (error.status === 404) {
        return {
          ok: false,
          error: "That code has expired. Tap Resend for a new one.",
          status: 400,
        };
      }
      if (error.status === 401 || error.status === 400) {
        return { ok: false, error: "That code isn't right", status: 400 };
      }
    }
    return {
      ok: false,
      error: "Couldn't check your code. Please try again.",
      status: 502,
    };
  }

  // Store the tokens
  adoptTokens(pair);

  // Read the account to decide routing and to save lead data
  let me: Me | null = null;
  try {
    me = await callAsUser<Me>("GET", "/v1/me");
  } catch {
    // Non-fatal - lead save below will skip what it can't check.
  }

  // Save lead data (name, email, DOB placeholder)
  const { profileSaved } = await saveLead(contact, me);

  return {
    ok: true,
    quizAlreadyTaken:
      me !== null &&
      (me.onboarding.quiz_completed === true || storedScoreOf(me)),
    profileSaved,
  };
}

/* ── OTP resend ────────────────────────────────────────────────────────────── */

export type OtpResendResult =
  | { ok: true; challengeId: string; resendAfter: number | null }
  | { ok: false; error: string; status: number; blocked?: boolean };

export async function resendOtp(phone: string): Promise<OtpResendResult> {
  let challenge: OtpChallenge;
  try {
    challenge = await call<OtpChallenge>("POST", "/v1/auth/otp", {
      body: { phone_e164: phone },
    });
  } catch (error) {
    const deleted = deletedAccountMessage(error);
    if (deleted) return { ok: false, error: deleted, status: 409, blocked: true };

    if (error instanceof ApiFailure && error.status === 429) {
      return {
        ok: false,
        error: presentableFailure(
          error,
          "Too many codes requested. Try again in a few minutes.",
        ),
        status: 429,
      };
    }
    return {
      ok: false,
      error: "Couldn't send your code. Please try again.",
      status: 502,
    };
  }

  return {
    ok: true,
    challengeId: challenge.challenge_id,
    resendAfter: resendCooldownSeconds(challenge),
  };
}

/* ── Lead save ─────────────────────────────────────────────────────────────── */

/**
 * How a profile write went. `signed-out`: the session could not be renewed. `failed`:
 * worth another try (no answer, a 5xx, 408 or 429). `rejected`: any other 4xx, a refusal
 * that sending the same write again won't change.
 */
export type ProfileWrite = "saved" | "signed-out" | "failed" | "rejected";

/** 4xx answers that may go through when tried again; every other 4xx is final. */
const RETRYABLE_4XX = new Set([408, 429]);

/**
 * The profile write after the code. Built from what is present. Flow b sends the first
 * name (it has to land BEFORE the claim, which starts the HubSpot sync that would
 * otherwise blank it) and no last name or email; a blank first name, which flow b
 * allows, is not written at all. Nothing to write counts as saved.
 */
async function writeProfile(contact: LeadContact, me: Me | null): Promise<ProfileWrite> {
  const dobKnownMissing = me?.person ? !me.person.date_of_birth : false;
  const needsDob = contact.ageConfirmed && dobKnownMissing;

  const profile: Record<string, string> = {};
  if (contact.firstName.trim() !== "") profile.first_name = contact.firstName;
  if (contact.lastName !== undefined) profile.last_name = contact.lastName;
  if (needsDob) profile.date_of_birth = SYNTHETIC_ADULT_DOB;
  if (Object.keys(profile).length === 0) return "saved";

  try {
    await callAsUser<unknown>("PATCH", "/v1/me/profile", { body: profile });
    return "saved";
  } catch (error) {
    if (!(error instanceof ApiFailure)) return "failed";
    if (error.status === 401) return "signed-out";
    if (error.status >= 400 && error.status < 500 && !RETRYABLE_4XX.has(error.status)) {
      return "rejected";
    }
    return "failed";
  }
}

/** The profile, then (flow a) the email. A failed profile write skips the email, as before. */
async function saveLead(contact: LeadContact, me: Me | null): Promise<{ profileSaved: boolean }> {
  if ((await writeProfile(contact, me)) !== "saved") return { profileSaved: false };

  try {
    const wanted = (contact.email ?? "").trim();
    const onRecord = me?.person.email?.trim() ?? "";
    if (wanted !== "" && wanted.toLowerCase() !== onRecord.toLowerCase()) {
      await callAsUser<void>("POST", "/v1/me/email", {
        body: { email: wanted },
      });
    }
  } catch {
    // Non-fatal, as before: the score doesn't wait on the email.
  }
  return { profileSaved: true };
}

/**
 * Flow b, just before the claim: the profile write that failed after the code, made
 * again (contract §6.1, QA CR-4). The account is read first, as at the verify, so the
 * write is the same one. The claim waits while it is "failed"; after "rejected" it goes
 * ahead, since no retry would change the answer.
 */
export async function retryProfileWrite(contact: LeadContact): Promise<ProfileWrite> {
  let me: Me | null = null;
  try {
    me = await callAsUser<Me>("GET", "/v1/me");
  } catch {
    // Non-fatal, as at the verify: the write below sends what it can without it.
  }
  return writeProfile(contact, me);
}
