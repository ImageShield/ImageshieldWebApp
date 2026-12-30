"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState, useTransition } from "react";
import { composePhone, DEFAULT_COUNTRY } from "@/lib/calling-codes";
import { backPath, nextPath, STEP_PATHS } from "@/lib/funnel";
import { leaveForNotEligible } from "@/lib/not-eligible";
import { readFunnel, writeFunnel } from "@/lib/funnel-state";
import { declaresMinor, quizIncomplete } from "@/lib/quiz";
import { useQuizDefinition } from "@/lib/use-quiz-definition";
import { noteVisitDetails } from "@/lib/visit";
import { validateContact } from "@/lib/contact";
import { startOtp } from "@/lib/browser-auth";
import { trackStep } from "@/lib/analytics";
import {
  AdultConfirm,
  callingCodeOf,
  Field,
  FIELD,
  FIELD_PL,
  PhoneField,
  SmsConsent,
} from "./fields";
import { ContactCard, Envelope } from "./icons";

/**
 * First and last name, email, phone and an 18+ confirmation - the gate in front of
 * the score.
 *
 * Submitting sends the OTP. Nothing is written to the shared user record here: the
 * server only remembers the details in a signed cookie until the code comes back,
 * so an unverified phone number can't overwrite somebody else's score.
 *
 * The details are deliberately NOT kept in `funnel-state`. sessionStorage survives a
 * reload, and a shared phone would hand the next person a stranger's name and email
 * back on a plate - the server already holds them for the one hop to the OTP screen.
 * Only the phone is stored, and only so the OTP screen can say where it texted.
 *
 * The form guards itself against being reached with no quiz behind it, which the page
 * cannot do: the answers are in this tab's sessionStorage and the server has never
 * seen them. Without the guard, someone who opened /details directly would hand over
 * a phone number, spend a code, and land on a loader that immediately bounced them
 * back to question one - having verified for nothing.
 */

