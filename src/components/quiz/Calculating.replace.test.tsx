import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuizDefinition } from "@/lib/quiz";
import { readSaved, writeSaved } from "@/lib/saved-answers";
import { Calculating } from "./Calculating";

/*
 * QA F-11. The visitor said "Yes, use my new answers" and that write failed. "Try
 * again" must retry the replace they already chose - not ask the question again.
 * And the claim's outcome is acted on once, even when the quiz definition (which a
 * claim doesn't wait for) arrives after it.
 */

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));

const QUIZ: QuizDefinition = {
  quiz_version: "test-v1",
  questions: [{ key: "age", prompt: "Age?", options: ["Under 18", "18-24"] }],
};
const definition = vi.hoisted(() => ({ quiz: null as QuizDefinition | null }));
vi.mock("@/lib/use-quiz-definition", () => ({
  useQuizDefinition: () => ({ quiz: definition.quiz, error: null, reload: vi.fn() }),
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
let claims: Array<{ status: number; body: unknown }> = [];
const claimBodies = () =>
  fetchMock.mock.calls
    .filter(([url]) => String(url).endsWith("/claim"))
    .map(([, init]) => JSON.parse(String(init.body)));
const ENVELOPE = { response_id: "r1", score: null, scope_note: "n", email_result: "added" };
const settled = { timeout: 3000 };

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
  window.localStorage.setItem("imageshield.flow.v1", "b");
  writeSaved({ code: "rc-1", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "s@example.com" });
  definition.quiz = null;
  claims = [];
  nav.push.mockReset();
  nav.replace.mockReset();
  fetchMock.mockReset().mockImplementation(async (url: string) => {
    if (url.endsWith("/claim")) {
      const reply = claims.shift();
      if (!reply) throw new Error("too many claims");
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    }
    throw new Error(`unexpected ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("replacing earlier answers (QA F-11)", () => {
  it("'Try again' after a failed replace retries the replace, without asking again", async () => {
    claims = [
      { status: 409, body: { error: "QUIZ_ALREADY_TAKEN", message: "x" } },
      { status: 500, body: { error: "INTERNAL", message: "" } },
      { status: 201, body: ENVELOPE },
    ];
    render(<Calculating />);
    fireEvent.click(await screen.findByRole("button", { name: "Yes, use my new answers" }, settled));
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }, settled));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/your-app"), settled);
    expect(screen.queryByText("You took the quiz before")).toBeNull();
    expect(claimBodies()).toStrictEqual([
      { resume_code: "rc-1" },
      { resume_code: "rc-1", replace: true },
      { resume_code: "rc-1", replace: true },
    ]);
    expect(readSaved()).toBeNull();
  });

  it("acts on a claim once, even when the quiz definition arrives afterwards", async () => {
    claims = [{ status: 201, body: ENVELOPE }];
    const { rerender } = render(<Calculating />);
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/your-app"), settled);
    definition.quiz = QUIZ;
    rerender(<Calculating />);
    await act(async () => {
      await new Promise((done) => setTimeout(done, 50));
    });
    expect(nav.push).toHaveBeenCalledTimes(1);
  });
});
