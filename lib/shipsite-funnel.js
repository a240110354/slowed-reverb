// The selling funnel's one delegate (platform contract: lib/shipsite-funnel.d.ts). It reports
// paywall_shown and cta_click from the data-shipsite-paywall / data-shipsite-cta marks a site's
// paywall cards carry; the first install on a page wins.
export function installShipsiteFunnel(track) {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  const w = window;
  if (w.__shipsiteFunnel) return w.__shipsiteFunnel; // the first install on a page wins
  const seen = new WeakSet();
  const props = (el, attr) => {
    const out = {};
    const moment = el.getAttribute(attr);
    if (moment) out.moment = moment;
    const offer = el.getAttribute("data-offer");
    if (offer) out.offer = offer;
    const tier = el.getAttribute("data-product") || el.getAttribute("data-tier");
    if (tier) out.tier = tier;
    const experiment = el.getAttribute("data-experiment");
    if (experiment) out.experiment = experiment;
    const variant = el.getAttribute("data-variant");
    if (variant) out.variant = variant;
    return out;
  };
  const report = (el) => {
    if (seen.has(el)) return;
    seen.add(el);
    track("paywall_shown", props(el, "data-shipsite-paywall"));
  };
  const observe = (el) => {
    if (io) io.observe(el);
    else requestAnimationFrame(() => report(el));
  };
  const io = typeof IntersectionObserver === "function"
    ? new IntersectionObserver((entries) => {
        for (const e of entries) if (e.isIntersecting) { report(e.target); io.unobserve(e.target); }
      }, { threshold: 0.25 })
    : null;
  const watch = (root) => { root.querySelectorAll?.("[data-shipsite-paywall]").forEach(observe); };
  watch(document);
  new MutationObserver((changes) => {
    for (const c of changes) c.addedNodes?.forEach((n) => {
      if (!(n instanceof Element)) return;
      watch(n);
      if (n.matches?.("[data-shipsite-paywall]")) observe(n);
    });
  }).observe(document.documentElement, { subtree: true, childList: true });
  document.addEventListener("click", (event) => {
    const el = event.target instanceof Element ? event.target.closest("[data-shipsite-cta]") : null;
    if (!el) return;
    track("cta_click", props(el, "data-shipsite-cta"));
  }, true);
  w.__shipsiteFunnel = { watch };
  return w.__shipsiteFunnel;
}
