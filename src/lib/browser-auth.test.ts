import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { retryProfileWrite, verifyOtp } from "./browser-auth";
import { clearSession } from "./browser-session";

const API = "https://test.imageshield.com";
const fetchMock = vi.fn();

const ME = {
  account: { phone_e164: "+15551230000", status: "active" },
  person: {
    person_id: "p1",
    first_name: null,
    last_name: null,
    email: null,
    email_verified: false,
    date_of_birth: null,
    employer_name: null,
    occupation: null,
    school_name: null,
  },
  onboarding: { next_step: "quiz" },
  score: null,
};

beforeEach(() => {
  clearSession();
  fetchMock.mockReset().mockImplementation(async (url: string, init?: RequestInit) => {
    const key = `${init?.method ?? "GET"} ${url.replace(API, "")}`;
    if (key === "POST /v1/auth/otp/verify") {
      return new Response(
        JSON.stringify({ access_token: "at", refresh_token: "rt", expires_in: 900 }),
        { status: 200 },
      );
    }
    if (key === "GET /v1/me") return new Response(JSON.stringify(ME), { status: 200 });
    if (key === "PATCH /v1/me/profile") return new Response("{}", { status: 200 });
    if (key === "POST /v1/me/email") return new Response(null, { status: 202 });
    throw new Error(`unexpected ${key}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const calls = () =>
  fetchMock.mock.calls.map(([url, init]) => ({
    route: `${(init as RequestInit | undefined)?.method ?? "GET"} ${String(url).replace(API, "")}`,
    body: (init as RequestInit | undefined)?.body
      ? JSON.parse(String((init as RequestInit).body))
      : undefined,
  }));

describe("verifyOtp's profile write", () => {
  it("flow a: writes both names and the birth-date placeholder, then the email", async () => {
    await verifyOtp("ch", "123456", {
      firstName: "Ada",
      lastName: "",
      email: "ada@example.com",
      ageConfirmed: true,
    });
    expect(calls().slice(2)).toStrictEqual([
      {
        route: "PATCH /v1/me/profile",
        body: { first_name: "Ada", last_name: "", date_of_birth: "2005-01-01" },
      },
      { route: "POST /v1/me/email", body: { email: "ada@example.com" } },
    ]);
  });

  /* WEB-CONTRACT-2026-12-23 §6: the first name before the claim, and no
     POST /v1/me/email - the claim adds the verified email itself. */
  it("flow b: writes the first name (and placeholder) only, and no email", async () => {
    await verifyOtp("ch", "123456", { firstName: "Sam", ageConfirmed: true });
    expect(calls().slice(2)).toStrictEqual([
      { route: "PATCH /v1/me/profile", body: { first_name: "Sam", date_of_birth: "2005-01-01" } },
    ]);
  });

  it("flow b with no first name: writes no blank name", async () => {
    await verifyOtp("ch", "123456", { firstName: "  ", ageConfirmed: true });
    expect(calls().slice(2)).toStrictEqual([
      { route: "PATCH /v1/me/profile", body: { date_of_birth: "2005-01-01" } },
    ]);
  });
});

/*
 * QA CR-4: contract §6 puts the first name on the profile BEFORE the claim, because the
 * claim starts the HubSpot sync that would otherwise blank it. A failed write used to be
 * swallowed, and the claim went ahead regardless. Now the verify says whether the write
 * landed, and the claim can make it again first.
 */
describe("verifyOtp reports whether the profile write landed (QA CR-4)", () => {
  const failPatch = (status: number) => {
    const routes = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      init?.method === "PATCH"
        ? new Response(JSON.stringify({ error: "INTERNAL", message: "x" }), { status })
        : routes(url, init),
    );
  };

  it("says so when it landed", async () => {
    const result = await verifyOtp("ch", "123456", { firstName: "Sam", ageConfirmed: true });
    expect(result).toStrictEqual({ ok: true, quizAlreadyTaken: false, profileSaved: true });
  });

  it("is still a verified code when the write failed - and says the write is outstanding", async () => {
    failPatch(500);
    const result = await verifyOtp("ch", "123456", { firstName: "Sam", ageConfirmed: true });
    expect(result).toStrictEqual({ ok: true, quizAlreadyTaken: false, profileSaved: false });
  });

  it("counts nothing to write as written", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url.replace(API, "")}`;
      if (key === "POST /v1/auth/otp/verify") {
        return new Response(JSON.stringify({ access_token: "at", refresh_token: "rt", expires_in: 900 }), { status: 200 });
      }
      if (key === "GET /v1/me") {
        return new Response(JSON.stringify({ ...ME, person: { ...ME.person, date_of_birth: "1990-01-01" } }), { status: 200 });
      }
      throw new Error(`unexpected ${key}`);
    });
    const result = await verifyOtp("ch", "123456", { firstName: "", ageConfirmed: true });
    expect(result).toStrictEqual({ ok: true, quizAlreadyTaken: false, profileSaved: true });
  });

  it("flow a is unchanged: a failed write still skips the email, and the code still verifies", async () => {
    failPatch(500);
    const result = await verifyOtp("ch", "123456", {
      firstName: "Ada",
      lastName: "",
      email: "ada@example.com",
      ageConfirmed: true,
    });
    expect(result.ok).toBe(true);
    expect(calls().map((c) => c.route)).not.toContain("POST /v1/me/email");
  });
});

