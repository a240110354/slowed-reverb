// checks/paid-loop.mjs — offline verification of the paid loop: the trusted
// one-time checkout, the signed-webhook fulfillment and the idempotent
// delivery. Everything runs on in-memory data and an in-process provider
// simulator: no network is opened and no real charge can happen.
//
//   node checks/paid-loop.mjs
//
// Covers: valid / wrong-key / missing signatures, stale timestamps,
// cross-environment events (live flag and stored order mode), wrong amount,
// currency, product, project and unsettled state, closed monthly and annual
// plans, missing credentials, wrong account on the return page, duplicate
// and concurrent callbacks, a delivery write failure retried by the
// provider, success-page bypass, entitlement boundaries (permanent buyout,
// legacy monthly compatibility, yearly expiry, buyout+yearly merge, refund
// revocation) and migration backward-compatibility for the delivery table.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import nodeCrypto from "node:crypto";
import { handlePaidApi } from "../backend/paid-loop.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");

let passed = 0;
const failures = [];
async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`ok   ${name}`);
  } catch (error) {
    failures.push(name);
    console.error(`FAIL ${name}\n     ${error?.stack ?? error}`);
  }
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

// --- an in-memory D1 stand-in implementing exactly the statements the loop issues

class MemDB {
  constructor() {
    this.tables = {
      users: new Map(),
      sessions: new Map(),
      orders: new Map(),
      payment_events: new Map(),
      shipsite_events: new Map(),
    };
    this.failNextPaymentEventInsert = 0;
  }
  prepare(sql) {
    const db = this;
    const exec = (args) => ({
      first: async () => db.first(sql, args),
      run: async () => db.run(sql, args),
      all: async () => db.all(sql, args),
    });
    return {
      bind: (...args) => exec(args),
      first: async () => exec([]).first(),
      run: async () => exec([]).run(),
      all: async () => exec([]).all(),
    };
  }
  norm(sql) { return sql.replace(/\s+/g, " ").trim(); }
  async first(sql, args) {
    const q = this.norm(sql);
    if (q.startsWith("SELECT s.expires_at")) {
      const session = [...this.tables.sessions.values()].find((row) => row.token_hash === args[0]);
      const user = session ? this.tables.users.get(session.user_sub) : null;
      if (!session || !user) return null;
      return { expires_at: session.expires_at, sub: user.sub, email: user.email, name: user.name, picture: user.picture };
    }
    if (q.startsWith("SELECT * FROM orders WHERE id")) {
      const row = this.tables.orders.get(args[0]);
      return row ? { ...row } : null;
    }
    if (q.startsWith("SELECT status FROM orders WHERE id")) {
      const row = this.tables.orders.get(args[0]);
      return row ? { status: row.status } : null;
    }
    if (q.startsWith("SELECT * FROM orders WHERE provider_order_id")) {
      if (args[0] == null) return null;
      const row = [...this.tables.orders.values()].find((order) => order.provider_order_id === args[0]);
      return row ? { ...row } : null;
    }
    if (q.startsWith("SELECT id FROM orders WHERE user_sub")) {
      const row = [...this.tables.orders.values()].find((order) =>
        order.user_sub === args[0] && order.status === "paid" && (order.expires_at == null || order.expires_at > args[1]));
      return row ? { id: row.id } : null;
    }
    throw new Error(`MemDB: unsupported query: ${q.slice(0, 100)}`);
  }
  async run(sql, args) {
    const q = this.norm(sql);
    if (q.startsWith("CREATE TABLE IF NOT EXISTS payment_events")) return { meta: { changes: 0 } };
    if (q.startsWith("INSERT INTO orders")) {
      const [id, user_sub, tier, period, amount_usd, mode, merchant_ref] = args;
      this.tables.orders.set(id, {
        id, user_sub, provider: "waffo", provider_order_id: null, store_order_id: null,
        tier, period, amount_usd, currency: "USD", mode, status: "pending",
        merchant_ref: merchant_ref ?? null, refund_id: null, expires_at: null,
        created_at: new Date().toISOString(), paid_at: null,
      });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("UPDATE orders SET provider_order_id")) {
      const row = this.tables.orders.get(args[2]);
      if (!row) return { meta: { changes: 0 } };
      row.provider_order_id = args[0];
      row.store_order_id = args[1];
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("UPDATE orders SET status = 'paid'")) {
      const row = this.tables.orders.get(args[2]);
      if (!row || row.status !== "pending") return { meta: { changes: 0 } };
      row.status = "paid";
      row.paid_at = args[0];
      row.expires_at = args[1] ?? null;
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("UPDATE orders SET status = 'refunded'")) {
      const row = this.tables.orders.get(args[1]);
      if (!row || row.status !== "paid" || (row.refund_id != null && row.refund_id === args[0])) return { meta: { changes: 0 } };
      row.status = "refunded";
      row.refund_id = args[0];
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("INSERT INTO shipsite_events")) {
      this.tables.shipsite_events.set(args[0], { id: args[0], name: args[1] });
      return { meta: { changes: 1 } };
    }
    if (q.startsWith("INSERT OR IGNORE INTO payment_events")) {
      if (this.failNextPaymentEventInsert > 0) {
        this.failNextPaymentEventInsert -= 1;
        throw new Error("simulated_delivery_write_failure");
      }
      const [event_id, order_id, mode, event_type, outcome, created_at] = args;
      if (this.tables.payment_events.has(event_id)) return { meta: { changes: 0 } };
      this.tables.payment_events.set(event_id, { event_id, order_id, provider: "waffo", mode, event_type, outcome, created_at });
      return { meta: { changes: 1 } };
    }
    throw new Error(`MemDB: unsupported statement: ${q.slice(0, 100)}`);
  }
  async all(sql) {
    throw new Error(`MemDB: unsupported query: ${this.norm(sql).slice(0, 100)}`);
  }
}

