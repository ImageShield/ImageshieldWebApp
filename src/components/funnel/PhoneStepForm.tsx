"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { startOtp } from "@/lib/browser-auth";
import { composePhone, DEFAULT_COUNTRY } from "@/lib/calling-codes";
import { validatePhoneStep } from "@/lib/contact";
import { STEP_PATHS } from "@/lib/funnel";
import { readFunnel, writeFunnel } from "@/lib/funnel-state";
import { leaveForNotEligible } from "@/lib/not-eligible";
import { declaresMinor } from "@/lib/quiz";
import { readSaved } from "@/lib/saved-answers";
import { AdultConfirm, callingCodeOf, PhoneField, SmsConsent } from "./fields";

/**
 * Flow b's phone step, under the score: the number, the two SMS opt-ins and the 18+
 * box - the same controls flow a asks beside the name and email. Submitting sends the
 * code, and `/otp` takes it from there.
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

  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [smsConsent, setSmsConsent] = useState(false);
  const [smsMarketing, setSmsMarketing] = useState(false);
  const [country, setCountry] = useState(DEFAULT_COUNTRY);
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const { callingCode } = callingCodeOf(country);
  /* The same rule as flow a's form: the codes consent and the 18+ box are required,
     the promotional opt-in is not. */
  const ready = ageConfirmed && smsConsent;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending || !ready) return;
    /* Answers may be gone from this tab (a later visit), in which case the API has
       them and the under-18 answer was already turned away at the end of the quiz. */
    if (declaresMinor(readFunnel().answers)) {
      leaveForNotEligible("replace");
      return;
    }

    const parsed = validatePhoneStep({ phone: composePhone(callingCode, phone), ageConfirmed });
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
      router.push(STEP_PATHS.otp);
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
        <AdultConfirm ids={ids} checked={ageConfirmed} onChange={setAgeConfirmed} />
      </div>

      {error ? (
        <p role="alert" className="mt-4 text-sm text-danger">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={sending || !ready}
        aria-busy={sending}
        className={`mt-8 flex h-14 w-full items-center justify-center rounded-full bg-brand text-base font-semibold text-ink-inverse transition-colors hover:bg-cta sm:w-[317px] ${
          sending ? "shimmer" : "disabled:opacity-40"
        }`}
      >
        {sending ? "Sending code…" : "See my full report"}
      </button>
    </form>
  );
}
