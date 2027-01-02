import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiFailure } from "./api-client";
import { currentFlow, keepFlow } from "./flow";
import { forgetVisit, noteVisitDetails, openVisit, visitCode, withVisit } from "./visit";

const KEY = "imageshield.visit.v1";
const BROWSER_KEY = "imageshield.browser.v1";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ANSWERS = { age: "25-34" };
const DETAILS = { email: "sam@example.com", phone: "+15555550101" };
const fetchMock = vi.fn();
const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status });
const sent = (n = 0) => JSON.parse(fetchMock.mock.calls[n][1].body);
const hold = (code = "v-1", openedAt = Date.now()) =>
  window.localStorage.setItem(KEY, JSON.stringify({ code, openedAt }));

beforeEach(() => {
  window.localStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
  vi.stubEnv("NEXT_PUBLIC_IMAGESHIELD_API_URL", "https://api.test");
  fetchMock.mockReset().mockImplementation(async () => reply(201, { visit_code: "v-1" }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  window.localStorage.clear();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("openVisit", () => {
  it("sends the quiz and the flow, and keeps the code", async () => {
    keepFlow("a");
    openVisit("v17", ANSWERS);
    await vi.waitFor(() => expect(visitCode()).toBe("v-1"));
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.test/v1/quiz/visits");
    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty("Authorization");
    expect(sent()).toStrictEqual({ quiz_version: "v17", answers: ANSWERS, flow: "a", browser_id: expect.stringMatching(UUID) });
  });

  it("still opens for a forced flow, without the flow", async () => {
    currentFlow("?flow=b");
    openVisit("v17", ANSWERS);
    await vi.waitFor(() => expect(visitCode()).toBe("v-1"));
    expect(sent()).not.toHaveProperty("flow");
  });

  it("opens one visit however often the quiz is finished", async () => {
    openVisit("v17", ANSWERS);
    openVisit("v17", ANSWERS);
    await vi.waitFor(() => expect(visitCode()).toBe("v-1"));
    openVisit("v17", ANSWERS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("carries on without a code when the call fails", async () => {
    fetchMock.mockImplementation(async () => reply(429, { error: "RATE_LIMITED", message: "slow" }));
    openVisit("v17", ANSWERS);
    await noteVisitDetails(DETAILS);
    expect(visitCode()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends the same browser id with the next visit, after a sign-up too", async () => {
    openVisit("v17", ANSWERS);
    await vi.waitFor(() => expect(visitCode()).toBe("v-1"));
    forgetVisit();
    await vi.waitFor(() => {
      openVisit("v17", ANSWERS);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    expect(sent(1).browser_id).toBe(sent(0).browser_id);
    expect(window.localStorage.getItem(BROWSER_KEY)).toBe(sent(0).browser_id);
  });

  it("sends no browser id when it can't be kept", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    openVisit("v17", ANSWERS);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await noteVisitDetails(DETAILS);
    setItem.mockRestore();
    expect(sent()).not.toHaveProperty("browser_id");
  });

  it.each([
    "body: Unrecognized key(s) in object: 'browser_id'",
    "browser_id: Invalid uuid",
  ])("opens the visit without the browser id when the API refuses it: %s", async (message) => {
    keepFlow("a");
    fetchMock.mockImplementationOnce(async () =>
      reply(400, { error: "VALIDATION_FAILED", message }),
    );
    openVisit("v17", ANSWERS);
    await vi.waitFor(() => expect(visitCode()).toBe("v-1"));
    expect(sent(1)).toStrictEqual({ quiz_version: "v17", answers: ANSWERS, flow: "a" });
  });

  it("drops a code more than 30 days old", () => {
    hold("old", Date.now() - 31 * 24 * 60 * 60_000);
    expect(visitCode()).toBeNull();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });
});

describe("noteVisitDetails", () => {
  it("sends the email and phone, waiting for a visit still being opened", async () => {
    openVisit("v17", ANSWERS);
    fetchMock.mockImplementation(async () => reply(204));
    await noteVisitDetails(DETAILS);
    expect(fetchMock.mock.calls[1][0]).toBe("https://api.test/v1/quiz/visits/details");
    expect(sent(1)).toStrictEqual({
      visit_code: "v-1",
      email: "sam@example.com",
      phone_e164: "+15555550101",
    });
  });

  it("never rejects, and forgets a code the API doesn't know", async () => {
    hold();
    fetchMock.mockImplementation(async () => Promise.reject(new TypeError("offline")));
    await noteVisitDetails(DETAILS);
    expect(visitCode()).toBe("v-1");
    fetchMock.mockImplementation(async () =>
      reply(404, { error: "QUIZ_VISIT_NOT_FOUND", message: "not found" }),
    );
    await noteVisitDetails(DETAILS);
    expect(visitCode()).toBeNull();
  });
});

describe("withVisit", () => {
  it("gives the call the flow and the visit code", async () => {
    keepFlow("b");
    hold();
    expect(await withVisit(async (f) => f)).toStrictEqual({ flow: "b", visit_code: "v-1" });
  });

  it("gives neither when there is none: no flow kept, or the split off", async () => {
    expect(await withVisit(async (f) => f)).toStrictEqual({});
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "");
    expect(await withVisit(async (f) => f)).toStrictEqual({});
  });

  it.each([
    ["VALIDATION_FAILED", "body: Unrecognized key(s) in object: 'flow', 'visit_code'"],
    ["VALIDATION_FAILED", "visit_code: visit_code is malformed"],
    ["QUIZ_VISIT_NOT_FOUND", "not found"],
  ])("sends the answers again without them on %s %s", async (code, message) => {
    keepFlow("b");
    hold();
    const send = vi
      .fn()
      .mockRejectedValueOnce(new ApiFailure(400, code, message, null, null))
      .mockResolvedValueOnce("saved");
    expect(await withVisit(send)).toBe("saved");
    expect(send.mock.calls[1][0]).toStrictEqual({});
    expect(visitCode()).toBeNull();
  });

  it("passes every other failure on, without a second call", async () => {
    keepFlow("b");
    hold();
    const failure = new ApiFailure(400, "VALIDATION_FAILED", "email: Enter a valid email", null, null);
    const send = vi.fn().mockRejectedValue(failure);
    await expect(withVisit(send)).rejects.toBe(failure);
    expect(send).toHaveBeenCalledTimes(1);
    expect(visitCode()).toBe("v-1");
  });
});
