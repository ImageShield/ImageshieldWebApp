/**
 * The sample API demo mode answers from - a port of tools/dev-api/server.mjs into the
 * browser, so the funnel can be shown on the live site while the real API is down.
 *
 * Loaded only by `apiFetch`, only in a demo (see ./demo.ts). Nothing here is sent
 * anywhere: requests become `Response` objects built in this tab, and the records they
 * touch - accounts, codes, saved answers, the outbox - live in this browser's
 * localStorage under DEMO_DB_KEY, so a second tab (the demo inbox) sees the same ones.
 *
 * The shapes and the failure codes are the stand-in's, which follow the contracts the
 * funnel was built against: the `{ error, message }` envelope, 404 for an unknown OTP
 * challenge, rotating refresh tokens, a 400 for an unknown profile field, the saved-
 * answers statuses and the claim's `email_result`. The score is a fixed sample, not a
 * scorer, and the risk factors and recommendations are placeholders labelled as such -
 * never copy for the real product.
 */
import { DEMO_DB_KEY, notifyDemo } from "./demo";
import quizFixture from "./quiz.json";

/* ── fixtures ─────────────────────────────────────────────────────────────── */

/** Any other six digits is wrong, as with a real code. */
export const DEMO_OTP_CODE = "123456";
const SCORE = 62;
const BAND = "moderate risk";
const ACCESS_TTL_S = 900;
const DRAFT_TTL_MS = 30 * 24 * 60 * 60_000;

type Question = { key: string; options: string[] };
const quiz = {
  quiz_version: quizFixture.quiz_version,
  questions: quizFixture.questions as unknown as Question[],
};

const SAMPLE = "Sample text for the demo. The real wording comes from ImageShield's research.";

const RISK_FACTORS = [
  { kind: "quiz", key: "age", title: "Age", line: SAMPLE, points: 9 },
  { kind: "threat", key: "evt_demo_0001", title: "Live incident", line: SAMPLE, points: 6 },
  { kind: "quiz", key: "posting_volume", title: "Posting volume", line: SAMPLE, points: 4 },
];

const GENERAL_RECOMMENDATIONS = [
  {
    title: "Sample recommendation",
    body: SAMPLE,
    link: { url: "https://imageshield.com/", label: "ImageShield" },
  },
  { title: "Sample recommendation", body: SAMPLE, link: null },
  { title: "Sample recommendation", body: SAMPLE, link: null },
];

const SCOPE_NOTE =
  "This score covers likeness-protection health in monitored sources. It is not a " +
  "statement about the whole web, and 100 is not an all-clear.";

/* ── records ──────────────────────────────────────────────────────────────── */

type Answers = Record<string, unknown>;

type Person = {
  person_id: string;
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  email_verified: boolean;
  date_of_birth: string | null;
  employer_name: string | null;
  occupation: string | null;
  school_name: string | null;
};

type Account = { person: Person; answers: Answers | null };

type Draft = {
  quiz_version: string;
  answers: Answers;
  email: string;
  first_name: string | null;
  last_name: string | null;
  verified: boolean;
  claimed: boolean;
  expiresAt: number;
};

export type DemoMessage =
  | { kind: "sms"; at: number; to: string; code: string }
  | { kind: "verify"; at: number; to: string; token: string }
  | { kind: "continue"; at: number; to: string; token: string };

type Db = {
  accounts: Record<string, Account>;
  challenges: Record<string, { phone: string; attempts: number }>;
  access: Record<string, { phone: string; expiresAt: number }>;
  refresh: Record<string, string>;
  /** Resume code → draft id: a continue link mints a second code for the same draft. */
  codes: Record<string, string>;
  drafts: Record<string, Draft>;
  verifyTokens: Record<string, string>;
  continueTokens: Record<string, string>;
  outbox: DemoMessage[];
};

const emptyDb = (): Db => ({
  accounts: {},
  challenges: {},
  access: {},
  refresh: {},
  codes: {},
  drafts: {},
  verifyTokens: {},
  continueTokens: {},
  outbox: [],
});

function loadDb(): Db {
  try {
    const raw = window.localStorage.getItem(DEMO_DB_KEY);
    return raw === null ? emptyDb() : { ...emptyDb(), ...(JSON.parse(raw) as Partial<Db>) };
  } catch {
    return emptyDb();
  }
}

