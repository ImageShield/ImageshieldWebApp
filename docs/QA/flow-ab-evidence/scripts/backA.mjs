import { launch, newCtx, watch, BASE, consent, doQuiz, tick, fillPhone, enterOtp, waitScore, apiCalls, record } from "./lib.mjs";
const b = await launch(); const ctx = await newCtx(b); const log = ctx.__log; const p = watch(await ctx.newPage(), log);
const ph = "2025" + String(Date.now()).slice(-6);
await p.goto(BASE + "/quiz?flow=a"); await consent(p); await doQuiz(p);
await p.locator('input[name="given-name"]').fill("Back"); await p.locator('input[name="family-name"]').fill("Test");
await p.locator('input[name="email"]').fill("back" + ph + "@example.test");
await fillPhone(p, ph); await tick(p, "sms-consent"); await tick(p, "age-confirmed");
await p.getByRole("button", { name: "Get my score" }).click(); await enterOtp(p); await waitScore(p);
const n0 = apiCalls(log, "/v1/quiz/responses").length;
await p.goBack(); await p.waitForTimeout(3500);
const reposted = apiCalls(log, "/v1/quiz/responses").length - n0;
record("A4.1", `[${BASE}] flow a Back from /score posts the same answers again`, process.env.EXPECT_FIXED ? reposted === 0 : null, `url=${p.url()} POST responses +${reposted}`);
// a genuine correction: back to the quiz, change the last answer, finish again → posted
const n1 = apiCalls(log, "/v1/quiz/responses").length;
await p.goto(BASE + "/quiz/questions?q=6"); await p.waitForTimeout(1200);
const opts = p.locator("h1").locator("xpath=following-sibling::div[1]//button");
await opts.nth(2).click(); await p.waitForTimeout(4000);
record("A4.2", `[${BASE}] flow a: changed answer after the score is posted again`, apiCalls(log, "/v1/quiz/responses").length - n1 === 1, `url=${p.url()} POST responses +${apiCalls(log, "/v1/quiz/responses").length - n1}`);
await b.close();
