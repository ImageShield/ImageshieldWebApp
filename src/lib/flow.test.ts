import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentFlow, forcedFlow, joinFlowB } from "./flow";

const KEY = "imageshield.flow.v1";

beforeEach(() => {
  window.localStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("currentFlow", () => {
  it("picks a on a low draw and b on a high one, 50/50", () => {
    expect(currentFlow("", () => 0.49)).toBe("a");
    window.localStorage.clear();
    expect(currentFlow("", () => 0.5)).toBe("b");
  });

  it("keeps the first pick in localStorage, so a returning visitor gets the same flow", () => {
    expect(currentFlow("", () => 0.9)).toBe("b");
    expect(window.localStorage.getItem(KEY)).toBe("b");
    expect(currentFlow("", () => 0.1)).toBe("b");
  });

  it("lets ?flow= force either flow, and keeps the forced one for the next screen", () => {
    expect(currentFlow("", () => 0.1)).toBe("a");
    expect(currentFlow("?flow=b", () => 0.1)).toBe("b");
    expect(currentFlow("", () => 0.1)).toBe("b");
    expect(currentFlow("?flow=A", () => 0.9)).toBe("a");
    expect(window.localStorage.getItem(KEY)).toBe("a");
  });

  it("ignores a ?flow= that is neither a nor b", () => {
    expect(currentFlow("?flow=c", () => 0.9)).toBe("b");
    expect(forcedFlow("?flow=")).toBeNull();
  });

  it("stores only a or b, and replaces anything else it finds", () => {
    window.localStorage.setItem(KEY, "control");
    expect(currentFlow("", () => 0.1)).toBe("a");
    expect(window.localStorage.getItem(KEY)).toBe("a");
  });
});

describe("with the split switched off", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "");
  });

  it("puts everyone in flow a, and stores nothing, so switching on later still splits them", () => {
    expect(currentFlow("", () => 0.99)).toBe("a");
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  /* QA F-01: off is a kill switch. A leaked tester link must not put a real visitor
     into flow b, and switching off must take back everyone already in it. */
  it("ignores ?flow=b: the URL can't turn flow b on", () => {
    expect(currentFlow("?flow=b", () => 0.1)).toBe("a");
    expect(currentFlow("", () => 0.1)).toBe("a");
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("ignores a stored b, so switching off moves those visitors back to flow a", () => {
    window.localStorage.setItem(KEY, "b");
    expect(currentFlow("", () => 0.9)).toBe("a");
    expect(currentFlow("?flow=b", () => 0.9)).toBe("a");
  });

  it("leaves the stored assignment alone, so switching back on returns each visitor to theirs", () => {
    window.localStorage.setItem(KEY, "b");
    currentFlow("?flow=a", () => 0.1);
    expect(window.localStorage.getItem(KEY)).toBe("b");
  });
});

describe("with flow b by link only", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "link");
  });

  it("puts a visitor without the link in flow a, whatever the draw, and stores nothing", () => {
    expect(currentFlow("", () => 0.99)).toBe("a");
    expect(window.localStorage.length).toBe(0);
  });

  it("keeps ?flow=b for the next screens, until ?flow=a", () => {
    expect(currentFlow("?flow=b")).toBe("b");
    expect(currentFlow("")).toBe("b");
    expect(currentFlow("?flow=a")).toBe("a");
    expect(currentFlow("")).toBe("a");
  });

  it("lets the continue link join flow b", () => {
    expect(joinFlowB()).toBe(true);
    expect(currentFlow("")).toBe("b");
  });

  it("puts a browser the split gave b in flow a, and leaves that assignment alone", () => {
    window.localStorage.setItem(KEY, "b");
    expect(currentFlow("")).toBe("a");
    expect(window.localStorage.getItem(KEY)).toBe("b");
  });

  it("does not carry a link visitor into flow b once the switch is off", () => {
    currentFlow("?flow=b");
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "");
    expect(currentFlow("")).toBe("a");
    expect(joinFlowB()).toBe(false);
  });
});

/* QA F-06: flow b keeps its progress in localStorage. Where that can't be kept, flow
   b can only dead-end, so the browser is in flow a. */
describe("without working localStorage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("is flow a when localStorage throws, even with ?flow=b", () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    expect(currentFlow("", () => 0.9)).toBe("a");
    expect(currentFlow("?flow=b", () => 0.9)).toBe("a");
  });

  it("is flow a when the pick can't be stored, rather than a fresh pick on every call", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(currentFlow("", () => 0.9)).toBe("a");
    expect(currentFlow("?flow=b", () => 0.9)).toBe("a");
    expect(currentFlow("", () => 0.9)).toBe("a");
  });
});
