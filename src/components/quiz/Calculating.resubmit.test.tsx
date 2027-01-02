import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuizDefinition } from "@/lib/quiz";

/*
 * QA F-03 / P-01. Back from /score lands on /calculating again. The answers that were
 * just scored (or claimed, or set aside with "keep my earlier answers") must not be
 * posted a second time: in flow b that silently replaced the answers the visitor had
 * chosen to keep. Answers the visitor actually changed are still posted - flow a lets
 * a visitor go back and correct one.
 */

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));

const QUIZ: QuizDefinition = {
  quiz_version: "test-v1",
  questions: [
    { key: "age", prompt: "What is your age?", options: ["Under 18", "18-24"] },
    { key: "gender", prompt: "What is your gender?", options: ["Female", "Male"] },
  ],
};
vi.mock("@/lib/use-quiz-definition", () => ({
  useQuizDefinition: () => ({ quiz: QUIZ, error: null, reload: vi.fn() }),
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

const fetchMock = vi.fn();
let claimReplies: Array<{ status: number; body: unknown }> = [];

function routes() {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "POST" && url.endsWith("/v1/quiz/saved-answers/claim")) {
      const reply = claimReplies.shift() ?? { status: 404, body: { error: "SAVED_ANSWERS_NOT_FOUND", message: "x" } };
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    }
    if (method === "GET" && url.endsWith("/v1/quiz")) {
      return new Response(JSON.stringify(QUIZ), { status: 200 });
    }
    if (method === "POST" && url.endsWith("/v1/quiz/responses")) {
      return new Response(JSON.stringify({ response_id: "r", score: null, scope_note: "n" }), { status: 201 });
    }
    if (method === "GET" && url.endsWith("/v1/me/score")) {
      return new Response(JSON.stringify({ score: null, scope_note: "n" }), { status: 200 });
    }
    throw new Error(`unexpected ${method} ${url}`);
  });
}

const posts = () =>
  fetchMock.mock.calls.filter(
    ([url, init]) => String(url).endsWith("/v1/quiz/responses") && init?.method === "POST",
  );

/** A fresh module graph per test, so the funnel's in-memory cache starts empty too. */
async function load() {
  vi.resetModules();
  const { Calculating } = await import("./Calculating");
  const funnel = await import("@/lib/funnel-state");
  const saved = await import("@/lib/saved-answers");
  return { Calculating, ...funnel, ...saved };
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
  claimReplies = [];
  nav.push.mockReset();
  nav.replace.mockReset();
  fetchMock.mockReset();
  routes();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const settled = { timeout: 3000 };

describe("Calculating reached again after the score (Back from /score)", () => {
  it("flow a: does not post the same answers twice, and goes back to the score", async () => {
    window.localStorage.setItem("imageshield.flow.v1", "a");
    const { Calculating, writeFunnel } = await load();
    writeFunnel({ quizVersion: "test-v1", answers: { age: "18-24", gender: "Female" } });

    render(<Calculating />);
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/score"), settled);
    expect(posts()).toHaveLength(1);
    cleanup();

    render(<Calculating />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/score"), settled);
    expect(posts()).toHaveLength(1);
  });

  it("flow a: still posts answers the visitor went back and changed", async () => {
    window.localStorage.setItem("imageshield.flow.v1", "a");
    const { Calculating, writeFunnel, saveAnswer } = await load();
    writeFunnel({ quizVersion: "test-v1", answers: { age: "18-24", gender: "Female" } });

    render(<Calculating />);
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/score"), settled);
    cleanup();
    nav.push.mockReset();

    saveAnswer("gender", "Male");
    render(<Calculating />);
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/score"), settled);
    expect(posts()).toHaveLength(2);
    expect(JSON.parse(String(posts()[1][1].body)).answers.gender).toBe("Male");
  });

  it("flow b: after a claim, the claimed answers are not posted again", async () => {
    window.localStorage.setItem("imageshield.flow.v1", "b");
    const { Calculating, writeFunnel, writeSaved, readSaved } = await load();
    writeFunnel({ quizVersion: "test-v1", answers: { age: "18-24", gender: "Female" } });
    writeSaved({ code: "rc-1", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "s@example.com" });
    claimReplies = [{ status: 201, body: { response_id: "r", score: null, scope_note: "n", email_result: "added" } }];

    render(<Calculating />);
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/your-app"), settled);
    expect(readSaved()).toBeNull();
    cleanup();

    render(<Calculating />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/your-app"), settled);
    expect(posts()).toHaveLength(0);
  });

  it("flow b: after 'No, keep my earlier answers', the new answers are never posted", async () => {
    window.localStorage.setItem("imageshield.flow.v1", "b");
    const { Calculating, writeFunnel, writeSaved } = await load();
    writeFunnel({ quizVersion: "test-v1", answers: { age: "18-24", gender: "Male" } });
    writeSaved({ code: "rc-1", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "s@example.com" });
    claimReplies = [{ status: 409, body: { error: "QUIZ_ALREADY_TAKEN", message: "x" } }];

    render(<Calculating />);
    fireEvent.click(await screen.findByRole("button", { name: "No, keep my earlier answers" }, settled));
    expect(nav.push).toHaveBeenCalledWith("/your-app");
    cleanup();

    render(<Calculating />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/your-app"), settled);
    expect(posts()).toHaveLength(0);
  });
});
