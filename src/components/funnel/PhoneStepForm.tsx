"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { startOtp } from "@/lib/browser-auth";
import { composePhone, DEFAULT_COUNTRY } from "@/lib/calling-codes";
import { validatePhoneStep } from "@/lib/contact";
import { STEP_PATHS } from "@/lib/funnel";
import { readFunnel, writeFunnel } from "@/lib/funnel-state";
import { leaveForNotEligible } from "@/lib/not-eligible";
import { declaresMinor } from "@/lib/quiz";
import { readSaved } from "@/lib/saved-answers";
import { callingCodeOf, PhoneField, SmsConsent } from "./fields";

/**
 * Flow b's phone step, under the score: the number and the two SMS opt-ins - the
 * required codes consent and the optional promotional one. The 18+ box is not asked
 * again: it was ticked on the email screen before the answers could be saved (contract
 * §1). Submitting sends the code, and `/otp` takes it from there.
 *
 * Excluded from HubSpot's collected-forms capture, and without flow a's off-screen
 * phone field: in flow b HubSpot links the contact by its verified email, so the phone
 * isn't sent to it from here.
 *
 * Only the first name is carried to the verify, from the saved answers: `verifyOtp`
 * writes it to the profile before the claim. No last name and no email - see
 * `LeadContact`.
 */
export function PhoneStepForm() {
  const router = useRouter();
  const ids = useId();

  const [smsConsent, setSmsConsent] = useState(false);
  const [smsMarketing, setSmsMarketing] = useState(false);
  const [country, setCountry] = useState(DEFAULT_COUNTRY);
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  /* The next page can take seconds to arrive on a slow connection, and `sending` ends
     with the request. Pushing inside a transition keeps the button busy until the page
     is there, so it can't be pressed again and send a second code. */
  const [leaving, startLeaving] = useTransition();
  const busy = sending || leaving;

  const { callingCode } = callingCodeOf(country);
  /* The codes consent is required, the promotional opt-in is not - as in flow a. */
  const ready = smsConsent;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !ready) return;
    /* Answers may be gone from this tab (a later visit), in which case the API has
       them and the under-18 answer was already turned away at the end of the quiz. */
    if (declaresMinor(readFunnel().answers)) {
      leaveForNotEligible("replace");
      return;
    }

    const parsed = validatePhoneStep({ phone: composePhone(callingCode, phone) });
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }

    setSending(true);
    setError(null);
    try {
      const result = await startOtp({ phone: parsed.phone });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      writeFunnel({
        phone: parsed.phone,
        challengeId: result.challengeId,
        contact: { firstName: readSaved()?.firstName ?? "", ageConfirmed: true },
        resendAfter: result.resendAfter ?? undefined,
        lastStep: "details",
      });
      startLeaving(() => router.push(STEP_PATHS.otp));
    } catch {
      setError("We couldn't reach the server. Check your connection.");
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate data-hs-do-not-collect="true" className="mt-6">
      <div className="flex flex-col gap-5">
        <PhoneField
          ids={ids}
          country={country}
          onCountry={setCountry}
          phone={phone}
          onPhone={setPhone}
          hubspotPhone={false}
        />
        <SmsConsent
          ids={ids}
          smsConsent={smsConsent}
          onSmsConsent={setSmsConsent}
          smsMarketing={smsMarketing}
          onSmsMarketing={setSmsMarketing}
        />
      </div>

      {error ? (
        <p role="alert" className="mt-4 text-sm text-danger">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={busy || !ready}
        aria-busy={busy}
        className={`mt-8 flex h-14 w-full items-center justify-center rounded-full bg-brand text-base font-semibold text-ink-inverse transition-colors hover:bg-cta sm:w-[317px] ${
          busy ? "shimmer" : "disabled:opacity-40"
        }`}
      >
        {busy ? "Sending code…" : "See my full report"}
      </button>
    </form>
  );
}
