"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ShieldMark } from "@/components/ShieldMark";
import { currentFlow } from "@/lib/flow";
import { FLOW_B_PATHS, STEP_PATHS } from "@/lib/funnel";
import { leaveForNotEligible } from "@/lib/not-eligible";
import { readFunnel } from "@/lib/funnel-state";
import { quizIncomplete } from "@/lib/quiz";
import { useQuizDefinition } from "@/lib/use-quiz-definition";
import {
  alreadySettled,
  claimSavedAnswers,
  type ClaimOutcome,
  keepEarlierAnswers,
  submitAnswers,
  type SubmitOutcome,
} from "@/lib/quiz-submit";
import { noteRestart } from "@/lib/restart-notice";
import { savedAnswersInPlay } from "@/lib/saved-answers";

type Outcome = SubmitOutcome | ClaimOutcome;

/** Where a finished quiz goes: flow a to the full report, flow b to get the app. */
const finishPath = () => (currentFlow() === "b" ? FLOW_B_PATHS.yourApp : STEP_PATHS.score);

const subscribe = () => () => {};
const claimingSnapshot = () => savedAnswersInPlay() !== null;
const notClaimingOnServer = () => false;

/**
 * Submits the answers, then hands over to the score screen - or, in flow b, to the get
 * the app screen.
 *
 * The quiz is answered several screens back, so by the time this runs the answers have
 * been in sessionStorage for a minute or two and the code entered on the previous
 * screen has bought the session to write them with. This is a real wait, not a staged
 * one - but the floor below still earns its keep: the write usually answers in well
 * under a second, and a loader that appears and vanishes inside 200ms reads as a
 * glitch rather than as progress.
 *
 * In flow b there is nothing to submit: the answers were saved with the API before the
 * email link, and this screen CLAIMS them instead - they become the account's quiz and
 * the verified email becomes its email. An account that took the quiz before is asked
 * whether to replace its answers. The claim doesn't need the quiz definition (the API
 * holds the answers), so it starts without waiting for it.
 */
const MIN_HOLD_MS = 1200;

/* The ring is 228° of a 96px circle: r 45.69 + half of the 4.63 stroke lands the
   outer edge exactly on the box. Dashes are in path length, so the visible arc is
   that fraction of the circumference and the gap is the rest. */
const R = 45.69;
const SWEEP = (228 / 360) * 2 * Math.PI * R;
const GAP = 2 * Math.PI * R - SWEEP;

