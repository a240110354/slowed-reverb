// CSP script-src (CSP_SCRIPT_SRC wrangler var):
//   unset / anything else -> no script-src of either kind (the default). The
//                            enforced header still carries base-uri,
//                            object-src, frame-src, frame-ancestors and
//                            form-action on every response.
//   "enforce"             -> script-src joins the enforced header, by an
//                            explicit per-site decision.
// The default used to be Content-Security-Policy-Report-Only with no report
// endpoint: it enforced nothing, reported nowhere, and every browser logged a
// console error about it on every page, which the QA tester reported as the
// site's defect (Mashup Creator run_0a7bd2d5-2e9-infra-qa, 2026-11-14).
// Enforcing by default is not safe yet: the sites' ad and analytics tags load
// scripts the allowlist cannot foresee, and a blocked script is a broken tool
// or lost revenue that nothing on the page reports.
// The enforce allowlist comes from dist/__shipsite/csp.json (written by the
// postbuild generate-csp-manifest.mjs): per-route sha256 hashes for inline
// scripts plus the sanctioned external script hosts, with 'wasm-unsafe-eval'
// and blob: for the in-browser tools (WebAssembly decoders, blob-URL workers
// and audio worklets). A missing manifest or an unmapped route fails open: no
// script-src is sent for that response, with a console note so the gap is
// observable.
import { checkoutHandoff } from "./lib/shipsite-checkout.mjs";
import { handlePaidApi } from "./backend/paid-loop.mjs";

const cspManifestCache = new WeakMap();

// The site's analytics report through its own Content-Security-Policy. A
// feature that reaches another host (sign-in, payments, a model download)
// adds that host to the header's connect-src or script-src; the measurement
// hosts stay beside it, whatever else the header names. Pitch Changer
// (2026-12-10): the build that turned sign-in on wrote `connect-src 'self'`
// plus Google's sign-in hosts, and every GA4 and Plausible hit was refused
// while the page still carried both tags. withMeasurementHosts runs on the
// final header, so the header can grow anywhere above it. A directive the
// header leaves out allows everything already; with default-src only, the
// directive is spelled out from it. Must stay a superset of what
// shared/measurement-csp.ts reads on the live page.
const MEASUREMENT_SCRIPT_HOSTS = [
  "https://www.googletagmanager.com", "https://*.googletagmanager.com",
  "https://www.google-analytics.com", "https://*.google-analytics.com",
  "https://www.clarity.ms", "https://*.clarity.ms",
  "https://static.cloudflareinsights.com",
  "https://plausible.io",
];
const MEASUREMENT_CONNECT_HOSTS = [
  ...MEASUREMENT_SCRIPT_HOSTS,
  "https://*.analytics.google.com", "https://www.google.com",
  "https://cloudflareinsights.com",
];

/** `policy` with the measurement hosts (plus `extraHosts`: the site's own Plausible and ad hosts from csp.json) in its connect-src and script-src. */
export function withMeasurementHosts(policy, extraHosts = []) {
  const parts = String(policy ?? "").split(";").map((part) => part.trim()).filter(Boolean);
  const named = (name) => parts.findIndex((part) => part.split(/\s+/)[0].toLowerCase() === name);
  const fallback = named("default-src");
  for (const [directive, hosts] of [["connect-src", MEASUREMENT_CONNECT_HOSTS], ["script-src", MEASUREMENT_SCRIPT_HOSTS]]) {
    let at = named(directive);
    if (at < 0) {
      if (fallback < 0) continue;
      parts.push(`${directive} ${parts[fallback].split(/\s+/).slice(1).join(" ")}`.trim());
      at = parts.length - 1;
    }
    const [name, ...sources] = parts[at].split(/\s+/);
    const kept = sources.filter((source) => source.toLowerCase() !== "'none'");
    const have = new Set(kept.map((source) => source.toLowerCase()));
    const added = [...hosts, ...extraHosts.filter((host) => /^https:\/\/[a-z0-9*.-]+$/i.test(String(host)))].filter((host) => !have.has(host.toLowerCase()) && have.add(host.toLowerCase()));
    if (!added.length && kept.length === sources.length) continue;
    parts[at] = [name, ...(kept.length || added.length ? [...kept, ...added] : ["'none'"])].join(" ");
  }
  return parts.join("; ");
}

