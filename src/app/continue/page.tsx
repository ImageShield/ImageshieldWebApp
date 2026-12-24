import type { Metadata } from "next";
import { ContinueLink } from "@/components/funnel/ContinueLink";
import { FunnelShell } from "@/components/funnel/FunnelShell";
import { TOKEN_GLOBAL } from "@/lib/continue-token";

export const metadata: Metadata = {
  title: "ImageShield - Continue",
  /* The token is in this page's URL until the script below removes it: no request from
     the page may carry it as a referrer (contract §7). */
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

/**
 * Takes `t` out of the address bar while the HTML is still being parsed - before React,
 * analytics, the Meta Pixel or HubSpot can read the URL - and holds it for
 * `ContinueLink`, which sends it to the continue route and nowhere else. Plain ES5, no
 * dependencies: it runs before anything else on the page has loaded.
 */
const TAKE_TOKEN = `(function(){try{var u=new URL(window.location.href);var t=u.searchParams.get("t");if(t===null)return;window.${TOKEN_GLOBAL}=t;u.searchParams.delete("t");window.history.replaceState(window.history.state,"",u.pathname+u.search+u.hash);}catch(e){}})();`;

/** Marketing's "come back and finish" link (contract §7): `/continue?t=<token>`. */
export default function ContinuePage() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: TAKE_TOKEN }} />
      <FunnelShell
        title="Welcome back"
        subtitle="Taking you back to your Likeness Health Score."
      >
        <ContinueLink />
      </FunnelShell>
    </>
  );
}
