"use client";

import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { accountNow, refreshAccount, useAccount } from "@/components/AccountArea";

// The Worker owns the price, product mapping and grant. Only the plan and
// period identify a purchase; neither is taken from the visitor's URL.
export const BUYOUT = {
  id: "pro",
  tierId: "pro",
  href: "/api/pay/checkout?plan=pro&period=onetime",
  button: "Get Pro — $4.99, one payment",
  terms: "Lifetime access. No recurring charge.",
} as const;

export type CheckoutMode = "test" | "live";

async function readCheckoutMode(): Promise<CheckoutMode | null> {
  try {
    const options = { cache: "no-store", credentials: "same-origin", redirect: "error", headers: { accept: "application/json" } } as const;
    const [statusResponse, planResponse] = await Promise.all([
      fetch("/api/pay/status", options),
      fetch("/api/pay/plan", options),
    ]);
    if (!statusResponse.ok || !planResponse.ok) return null;
    const [status, catalog] = await Promise.all([statusResponse.json(), planResponse.json()]);
    if (status?.ready !== true || status.keysBound !== true || status.checkoutReady === false ||
        status.checkout_ready === false || status.checkoutUnavailable || status.publicSalesAllowed === false ||
        (status.mode !== "test" && status.mode !== "live") || !Array.isArray(catalog?.plans)) return null;
    const matches = catalog.plans.filter((plan: { id?: string } | null) => plan?.id === BUYOUT.id);
    const plan = matches[0];
    if (matches.length !== 1 || plan.period !== "onetime" || plan.amount_usd !== 4.99 ||
        (plan.currency !== undefined && plan.currency !== "USD") ||
        plan.limits?.batchExport !== true || plan.limits?.savedPresets !== 30) return null;
    return status.mode;
  } catch {
    return null;
  }
}

/** A catalog entry alone, including a configured yearly product, never enables checkout. */
export function useCheckoutMode(enabled = true): CheckoutMode | null {
  const [mode, setMode] = useState<CheckoutMode | null>(null);
  useEffect(() => {
    let current = true;
    const check = () => {
      setMode(null);
      if (enabled) void readCheckoutMode().then(next => { if (current) setMode(next); });
    };
    const restored = (event: PageTransitionEvent) => { if (event.persisted) check(); };
    check();
    window.addEventListener("pageshow", restored);
    return () => { current = false; window.removeEventListener("pageshow", restored); };
  }, [enabled]);
  return enabled ? mode : null;
}

export function usePayReady(): boolean {
  return useCheckoutMode() !== null;
}

/** Return parameters are hints, not proof of payment or entitlement. */
export function PurchaseStatus() {
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    const q = new URLSearchParams(window.location.search);
    const purchase = q.get("purchase");
    const checkout = q.get("checkout");
    if (checkout === "failed") setStatus("We couldn't open checkout. Please review the plan and try again.");
    else if (checkout === "canceled" || checkout === "cancelled") setStatus("Checkout was canceled. You can review Pro and try again when you're ready.");
    else if (q.get("login") === "failed" || q.get("auth") === "failed") setStatus("Sign-in didn't finish. Please try again before buying Pro.");
    else if (purchase === "done" || purchase === "pending") {
      setStatus("Your payment is still processing — refresh this page in a moment.");
      void refreshAccount().then(() => {
        const account = accountNow();
        if (current && account.status === "signed-in" && account.plan === BUYOUT.id) {
          setStatus("Pro is active on your account — batch export and up to 30 saved custom presets are unlocked.");
        }
      });
    } else if (purchase === "unknown") setStatus("We couldn't match a purchase to your account. If you paid but Pro is not active, write to us from the contact page.");
    else if (q.get("resume") === BUYOUT.id && q.get("period") === "onetime") {
      setStatus("Review the $4.99 one-time payment below, then choose Get Pro to continue to checkout.");
    }
    return () => { current = false; };
  }, []);
  if (!status) return null;
  return <p role="status" style={{ margin: 0, fontWeight: 600 }}>{status}</p>;
}

const actionStyle: CSSProperties = {
  boxSizing: "border-box", display: "flex", alignItems: "center", justifyContent: "center",
  width: "100%", minHeight: "52px", padding: "14px 20px", border: "none",
  borderRadius: "var(--radius-control, 10px)", background: "var(--accent)", color: "var(--on-accent)",
  fontFamily: "inherit", fontSize: "1.125rem", fontWeight: 700, lineHeight: 1.3, textAlign: "center",
  textDecoration: "none", whiteSpace: "normal", overflowWrap: "anywhere", cursor: "pointer",
};

/** This Worker accepts a POST, not a checkout GET. Leave the hosted redirect
 * and cookies to the same-origin Worker; never fetch or replay an order. */
