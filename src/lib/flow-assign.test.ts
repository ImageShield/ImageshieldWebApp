import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ASSIGN_TIMEOUT_MS, assignFlow } from "./flow-assign";

const KEY = "imageshield.flow.v1";
const fetchMock = vi.fn();
const answer = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

beforeEach(() => {
  window.localStorage.clear();
  vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "on");
  vi.stubEnv("NEXT_PUBLIC_IMAGESHIELD_API_URL", "https://api.test");
  fetchMock.mockReset().mockImplementation(async () => answer({ flow: "b" }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("assignFlow", () => {
  it.each(["a", "b"])("keeps the flow %s the API hands out", async (flow) => {
    fetchMock.mockImplementation(async () => answer({ flow }));
    expect(await assignFlow()).toBe(flow);
    expect(window.localStorage.getItem(KEY)).toBe(flow);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.test/v1/quiz/flow");
    expect(init.method).toBe("POST");
    expect(init.body).toBe("{}");
    expect(init.headers["Content-Type"]).toBe("application/json");
    expect(init.headers).not.toHaveProperty("Authorization");
  });

  it("never asks again while a flow is kept", async () => {
    await assignFlow();
    await assignFlow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("shares one request between concurrent calls", async () => {
    expect(await Promise.all([assignFlow(), assignFlow()])).toStrictEqual(["b", "b"]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["the route isn't deployed", async () => answer({ error: "NOT_FOUND", message: "no route" }, 404)],
    ["the API is down", async () => answer({}, 503)],
    ["the network fails", async () => Promise.reject(new TypeError("Failed to fetch"))],
    ["the answer is neither", async () => answer({ flow: "c" })],
    ["the answer isn't an object", async () => answer(null)],
  ])("picks at random and keeps it when %s", async (_, respond) => {
    fetchMock.mockImplementation(respond);
    expect(await assignFlow(() => 0.49)).toBe("a");
    expect(window.localStorage.getItem(KEY)).toBe("a");
    window.localStorage.clear();
    expect(await assignFlow(() => 0.5)).toBe("b");
    expect(window.localStorage.getItem(KEY)).toBe("b");
  });

  it("stops waiting after 3 seconds, gives the request up and picks", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(() => new Promise(() => {}));
    const settled = vi.fn();
    const picked = assignFlow(() => 0.9);
    void picked.then(settled);
    await vi.advanceTimersByTimeAsync(ASSIGN_TIMEOUT_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await picked).toBe("b");
    expect(fetchMock.mock.calls[0][1].signal.aborted).toBe(true);
  });

  it("keeps the flow another tab was given meanwhile", async () => {
    fetchMock.mockImplementation(async () => {
      window.localStorage.setItem(KEY, "a");
      return answer({ flow: "b" });
    });
    expect(await assignFlow()).toBe("a");
    expect(window.localStorage.getItem(KEY)).toBe("a");
  });

  describe("doesn't ask, so isn't counted", () => {
    it("when ?flow= forces one", async () => {
      window.history.replaceState(null, "", "/quiz?flow=b");
      expect(await assignFlow()).toBe("b");
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("with the split off: flow a", async () => {
      vi.stubEnv("NEXT_PUBLIC_SIGNUP_AB_TEST", "");
      expect(await assignFlow()).toBe("a");
      expect(fetchMock).not.toHaveBeenCalled();
      expect(window.localStorage.getItem(KEY)).toBeNull();
    });

    it("when nothing can be stored: flow a (QA F-06)", async () => {
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("full", "QuotaExceededError");
      });
      expect(await assignFlow()).toBe("a");
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});
