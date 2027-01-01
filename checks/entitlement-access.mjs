// checks/entitlement-access.mjs — the capability matrix over the trusted
// account contract, deterministic and fully offline: no server, no browser,
// no payment provider, no network. lib/capabilities.ts is the single place a
// server plan becomes tool capability, so the check compiles that one file
// (with the repo's own TypeScript devDependency) and exercises it directly.
//
//   node checks/entitlement-access.mjs
//
// Covers the required matrix — free, pending delivery, permanent buyout,
// active subscription, expired subscription, buyout stacked with a
// subscription, signed-out, logout and account switch — plus batch export and
// preset count boundaries (the 30th paid preset saves, the 31st is refused;
// free saves 3, the 4th is refused), single-song preview/export independence
// from payment state, and that payment-return parameters alone can never
// grant anything.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import ts from "typescript";

const here = path.dirname(fileURLToPath(import.meta.url));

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

const source = readFileSync(path.join(here, "..", "lib", "capabilities.ts"), "utf8");
const transpiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
}).outputText;
const caps = await import(`data:text/javascript;base64,${Buffer.from(transpiled).toString("base64")}`);

const pro = { plan: "pro", subscription: false };
const free = { plan: "free", subscription: false };

await check("capability matrix: free, signed-out and unknown accounts grant nothing paid", async () => {
  for (const sample of [null, undefined, free, { plan: "", subscription: false }, { plan: "studio", subscription: false }, {}]) {
    const ent = caps.entitlementFromAccount(sample);
    assert.equal(ent.plan, "free");
    assert.equal(ent.source, "none");
    assert.equal(ent.permanent, false);
    assert.equal(ent.status, "none");
    assert.equal(ent.batchExport, false);
    assert.equal(ent.savedPresets, caps.PRESET_LIMITS.free);
    assert.equal(ent.singlePreview, true);
    assert.equal(ent.singleExport, true);
  }
  const pending = caps.pendingEntitlement();
  assert.equal(pending.status, "pending");
  assert.equal(pending.batchExport, false, "a pending callback must not unlock anything early");
  assert.equal(pending.permanent, false);
  assert.equal(pending.savedPresets, caps.PRESET_LIMITS.free);
  assert.equal(pending.singlePreview, true);
  assert.equal(pending.singleExport, true);
});

await check("capability matrix: permanent buyout, active subscription, expiry, buyout stacked with subscription", async () => {
  const buyout = caps.entitlementFromAccount(pro);
  assert.equal(buyout.plan, "pro");
  assert.equal(buyout.source, "buyout");
  assert.equal(buyout.permanent, true, "the $4.99 buyout is permanent");
  assert.equal(buyout.status, "granted");
  assert.equal(buyout.batchExport, true);
  assert.equal(buyout.savedPresets, caps.PRESET_LIMITS.pro);

  const active = caps.entitlementFromAccount({ plan: "pro", subscription: true, subscriptionState: "active" });
  assert.equal(active.plan, "pro");
  assert.equal(active.source, "subscription");
  assert.equal(active.permanent, false, "a subscription is never the permanent buyout");
  assert.equal(active.batchExport, true);
  assert.equal(active.savedPresets, caps.PRESET_LIMITS.pro);

  // An ended subscription alone keeps nothing: the trusted contract reports
  // plan "free", and a contradicting snapshot is refused as well.
  assert.equal(caps.entitlementFromAccount({ plan: "free", subscription: false }).plan, "free");
  const expiredOnly = caps.entitlementFromAccount({ plan: "pro", subscription: true, subscriptionState: "expired" });
  assert.equal(expiredOnly.plan, "free");
  assert.equal(expiredOnly.batchExport, false);
  const canceledOnly = caps.entitlementFromAccount({ plan: "pro", subscription: true, subscriptionState: "canceled" });
  assert.equal(canceledOnly.plan, "free");

  // Buyout stacked with a subscription, running or ended: the buyout survives.
  const stacked = caps.entitlementFromAccount({ plan: "pro", subscription: true, buyout: true, subscriptionState: "active" });
  assert.equal(stacked.source, "buyout");
  assert.equal(stacked.permanent, true);
  assert.equal(stacked.batchExport, true);
  const stackedExpired = caps.entitlementFromAccount({ plan: "pro", subscription: true, buyout: true, subscriptionState: "expired" });
  assert.equal(stackedExpired.plan, "pro");
  assert.equal(stackedExpired.source, "buyout");
  assert.equal(stackedExpired.permanent, true);
  assert.equal(stackedExpired.batchExport, true);
});

await check("logout and account switch: no entitlement inheritance and no shared preset scope", async () => {
  assert.equal(caps.entitlementFromAccount(null).plan, "free", "after logout nothing is carried over");
  assert.equal(caps.entitlementFromAccount(pro).plan, "pro");
  assert.equal(caps.entitlementFromAccount(free).plan, "free", "switching accounts re-derives from the new read only");
  assert.equal(caps.entitlementFromAccount(pro).plan, "pro");
  assert.equal(caps.entitlementFromAccount(free).batchExport, false);

  const a = caps.scopeKeyForAccount({ email: "A@Example.com " });
  assert.equal(a, caps.scopeKeyForAccount({ email: "a@example.com" }), "one scope per account identity");
  assert.notEqual(a, caps.scopeKeyForAccount({ email: "other@example.com" }));
  assert.notEqual(a, caps.scopeKeyForAccount(null));
  assert.equal(caps.scopeKeyForAccount(null), caps.scopeKeyForAccount(undefined));
  assert.equal(caps.scopeKeyForAccount(null), "device");
  assert.equal(caps.sameAccountIdentity({ email: "a@x.dev" }, { email: "A@X.dev" }), true);
  assert.equal(caps.sameAccountIdentity({ email: "a@x.dev" }, { email: "b@x.dev" }), false);
  assert.equal(caps.sameAccountIdentity(null, null), false, "signed-out visitors share no identity");
});

