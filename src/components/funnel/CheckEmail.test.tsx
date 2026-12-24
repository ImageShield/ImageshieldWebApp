import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeFunnel } from "@/lib/funnel-state";
import { readSaved, writeSaved } from "@/lib/saved-answers";
import { CheckEmail, POLL_FOR_MS, POLL_MS } from "./CheckEmail";

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));
vi.mock("@/lib/use-quiz-definition", () => ({ invalidateQuizDefinition: vi.fn() }));

const fetchMock = vi.fn();
let statuses: string[] = [];
let resends: Array<{ status: number; body: unknown }> = [];

const calls = (path: string) =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith(path));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
  window.localStorage.setItem("imageshield.flow.v1", "b");
  writeSaved({ code: "rc-1", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "sam@gmail.com" });
  writeFunnel({ answers: { age: "18-24" } });
  statuses = [];
  resends = [];
  nav.push.mockReset();
  nav.replace.mockReset();
  fetchMock.mockReset().mockImplementation(async (url: string) => {
    if (url.endsWith("/check")) {
      return new Response(JSON.stringify({ status: statuses.shift() ?? "unverified" }), { status: 200 });
    }
    if (url.endsWith("/resend")) {
      const reply = resends.shift() ?? { status: 200, body: { status: "sent" } };
      return new Response(JSON.stringify(reply.body), { status: reply.status });
    }
    throw new Error(`unexpected ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  setVisibility("visible");
});

let visibility: DocumentVisibilityState = "visible";
Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
function setVisibility(next: DocumentVisibilityState) {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

/** /check answers only when the test says so: a request still on the wire. */
function holdChecks() {
  const waiting: Array<(status: string) => void> = [];
  fetchMock.mockImplementation((url: string) => {
    if (!url.endsWith("/check")) throw new Error(`unexpected ${url}`);
    return new Promise((done) => {
      waiting.push((status) => done(new Response(JSON.stringify({ status }), { status: 200 })));
    });
  });
  return {
    inFlight: () => waiting.length,
    answer: async (status = "unverified") => {
      const next = waiting.shift();
      await act(async () => {
        next?.(status);
        await Promise.resolve();
        await Promise.resolve();
      });
    },
  };
}

async function mount() {
  render(<CheckEmail />);
  await act(async () => {
    await Promise.resolve();
  });
}
const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe("CheckEmail polling lifecycle (QA F-05)", () => {
  it("one request at a time: coming back to the page during a check starts no second one", async () => {
    const wire = holdChecks();
    await mount();
    await tick(POLL_MS);
    expect(calls("/check")).toHaveLength(1);
    await act(async () => {
      setVisibility("hidden");
      setVisibility("visible");
      setVisibility("hidden");
      setVisibility("visible");
    });
    expect(calls("/check")).toHaveLength(1);
    await wire.answer();
    await tick(POLL_MS);
    await wire.answer();
    await tick(POLL_MS);
    await wire.answer();
    await tick(POLL_MS);
    /* One chain: one more check per interval, never two. */
    expect(calls("/check")).toHaveLength(4);
  });

  it("stops asking while the page is hidden, including the check already scheduled", async () => {
    await mount();
    await act(async () => setVisibility("hidden"));
    await tick(POLL_MS * 3);
    expect(calls("/check")).toHaveLength(0);
  });

  it("does nothing with an answer that arrives after the page has gone", async () => {
    const wire = holdChecks();
    await mount();
    await tick(POLL_MS);
    cleanup();
    await wire.answer("ready");
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("asks no more once the page has gone", async () => {
    await mount();
    await tick(POLL_MS);
    const before = calls("/check").length;
    cleanup();
    await tick(POLL_MS * 3);
    expect(calls("/check")).toHaveLength(before);
  });
});

describe("CheckEmail", () => {
  it("names the address and offers the right mail button, in a new tab", async () => {
    await mount();
    expect(screen.getByText("sam@gmail.com")).toBeTruthy();
    const open = screen.getByRole("link", { name: "Open Gmail" }) as HTMLAnchorElement;
    expect(open.href).toBe("https://mail.google.com/");
    expect(open.target).toBe("_blank");
    expect(screen.getByText("Keep this page open. After you open the link, come back here.")).toBeTruthy();
  });

  it("has no button for an address it doesn't know", async () => {
    writeSaved({ code: "rc-1", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email: "sam@example.org" });
    await mount();
    expect(screen.queryByRole("link", { name: /^Open / })).toBeNull();
    expect(screen.getByText("Open the email from ImageShield in your inbox.")).toBeTruthy();
  });

  it("asks every 3 seconds, and shows the score once the link is opened", async () => {
    statuses = ["unverified", "ready"];
    await mount();
    await tick(POLL_MS);
    expect(calls("/check")).toHaveLength(1);
    expect(nav.replace).not.toHaveBeenCalled();
    await tick(POLL_MS);
    expect(calls("/check")).toHaveLength(2);
    expect(nav.replace).toHaveBeenCalledWith("/preview");
  });

  it("asks at once when the page becomes visible again", async () => {
    statuses = ["ready"];
    await mount();
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    await tick(0);
    expect(nav.replace).toHaveBeenCalledWith("/preview");
  });

  it("drops the code and starts the quiz when it is gone", async () => {
    statuses = ["gone"];
    await mount();
    await tick(POLL_MS);
    expect(readSaved()).toBeNull();
    expect(nav.replace).toHaveBeenCalledWith("/quiz/questions");
  });

  it("stops after 30 minutes and offers a button that checks once", async () => {
    await mount();
    await tick(POLL_FOR_MS + POLL_MS);
    const asked = calls("/check").length;
    await tick(POLL_MS * 3);
    expect(calls("/check")).toHaveLength(asked);

    statuses = ["ready"];
    fireEvent.click(screen.getByRole("button", { name: "I've opened the link" }));
    await tick(0);
    expect(nav.replace).toHaveBeenCalledWith("/preview");
  });

  it("holds the resend for 30 seconds after each send", async () => {
    await mount();
    const button = () => screen.getByRole("button", { name: /Send it again/ }) as HTMLButtonElement;
    expect(button().disabled).toBe(true);
    /* A second at a time: each step of the countdown is scheduled after a render. */
    for (let s = 0; s < 30; s += 1) await tick(1000);
    expect(button().disabled).toBe(false);
    fireEvent.click(button());
    await tick(0);
    expect(calls("/resend")).toHaveLength(1);
    expect(JSON.parse(String(calls("/resend")[0][1].body))).toStrictEqual({ resume_code: "rc-1" });
    expect(screen.getByText("We've sent it again.")).toBeTruthy();
    expect(button().disabled).toBe(true);
  });

  it("offers Change email while the answers are in the tab, and Start again when not", async () => {
    await mount();
    expect(screen.getByRole("link", { name: "Change email" }).getAttribute("href")).toBe("/email");
    cleanup();

    writeFunnel({ answers: {} });
    await mount();
    expect(screen.queryByRole("link", { name: "Change email" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Start again" }));
    expect(readSaved()).toBeNull();
    expect(nav.replace).toHaveBeenCalledWith("/quiz/questions");
  });

  it("sends a browser with no code back to the email step", async () => {
    window.localStorage.removeItem("imageshield.saved-answers.v1");
    await mount();
    expect(nav.replace).toHaveBeenCalledWith("/email");
  });
});

/*
 * The screen as laid out for the stakeholder round: the address with the way to change
 * it beside it (as the code screen shows the number), three numbered steps in the
 * email's own words, a webmail button for the addresses it knows, and the resend's
 * sending, sent and failed states. The polling and resend logic above is unchanged.
 */
describe("CheckEmail layout and feedback", () => {
  const releaseResend = async () => {
    for (let s = 0; s < 30; s += 1) await tick(1000);
  };
  const resendButton = () => screen.getByRole("button", { name: /Send it again|Sending/ }) as HTMLButtonElement;

  it("says where the link went, with Change email right beside the address", async () => {
    await mount();
    const line = screen.getByText("sam@gmail.com").closest("p")!;
    expect(line.textContent).toMatch(/We've sent a link to sam@gmail\.com\. Open it to see your score\./);
    expect(line.querySelector('a[href="/email"]')?.textContent).toBe("Change email");
  });

  it("lists what to do in three steps, in the email's own words, and where else to look", async () => {
    await mount();
    const steps = screen.getAllByRole("listitem");
    expect(steps).toHaveLength(3);
    expect(steps[0].textContent).toContain("Verify your email address for ImageShield");
    expect(steps[1].textContent).toContain("Verify my email address");
    expect(steps[2].textContent).toContain("Keep this page open. After you open the link, come back here.");
    expect(screen.getByText(/Check your spam or junk folder/)).toBeTruthy();
  });

  it.each([
    ["sam@outlook.com", "Open Outlook", "https://outlook.live.com/mail/"],
    ["sam@yahoo.com", "Open Yahoo Mail", "https://mail.yahoo.com/"],
    ["sam@icloud.com", "Open iCloud Mail", "https://www.icloud.com/mail"],
    ["Sam@GoogleMail.com", "Open Gmail", "https://mail.google.com/"],
  ])("offers the right webmail for %s, in a new tab that says so", async (email, label, href) => {
    writeSaved({ code: "rc-1", expiresAt: "2099-01-01T00:00:00.000Z", firstName: "Sam", email });
    await mount();
    const open = screen.getByRole("link", { name: label }) as HTMLAnchorElement;
    expect(open.href).toBe(href);
    expect(open.target).toBe("_blank");
    expect(open.rel).toContain("noopener");
    expect(document.getElementById(open.getAttribute("aria-describedby")!)?.textContent).toBe("Opens in a new tab");
  });

  it("shows it is waiting, and after 30 minutes says it stopped, keeping the mail button", async () => {
    await mount();
    expect(screen.getByText("Waiting for you to open the link…")).toBeTruthy();
    await tick(POLL_FOR_MS + POLL_MS);
    expect(screen.queryByText("Waiting for you to open the link…")).toBeNull();
    expect(screen.getByText(/We've stopped checking by ourselves/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "I've opened the link" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Gmail" })).toBeTruthy();
  });

  it("shows Sending… while a resend is on its way, then that it was sent", async () => {
    let answer: (r: Response) => void = () => {};
    await mount();
    await releaseResend();
    fetchMock.mockImplementation((url: string) =>
      url.endsWith("/resend")
        ? new Promise<Response>((done) => (answer = done))
        : Promise.resolve(new Response(JSON.stringify({ status: "unverified" }), { status: 200 })),
    );
    fireEvent.click(resendButton());
    await tick(0);
    expect(resendButton().textContent).toBe("Sending…");
    expect(resendButton().getAttribute("aria-busy")).toBe("true");
    expect(resendButton().disabled).toBe(true);
    await act(async () => {
      answer(new Response(JSON.stringify({ status: "sent" }), { status: 200 }));
      await Promise.resolve();
    });
    await tick(0);
    expect(screen.getByText("We've sent it again.")).toBeTruthy();
    expect(resendButton().textContent).toMatch(/Send it again in \d+s/);
  });

  it.each([
    [429, { error: "RATE_LIMITED", message: "x", retry_after: 600 }, "Too many attempts. Try again in 10 minutes."],
    [502, { error: "EMAIL_DELIVERY_FAILED", message: "x" }, "We couldn't send the email. Try again in a minute."],
  ])("says why a resend failed (%s), as an alert", async (status, body, message) => {
    resends = [{ status, body }];
    await mount();
    await releaseResend();
    fireEvent.click(resendButton());
    await tick(0);
    expect(screen.getByRole("alert").textContent).toBe(message);
    expect(resendButton().disabled).toBe(false);
  });
});

describe("CheckEmail with no answers in the tab", () => {
  it("puts Start again where Change email was, beside the address", async () => {
    writeFunnel({ answers: {} });
    await mount();
    const line = screen.getByText("sam@gmail.com").closest("p")!;
    expect(line.querySelector("button")?.textContent).toBe("Start again");
  });
});

describe("CheckEmail, unchanged edge", () => {
  it("still sends a browser with no code back to the email step", async () => {
    window.localStorage.removeItem("imageshield.saved-answers.v1");
    await mount();
    expect(nav.replace).toHaveBeenCalledWith("/email");
  });
});
