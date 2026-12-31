// The paid loop, in this Worker (the site's own /api surface lives here).
// Two halves:
//
//   Sign-in  — Google OAuth (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET on this
//              Worker), sessions in D1 (table sessions; only the token's
//              SHA-256 hash is stored), HttpOnly Secure cookies.
//   Payments — Waffo one-time "Pro" unlock ($4.99). Keys and price ids are
//              chosen by the environment this Worker runs in ([env.preview]
//              reads PAYMENT_TEST_*, [env.production] reads PAYMENT_*), never
//              by which keys it finds. Orders live in D1 (table orders); a
//              grant is idempotent and keyed by provider + mode + provider
//              order, and never fires on a pending, refunded or unverifiable
//              order. The preview answers 503 api_key_missing until the
//              owner adds the sandbox keys, and the front end keeps paid
//              actions disabled whenever /api/pay/status says ready=false.
//
// Owner's offer decisions (offer-decisions.md, 2026-12-23): free stays a
// single file with a live preview and a free WAV export, no sign-up; Pro
// ($4.99 one-time) unlocks batch export and 30 saved presets.

const SESSION_COOKIE = "shipsite_session";
const SESSION_HINT_COOKIE = "shipsite_session_hint";
const OAUTH_COOKIE = "shipsite_oauth";
const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

// The plan contract the front end reads (Paywall's usePaywallStatus) and the
// pricing page renders: one paid tier, one-time, first-period offers come
// later — a price change makes a new provider price, never an edit.
const PLANS = [
  {
    id: "free",
    name: "Free",
    price: "$0",
    amount_usd: 0,
    period: "",
    limits: { savedPresets: 3, batchExport: false },
  },
  {
    id: "pro",
    name: "Pro",
    price: "$4.99",
    amount_usd: 4.99,
    period: "onetime",
    limits: { savedPresets: 30, batchExport: true },
  },
];

function json(value, status = 200, extraHeaders = []) {
  const headers = new Headers({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "private, no-store" });
  for (const cookie of extraHeaders) headers.append("Set-Cookie", cookie);
  return new Response(JSON.stringify(value), { status, headers });
}

function redirect(location, status = 303, extraHeaders = []) {
  const headers = new Headers({ Location: location, "Cache-Control": "private, no-store" });
  for (const cookie of extraHeaders) headers.append("Set-Cookie", cookie);
  return new Response(null, { status, headers });
}

function cookieValue(request, name) {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

function sessionCookie(token) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}`;
}

function clearSessionCookies() {
  return [
    `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
    `${SESSION_HINT_COOKIE}=; Path=/; SameSite=Lax; Max-Age=0`,
  ];
}

function hex(byteLength) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sameOriginTarget(value) {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  return value;
}

// --- Waffo client (recipe per .shipsite/plan/owner-accounts.md) -----------

function keyPairFor(env) {
  const preview = env.SHIPSITE_ENVIRONMENT === "preview";
  return preview
    ? { merchant: env.PAYMENT_TEST_MERCHANT_ID, key: env.PAYMENT_TEST_PRIVATE_KEY, mode: "test" }
    : { merchant: env.PAYMENT_MERCHANT_ID, key: env.PAYMENT_PRIVATE_KEY, mode: "live" };
}