function saveDb(db: Db): void {
  try {
    window.localStorage.setItem(DEMO_DB_KEY, JSON.stringify(db));
  } catch {
    // A full store loses the demo's records, not the page.
  }
  notifyDemo();
}

/** What the real system would have emailed or texted, newest first. */
export function demoOutbox(): DemoMessage[] {
  if (typeof window === "undefined") return [];
  return loadDb().outbox;
}

const hex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");

const note = (db: Db, message: DemoMessage) => {
  db.outbox = [message, ...db.outbox].slice(0, 30);
};

const draftFor = (db: Db, code: unknown): Draft | undefined =>
  typeof code === "string" && code in db.codes ? db.drafts[db.codes[code]] : undefined;

const draftStatus = (draft: Draft | undefined) => {
  if (draft === undefined || draft.claimed || draft.expiresAt < Date.now()) return "gone";
  if (draft.quiz_version !== quiz.quiz_version) return "retake";
  return draft.verified ? "ready" : "unverified";
};

/**
 * Opens the verification email's link: what the API's verify page does. A string for
 * the inbox to show, as that page would.
 */
export function verifyDemoEmail(token: string): "verified" | "expired" {
  const db = loadDb();
  const draft = db.drafts[db.verifyTokens[token]];
  if (draft === undefined || draftStatus(draft) === "gone") return "expired";
  draft.verified = true;
  saveDb(db);
  return "verified";
}

function issueVerifyLink(db: Db, draftId: string) {
  const token = hex(16);
  db.verifyTokens[token] = draftId;
  note(db, { kind: "verify", at: Date.now(), to: db.drafts[draftId].email, token });
}

const accountFor = (db: Db, phone: string): Account => {
  db.accounts[phone] ??= {
    person: {
      person_id: `p_demo_${String(Object.keys(db.accounts).length + 1)}`,
      first_name: null,
      last_name: null,
      email: null,
      email_verified: false,
      date_of_birth: null,
      employer_name: null,
      occupation: null,
      school_name: null,
    },
    answers: null,
  };
  return db.accounts[phone];
};

const scoreFor = (answers: Answers | null) => ({
  live: SCORE,
  band: BAND,
  baseline: 70,
  recovered: 0,
  escrow_released: 0,
  dynamic_deduction: 0,
  current_ceiling: 70,
  maximum_ceiling: 100,
  scoring_version: "likeness-score-v17",
  quiz_version: quiz.quiz_version,
  computed_at: new Date().toISOString(),
  breakdown: {
    /* The account's own answers: the score screen builds its cards from these. */
    quiz: Object.entries(answers ?? {}).map(([key, value]) => ({
      key,
      value,
      deduction: 0,
      type: "demo",
    })),
    dynamic: [],
    escrow: { next_milestone_days: 90 },
  },
  risk_factors: RISK_FACTORS,
});

const scoreEnvelope = (answers: Answers | null) => ({
  score: scoreFor(answers),
  scope_note: SCOPE_NOTE,
  general_recommendations: GENERAL_RECOMMENDATIONS,
});

const onboardingFor = (account: Account) => ({
  next_step: account.answers === null ? "quiz" : "plan",
  profile_complete: account.person.first_name !== null,
  quiz_completed: account.answers !== null,
  seat_claimed: false,
  consent_signed: false,
  enrolled: false,
  email_verified: account.person.email_verified,
  photos_uploaded: false,
  notifications_enabled: false,
  skipped_steps: [],
  blocking_coverage: ["plan", "consent", "enrolment", "email"],
});

const mintTokens = (db: Db, phone: string) => {
  const at = `demo_at_${hex(12)}`;
  const rt = `demo_rt_${hex(12)}`;
  db.access[at] = { phone, expiresAt: Date.now() + ACCESS_TTL_S * 1000 };
  db.refresh[rt] = phone;
  return { access_token: at, expires_in: ACCESS_TTL_S, refresh_token: rt };
};