// --- provider simulator: every fetch the loop makes is answered here,
// and any request to another host fails closed so no real charge can occur.

const provider = { storeId: "store_check", productId: "prod_check", nodes: [], lastCheckoutInput: null, checkoutId: "wpo_new" };

function installProviderStub() {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url) !== "https://api.waffo.ai/v1/graphql") {
      return { status: 599, json: async () => ({ error: "network_disabled_in_check" }) };
    }
    const body = JSON.parse(init.body);
    const query = String(body.query ?? "");
    if (query.includes("store(id:")) {
      if (body.variables?.store !== provider.storeId) {
        return { status: 200, json: async () => ({ data: { store: null } }) };
      }
      return { status: 200, json: async () => ({ data: { store: { id: provider.storeId, onetimeOrders: { nodes: provider.nodes } } } }) };
    }
    if (query.includes("onetimeCheckoutCreate")) {
      const input = body.variables?.input ?? {};
      if (input.storeId !== provider.storeId || input.onetimeProductId !== provider.productId || input.quantity !== 1) {
        return { status: 200, json: async () => ({ errors: [{ message: "untrusted_checkout_input" }] }) };
      }
      provider.lastCheckoutInput = input;
      return { status: 200, json: async () => ({ data: { onetimeCheckoutCreate: { checkout: { id: provider.checkoutId, url: `https://pay.waffo.ai/checkout/${provider.checkoutId}` } } } }) };
    }
    return { status: 200, json: async () => ({}) };
  };
  return () => { globalThis.fetch = realFetch; };
}

function providerNode(overrides = {}) {
  const orderId = overrides.orderId ?? "ord_seed";
  return {
    id: overrides.id ?? "wpo_1",
    status: overrides.status ?? "paid",
    amount: overrides.amount ?? 4.99,
    currency: overrides.currency ?? "USD",
    metadata: {
      project: "prj_check",
      tier: "pro",
      period: "onetime",
      order_id: orderId,
      merchant_ref: orderId,
      product: "prod_check",
      ...(overrides.metadata ?? {}),
    },
  };
}

// --- keys, environments and request helpers

const CHECK_KEY = nodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const OTHER_KEY = nodeCrypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const PRIVATE_PEM = CHECK_KEY.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const PUBLIC_SPKI = CHECK_KEY.publicKey.export({ type: "spki", format: "der" }).toString("base64");

