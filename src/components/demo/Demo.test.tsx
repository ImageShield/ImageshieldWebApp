import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsentManager } from "@/components/consent/ConsentManager";
import { ShareScoreButton } from "@/components/score/ShareScoreButton";
import { writeConsent } from "@/lib/consent";
import { call } from "@/lib/api-client";
import { endDemo, inDemo, startDemo } from "@/lib/demo/demo";
import quiz from "@/lib/demo/quiz.json";
import { DemoBanner } from "./DemoBanner";
import { DemoInbox } from "./DemoInbox";

vi.mock("next/script", () => ({
  default: ({ id }: { id: string }) => <div hidden data-script={id} />,
}));
vi.mock("next/navigation", () => ({ usePathname: () => null }));

const fetchMock = vi.fn();
const assign = vi.fn();

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(new Response("{}", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("location", { ...window.location, assign });
});

afterEach(() => {
  cleanup();
  endDemo();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
  assign.mockReset();
  document.cookie = "imageshield_consent=; Max-Age=0; Path=/";
});

const scripts = () => document.querySelectorAll("[data-script]").length;

describe("DemoBanner", () => {
  it("draws nothing for a real visitor", () => {
    const { container } = render(<DemoBanner />);
    expect(container.innerHTML).toBe("");
  });

  it("says it is a demo, gives the code and leaves cleanly", () => {
    startDemo("b");
    render(<DemoBanner />);
    const strip = screen.getByRole("region", { name: "Demo mode" });
    expect(strip.textContent).toContain("sample data, nothing is sent");
    expect(strip.textContent).toContain("Flow B: email first");
    expect(strip.textContent).toContain("123456");
    expect(screen.getByRole("link", { name: "Demo inbox" }).getAttribute("href")).toBe("/demo/inbox");

    fireEvent.click(screen.getByRole("button", { name: "Exit demo" }));
    expect(inDemo()).toBe(false);
    expect(assign).toHaveBeenCalledWith("/");
  });

  it("closes the strip and stays in the demo", () => {
    startDemo("a");
    const { container } = render(<DemoBanner />);

    fireEvent.click(screen.getByRole("button", { name: "Close demo banner" }));
    expect(container.innerHTML).toBe("");
    expect(inDemo()).toBe(true);
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("DemoInbox", () => {
  it("verifies flow b's email from the inbox, and shows no follow-up email", async () => {
    startDemo("b");
    const answers = Object.fromEntries(quiz.questions.map((q) => [q.key, q.options[1]]));
    const { resume_code } = await call<{ resume_code: string }>("POST", "/v1/quiz/saved-answers", {
      body: { quiz_version: quiz.quiz_version, answers, email: "sam@example.com" },
    });
    render(<DemoInbox />);

    expect(screen.queryByText("Come back and finish")).toBeNull();
    expect(screen.queryByRole("link", { name: "Continue" })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Verify my email address" }));
    });
    expect(screen.getByRole("status").textContent).toContain("Email verified.");
    expect(screen.getByRole("link", { name: "Back to the quiz" }).getAttribute("href")).toBe(
      "/preview",
    );
    const { status } = await call<{ status: string }>("POST", "/v1/quiz/saved-answers/check", {
      body: { resume_code },
    });
    expect(status).toBe("ready");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("points a browser with no demo at the start", () => {
    render(<DemoInbox />);
    expect(screen.getByRole("link", { name: "Start one" }).getAttribute("href")).toBe("/demo");
  });
});

describe("what a demo turns off", () => {
  it("loads no tracking scripts, whatever was consented to", () => {
    writeConsent({ analytics: true, marketing: true });
    const real = render(<ConsentManager>page</ConsentManager>);
    expect(scripts()).toBeGreaterThan(0);
    real.unmount();

    startDemo("a");
    render(<ConsentManager>page</ConsentManager>);
    expect(scripts()).toBe(0);
  });

  it("hides the share button and fetches no poster", () => {
    startDemo("a");
    const { container } = render(<ShareScoreButton score={62} band="moderate risk" />);
    expect(container.innerHTML).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the share button for a real visitor", () => {
    render(<ShareScoreButton score={62} band="moderate risk" />);
    expect(screen.getByRole("button")).toBeTruthy();
  });
});