/** The checks `POST /v1/quiz/responses` and the save make. Null when fine. */
const answersProblem = (body: Body): [string, string] | null => {
  if (body.quiz_version !== quiz.quiz_version) {
    return ["QUIZ_VERSION_INACTIVE", "quiz_version is not the active definition"];
  }
  for (const [key, value] of Object.entries((body.answers ?? {}) as Answers)) {
    const question = quiz.questions.find((q) => q.key === key);
    if (question === undefined) return ["UNRECOGNISED_ANSWER", `unknown question: ${key}`];
    for (const one of Array.isArray(value) ? value : [value]) {
      if (!question.options.includes(one as string)) {
        return ["UNRECOGNISED_ANSWER", `${key}: ${String(one)} is not an option`];
      }
    }
  }
  return null;
};

/* ── plumbing ─────────────────────────────────────────────────────────────── */

type Body = Record<string, unknown>;
type Reply = { status: number; body?: unknown };
type Handler = (db: Db, body: Body, phone: string) => Reply;

const ok = (status: number, body?: unknown): Reply => ({ status, body });
const fail = (status: number, error: string, message: string): Reply => ({
  status,
  body: { error, message },
});

const E164 = /^\+[1-9]\d{7,14}$/;
const SAVE_FIELDS = new Set(["quiz_version", "answers", "email", "first_name", "last_name"]);
const PROFILE_FIELDS = new Set([
  "first_name",
  "last_name",
  "date_of_birth",
  "employer_name",
  "occupation",
  "school_name",
]);