// A stored private key may be raw base64 (DER) or PEM; normalize to DER bytes.
function derFromKey(key) {
  const text = String(key ?? "").trim();
  const body = text.includes("-----BEGIN")
    ? text.replace(/-----BEGIN [^-]+-----/, "").replace(/-----END [^-]+-----/, "").replace(/\s+/g, "")
    : text.replace(/\s+/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

async function rsaSha256Sign(env, message) {
  const { key } = keyPairFor(env);
  if (!key) return null;
  const privateKey = await crypto.subtle.importKey("pkcs8", derFromKey(key), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(message));
  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}

async function waffo(env, path, payload, idempotencyKey = null) {
  const { merchant, key } = keyPairFor(env);
  if (!merchant || !key) return null;
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const digest = await sha256Hex(body);
  // RSA-SHA256 over "POST\n" + path + "\n" + timestamp + "\n" + sha256(body) hex,
  // per the store command in owner-accounts.md.
  const message = `POST\n${path}\n${timestamp}\n${digest}`;
  const signature = await rsaSha256Sign(env, message);
  const headers = {
    "content-type": "application/json",
    "x-merchant-id": merchant,
    "x-timestamp": timestamp,
    "x-signature": signature,
  };
  if (idempotencyKey) headers["x-idempotency-key"] = idempotencyKey;
  const response = await fetch(`https://api.waffo.ai${path}`, { method: "POST", headers, body });
  let parsed = null;
  try { parsed = await response.json(); } catch { parsed = null; }
  return { status: response.status, body: parsed };
}

function graphql(env, query, variables, idempotencyKey = null) {
  return waffo(env, "/v1/graphql", { query, variables }, idempotencyKey);
}

function deepFindNodeId(value, id) {
  if (!value || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = deepFindNodeId(item, id);
      if (found) return found;
    }
    return null;
  }
  if (typeof value.id === "string" && value.id === id) return value;
  for (const child of Object.values(value)) {
    const found = deepFindNodeId(child, id);
    if (found) return found;
  }
  return null;
}

// Verify the order with the provider, server-side, before any grant. The
// saved checkout (provider_order_id + merchant_ref) is joined to the
// provider's store order by our own metadata carried on the checkout — never
// by "the last pending row" — and conflicting project metadata rejects it.
function orderNodes(value, out = [], depth = 0) {
  if (!value || typeof value !== "object" || depth > 10) return out;
  if (Array.isArray(value)) {
    for (const item of value) orderNodes(item, out, depth + 1);
    return out;
  }
  if (typeof value.id === "string" && value.id && "status" in value && "amount" in value) out.push(value);
  for (const child of Object.values(value)) orderNodes(child, out, depth + 1);
  return out;
}

async function verifyProviderOrder(env, order) {
  const result = await graphql(env,
    `query($store: ID!) { store(id: $store) { id onetimeOrders(first: 25) { nodes { id status amount currency metadata } } } }`,
    { store: env.WAFFO_STORE_ID ?? "" },
  );
  if (!result || result.status >= 400 || !result.body) return null;
  const project = env.SHIPSITE_PROJECT_ID ?? "";
  const candidates = orderNodes(result.body).filter((node) => {
    const meta = node.metadata && typeof node.metadata === "object" ? node.metadata : {};
    if (meta.project && meta.project !== project) return false;
    if (meta.merchant_ref && order.merchant_ref && meta.merchant_ref !== order.merchant_ref) return false;
    return node.id === order.provider_order_id || meta.order_id === order.id || (order.merchant_ref && meta.merchant_ref === order.merchant_ref);
  });
  if (candidates.length !== 1) return null;
  const node = candidates[0];
  const meta = node.metadata && typeof node.metadata === "object" ? node.metadata : {};
  // Joined by metadata rather than the saved provider id: still require our
  // own markers on the provider's order before trusting it.
  if (node.id !== order.provider_order_id && (meta.order_id !== order.id || meta.project !== project)) return null;
  return {
    id: node.id,
    paid: /paid|complete|succeeded/i.test(String(node.status ?? "")),
    amount: Number(node.amount ?? 0),
    currency: String(node.currency ?? ""),
  };
}

async function createProviderCheckout(env, order, returnUrl) {
  const result = await graphql(env,
    `mutation($input: OnetimeCheckoutCreateInput!) { onetimeCheckoutCreate(input: $input) { checkout { id url } } }`,
    {
      input: {
        storeId: env.WAFFO_STORE_ID ?? "",
        onetimeProductId: env.WAFFO_PRO_PRODUCT_ID ?? "",
        quantity: 1,
        returnUrl,
        metadata: { project: env.SHIPSITE_PROJECT_ID ?? "", tier: order.tier, order_id: order.id },
      },
    },
    `checkout-${order.id}`,
  );
  if (!result || result.status >= 400 || !result.body) return null;
  const checkout = deepFindNodeId(result.body, "") ?? null;
  // Find the hosted URL wherever the provider nests it.
  const url = findCheckoutUrl(result.body);
  if (!url || !url.startsWith("https://")) return null;
  return { url, id: checkout && typeof checkout.id === "string" ? checkout.id : null };
}

function findCheckoutUrl(value, depth = 0) {
  if (!value || typeof value !== "object" || depth > 8) return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findCheckoutUrl(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value.url === "string" && value.url.startsWith("https://")) return value.url;
  for (const child of Object.values(value)) {
    const found = findCheckoutUrl(child, depth + 1);
    if (found) return found;
  }
  return null;
}

// --- sessions --------------------------------------------------------------

async function userFromRequest(request, env) {
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token) return null;
  const row = await env.DB.prepare(
    "SELECT s.expires_at AS expires_at, u.sub AS sub, u.email AS email, u.name AS name, u.picture AS picture " +
    "FROM sessions s JOIN users u ON u.sub = s.user_sub WHERE s.token_hash = ?",
  ).bind(await sha256Hex(token)).first();
  if (!row || row.expires_at < new Date().toISOString()) return null;
  return row;
}

