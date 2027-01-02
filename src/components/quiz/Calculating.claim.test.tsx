import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readSaved, writeSaved } from "@/lib/saved-answers";
import { consumeCachedEnvelope } from "@/lib/quiz-submit";
import { Calculating } from "./Calculating";

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));

/* A definition that never loads: flow b's claim must not wait for it. */
vi.mock("@/lib/use-quiz-definition", () => ({
  useQuizDefinition: () => ({ quiz: null, error: null, reload: vi.fn() }),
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
type Reply = { status: number; body?: unknown };

function replies(claims: Reply[], score: Reply = { status: 404, body: { error: "NO_QUIZ_RESPONSE", message: "x" } }) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/v1/quiz/saved-answers/claim") && init?.method === "POST") {
      const reply = claims.shift();
      if (!reply) throw new Error("too many claims");
      return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status });
    }
    if (url.endsWith("/v1/me/score")) {
      return new Response(JSON.stringify(score.body ?? {}), { status: score.status });
    }
    throw new Error(`unexpected ${init?.method} ${url}`);
  });
}

const claimBodies = () =>
  fetchMock.mock.calls
    .filter(([url]) => String(url).endsWith("/claim"))
    .map(([, init]) => JSON.parse(String(init.body)));

const ENVELOPE = { response_id: "r1", score: null, scope_note: "note", email_result: "added" };

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("imageshield.flow.v1", "b");
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
  writeSaved({
    code: "rc-1",
    expiresAt: "2099-01-01T00:00:00.000Z",
    firstName: "Sam",
    email: "sam@example.com",
  });
  nav.push.mockReset();
  nav.replace.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  consumeCachedEnvelope();
});

afterEach(() => {
  vi.unstubAllEnvs();
  cleanup();
  vi.unstubAllGlobals();
});

const settled = { timeout: 3000 };

describe("Calculating in flow b", () => {
  it("claims the saved answers, clears the code and goes to get the app", async () => {
    replies([{ status: 201, body: ENVELOPE }]);
    render(<Calculating />);

    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/your-app"), settled);
    expect(claimBodies()).toStrictEqual([{ resume_code: "rc-1" }]);
    expect(consumeCachedEnvelope()).toMatchObject({ scope_note: "note" });
    expect(readSaved()).toBeNull();
  });

  it("asks before replacing an earlier quiz, and claims again with replace on yes", async () => {
    replies([
      { status: 409, body: { error: "QUIZ_ALREADY_TAKEN", message: "x" } },
      { status: 201, body: ENVELOPE },
    ]);
    render(<Calculating />);

    const yes = await screen.findByRole("button", { name: "Yes, use my new answers" }, settled);
    expect(screen.getByText("Replace your answers with the ones you just gave?")).toBeTruthy();
    expect(readSaved()).not.toBeNull();
    fireEvent.click(yes);

    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/your-app"), settled);
    expect(claimBodies()).toStrictEqual([{ resume_code: "rc-1" }, { resume_code: "rc-1", replace: true }]);
    expect(readSaved()).toBeNull();
  });

  it("keeps the earlier answers on no: drops the code and goes to get the app", async () => {
    replies([{ status: 409, body: { error: "QUIZ_ALREADY_TAKEN", message: "x" } }]);
    render(<Calculating />);

    fireEvent.click(
      await screen.findByRole("button", { name: "No, keep my earlier answers" }, settled),
    );
    expect(nav.push).toHaveBeenCalledWith("/your-app");
    expect(readSaved()).toBeNull();
    expect(claimBodies()).toHaveLength(1);
  });

  it("goes to get the app when the answers were already claimed (a second tab)", async () => {
    replies(
      [{ status: 404, body: { error: "SAVED_ANSWERS_NOT_FOUND", message: "x" } }],
      { status: 200, body: { score: null, scope_note: "" } },
    );
    render(<Calculating />);
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/your-app"), settled);
    expect(readSaved()).toBeNull();
  });

  it("starts the quiz when the answers are gone and the account has no score", async () => {
    replies([{ status: 404, body: { error: "SAVED_ANSWERS_NOT_FOUND", message: "x" } }]);
    render(<Calculating />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/quiz/questions"), settled);
    expect(readSaved()).toBeNull();
  });

  it("goes back to Check your email if the email is somehow unverified", async () => {
    replies([{ status: 409, body: { error: "SAVED_ANSWERS_EMAIL_UNVERIFIED", message: "x" } }]);
    render(<Calculating />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/check-email"), settled);
    expect(readSaved()).not.toBeNull();
  });

  it("keeps the code through a failure, so Try again can claim it", async () => {
    replies([
      { status: 500, body: { error: "INTERNAL", message: "x" } },
      { status: 201, body: ENVELOPE },
    ]);
    render(<Calculating />);
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }, settled));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/your-app"), settled);
    expect(claimBodies()).toHaveLength(2);
  });
});
