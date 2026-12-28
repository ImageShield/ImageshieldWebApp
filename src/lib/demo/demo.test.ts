import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { track } from "../analytics";
import { ApiFailure, call, callAsUser } from "../api-client";
import { adoptTokens, clearSession, hasSession } from "../browser-session";
import { writeConsent } from "../consent";
import { currentFlow, joinFlowB, splitRunning } from "../flow";
import { writeFunnel } from "../funnel-state";
import { readSaved, writeSaved } from "../saved-answers";
import { DEMO_OTP_CODE, demoOutbox, verifyDemoEmail } from "./demo-api";
import { DEMO_DB_KEY, apiFetch, demoFlow, endDemo, inDemo, startDemo } from "./demo";
import quiz from "./quiz.json";

/*
 * Demo mode must be invisible to a browser that never opened /demo, and airtight in
 * one that did: these pin both halves.
 */

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  endDemo();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  document.cookie = "imageshield_consent=; Max-Age=0; Path=/";
});

const ANSWERS = Object.fromEntries(
  quiz.questions.map((q) => [q.key, q.key === "age" ? "25-34" : q.options[q.options.length - 1]]),
);

describe("outside a demo (every real visitor)", () => {
  it("is off without the flag, whatever the address says", () => {
    window.history.replaceState(null, "", "/quiz?demo=1&flow=b");
    expect(inDemo()).toBe(false);
    expect(demoFlow()).toBeNull();
    window.history.replaceState(null, "", "/");
  });

  it("sends API requests to the network exactly as before", async () => {
    const init = { method: "POST", body: "{}" };
    await apiFetch("https://test.imageshield.com/v1/auth/otp", init);
    expect(fetchMock).toHaveBeenCalledWith("https://test.imageshield.com/v1/auth/otp", init);
  });

  it("keeps the build switch in charge of flow b", () => {
    expect(splitRunning()).toBe(false);
    expect(currentFlow("?flow=b")).toBe("a");
    expect(joinFlowB()).toBe(false);
  });

  it("still tracks with consent and a container", () => {
    writeConsent({ analytics: true, marketing: false });
    vi.stubGlobal("dataLayer", []);
    expect(track({ event: "score_shown" })).toBe(true);
  });
});