function signedHeader(rawBody, { ageSec = 0, privateKey = CHECK_KEY.privateKey } = {}) {
  const t = Math.floor(Date.now() / 1000) - ageSec;
  const signature = nodeCrypto.sign("RSA-SHA256", Buffer.from(`${t}.${rawBody}`, "utf8"), privateKey);
  return `t=${t},v1=${signature.toString("base64")}`;
}

function makeEnv({ environment = "preview", withProduct = true, withKeys = true, withWebhookKey = true } = {}) {
  const env = {
    SHIPSITE_ENVIRONMENT: environment,
    SHIPSITE_PROJECT_ID: "prj_check",
    DB: new MemDB(),
    WAFFO_STORE_ID: "store_check",
    WAFFO_PRO_PRODUCT_ID: withProduct ? "prod_check" : "",
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
  };
  if (withKeys) {
    if (environment === "preview") {
      env.PAYMENT_TEST_MERCHANT_ID = "mch_test";
      env.PAYMENT_TEST_PRIVATE_KEY = PRIVATE_PEM;
    } else {
      env.PAYMENT_MERCHANT_ID = "mch_live";
      env.PAYMENT_PRIVATE_KEY = PRIVATE_PEM;
    }
  }
  if (withWebhookKey) {
    if (environment === "preview") env.WAFFO_WEBHOOK_TEST_PUBLIC_KEY = PUBLIC_SPKI;
    else env.WAFFO_WEBHOOK_PROD_PUBLIC_KEY = PUBLIC_SPKI;
  }
  return env;
}

async function signIn(db, sub) {
  db.tables.users.set(sub, { sub, email: `${sub}@example.com`, name: sub.toUpperCase(), picture: null });
  const token = `tok_${sub}_${Math.random().toString(16).slice(2)}`;
  const tokenHash = await sha256Hex(token);
  db.tables.sessions.set(tokenHash, { token_hash: tokenHash, user_sub: sub, expires_at: new Date(Date.now() + 86400000).toISOString() });
  return `shipsite_session=${token}`;
}

function api(env, pathName, init = {}) {
  return handlePaidApi(new Request(`https://check.local${pathName}`, init), env);
}

async function createOrder(env, sub = "user-a", query = "?plan=pro&period=onetime") {
  const cookie = await signIn(env.DB, sub);
  const response = await api(env, `/api/pay/checkout${query}`, { method: "POST", headers: { cookie } });
  return { response, cookie };
}

function firstOrder(env) {
  return [...env.DB.tables.orders.values()][0];
}

function purchaseCount(env) {
  return [...env.DB.tables.shipsite_events.values()].filter((event) => event.name === "purchase").length;
}

function seedOrder(db, spec) {
  const id = `ord_${Math.random().toString(16).slice(2, 10)}`;
  db.tables.orders.set(id, {
    id,
    user_sub: spec.sub,
    provider: "waffo",
    provider_order_id: spec.providerOrderId ?? null,
    store_order_id: null,
    tier: spec.tier,
    period: spec.period,
    amount_usd: spec.amount ?? 4.99,
    currency: "USD",
    mode: spec.mode ?? "test",
    status: spec.status ?? "paid",
    merchant_ref: spec.merchantRef ?? id,
    refund_id: null,
    expires_at: spec.expiresAt ?? null,
    created_at: new Date().toISOString(),
    paid_at: (spec.status ?? "paid") === "paid" ? new Date().toISOString() : null,
  });
  return id;
}

async function deliverWebhook(env, event, extra = {}) {
  const raw = JSON.stringify(event);
  return api(env, "/api/pay/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "x-waffo-signature": signedHeader(raw, extra), ...(extra.headers ?? {}) },
    body: raw,
  });
}

const restoreFetch = installProviderStub();

