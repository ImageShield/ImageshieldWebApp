"use client";

import { useFlowBClaim } from "@/lib/use-flow-b-claim";

/** Flow a's words, unchanged. */
export const OTP_SUBTITLE_A =
  "We have text you a 6-digit code.  Enter it within the next 5 minutes in order to receive your Likeness Health Score and our recommendations.";

/**
 * Flow b's. The visitor has seen the score already: the code is what opens the full
 * report and carries the score to the app, which signs in with this number.
 */
export const OTP_SUBTITLE_B =
  "We've texted you a 6-digit code. Enter it within the next 5 minutes to see your full report and move your score to the ImageShield app.";

export function OtpSubtitle() {
  return useFlowBClaim() ? OTP_SUBTITLE_B : OTP_SUBTITLE_A;
}
