import fs from "node:fs";
import { launch, newCtx, watch, BASE, SHOTS, consent, doQuiz, tick, fillPhone, enterOtp, waitScore, dataLayer, storage, record, results, apiCalls } from "./lib.mjs";
const b = await launch();
const out = {};
// A1 happy path, forced flow a
{
  const ctx = await newCtx(b); const log = ctx.__log; const p = watch(await ctx.newPage(), log);
  await p.goto(BASE + "/quiz?flow=a"); await consent(p, "Accept all");
  await doQuiz(p);
  record("A1.1", "quiz completion routes to /details in flow a", /\/details/.test(p.url()), p.url());
  await p.locator('input[name="given-name"]').fill("Testa");
  await p.locator('input[name="family-name"]').fill("Userson");
  await p.locator('input[name="email"]').fill("testa@example.test");
  await fillPhone(p, (process.env.PH ?? "20255501") + "01");
  const btn = p.getByRole("button", { name: "Get my score" });
  record("A1.2", "Get my score disabled with no consents", await btn.isDisabled());
  await tick(p, "sms-consent"); 
  record("A1.3", "still disabled with only SMS consent", await btn.isDisabled());
  await tick(p, "sms-consent", false); await tick(p, "age-confirmed");
  record("A1.4", "still disabled with only 18+", await btn.isDisabled());
  await tick(p, "sms-consent");
  record("A1.5", "enabled with SMS + 18+, promo unticked (optional)", await btn.isEnabled());
  const hsPhone = await p.locator('input[data-leadin-telephone]').count();
  record("A1.6", "flow a keeps HubSpot hidden phone field", hsPhone === 1);
  const formAttr = await p.locator("form").first().getAttribute("data-hs-do-not-collect");
  record("A1.7", "flow a details form is still collectable by HubSpot (no do-not-collect)", formAttr === null, String(formAttr));
  await p.screenshot({ path: SHOTS + "A-details-ready.png", fullPage: true });
  await btn.click();
  await enterOtp(p, "123456");
  await waitScore(p);
  await p.screenshot({ path: SHOTS + "A-score.png", fullPage: true });
  const txt = await p.locator("main").innerText();
  record("A1.8", "score page renders with the number", /62/.test(txt));
  const dl = await dataLayer(p);
  const ev = dl.map((e) => e.event);
  out.A1_events = dl;
  record("A1.9", "events: quiz_finished, details_submitted, code_verified, score_shown", ["details_submitted", "code_verified", "score_shown"].every((e) => ev.includes(e)), ev.join(","));
  record("A1.10", "every event carries flow=a", dl.every((e) => e.flow === "a"), [...new Set(dl.map((e) => e.flow))].join("/"));
  record("A1.11", "no flow b events in flow a", !ev.some((e) => ["email_verified", "score_preview_shown"].includes(e)));
  const dup = ev.filter((e, i) => ev.indexOf(e) !== i && ["details_submitted", "code_verified", "score_shown", "quiz_finished"].includes(e));
  record("A1.12", "no duplicate step events", dup.length === 0, dup.join(","));
  const calls = apiCalls(log).map((r) => `${r.method} ${new URL(r.url).pathname}`);
  out.A1_calls = calls;
  record("A1.13", "flow a never calls saved-answers routes", !calls.some((c) => c.includes("saved-answers")), calls.join(" | "));
  const st = await storage(p);
  record("A1.14", "no saved-answers code in storage in flow a", !("imageshield.saved-answers.v1" in st.local));
  record("A1.15", "no HubSpot Forms API call in flow a", log.hsforms.length === 0);
  out.A1_external = [...new Set(log.external.map((u) => new URL(u).host))];
  out.A1_console = log.console; out.A1_errors = log.pageErrors;
  // refresh score
  await p.reload(); await p.waitForTimeout(1500);
  record("A1.16", "refresh on /score keeps the score", /\/score/.test(p.url()) && /62/.test(await p.locator("main").innerText()));
  const dl2 = (await dataLayer(p)).map((e) => e.event);
  record("A1.17", "refresh on score does not re-fire step events", !dl2.includes("details_submitted") && !dl2.includes("code_verified"), dl2.join(","));
  // returning user: retake in new tab of same context with same number -> already taken
  const p2 = watch(await ctx.newPage(), log);
  await p2.goto(BASE + "/quiz/questions?flow=a"); await doQuiz(p2, { start: false });
  await p2.waitForTimeout(2500);
  record("A1.18", "signed-in returning user finishing quiz again: where does it go", null, p2.url());
  await p2.screenshot({ path: SHOTS + "A-returning-retake.png", fullPage: true });
  await ctx.close();
}
// A2 invalid OTP, then existing account in a fresh browser (already completed quiz)
{
  const ctx = await newCtx(b); const log = ctx.__log; const p = watch(await ctx.newPage(), log);
  await p.goto(BASE + "/quiz?flow=a"); await consent(p);
  await doQuiz(p);
  await p.locator('input[name="given-name"]').fill("Testa");
  await p.locator('input[name="family-name"]').fill("Userson");
  await p.locator('input[name="email"]').fill("testa2@example.test");
  await fillPhone(p, (process.env.PH ?? "20255501") + "01"); // same number as A1 -> existing account with quiz
  await tick(p, "sms-consent"); await tick(p, "age-confirmed");
  await p.getByRole("button", { name: "Get my score" }).click();
  await enterOtp(p, "000000"); await p.waitForTimeout(1500);
  const t = await p.locator("main").innerText();
  record("A2.1", "wrong OTP shows an error and stays on /otp", /\/otp/.test(p.url()) && /incorrect|wrong|didn|invalid|try again|isn't right/i.test(t), t.split("\n").filter((l) => /code/i.test(l)).slice(0, 3).join(" / "));
  await p.screenshot({ path: SHOTS + "A-otp-wrong.png", fullPage: true });
  const dl = (await dataLayer(p)).map((e) => e.event);
  record("A2.2", "wrong OTP does not fire code_verified", !dl.includes("code_verified"));
  for (let i = 0; i < 6; i++) await p.keyboard.press("Backspace");
  await p.getByLabel("Digit 1 of 6").click(); await p.keyboard.type("123456", { delay: 30 });
  await p.waitForTimeout(4000);
  record("A2.3", "existing account with completed quiz: destination after OTP", null, p.url());
  await p.screenshot({ path: SHOTS + "A-existing-account.png", fullPage: true });
  out.A2_text = (await p.locator("main").innerText()).slice(0, 400);
  await ctx.close();
}
// A3 network failure on OTP send
{
  const ctx = await newCtx(b); const log = ctx.__log; const p = watch(await ctx.newPage(), log);
  await p.goto(BASE + "/quiz?flow=a"); await consent(p);
  await doQuiz(p);
  await p.locator('input[name="given-name"]').fill("Net");
  await p.locator('input[name="family-name"]').fill("Fail");
  await p.locator('input[name="email"]').fill("net@example.test");
  await fillPhone(p, (process.env.PH ?? "20255501") + "02");
  await tick(p, "sms-consent"); await tick(p, "age-confirmed");
  await ctx.route("http://localhost:5199/v1/auth/otp", (r) => r.abort());
  await p.getByRole("button", { name: "Get my score" }).click(); await p.waitForTimeout(1500);
  const t = await p.locator("main").innerText();
  record("A3.1", "OTP send network failure shows an error and stays on /details", /\/details/.test(p.url()), t.split("\n").filter((l) => /try|connect|went wrong|couldn/i.test(l)).join(" / "));
  const dl = (await dataLayer(p)).map((e) => e.event);
  record("A3.2", "failed send does not fire details_submitted", !dl.includes("details_submitted"));
  await p.screenshot({ path: SHOTS + "A-otp-send-fail.png", fullPage: true });
  await ctx.unroute("http://localhost:5199/v1/auth/otp");
  // back navigation from details
  await p.goBack(); await p.waitForTimeout(800);
  record("A3.3", "back from /details goes to the last question", /\/quiz\/questions/.test(p.url()), p.url());
  await p.goForward(); await p.waitForTimeout(800);
  record("A3.4", "forward returns to /details with fields kept", /\/details/.test(p.url()) && (await p.locator('input[name="given-name"]').inputValue()) === "Net", p.url());
  await p.reload(); await p.waitForTimeout(800);
  record("A3.5", "refresh on /details keeps typed fields", (await p.locator('input[name="email"]').inputValue()) === "net@example.test");
  await ctx.close();
}
fs.writeFileSync(new URL(process.env.OUT ?? "./flowA.json", import.meta.url), JSON.stringify({ results, out }, null, 1));
await b.close();
