"use client";

import { useFlowBClaim } from "@/lib/use-flow-b-claim";

/** Flow a's words, unchanged. */
export const OTP_SUBTITLE_A =
  "We have text you a 6-digit code.  Enter it within the next 5 minutes in order to receive your Likeness Health Score and our recommendations.";

/**
 * Flow b's. The visitor has seen the score already: the code confirms
 * the number that the link to the app is texted to, and that the app signs in with.
 */
export const OTP_SUBTITLE_B =
  "We've texted you a 6-digit code. Enter it within the next 5 minutes to confirm your number. Then we'll text you a link to the free ImageShield app, where you'll see what's behind your score.";

export function OtpSubtitle() {
  return useFlowBClaim() ? OTP_SUBTITLE_B : OTP_SUBTITLE_A;
}
