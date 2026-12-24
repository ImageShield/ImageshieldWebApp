"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { FLOW_B_PATHS, STEP_PATHS } from "@/lib/funnel";
import { readFunnel, writeFunnel } from "@/lib/funnel-state";
import {
  checkSaved,
  dropSaved,
  mailProviderFor,
  noteEmailVerified,
  readSaved,
  resendLink,
  type SavedAnswers,
  type SavedStatus,
} from "@/lib/saved-answers";
import { noteRestart, type RestartReason } from "@/lib/restart-notice";
import { invalidateQuizDefinition } from "@/lib/use-quiz-definition";
import { FlowBOnly } from "./FlowBOnly";

/** How often the link is asked about while the page is visible. */
export const POLL_MS = 3_000;
/** After this long the polling stops and "I've opened the link" takes over. */
export const POLL_FOR_MS = 30 * 60_000;
/** One address gets at most 10 of these emails an hour, the app's included. */
export const RESEND_COOLDOWN_S = 30;

/**
 * "Check your email": waits for the link in the email to be opened.
 *
 * The link opens a page on the API, not here - it can't carry the code back, so only
 * this page can show the score. On a phone the link usually opens in the mail app or
 * another browser, which is why the copy asks the visitor to come back here.
 *
 * It asks every 3 seconds while the page is visible, and at once when it becomes
 * visible again (the visitor coming back from their mail). After 30 minutes it stops
 * asking by itself and offers a button that asks once.
 */
/** The screen, for a browser in flow b only (see `FlowBOnly`). */
export function CheckEmail() {
  return (
    <FlowBOnly>
      <CheckEmailScreen />
    </FlowBOnly>
  );
}