const ROUTES: Record<string, Handler> = {
  "POST /v1/auth/otp": (db, body) => {
    const phone = body.phone_e164;
    if (typeof phone !== "string" || !E164.test(phone)) {
      return fail(400, "VALIDATION_FAILED", "phone_e164: Invalid");
    }
    for (const [id, c] of Object.entries(db.challenges)) {
      if (c.phone === phone) delete db.challenges[id];
    }
    const id = `ch_demo_${hex(8)}`;
    db.challenges[id] = { phone, attempts: 0 };
    note(db, { kind: "sms", at: Date.now(), to: phone, code: DEMO_OTP_CODE });
    return ok(202, {
      challenge_id: id,
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
      resend_after: new Date(Date.now() + 30_000).toISOString(),
    });
  },

  "POST /v1/auth/otp/verify": (db, body) => {
    const id = String(body.challenge_id);
    const challenge = db.challenges[id];
    if (challenge === undefined) return fail(404, "NOT_FOUND", "unknown challenge");
    if (typeof body.code !== "string" || !/^\d{6}$/.test(body.code)) {
      return fail(400, "VALIDATION_FAILED", "code: must be 6 digits");
    }
    if (body.code !== DEMO_OTP_CODE) {
      challenge.attempts += 1;
      if (challenge.attempts >= 5) delete db.challenges[id];
      return fail(401, "UNAUTHORISED", "invalid credentials");
    }
    delete db.challenges[id];
    return ok(200, {
      ...mintTokens(db, challenge.phone),
      onboarding: onboardingFor(accountFor(db, challenge.phone)),
    });
  },

  "POST /v1/auth/refresh": (db, body) => {
    const token = String(body.refresh_token);
    const phone = db.refresh[token];
    if (phone === undefined) return fail(401, "UNAUTHORISED", "invalid credentials");
    delete db.refresh[token];
    return ok(200, mintTokens(db, phone));
  },

  "GET /v1/quiz": () => ok(200, { quiz_version: quiz.quiz_version, questions: quiz.questions }),

  "GET /v1/me": (db, body, phone) => {
    const account = accountFor(db, phone);
    return ok(200, {
      account: { phone_e164: phone, status: "active" },
      person: account.person,
      consent_eligibility: { required_signer_role: "self", blocked_reason: null },
      onboarding: onboardingFor(account),
      household: null,
      score:
        account.answers === null
          ? null
          : { total_score: SCORE, band: BAND, computed_at: new Date().toISOString() },
    });
  },

  "PATCH /v1/me/profile": (db, body, phone) => {
    const unknown = Object.keys(body).filter((k) => !PROFILE_FIELDS.has(k));
    if (unknown.length > 0) return fail(400, "VALIDATION_FAILED", `unknown field: ${unknown[0]}`);
    const account = accountFor(db, phone);
    Object.assign(account.person, body);
    return ok(200, account.person);
  },

  "POST /v1/me/email": (db, body, phone) => {
    if (typeof body.email !== "string" || !body.email.includes("@")) {
      return fail(400, "VALIDATION_FAILED", "email: Invalid");
    }
    const account = accountFor(db, phone);
    account.person.email = body.email;
    account.person.email_verified = false;
    return ok(202);
  },

  "POST /v1/quiz/responses": (db, body, phone) => {
    const problem = answersProblem(body);
    if (problem !== null) return fail(400, "VALIDATION_FAILED", problem[1]);
    const account = accountFor(db, phone);
    account.answers = body.answers as Answers;
    return ok(201, scoreEnvelope(account.answers));
  },

  "GET /v1/me/score": (db, body, phone) => {
    const account = accountFor(db, phone);
    if (account.answers === null) return fail(404, "NO_QUIZ_RESPONSE", "no quiz response yet");
    return ok(200, scoreEnvelope(account.answers));
  },

  /* ── flow b ─────────────────────────────────────────────────────────────── */

  "POST /v1/quiz/saved-answers": (db, body) => {
    const unknown = Object.keys(body).filter((key) => !SAVE_FIELDS.has(key));
    if (unknown.length > 0) {
      return fail(
        400,
        "VALIDATION_FAILED",
        `body: Unrecognized key(s) in object: ${unknown.map((k) => `'${k}'`).join(", ")}`,
      );
    }
    const problem = answersProblem(body);
    if (problem !== null) return fail(400, problem[0], problem[1]);
    if (typeof body.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(body.email)) {
      return fail(400, "VALIDATION_FAILED", "email: Enter a valid email address");
    }
    const draftId = hex(8);
    const code = hex(32);
    const expiresAt = Date.now() + DRAFT_TTL_MS;
    db.drafts[draftId] = {
      quiz_version: String(body.quiz_version),
      answers: body.answers as Answers,
      email: body.email.trim().toLowerCase(),
      first_name: typeof body.first_name === "string" ? body.first_name : null,
      last_name: typeof body.last_name === "string" ? body.last_name : null,
      verified: false,
      claimed: false,
      expiresAt,
    };
    db.codes[code] = draftId;
    issueVerifyLink(db, draftId);
    /* Stands in for the token marketing's "come back and finish" email carries. */
    const token = hex(16);
    db.continueTokens[token] = draftId;
    note(db, { kind: "continue", at: Date.now(), to: db.drafts[draftId].email, token });
    return ok(201, { resume_code: code, expires_at: new Date(expiresAt).toISOString() });
  },

  "POST /v1/quiz/saved-answers/continue": (db, body) => {
    const token = body.continue_token;
    if (typeof token !== "string" || !/^[0-9a-f]{32}$/.test(token)) {
      return fail(400, "VALIDATION_FAILED", "continue_token: continue_token is malformed");
    }
    const draftId = db.continueTokens[token];
    delete db.continueTokens[token];
    const draft = draftId === undefined ? undefined : db.drafts[draftId];
    if (draft === undefined || draftStatus(draft) === "gone") {
      return fail(404, "SAVED_ANSWERS_NOT_FOUND", "no saved answers for this token");
    }
    const fresh = hex(32);
    db.codes[fresh] = draftId;
    return ok(200, { resume_code: fresh, expires_at: new Date(draft.expiresAt).toISOString() });
  },

  "POST /v1/quiz/saved-answers/resend": (db, body) => {
    const status = draftStatus(draftFor(db, body.resume_code));
    if (status !== "unverified") return ok(200, { status });
    issueVerifyLink(db, db.codes[String(body.resume_code)]);
    return ok(200, { status: "sent" });
  },

  "POST /v1/quiz/saved-answers/check": (db, body) => {
    if (typeof body.resume_code !== "string" || body.resume_code.length < 10) {
      return fail(400, "VALIDATION_FAILED", "resume_code: Invalid");
    }
    return ok(200, { status: draftStatus(draftFor(db, body.resume_code)) });
  },

  "POST /v1/quiz/saved-answers/score": (db, body) => {
    const draft = draftFor(db, body.resume_code);
    const status = draftStatus(draft);
    if (status === "gone") return fail(404, "SAVED_ANSWERS_NOT_FOUND", "not found");
    if (status === "retake") return fail(409, "QUIZ_VERSION_INACTIVE", "the quiz has changed");
    if (status === "unverified") {
      return fail(409, "SAVED_ANSWERS_EMAIL_UNVERIFIED", "the email is not verified");
    }
    return ok(200, scoreEnvelope(draft!.answers));
  },

  "POST /v1/quiz/saved-answers/claim": (db, body, phone) => {
    const draft = draftFor(db, body.resume_code);
    const status = draftStatus(draft);
    if (status === "gone") return fail(404, "SAVED_ANSWERS_NOT_FOUND", "not found");
    if (status === "retake") return fail(409, "QUIZ_VERSION_INACTIVE", "the quiz has changed");
    if (status === "unverified") {
      return fail(409, "SAVED_ANSWERS_EMAIL_UNVERIFIED", "the email is not verified");
    }
    const claimed = draft!;
    const account = accountFor(db, phone);
    if (account.answers !== null && body.replace !== true) {
      return fail(409, "QUIZ_ALREADY_TAKEN", "this account has taken the quiz");
    }
    let emailResult = "added";
    if (account.person.email_verified) {
      emailResult = "kept";
    } else if (
      Object.values(db.accounts).some((a) => a !== account && a.person.email === claimed.email)
    ) {
      emailResult = "in_use";
    } else {
      account.person.email = claimed.email;
      account.person.email_verified = true;
    }
    account.answers = claimed.answers;
    claimed.claimed = true;
    return ok(201, {
      response_id: `qr_demo_${hex(4)}`,
      ...scoreEnvelope(account.answers),
      email_result: emailResult,
    });
  },
};

