// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * "Likeness Health Score" and "Likeness Health Quiz" used to carry a service mark
 * (a raised "SM", or "℠") in a handful of places. Those places now carry the
 * registered mark (®) instead - and ONLY those places: the rule is "replace the SM
 * with ®", not "put a ® after every use of the name".
 *
 * This reads the source rather than rendering every screen, because most of these
 * names live on screens that need a session, a score or a network to draw. It strips
 * comments first, so prose that merely talks about the name does not count.
 */

const SRC = join(__dirname, "..");
const NAME = /Likeness Health (Score|Quiz)/g;
/* A ® straight after the name: plain, or in a raised <sup> / styled <span> (the poster). */
const REGISTERED = /^(®|\s*<(sup|span)[^>]*>\s*®\s*<\/\2>)/;
const SERVICE_MARK = /^(℠|™|\s*<(sup|span)[^>]*>\s*(SM|℠|™)\s*<\/\2>)/;

/** Every place a name carries the ®, with how many times. This list is the whole set. */
const MARKED_PLACES: Record<string, number> = {
  "app/details/page.tsx": 1,
  "app/email/page.tsx": 1, // flow b's details title, as /details carries it
  "app/check-email/page.tsx": 1, // flow b: the subtitle, as 0b1a2e6 set it
  "components/score/ScorePreview.tsx": 2, // flow b: the label over the score + its loader
  "app/api/share/score-card/route.tsx": 2, // card title + the headline drawn by `Marked`
  "components/quiz/Calculating.tsx": 1,
  "components/score/ResumeSave.tsx": 1,
  "components/score/SessionRefresh.tsx": 1,
  "components/score/ScoreLoader.tsx": 2,
  "components/score/ScoreResult.tsx": 1, // the caption over the gauge
  "components/landing/ScoreBanner.tsx": 1,
  "lib/score-share.ts": 2, // the pitch line and the caption
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [path] : [];
  });
}

const withoutComments = (code: string) =>
  code
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");

/** Each use of either name, with the text that follows it. */
function uses() {
  return sourceFiles(SRC).flatMap((file) => {
    const code = withoutComments(readFileSync(file, "utf8"));
    return [...code.matchAll(NAME)].map((match) => ({
      file: relative(SRC, file),
      name: match[0],
      after: code.slice(match.index + match[0].length, match.index + match[0].length + 300),
    }));
  });
}

describe("Likeness Health Score and Likeness Health Quiz branding", () => {
  it("no longer uses a service mark (℠, SM) or ™ on either name", () => {
    const stale = uses().filter((u) => SERVICE_MARK.test(u.after));
    expect(stale.map((u) => `${u.file}: ${u.name}${u.after.slice(0, 30)}`)).toEqual([]);
  });

  it("carries the ® exactly where the service mark used to be, and nowhere else", () => {
    const counts: Record<string, number> = {};
    for (const u of uses()) {
      if (REGISTERED.test(u.after)) counts[u.file] = (counts[u.file] ?? 0) + 1;
    }
    expect(counts).toEqual(MARKED_PLACES);
  });

  it("does not double the mark", () => {
    for (const u of uses()) {
      expect(u.after, u.file).not.toMatch(/^®\s*(<(sup|span)[^>]*>)?\s*®/);
    }
  });
});