function CheckEmailScreen() {
  const router = useRouter();
  const [saved, setSaved] = useState<SavedAnswers | null>(null);
  const [hasAnswers, setHasAnswers] = useState(true);
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN_S);
  const [resending, setResending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [checking, setChecking] = useState(false);
  /* Set once the screen has moved on, so a check already in flight can't navigate
     a second time. */
  const done = useRef(false);

  /* Back to question 1. `why` is what the quiz will say (QA F-10): null when the
     visitor pressed "Start again" themselves, who need no explaining to. A changed
     quiz is fetched again; gone answers need nothing fetched. */
  const startAgain = useCallback(
    (why: RestartReason | null) => {
      done.current = true;
      dropSaved();
      writeFunnel({ answers: {}, savedDetails: undefined });
      if (why === "updated") invalidateQuizDefinition();
      if (why !== null) noteRestart(why);
      router.replace(STEP_PATHS["quiz-questions"]);
    },
    [router],
  );

  const settle = useCallback(
    (status: SavedStatus | "sent", current: SavedAnswers) => {
      if (done.current) return;
      if (status === "ready") {
        done.current = true;
        noteEmailVerified(current);
        router.replace(FLOW_B_PATHS.preview);
        return;
      }
      if (status === "retake") return startAgain("updated");
      if (status === "gone") return startAgain("expired");
    },
    [router, startAgain],
  );

  /* False once the page has gone, so an answer that arrives later moves nobody
     anywhere - "Change email" may have taken the visitor to /email meanwhile. */
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const check = useCallback(async () => {
    const current = readSaved();
    if (current === null) return startAgain("expired");
    const result = await checkSaved(current.code);
    if (!mounted.current) return;
    /* A failure to ask is not an answer: keep waiting, the next tick asks again. */
    if (result.ok) settle(result.status, current);
  }, [settle, startAgain]);

  /* Reads the code once on mount. No code means nothing was saved in this browser (or
     it expired), so there is nothing to wait for: back to the email step, which sends
     an incomplete quiz on to the questions. */
  useEffect(() => {
    let live = true;
    Promise.resolve().then(() => {
      if (!live) return;
      const current = readSaved();
      if (current === null) {
        done.current = true;
        router.replace(FLOW_B_PATHS.email);
        return;
      }
      setSaved(current);
      setHasAnswers(Object.keys(readFunnel().answers).length > 0);
    });
    return () => {
      live = false;
    };
  }, [router]);

  /* The polling (QA F-05). One request at a time: a timer or a return to the page
     that comes while a check is on the wire waits for it, and that check schedules
     the next. Runs only while the page is visible - hiding it cancels the check
     already scheduled - and a return to the page asks at once. Stops for good after
     POLL_FOR_MS, and nothing outlives the page. */
  useEffect(() => {
    if (saved === null || timedOut) return;
    const startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let inFlight = false;
    let live = true;

    const stopTimer = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    };

    const schedule = () => {
      stopTimer();
      if (!live || done.current) return;
      if (Date.now() - startedAt >= POLL_FOR_MS) {
        setTimedOut(true);
        return;
      }
      if (document.visibilityState !== "visible") return;
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, POLL_MS);
    };

    const run = async () => {
      if (!live || inFlight) return;
      inFlight = true;
      try {
        await check();
      } finally {
        inFlight = false;
      }
      schedule();
    };

    const onVisibility = () => {
      if (!live) return;
      if (document.visibilityState !== "visible") return stopTimer();
      if (inFlight) return;
      stopTimer();
      void run();
    };

    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      live = false;
      stopTimer();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [saved, timedOut, check]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function resend() {
    const current = readSaved();
    if (current === null) return startAgain("expired");
    if (cooldown > 0 || resending) return;
    setResending(true);
    setError(null);
    setNotice(null);
    try {
      const result = await resendLink(current.code);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (result.status === "sent") {
        setNotice("We've sent it again.");
        setCooldown(RESEND_COOLDOWN_S);
        return;
      }
      settle(result.status, current);
    } finally {
      setResending(false);
    }
  }

  async function checkOnce() {
    setChecking(true);
    setError(null);
    try {
      const current = readSaved();
      if (current === null) return startAgain("expired");
      const result = await checkSaved(current.code);
      if (!mounted.current) return;
      if (!result.ok) {
        setError("We couldn't check just now. Try again in a moment.");
        return;
      }
      if (result.status === "unverified") {
        setNotice("We haven't seen the link opened yet. Open it, then come back here.");
        return;
      }
      settle(result.status, current);
    } finally {
      setChecking(false);
    }
  }

  const email = saved?.email ?? "";
  const provider = email ? mailProviderFor(email) : null;

  /* Flow a's two button looks: the purple pill for the action, the white one (Back,
     elsewhere) for the alternative. After the 30 minutes, checking is the action. */
  const PRIMARY =
    "flex h-14 w-full items-center justify-center rounded-full bg-brand text-base font-semibold text-ink-inverse transition-colors hover:bg-cta sm:w-[317px]";
  const SECONDARY =
    "flex h-14 w-full items-center justify-center rounded-full bg-canvas text-base font-semibold text-brand-ink transition-colors hover:bg-surface sm:w-[317px]";

  return (
    <div className="mt-7">
      {/* The address, laid out as the code screen lays out the number ("Sent to …
          Use a different number"): a mistyped address is otherwise invisible, and the
          way to fix it sits right beside it. "Change email" saves the answers again
          under the new address, so it needs them - they are in this tab's
          sessionStorage until the claim. A closed tab has lost them, and then the only
          way on is the quiz. */}
      <p className="text-[14px] leading-[21px] text-black/45">
        We&apos;ve sent a link to{" "}
        {email ? (
          <span className="font-semibold wrap-anywhere text-ink">{email}</span>
        ) : (
          "your email"
        )}
        . Open it to see your score.{" "}
        {hasAnswers ? (
          <Link
            href={FLOW_B_PATHS.email}
            className="font-medium text-brand transition-colors hover:opacity-70"
          >
            Change email
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => startAgain(null)}
            className="font-medium text-brand transition-colors hover:opacity-70"
          >
            Start again
          </button>
        )}
      </p>

      {/* What to do, in order. A white card with the fields' soft border, so it reads
          as part of the same form family as the email step before it. The subject
          and the button are the email's own words (contract §1), so the visitor can
          spot them. */}
      <ol className="mt-6 flex flex-col gap-4 rounded-2xl border border-line-soft bg-canvas px-5 py-5 sm:px-6">
        <Step n={1}>
          <span>Open the email from ImageShield in your inbox.</span>{" "}
          <span className="text-black/45">
            It&apos;s called &ldquo;Verify your email address for ImageShield&rdquo;.
          </span>
        </Step>
        <Step n={2}>
          <span>Select &ldquo;Verify my email address&rdquo; in the email.</span>
        </Step>
        <Step n={3}>
          <span>Keep this page open. After you open the link, come back here.</span>
        </Step>
      </ol>
      <p className="mt-3 text-[14px] leading-[21px] text-black/45">
        Can&apos;t find it? Check your spam or junk folder, or send it again below.
      </p>

      {/* The webmail for the address, in a new tab so this page keeps waiting
          (contract §2). Other addresses get the steps above and no button: no web link
          opens "whatever mail app this person uses". */}
      {provider ? (
        <div className="mt-8">
          <a
            href={provider.href}
            target="_blank"
            rel="noopener noreferrer"
            aria-describedby="check-email-new-tab"
            className={timedOut ? SECONDARY : PRIMARY}
          >
            {provider.label}
          </a>
          <span id="check-email-new-tab" className="sr-only">
            Opens in a new tab
          </span>
        </div>
      ) : null}

      <div aria-live="polite" className="mt-6 min-h-6 text-sm">
        {error ? (
          <p role="alert" className="text-danger">
            {error}
          </p>
        ) : notice ? (
          <p className="text-ink-muted">{notice}</p>
        ) : !timedOut ? (
          <p className="flex items-center gap-2 text-ink-muted">
            <span
              aria-hidden
              className="size-2 shrink-0 rounded-full bg-brand motion-safe:animate-pulse"
            />
            Waiting for you to open the link…
          </p>
        ) : (
          <p className="text-ink-muted">
            We&apos;ve stopped checking by ourselves. Opened the link? Let us know.
          </p>
        )}
      </div>

      {timedOut ? (
        <button
          type="button"
          onClick={checkOnce}
          disabled={checking}
          aria-busy={checking}
          className={`mt-4 ${PRIMARY} ${checking ? "shimmer" : ""}`}
        >
          {checking ? "Checking…" : "I've opened the link"}
        </button>
      ) : null}

      {/* As the code screen's "Resend code": a text button under the status line,
          counting down while it is held. */}
      <button
        type="button"
        onClick={resend}
        disabled={cooldown > 0 || resending || saved === null}
        aria-busy={resending}
        className="mt-4 text-sm font-medium text-brand transition-colors disabled:text-ink-faint"
      >
        {resending
          ? "Sending…"
          : cooldown > 0
            ? `Send it again in ${cooldown}s`
            : "Send it again"}
      </button>
    </div>
  );
}

/** One numbered step: the number in a soft brand disc, the words beside it. */
function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-3">
      <span
        aria-hidden
        className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand/10 text-[14px] font-semibold text-brand"
      >
        {n}
      </span>
      <p className="pt-[3px] text-[14px] leading-[21px] text-ink">{children}</p>
    </li>
  );
}
