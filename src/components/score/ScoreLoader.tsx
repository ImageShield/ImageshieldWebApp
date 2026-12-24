"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { SiteHeader } from "@/components/landing/SiteHeader";
import { ShieldMark } from "@/components/ShieldMark";
import { trackScoreShown } from "@/lib/analytics";
import { STEP_PATHS } from "@/lib/funnel";
import { loadScore, type ScoreLoad } from "@/lib/browser-score";
import { consumeEmailNotice } from "@/lib/saved-answers";
import { ResumeSave } from "./ResumeSave";
import { ScoreResult } from "./ScoreResult";
import { SessionRefresh } from "./SessionRefresh";

function Centred({ children }: { children: React.ReactNode }) {
  return (
    <main className="relative flex min-h-[100dvh] flex-col items-center justify-center bg-canvas-tint px-5 text-center">
      <SiteHeader />
      {children}
    </main>
  );
}

export function ScoreLoader() {
  const router = useRouter();
  const [loaded, setLoaded] = useState<ScoreLoad | null>(null);
  /* Flow b's claim may have something to say about the email it tried to add. Taken
     with the score, once: a reload of this screen doesn't repeat it. */
  const [notice, setNotice] = useState<string | null>(null);
  /* Consumed once and held: React runs this effect twice in development, and the
     second pass would otherwise find nothing left. */
  const emailNotice = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    let live = true;
    emailNotice.current ??= consumeEmailNotice();
    const said = emailNotice.current;
    loadScore().then((result) => {
      if (!live) return;
      if (result.ok === false && result.reason === "signed-out") {
        router.replace(STEP_PATHS.details);
        return;
      }
      if (result.ok === false && result.reason === "outdated") {
        router.replace(STEP_PATHS["quiz-questions"]);
        return;
      }
      setLoaded(result);
      if (said !== null) setNotice(said);
    });
    return () => {
      live = false;
    };
  }, [router]);

  /* After the commit that put the score on screen - the Lead conversion. Pending,
     unavailable and redirected loads never get here. */
  const shown = loaded?.ok === true;
  useEffect(() => {
    if (shown) trackScoreShown();
  }, [shown]);

  if (loaded === null) {
    return (
      <Centred>
        <ShieldMark monotone className="w-[37px] text-brand" />
        <h1 className="mt-8 max-w-[320px] text-2xl leading-9 font-bold text-ink">
          Loading your Likeness Health Score
          <sup className="align-[6px] text-[0.65em]">®</sup>
        </h1>
      </Centred>
    );
  }

  if (!loaded.ok) {
    switch (loaded.reason) {
      case "stale":
        return (
          <Centred>
            <SessionRefresh />
          </Centred>
        );

      case "missing":
        return (
          <Centred>
            <ResumeSave />
          </Centred>
        );

      case "pending":
        return (
          <Centred>
            <h1 className="max-w-[420px] text-2xl leading-9 font-bold text-ink">
              Your score is being worked out
            </h1>
            <p className="mt-4 max-w-[420px] text-base text-ink-muted">
              We&apos;ve saved your answers. Your Likeness Health Score
              <sup className="align-[6px] text-[0.65em]">®</sup> will be ready
              shortly.
            </p>
            <Link
              href={STEP_PATHS.score}
              className="mt-8 flex h-14 w-full max-w-[317px] items-center justify-center rounded-full bg-brand text-lg font-semibold text-ink-inverse transition-colors hover:bg-cta"
            >
              Check again
            </Link>
          </Centred>
        );

      case "unavailable":
        return (
          <Centred>
            <h1 className="max-w-[420px] text-2xl leading-9 font-bold text-ink">
              We couldn&apos;t load your score just now
            </h1>
            <p className="mt-4 max-w-[420px] text-base text-ink-muted">
              It&apos;s saved against your account - this is on us. Try again in a
              moment.
            </p>
            <Link
              href={STEP_PATHS.score}
              className="mt-8 flex h-14 w-full max-w-[317px] items-center justify-center rounded-full bg-brand text-lg font-semibold text-ink-inverse transition-colors hover:bg-cta"
            >
              Try again
            </Link>
          </Centred>
        );

      default:
        return null;
    }
  }

  return <ScoreResult record={loaded.record} handoff={loaded.handoff} notice={notice} />;
}