describe("in a demo", () => {
  it("answers API requests in the browser and never touches the network", async () => {
    startDemo("a");
    const response = await apiFetch("https://test.imageshield.com/v1/quiz");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.status).toBe(200);
    expect(await response.json()).toStrictEqual({
      quiz_version: quiz.quiz_version,
      questions: quiz.questions,
    });
  });

  it("shows the flow it was started for, ignoring ?flow= and storing nothing of the visitor's", () => {
    startDemo("b");
    expect(splitRunning()).toBe(true);
    expect(currentFlow("?flow=a")).toBe("b");
    expect(window.localStorage.getItem("imageshield.flow.v1")).toBeNull();

    startDemo("a");
    expect(currentFlow("")).toBe("a");
    /* Marketing's continue link moves the demo to flow b. */
    expect(joinFlowB()).toBe(true);
    expect(currentFlow("")).toBe("b");
    expect(window.localStorage.getItem("imageshield.flow.v1")).toBeNull();
  });

  it("sends analytics nothing, even with consent and a container", () => {
    writeConsent({ analytics: true, marketing: true });
    const dataLayer: unknown[] = [];
    vi.stubGlobal("dataLayer", dataLayer);
    startDemo("a");
    expect(track({ event: "score_shown" })).toBe(false);
    expect(dataLayer).toStrictEqual([]);
  });

  it("sends HubSpot nothing", async () => {
    writeConsent({ analytics: false, marketing: true });
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_HUBSPOT_EMAIL_FORM_ID", "form-guid-1");
    const { submitEmailForm } = await import("../hubspot-form");
    const { startDemo: start } = await import("./demo");
    start("b");
    expect(await submitEmailForm({ firstName: "Sam", lastName: "", email: "sam@example.com", flow: "b" })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("starts clean and leaves clean: no real session meets sample data, no demo token the real API", () => {
    writeFunnel({ answers: { age: "25-34" } });
    adoptTokens({ access_token: "real", refresh_token: "real-r", expires_in: 900 });
    writeSaved({
      code: "real-code-123",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      firstName: "R",
      email: "r@x.io",
    });
    window.localStorage.setItem("imageshield.flow.v1", "a");
    /* All really there first, so the clears below are proven, not assumed. */
    expect(hasSession()).toBe(true);
    expect(readSaved()?.code).toBe("real-code-123");
    expect(window.sessionStorage.getItem("imageshield.funnel.v1")).not.toBeNull();

    startDemo("b");
    expect(hasSession()).toBe(false);
    expect(readSaved()).toBeNull();
    expect(window.sessionStorage.getItem("imageshield.funnel.v1")).toBeNull();
    expect(window.localStorage.getItem("imageshield.flow.v1")).toBeNull();

    adoptTokens({ access_token: "demo", refresh_token: "demo-r", expires_in: 900 });
    window.localStorage.setItem(DEMO_DB_KEY, "{}");
    endDemo();
    expect(inDemo()).toBe(false);
    expect(hasSession()).toBe(false);
    expect(window.localStorage.getItem(DEMO_DB_KEY)).toBeNull();
  });
});

describe("the sample API", () => {
  beforeEach(() => {
    clearSession();
  });

  async function signIn(phone: string) {
    const challenge = await call<{ challenge_id: string }>("POST", "/v1/auth/otp", {
      body: { phone_e164: phone },
    });
    const pair = await call<{ access_token: string; refresh_token: string; expires_in: number }>(
      "POST",
      "/v1/auth/otp/verify",
      { body: { challenge_id: challenge.challenge_id, code: DEMO_OTP_CODE } },
    );
    adoptTokens(pair);
  }

  it("walks flow a: code, profile, quiz, score", async () => {
    startDemo("a");
    await expect(
      call("POST", "/v1/auth/otp/verify", { body: { challenge_id: "nope", code: "123456" } }),
    ).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });

    const challenge = await call<{ challenge_id: string }>("POST", "/v1/auth/otp", {
      body: { phone_e164: "+15555550100" },
    });
    await expect(
      call("POST", "/v1/auth/otp/verify", {
        body: { challenge_id: challenge.challenge_id, code: "000000" },
      }),
    ).rejects.toMatchObject({ status: 401 });
    await signIn("+15555550100");

    await callAsUser("PATCH", "/v1/me/profile", { body: { first_name: "Sam" } });
    await expect(
      callAsUser("PATCH", "/v1/me/profile", { body: { email: "x@y.io" } }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(callAsUser("GET", "/v1/me/score")).rejects.toMatchObject({
      status: 404,
      code: "NO_QUIZ_RESPONSE",
    });

    const posted = await callAsUser<{ score: { live: number } }>("POST", "/v1/quiz/responses", {
      body: { quiz_version: quiz.quiz_version, answers: ANSWERS },
    });
    expect(posted.score.live).toBe(62);
    const read = await callAsUser<{ score: { breakdown: { quiz: unknown[] } } }>(
      "GET",
      "/v1/me/score",
    );
    expect(read.score.breakdown.quiz).toHaveLength(Object.keys(ANSWERS).length);
    expect(demoOutbox()[0]).toMatchObject({ kind: "sms", code: DEMO_OTP_CODE });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("walks flow b: save, verify by the inbox, preview, code, claim", async () => {
    startDemo("b");
    const saved = await call<{ resume_code: string }>("POST", "/v1/quiz/saved-answers", {
      body: { quiz_version: quiz.quiz_version, answers: ANSWERS, email: "Sam@Example.com", first_name: "Sam" },
    });
    const code = saved.resume_code;
    const check = () =>
      call<{ status: string }>("POST", "/v1/quiz/saved-answers/check", { body: { resume_code: code } });

    expect((await check()).status).toBe("unverified");
    await expect(
      call("POST", "/v1/quiz/saved-answers/score", { body: { resume_code: code } }),
    ).rejects.toMatchObject({ status: 409, code: "SAVED_ANSWERS_EMAIL_UNVERIFIED" });

    const verify = demoOutbox().find((m) => m.kind === "verify");
    const follow = demoOutbox().find((m) => m.kind === "continue");
    expect(verify).toMatchObject({ to: "sam@example.com" });
    expect(follow?.kind === "continue" && /^[0-9a-f]{32}$/.test(follow.token)).toBe(true);
    expect(verifyDemoEmail(verify!.kind === "verify" ? verify!.token : "")).toBe("verified");

    expect((await check()).status).toBe("ready");
    const preview = await call<{ score: { live: number } }>("POST", "/v1/quiz/saved-answers/score", {
      body: { resume_code: code },
    });
    expect(preview.score.live).toBe(62);

    await signIn("+15555550101");
    const claimed = await callAsUser<{ email_result: string }>(
      "POST",
      "/v1/quiz/saved-answers/claim",
      { body: { resume_code: code } },
    );
    expect(claimed.email_result).toBe("added");
    expect((await check()).status).toBe("gone");

    /* The follow-up email's link, once the answers are claimed, has nothing to continue. */
    await expect(
      call("POST", "/v1/quiz/saved-answers/continue", {
        body: { continue_token: follow!.kind === "continue" ? follow!.token : "" },
      }),
    ).rejects.toBeInstanceOf(ApiFailure);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a request without the sample session, and a spent refresh token", async () => {
    startDemo("a");
    await expect(call("GET", "/v1/me", { authenticated: true })).rejects.toMatchObject({
      status: 401,
    });
    await signIn("+15555550102");
    const spent = window.sessionStorage.getItem("imageshield.session.v1")!;
    const { refresh: rt } = JSON.parse(spent) as { refresh: string };
    await call("POST", "/v1/auth/refresh", { body: { refresh_token: rt } });
    await expect(
      call("POST", "/v1/auth/refresh", { body: { refresh_token: rt } }),
    ).rejects.toMatchObject({ status: 401 });
  });
});
