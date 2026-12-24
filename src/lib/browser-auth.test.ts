import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyOtp } from "./browser-auth";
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