export function Calculating() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  /* Flow b, an account that took the quiz before: replace its answers, or keep them? */
  const [askReplace, setAskReplace] = useState(false);
  const [replacing, setReplacing] = useState(false);
  /* Needed for two things here, neither of them rendering questions: judging whether
     the stored answers are complete, and naming the version they were given against
     in the POST. A failure to read it surfaces through the same error panel as a
     failed write, because from where the visitor sits it is the same problem. */
  const { quiz, error: definitionError, reload } = useQuizDefinition();
  /* React runs effects twice in development, and this one writes. */
  const started = useRef(false);
  /* The in-flight write, held across those two passes. See the effect below - this
     ref is what stops the pair of guards from cancelling each other. */
  const pending = useRef<Promise<Outcome> | null>(null);
  /* Which write this screen is making, fixed when it starts: the retry repeats it. */
  const mode = useRef<"submit" | "claim">("submit");
  /* Set by "Yes, use my new answers". A replace that then fails is retried AS a
     replace: without this, "Try again" sent the plain claim, the API answered
     QUIZ_ALREADY_TAKEN, and the visitor was asked the same question again (QA F-11). */
  const replaceWanted = useRef(false);
  /* The buttons' writes outlive no page: an answer after the visitor left moves no one. */
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /* The same question for rendering: a definition that won't load stalls a submit but
     not a claim, which never needed it. */
  const claiming = useSyncExternalStore(subscribe, claimingSnapshot, notClaimingOnServer);

  /* Applies an outcome. A `useCallback` rather than inline so the effect below hands
     it to a promise instead of calling setState in its own body - a synchronous
     setState inside an effect is what triggers cascading renders. */
  const apply = useCallback(
    (outcome: Outcome) => {
      if (outcome.ok) {
        return router.push(finishPath());
      }
      if (outcome.reason === "signed-out") {
        return router.replace(mode.current === "claim" ? FLOW_B_PATHS.preview : STEP_PATHS.details);
      }
      if (outcome.reason === "already-taken") {
        return setAskReplace(true);
      }
      /* Can't happen after the email was seen verified, but if it does the only way on
         is the link. */
      if (outcome.reason === "unverified") {
        return router.replace(FLOW_B_PATHS.checkEmail);
      }
      /* The quiz moved between the questions being read and the answers being sent.
         Back to the quiz - and not back to the details form, which is why `QuizFlow`
         takes `signedIn`: the session survives this, so re-answering costs no second
         code. */
      if (outcome.reason === "retake") {
        /* Flow b's claim says why on the quiz (QA F-10); flow a's submit is unchanged. */
        if ("why" in outcome) noteRestart(outcome.why);
        return router.replace(STEP_PATHS["quiz-questions"]);
      }
      /* The API refused an under-18 answer. Not an error to retry - the same
         answers would be refused again - so not the panel below either. The age is
         judged by `/api/quiz`, not here; this only follows its answer. */
      if (outcome.reason === "not-eligible") {
        return leaveForNotEligible("replace");
      }
      setError(outcome.error);
    },
    [router],
  );

  /* The floor overlaps the request rather than being added to it, so a slow write
     costs its own time and nothing more. It exists because the write usually answers
     in well under a second, and a loader that appears and vanishes inside 200ms reads
     as a glitch rather than as progress. */
  const run = useCallback(
    (replace = false): Promise<Outcome> =>
      Promise.all([
        mode.current === "claim" ? claimSavedAnswers(replace) : submitAnswers(),
        new Promise((done) => setTimeout(done, MIN_HOLD_MS)),
      ]).then(([outcome]) => outcome),
    [],
  );

  /**
   * Acts on the write `write` once. Several handlers can be waiting on the same
   * promise - the effect re-attaches one on every pass, and the definition landing
   * after a claim is one more pass - so the first live one to see it takes it (clears
   * `pending`) and the rest find it taken. Before this, a claim that answered before
   * the definition arrived navigated twice (QA F-11).
   */
  const follow = useCallback(
    (write: Promise<Outcome>, isLive: () => boolean) => {
      write.then((outcome) => {
        if (!isLive() || pending.current !== write) return;
        pending.current = null;
        setReplacing(false);
        setAskReplace(false);
        apply(outcome);
      });
    },
    [apply],
  );

  /** Starts a write from a button, superseding any write still waiting to be acted on. */
  const retry = useCallback(
    (replace: boolean) => {
      const write = run(replace);
      pending.current = write;
      follow(write, () => mounted.current);
    },
    [follow, run],
  );

  /**
   * Fires the write once, and applies its outcome to whichever pass is still mounted.
   *
   * The two guards here have to stay separate, and combining them is a deadlock that
   * only shows up in development. React's StrictMode mounts an effect, tears it down,
   * and mounts it again; with `started` guarding the whole body, the second pass
   * returned early - so the request from the first pass resolved into a `live` that
   * its own cleanup had already set false, `apply` was never called, and the loader
   * span forever on a score that had in fact been saved.
   *
   * So `started` guards only the REQUEST, and the promise lives in a ref. Every pass
   * attaches its own handler to that same promise: the first pass's handler is
   * disarmed by its cleanup, the second pass's is live and navigates. One write, one
   * navigation, in development and production alike.
   */
  useEffect(() => {
    let live = true;

    /* Flow b claims, and needs neither the definition nor the answers in this tab: a
       visitor back on another day has neither, and the API has both. */
    /* Back from /score or /your-app: these answers are already on record (or were turned down).
       Nothing to write - back to where they were, replacing this screen (QA F-03). */
    if (!started.current && savedAnswersInPlay() === null && alreadySettled()) {
      started.current = true;
      router.replace(finishPath());
      return;
    }
    if (!started.current && savedAnswersInPlay() !== null) {
      started.current = true;
      mode.current = "claim";
      pending.current = run();
    }

    /* Nothing else happens until the definition lands. It is what the guard below
       judges completeness against and what names the version in the POST, and starting
       without it would bounce a visitor who has answered everything. */
    if (!started.current) {
      if (quiz === null) return;
      started.current = true;

      /* Read the store directly rather than through `useFunnel`: this runs once, and
         the hook's first value is the empty server snapshot, which would read as an
         abandoned quiz and bounce someone who answered everything. */
      if (quizIncomplete(quiz, readFunnel())) {
        router.replace(STEP_PATHS["quiz-questions"]);
        return;
      }

      pending.current = run();
    }

    if (pending.current !== null) follow(pending.current, () => live);

    return () => {
      live = false;
    };
  }, [follow, quiz, router, run]);

  /* A definition that will not load stalls this screen - the write cannot be made
     without a version to pin it to - so it is reported rather than spun on. Reuses the
     panel below by feeding it the same state; `reload` re-fetches the definition and
     the effect then starts the write on its own. */
  const stalled =
    error ?? (quiz === null && !claiming ? definitionError : null);

  if (askReplace) {
    return (
      <div className="flex flex-col items-center text-center">
        <ShieldMark monotone className="w-[37px] text-brand" />
        <h1 className="mt-8 max-w-[420px] text-2xl leading-9 font-bold text-ink">
          You took the quiz before
        </h1>
        <p className="mt-4 max-w-[420px] text-base text-ink-muted">
          Replace your answers with the ones you just gave?
        </p>
        <button
          type="button"
          disabled={replacing}
          aria-busy={replacing}
          onClick={() => {
            setReplacing(true);
            replaceWanted.current = true;
            retry(true);
          }}
          className={`mt-8 flex h-14 w-full max-w-[317px] items-center justify-center rounded-full bg-brand text-lg font-semibold text-ink-inverse transition-colors hover:bg-cta ${
            replacing ? "shimmer" : ""
          }`}
        >
          {replacing ? "Saving…" : "Yes, use my new answers"}
        </button>
        <button
          type="button"
          disabled={replacing}
          onClick={() => {
            keepEarlierAnswers();
            router.push(finishPath());
          }}
          className="mt-5 text-sm font-medium text-brand transition-colors hover:opacity-70 disabled:text-ink-faint"
        >
          No, keep my earlier answers
        </button>
      </div>
    );
  }

  if (stalled !== null) {
    return (
      <div className="flex flex-col items-center text-center">
        <ShieldMark monotone className="w-[37px] text-brand" />
        <h1 className="mt-8 max-w-[420px] text-2xl leading-9 font-bold text-ink">
          We couldn&apos;t finish scoring your quiz
        </h1>
        {/* Says what is safe, because it is the question a stalled screen raises:
            the answers are still in this tab and the number is already verified, so
            retrying costs nothing and needs no new code. */}
        <p className="mt-4 max-w-[420px] text-base text-ink-muted">
          {stalled} Your answers are still here and your number is verified - nothing
          needs re-sending.
        </p>
        <button
          type="button"
          onClick={() => {
            setError(null);
            /* Two different retries behind one button, because the visitor is looking
               at one problem. With no definition there is nothing to write yet, so the
               retry re-fetches it and the effect picks up from there; `started` is
               still false in that case, so it will. */
            if (quiz === null && !claiming) return reload();
            /* The same write that failed - a replace, if that is what they chose. */
            retry(mode.current === "claim" && replaceWanted.current);
          }}
          className="mt-8 flex h-14 w-full max-w-[317px] items-center justify-center rounded-full bg-brand text-lg font-semibold text-ink-inverse transition-colors hover:bg-cta"
        >
          Try again
        </button>
        <Link
          href={STEP_PATHS["quiz-questions"]}
          className="mt-5 text-sm font-medium text-brand transition-colors hover:opacity-70"
        >
          Go back to the quiz
        </Link>
      </div>
    );
  }

  return <CalculatingLoader />;
}