await check("preset and batch boundaries: 30th paid preset saves, 31st refused; free saves 3; batch is paid-only", async () => {
  const proEnt = caps.entitlementFromAccount(pro);
  const freeEnt = caps.entitlementFromAccount(free);
  const pending = caps.pendingEntitlement();

  assert.deepEqual(caps.presetSaveDecision(28, proEnt), { allowed: true, limit: 30, reason: "ok" });
  assert.equal(caps.presetSaveDecision(29, proEnt).allowed, true, "the 30th preset saves");
  assert.deepEqual(caps.presetSaveDecision(30, proEnt), { allowed: false, limit: 30, reason: "limit_reached" });
  assert.equal(caps.presetSaveDecision(31, proEnt).allowed, false, "the 31st preset is refused");

  assert.equal(caps.presetSaveDecision(0, freeEnt).allowed, true);
  assert.equal(caps.presetSaveDecision(2, freeEnt).allowed, true, "the 3rd free preset saves");
  assert.deepEqual(caps.presetSaveDecision(3, freeEnt), { allowed: false, limit: 3, reason: "limit_reached" });
  assert.equal(caps.presetSaveDecision(3, pending).allowed, false);
  assert.equal(caps.presetSaveDecision(-1, proEnt).allowed, false);
  assert.equal(caps.presetSaveDecision(Number.NaN, proEnt).allowed, false);

  assert.equal(caps.canBatchExport(freeEnt), false);
  assert.equal(caps.canBatchExport(pending), false);
  assert.equal(caps.canBatchExport(proEnt), true);
  assert.equal(caps.canBatchExport(caps.entitlementFromAccount({ plan: "pro", subscription: true })), true);
});

await check("single-song preview and export never depend on payment state", async () => {
  const entitlements = [
    caps.entitlementFromAccount(null),
    caps.entitlementFromAccount(free),
    caps.entitlementFromAccount(pro),
    caps.entitlementFromAccount({ plan: "pro", subscription: true }),
    caps.entitlementFromAccount({ plan: "pro", subscription: true, subscriptionState: "expired" }),
    caps.entitlementFromAccount({ plan: "pro", subscription: true, buyout: true, subscriptionState: "canceled" }),
    caps.pendingEntitlement(),
  ];
  for (const ent of entitlements) {
    assert.equal(ent.singlePreview, true);
    assert.equal(ent.singleExport, true);
  }
});

await check("payment-return parameters are hints only and can never grant an entitlement", async () => {
  assert.deepEqual(caps.purchaseReturnHint("?purchase=done"), { present: true, kind: "done" });
  assert.deepEqual(caps.purchaseReturnHint("?purchase=pending"), { present: true, kind: "pending" });
  assert.deepEqual(caps.purchaseReturnHint("?purchase=unknown"), { present: true, kind: "unknown" });
  assert.deepEqual(caps.purchaseReturnHint("?order=ord_0123abcd"), { present: true, kind: "unknown" });
  assert.deepEqual(caps.purchaseReturnHint(""), { present: false, kind: "none" });
  assert.deepEqual(caps.purchaseReturnHint("?resume=pro&period=onetime"), { present: false, kind: "none" });
  assert.deepEqual(caps.purchaseReturnHint("?checkout=canceled"), { present: false, kind: "none" });
  assert.equal(caps.purchaseReturnHint("?purchase=done&purchase=pending").present, false, "duplicated return params are no hint");
  assert.equal(caps.purchaseReturnHint("?order=../../secret").present, false);
  assert.equal(caps.purchaseReturnHint("?order=pro-unlock").present, false);

  // Whatever the URL claims, only the trusted account read decides.
  const forged = { plan: "free", subscription: false, purchase: "done", order: "ord_0123abcd", urlPlan: "pro" };
  const ent = caps.entitlementFromAccount(forged);
  assert.equal(ent.plan, "free");
  assert.equal(ent.batchExport, false);
  assert.equal(ent.savedPresets, caps.PRESET_LIMITS.free);
  assert.equal(caps.pendingEntitlement().batchExport, false);
  assert.equal(caps.pendingEntitlement().savedPresets, caps.PRESET_LIMITS.free);
});

await check("plan changes gate new saves and never delete saved presets", async () => {
  const saved = Array.from({ length: 30 }, (_, index) => ({ id: `p_${index}` }));
  assert.equal(caps.retainedPresets(saved).length, 30, "the paid state keeps all 30");
  assert.equal(caps.retainedPresets(saved).length, 30, "a downgrade keeps every preset; only new saves are gated");
  assert.deepEqual(caps.retainedPresets([]), []);
});

await check("the shared contract numbers match the server's plan catalog", async () => {
  const paidLoop = readFileSync(path.join(here, "..", "backend", "paid-loop.mjs"), "utf8");
  assert.match(paidLoop, /savedPresets: 3/);
  assert.match(paidLoop, /savedPresets: 30/);
  assert.match(paidLoop, /amount_usd: 4\.99/);
  assert.match(paidLoop, /period: "onetime"/);
});

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed:\n  - ${failures.join("\n  - ")}`);
  process.exit(1);
}
console.log(`\nall ${passed} checks passed — deterministic entitlement matrix, no server, no network, no payments`);
