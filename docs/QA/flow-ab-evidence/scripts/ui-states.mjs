// The check-email screen's states after the change: resend sent, and the 30-minute stop.
import { launch, newCtx, BASE, toEmailStep, fillEmail } from "./lib.mjs";
const dir = new URL("./shots/ui-iteration/after/", import.meta.url).pathname;
const RUN = Date.now().toString(36);
const b = await launch();
for (const [size, viewport] of Object.entries({ desktop: { width: 1280, height: 900 }, phone: { width: 390, height: 844 } })) {
  const ctx = await newCtx(b, { viewport }); const p = await ctx.newPage();
  await p.clock.install();
  await toEmailStep(p); await fillEmail(p, { email: `s.${RUN}.${size}@gmail.com` });
  await p.getByRole("button", { name: "Get my score" }).click(); await p.waitForURL(/\/check-email/);
  await p.clock.fastForward("00:31"); await p.waitForTimeout(400);
  await p.getByRole("button", { name: "Send it again" }).click();
  await p.getByText("We've sent it again.").waitFor({ timeout: 5000 });
  await p.screenshot({ path: `${dir}B-check-email-resent-${size}.png`, fullPage: true });
  await p.clock.fastForward("31:00"); await p.waitForTimeout(800);
  await p.getByRole("button", { name: "I've opened the link" }).waitFor({ timeout: 5000 });
  await p.screenshot({ path: `${dir}B-check-email-timed-out-${size}.png`, fullPage: true });
  await ctx.close();
}
await b.close(); console.log("states done");
