import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFunnel, writeFunnel } from "@/lib/funnel-state";
import { consumeCachedEnvelope } from "@/lib/quiz-submit";
import { readSaved, writeSaved } from "@/lib/saved-answers";
import { Calculating } from "./Calculating";

/*
 * QA CR-4. Contract §6: `PATCH /v1/me/profile` with the first name BEFORE the claim -
 * the claim starts the HubSpot sync, which sends every field it owns and would blank a
 * first name the profile doesn't have. When the write after the code failed, the claim
 * makes it first and waits for it: no claim goes out until the name has landed.
 */

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));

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

const ME = {
  account: { phone_e164: "+15551230000", status: "active" },
  person: { person_id: "p1", first_name: null, last_name: null, email: null, email_verified: false, date_of_birth: "1990-01-01" },
  onboarding: { next_step: null },
  score: null,
};
const ENVELOPE = { response_id: "r1", score: null, scope_note: "note", email_result: "added" };

const fetchMock = vi.fn();
type Reply = { status: number; body?: unknown };

/** The profile write answers from `patches` in turn; the claim always succeeds. */
function replies(patches: Reply[]) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const route = `${init?.method ?? "GET"} ${new URL(url).pathname}`;
    if (route === "GET /v1/me") return new Response(JSON.stringify(ME), { status: 200 });
    if (route === "PATCH /v1/me/profile") {
      const reply = patches.shift();
      if (!reply) throw new Error("too many profile writes");
      return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status });
    }
    if (route === "POST /v1/quiz/saved-answers/claim") {
      return new Response(JSON.stringify(ENVELOPE), { status: 201 });
    }
    throw new Error(`unexpected ${route}`);
  });
}

const writes = () =>
  fetchMock.mock.calls
    .map(([url, init]) => `${(init as RequestInit | undefined)?.method ?? "GET"} ${new URL(String(url)).pathname}`)
    .filter((route) => route !== "GET /v1/me");

const settled = { timeout: 3000 };

beforeEach(() => {
  window.localStorage.clear();
  window.localStorage.setItem("imageshield.flow.v1", "b");
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
  writeSaved({ code: "rc-1", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "sam@example.com" });
  writeFunnel({ answers: {}, contact: { firstName: "Sam", ageConfirmed: true }, profilePending: true });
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
  writeFunnel({ profilePending: undefined, contact: undefined });
});

describe("flow b's claim after a failed profile write (QA CR-4)", () => {
  it("writes the first name first, then claims", async () => {
    replies([{ status: 200 }]);
    render(<Calculating />);
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/your-app"), settled);
    expect(writes()).toStrictEqual(["PATCH /v1/me/profile", "POST /v1/quiz/saved-answers/claim"]);
    const patch = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "PATCH");
    expect(JSON.parse(String((patch![1] as RequestInit).body))).toStrictEqual({ first_name: "Sam" });
    expect(readFunnel().profilePending).toBeUndefined();
  });

  it("sends no claim while the write keeps failing, and keeps the code for Try again", async () => {
    replies([{ status: 503, body: { error: "UNAVAILABLE", message: "x" } }, { status: 200 }]);
    render(<Calculating />);
    const retry = await screen.findByRole("button", { name: "Try again" }, settled);
    expect(screen.getByText(/We couldn't save your details/)).toBeTruthy();
    expect(writes()).toStrictEqual(["PATCH /v1/me/profile"]);
    expect(readSaved()?.code).toBe("rc-1");
    expect(readFunnel().profilePending).toBe(true);

    fireEvent.click(retry);

    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/your-app"), settled);
    expect(writes()).toStrictEqual([
      "PATCH /v1/me/profile",
      "PATCH /v1/me/profile",
      "POST /v1/quiz/saved-answers/claim",
    ]);
  });

  it("claims anyway when the API refuses the write outright, so the visitor isn't stuck (review)", async () => {
    replies([{ status: 422, body: { error: "VALIDATION_FAILED", message: "x" } }]);
    render(<Calculating />);
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/your-app"), settled);
    expect(writes()).toStrictEqual(["PATCH /v1/me/profile", "POST /v1/quiz/saved-answers/claim"]);
    expect(readFunnel().profilePending).toBeUndefined();
    expect(readSaved()).toBeNull();
  });

  it("makes no extra write when the one after the code landed", async () => {
    writeFunnel({ profilePending: undefined });
    replies([]);
    render(<Calculating />);
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/your-app"), settled);
    expect(writes()).toStrictEqual(["POST /v1/quiz/saved-answers/claim"]);
  });
});