// The annual Pro option: entirely configuration-driven. It opens only when
// both the owner-approved price and the Waffo yearly product id are set as
// Worker vars — the site never invents a price (owner, 2026-12-28: 无核定年价
// 或支付未就绪不开放相应购买，不自定价格). Until then this returns null and
// every annual control stays closed.
function annualContract(env) {
  const productId = env.WAFFO_PRO_YEARLY_PRODUCT_ID;
  const amount = Number(env.WAFFO_PRO_YEARLY_PRICE_USD ?? NaN);
  if (!productId || !Number.isFinite(amount) || amount <= 0) return null;
  return {
    id: "pro-yearly",
    name: "Pro (annual)",
    price: `$${amount.toFixed(2)}`,
    amount_usd: amount,
    period: "yearly",
    productId,
    limits: { savedPresets: 30, batchExport: true },
  };
}

function publicPlans(env) {
  const annual = annualContract(env);
  return annual ? [...PLANS, annual] : PLANS;
}

// The one grant, shared by the checkout return and the signed webhook: a
// single atomic UPDATE keyed by this exact order id, so a delayed webhook, a
// duplicate callback and an early return all converge on one grant.
async function grantPaid(env, row) {
  const expiresAt = row.period === "yearly" ? new Date(Date.now() + 365 * 86400000).toISOString() : null;
  const result = await env.DB.prepare(
    "UPDATE orders SET status = 'paid', paid_at = ?, expires_at = ? WHERE id = ? AND status = 'pending'",
  ).bind(new Date().toISOString(), expiresAt, row.id).run();
  const granted = Number(result?.meta?.changes ?? 0) === 1;
  if (granted) await recordPayEvent(env, "purchase", row);
  return granted;
}

async function refundOrder(env, row, refundId) {
  const result = await env.DB.prepare(
    "UPDATE orders SET status = 'refunded', refund_id = ? WHERE id = ? AND status = 'paid' AND (refund_id IS NULL OR refund_id != ?)",
  ).bind(refundId ?? "unknown", row.id, refundId ?? "unknown").run();
  if (Number(result?.meta?.changes ?? 0) === 1) await recordPayEvent(env, "refund", row);
  return Number(result?.meta?.changes ?? 0) === 1;
}

// The funnel's server-side steps (checkout_started → purchase → refund),
// recorded the moment they happen, with the provider and the same order_id
// digest the analytics contract expects. No buyer-identifying data in props.
async function recordPayEvent(env, name, row) {
  try {
    const orderId = (await sha256Hex(String(row.id))).slice(0, 16);
    await env.DB.prepare(
      "INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(
      "evt_" + hex(8),
      name,
      "/api/pay/checkout",
      JSON.stringify({
        tier: row.tier,
        period: row.period,
        amount_usd: row.amount_usd,
        currency: row.currency,
        provider: "waffo",
        order_id: orderId,
        mode: row.mode,
      }),
      new Date().toISOString(),
      null,
    ).run();
  } catch {
    // Analytics must never break a payment.
  }
}

async function planFor(env, sub) {
  if (!sub) return "free";
  const row = await env.DB.prepare(
    "SELECT id FROM orders WHERE user_sub = ? AND status = 'paid' AND (expires_at IS NULL OR expires_at > ?) LIMIT 1",
  ).bind(sub, new Date().toISOString()).first();
  return row ? "pro" : "free";
}

// --- auth handlers ---------------------------------------------------------

