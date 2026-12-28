"use client";

import { call } from "./api-client";
import { type Flow, isFlow, keepFlow, knownFlow } from "./flow";

/** The longest a visitor waits for the API to pick (contract §0). */
export const ASSIGN_TIMEOUT_MS = 3000;

let inFlight: Promise<Flow> | null = null;

/**
 * This browser's flow, asked of the API if it has none yet: `POST /v1/quiz/flow`, which
 * hands the flows out in pairs so both end up with the same number of quiz finishers.
 *
 * Called once, when an adult finishes the quiz. A browser that already has a flow - kept
 * from before, forced with `?flow=`, in a demo, or in flow a because the split is off or
 * nothing can be stored - gets that one and the API is not asked, so it isn't counted.
 *
 * Any failure, an answer that is neither `a` nor `b`, or no answer within 3 seconds:
 * picked at random here, and kept. Never rejects. Concurrent calls share one request,
 * so a double tap doesn't take two places in the count.
 */
export function assignFlow(random: () => number = Math.random): Promise<Flow> {
  const known = knownFlow();
  if (known !== null) return Promise.resolve(known);
  inFlight ??= ask()
    .then((answer) => {
      /* Another tab may have been given one while this one waited: the first is kept. */
      const meanwhile = knownFlow();
      if (meanwhile !== null) return meanwhile;
      return keepFlow(answer ?? (random() < 0.5 ? "a" : "b"));
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** The API's pick, or null when it gave none in time. */
async function ask(): Promise<Flow | null> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<null>((done) => {
    timer = setTimeout(() => {
      controller.abort();
      done(null);
    }, ASSIGN_TIMEOUT_MS);
  });
  const answered = call<{ flow?: unknown } | null>("POST", "/v1/quiz/flow", {
    body: {},
    signal: controller.signal,
  }).then(
    (body) => (isFlow(body?.flow) ? body.flow : null),
    () => null,
  );
  try {
    return await Promise.race([answered, tooLate]);
  } finally {
    clearTimeout(timer);
  }
}