/** The spinning ring around the shield. Flow b's preview waits behind it too. */
export function CalculatingLoader() {
  return (
    <div role="status" className="flex flex-col items-center">
      <div className="relative flex size-24 items-center justify-center">
        <div
          aria-hidden
          className="absolute -inset-1.5 rounded-full bg-brand-bright opacity-[0.072] blur-[40px]"
        />
        <svg
          viewBox="0 0 96 96"
          aria-hidden
          className="absolute inset-0 size-24 animate-spin text-brand [animation-duration:1.4s]"
        >
          <circle
            cx="48"
            cy="48"
            r={R}
            fill="none"
            stroke="currentColor"
            strokeWidth="4.63"
            strokeLinecap="round"
            strokeDasharray={`${SWEEP} ${GAP}`}
            /* Dashes start at 3 o'clock; the design's arc starts at 12. */
            transform="rotate(-90 48 48)"
          />
        </svg>
        <ShieldMark monotone className="relative w-[37px] text-brand" />
      </div>

      <h1 className="mt-8 max-w-[320px] text-center text-2xl leading-9 font-bold tracking-[-0.5px] text-ink">
        Calculating your Likeness Health Score
        {/* Registered mark, set so it hangs off the cap line like the design draws it. */}
        <sup className="align-[6px] text-[0.65em]">®</sup>
      </h1>
    </div>
  );
}
