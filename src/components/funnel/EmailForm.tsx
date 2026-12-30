"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState, useTransition } from "react";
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
import {
  invalidateQuizDefinition,
  loadQuizDefinition,
  useQuizDefinition,
} from "@/lib/use-quiz-definition";
import { AdultConfirm, Field, FIELD, FIELD_PL } from "./fields";
import { ContactCard, Envelope } from "./icons";
import { FlowBOnly } from "./FlowBOnly";

/**
 * Flow b's first step after the quiz (contract §1): first and last name (both
 * optional), email, and the required 18+ box. "Get my score" stays disabled until the
 * box is ticked, then saves the answers with the API, which emails the address a link
 * to verify it; the score comes once the link is opened.
 *
 * The 18+ box is here rather than with the phone because flow b keeps the email and
 * answers, shows the score and adds the person to HubSpot before the phone step. No
 * box is sent to the API. The two SMS boxes stay with the phone, after the score.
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
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  /* The next page can take seconds to arrive on a slow connection, and `sending` ends
     with the request. Pushing inside a transition keeps the button busy until the page
     is there, so it can't be pressed again and send a second email. */
  const [leaving, startLeaving] = useTransition();
  const busy = sending || leaving;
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
      /* A "Change email": the code they hold could only be saved with the box ticked. */
      setAgeConfirmed(true);
    });
    return () => {
      live = false;
    };
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    /* The button is disabled without the 18+ tick; this covers anything else. */
    if (busy || !ageConfirmed) return;
    const funnel = readFunnel();
    if (declaresMinor(funnel.answers)) {
      leaveForNotEligible("replace");
      return;
    }

    const parsed = validateEmailDetails({ firstName, lastName, email, ageConfirmed });
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setSending(true);
    setError(null);
    /* Saved details can fill this form before the quiz has loaded: wait for it rather
       than fail. */
    const definition = quiz ?? (await loadQuizDefinition().catch(() => null));
    if (definition === null) {
      setError("We couldn't load the quiz just now. Please try again.");
      setSending(false);
      return;
    }
    /* The same check the API makes, made first so a stale tab is sent back to the
       quiz rather than shown a "bug on our side" message. */
    const answers = validateAnswers(definition, funnel.answers);
    if (!answers.ok) {
      setSending(false);
      router.replace(STEP_PATHS["quiz-questions"]);
      return;
    }

    /* The code that follows the visitor to Check your email lives in localStorage.
       Without it they would be sent on to a page with nothing to wait for (QA F-06):
       say so here, before anything is saved or emailed. */
    if (!canKeepSaved()) {
      setError(STORAGE_BLOCKED_MESSAGE);
      setSending(false);
      return;
    }
    const { details } = parsed;
    try {
      const result = await saveAnswers({
        quizVersion: definition.quiz_version,
        answers: answers.answers,
        email: details.email,
        firstName: details.firstName,
        lastName: details.lastName,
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
        lastName: details.lastName,
        email: details.email,
      });
      if (!kept) {
        setError(STORAGE_BLOCKED_MESSAGE);
        return;
      }
      writeFunnel({
        savedDetails: { lastName: details.lastName },
      });
      trackStep("details_submitted");
      startLeaving(() => router.push(FLOW_B_PATHS.checkEmail));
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

        {/* Moved here from flow a's details step, unchanged: required, and "See my
            score" stays disabled until it is ticked. Not sent to the API. */}
        <AdultConfirm ids={ids} checked={ageConfirmed} onChange={setAgeConfirmed} />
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
          disabled={busy || !ageConfirmed}
          aria-busy={busy}
          className={`flex h-14 items-center justify-center rounded-full bg-brand text-base font-semibold text-ink-inverse transition-colors hover:bg-cta sm:w-[317px] ${
            busy ? "shimmer" : "disabled:opacity-40"
          }`}
        >
          {busy ? "Sending…" : "Get my score"}
        </button>
      </div>
    </form>
  );
}
