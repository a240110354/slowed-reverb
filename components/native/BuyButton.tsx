"use client";
// The Pro checkout control on /pricing/. The site sells only when the Worker
// reports a bound payment key and a live or test mode, so this control is
// rendered client-side from GET /api/pay/status — before that answer says so,
// the page shows the plan comparison with no checkout control at all.
import { useEffect, useState } from "react";

export default function BuyButton({ tier, period, label }: { tier: string; period: string; label: string }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/api/pay/status", { cache: "no-store", headers: { accept: "application/json" } })
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (alive && data && data.ready !== false && data.keysBound === true && data.mode !== "setup") setReady(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (!ready) return null;
  return (
    <a
      className="ss-primary"
      href={`/api/pay/checkout?tier=${encodeURIComponent(tier)}&period=${encodeURIComponent(period)}`}
      data-shipsite-checkout="pro"
    >
      {label}
    </a>
  );
}