await check("checkout: signed-in buyer gets the trusted $4.99 one-time product in this environment", async () => {
  const env = makeEnv();
  const { response, cookie } = await createOrder(env, "user-a");
  assert.equal(response.status, 303);
  assert.ok(response.headers.get("Location").startsWith("https://pay.waffo.ai/checkout/"));
  const order = firstOrder(env);
  assert.equal(order.tier, "pro");
  assert.equal(order.period, "onetime");
  assert.equal(order.amount_usd, 4.99);
  assert.equal(order.currency, "USD");
  assert.equal(order.mode, "test");
  assert.equal(order.status, "pending");
  assert.equal(order.user_sub, "user-a");
  assert.equal(order.merchant_ref, order.id);
  assert.equal(provider.lastCheckoutInput.onetimeProductId, "prod_check");
  assert.equal(provider.lastCheckoutInput.metadata.order_id, order.id);
  assert.equal(provider.lastCheckoutInput.metadata.product, "prod_check");
  assert.ok(cookie.startsWith("shipsite_session="));
});

await check("checkout: monthly and unapproved annual plans are refused with no order created", async () => {
  const env = makeEnv();
  // Even with yearly product and price vars bound, nothing opens annual.
  env.WAFFO_PRO_YEARLY_PRODUCT_ID = "prod_yearly";
  env.WAFFO_PRO_YEARLY_PRICE_USD = "49";
  for (const query of ["?plan=pro&period=monthly", "?plan=pro-monthly", "?plan=pro&period=yearly", "?plan=pro-yearly&period=yearly", "?plan=free&period=onetime"]) {
    const { response } = await createOrder(env, "user-a", query);
    assert.equal(response.status, 400, query);
    assert.equal((await response.json()).error, "unknown_plan", query);
  }
  assert.equal(env.DB.tables.orders.size, 0);
  const plans = (await (await api(env, "/api/pay/plan")).json()).plans;
  assert.ok(!plans.some((plan) => plan.period === "yearly" || plan.period === "monthly"));
});

await check("checkout: client-sent price/currency/product hints never change the trusted mapping", async () => {
  const env = makeEnv();
  const { response } = await createOrder(env, "user-a", "?plan=pro&period=onetime&amount=0.01&currency=EUR&product=prod_other");
  assert.equal(response.status, 303);
  const order = firstOrder(env);
  assert.equal(order.amount_usd, 4.99);
  assert.equal(order.currency, "USD");
  assert.equal(provider.lastCheckoutInput.onetimeProductId, "prod_check");
  assert.equal(provider.lastCheckoutInput.metadata.product, "prod_check");
});

await check("checkout: missing product or credentials safely blocks checkout", async () => {
  const withoutProduct = makeEnv({ withProduct: false });
  const missing = await createOrder(withoutProduct);
  assert.equal(missing.response.status, 503);
  assert.equal((await missing.response.json()).error, "api_key_missing");
  assert.equal(withoutProduct.DB.tables.orders.size, 0);

  const withoutKeys = makeEnv({ withKeys: false });
  const blocked = await createOrder(withoutKeys);
  assert.equal(blocked.response.status, 503);
  assert.equal(withoutKeys.DB.tables.orders.size, 0);
});

await check("webhook: a validly signed, provider-verified event grants the buying account once", async () => {
  const env = makeEnv();
  const { cookie } = await createOrder(env, "user-a");
  const order = firstOrder(env);
  provider.nodes = [providerNode({ orderId: order.id })];
  const response = await deliverWebhook(env, { id: "evt_ok1", type: "purchase.completed", metadata: { order_id: order.id }, livemode: false });
  assert.equal(response.status, 204);
  assert.equal(order.status, "paid");
  assert.ok(order.paid_at);
  const deliveries = [...env.DB.tables.payment_events.values()];
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].outcome, "granted");
  assert.equal(deliveries[0].mode, "test");
  assert.equal(deliveries[0].order_id, order.id);
  assert.equal(purchaseCount(env), 1);
  const me = await (await api(env, "/api/auth/me", { headers: { cookie } })).json();
  assert.equal(me.plan, "pro");
  assert.equal(me.subscription, false);
});