function loadCspManifest(env, requestUrl) {
  let cached = cspManifestCache.get(env.ASSETS);
  if (!cached) {
    cached = env.ASSETS.fetch(new URL("/__shipsite/csp.json", requestUrl))
      .then(async (response) => {
        if (!response.ok) throw new Error(`status_${response.status}`);
        const manifest = await response.json();
        if (!manifest || typeof manifest !== "object" || typeof manifest.routes !== "object" || manifest.routes === null) {
          throw new Error("malformed_manifest");
        }
        return manifest;
      })
      .catch((error) => {
        console.warn(`csp-manifest-unavailable: withholding script-src (fail-open): ${error?.message ?? error}`);
        return null;
      });
    cspManifestCache.set(env.ASSETS, cached);
  }
  return cached;
}

// Request pathname -> manifest route key. Must stay behavior-identical to
// routeKeyForDistPath in scripts/generate-csp-manifest.mjs.
export function cspRouteKey(pathname) {
  let path = pathname;
  if (path.endsWith("/index.html")) path = path.slice(0, -"/index.html".length);
  else if (path.endsWith(".html")) path = path.slice(0, -".html".length);
  while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path === "" ? "/" : path;
}

// huggingface.co answers a model download whose Referer is a *.workers.dev
// page with a 404 and no CORS header, while the same request with no Referer,
// or with a custom-domain or pages.dev Referer, gets its CDN redirect and
// Access-Control-Allow-Origin (measured 2026-11-17). Under
// strict-origin-when-cross-origin every preview's on-device model failed to
// load and the tool fell back silently (Mashup Creator HTDemucs). A page on
// workers.dev (previews, dev Workers, a site with no domain yet) therefore
// sends no Referer off its own origin; a site on its own domain keeps the
// default policy, so ad networks, partners' referral reports and API keys
// restricted by referrer still see where the visitor came from. Must stay
// behavior-identical to referrerPolicyFor in worker.backend.mjs.
export function referrerPolicyFor(requestUrl) {
  let host = "";
  try { host = new URL(requestUrl).hostname.toLowerCase(); } catch { /* unparsable: strictest */ return "same-origin"; }
  return host === "workers.dev" || host.endsWith(".workers.dev") ? "same-origin" : "strict-origin-when-cross-origin";
}

// Search hygiene the asset layer leaves out (claude-seo audit of Beat Maker,
// 2026-11-18). Must stay behavior-identical to the same functions in
// worker.backend.mjs.
// - A visitor or crawler on plain http is sent to https once, permanently.
//   HSTS only works after a first https visit, and http answered 200, so
//   every page also existed at a second, insecure URL. Local hosts
//   (wrangler dev, the local stack) keep http.
export function httpsRedirectFor(requestUrl) {
  let url;
  try { url = new URL(requestUrl); } catch { return null; }
  if (url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || /^[\d.]+$/.test(host) || host.startsWith("[")) return null;
  url.protocol = "https:";
  return url.toString();
}

// - A page or crawler request is moved with 301. Any other method (a
//   webhook or form POST sent to http) gets 308, because a 301 lets the
//   client resend it as a GET without its body.
export function httpsRedirectStatus(method) {
  return method === "GET" || method === "HEAD" ? 301 : 308;
}

// - The asset layer's trailing-slash redirect (/pricing -> /pricing/) is a
//   307, which says "temporary"; the slash URL is the canonical one for
//   good, so the redirect says so (308 keeps the method like 307 does).
export function permanentRedirectStatus(status) {
  return status === 307 ? 308 : status;
}

// - Next's hashed build output (/_next/static/), and the platform files
//   emit-static-assets.mjs names by their hash (/__shipsite/static/), never
//   change under their name, yet they were served max-age=0, so every page
//   view re-checked every script and stylesheet. Hashed files are cached for
//   a year, on a 304 too, since a revalidation answer replaces the cached
//   headers.
export function cacheControlFor(pathname, status) {
  return (status === 200 || status === 304) && (pathname.startsWith("/_next/static/") || pathname.startsWith("/__shipsite/static/")) ? "public, max-age=31536000, immutable" : null;
}