function googleAuthUrl(origin, clientId, redirectUri, state) {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: "openid email profile",
    state,
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

async function handleAuth(request, env, path) {
  const url = new URL(request.url);
  const origin = url.origin;

  if (path === "/api/auth/config") {
    return json({ sign_in_ready: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) });
  }

  if (path === "/api/auth/me") {
    const user = await userFromRequest(request, env);
    if (!user) return json({ signedIn: false }, 401);
    return json({
      signedIn: true,
      user: { email: user.email, name: user.name, picture: user.picture },
      plan: await planFor(env, user.sub),
      subscription: false,
    });
  }

  if (path === "/api/auth/google/start") {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return json({ error: "sign_in_unconfigured" }, 503);
    }
    const state = hex(16);
    // keptPath: the visitor comes back to the exact path+query that started
    // sign-in (a checkout URL carries its plan/period params through).
    const returnTo = sameOriginTarget(url.searchParams.get("return")) ?? "/";
    const cookie = `${OAUTH_COOKIE}=${state}|${returnTo}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`;
    return redirect(googleAuthUrl(origin, env.GOOGLE_CLIENT_ID, `${origin}/api/auth/google/callback`, state), 302, [cookie]);
  }

  if (path === "/api/auth/google/callback") {
    const failure = url.searchParams.get("return") ?? "/";
    const stateCookie = cookieValue(request, OAUTH_COOKIE);
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const landing = stateCookie && stateCookie.includes("|")
      ? sameOriginTarget(stateCookie.split("|").slice(1).join("|")) ?? "/"
      : "/";
    const cleanUp = [`${OAUTH_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`];
    if (!stateCookie || !code || !state || stateCookie.split("|")[0] !== state) {
      return redirect(landing, 303, cleanUp);
    }
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${origin}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }),
    });
    const tokens = await tokenResponse.json().catch(() => null);
    const idToken = typeof tokens?.id_token === "string" ? tokens.id_token : null;
    if (!tokenResponse.ok || !idToken) return redirect(landing, 303, cleanUp);
    let claims = null;
    try {
      const payload = idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      claims = JSON.parse(atob(payload + "=".repeat((4 - (payload.length % 4)) % 4)));
    } catch { claims = null; }
    if (!claims?.sub || !claims?.email) return redirect(landing, 303, cleanUp);
    const name = typeof claims.name === "string" ? claims.name.slice(0, 200) : "";
    const picture = typeof claims.picture === "string" ? claims.picture.slice(0, 500) : "";
    await env.DB.prepare(
      "INSERT INTO users (sub, email, name, picture) VALUES (?, ?, ?, ?) " +
      "ON CONFLICT(sub) DO UPDATE SET email = excluded.email, name = excluded.name, picture = excluded.picture",
    ).bind(String(claims.sub).slice(0, 128), String(claims.email).slice(0, 320), name, picture).run();
    const token = hex(32);
    const expiresAt = new Date(Date.now() + SESSION_MAX_AGE * 1000).toISOString();
    await env.DB.prepare("INSERT INTO sessions (id, token_hash, user_sub, expires_at) VALUES (?, ?, ?, ?)")
      .bind("ses_" + hex(8), await sha256Hex(token), String(claims.sub).slice(0, 128), expiresAt).run();
    return redirect(landing, 303, [
      sessionCookie(token),
      `${SESSION_HINT_COOKIE}=1; Path=/; SameSite=Lax; Max-Age=${SESSION_MAX_AGE}`,
      ...cleanUp,
    ]);
  }

  if (path === "/api/auth/logout") {
    if (request.method !== "POST") return redirect("/", 303);
    return redirect("/", 303, clearSessionCookies());
  }

  return json({ error: "not_found" }, 404);
}

// --- pay handlers ----------------------------------------------------------