await check("webhook: wrong-key signature, missing header and stale timestamp are refused", async () => {
  const env = makeEnv();
  await createOrder(env, "user-a");
  const order = firstOrder(env);
  provider.nodes = [providerNode({ orderId: order.id })];
  const event = { id: "evt_bad1", type: "purchase.completed", metadata: { order_id: order.id }, livemode: false };

  const wrongKey = await deliverWebhook(env, event, { privateKey: OTHER_KEY.privateKey });
  assert.equal(wrongKey.status, 401);
  assert.equal((await wrongKey.json()).error, "invalid_signature");

  const noHeader = await api(env, "/api/pay/webhook", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(event) });
  assert.equal(noHeader.status, 400);

  const stale = await deliverWebhook(env, event, { ageSec: 3600 });
  assert.equal(stale.status, 401);
  assert.equal((await stale.json()).error, "stale_signature");

  assert.equal(order.status, "pending");
  assert.equal(env.DB.tables.payment_events.size, 0);
});

await check("webhook: unconfigured signature key blocks delivery even for a paid provider order", async () => {
  const env = makeEnv({ withWebhookKey: false });
  await createOrder(env, "user-a");
  const order = firstOrder(env);
  provider.nodes = [providerNode({ orderId: order.id })];
  const response = await deliverWebhook(env, { id: "evt_nokey", type: "purchase.completed", metadata: { order_id: order.id } });
  assert.equal(response.status, 400);
  assert.equal(order.status, "pending");
});

await check("webhook: cross-environment events are refused (live flag and stored order mode)", async () => {
  const env = makeEnv();
  await createOrder(env, "user-a");
  const order = firstOrder(env);
  provider.nodes = [providerNode({ orderId: order.id })];

  const liveEvent = await deliverWebhook(env, { id: "evt_env1", type: "purchase.completed", metadata: { order_id: order.id }, livemode: true });
  assert.equal(liveEvent.status, 403);
  assert.equal(order.status, "pending");

  order.mode = "live"; // a live-mode row that cannot belong to this preview environment
  const testEvent = await deliverWebhook(env, { id: "evt_env2", type: "purchase.completed", metadata: { order_id: order.id }, livemode: false });
  assert.equal(testEvent.status, 403);
  assert.equal(order.status, "pending");

  const prod = makeEnv({ environment: "production" });
  await createOrder(prod, "user-p");
  const prodOrder = firstOrder(prod);
  provider.nodes = [providerNode({ orderId: prodOrder.id })];
  const testOnProd = await deliverWebhook(prod, { id: "evt_env3", type: "purchase.completed", metadata: { order_id: prodOrder.id }, livemode: false });
  assert.equal(testOnProd.status, 403);
  assert.equal(prodOrder.status, "pending");
});

await check("webhook: wrong amount, currency, product, project or unsettled state never grant", async () => {
  const env = makeEnv();
  await createOrder(env, "user-a");
  const order = firstOrder(env);
  const cases = [
    { node: providerNode({ orderId: order.id, amount: 9.99 }), outcome: "refused_mismatch", event: "evt_pay1" },
    { node: providerNode({ orderId: order.id, currency: "EUR" }), outcome: "refused_mismatch", event: "evt_pay2" },
    { node: providerNode({ orderId: order.id, metadata: { product: "prod_other" } }), outcome: "refused_unverified", event: "evt_pay3" },
    { node: providerNode({ orderId: order.id, metadata: { project: "prj_other" } }), outcome: "refused_unverified", event: "evt_pay4" },
    { node: providerNode({ orderId: order.id, status: "unpaid" }), outcome: "refused_mismatch", event: "evt_pay5" },
    { node: null, outcome: "refused_unverified", event: "evt_pay6" },
  ];
  for (const entry of cases) {
    order.status = "pending";
    provider.nodes = entry.node ? [entry.node] : [];
    const response = await deliverWebhook(env, { id: entry.event, type: "purchase.completed", metadata: { order_id: order.id }, livemode: false });
    assert.equal(response.status, 204, entry.event);
    assert.equal(order.status, "pending", entry.event);
    const deliveries = [...env.DB.tables.payment_events.values()].filter((row) => row.event_id === entry.event);
    assert.equal(deliveries.length, 1, entry.event);
    assert.equal(deliveries[0].outcome, entry.outcome, entry.event);
  }
  assert.equal(purchaseCount(env), 0);
});

