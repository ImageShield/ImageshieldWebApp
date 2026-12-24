import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adoptTokens, clearSession } from "./browser-session";
import {
  checkSaved,
  claimSaved,
  consumeEmailNotice,
  continueSaved,
  fetchPreview,
  mailProviderFor,
  rateLimitMessage,
  readSaved,
  resendLink,
  saveAnswers,
  setEmailNotice,
  writeSaved,
} from "./saved-answers";

const API = "https://test.imageshield.com";
const KEY = "imageshield.saved-answers.v1";

type Reply = { status: number; body?: unknown };
const fetchMock = vi.fn();

/** Answers each request from a table keyed by "METHOD path". */
function replyWith(table: Record<string, Reply | Reply[]>) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url.replace(API, "")}`;
    const entry = table[key];
    const reply = Array.isArray(entry) ? entry.shift() : entry;
    if (!reply) throw new Error(`unexpected ${key}`);
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
      status: reply.status,
    });
  });
}

const SAVED = {
  code: "q0zW-secret-code",
  expiresAt: "2099-01-01T00:00:00.000Z",
  firstName: "Sam",
  email: "sam@example.com",
};

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  clearSession();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the stored code", () => {
  it("reads back what was written", () => {
    writeSaved(SAVED);
    expect(readSaved()).toStrictEqual(SAVED);
  });

  it("drops an expired code without a call", () => {
    writeSaved({ ...SAVED, expiresAt: "2020-01-01T00:00:00.000Z" });
    expect(readSaved()).toBeNull();
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("drops a stored value of the wrong shape", () => {
    window.localStorage.setItem(KEY, JSON.stringify({ code: 42 }));
    expect(readSaved()).toBeNull();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });
});

describe("saveAnswers", () => {
  const input = {
    quizVersion: "likeness-health-v3",
    answers: { age: "25-34", platforms: ["Instagram"] },
    email: "sam@example.com",
    firstName: "Sam",
    lastName: "",
  };

  /* Contract §1: these fields and nothing else - the API refuses an unknown one. */
  it("posts the answers, the email and the names given - nothing else - with no Authorization", async () => {
    adoptTokens({ access_token: "at", refresh_token: "rt", expires_in: 900 });
    replyWith({
      "POST /v1/quiz/saved-answers": {
        status: 201,
        body: { resume_code: "rc", expires_at: "2027-01-06T10:15:00.000Z" },
      },
    });
    expect(await saveAnswers(input)).toStrictEqual({
      ok: true,
      code: "rc",
      expiresAt: "2027-01-06T10:15:00.000Z",
    });
    const [, init] = fetchMock.mock.calls[0];
    expect(JSON.parse(init.body)).toStrictEqual({
      quiz_version: "likeness-health-v3",
      answers: { age: "25-34", platforms: ["Instagram"] },
      email: "sam@example.com",
      first_name: "Sam",
    });
    expect(init.headers.Authorization).toBeUndefined();
  });

  it.each([
    [{ error: "QUIZ_VERSION_INACTIVE", message: "x" }, 400, "retake", "The quiz has been updated. Please answer it again."],
    [{ error: "VALIDATION_FAILED", message: "email: Invalid email" }, 400, "email", "Enter a valid email address"],
    /* Seen on dev: an unknown field is not the visitor's address being wrong. */
    [{ error: "VALIDATION_FAILED", message: "body: Unrecognized key(s) in object: 'marketing_email_opt_in'" }, 400, "failed", "We couldn't save your answers. Please try again."],
    [{ error: "UNRECOGNISED_ANSWER", message: "platforms: x" }, 400, "failed", "We couldn't save your answers. Please try again."],
    [{ error: "EMAIL_DELIVERY_FAILED", message: "x" }, 502, "email", "We couldn't send an email to this address. Check it and try again."],
    [{ error: "RATE_LIMITED", message: "x", retry_after: 600 }, 429, "failed", "Too many attempts. Try again in 10 minutes."],
    [{ error: "INTERNAL", message: "x" }, 500, "failed", "We couldn't save your answers. Please try again."],
  ])("maps %j to %s", async (body, status, reason, error) => {
    replyWith({ "POST /v1/quiz/saved-answers": { status, body } });
    expect(await saveAnswers(input)).toStrictEqual({ ok: false, reason, error });
  });
});

describe("checkSaved and resendLink", () => {
  it.each(["unverified", "ready", "retake", "gone"])("passes %s through", async (status) => {
    replyWith({ "POST /v1/quiz/saved-answers/check": { status: 200, body: { status } } });
    expect(await checkSaved("rc")).toStrictEqual({ ok: true, status });
  });

  it("treats a malformed code (400) as gone", async () => {
    replyWith({
      "POST /v1/quiz/saved-answers/check": {
        status: 400,
        body: { error: "VALIDATION_FAILED", message: "resume_code" },
      },
    });
    expect(await checkSaved("x")).toStrictEqual({ ok: true, status: "gone" });
  });

  it("reports a failure to ask as no answer, not as gone", async () => {
    fetchMock.mockRejectedValue(new TypeError("offline"));
    expect(await checkSaved("rc")).toStrictEqual({ ok: false });
  });

  it("sends the code in the body only", async () => {
    replyWith({ "POST /v1/quiz/saved-answers/check": { status: 200, body: { status: "unverified" } } });
    await checkSaved("secret-code");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).not.toContain("secret-code");
    expect(JSON.parse(init.body)).toStrictEqual({ resume_code: "secret-code" });
  });

  it("maps a resend's rate limit to minutes", async () => {
    replyWith({
      "POST /v1/quiz/saved-answers/resend": {
        status: 429,
        body: { error: "RATE_LIMITED", message: "x", retry_after: 59 },
      },
    });
    expect(await resendLink("rc")).toStrictEqual({
      ok: false,
      error: "Too many attempts. Try again in 1 minute.",
    });
  });
});

describe("fetchPreview", () => {
  it.each([
    [409, "SAVED_ANSWERS_EMAIL_UNVERIFIED", "unverified"],
    [409, "QUIZ_VERSION_INACTIVE", "retake"],
    [404, "SAVED_ANSWERS_NOT_FOUND", "gone"],
    [500, "INTERNAL", "failed"],
  ])("maps %i %s to %s", async (status, error, reason) => {
    replyWith({ "POST /v1/quiz/saved-answers/score": { status, body: { error, message: "x" } } });
    expect(await fetchPreview("rc")).toStrictEqual({ ok: false, reason });
  });
});

describe("continueSaved (contract §7)", () => {
  it("trades the token, in the body and with no Authorization, for a resume code", async () => {
    adoptTokens({ access_token: "at", refresh_token: "rt", expires_in: 900 });
    replyWith({
      "POST /v1/quiz/saved-answers/continue": {
        status: 200,
        body: { resume_code: "rc-2", expires_at: "2027-01-06T10:15:00.000Z" },
      },
    });
    expect(await continueSaved("tok")).toStrictEqual({
      ok: true,
      code: "rc-2",
      expiresAt: "2027-01-06T10:15:00.000Z",
    });
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).not.toContain("tok");
    expect(JSON.parse(init.body)).toStrictEqual({ continue_token: "tok" });
    expect(init.headers.Authorization).toBeUndefined();
  });

  it.each([
    [404, "SAVED_ANSWERS_NOT_FOUND", "expired"],
    [400, "VALIDATION_FAILED", "expired"],
    [500, "INTERNAL", "failed"],
  ])("maps %i %s to %s", async (status, error, reason) => {
    replyWith({ "POST /v1/quiz/saved-answers/continue": { status, body: { error, message: "x" } } });
    expect(await continueSaved("tok")).toStrictEqual({ ok: false, reason });
  });
});

describe("claimSaved", () => {
  beforeEach(() => {
    adoptTokens({ access_token: "at", refresh_token: "rt", expires_in: 900 });
  });

  it("claims with the bearer token and returns the envelope and email result", async () => {
    replyWith({
      "POST /v1/quiz/saved-answers/claim": {
        status: 201,
        body: { response_id: "r1", score: null, scope_note: "n", email_result: "in_use" },
      },
    });
    const result = await claimSaved("rc");
    expect(result).toMatchObject({ ok: true, emailResult: "in_use", envelope: { scope_note: "n" } });
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.Authorization).toBe("Bearer at");
    expect(JSON.parse(init.body)).toStrictEqual({ resume_code: "rc" });
  });

  it("asks again with replace: true", async () => {
    replyWith({
      "POST /v1/quiz/saved-answers/claim": { status: 201, body: { score: null, scope_note: "" } },
    });
    await claimSaved("rc", true);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toStrictEqual({
      resume_code: "rc",
      replace: true,
    });
  });

  it("reads QUIZ_ALREADY_TAKEN as a question to ask", async () => {
    replyWith({
      "POST /v1/quiz/saved-answers/claim": {
        status: 409,
        body: { error: "QUIZ_ALREADY_TAKEN", message: "x" },
      },
    });
    expect(await claimSaved("rc")).toMatchObject({ ok: false, reason: "already-taken" });
  });

  it("on a 404, is done when the account has a score", async () => {
    replyWith({
      "POST /v1/quiz/saved-answers/claim": {
        status: 404,
        body: { error: "SAVED_ANSWERS_NOT_FOUND", message: "x" },
      },
      "GET /v1/me/score": { status: 200, body: { score: null, scope_note: "" } },
    });
    expect(await claimSaved("rc")).toMatchObject({ ok: false, reason: "done" });
  });

  it("on a 404, starts the quiz when the account has none", async () => {
    replyWith({
      "POST /v1/quiz/saved-answers/claim": {
        status: 404,
        body: { error: "SAVED_ANSWERS_NOT_FOUND", message: "x" },
      },
      "GET /v1/me/score": {
        status: 404,
        body: { error: "NO_QUIZ_RESPONSE", message: "x" },
      },
    });
    expect(await claimSaved("rc")).toMatchObject({ ok: false, reason: "retake" });
  });
});

describe("the email notice", () => {
  it("speaks only for in_use, and only once", () => {
    setEmailNotice("added");
    expect(consumeEmailNotice()).toBeNull();
    setEmailNotice("in_use");
    expect(consumeEmailNotice()).toBe(
      "This email is already on another ImageShield account. Your answers are saved to this one.",
    );
    expect(consumeEmailNotice()).toBeNull();
  });
});

describe("mailProviderFor", () => {
  it.each([
    ["a@gmail.com", "Open Gmail", "https://mail.google.com/"],
    ["a@GoogleMail.com", "Open Gmail", "https://mail.google.com/"],
    ["a@hotmail.com", "Open Outlook", "https://outlook.live.com/mail/"],
    ["a@msn.com", "Open Outlook", "https://outlook.live.com/mail/"],
    ["a@yahoo.com", "Open Yahoo Mail", "https://mail.yahoo.com/"],
    ["a@me.com", "Open iCloud Mail", "https://www.icloud.com/mail"],
  ])("%s → %s", (email, label, href) => {
    expect(mailProviderFor(email)).toStrictEqual({ label, href });
  });

  it("has no button for anything else", () => {
    expect(mailProviderFor("a@example.com")).toBeNull();
    expect(mailProviderFor("a@yahoo.co.uk")).toBeNull();
    expect(mailProviderFor("not-an-email")).toBeNull();
  });
});

describe("rateLimitMessage", () => {
  it("rounds seconds up to whole minutes", () => {
    expect(rateLimitMessage(61)).toBe("Too many attempts. Try again in 2 minutes.");
    expect(rateLimitMessage(null)).toBe("Too many attempts. Try again in a few minutes.");
  });
});
