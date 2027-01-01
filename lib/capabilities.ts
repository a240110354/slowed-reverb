// The site's entitlement contract: the one place the trusted server account
// read (/api/auth/me, backend/paid-loop.mjs) becomes tool capability. URL
// parameters, client order ids and cached snapshots never grant anything;
// while a payment return is still being confirmed the capability set is
// exactly the free one. The $4.99 Pro buyout is permanent — a subscription's
// cancellation or expiry ends only its own grant, never a buyout. Free keeps
// the single-song preview and export everywhere.

export const PRESET_LIMITS = { free: 3, pro: 30 } as const;

export type EntitlementPlan = "free" | "pro";
export type EntitlementSource = "none" | "buyout" | "subscription";
export type EntitlementStatus = "none" | "granted" | "pending";

export type Entitlement = {
  plan: EntitlementPlan;
  /** What carries the paid grant for this account, if anything. */
  source: EntitlementSource;
  /** True only for the permanent buyout: subscription cancel/expiry cannot touch it. */
  permanent: boolean;
  status: EntitlementStatus;
  batchExport: boolean;
  /** The preset save cap for this account (a value from PRESET_LIMITS). */
  savedPresets: number;
  /** The core tool never depends on a payment. */
  singlePreview: true;
  singleExport: true;
};

/**
 * The account snapshot /api/auth/me answers with (`{plan, subscription}`),
 * or null for a signed-out/loading visitor. The optional fields are the
 * richer subscription contract if the server ever sends it; absent fields
 * change nothing. Every other property — a forged URL echo, a client order
 * id — is ignored: only the trusted plan fields decide an entitlement.
 */
export type TrustedAccountPlan = {
  plan?: string;
  subscription?: boolean;
  /** Explicit permanent-buyout mark, when the server contract grows one. */
  buyout?: boolean;
  /** active/canceled/expired, when the server contract grows one. */
  subscriptionState?: string;
  email?: string | null;
} | null | undefined;

const singleSong = { singlePreview: true, singleExport: true } as const;

function entitlementOf(plan: EntitlementPlan, source: EntitlementSource, permanent: boolean, status: EntitlementStatus): Entitlement {
  const pro = plan === "pro";
  return {
    plan,
    source,
    permanent,
    status,
    batchExport: pro,
    savedPresets: pro ? PRESET_LIMITS.pro : PRESET_LIMITS.free,
    ...singleSong,
  };
}

/** The free capability set (also what a signed-out visitor gets). */
export function freePlanEntitlement(): Entitlement {
  return entitlementOf("free", "none", false, "none");
}

/**
 * The state while a payment return is still being confirmed server-side:
 * identical to free — nothing unlocks early, whatever the URL claims.
 */
export function pendingEntitlement(): Entitlement {
  return entitlementOf("free", "none", false, "pending");
}

/** The one trusted derivation: a paid plan comes only from the server's answer. */
export function entitlementFromAccount(account: TrustedAccountPlan): Entitlement {
  if (!account || typeof account !== "object") return freePlanEntitlement();
  const plan = typeof account.plan === "string" ? account.plan.trim().toLowerCase() : "";
  if (plan !== "pro") return freePlanEntitlement();
  const buyout = account.buyout === true;
  const subscribed = account.subscription === true;
  const state = typeof account.subscriptionState === "string" ? account.subscriptionState.trim().toLowerCase() : "";
  const ended = state === "expired" || state === "canceled";
  // A lapsed subscription on its own keeps nothing.
  if (subscribed && ended && !buyout) return freePlanEntitlement();
  // A running subscription without the permanent buyout: real, but never permanent.
  if (subscribed && !buyout) return entitlementOf("pro", "subscription", false, "granted");
  // The permanent $4.99 buyout — also what /api/auth/me answers today
  // (plan "pro", subscription false). A subscription's cancel or expiry
  // cannot revoke it.
  return entitlementOf("pro", "buyout", true, "granted");
}

/**
 * Whether a preset save is allowed at this count: the cap admits the 30th
 * paid save and refuses the 31st (the 3rd free save, refusing the 4th).
 */
export function presetSaveDecision(savedCount: number, entitlement: Entitlement): { allowed: boolean; limit: number; reason: "ok" | "limit_reached" } {
  const limit = entitlement.savedPresets;
  const allowed = Number.isSafeInteger(savedCount) && savedCount >= 0 && savedCount < limit;
  return { allowed, limit, reason: allowed ? "ok" : "limit_reached" };
}

/** Presets are data, not entitlement: a plan change gates new saves and deletes nothing. */
export function retainedPresets<T>(all: readonly T[]): readonly T[] {
  return [...all];
}

export function canBatchExport(entitlement: Entitlement): boolean {
  return entitlement.batchExport === true;
}

/**
 * Storage scope for saved presets: one per signed-in account email, one
 * shared device scope otherwise. Accounts never read each other's scope, and
 * signing out lands on the device scope, never another account's.
 */
export function scopeKeyForAccount(account: { email?: string | null } | null | undefined): string {
  const email = typeof account?.email === "string" ? account.email.trim().toLowerCase() : "";
  return email ? `account:${email}` : "device";
}

/** Whether two snapshots are the same signed-in identity; signed-out visitors share none. */
export function sameAccountIdentity(a: TrustedAccountPlan, b: TrustedAccountPlan): boolean {
  const ea = typeof a?.email === "string" ? a.email.trim().toLowerCase() : "";
  const eb = typeof b?.email === "string" ? b.email.trim().toLowerCase() : "";
  return ea !== "" && ea === eb;
}

export type PurchaseReturnHint = { present: boolean; kind: "none" | "done" | "pending" | "unknown" };

/**
 * Classify a payment-return URL into a hint to re-read the trusted account.
 * A hint is only a reason to ask the server again — it carries no plan, no
 * order grant and no capability. Duplicated or forged parameters are no hint
 * at all.
 */
export function purchaseReturnHint(search: string): PurchaseReturnHint {
  let query: URLSearchParams;
  try {
    query = new URLSearchParams(search || "");
  } catch {
    return { present: false, kind: "none" };
  }
  const single = (name: string): string | null => {
    const values = query.getAll(name);
    return values.length === 1 ? values[0] : null;
  };
  const purchase = single("purchase");
  if (purchase === "done" || purchase === "pending" || purchase === "unknown") {
    return { present: true, kind: purchase };
  }
  const order = single("order");
  if (order && /^ord_[0-9a-f]{4,32}$/i.test(order)) return { present: true, kind: "unknown" };
  return { present: false, kind: "none" };
}