/** Answered without a session, as on the real API. Everything else needs the bearer. */
const ANONYMOUS = new Set([
  "POST /v1/auth/otp",
  "POST /v1/auth/otp/verify",
  "POST /v1/auth/refresh",
  "GET /v1/quiz",
  "POST /v1/quiz/saved-answers",
  "POST /v1/quiz/saved-answers/resend",
  "POST /v1/quiz/saved-answers/check",
  "POST /v1/quiz/saved-answers/score",
  "POST /v1/quiz/saved-answers/continue",
]);

/** Long enough to see the spinners a real round trip shows; none under test. */
const LATENCY_MS = process.env.NODE_ENV === "test" ? 0 : 350;

const respond = ({ status, body }: Reply): Response =>
  body === undefined
    ? new Response(null, { status })
    : new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });

function headerOf(init: RequestInit | undefined, name: string): string {
  const headers = new Headers(init?.headers);
  return headers.get(name) ?? "";
}

/** Answers one API request from the sample records, as the real API would. */
export async function demoFetch(url: string, init?: RequestInit): Promise<Response> {
  if (LATENCY_MS > 0) await new Promise((resolve) => setTimeout(resolve, LATENCY_MS));

  const method = (init?.method ?? "GET").toUpperCase();
  const route = `${method} ${new URL(url, "https://demo.invalid").pathname}`;
  const handler = ROUTES[route];
  if (handler === undefined) return respond(fail(404, "NOT_FOUND", `no route for ${route}`));

  let body: Body = {};
  if (typeof init?.body === "string" && init.body !== "") {
    try {
      body = JSON.parse(init.body) as Body;
    } catch {
      return respond(fail(400, "VALIDATION_FAILED", "body is not JSON"));
    }
  }

  const db = loadDb();
  let phone = "";
  if (!ANONYMOUS.has(route)) {
    const token = headerOf(init, "Authorization").replace(/^Bearer\s+/i, "");
    const session = db.access[token];
    if (session === undefined) {
      return respond(fail(401, "UNAUTHORISED", "authentication required"));
    }
    if (session.expiresAt < Date.now()) {
      delete db.access[token];
      saveDb(db);
      return respond(fail(401, "UNAUTHORISED", "the access token has expired"));
    }
    phone = session.phone;
  }

  const reply = handler(db, body, phone);
  saveDb(db);
  return respond(reply);
}
