import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { countedFlow, currentFlow, forcedFlow, keepFlow, knownFlow } from "./flow";

const KEY = "imageshield.flow.v1";

beforeEach(() => {
  window.localStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("knownFlow", () => {
  it("has none for a new visitor, who is shown flow a and has nothing stored", () => {
    expect(knownFlow("")).toBeNull();
    expect(currentFlow("")).toBe("a");
    expect(window.localStorage.length).toBe(0);
  });

  it.each(["a", "b"] as const)("is the kept flow %s for a returning visitor", (flow) => {
    keepFlow(flow);
    expect(knownFlow("")).toBe(flow);
    expect(currentFlow("")).toBe(flow);
  });

  it("lets ?flow= force either flow, and keeps the forced one for the next screen", () => {
    keepFlow("a");
    expect(currentFlow("?flow=b")).toBe("b");
    expect(currentFlow("")).toBe("b");
    expect(currentFlow("?flow=A")).toBe("a");
    expect(window.localStorage.getItem(KEY)).toBe("a");
  });

  it("ignores a ?flow= that is neither a nor b", () => {
    expect(knownFlow("?flow=c")).toBeNull();
    expect(forcedFlow("?flow=")).toBeNull();
  });

  it("ignores anything else it finds stored", () => {
    window.localStorage.setItem(KEY, "control");
    expect(knownFlow("")).toBeNull();
  });
});

describe("countedFlow", () => {
  it("is null outside the test: the split off", () => {
    keepFlow("b");
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "");
    expect(countedFlow()).toBeNull();
  });

  it("is the flow a visitor was given, and null before there is one", () => {
    expect(countedFlow()).toBeNull();
    keepFlow("b");
    expect(countedFlow()).toBe("b");
  });

  it("is null once ?flow= has forced it, on later screens too", () => {
    currentFlow("?flow=b");
    expect(currentFlow("")).toBe("b");
    expect(countedFlow()).toBeNull();
  });

  it("is null when ?flow= names the flow the browser already had", () => {
    keepFlow("b");
    currentFlow("?flow=b");
    expect(countedFlow()).toBeNull();
  });
});

describe("with the split switched off", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "");
  });

  it("puts everyone in flow a, and stores nothing, so switching on later still splits them", () => {
    expect(currentFlow("")).toBe("a");
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  /* QA F-01: off is a kill switch. A leaked tester link must not put a real visitor
     into flow b, and switching off must take back everyone already in it. */
  it("ignores ?flow=b: the URL can't turn flow b on", () => {
    expect(currentFlow("?flow=b")).toBe("a");
    expect(currentFlow("")).toBe("a");
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("ignores a stored b, so switching off moves those visitors back to flow a", () => {
    window.localStorage.setItem(KEY, "b");
    expect(currentFlow("")).toBe("a");
    expect(currentFlow("?flow=b")).toBe("a");
  });

  it("leaves the stored assignment alone, so switching back on returns each visitor to theirs", () => {
    window.localStorage.setItem(KEY, "b");
    currentFlow("?flow=a");
    expect(window.localStorage.getItem(KEY)).toBe("b");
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
    expect(currentFlow("")).toBe("a");
    expect(currentFlow("?flow=b")).toBe("a");
  });

  it("is flow a when the pick can't be stored, rather than a fresh pick on every call", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(currentFlow("")).toBe("a");
    expect(currentFlow("?flow=b")).toBe("a");
    expect(currentFlow("")).toBe("a");
  });
});