describe("retryProfileWrite, before flow b's claim (QA CR-4)", () => {
  beforeEach(async () => {
    /* A signed-in session, as after the code. */
    await verifyOtp("ch", "123456", { firstName: "Sam", ageConfirmed: true });
    fetchMock.mockClear();
  });

  it("writes the first name again and reports it saved", async () => {
    expect(await retryProfileWrite({ firstName: "Sam", ageConfirmed: true })).toBe("saved");
    expect(calls()).toStrictEqual([
      { route: "GET /v1/me", body: undefined },
      { route: "PATCH /v1/me/profile", body: { first_name: "Sam", date_of_birth: "2005-01-01" } },
    ]);
  });

  it("reports a failure, for the claim to wait on", async () => {
    const routes = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      init?.method === "PATCH"
        ? new Response(JSON.stringify({ error: "INTERNAL", message: "x" }), { status: 503 })
        : routes(url, init),
    );
    expect(await retryProfileWrite({ firstName: "Sam", ageConfirmed: true })).toBe("failed");
  });

  it.each([400, 403, 409, 422])(
    "reports a %i as rejected, a refusal that a retry won't change",
    async (status) => {
      const routes = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
        init?.method === "PATCH"
          ? new Response(JSON.stringify({ error: "VALIDATION_FAILED", message: "x" }), { status })
          : routes(url, init),
      );
      expect(await retryProfileWrite({ firstName: "Sam", ageConfirmed: true })).toBe("rejected");
    },
  );

  it.each([408, 429, 500])("reports a %i as failed, worth another try", async (status) => {
    const routes = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) =>
      init?.method === "PATCH"
        ? new Response(JSON.stringify({ error: "BUSY", message: "x" }), { status })
        : routes(url, init),
    );
    expect(await retryProfileWrite({ firstName: "Sam", ageConfirmed: true })).toBe("failed");
  });

  it("reports a network error as failed", async () => {
    const routes = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") throw new TypeError("Failed to fetch");
      return routes(url, init);
    });
    expect(await retryProfileWrite({ firstName: "Sam", ageConfirmed: true })).toBe("failed");
  });

  it("reports a session that can't be renewed as signed out", async () => {
    const routes = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (init?.method === "PATCH") {
        return new Response(JSON.stringify({ error: "UNAUTHORISED", message: "x" }), { status: 401 });
      }
      if (String(url).endsWith("/v1/auth/refresh")) {
        return new Response(JSON.stringify({ error: "UNAUTHORISED", message: "x" }), { status: 401 });
      }
      return routes(url, init);
    });
    expect(await retryProfileWrite({ firstName: "Sam", ageConfirmed: true })).toBe("signed-out");
  });
});
