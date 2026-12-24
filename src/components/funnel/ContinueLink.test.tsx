import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TOKEN_GLOBAL } from "@/lib/continue-token";
import { readFunnel, writeFunnel } from "@/lib/funnel-state";
import { consumeRestartNotice } from "@/lib/restart-notice";
import { noteEmailVerified, readSaved, writeSaved } from "@/lib/saved-answers";
import { ContinueLink } from "./ContinueLink";

/*
 * Contract §7: marketing's "come back and finish" link, `/continue?t=<token>`, on any
 * browser or device. The token leaves the address bar at once and goes only to the
 * continue route; the code it buys is stored as a save's would be, and the visitor
 * carries on as "Continue where you left off".
 */

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
const hubspot = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@/lib/hubspot-form", () => ({ submitEmailForm: hubspot }));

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
const OK = { status: 200, body: { resume_code: "rc-new", expires_at: "2099-01-01T00:00:00.000Z" } };
const settled = { timeout: 3000 };
const calls = () => fetchMock.mock.calls.map(([url]) => new URL(String(url)).pathname);

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
  window.history.replaceState(null, "", "/continue?t=tok-1&utm_source=hs");
  nav.push.mockReset();
  nav.replace.mockReset();
  hubspot.mockClear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  consumeRestartNotice();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  delete (window as unknown as Record<string, unknown>)[TOKEN_GLOBAL];
});

