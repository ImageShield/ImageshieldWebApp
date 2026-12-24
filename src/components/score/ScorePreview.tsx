"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { PhoneStepForm } from "@/components/funnel/PhoneStepForm";
import { SiteHeader } from "@/components/landing/SiteHeader";
import { ShieldMark } from "@/components/ShieldMark";
import { FLOW_B_PATHS, STEP_PATHS } from "@/lib/funnel";
import { writeFunnel } from "@/lib/funnel-state";
import {
  dropSaved,
  fetchPreview,
  noteEmailVerified,
  notePreviewShown,
  readSaved,
} from "@/lib/saved-answers";
import { bandLabel, riskLevelOf, type RiskLevel, type Score } from "@/lib/score";
import { noteRestart, type RestartReason } from "@/lib/restart-notice";
import { invalidateQuizDefinition } from "@/lib/use-quiz-definition";
import { handoffFor } from "@/lib/handoff";
import { DownloadPrompt } from "./DownloadPrompt";
import { ScoreGauge } from "./ScoreGauge";
import { WARM_CARD } from "./ScoreResult";
import { ScoreScale } from "./ScoreScale";
import { FlowBOnly } from "@/components/funnel/FlowBOnly";

const RISK_WORD: Record<RiskLevel, string> = {
  high: "text-risk-high",
  moderate: "text-risk-moderate",
  low: "text-risk-low",
};

/** What the code opens, said under the phone step's reason for asking. */
export const UNLOCKS = [
  "The risk factors that shaped your score",
  "Recommendations to keep your likeness safe",
  "Your score, ready in the ImageShield app",
] as const;

type State =
  | { kind: "loading" }
  | { kind: "failed" }
  /* `code` is held for the once-per-code preview event, never rendered. */
  | { kind: "ready"; score: Score; firstName: string; code: string };

/**
 * Flow b's score, before sign-up: the number and its band, and under it the shape of
 * the report the phone number unlocks - with why the number is asked for (it carries
 * the score to the app, which signs in with it) and what it opens - and, under that,
 * the app itself, as on the full report.
 *
 * What sits under the score is placeholder shapes, not the real words under a blur.
 * The words are in the response (anyone with developer tools can read them, which is
 * fine - they are the visitor's own), but a CSS blur comes off in the browser, and
 * rendering them would make the nudge look like a lock it isn't. So none of the factor
 * or recommendation text is put on the page before the code.
 *
 * Asks `POST /v1/quiz/saved-answers/score` on every visit - the API stores the preview
 * nowhere, so a return visit gets the same number again.
 */
/** The screen, for a browser in flow b only (see `FlowBOnly`). */
export function ScorePreview() {
  return (
    <FlowBOnly>
      <ScorePreviewScreen />
    </FlowBOnly>
  );
}