await check("webhook: duplicate and concurrent events yield exactly one grant", async () => {
  const env = makeEnv();
  await createOrder(env, "user-a");
  const order = firstOrder(env);
  provider.nodes = [providerNode({ orderId: order.id })];
  const event = { id: "evt_dup1", type: "purchase.completed", metadata: { order_id: order.id }, livemode: false };

  const first = await deliverWebhook(env, event);
  const second = await deliverWebhook(env, event);
  assert.equal(first.status, 204);
  assert.equal(second.status, 204);
  assert.equal(order.status, "paid");
  assert.equal(purchaseCount(env), 1);
  assert.equal([...env.DB.tables.payment_events.values()].filter((row) => row.event_id === "evt_dup1").length, 1);

  const concurrent = makeEnv();
  await createOrder(concurrent, "user-c");
  const cOrder = firstOrder(concurrent);
  provider.nodes = [providerNode({ orderId: cOrder.id })];
  const rawA = { id: "evt_con1", type: "purchase.completed", metadata: { order_id: cOrder.id }, livemode: false };
  const rawB = { id: "evt_con2", type: "purchase.completed", metadata: { order_id: cOrder.id }, livemode: false };
  const [ra, rb] = await Promise.all([deliverWebhook(concurrent, rawA), deliverWebhook(concurrent, rawB)]);
  assert.equal(ra.status, 204);
  assert.equal(rb.status, 204);
  assert.equal(cOrder.status, "paid");
  assert.equal(purchaseCount(concurrent), 1);
  const outcomes = [...concurrent.DB.tables.payment_events.values()].map((row) => row.outcome).sort();
  assert.deepEqual(outcomes, ["already_paid", "granted"]);
});

await check("webhook: a failed delivery write is retried by the provider without loss or double grant", async () => {
  const env = makeEnv();
  await createOrder(env, "user-a");
  const order = firstOrder(env);
  provider.nodes = [providerNode({ orderId: order.id })];
  const event = { id: "evt_retry1", type: "purchase.completed", metadata: { order_id: order.id }, livemode: false };
  env.DB.failNextPaymentEventInsert = 1;

  const first = await deliverWebhook(env, event);
  assert.equal(first.status, 503);
  assert.equal(order.status, "paid"); // the atomic grant persisted before the audit write failed
  assert.equal(purchaseCount(env), 1);

  const retry = await deliverWebhook(env, event);
  assert.equal(retry.status, 204);
  assert.equal(purchaseCount(env), 1);
  const deliveries = [...env.DB.tables.payment_events.values()];
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].event_id, "evt_retry1");
  assert.equal(deliveries[0].outcome, "already_paid");
});

await check("return: success-page visits grant only the buyer, only after server verification", async () => {
  const env = makeEnv();
  const { cookie } = await createOrder(env, "user-a");
  const order = firstOrder(env);

  const anonymous = await api(env, `/api/pay/return?order=${order.id}`);
  assert.equal(anonymous.status, 303);
  assert.match(anonymous.headers.get("Location"), /purchase=unknown/);

  provider.nodes = [providerNode({ orderId: order.id, status: "unpaid" })];
  const unpaid = await api(env, `/api/pay/return?order=${order.id}`, { headers: { cookie } });
  assert.match(unpaid.headers.get("Location"), /purchase=pending/);
  assert.equal(order.status, "pending");

  provider.nodes = [providerNode({ orderId: order.id })];
  const cookieB = await signIn(env.DB, "user-b");
  const other = await api(env, `/api/pay/return?order=${order.id}`, { headers: { cookie: cookieB } });
  assert.match(other.headers.get("Location"), /purchase=unknown/);
  assert.equal(order.status, "pending");

  const buyer = await api(env, `/api/pay/return?order=${order.id}`, { headers: { cookie } });
  assert.match(buyer.headers.get("Location"), /purchase=done/);
  assert.equal(order.status, "paid");
  const meA = await (await api(env, "/api/auth/me", { headers: { cookie } })).json();
  const meB = await (await api(env, "/api/auth/me", { headers: { cookie: cookieB } })).json();
  assert.equal(meA.plan, "pro");
  assert.equal(meB.plan, "free");
  const deliveries = [...env.DB.tables.payment_events.values()].filter((row) => row.event_id === `return:${order.id}`);
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].outcome, "granted");
});