// Retained public stylesheets (starter helper). A production deploy that
// changes a hashed CSS name while the visitor's HTML still names the old one
// answers a 404; the exact stylesheet an earlier deploy served is kept in the
// edge cache and restored for that one case. GET only, no query, no
// Authorization or Range, and only public hashed CSS paths; everything else —
// preview deploys, other methods, every miss that was never cached — passes
// through untouched. Cache availability never blocks asset delivery.
async function retainedStyle(request, response, env, ctx) {
  const url = new URL(request.url);
  if (env.SHIPSITE_ENVIRONMENT !== "production" || request.method !== "GET" || url.search ||
      request.headers.has("Authorization") || request.headers.has("Range") ||
      !/^\/(?:_next\/static\/(?:chunks|css)|__shipsite\/static)\/(?:recipe\.)?[a-z0-9_-]{8,}\.css$/i.test(url.pathname)) return response;
  try {
    const cache = globalThis.caches?.default;
    if (!cache) return response;
    if (response.status === 404) {
      const old = await cache.match(url.href);
      if (old?.status === 200 && old.headers.get("X-Shipsite-Style") === "1" && /^text\/css\b/i.test(old.headers.get("Content-Type"))) return old;
    }
    if (ctx?.waitUntil && response.status === 200 && /^text\/css\b/i.test(response.headers.get("Content-Type")) &&
        !response.headers.has("Set-Cookie") && !/private|no-store/i.test(response.headers.get("Cache-Control"))) {
      const copy = new Response(response.clone().body, { headers: {
        "Content-Type": "text/css; charset=utf-8", "Cache-Control": "public, max-age=2592000, immutable", "X-Shipsite-Style": "1",
      } });
      ctx.waitUntil(cache.put(url.href, copy).catch(() => {}));
    }
  } catch { /* Cache availability never blocks asset delivery. */ }
  return response;
}

// ---- The site's own API surface (backend contract: WORKER_REQUIRED) ----
// POST /api/_site/contact: the contact form. Stored in the site's D1
// (binding DB, table shipsite_contact_messages, read by the owner's Studio
// inbox), rate-limited in memory per visitor as the contract states. The tool
// itself is in-browser; no audio bytes ever reach this Worker, and no other
// /api route exists. A visitor who opens the address in a browser is sent to
// the contact page, not shown raw JSON.

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });

const CONTACT_WINDOW_MS = 60 * 60 * 1000;
const CONTACT_LIMIT = 5;
const contactHits = new Map(); // isolate-local, per the contract's in-memory limit

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function handleContact(request, env) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid_input" }, 400);
  }
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const email = typeof body?.email === "string" ? body.email.trim() : "";
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const wellFormed =
    name.length > 0 && name.length <= 200 &&
    email.length > 0 && email.length <= 320 && EMAIL_SHAPE.test(email) &&
    message.length > 0 && message.length <= 5000;
  if (!wellFormed) return json({ error: "invalid_input" }, 400);
  const ipHash = await sha256Hex(`${request.headers.get("CF-Connecting-IP") ?? "unknown"}|${env.SHIPSITE_ENVIRONMENT ?? ""}`);
  const now = Date.now();
  const hits = (contactHits.get(ipHash) ?? []).filter((at) => now - at < CONTACT_WINDOW_MS);
  if (hits.length >= CONTACT_LIMIT) return json({ error: "rate_limited" }, 429);
  hits.push(now);
  contactHits.set(ipHash, hits);
  // Row shape per the backend contract (001_contact_messages), which the
  // owner's Studio inbox reads: id "msg_" + 16 hex, the page the message was
  // sent from, the payload as JSON, and an ISO created_at.
  const id = "msg_" + [...crypto.getRandomValues(new Uint8Array(8))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  let path = new URL(request.url).pathname;
  const referer = request.headers.get("Referer");
  if (referer) {
    try { path = new URL(referer).pathname; } catch { /* keep request path */ }
  }
  const createdAt = new Date().toISOString();
  await env.DB.prepare("INSERT INTO shipsite_contact_messages (id, path, payload, created_at) VALUES (?, ?, ?, ?)")
    .bind(id, path, JSON.stringify({ name, email, message }), createdAt)
    .run();
  return json({ ok: true });
}

// POST /api/_site/events: the site's own event record (owner-accounts.md).
// The measurement kit mounted on every page posts the key events (visit = a
// page_view with props.entrance, task_start, task_complete, export); each
// accepted one is stored in D1 (table shipsite_events, id "evt_" + 16 hex,
// occurred_at = this Worker's time, sid only in the session mode after
// consent, empty in the aggregate mode). Payment event names are refused —
// only the Worker's own payment code writes those — visitors are
// rate-limited, and the record is a rolling 90-day window. A visitor who
// opens the address is sent to the home page, not shown raw JSON.
const EVENT_NAME_SHAPE = /^[a-z][a-z0-9_]{1,39}$/;
// Local audio completion is a browser claim, not a verified task settlement.
const SERVER_ONLY_EVENT_NAMES = new Set(["purchase", "refund", "checkout_started", "checkout_completed", "trial_task"]);
const visitorHits = new Map(); // isolate-local, per the contract's in-memory limit