function ScorePreviewScreen() {
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);

  /* Back to question 1, and the quiz says why (QA F-10): a changed quiz is fetched
     again; gone answers need nothing fetched. */
  const startAgain = useCallback(
    (why: RestartReason) => {
      dropSaved();
      writeFunnel({ answers: {}, savedDetails: undefined });
      if (why === "updated") invalidateQuizDefinition();
      noteRestart(why);
      router.replace(STEP_PATHS["quiz-questions"]);
    },
    [router],
  );

  useEffect(() => {
    let live = true;
    const saved = readSaved();
    if (saved === null) {
      router.replace(FLOW_B_PATHS.email);
      return;
    }
    fetchPreview(saved.code).then((result) => {
      if (!live) return;
      if (result.ok) {
        if (result.envelope.score === null) {
          setState({ kind: "failed" });
          return;
        }
        /* Seeing a score means the email is verified - the first screen to know it
           may be this one (a return visit straight here). */
        noteEmailVerified(saved);
        setState({
          kind: "ready",
          score: result.envelope.score,
          firstName: saved.firstName,
          code: saved.code,
        });
        return;
      }
      if (result.reason === "unverified") return router.replace(FLOW_B_PATHS.checkEmail);
      if (result.reason === "retake") return startAgain("updated");
      if (result.reason === "gone") return startAgain("expired");
      setState({ kind: "failed" });
    });
    return () => {
      live = false;
    };
  }, [router, startAgain, attempt]);

  /* Once per code, not per tab: the preview opened again in another tab is the same
     step (QA F-14). */
  const shownFor = state.kind === "ready" ? state.code : null;
  useEffect(() => {
    if (shownFor !== null) notePreviewShown(shownFor);
  }, [shownFor]);

  if (state.kind !== "ready") {
    return (
      <main className="relative flex min-h-[100dvh] flex-col items-center justify-center bg-canvas-tint px-5 text-center">
        <SiteHeader />
        <ShieldMark monotone className="w-[37px] text-brand" />
        {state.kind === "failed" ? (
          <>
            <h1 className="mt-8 max-w-[420px] text-2xl leading-9 font-bold text-ink">
              We couldn&apos;t load your score just now
            </h1>
            <p className="mt-4 max-w-[420px] text-base text-ink-muted">
              Your answers are saved. Try again in a moment.
            </p>
            <button
              type="button"
              onClick={() => {
                setState({ kind: "loading" });
                setAttempt((n) => n + 1);
              }}
              className="mt-8 flex h-14 w-full max-w-[317px] items-center justify-center rounded-full bg-brand text-lg font-semibold text-ink-inverse transition-colors hover:bg-cta"
            >
              Try again
            </button>
          </>
        ) : (
          <h1 role="status" className="mt-8 max-w-[320px] text-2xl leading-9 font-bold text-ink">
            Loading your Likeness Health Score
            <sup className="align-[6px] text-[0.65em]">®</sup>
          </h1>
        )}
      </main>
    );
  }

  const { score, firstName } = state;
  const level = riskLevelOf(score);
  const label = bandLabel(score);
  const name = firstName.trim() || "There";

  return (
    <main className="relative min-h-[100dvh] bg-canvas font-sans">
      <SiteHeader />

      <div className="mx-auto w-full max-w-[958px] px-5 pt-[65px] pb-24 sm:px-6">
        <p className="mt-[29px] text-center text-[16px] leading-[40px] font-bold text-ink-report sm:mt-12 sm:text-left sm:text-2xl sm:tracking-[-1px] lg:mt-[79px]">
          Your Likeness Health Score
          <sup className="align-[4px] text-[0.42em] lg:align-[6px]">®</sup>
        </p>

        <section className="mt-[15px] flex flex-col sm:mt-10 lg:mt-[37px] lg:grid lg:grid-cols-[1fr_333px] lg:items-start lg:gap-x-10">
          <h1 className="order-1 text-center text-[28px] leading-[1.2] font-bold tracking-[-0.5px] text-ink-report sm:text-left sm:text-[32px] sm:leading-[1.5] lg:col-start-1 lg:row-start-1 lg:max-w-[440px] lg:pt-2 lg:text-[40px] lg:leading-[60px]">
            {name}, your risk of likeness abuse is{" "}
            <span className={`font-extrabold ${RISK_WORD[level]}`}>
              {label}
              {level === "high" ? "!" : "."}
            </span>
          </h1>

          <div className="order-2 mx-auto mt-9 w-full max-w-[333px] lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-0">
            <div className="relative mx-auto w-[191px]">
              <ScoreGauge score={score.live} level={level} band={score.band} />
            </div>
            <div className="mt-5 sm:mt-8">
              <ScoreScale />
            </div>
          </div>

          <p className="order-3 mt-[41px] text-center text-[14px] leading-[1.5] text-ink-report sm:text-left sm:text-[15px] lg:col-start-1 lg:row-start-2 lg:mt-5 lg:max-w-[520px]">
            A Likeness Health Score of{" "}
            <strong className="font-normal sm:font-bold">{score.live}</strong> indicates
            that you are at a {label} risk for likeness theft and misuse online.
          </p>
        </section>

        {/* What the code unlocks, drawn as shapes: two cards of rows, the way the
            full report lays out its risk factors and recommendations. Static, not
            the loading shimmer - nothing is loading here. */}
        <section
          aria-labelledby="unlock-heading"
          className="relative mt-10 overflow-hidden rounded-3xl lg:mt-[62px]"
        >
          {/* Behind the card, filling whatever height the card takes: on a phone the
              form runs longer than two cards of rows would, and with the reason and
              the list above the form, a desktop's card now outruns three. The stack
              fades out at the bottom, so wherever the section ends, no sliver of a
              card is left showing at its edge. */}
          <div aria-hidden className="absolute inset-0 flex flex-col gap-6 blur-[2px] select-none [mask-image:linear-gradient(to_bottom,black_70%,transparent)]">
            {[0, 1, 2, 3].map((card) => (
              <div key={card} className="shrink-0 rounded-3xl bg-surface px-5 py-6 sm:px-8 sm:py-8">
                <span className="block h-6 w-[60%] rounded-md bg-line-soft" />
                {[0, 1, 2].map((row) => (
                  <div key={row} className="mt-6 flex items-start gap-4">
                    <span className="block size-10 shrink-0 rounded-full bg-line-soft" />
                    <div className="flex flex-1 flex-col gap-2">
                      <span className="block h-4 w-[40%] rounded bg-line-soft" />
                      <span className="block h-3 w-full rounded bg-line-soft/70" />
                      <span className="block h-3 w-[80%] rounded bg-line-soft/70" />
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>

          {/* 64px under the card, not 48: its shadow reaches 60px down, and the
              section clips it - short of that it stopped in a hard line. */}
          <div className="relative mx-auto mt-8 mb-16 w-[calc(100%-24px)] max-w-[560px] rounded-3xl bg-canvas px-5 py-7 shadow-[0_12px_48px_rgba(56,14,153,0.16)] sm:mt-12 sm:px-8">
            <h2 id="unlock-heading" className="text-[22px] leading-8 font-bold text-ink">
              Enter your mobile number
            </h2>
            <p className="mt-2 text-[14px] leading-[21px] text-black/55">
              To transfer your score and personalized recommendations from this website to
              the ImageShield app, we need your mobile number. We&apos;ll use it to sign
              you in to the app.
            </p>
            <p id="unlock-list-heading" className="mt-5 text-[14px] leading-[21px] font-semibold text-ink">
              After you confirm your number with the code we text you:
            </p>
            <ul aria-labelledby="unlock-list-heading" className="mt-3 flex flex-col gap-2">
              {UNLOCKS.map((item) => (
                <li key={item} className="flex items-start gap-3 text-[14px] leading-[21px] text-ink">
                  <span
                    aria-hidden
                    className="mt-[2px] flex size-[17px] shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand"
                  >
                    <svg viewBox="0 0 12 12" className="size-[9px]" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M2.5 6.5 5 9l4.5-6" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </span>
                  {item}
                </li>
              ))}
            </ul>
            <PhoneStepForm />
          </div>
        </section>

        {/* The other way on: the app, drawn as the full report draws it. The answers
            reach an account only through the code above, so the copy says to enter the
            number first - an app opened without it starts with no score (D-17). */}
        <section aria-labelledby="app-heading" className={`mt-8 lg:mt-10 ${WARM_CARD}`}>
          <DownloadPrompt handoff={handoffFor()} className="sm:gap-10">
            <div className="sm:max-w-[470px]">
              <h2
                id="app-heading"
                className="text-[17px] leading-[22px] font-semibold text-ink-deep sm:text-2xl sm:leading-9 sm:tracking-[-0.04em]"
              >
                Get the ImageShield app
              </h2>
              <p className="mt-2 text-[14px] leading-[21px] text-ink-deep/80 sm:text-[15px]">
                Sign in with your mobile number to see your score and{" "}
                <em className="font-semibold">personalized</em> recommendations. Enter
                your number above first, so your score is waiting for you in the app.
              </p>
            </div>
          </DownloadPrompt>
        </section>
      </div>
    </main>
  );
}
