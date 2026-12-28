import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeConsent } from "./consent";

const fetchMock = vi.fn();

/** The module reads its form ID at load, so each test loads it fresh. */
async function load(formId: string | undefined) {
  vi.resetModules();
  if (formId === undefined) vi.stubEnv("NEXT_PUBLIC_HUBSPOT_EMAIL_FORM_ID", "");
  else vi.stubEnv("NEXT_PUBLIC_HUBSPOT_EMAIL_FORM_ID", formId);
  return import("./hubspot-form");
}

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  document.cookie = "hubspotutk=utk-123; Path=/";
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  document.cookie = "imageshield_consent=; Max-Age=0; Path=/";
  document.cookie = "hubspotutk=; Max-Age=0; Path=/";
});

describe("submitEmailForm", () => {
  it("sends the name, email and flow to the configured form", async () => {
    writeConsent({ analytics: false, marketing: true });
    const { submitEmailForm } = await load("form-guid-1");
    expect(await submitEmailForm({ firstName: "Sam", lastName: "Rivera", email: "sam@example.com", flow: "b" })).toBe(true);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      "https://api.hsforms.com/submissions/v3/integration/submit/20495177/form-guid-1",
    );
    const body = JSON.parse(init.body);
    expect(body.fields).toStrictEqual([
      { objectTypeId: "0-1", name: "firstname", value: "Sam" },
      { objectTypeId: "0-1", name: "lastname", value: "Rivera" },
      { objectTypeId: "0-1", name: "email", value: "sam@example.com" },
      { objectTypeId: "0-1", name: "imageshield_quiz_flow", value: "b" },
    ]);
    expect(body.context.hutk).toBe("utk-123");
    expect(body.context.pageUri).not.toContain("?");
  });

  it("leaves out a blank last name and a flow there is none to report", async () => {
    writeConsent({ analytics: false, marketing: true });
    const { submitEmailForm } = await load("form-guid-1");
    await submitEmailForm({ firstName: "Sam", lastName: "", email: "sam@example.com", flow: null });
    const names = JSON.parse(fetchMock.mock.calls[0][1].body).fields.map(
      (f: { name: string }) => f.name,
    );
    expect(names).toStrictEqual(["firstname", "email"]);
  });

  it("sends nothing without marketing consent - the banner promises it", async () => {
    writeConsent({ analytics: true, marketing: false });
    const { submitEmailForm } = await load("form-guid-1");
    expect(await submitEmailForm({ firstName: "Sam", lastName: "Rivera", email: "sam@example.com", flow: "b" })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends nothing until the form is set up", async () => {
    writeConsent({ analytics: true, marketing: true });
    const { submitEmailForm } = await load(undefined);
    expect(await submitEmailForm({ firstName: "Sam", lastName: "Rivera", email: "sam@example.com", flow: "b" })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports a refused submission as not sent", async () => {
    writeConsent({ analytics: false, marketing: true });
    fetchMock.mockResolvedValue(new Response("{}", { status: 400 }));
    const { submitEmailForm } = await load("form-guid-1");
    expect(await submitEmailForm({ firstName: "Sam", lastName: "Rivera", email: "sam@example.com", flow: "b" })).toBe(false);
  });
});

describe("noteEmailVerified", () => {
  const SAVED = {
    code: "secret-resume-code",
    expiresAt: "2099-01-01T00:00:00.000Z",
    firstName: "Sam",
    lastName: "Rivera",
    email: "sam@example.com",
  };

  it("sends HubSpot the form once per code, and never the code", async () => {
    writeConsent({ analytics: false, marketing: true });
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
    await load("form-guid-1");
    const { noteEmailVerified, readSaved, writeSaved } = await import("./saved-answers");
    window.localStorage.clear();
    window.localStorage.setItem("imageshield.flow.v1", "b");
    writeSaved(SAVED);

    noteEmailVerified(readSaved()!);
    noteEmailVerified(readSaved()!);
    await vi.waitFor(() => expect(readSaved()?.hubspotSent).toBe(true));
    noteEmailVerified(readSaved()!);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(fetchMock.mock.calls[0])).not.toContain("secret-resume-code");
    const { fields } = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(fields).toContainEqual({ objectTypeId: "0-1", name: "lastname", value: "Rivera" });
    expect(fields).toContainEqual({
      objectTypeId: "0-1",
      name: "imageshield_quiz_flow",
      value: "b",
    });
  });

  it("sends the contact without the flow when ?flow= forced it", async () => {
    writeConsent({ analytics: false, marketing: true });
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
    await load("form-guid-1");
    const { currentFlow } = await import("./flow");
    const { noteEmailVerified, readSaved, writeSaved } = await import("./saved-answers");
    window.localStorage.clear();
    currentFlow("?flow=b");
    writeSaved(SAVED);

    noteEmailVerified(readSaved()!);
    await vi.waitFor(() => expect(readSaved()?.hubspotSent).toBe(true));
    expect(fetchMock.mock.calls[0][1].body).toContain("sam@example.com");
    expect(fetchMock.mock.calls[0][1].body).not.toContain("imageshield_quiz_flow");
  });

  it("tries again on a later visit when the send failed", async () => {
    writeConsent({ analytics: false, marketing: true });
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 500 }));
    await load("form-guid-1");
    const { noteEmailVerified, readSaved, writeSaved } = await import("./saved-answers");
    window.localStorage.clear();
    writeSaved(SAVED);

    noteEmailVerified(readSaved()!);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(readSaved()?.hubspotSent).toBeUndefined();
  });
});
