import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentFlow, forcedFlow } from "./flow";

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

  it("still lets ?flow=b force flow b for testing, and keeps it", () => {
    expect(currentFlow("?flow=b", () => 0.1)).toBe("b");
    expect(currentFlow("", () => 0.1)).toBe("b");
  });
});
