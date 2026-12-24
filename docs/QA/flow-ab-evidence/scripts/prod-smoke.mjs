// Read-only production check after the deploy: nothing is submitted.
import { chromium } from "playwright-core";
const BASE = "https://quiz.imageshield.com";
const b = await chromium.launch({ channel: "chrome", headless: true });
const out = [];
const writes = [];
for (let i = 0; i < 6; i++) {
  const ctx = await b.newContext();
  ctx.on("request", (r) => { if (r.method() !== "GET" && r.method() !== "OPTIONS" && /imageshield\.com\/v1\//.test(r.url())) writes.push(`${r.method()} ${r.url()}`); });
  const p = await ctx.newPage();
  const errs = []; p.on("pageerror", (e) => errs.push(String(e).slice(0, 120)));
  await p.goto(BASE + (i === 0 ? "/quiz?flow=b" : "/quiz"), { waitUntil: "networkidle" });
  const reject = p.getByRole("button", { name: "Reject all" });
  if (await reject.isVisible().catch(() => false)) await reject.click();
  const flow = await p.evaluate(() => localStorage.getItem("imageshield.flow.v1"));
  out.push(`visit ${i}${i === 0 ? " (?flow=b)" : ""}: flow=${flow} errors=${errs.length}`);
  if (i === 1) {
    for (const route of ["/email", "/check-email", "/preview"]) {
      await p.goto(BASE + route, { waitUntil: "networkidle" }); await p.waitForTimeout(1200);
      out.push(`  ${route} -> ${new URL(p.url()).pathname}`);
    }
    await p.goto(BASE + "/continue?t=qa-made-up-token", { waitUntil: "networkidle" }); await p.waitForTimeout(1500);
    out.push(`  /continue?t=… -> url ${new URL(p.url()).pathname}${new URL(p.url()).search}, expired shown: ${await p.getByText(/This link has expired/i).isVisible()}`);
  }
  if (i === 2) {
    await p.getByRole("link", { name: /begin/i }).first().click();
    await p.waitForURL(/\/quiz\/questions/); await p.waitForTimeout(1500);
    out.push(`  questions page shows: ${(await p.locator("h1").first().innerText()).slice(0, 60)}`);
  }
  await ctx.close();
}
out.push(`non-GET API calls: ${writes.length ? writes.join(" | ") : "none"}`);
console.log(out.join("\n"));
await b.close();