describe("/continue (contract §7)", () => {
  it("takes the token out of the address bar and sends it only in the continue body", async () => {
    routes({ "POST /v1/quiz/saved-answers/continue": OK, "POST /v1/quiz/saved-answers/check": { status: 200, body: { status: "ready" } } });
    render(<ContinueLink />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/preview"), settled);
    expect(window.location.search).toBe("?utm_source=hs");
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toStrictEqual({ continue_token: "tok-1" });
    for (const [url, init] of fetchMock.mock.calls) {
      expect(String(url)).not.toContain("tok-1");
      if (!String(url).endsWith("/continue")) expect(String(init.body)).not.toContain("tok-1");
    }
  });

  it("uses the token the page's script already took, and stores the code as a save would", async () => {
    window.history.replaceState(null, "", "/continue");
    (window as unknown as Record<string, unknown>)[TOKEN_GLOBAL] = "tok-held";
    writeSaved({ code: "old", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "s@example.com" });
    writeFunnel({ answers: { age: "18-24" } });
    routes({ "POST /v1/quiz/saved-answers/continue": OK, "POST /v1/quiz/saved-answers/check": { status: 200, body: { status: "ready" } } });
    render(<ContinueLink />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/preview"), settled);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toStrictEqual({ continue_token: "tok-held" });
    expect(readSaved()).toStrictEqual({ code: "rc-new", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "", email: "" });
    expect(window.localStorage.getItem("imageshield.flow.v1")).toBe("b");
    expect(readFunnel().answers).toStrictEqual({});
  });

  it("puts a browser that was in flow a into flow b", async () => {
    window.localStorage.setItem("imageshield.flow.v1", "a");
    routes({ "POST /v1/quiz/saved-answers/continue": OK, "POST /v1/quiz/saved-answers/check": { status: 200, body: { status: "ready" } } });
    render(<ContinueLink />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/preview"), settled);
    expect(window.localStorage.getItem("imageshield.flow.v1")).toBe("b");
  });

  it("goes to Check your email when the address isn't verified yet", async () => {
    routes({ "POST /v1/quiz/saved-answers/continue": OK, "POST /v1/quiz/saved-answers/check": { status: 200, body: { status: "unverified" } } });
    render(<ContinueLink />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/check-email"), settled);
  });

  it("starts the quiz, saying why, when the quiz has changed", async () => {
    routes({ "POST /v1/quiz/saved-answers/continue": OK, "POST /v1/quiz/saved-answers/check": { status: 200, body: { status: "retake" } } });
    render(<ContinueLink />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/quiz/questions"), settled);
    expect(readSaved()).toBeNull();
    expect(consumeRestartNotice()).toMatch(/quiz has been updated/i);
  });

  it.each([
    ["404", { status: 404, body: { error: "SAVED_ANSWERS_NOT_FOUND", message: "x" } }],
    ["400", { status: 400, body: { error: "VALIDATION_FAILED", message: "continue_token: malformed" } }],
  ])("says the link has expired on a %s, with a way to the quiz", async (_, reply) => {
    routes({ "POST /v1/quiz/saved-answers/continue": reply });
    render(<ContinueLink />);
    expect(await screen.findByText("This link has expired", undefined, settled)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Take the quiz" }).getAttribute("href")).toBe("/quiz");
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("says the link has expired, and calls nothing, with no token", async () => {
    window.history.replaceState(null, "", "/continue");
    routes({});
    render(<ContinueLink />);
    expect(await screen.findByText("This link has expired")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the kill switch: with the split off nothing is called and the token is not spent", async () => {
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "");
    routes({});
    render(<ContinueLink />);
    expect(await screen.findByText("This link has expired")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("imageshield.flow.v1")).toBeNull();
    expect(window.location.search).not.toContain("tok-1");
  });

  it("offers a retry when the route can't be reached", async () => {
    routes({ "POST /v1/quiz/saved-answers/continue": { status: 500, body: { error: "INTERNAL", message: "" } } });
    render(<ContinueLink />);
    expect(await screen.findByRole("button", { name: "Try again" }, settled)).toBeTruthy();
    expect(calls()).toStrictEqual(["/v1/quiz/saved-answers/continue"]);
  });
});

/*
 * QA CR-1: a browser is moved into flow b only for a link the API accepts. Before the
 * fix it was moved before the token was sent, so a flow a browser that opened a used,
 * old or mangled link stayed in flow b for the rest of the test.
 */
describe("/continue and the browser's flow (QA CR-1)", () => {
  const FLOW = "imageshield.flow.v1";

  it.each([
    ["404", { status: 404, body: { error: "SAVED_ANSWERS_NOT_FOUND", message: "x" } }],
    ["400", { status: 400, body: { error: "VALIDATION_FAILED", message: "continue_token: malformed" } }],
  ])("leaves a flow a browser in flow a when the link is refused (%s)", async (_, reply) => {
    window.localStorage.setItem(FLOW, "a");
    routes({ "POST /v1/quiz/saved-answers/continue": reply });
    render(<ContinueLink />);
    expect(await screen.findByText("This link has expired", undefined, settled)).toBeTruthy();
    expect(window.localStorage.getItem(FLOW)).toBe("a");
  });

  it("leaves a flow a browser in flow a when the route can't be reached", async () => {
    window.localStorage.setItem(FLOW, "a");
    routes({ "POST /v1/quiz/saved-answers/continue": { status: 500, body: { error: "INTERNAL", message: "" } } });
    render(<ContinueLink />);
    expect(await screen.findByRole("button", { name: "Try again" }, settled)).toBeTruthy();
    expect(window.localStorage.getItem(FLOW)).toBe("a");
  });

  it("stores no flow for a browser with none when the link is refused", async () => {
    routes({ "POST /v1/quiz/saved-answers/continue": { status: 404, body: { error: "SAVED_ANSWERS_NOT_FOUND", message: "x" } } });
    render(<ContinueLink />);
    expect(await screen.findByText("This link has expired", undefined, settled)).toBeTruthy();
    expect(window.localStorage.getItem(FLOW)).toBeNull();
  });

  it("spends no token when the browser can't keep anything: nothing is sent", async () => {
    window.localStorage.setItem(FLOW, "a");
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("refused", "SecurityError");
    });
    try {
      routes({});
      render(<ContinueLink />);
      expect(await screen.findByRole("alert", undefined, settled)).toBeTruthy();
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      setItem.mockRestore();
    }
    expect(window.localStorage.getItem(FLOW)).toBe("a");
  });
});

/*
 * QA CR-2: once the API has accepted the token it is spent. If storage then refuses the
 * code, "Try again" stores the code it already has - it does not send the token again,
 * which could only answer 404 and end on "This link has expired".
 */
describe("/continue when storage refuses the code after the token was spent (QA CR-2)", () => {
  it("'Try again' keeps the code it was given and never re-sends the token", async () => {
    window.localStorage.setItem("imageshield.flow.v1", "a");
    const real = Storage.prototype.setItem;
    let refuse = true;
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (refuse && key === "imageshield.saved-answers.v1") {
        refuse = false;
        throw new DOMException("quota", "QuotaExceededError");
      }
      return real.call(this, key, value);
    });
    try {
      routes({
        "POST /v1/quiz/saved-answers/continue": OK,
        "POST /v1/quiz/saved-answers/check": { status: 200, body: { status: "ready" } },
      });
      render(<ContinueLink />);
      expect(await screen.findByRole("alert", undefined, settled)).toBeTruthy();
      /* Nothing half-done: no code kept, and the browser's flow unchanged. */
      expect(readSaved()).toBeNull();
      expect(window.localStorage.getItem("imageshield.flow.v1")).toBe("a");

      screen.getByRole("button", { name: "Try again" }).click();

      await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/preview"), settled);
      expect(calls().filter((path) => path.endsWith("/continue"))).toHaveLength(1);
      expect(readSaved()?.code).toBe("rc-new");
      expect(window.localStorage.getItem("imageshield.flow.v1")).toBe("b");
    } finally {
      setItem.mockRestore();
    }
  });
});

describe("a continued code and HubSpot", () => {
  it("sends HubSpot no form for a code that came without a name and email", () => {
    noteEmailVerified({ code: "rc-new", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "", email: "" });
    expect(hubspot).not.toHaveBeenCalled();
  });
});