async function handleEvents(request, env) {
  if (request.method !== "POST") return new Response(null, { status: 303, headers: { Location: "/" } });
  let payload = null;
  try { payload = await request.json(); } catch { payload = null; }
  const name = typeof payload?.name === "string" ? payload.name : "";
  if (!EVENT_NAME_SHAPE.test(name) || SERVER_ONLY_EVENT_NAMES.has(name)) return json({ error: "bad_event" }, 400);
  const visitor = request.headers.get("x-shipsite-qa-visit") ?? "";
  if (visitor) {
    const now = Date.now();
    const seen = visitorHits.get(visitor);
    if (!seen || now - seen.at > 60000) visitorHits.set(visitor, { at: now, count: 1 });
    else seen.count += 1;
    if ((visitorHits.get(visitor)?.count ?? 0) > 120) return json({ error: "rate_limited" }, 429);
  }
  const props = payload?.props && typeof payload.props === "object" && !Array.isArray(payload.props) ? payload.props : {};
  const id = "evt_" + [...crypto.getRandomValues(new Uint8Array(8))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  await env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(
      id,
      name,
      String(payload?.path ?? "/").slice(0, 256),
      JSON.stringify(props),
      new Date().toISOString(),
      // Aggregate mode: no visit id is kept with the event.
      typeof payload?.sid === "string" ? payload.sid.slice(0, 64) : "",
    )
    .run();
  await env.DB.prepare("DELETE FROM shipsite_events WHERE occurred_at < ?")
    .bind(new Date(Date.now() - 90 * 86400000).toISOString())
    .run();
  return new Response(null, { status: 204 });
}

async function serve(request, env, ctx) {
    const secureUrl = httpsRedirectFor(request.url);
    if (secureUrl) return new Response(null, { status: httpsRedirectStatus(request.method), headers: { Location: secureUrl, "Cache-Control": "public, max-age=3600" } });
    if (env.SHIPSITE_ENVIRONMENT === "production" && env.NEXT_PUBLIC_SITE_URL) {
      const incoming = new URL(request.url);
      const site = new URL(env.NEXT_PUBLIC_SITE_URL);
      if (incoming.host !== site.host && (incoming.hostname === `www.${site.hostname}` || incoming.hostname.endsWith(".workers.dev"))) {
        incoming.host = site.host;
        return Response.redirect(incoming.href, httpsRedirectStatus(request.method));
      }
    }
    if (new URL(request.url).pathname === "/api/_site/contact") {
      const response = request.method === "POST" ? await handleContact(request, env) : new Response(null, { status: 303, headers: { Location: "/contact/" } });
      const apiHeaders = new Headers(response.headers);
      apiHeaders.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
      apiHeaders.set("X-Content-Type-Options", "nosniff");
      if (env.SHIPSITE_ENVIRONMENT === "preview") apiHeaders.set("X-Robots-Tag", "noindex, nofollow");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: apiHeaders });
    }
    // The measurement kit (lib/shipsite-events.ts, platform code mounted on
    // every page) posts the site's key events (visit = a page_view with
    // props.entrance, task_start, task_complete, export) to
    // /api/_site/events. The backend contract for this site stores each
    // accepted event in the D1 bound as DB, table shipsite_events (id
    // "evt_" + 16 lowercase hex, occurred_at = this Worker's time, sid only
    // in the session mode after consent and empty in the aggregate mode);
    // payment event names are refused, the record keeps 90 days, and
    // visitors are rate-limited. A visitor who opens the address is sent to
    // the home page, not shown raw JSON or an error.
    if (new URL(request.url).pathname === "/api/_site/events") {
      const response = await handleEvents(request, env);
      const apiHeaders = new Headers(response.headers);
      apiHeaders.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
      apiHeaders.set("X-Content-Type-Options", "nosniff");
      if (env.SHIPSITE_ENVIRONMENT === "preview") apiHeaders.set("X-Robots-Tag", "noindex, nofollow");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: apiHeaders });
    }
    // Sign-in and the paid loop (backend/paid-loop.mjs): Google OAuth, the
    // session read AccountArea uses, and the Waffo one-time Pro checkout,
    // return and webhook. Same API header treatment as the other /api
    // routes; the checkout handoff below only touches /api/pay/checkout.
    if (new URL(request.url).pathname.startsWith("/api/auth/") || new URL(request.url).pathname.startsWith("/api/pay/")) {
      const response = await handlePaidApi(request, env, ctx);
      const apiHeaders = new Headers(response.headers);
      apiHeaders.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
      apiHeaders.set("X-Content-Type-Options", "nosniff");
      if (env.SHIPSITE_ENVIRONMENT === "preview") apiHeaders.set("X-Robots-Tag", "noindex, nofollow");
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers: apiHeaders });
    }
    let response = await env.ASSETS.fetch(request);
    // Public hashed CSS retention: on a production 404, retainedStyle may
    // hand back the stylesheet a previous deploy cached; every other answer
    // comes back unchanged. The headers below are applied to what it
    // returns, so a restored stylesheet carries the same security and cache
    // headers as a fresh one.
    response = await retainedStyle(request, response, env, ctx);
    const headers = new Headers(response.headers);
    const cacheControl = cacheControlFor(new URL(request.url).pathname, response.status);
    if (cacheControl) headers.set("Cache-Control", cacheControl);
    // The assets layer answers a miss (404) with no Content-Type header at
    // all. Paired with the nosniff header this worker always sets, firefox
    // reports any such script/style miss as `blocked due to MIME type ("")
    // mismatch` — which reads like a serving bug and buried a propagation
    // 404 behind a MIME mystery (run_2873ca24-9c0-infra, 2026-08-12). A body
    // without a declared type is served as plain text, so the block message
    // names an honest type and the 404 stays diagnosable as a 404.
    if (!headers.has("Content-Type")) headers.set("Content-Type", "text/plain; charset=utf-8");
    const preview = env.SHIPSITE_ENVIRONMENT === "preview";
    headers.set("Content-Security-Policy", `base-uri 'self'; object-src 'none'; frame-src 'self' https://www.youtube-nocookie.com; frame-ancestors ${preview ? "https://shipsite.ai https://www.shipsite.ai" : "'none'"}; form-action 'self' https://accounts.google.com https://connect.stripe.com`);
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    headers.set("X-Content-Type-Options", "nosniff");
    if (!preview) headers.set("X-Frame-Options", "DENY");
    else headers.delete("X-Frame-Options");
    headers.set("Referrer-Policy", referrerPolicyFor(request.url));
    headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
    if (env.CF_VERSION_METADATA?.id) headers.set("X-Shipsite-Worker-Version", env.CF_VERSION_METADATA.id);
    const enforceScriptSrc = String(env.CSP_SCRIPT_SRC ?? "").toLowerCase() === "enforce";
    if (enforceScriptSrc && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      // Unknown paths serve the exported 404 page, so its hashes are the
      // right ones for every 404 response regardless of the requested path.
      const routeKey = response.status === 404 ? "/404" : cspRouteKey(new URL(request.url).pathname);
      const hashes = manifest?.routes?.[routeKey];
      if (Array.isArray(hashes)) {
        const hosts = Array.isArray(manifest.hosts) ? manifest.hosts : [];
        const scriptSrc = ["script-src 'self' 'wasm-unsafe-eval' blob:", ...hosts, ...hashes.map((hash) => `'${hash}'`)].join(" ");
        headers.set("Content-Security-Policy", `${headers.get("Content-Security-Policy")}; ${scriptSrc}; worker-src 'self' blob:`);
      } else if (manifest) {
        console.warn(`csp-route-unmapped:${routeKey} — withholding script-src (fail-open)`);
      }
    }
    const policy = headers.get("Content-Security-Policy") ?? "";
    if (/(^|;)\s*(connect-src|script-src|default-src)\s/i.test(policy) && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      headers.set("Content-Security-Policy", withMeasurementHosts(policy, Array.isArray(manifest?.hosts) ? manifest.hosts : []));
    }
    const status = permanentRedirectStatus(response.status);
    return new Response(response.body, { status, statusText: status === response.status ? response.statusText : "Permanent Redirect", headers });
}

// The inline checkout handoff (lib/shipsite-checkout.mjs, platform-owned)
// wraps the Worker once: GET /api/pay/status gains the X-Shipsite-Checkout
// marker, and the page's POST /api/pay/checkout becomes the JSON
// { redirect } it expects, with the session cookies it set preserved and
// the provider's error body never shown.
export default { fetch: checkoutHandoff(serve) };
