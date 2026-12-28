"use client";
// The pricing page's client bits: the purchase-return status line, and the
// Pro checkout control, which renders only once /api/pay/status reports the
// payment keys are actually bound for this environment (no checkout control
// is shown while the site cannot take a payment).

import { useEffect, useState } from "react";

export type ProOffer = { href: string; label: string; terms?: string };

/** The line /api/pay/return sends the buyer back with (?purchase=…); nothing before hydration or without a code. */
export function PurchaseStatus() {
  const [status, setStatus] = useState<string | null>(null);
  useEffect(() => {
    const purchase = new URLSearchParams(window.location.search).get("purchase");
    if (purchase === "done") setStatus("You're on Pro — batch export and your 30 saved custom presets are unlocked.");
    else if (purchase === "pending") setStatus("Your payment is still processing — refresh this page in a moment.");
    else if (purchase === "unknown") setStatus("We couldn't match a purchase to your account. If you paid but Pro is not active, write to us from the contact page.");
  }, []);
  if (!status) return null;
  return <p role="status" style={{ margin: 0, fontWeight: 600 }}>{status}</p>;
}

/** Whether this environment can take a payment: /api/pay/status answers ready and with bound keys. */
export function usePayReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let on = true;
    fetch("/api/pay/status")
      .then((res) => res.json())
      .then((data: { ready?: boolean; keysBound?: boolean } | null) => {
        if (on && data?.ready && data?.keysBound) setReady(true);
      })
      .catch(() => {});
    return () => { on = false; };
  }, []);
  return ready;
}

/** The Pro card's checkout control: a plain link to /api/pay/checkout (signed-in visitors go straight to the provider, others to Google sign-in first and back). */
export function ProPlanAction({ offer }: { offer: ProOffer }) {
  // SiteEvents counts even a sliver of a tagged card. Expose the marker
  // only once the visitor can read both the plan name and the amount.
  useEffect(() => {
    const card = document.querySelector<HTMLElement>(".sr-pro-plan");
    const name = card?.querySelector(".ss-plan-name");
    const price = card?.querySelector(".ss-plan-price");
    if (!card || !name || !price) return;
    const visible = new Set<Element>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.intersectionRatio === 1 && entry.intersectionRect.height > 0) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      if (visible.size !== 2) return;
      observer.disconnect();
      card.dataset.shipsiteOffer = "pro";
      card.dataset.shipsiteMoment = "page";
      card.dataset.shipsitePaywall = "";
    }, { threshold: 1 });
    observer.observe(name);
    observer.observe(price);
    return () => {
      observer.disconnect();
      delete card.dataset.shipsitePaywall;
      delete card.dataset.shipsiteMoment;
      delete card.dataset.shipsiteOffer;
    };
  }, []);
  const ready = usePayReady();
  if (!ready) return null;
  return (
    <>
      <a
        href={offer.href}
        rel="nofollow"
        data-shipsite-cta=""
        data-shipsite-moment="page"
        data-shipsite-offer="pro"
        data-shipsite-checkout=""
        data-product="pro"
        style={{
          boxSizing: "border-box",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          width: "100%",
          minHeight: "52px",
          padding: "14px 20px",
          border: "none",
          borderRadius: "var(--radius-control, 10px)",
          background: "var(--accent)",
          color: "var(--on-accent)",
          fontSize: "1.125rem",
          fontWeight: 700,
          lineHeight: 1.3,
          textAlign: "center",
          textDecoration: "none",
          whiteSpace: "normal",
          overflowWrap: "anywhere",
          cursor: "pointer",
        }}
      >
        {offer.label}
      </a>
      {offer.terms ? <p className="ss-plan-terms" style={{ margin: 0 }}>{offer.terms}</p> : null}
    </>
  );
}

/** The Free card's action: the tool itself, no account or payment needed. */
export function FreePlanAction({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      style={{
        boxSizing: "border-box",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: "100%",
        minHeight: "52px",
        padding: "14px 20px",
        border: "1px solid var(--line)",
        borderRadius: "var(--radius-control, 10px)",
        background: "transparent",
        color: "var(--text)",
        fontSize: "1.125rem",
        fontWeight: 600,
        lineHeight: 1.3,
        textAlign: "center",
        textDecoration: "none",
        whiteSpace: "normal",
        overflowWrap: "anywhere",
        cursor: "pointer",
      }}
    >
      {label}
    </a>
  );
}