export function ProCheckout({ mode, moment, variant, style = actionStyle }: {
  mode: CheckoutMode; moment: string; variant?: string; style?: CSSProperties;
}) {
  const account = useAccount();
  const opening = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const restored = () => { opening.current = false; setBusy(false); };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (opening.current) return;
    const form = event.currentTarget;
    opening.current = true;
    setBusy(true);
    setError("");
    try {
      const [freshMode] = await Promise.all([readCheckoutMode(), refreshAccount()]);
      if (!form.isConnected) return;
      if (freshMode !== mode) throw new Error("unavailable");
      const buyer = accountNow();
      if (buyer.status === "signed-out" && buyer.signInReady) {
        // OAuth returns by GET. Return to a reviewable plan, never to a
        // POST-only route and never submit automatically on sign-in.
        const returnTo = "/pricing/?resume=pro&period=onetime";
        window.location.assign(`/api/auth/google/start?needs_sign_in=1&return=${encodeURIComponent(returnTo)}`);
        return;
      }
      if (buyer.status !== "signed-in") throw new Error("sign_in_unavailable");
      if (buyer.plan === BUYOUT.id && !buyer.subscription) return;
      form.submit();
    } catch {
      opening.current = false;
      setBusy(false);
      setError("We couldn't open checkout. Please check your sign-in and try again later.");
    }
  };

  if (account.status === "signed-in" && account.plan === BUYOUT.id && !account.subscription) {
    return <p className="ss-plan-terms" role="status">Pro is active on your account.</p>;
  }
  return (
    <form method="post" action={BUYOUT.href} onSubmit={submit} style={{ margin: 0 }}>
      <button type="submit" disabled={busy || account.status === "loading"}
        data-shipsite-cta="" data-shipsite-checkout="" data-shipsite-moment={moment}
        data-shipsite-offer={BUYOUT.id} data-product={BUYOUT.tierId} data-shipsite-variant={variant}
        style={style}>
        {busy ? "Opening checkout…" : BUYOUT.button}
      </button>
      {mode === "test" ? <small>Test checkout only — no live purchase.</small> : null}
      {error ? <p role="alert" className="ss-plan-terms">{error}</p> : null}
    </form>
  );
}

/** Keep the existing funnel delegate as the only event sender. The card
 * edge alone is not a view: the complete name and price must be readable. */
export function ProPlanAction() {
  const mode = useCheckoutMode();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const card = root.current?.closest<HTMLElement>(".sr-pro-plan");
    const name = card?.querySelector<HTMLElement>(".ss-plan-name");
    const price = card?.querySelector<HTMLElement>(".ss-plan-price");
    if (!card || !name || !price || typeof IntersectionObserver !== "function") return;
    const visible = new Set<Element>();
    const parts = [name, price];
    const update = () => {
      const readable = parts.every(part => {
        if (part.closest("[hidden],[inert],[aria-hidden=true]")) return false;
        if (part.checkVisibility) return part.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        for (let node: HTMLElement | null = part; node; node = node.parentElement) {
          const css = getComputedStyle(node);
          if (css.display === "none" || css.visibility !== "visible" || Number(css.opacity) === 0) return false;
        }
        return true;
      });
      if (!readable) { delete card.dataset.shipsitePaywall; return; }
      if (document.hidden || visible.size !== parts.length || card.hasAttribute("data-shipsite-paywall")) return;
      if (!parts.every(part => {
        const r = part.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
      })) return;
      card.dataset.shipsiteOffer = BUYOUT.id;
      card.dataset.shipsiteMoment = "page";
      card.dataset.shipsitePaywall = "";
    };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.intersectionRatio === 1 && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      update();
    }, { threshold: 1 });
    const changes = new MutationObserver(update);
    for (const part of parts) {
      observer.observe(part);
      for (let node: HTMLElement | null = part; node; node = node.parentElement) {
        changes.observe(node, { attributes: true, attributeFilter: ["class", "style", "hidden", "inert", "aria-hidden", "open"] });
      }
    }
    document.addEventListener("visibilitychange", update);
    document.addEventListener("transitionend", update, true);
    document.addEventListener("animationend", update, true);
    return () => {
      observer.disconnect();
      changes.disconnect();
      document.removeEventListener("visibilitychange", update);
      document.removeEventListener("transitionend", update, true);
      document.removeEventListener("animationend", update, true);
      delete card.dataset.shipsitePaywall;
      delete card.dataset.shipsiteMoment;
      delete card.dataset.shipsiteOffer;
    };
  }, []);
  return (
    <div ref={root} style={{ display: "contents" }}>
      {mode ? <>
        <ProCheckout mode={mode} moment="page" />
        <p className="ss-plan-terms" style={{ margin: 0 }}>Paid securely on the payment provider's own hosted page. The site never sees your card details.</p>
      </> : null}
    </div>
  );
}

/** The Free card's action: the tool itself, no account or payment needed. */
export function FreePlanAction({ href, label }: { href: string; label: string }) {
  return (
    <a href={href} style={{ ...actionStyle, border: "1px solid var(--line)", background: "transparent", color: "var(--text)", fontWeight: 600 }}>
      {label}
    </a>
  );
}
