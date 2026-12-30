// QA CR-1 in a real browser: a flow a browser that opens a refused /continue link stays in flow a.
import fs from "node:fs";
import { launch, newCtx, watch, BASE, toEmailStep, fillEmail, continueTokenFor, verifyLinkFor, record, results } from "./lib.mjs";
const RUN = Date.now().toString(36);
const b = await launch();
async function flowAPage() {
  const ctx = await newCtx(b); const p = watch(await ctx.newPage(), ctx.__log);
  await p.goto(BASE + "/"); await p.evaluate(() => localStorage.setItem("imageshield.flow.v1", "a"));
  return { ctx, p };
}
const flowOf = (p) => p.evaluate(() => localStorage.getItem("imageshield.flow.v1"));
for (const [id, label, token] of [
  ["CR1.1", "unknown token (404)", "0123456789abcdef0123456789abcdef"],
  ["CR1.2", "mangled token (400)", "not-a-token"],
]) {
  const { ctx, p } = await flowAPage();
  await p.goto(BASE + "/continue?t=" + token); await p.getByText("This link has expired").waitFor({ timeout: 8000 }).catch(() => {});
  const text = await p.locator("main").innerText();
  const flow = await flowOf(p);
  record(id, `flow a browser + ${label}: expired, still flow a`, /This link has expired/.test(text) && flow === "a", `flow=${flow}`);
  await ctx.close();
}
// a used token: spent on one device, then opened on a flow a browser
{
  const ctx = await newCtx(b); const p = watch(await ctx.newPage(), ctx.__log);
  const email = "cr1." + RUN + "@example.test";
  await toEmailStep(p); await fillEmail(p, { first: "Cy", email });
  await p.getByRole("button", { name: "Get my score" }).click(); await p.waitForURL(/\/check-email/);
  const token = await continueTokenFor(email);
  await (await ctx.newPage()).goto(await verifyLinkFor(email));
  const first = await newCtx(b); const f = watch(await first.newPage(), first.__log);
  await f.goto(BASE + "/continue?t=" + token); await f.waitForURL(/\/preview/, { timeout: 8000 }).catch(() => {});
  record("CR1.3", "the token's first use still continues to /preview, in flow b", /\/preview/.test(f.url()) && (await flowOf(f)) === "b", f.url());
  const { ctx: c2, p: q } = await flowAPage();
  await q.goto(BASE + "/continue?t=" + token); await q.getByText("This link has expired").waitFor({ timeout: 8000 }).catch(() => {});
  const flow = await flowOf(q);
  record("CR1.4", "the same token, used, on a flow a browser: expired, still flow a", /This link has expired/.test(await q.locator("main").innerText()) && flow === "a", `flow=${flow}`);
  await ctx.close(); await first.close(); await c2.close();
}
fs.writeFileSync(new URL("./cr.json", import.meta.url), JSON.stringify({ results }, null, 1));
await b.close();
