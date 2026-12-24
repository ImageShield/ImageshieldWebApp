import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CheckEmail } from "@/components/funnel/CheckEmail";
import { EmailForm } from "@/components/funnel/EmailForm";
import { ScorePreview } from "@/components/score/ScorePreview";
import { writeFunnel } from "@/lib/funnel-state";
import type { QuizDefinition } from "@/lib/quiz";
import { writeSaved } from "@/lib/saved-answers";
import { Calculating } from "./Calculating";
import { QuizFlow } from "./QuizFlow";

/*
 * QA F-10. When flow b sends a visitor back to question 1 because the quiz changed
 * (QUIZ_VERSION_INACTIVE) or their saved answers are gone, the quiz says why - once.
 * When they chose "Start again" themselves, or in flow a, it says nothing new.
 *
 * Each test drives the screen that sends them back, then renders the quiz they land on.
 */

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => nav,
  useSearchParams: () => new URLSearchParams(""),
}));

const QUIZ: QuizDefinition = {
  quiz_version: "test-v1",
  questions: [
    { key: "age", prompt: "What is your age?", options: ["Under 18", "18-24"] },
    { key: "gender", prompt: "What is your gender?", options: ["Female", "Male"] },
  ],
};
vi.mock("@/lib/use-quiz-definition", () => ({
  useQuizDefinition: () => ({ status: "ready", quiz: QUIZ, error: null, reload: vi.fn() }),
  invalidateQuizDefinition: vi.fn(),
}));
vi.mock("@/lib/browser-session", () => ({
  hasSession: vi.fn(() => true),
  isAccessExpired: vi.fn(() => false),
  accessToken: vi.fn(() => "test-token"),
  refreshToken: vi.fn(() => "test-refresh"),
  adoptTokens: vi.fn(),
  clearSession: vi.fn(),
}));
vi.mock("@/lib/browser-auth", () => ({ startOtp: vi.fn() }));

const fetchMock = vi.fn();
type Reply = { status: number; body: unknown };
function routes(table: Record<string, Reply>) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${new URL(url).pathname}`;
    const reply = table[key];
    if (!reply) throw new Error(`unexpected ${key}`);
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  });
}

const UPDATED = /quiz has been updated/i;
const EXPIRED = /saved answers are no longer available/i;
const settled = { timeout: 3000 };

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
  window.localStorage.setItem("imageshield.flow.v1", "b");
  writeFunnel({ quizVersion: "test-v1", answers: { age: "18-24", gender: "Female" }, scoredAnswers: undefined });
  writeSaved({ code: "rc-1", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "sam@example.com" });
  nav.push.mockReset();
  nav.replace.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/* jsdom reports the page as not visible, and "Check your email" only asks while it is. */
Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });

/** Brings the visitor back to "Check your email", which asks about the link at once. */
async function returnToCheckEmail() {
  await screen.findByText(/sam@example\.com/);
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((done) => setTimeout(done, 20));
  });
}

/** Renders the quiz the visitor was sent to, as a fresh screen. */
function landOnQuiz() {
  cleanup();
  render(<QuizFlow />);
}

describe("flow b sends the visitor back to the quiz with a reason (QA F-10)", () => {
  it("/email: the quiz changed while they typed", async () => {
    routes({ "POST /v1/quiz/saved-answers": { status: 400, body: { error: "QUIZ_VERSION_INACTIVE", message: "x" } } });
    render(<EmailForm />);
    fireEvent.change(screen.getByLabelText("First name"), { target: { value: "Sam" } });
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "sam@example.com" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /18 years old/ }));
    fireEvent.click(screen.getByRole("button", { name: "See my score" }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/quiz/questions"));
    landOnQuiz();
    expect(await screen.findByText(UPDATED)).toBeTruthy();
  });

  it("/check-email: the saved answers are gone", async () => {
    routes({ "POST /v1/quiz/saved-answers/check": { status: 200, body: { status: "gone" } } });
    render(<CheckEmail />);
    await returnToCheckEmail();
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/quiz/questions"));
    landOnQuiz();
    expect(await screen.findByText(EXPIRED)).toBeTruthy();
  });

  it("/preview: the quiz changed since they saved", async () => {
    routes({ "POST /v1/quiz/saved-answers/score": { status: 409, body: { error: "QUIZ_VERSION_INACTIVE", message: "x" } } });
    render(<ScorePreview />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/quiz/questions"), settled);
    landOnQuiz();
    expect(await screen.findByText(UPDATED)).toBeTruthy();
  });

  it("/calculating: the claim finds the quiz changed", async () => {
    routes({ "POST /v1/quiz/saved-answers/claim": { status: 409, body: { error: "QUIZ_VERSION_INACTIVE", message: "x" } } });
    render(<Calculating />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/quiz/questions"), settled);
    landOnQuiz();
    expect(await screen.findByText(UPDATED)).toBeTruthy();
  });

  it("/calculating: the claim finds the answers gone and no score on record", async () => {
    routes({
      "POST /v1/quiz/saved-answers/claim": { status: 404, body: { error: "SAVED_ANSWERS_NOT_FOUND", message: "x" } },
      "GET /v1/me/score": { status: 404, body: { error: "NO_QUIZ_RESPONSE", message: "x" } },
    });
    render(<Calculating />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/quiz/questions"), settled);
    landOnQuiz();
    expect(await screen.findByText(EXPIRED)).toBeTruthy();
  });

  it("says it once: the next visit to the quiz is plain", async () => {
    routes({ "POST /v1/quiz/saved-answers/check": { status: 200, body: { status: "gone" } } });
    render(<CheckEmail />);
    await returnToCheckEmail();
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/quiz/questions"));
    landOnQuiz();
    await screen.findByText(EXPIRED);
    landOnQuiz();
    await screen.findByText("What is your age?");
    expect(screen.queryByText(EXPIRED)).toBeNull();
  });
});

describe("no reason shown when none applies", () => {
  it("the visitor pressed 'Start again' on Check your email", async () => {
    routes({ "POST /v1/quiz/saved-answers/check": { status: 200, body: { status: "unverified" } } });
    writeFunnel({ answers: {} });
    render(<CheckEmail />);
    fireEvent.click(await screen.findByRole("button", { name: "Start again" }));
    landOnQuiz();
    await screen.findByText("What is your age?");
    expect(screen.queryByText(UPDATED)).toBeNull();
    expect(screen.queryByText(EXPIRED)).toBeNull();
  });

  it("flow a: a stale quiz on /calculating goes back without a flow b notice", async () => {
    window.localStorage.setItem("imageshield.flow.v1", "a");
    window.localStorage.removeItem("imageshield.saved-answers.v1");
    routes({
      "GET /v1/quiz": {
        status: 200,
        body: {
          quiz_version: "test-v2",
          questions: [QUIZ.questions[0], { key: "gender", prompt: "Gender?", options: ["Woman", "Man"] }],
        },
      },
    });
    render(<Calculating />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/quiz/questions"), settled);
    landOnQuiz();
    await screen.findByText("What is your age?");
    expect(screen.queryByText(UPDATED)).toBeNull();
    expect(screen.queryByText(EXPIRED)).toBeNull();
  });
});