export function DetailsForm() {
  const router = useRouter();
  const ids = useId();

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  /* A checkbox, not a date of birth. The funnel deliberately stopped collecting birth
     dates; the API's required `date_of_birth` gets a fixed placeholder server-side
     (`SYNTHETIC_ADULT_DOB`), and only this boolean ever leaves the browser. */
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  /* The two SMS opt-ins that sit under the phone field. Both start unticked. The
     first is required to send - see the submit guard and the button's `disabled`;
     the promotional one is optional and labelled so.
     Nothing carries them past the browser yet: there is no field for consent on
     `validateContact`/`startOtp`, so they gate the send but aren't recorded. */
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

  /* Adults only: someone who answered the age question with the under-18 band is
     sent away before this form can text them a code - no challenge cookie, and no
     adult placeholder birth date written to a profile on the strength of an 18+ box
     they would have to tick against their own answer. Doesn't wait for the
     definition like the guard below, because it needs nothing from it: the answer
     is either in this tab's store or it isn't. */
  useEffect(() => {
    if (declaresMinor(readFunnel().answers)) leaveForNotEligible("replace");
  }, [router]);

  /* No quiz behind this form means there is no score to send anywhere, so there is
     nothing to ask for. Same shape as the guard on the OTP screen, and same reason it
     is an effect rather than a redirect on the page: the answers are in this tab's
     sessionStorage and the server has never seen them.

     Read the store directly rather than through `useFunnel`: the hook's first value
     is the empty server snapshot, which would read as an abandoned quiz and bounce
     someone who answered everything.

     Waits for the definition, and that guard is load-bearing now that the questions
     are fetched: `quizIncomplete` reports true for a null definition, so running this
     before it arrives would bounce EVERY visitor - including one who has answered
     everything - straight back to question one. A definition that fails to load
     leaves `quiz` null and this lets the visitor through: the write on `/calculating`
     re-reads it server-side and is the honest place to refuse. */
  const { quiz } = useQuizDefinition();
  useEffect(() => {
    if (quiz === null) return;
    if (quizIncomplete(quiz, readFunnel())) {
      router.replace(STEP_PATHS["quiz-questions"]);
    }
  }, [quiz, router]);

  /* One lookup feeds both sides of the picker: the code goes into the composed
     number, the flag onto the display drawn over the <select>. */
  const { callingCode } = callingCodeOf(country);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    /* The button is already disabled without the two required ticks; this covers anything
       that submits the form some other way. The server refuses it regardless. */
    if (busy || !ageConfirmed || !smsConsent) return;
    /* Again at the moment of sending, so the code can't go out in the gap before the
       redirect above lands. */
    if (declaresMinor(readFunnel().answers)) {
      leaveForNotEligible("replace");
      return;
    }

    setSending(true);
    setError(null);
    try {
      const composedPhone = composePhone(callingCode, phone);
      const parsed = validateContact({
        firstName,
        lastName,
        email,
        ageConfirmed,
        phone: composedPhone,
      });
      if (!parsed.ok) {
        setError(parsed.error);
        return;
      }
      const { contact } = parsed;

      /* Not waited for: recording the step must never hold up the code. */
      void noteVisitDetails({ email: contact.email, phone: contact.phone });

      const result = await startOtp(contact);
      if (!result.ok) {
        setError(result.error);
        return;
      }

      writeFunnel({
        phone: contact.phone,
        challengeId: result.challengeId,
        contact: {
          firstName: contact.firstName,
          lastName: contact.lastName,
          email: contact.email,
          ageConfirmed: contact.ageConfirmed,
        },
        resendAfter: result.resendAfter ?? undefined,
        lastStep: "details",
      });
      trackStep("details_submitted");
      startLeaving(() => router.push(nextPath("details") ?? STEP_PATHS.landing));
    } catch {
      setError("We couldn't reach the server. Check your connection.");
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="mt-7">
      <div className="flex flex-col gap-5">
        {/* Two fields rather than one "Full Name", because `PATCH /v1/me/profile`
            stores `first_name` and `last_name` as separate columns and /v1 keeps no
            combined string beside them. Splitting one field on the first space got
            anyone with a two-word given name wrong and left them nothing to correct
            it from - asking for the two parts the record actually has costs one
            input and removes the guess. Side by side where there is room; a phone
            stacks them like everything else. */}
        <div className="flex flex-col gap-5 sm:flex-row">
          <div className="flex-1">
            <Field icon={<ContactCard />}>
              <label htmlFor={`${ids}-first`} className="sr-only">
                First name
              </label>
              <input
                id={`${ids}-first`}
                name="given-name"
                type="text"
                autoComplete="given-name"
                required
                placeholder="First Name"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                className={`${FIELD} ${FIELD_PL} border-line-soft focus:border-brand`}
              />
            </Field>
          </div>
          <div className="flex-1">
            <Field icon={<ContactCard />}>
              <label htmlFor={`${ids}-last`} className="sr-only">
                Last name
              </label>
              <input
                id={`${ids}-last`}
                name="family-name"
                type="text"
                autoComplete="family-name"
                placeholder="Last Name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                className={`${FIELD} ${FIELD_PL} border-line-soft focus:border-brand`}
              />
            </Field>
          </div>
        </div>

        <Field icon={<Envelope />}>
          <label htmlFor={`${ids}-email`} className="sr-only">
            Email address
          </label>
          <input
            id={`${ids}-email`}
            name="email"
            type="email"
            autoComplete="email"
            required
            placeholder="Email address"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={`${FIELD} ${FIELD_PL} border-line-soft focus:border-brand`}
          />
        </Field>

        <PhoneField
          ids={ids}
          country={country}
          onCountry={setCountry}
          phone={phone}
          onPhone={setPhone}
          hubspotPhone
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

      {/*
       * The design centres a 176 + 20 + 317 row inside the 560 column. On a phone
       * there is no room for that, so they go full width and the primary leads.
       */}
      <div className="mt-12 flex flex-col-reverse gap-4 sm:flex-row sm:justify-center sm:gap-5">
        <button
          type="button"
          onClick={() => router.push(backPath("details") ?? STEP_PATHS.quiz)}
          className="flex h-14 items-center justify-center rounded-full bg-canvas text-base font-semibold text-brand-ink transition-colors hover:bg-surface sm:w-44"
        >
          Back
        </button>
        {/*
         * Waiting and unavailable are two different things, and the button has
         * to be able to say which. `disabled` alone can only dim, so a slow
         * network looked exactly like a form that wasn't ready - on the one
         * screen where the request goes out over SMS and can genuinely take a
         * few seconds. So the dim is kept for "can't press this yet" and the
         * sweep carries "pressed, working": full brand purple, with a band of
         * light crossing it for as long as the code is in flight. Until the two
         * required boxes are ticked it is "can't press this yet".
         */}
        <button
          type="submit"
          disabled={busy || !ageConfirmed || !smsConsent}
          aria-busy={busy}
          className={`flex h-14 items-center justify-center rounded-full bg-brand text-base font-semibold text-ink-inverse transition-colors hover:bg-cta sm:w-[317px] ${
            busy ? "shimmer" : "disabled:opacity-40"
          }`}
        >
          {busy ? "Sending code…" : "Get my score"}
        </button>
      </div>
    </form>
  );
}
