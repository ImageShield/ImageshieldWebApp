import fs from "node:fs";
import { launch, newCtx, storage, record, results, consent, doQuiz, dataLayer } from "./lib.mjs";
const ON = "http://localhost:3300", OFF = "http://localhost:3100";
const b = await launch();
const flowOf = async (p) => (await storage(p)).local["imageshield.flow.v1"] ?? null;
// 1. allocation with the switch on
const counts = { a: 0, b: 0, null: 0 };
const N = 300;
for (let i = 0; i < N; i++) {
  const ctx = await b.newContext(); await ctx.route("**/*", (r) => r.request().url().startsWith("http://localhost") ? r.continue() : r.abort());
  const p = await ctx.newPage(); await p.goto(ON + "/", { waitUntil: "load" }); await p.waitForTimeout(150);
  counts[String(await flowOf(p))]++; await ctx.close();
}
const share = counts.b / N;
// 95% interval for p=0.5, n=300: ±0.0566
record("P4.1", `switch ON: ~50/50 over ${N} fresh browsers`, Math.abs(share - 0.5) < 0.0566 && counts.null === 0, JSON.stringify(counts));
// 2,3 persistence
{
  const ctx = await newCtx(b); const p = await ctx.newPage(); await p.goto(ON + "/"); await p.waitForTimeout(300);
  const f0 = await flowOf(p); const seen = [f0];
  for (const path of ["/quiz", "/quiz", "/"]) { await p.goto(ON + path); await p.waitForTimeout(200); seen.push(await flowOf(p)); }
  record("P4.2", "assignment persists across refreshes/pages", seen.every((f) => f === f0), seen.join(","));
  const st = await ctx.storageState(); await ctx.close();
  const ctx2 = await newCtx(b, { storageState: st }); const p2 = await ctx2.newPage(); await p2.goto(ON + "/quiz"); await p2.waitForTimeout(300);
  record("P4.3", "returning visitor (restart) keeps assignment", (await flowOf(p2)) === f0);
  // 6 forced
  await p2.goto(ON + "/quiz?flow=" + (f0 === "a" ? "b" : "a")); await p2.waitForTimeout(300);
  record("P4.6", "?flow= forces and overwrites the stored flow (switch on)", (await flowOf(p2)) !== f0, `${f0} → ${await flowOf(p2)}`);
  // 9 invalid params
  const before = await flowOf(p2);
  for (const v of ["c", "B", "%3Cscript%3E", "", "b&flow=a", "a%00"]) { await p2.goto(ON + "/quiz?flow=" + v); await p2.waitForTimeout(250); }
  const after = await flowOf(p2);
  record("P4.9", "invalid ?flow values never store anything but a/b", ["a", "b"].includes(after), `before=${before} after=${after}`);
  const raw = await p2.evaluate(() => localStorage.getItem("imageshield.flow.v1"));
  record("P4.9b", "stored value is exactly 'a' or 'b'", ["a", "b"].includes(raw), raw);
  await ctx2.close();
}
// 7 switch off
{
  const c = { a: 0, b: 0, null: 0 };
  for (let i = 0; i < 40; i++) {
    const ctx = await b.newContext(); await ctx.route("**/*", (r) => r.request().url().startsWith("http://localhost") ? r.continue() : r.abort());
    const p = await ctx.newPage(); await p.goto(OFF + "/quiz"); await p.waitForTimeout(150); c[String(await flowOf(p))]++; await ctx.close();
  }
  record("P4.7", "switch OFF: 40 fresh browsers never get flow b", c.b === 0, JSON.stringify(c));
}
// ?flow=b bypass with switch off
{
  const ctx = await newCtx(b); const p = await ctx.newPage();
  await p.goto(OFF + "/?flow=b"); await p.waitForTimeout(300);
  await p.goto(OFF + "/quiz"); await consent(p); await p.waitForTimeout(300);
  const f = await flowOf(p);
  record("P4.bypass", "switch OFF: ?flow=b does not put the visitor into flow b (nothing stored)", f !== "b", `stored=${f}`);
  // simulate rollback: a visitor stored 'b' while the switch was on, switch now off
  const ctx2 = await newCtx(b); const p2 = await ctx2.newPage(); await p2.goto(OFF + "/"); await p2.evaluate(() => localStorage.setItem("imageshield.flow.v1", "b"));
  await p2.goto(OFF + "/quiz"); await consent(p2, "Accept all"); await doQuiz(p2); await p2.waitForTimeout(800);
  const evs = await dataLayer(p2);
  record("P4.rollback", "switch turned OFF with a stored b: the visitor gets flow a (quiz → /details, events flow=a); stored b kept for re-enable", /\/details/.test(p2.url()) && evs.length > 0 && evs.every((e) => e.flow === "a") && (await flowOf(p2)) === "b", `url=${p2.url()} flows=${[...new Set(evs.map((e) => e.flow))].join("/")} stored=${await flowOf(p2)}`);
  // the flow b screens themselves, opened by URL with a stored b and a saved code
  await p2.evaluate(() => localStorage.setItem("imageshield.saved-answers.v1", JSON.stringify({ code: "stale-code-from-when-the-test-ran", expiresAt: new Date(Date.now() + 864e5).toISOString(), firstName: "K", email: "k@example.test" })));
  const sawSaved = [];
  ctx2.on("request", (r) => { if (r.url().includes("saved-answers")) sawSaved.push(r.url()); });
  for (const path of ["/email", "/check-email", "/preview"]) {
    await p2.goto(OFF + path); await p2.waitForTimeout(1800);
    record("P4.off" + path, `switch OFF: ${path} with a stored b + code hands over to flow a`, !p2.url().endsWith(path), p2.url());
  }
  record("P4.offcalls", "switch OFF: no saved-answers call from any flow b screen", sawSaved.length === 0, `${sawSaved.length} calls`);
  await p2.goto(OFF + "/quiz/questions"); await p2.waitForTimeout(1500);
  record("P4.offgate", "switch OFF: no Welcome back prompt despite a saved code", !/welcome back/i.test(await p2.locator("main").innerText()));
  await ctx.close(); await ctx2.close();
}
// 10 independent sessions: covered by P4.1 (each context independent)
record("P4.10", "different browser sessions get independent assignments", counts.a > 0 && counts.b > 0, "see P4.1");
fs.writeFileSync(new URL("./phase4.json", import.meta.url), JSON.stringify({ results, counts }, null, 1));
await b.close();
