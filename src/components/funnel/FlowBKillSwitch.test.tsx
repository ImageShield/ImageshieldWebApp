import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeFunnel } from "@/lib/funnel-state";
import type { QuizDefinition } from "@/lib/quiz";
import { writeSaved } from "@/lib/saved-answers";
import { GetTheApp } from "@/components/score/GetTheApp";
import { ScorePreview } from "@/components/score/ScorePreview";
import { CheckEmail } from "./CheckEmail";
import { EmailForm } from "./EmailForm";

/*
 * QA F-01. With the sign-up split switched off, flow b's own screens must not run
 * for anybody - not even a browser that was put in flow b earlier and still holds
 * saved answers, and not one that opens the screen by its URL. Each hands the visitor
 * to flow a's details step and makes no saved-answers call.
 */

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
vi.mock("@/lib/browser-auth", () => ({ startOtp: vi.fn() }));

const QUIZ: QuizDefinition = {
  quiz_version: "test-v1",
  questions: [{ key: "age", prompt: "Age?", options: ["Under 18", "18-24"] }],
};
vi.mock("@/lib/use-quiz-definition", () => ({
  useQuizDefinition: () => ({ quiz: QUIZ, error: null, reload: vi.fn() }),
  invalidateQuizDefinition: vi.fn(),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "");
  /* What a browser assigned to flow b while the switch was on still holds. */
  window.localStorage.setItem("imageshield.flow.v1", "b");
  writeSaved({ code: "rc-1", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "sam@example.com" });
  writeFunnel({ quizVersion: "test-v1", answers: { age: "18-24" } });
  nav.push.mockReset();
  nav.replace.mockReset();
  fetchMock.mockReset().mockResolvedValue(new Response(JSON.stringify({ status: "ready" }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const settle = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 20));
  });

describe("flow b screens with the split switched off", () => {
  it.each([
    ["/email", () => <EmailForm />],
    ["/check-email", () => <CheckEmail />],
    ["/preview", () => <ScorePreview />],
    ["/your-app", () => <GetTheApp />],
  ])("%s sends the visitor to flow a's details step and calls nothing", async (_path, screen) => {
    render(screen());
    await settle();
    expect(nav.replace).toHaveBeenCalledWith("/details");
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes("saved-answers"))).toHaveLength(0);
  });
});
