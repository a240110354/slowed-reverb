"use client";
// The owner's analytics tags (lib/site-config.json "analyticsTags"), appended
// to document.head on the production build only. Renders nothing; the tags
// live in the config, Shipsite keeps it current, and this component reads it
// at run time — no tag value is ever written into the source.
import { useEffect } from "react";
import siteConfig from "@/lib/site-config.json";

type AnalyticsTags = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

export function AnalyticsTags(): null {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    const tags = (siteConfig as { analyticsTags?: AnalyticsTags }).analyticsTags;
    if (!tags) return;
    const w = window as any;
    // Strict-mode and re-mounts append once.
    if (w.__shipsiteAnalyticsTags) return;
    w.__shipsiteAnalyticsTags = true;

    const add = (src: string, attrs: Record<string, string> = {}) => {
      if (document.querySelector(`script[src="${src}"]`)) return;
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      for (const [name, value] of Object.entries(attrs)) script.setAttribute(name, value);
      document.head.appendChild(script);
    };

    if (typeof tags.ga4 === "string" && tags.ga4) {
      w.dataLayer = w.dataLayer || [];
      w.gtag = function () { w.dataLayer.push(arguments); };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      add(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`);
    }

    if (typeof tags.clarity === "string" && tags.clarity) {
      w.clarity = w.clarity || function () { (w.clarity.q = w.clarity.q || []).push(arguments); };
      add(`https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`);
    }

    if (typeof tags.gtm === "string" && tags.gtm) {
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      add(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(tags.gtm)}`);
    }

    if (typeof tags.cloudflare === "string" && tags.cloudflare) {
      // The vendor's beacon token comes from the config, never written here.
      add("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }

    if (typeof tags.plausible?.src === "string" && tags.plausible.src) {
      const attrs: Record<string, string> = {};
      if (typeof tags.plausible.domain === "string" && tags.plausible.domain) {
        attrs["data-domain"] = tags.plausible.domain;
      }
      add(tags.plausible.src, attrs);
    }
  }, []);
  return null;
}
