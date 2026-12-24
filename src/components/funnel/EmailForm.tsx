"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { trackStep } from "@/lib/analytics";
import { validateEmailDetails } from "@/lib/contact";
import { FLOW_B_PATHS, STEP_PATHS } from "@/lib/funnel";
import { readFunnel, writeFunnel } from "@/lib/funnel-state";
import { leaveForNotEligible } from "@/lib/not-eligible";
import { declaresMinor, quizIncomplete, validateAnswers } from "@/lib/quiz";
import {
  canKeepSaved,
  readSaved,
  saveAnswers,
  STORAGE_BLOCKED_MESSAGE,
  writeSaved,
} from "@/lib/saved-answers";
import { noteRestart } from "@/lib/restart-notice";
import { invalidateQuizDefinition, useQuizDefinition } from "@/lib/use-quiz-definition";
import { ConsentCheckbox, Field, FIELD, FIELD_PL } from "./fields";
import { ContactCard, Envelope } from "./icons";
import { FlowBOnly } from "./FlowBOnly";

/**
 * Flow b's first step after the quiz: first and last name, email, and an unticked
 * "email me" box. "See my score" saves the answers with the API, which emails the
 * address a link to verify it; the score comes once the link is opened.
 *
 * No phone, 18+ or SMS boxes here - flow b asks those with the phone, after the score.
 *
 * Excluded from HubSpot's collected-forms capture (`data-hs-do-not-collect`): HubSpot
 * hears about this contact only once the email is verified, from the Forms API send on
 * the next screen and from our backend.
 *
 * Also the "Change email" screen: reached again from "Check your email", it is filled
 * with the names already given, and saving replaces the code this browser holds.
 */
/** The screen, for a browser in flow b only (see `FlowBOnly`). */
export function EmailForm() {
  return (
    <FlowBOnly>
      <EmailFormScreen />
    </FlowBOnly>
  );
}

function EmailFormScreen() {
  const router = useRouter();
  const ids = useId();

  /* Filled from the last save when this is a "Change email". Read once, on the first
     client render; the server renders it empty, and a field typed into is never
     overwritten. */
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [marketing, setMarketing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [changing, setChanging] = useState(false);

  const { quiz } = useQuizDefinition();

  /* Same guards as flow a's details form, for the same reasons: an under-18 answer
     goes no further, and nobody is asked for an email with no quiz behind it. */
  useEffect(() => {
    if (declaresMinor(readFunnel().answers)) leaveForNotEligible("replace");
  }, []);

  useEffect(() => {
    if (quiz === null) return;
    if (quizIncomplete(quiz, readFunnel())) router.replace(STEP_PATHS["quiz-questions"]);
  }, [quiz, router]);

  /* Prefill for "Change email". In an effect because the names live in storage the
     server can't read; the setters run once, from a promise, so the first paint is the
     server's empty form. */
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => {
      if (!live) return;
      const saved = readSaved();
      const details = readFunnel().savedDetails;
      if (saved === null) return;
      setChanging(true);
      setFirstName((v) => v || saved.firstName);
      setLastName((v) => v || details?.lastName || "");
      setMarketing((v) => v || details?.marketingEmailOptIn === true);
    });
    return () => {
      live = false;
    };
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (sending) return;
    const funnel = readFunnel();
    if (declaresMinor(funnel.answers)) {
      leaveForNotEligible("replace");
      return;
    }

    const parsed = validateEmailDetails({ firstName, lastName, email });
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    if (quiz === null) {
      setError("We couldn't load the quiz just now. Please try again.");
      return;
    }
    /* The same check the API makes, made first so a stale tab is sent back to the
       quiz rather than shown a "bug on our side" message. */
    const answers = validateAnswers(quiz, funnel.answers);
    if (!answers.ok) {
      router.replace(STEP_PATHS["quiz-questions"]);
      return;
    }

    /* The code that follows the visitor to Check your email lives in localStorage.
       Without it they would be sent on to a page with nothing to wait for (QA F-06):
       say so here, before anything is saved or emailed. */
    if (!canKeepSaved()) {
      setError(STORAGE_BLOCKED_MESSAGE);
      return;
    }
    const { details } = parsed;
    setSending(true);
    setError(null);
    try {
      const result = await saveAnswers({
        quizVersion: quiz.quiz_version,
        answers: answers.answers,
        email: details.email,
        firstName: details.firstName,
        lastName: details.lastName,
        marketingEmailOptIn: marketing,
      });
      if (!result.ok) {
        if (result.reason === "retake") {
          /* The quiz changed while they answered it: fetch it again and ask again,
             saying why on the quiz (QA F-10). */
          invalidateQuizDefinition();
          noteRestart("updated");
          writeFunnel({ answers: {} });
          router.replace(STEP_PATHS["quiz-questions"]);
          return;
        }
        setError(result.error);
        return;
      }

      /* Replaces any earlier code: a "Change email" starts a new one. */
      const kept = writeSaved({
        code: result.code,
        expiresAt: result.expiresAt,
        firstName: details.firstName,
        email: details.email,
      });
      if (!kept) {
        setError(STORAGE_BLOCKED_MESSAGE);
        return;
      }
      writeFunnel({
        savedDetails: { lastName: details.lastName, marketingEmailOptIn: marketing },
      });
      trackStep("details_submitted");
      router.push(FLOW_B_PATHS.checkEmail);
    } catch {
      setError("We couldn't reach the server. Check your connection.");
    } finally {
      setSending(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate data-hs-do-not-collect="true" className="mt-7">
      <div className="flex flex-col gap-5">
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
            placeholder={changing ? "New email address" : "Email address"}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className={`${FIELD} ${FIELD_PL} border-line-soft focus:border-brand`}
          />
        </Field>

        {/* The optional "email me" box. Unticked to start, and sent as `true` only
            when ticked. Our backend passes it to HubSpot once the email is verified. */}
        <ConsentCheckbox
          id={`${ids}-marketing`}
          name="marketing-email-consent"
          checked={marketing}
          onChange={setMarketing}
        >
          Email me tips and offers from ImageShield. You can unsubscribe at any time.
        </ConsentCheckbox>
      </div>

      {error ? (
        <p role="alert" className="mt-4 text-sm text-danger">
          {error}
        </p>
      ) : null}

      <div className="mt-12 flex flex-col-reverse gap-4 sm:flex-row sm:justify-center sm:gap-5">
        <button
          type="button"
          onClick={() =>
            changing ? router.push(FLOW_B_PATHS.checkEmail) : router.push(STEP_PATHS["quiz-questions"])
          }
          className="flex h-14 items-center justify-center rounded-full bg-canvas text-base font-semibold text-brand-ink transition-colors hover:bg-surface sm:w-44"
        >
          Back
        </button>
        <button
          type="submit"
          disabled={sending}
          aria-busy={sending}
          className={`flex h-14 items-center justify-center rounded-full bg-brand text-base font-semibold text-ink-inverse transition-colors hover:bg-cta sm:w-[317px] ${
            sending ? "shimmer" : "disabled:opacity-40"
          }`}
        >
          {sending ? "Sending…" : "See my score"}
        </button>
      </div>
    </form>
  );
}