await check("entitlement: permanent buyout, legacy monthly compat, yearly expiry, merge and refund revocation", async () => {
  const env = makeEnv();
  const cookieA = await signIn(env.DB, "user-a");
  seedOrder(env.DB, { sub: "user-a", tier: "pro", period: "onetime", providerOrderId: "wpo_buyout" });
  seedOrder(env.DB, { sub: "user-a", tier: "pro_year", period: "yearly", expiresAt: new Date(Date.now() - 1000).toISOString() });
  let me = await (await api(env, "/api/auth/me", { headers: { cookie: cookieA } })).json();
  assert.equal(me.plan, "pro"); // an expired subscription does not revoke the buyout

  const future = new Date(Date.now() + 86400000).toISOString();
  seedOrder(env.DB, { sub: "user-y", tier: "pro_year", period: "yearly", expiresAt: future });
  const cookieY = await signIn(env.DB, "user-y");
  me = await (await api(env, "/api/auth/me", { headers: { cookie: cookieY } })).json();
  assert.equal(me.plan, "pro"); // an active yearly keeps pro until it expires

  const refundEvent = { id: "evt_ref1", type: "refund.succeeded", order_id: "wpo_buyout" };
  const refund = await deliverWebhook(env, refundEvent);
  assert.equal(refund.status, 204);
  me = await (await api(env, "/api/auth/me", { headers: { cookie: cookieA } })).json();
  assert.equal(me.plan, "free"); // the refunded buyout is revoked; only the expired yearly remains

  seedOrder(env.DB, { sub: "user-m", tier: "pro_monthly", period: "monthly" });
  const cookieM = await signIn(env.DB, "user-m");
  me = await (await api(env, "/api/auth/me", { headers: { cookie: cookieM } })).json();
  assert.equal(me.plan, "pro"); // an existing legal monthly order keeps its plan; new ones cannot be created

  const again = await deliverWebhook(env, refundEvent);
  assert.equal(again.status, 204);
  assert.equal([...env.DB.tables.payment_events.values()].filter((row) => row.event_id === "evt_ref1").length, 1);
});

await check("migrations: 0006 is additive and every column the loop writes exists after 0004+0005", async () => {
  const m0006 = readFileSync(path.join(root, "migrations", "0006_payment_delivery.sql"), "utf8");
  const cleaned = m0006.replace(/--[^\n]*/g, "");
  const statements = cleaned.split(";").map((part) => part.trim()).filter(Boolean);
  assert.ok(statements.length >= 2);
  for (const statement of statements) {
    assert.match(statement, /^CREATE (TABLE|INDEX) IF NOT EXISTS/i, statement);
  }
  for (const column of ["event_id", "order_id", "provider", "mode", "event_type", "outcome", "created_at"]) {
    assert.ok(m0006.includes(column), column);
  }
  const m0004 = readFileSync(path.join(root, "migrations", "0004_paid_loop.sql"), "utf8");
  const m0005 = readFileSync(path.join(root, "migrations", "0005_order_refs.sql"), "utf8");
  for (const column of ["id", "user_sub", "provider_order_id", "store_order_id", "tier", "period", "amount_usd", "currency", "mode", "status", "paid_at"]) {
    assert.ok(m0004.includes(column), column);
  }
  for (const column of ["merchant_ref", "checkout_session_id", "refund_id", "expires_at"]) {
    assert.ok(m0005.includes(`ADD COLUMN ${column}`), column);
  }
});

await check("isolation: nothing in this check reaches the real provider, and unconfigured status stays closed", async () => {
  const outside = await globalThis.fetch("https://example.com/anything");
  assert.equal(outside.status, 599);
  const status = await (await api(makeEnv({ withKeys: false, withProduct: false, withWebhookKey: false }), "/api/pay/status")).json();
  assert.equal(status.ready, false);
  assert.equal(status.mode, "setup");
});

restoreFetch();

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed:\n  - ${failures.join("\n  - ")}`);
  process.exit(1);
}
console.log(`\nall ${passed} checks passed — provider simulated in-process, no real network, no real charges`);