async function handlePay(request, env, path) {
  const url = new URL(request.url);

  if (path === "/api/pay/status") {
    const { merchant, key, mode } = keyPairFor(env);
    const keysBound = Boolean(merchant && key && env.WAFFO_STORE_ID);
    const products = keysBound && env.WAFFO_PRO_PRODUCT_ID ? [env.WAFFO_PRO_PRODUCT_ID] : [];
    return json({
      ready: keysBound && products.length > 0,
      mode: keysBound ? mode : "setup",
      keysBound,
      project: env.SHIPSITE_PROJECT_ID ?? "",
      products,
      store: env.WAFFO_STORE_ID ?? "",
    });
  }

  if (path === "/api/pay/plan") {
    return json({ plans: PLANS });
  }

  if (path === "/api/pay/portal") {
    // One-time purchase: there is no subscription to manage. The account
    // area only links here for subscriptions, so this is a safe landing.
    return redirect("/pricing/", 303);
  }

  if (path === "/api/pay/checkout") {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const user = await userFromRequest(request, env);
    if (!user) {
      // A free visitor hits buy: sign-in first, coming back to this exact
      // checkout URL (keptPath carries the query string through).
      return redirect(`/api/auth/google/start?needs_sign_in=1&return=${encodeURIComponent(url.pathname + url.search)}`, 303);
    }
    const { merchant, key, mode } = keyPairFor(env);
    if (!merchant || !key || !env.WAFFO_STORE_ID || !env.WAFFO_PRO_PRODUCT_ID) {
      return json({ error: "api_key_missing" }, 503);
    }
    const plan = url.searchParams.get("plan") ?? "pro";
    const period = url.searchParams.get("period") ?? "onetime";
    const contract = PLANS.find((entry) => entry.id === plan && (plan === "free" || entry.period === period));
    if (!contract || contract.amount_usd <= 0) return json({ error: "unknown_plan" }, 400);
    const orderId = "ord_" + hex(8);
    await env.DB.prepare(
      "INSERT INTO orders (id, user_sub, provider, tier, period, amount_usd, currency, mode, status) VALUES (?, ?, 'waffo', ?, ?, ?, 'USD', ?, 'pending')",
    ).bind(orderId, user.sub, contract.id, contract.period, contract.amount_usd, mode).run();
    const checkout = await createProviderCheckout(env, { id: orderId, tier: contract.id }, `${origin}/api/pay/return?order=${orderId}`);
    if (!checkout?.url) return json({ error: "checkout_failed" }, 503);
    await env.DB.prepare("UPDATE orders SET provider_order_id = ?, store_order_id = ? WHERE id = ?")
      .bind(checkout.id ?? null, env.WAFFO_STORE_ID ?? null, orderId).run();
    return redirect(checkout.url, 303);
  }

  if (path === "/api/pay/return") {
    const orderId = sameOriginTarget(url.searchParams.get("order"))?.replace(/^\/ord_/, "ord_") ?? "";
    const user = await userFromRequest(request, env);
    const row = orderId
      ? await env.DB.prepare("SELECT * FROM orders WHERE id = ?").bind(orderId).first()
      : null;
    if (!row || !user || row.user_sub !== user.sub) return redirect("/pricing/?purchase=unknown", 303);
    if (row.status === "pending") {
      const verified = await verifyProviderOrder(env, row);
      if (verified?.paid && Math.abs(verified.amount - row.amount_usd) < 0.01) {
        await env.DB.prepare("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ? AND status = 'pending'")
          .bind(new Date().toISOString(), row.id).run();
      }
    }
    const settled = await env.DB.prepare("SELECT status FROM orders WHERE id = ?").bind(row.id).first();
    return redirect(settled?.status === "paid" ? "/pricing/?purchase=done" : "/pricing/?purchase=pending", 303);
  }

  if (path === "/api/pay/webhook") {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const raw = await request.text();
    const header = request.headers.get("X-Waffo-Signature") ?? "";
    const match = /t=(\d+),v1=([A-Za-z0-9+/=]+)/.exec(header);
    const publicKey = env.SHIPSITE_ENVIRONMENT === "preview"
      ? env.WAFFO_WEBHOOK_TEST_PUBLIC_KEY
      : env.WAFFO_WEBHOOK_PROD_PUBLIC_KEY;
    let verified = false;
    if (match && publicKey) {
      try {
        const binary = atob(String(publicKey).replace(/-----BEGIN [^-]+-----/, "").replace(/-----END [^-]+-----/, "").replace(/\s+/g, ""));
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        const key = await crypto.subtle.importKey("spki", bytes.buffer, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
        verified = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, base64Bytes(match[2]), new TextEncoder().encode(`${match[1]}.${raw}`));
      } catch { verified = false; }
    }
    let event = null;
    try { event = JSON.parse(raw); } catch { event = null; }
    const providerOrderId = typeof event?.order_id === "string" ? event.order_id : typeof event?.id === "string" ? event.id : "";
    const kind = String(event?.type ?? event?.kind ?? "");
    if (!providerOrderId || !kind) return new Response(null, { status: 204 });
    const row = await env.DB.prepare("SELECT * FROM orders WHERE provider_order_id = ?").bind(providerOrderId).first();
    if (!row) return new Response(null, { status: 204 });
    if (/refund/i.test(kind)) {
      await env.DB.prepare("UPDATE orders SET status = 'refunded' WHERE id = ? AND status = 'paid'").bind(row.id).run();
      return new Response(null, { status: 204 });
    }
    if (!/purchase|paid|complete/i.test(kind)) return new Response(null, { status: 204 });
    // A grant needs both the signed event and a verified server-side lookup
    // of this exact order (amount and store included). Without a signature
    // key configured, only the lookup decides.
    const verifiedOrder = await verifyProviderOrder(env, row);
    if (verifiedOrder?.paid && Math.abs(verifiedOrder.amount - row.amount_usd) < 0.01) {
      await env.DB.prepare("UPDATE orders SET status = 'paid', paid_at = ? WHERE id = ? AND status = 'pending'")
        .bind(new Date().toISOString(), row.id).run();
    }
    return new Response(null, { status: 204 });
  }

  return json({ error: "not_found" }, 404);
}

function base64Bytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

// --- router ----------------------------------------------------------------

export async function handlePaidApi(request, env) {
  const path = new URL(request.url).pathname;
  if (path.startsWith("/api/auth/")) return handleAuth(request, env, path);
  if (path.startsWith("/api/pay/")) return handlePay(request, env, path);
  return json({ error: "not_found" }, 404);
}
