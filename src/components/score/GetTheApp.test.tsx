import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAttributionLoad } from "@/lib/attribution";
import { writeConsent } from "@/lib/consent";
import { writeFunnel } from "@/lib/funnel-state";
import { setEmailNotice } from "@/lib/saved-answers";
import { GetTheApp } from "./GetTheApp";

const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => nav }));

const fetchMock = vi.fn();

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  resetAttributionLoad();
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
  window.localStorage.setItem("imageshield.flow.v1", "b");
  writeFunnel({ phone: "+15555550101", scoredAnswers: "[]", linkTexted: true });
  setEmailNotice(null);
  nav.replace.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("dataLayer", []);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("the get the app screen (contract §6)", () => {
  it("says a link was texted to the number they typed, and sends nothing itself", () => {
    const { container } = render(<GetTheApp />);
    expect(
      screen.getByRole("heading", { name: "One last step: get the free ImageShield app" }),
    ).toBeTruthy();
    expect(container.textContent).toContain(
      "We've texted a link to +15555550101. Open it on your phone to get the free app.",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("points both store buttons at the API's page, without the number", () => {
    render(<GetTheApp />);
    for (const name of [/App Store/, /Google Play/]) {
      expect(screen.getByRole("link", { name }).getAttribute("href")).toBe(
        "https://test.imageshield.com/public/app",
      );
    }
  });

  it("lists what the app gives them and offers no full report", () => {
    const { container } = render(<GetTheApp />);
    expect(screen.getByRole("list", { name: /In the app/ }).querySelectorAll("li")).toHaveLength(3);
    expect(container.textContent).not.toMatch(/full report/i);
    expect(container.querySelector('a[href="/score"]')).toBeNull();
  });

  it("does not claim a text when none was sent", () => {
    writeFunnel({ linkTexted: undefined });
    const { container } = render(<GetTheApp />);
    expect(container.textContent).not.toContain("texted a link");
    expect(container.textContent).not.toContain("Didn't get the text?");
    expect(screen.getByRole("link", { name: /App Store/ })).toBeTruthy();
  });

  it("says when the email belongs to another account", () => {
    setEmailNotice("in_use");
    render(<GetTheApp />);
    expect(screen.getByRole("status").textContent).toContain("already on another ImageShield account");
  });

  it("sends the Lead conversion, once", () => {
    writeConsent({ analytics: true, marketing: false });
    render(<GetTheApp />);
    cleanup();
    render(<GetTheApp />);
    const events = (window as Window & { dataLayer?: Record<string, unknown>[] }).dataLayer ?? [];
    expect(events.filter((e) => e.event === "score_shown")).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain("5555550101");
  });

  it("opened with no quiz finished, goes to the quiz", async () => {
    writeFunnel({ scoredAnswers: undefined });
    render(<GetTheApp />);
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/quiz"));
    expect(screen.queryByText(/One last step/)).toBeNull();
  });
});
