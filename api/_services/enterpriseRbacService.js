import crypto from "node:crypto";
import { assertPreviewWriteAllowed } from "../db.js";

export const SOLE_INITIAL_SUPER_OWNER_EMAIL = "sajidur.dev@gmail.com";
export const SECURITY_GUARD_DOC_ID = "security_guard";

export function getSuperOwnerEmail(env = process.env) {
  const configured = String(
    env?.SUPER_OWNER_EMAIL || SOLE_INITIAL_SUPER_OWNER_EMAIL
  )
    .trim()
    .toLowerCase();
  return configured || SOLE_INITIAL_SUPER_OWNER_EMAIL;
}

/**
 * 16 Mandatory Enterprise Permission Groups with separated actions and
 * explicit `sensitive` markers (financial & high-risk permissions disabled by default).
 */
export const PERMISSION_GROUPS = Object.freeze([
  {
    group: "products",
    label: "Products & Variants",
    description: "Catalog SKUs, variants, pricing metadata, and bulk product imports.",
    actions: [
      { key: "products.view", action: "view", label: "View products & variants", sensitive: false },
      { key: "products.create", action: "create", label: "Create products & bulk import drafts", sensitive: false },
      { key: "products.update", action: "update", label: "Edit product details, sizes & colors", sensitive: false },
      { key: "products.delete", action: "delete", label: "Archive or delete products", sensitive: true },
      { key: "products.approve", action: "approve", label: "Approve bulk catalog imports & rollbacks", sensitive: true },
      { key: "products.export", action: "export", label: "Export product catalog CSV", sensitive: false },
    ],
  },
  {
    group: "categories",
    label: "Categories & Taxonomy",
    description: "Departments (Men, Women, Kids) and 24-category taxonomy configuration.",
    actions: [
      { key: "categories.view", action: "view", label: "View category tree", sensitive: false },
      { key: "categories.create", action: "create", label: "Create custom subcategories", sensitive: false },
      { key: "categories.update", action: "update", label: "Update category taxonomy & labels", sensitive: false },
      { key: "categories.delete", action: "delete", label: "Delete custom categories", sensitive: true },
      { key: "categories.export", action: "export", label: "Export taxonomy structure", sensitive: false },
    ],
  },
  {
    group: "media",
    label: "Media & Gallery Assets",
    description: "Cloudinary signed product, banner, and mobile camera/gallery uploads.",
    actions: [
      { key: "media.view", action: "view", label: "View media library & product galleries", sensitive: false },
      { key: "media.create", action: "create", label: "Upload camera/gallery images", sensitive: false },
      { key: "media.update", action: "update", label: "Reorder & replace gallery assets", sensitive: false },
      { key: "media.delete", action: "delete", label: "Remove media references", sensitive: true },
    ],
  },
  {
    group: "inventory",
    label: "Inventory & Stock Ledger",
    description: "Atomic stock steppers, variant stock levels, waitlists, and stock movement history.",
    actions: [
      { key: "inventory.view", action: "view", label: "View stock levels, history & waitlist demand", sensitive: false },
      { key: "inventory.create", action: "create", label: "Record initial stock intake", sensitive: false },
      { key: "inventory.update", action: "update", label: "Adjust SKU/variant stock & steppers", sensitive: false },
      { key: "inventory.approve", action: "approve", label: "Approve large inventory write-offs & restock dispatch", sensitive: true },
      { key: "inventory.export", action: "export", label: "Export stock ledger & movements", sensitive: false },
    ],
  },
  {
    group: "orders",
    label: "Orders & Fulfillment Lifecycle",
    description: "Customer orders, line items, gift instructions, and status progression.",
    actions: [
      { key: "orders.view", action: "view", label: "View customer orders & snapshots", sensitive: false },
      { key: "orders.create", action: "create", label: "Create assisted orders", sensitive: true },
      { key: "orders.update", action: "update", label: "Update order status & fulfillment notes", sensitive: false },
      { key: "orders.delete", action: "delete", label: "Void or purge test orders", sensitive: true },
      { key: "orders.approve", action: "approve", label: "Approve high-value or flagged orders", sensitive: true },
      { key: "orders.export", action: "export", label: "Export order ledger CSV", sensitive: true },
    ],
  },
  {
    group: "customers",
    label: "Customers & Support CRM",
    description: "Customer profiles, support tickets, inbox messages, and privacy protection.",
    actions: [
      { key: "customers.view", action: "view", label: "View customer profiles & support tickets", sensitive: false },
      { key: "customers.update", action: "update", label: "Reply to support tickets & update CRM notes", sensitive: false },
      { key: "customers.delete", action: "delete", label: "Delete messages or subscriber records", sensitive: true },
      { key: "customers.export", action: "export", label: "Export unmasked customer PII", sensitive: true },
    ],
  },
  {
    group: "shipping",
    label: "Shipping & Delivery Rules",
    description: "Shipment tracking checkpoints, dispatch hubs, and delivery fee thresholds.",
    actions: [
      { key: "shipping.view", action: "view", label: "View delivery status & shipping rules", sensitive: false },
      { key: "shipping.create", action: "create", label: "Create shipment dispatch checkpoints", sensitive: false },
      { key: "shipping.update", action: "update", label: "Update delivery checkpoints & tracking notes", sensitive: false },
      { key: "shipping.approve", action: "approve", label: "Modify store-wide shipping thresholds & rates", sensitive: true },
      { key: "shipping.export", action: "export", label: "Export shipping manifest", sensitive: false },
    ],
  },
  {
    group: "returns",
    label: "Returns & RMA Requests",
    description: "Customer return authorizations, inspection outcomes, and returned-item restocking.",
    actions: [
      { key: "returns.view", action: "view", label: "View customer return/RMA requests", sensitive: false },
      { key: "returns.create", action: "create", label: "Log return request on behalf of customer", sensitive: false },
      { key: "returns.update", action: "update", label: "Update return inspection & item condition", sensitive: false },
      { key: "returns.approve", action: "approve", label: "Approve RMA & reconcile returned inventory", sensitive: true },
      { key: "returns.export", action: "export", label: "Export RMA history", sensitive: false },
    ],
  },
  {
    group: "refunds",
    label: "Refunds & Financial Reversals",
    description: "Full and partial monetary refund execution and accounting ledger.",
    actions: [
      { key: "refunds.view", action: "view", label: "View refund history & status", sensitive: true },
      { key: "refunds.create", action: "create", label: "Draft refund request for owner approval", sensitive: true },
      { key: "refunds.approve", action: "approve", label: "Execute & authorize monetary refunds", sensitive: true },
      { key: "refunds.export", action: "export", label: "Export financial refund ledger", sensitive: true },
    ],
  },
  {
    group: "payments",
    label: "Payments & Gateway Reconciliation",
    description: "Stripe Test, SSLCommerz Sandbox, and COD payment settlement & manual reconciliation.",
    actions: [
      { key: "payments.view", action: "view", label: "View payment transactions & gateway health", sensitive: true },
      { key: "payments.update", action: "update", label: "Annotate payment records", sensitive: true },
      { key: "payments.approve", action: "approve", label: "Reconcile payment status manually", sensitive: true },
      { key: "payments.export", action: "export", label: "Export payment settlement records", sensitive: true },
    ],
  },
  {
    group: "discounts",
    label: "Discounts & Flash Campaigns",
    description: "Product discount percentages, scheduled sale windows, and PDP timer eligibility.",
    actions: [
      { key: "discounts.view", action: "view", label: "View discount campaigns", sensitive: false },
      { key: "discounts.create", action: "create", label: "Create product/category discount campaigns", sensitive: false },
      { key: "discounts.update", action: "update", label: "Modify discount campaign rules", sensitive: false },
      { key: "discounts.delete", action: "delete", label: "Delete discount campaigns", sensitive: true },
      { key: "discounts.approve", action: "approve", label: "Approve store-wide high-discount campaigns", sensitive: true },
      { key: "discounts.export", action: "export", label: "Export discount performance", sensitive: false },
    ],
  },
  {
    group: "coupons",
    label: "Promo Codes & Coupons",
    description: "Checkout coupon codes, minimum spend rules, and usage caps.",
    actions: [
      { key: "coupons.view", action: "view", label: "View coupon codes", sensitive: false },
      { key: "coupons.create", action: "create", label: "Create new coupon codes", sensitive: true },
      { key: "coupons.update", action: "update", label: "Update coupon limits & expiry", sensitive: true },
      { key: "coupons.delete", action: "delete", label: "Deactivate or delete coupons", sensitive: true },
      { key: "coupons.approve", action: "approve", label: "Approve VIP / high-value coupons", sensitive: true },
      { key: "coupons.export", action: "export", label: "Export coupon redemption stats", sensitive: false },
    ],
  },
  {
    group: "marketing",
    label: "Marketing, Subscribers & AI Knowledge",
    description: "Featured collections, newsletter subscribers, and grounded AI Stylist knowledge docs.",
    actions: [
      { key: "marketing.view", action: "view", label: "View featured capsules, subscribers & AI docs", sensitive: false },
      { key: "marketing.create", action: "create", label: "Create AI knowledge docs & marketing capsules", sensitive: false },
      { key: "marketing.update", action: "update", label: "Update featured collections & AI drafts", sensitive: false },
      { key: "marketing.delete", action: "delete", label: "Remove marketing entries", sensitive: true },
      { key: "marketing.export", action: "export", label: "Export subscriber list", sensitive: true },
    ],
  },
  {
    group: "analytics",
    label: "Analytics & Conversion Telemetry",
    description: "First-party funnel telemetry, revenue KPIs, and FinOps token usage.",
    actions: [
      { key: "analytics.view", action: "view", label: "View conversion analytics & FinOps dashboard", sensitive: false },
      { key: "analytics.export", action: "export", label: "Export analytics telemetry", sensitive: false },
    ],
  },
  {
    group: "reports",
    label: "Business & Audit Reports",
    description: "Sales summaries, inventory valuation, and operational reports.",
    actions: [
      { key: "reports.view", action: "view", label: "View business & operational reports", sensitive: false },
      { key: "reports.create", action: "create", label: "Generate custom date-range snapshots", sensitive: false },
      { key: "reports.export", action: "export", label: "Export business reports CSV/JSON", sensitive: false },
    ],
  },
  {
    group: "content",
    label: "Website Banners & Editorial Content",
    description: "Hero runway slides, editorial mastheads, shop banners, and Gift Card tiles.",
    actions: [
      { key: "content.view", action: "view", label: "View storefront banners & editorial copy", sensitive: false },
      { key: "content.create", action: "create", label: "Add hero slides & editorial blocks", sensitive: false },
      { key: "content.update", action: "update", label: "Edit storefront banners & headlines", sensitive: false },
      { key: "content.delete", action: "delete", label: "Delete hero slides", sensitive: true },
      { key: "content.approve", action: "approve", label: "Publish homepage hero changes", sensitive: false },
    ],
  },
  {
    group: "integrations",
    label: "Integrations, AI Providers & API Keys",
    description:
      "Encrypted third-party API credentials, OpenAI model routing, connection testing, and spend caps. Restricted to SUPER_OWNER by default.",
    actions: [
      { key: "integrations.view", action: "view", label: "View masked provider status, usage & integration audit logs", sensitive: true },
      { key: "integrations.test", action: "approve", label: "Execute live provider connection checks", sensitive: true },
      { key: "integrations.credentials", action: "update", label: "Add, replace, rotate, or revoke encrypted API keys", sensitive: true },
      { key: "integrations.budgets", action: "update", label: "Modify daily/monthly AI spend caps & safety margins", sensitive: true },
      { key: "integrations.activate_paid", action: "approve", label: "Enable or disable paid external AI provider inference", sensitive: true },
    ],
  },
]);

export const ALL_PERMISSION_KEYS = Object.freeze(
  PERMISSION_GROUPS.flatMap((g) => g.actions.map((a) => a.key))
);

const VALID_PERMISSION_SET = new Set(ALL_PERMISSION_KEYS);

export const SENSITIVE_PERMISSION_KEYS = Object.freeze(
  PERMISSION_GROUPS.flatMap((g) =>
    g.actions.filter((a) => a.sensitive).map((a) => a.key)
  )
);

export const STAFF_ROLE_PRESETS = Object.freeze({
  CATALOG_MANAGER: {
    id: "CATALOG_MANAGER",
    label: "Catalog Manager",
    description:
      "Manages products, variants, categories, media uploads, inventory intake, and editorial content. No financial, refund, or PII export authority.",
    permissions: [
      "products.view",
      "products.create",
      "products.update",
      "products.export",
      "categories.view",
      "categories.create",
      "categories.update",
      "categories.export",
      "media.view",
      "media.create",
      "media.update",
      "inventory.view",
      "inventory.create",
      "inventory.update",
      "inventory.export",
      "discounts.view",
      "discounts.create",
      "discounts.update",
      "marketing.view",
      "marketing.create",
      "marketing.update",
      "content.view",
      "content.create",
      "content.update",
      "content.approve",
    ],
  },
  ORDER_OPS: {
    id: "ORDER_OPS",
    label: "Order & Fulfillment Operations",
    description:
      "Manages order fulfillment, shipping checkpoints, atomic stock adjustments, and RMA return intake. Monetary refunds and payment reconciliation remain disabled by default.",
    permissions: [
      "orders.view",
      "orders.update",
      "shipping.view",
      "shipping.create",
      "shipping.update",
      "shipping.export",
      "inventory.view",
      "inventory.update",
      "inventory.export",
      "returns.view",
      "returns.create",
      "returns.update",
      "products.view",
      "categories.view",
      "customers.view",
      "reports.view",
    ],
  },
  SUPPORT_AGENT: {
    id: "SUPPORT_AGENT",
    label: "Customer Support Agent",
    description:
      "Handles customer support tickets, order status lookups, and RMA return requests without catalog mutation, financial refund, or bulk export privileges.",
    permissions: [
      "customers.view",
      "customers.update",
      "orders.view",
      "shipping.view",
      "returns.view",
      "returns.create",
      "returns.update",
      "products.view",
      "categories.view",
      "inventory.view",
      "discounts.view",
      "coupons.view",
    ],
  },
  ANALYST_READONLY: {
    id: "ANALYST_READONLY",
    label: "Business Analyst (Read-Only)",
    description:
      "Read-only access to analytics, reports, catalog metrics, and PII-masked order performance. All write mutations are strictly blocked.",
    permissions: [
      "analytics.view",
      "analytics.export",
      "reports.view",
      "reports.create",
      "reports.export",
      "products.view",
      "categories.view",
      "inventory.view",
      "orders.view",
      "shipping.view",
      "returns.view",
      "discounts.view",
      "coupons.view",
      "marketing.view",
      "content.view",
    ],
  },
  CUSTOM_ROLE: {
    id: "CUSTOM_ROLE",
    label: "Custom Granular Role",
    description:
      "Starts with zero permissions enabled (all financial and sensitive permissions off by default). Select exact individual checkboxes.",
    permissions: [],
  },
});

export const ALLOWED_STAFF_ROLE_IDS = new Set(Object.keys(STAFF_ROLE_PRESETS));
export const STAFF_STATES = Object.freeze({
  PENDING: "PENDING",
  ACTIVE: "ACTIVE",
  SUSPENDED: "SUSPENDED",
  REVOKED: "REVOKED",
});

/**
 * Sanitizes a raw permission override map `{ "products.view": true, "refunds.approve": false }`.
 * Unknown or owner-only keys are silently stripped to prevent mass-assignment privilege escalation.
 */
export function sanitizePermissionOverrides(rawOverrides) {
  if (!rawOverrides || typeof rawOverrides !== "object" || Array.isArray(rawOverrides)) {
    return {};
  }
  const clean = {};
  for (const [key, val] of Object.entries(rawOverrides)) {
    if (!VALID_PERMISSION_SET.has(key)) continue;
    if (typeof val === "boolean") {
      clean[key] = val;
    }
  }
  return clean;
}

/**
 * Resolves the authoritative boolean map of all 16-group permissions for a role preset + overrides.
 * Financial and sensitive permissions are strictly `false` unless present in `SUPER_OWNER` or
 * explicitly set `true` in `permissionOverrides` by `SUPER_OWNER`.
 */
export function computeEffectivePermissions(
  rolePreset = "CUSTOM_ROLE",
  permissionOverrides = {}
) {
  if (rolePreset === "SUPER_OWNER") {
    const all = {};
    for (const k of ALL_PERMISSION_KEYS) all[k] = true;
    return all;
  }

  const preset = STAFF_ROLE_PRESETS[rolePreset] || STAFF_ROLE_PRESETS.CUSTOM_ROLE;
  const presetSet = new Set(preset.permissions);
  const safeOverrides = sanitizePermissionOverrides(permissionOverrides);

  const effective = {};
  for (const key of ALL_PERMISSION_KEYS) {
    if (Object.prototype.hasOwnProperty.call(safeOverrides, key)) {
      effective[key] = Boolean(safeOverrides[key]);
    } else {
      effective[key] = presetSet.has(key);
    }
  }
  return effective;
}

export function isInvitationExpired(staffRecord, nowMs = Date.now()) {
  if (!staffRecord || staffRecord.status !== STAFF_STATES.PENDING) return false;
  if (!staffRecord.expiresAt) return false;
  const expMs = Date.parse(staffRecord.expiresAt);
  return Number.isFinite(expMs) && nowMs > expMs;
}

function encodeStaffForMongo(staffRecord) {
  const safeOverrides = sanitizePermissionOverrides(
    staffRecord?.permissionOverrides || {}
  );
  const permissionEntries = Object.entries(safeOverrides).map(
    ([key, enabled]) => ({ key, enabled: Boolean(enabled) })
  );
  const rest = { ...staffRecord };
  delete rest.permissionOverrides;
  delete rest.effectivePermissions;
  return {
    ...rest,
    permissionEntries,
  };
}

function hydrateStaffFromMongo(rawStaff) {
  if (!rawStaff || typeof rawStaff !== "object") return rawStaff;
  const overrides = {
    ...sanitizePermissionOverrides(rawStaff.permissionOverrides || {}),
  };
  if (Array.isArray(rawStaff.permissionEntries)) {
    for (const entry of rawStaff.permissionEntries) {
      if (
        entry &&
        VALID_PERMISSION_SET.has(entry.key) &&
        typeof entry.enabled === "boolean"
      ) {
        overrides[entry.key] = entry.enabled;
      }
    }
  }
  const rolePreset = rawStaff.rolePreset || "CUSTOM_ROLE";
  return {
    ...rawStaff,
    permissionOverrides: overrides,
    effectivePermissions: computeEffectivePermissions(rolePreset, overrides),
  };
}

export function normalizeGoogleRbacDoc(rawGoogleRbac = null, env = process.env) {
  const superOwnerEmail = getSuperOwnerEmail(env);
  const base = rawGoogleRbac && typeof rawGoogleRbac === "object" ? rawGoogleRbac : {};
  const rawSuper = base.superOwner && typeof base.superOwner === "object" ? base.superOwner : {};

  return {
    superOwner: {
      email: superOwnerEmail,
      uid: rawSuper.uid ? String(rawSuper.uid).trim() : "",
      displayName: rawSuper.displayName ? String(rawSuper.displayName) : "UMMO Super Owner",
      photoURL: rawSuper.photoURL ? String(rawSuper.photoURL) : "",
      boundAt: rawSuper.boundAt || null,
      lastLoginAt: rawSuper.lastLoginAt || null,
      immutable: Boolean(rawSuper.uid),
      sessionVersion: Math.max(1, Number(rawSuper.sessionVersion || 1)),
      recoveryCount: Math.max(0, Number(rawSuper.recoveryCount || 0)),
    },
    staff: Array.isArray(base.staff)
      ? base.staff.map(hydrateStaffFromMongo)
      : [],
    authAuditTrail: Array.isArray(base.authAuditTrail) ? base.authAuditTrail : [],
    updatedAt: base.updatedAt || null,
  };
}

export async function loadAuthoritativeGoogleRbac(db, env = process.env) {
  if (!db || typeof db.collection !== "function") {
    return null;
  }
  const doc = await db
    .collection("store_config")
    .findOne({ _id: SECURITY_GUARD_DOC_ID });
  return normalizeGoogleRbacDoc(doc?.googleRbac || null, env);
}

function appendBoundedTrail(existingList = [], entry, maxEntries = 200) {
  return [entry, ...(Array.isArray(existingList) ? existingList : [])].slice(
    0,
    maxEntries
  );
}

/**
 * Atomically authenticates a verified Firebase Google identity (`verifiedToken`)
 * as either the sole `SUPER_OWNER` (`sajidur.dev@gmail.com`) or an invited `STAFF` member.
 */
export async function authenticateVerifiedGoogleAdmin({
  verifiedToken,
  db,
  clientIp = "local",
  userAgent = "",
  env = process.env,
  nowMs = Date.now(),
}) {
  if (!db || typeof db.collection !== "function") {
    const err = new Error(
      "Administrator Google authentication requires an active MongoDB connection (fail-closed)."
    );
    err.statusCode = 503;
    err.code = "DB_UNAVAILABLE";
    throw err;
  }

  await assertPreviewWriteAllowed(db, env);

  const nowIso = new Date(nowMs).toISOString();
  const superOwnerEmail = getSuperOwnerEmail(env);
  const email = String(verifiedToken?.email || "").trim().toLowerCase();
  const uid = String(verifiedToken?.uid || "").trim();

  if (!email || !uid || verifiedToken?.emailVerified !== true) {
    const err = new Error("Verified Google identity claims are incomplete.");
    err.statusCode = 401;
    err.code = "GOOGLE_CLAIMS_INVALID";
    throw err;
  }

  const col = db.collection("store_config");
  const currentDoc = await col.findOne({ _id: SECURITY_GUARD_DOC_ID });
  const rbac = normalizeGoogleRbacDoc(currentDoc?.googleRbac || null, env);

  // ---------------------------------------------------------------------------
  // CASE 1: SOLE INITIAL SUPER_OWNER (`sajidur.dev@gmail.com`)
  // ---------------------------------------------------------------------------
  if (email === superOwnerEmail) {
    if (!rbac.superOwner.uid) {
      // Atomic conditional UID bootstrap — only binds if `googleRbac.superOwner.uid` is still empty
      const bootstrapOwner = {
        email: superOwnerEmail,
        uid,
        displayName: verifiedToken.displayName || "Sajidur (Super Owner)",
        photoURL: verifiedToken.photoURL || "",
        boundAt: nowIso,
        lastLoginAt: nowIso,
        immutable: true,
        sessionVersion: 1,
        recoveryCount: 0,
      };
      const auditEntry = {
        eventId: `GAUTH-${nowMs}-${crypto.randomBytes(4).toString("hex")}`,
        event: "SUPER_OWNER_UID_BOOTSTRAPPED",
        actorEmail: superOwnerEmail,
        actorUid: uid,
        ipHash: crypto.createHash("sha256").update(String(clientIp)).digest("hex").slice(0, 16),
        userAgent: String(userAgent || "").slice(0, 120),
        occurredAt: nowIso,
      };

      await col.updateOne(
        {
          _id: SECURITY_GUARD_DOC_ID,
          $or: [
            { "googleRbac.superOwner.uid": { $exists: false } },
            { "googleRbac.superOwner.uid": "" },
            { "googleRbac.superOwner.uid": null },
          ],
        },
        {
          $set: {
            "googleRbac.superOwner": bootstrapOwner,
            "googleRbac.authAuditTrail": appendBoundedTrail(
              rbac.authAuditTrail,
              auditEntry
            ),
            "googleRbac.updatedAt": nowIso,
            updatedAt: nowIso,
          },
        },
        { upsert: true }
      );

      // Re-read authoritative record to prevent race conditions
      const afterBootstrap = normalizeGoogleRbacDoc(
        (await col.findOne({ _id: SECURITY_GUARD_DOC_ID }))?.googleRbac,
        env
      );
      if (afterBootstrap.superOwner.uid !== uid) {
        const err = new Error(
          "SUPER_OWNER Firebase UID is already bound to a different immutable identity."
        );
        err.statusCode = 403;
        err.code = "SUPER_OWNER_UID_MISMATCH";
        throw err;
      }

      return {
        adminRole: "SUPER_OWNER",
        isSuperOwner: true,
        staffId: null,
        uid,
        email: superOwnerEmail,
        displayName: afterBootstrap.superOwner.displayName,
        photoURL: afterBootstrap.superOwner.photoURL,
        sessionVersion: afterBootstrap.superOwner.sessionVersion,
        permissions: computeEffectivePermissions("SUPER_OWNER"),
        bootstrapped: true,
      };
    }

    // Subsequent login: immutable UID verification!
    if (rbac.superOwner.uid !== uid) {
      const mismatchAudit = {
        eventId: `GAUTH-${nowMs}-${crypto.randomBytes(4).toString("hex")}`,
        event: "SUPER_OWNER_UID_MISMATCH_BLOCKED",
        actorEmail: email,
        actorUid: uid,
        occurredAt: nowIso,
      };
      await col.updateOne(
        { _id: SECURITY_GUARD_DOC_ID },
        {
          $set: {
            "googleRbac.authAuditTrail": appendBoundedTrail(
              rbac.authAuditTrail,
              mismatchAudit
            ),
            "googleRbac.updatedAt": nowIso,
          },
        }
      );
      const err = new Error(
        "Forbidden: Authenticated Firebase UID does not match the pinned immutable SUPER_OWNER UID."
      );
      err.statusCode = 403;
      err.code = "SUPER_OWNER_UID_MISMATCH";
      throw err;
    }

    const updatedOwner = {
      ...rbac.superOwner,
      displayName: verifiedToken.displayName || rbac.superOwner.displayName,
      photoURL: verifiedToken.photoURL || rbac.superOwner.photoURL,
      lastLoginAt: nowIso,
    };
    const loginAudit = {
      eventId: `GAUTH-${nowMs}-${crypto.randomBytes(4).toString("hex")}`,
      event: "SUPER_OWNER_GOOGLE_LOGIN_OK",
      actorEmail: superOwnerEmail,
      actorUid: uid,
      ipHash: crypto.createHash("sha256").update(String(clientIp)).digest("hex").slice(0, 16),
      occurredAt: nowIso,
    };
    await col.updateOne(
      { _id: SECURITY_GUARD_DOC_ID },
      {
        $set: {
          "googleRbac.superOwner": updatedOwner,
          "googleRbac.authAuditTrail": appendBoundedTrail(
            rbac.authAuditTrail,
            loginAudit
          ),
          "googleRbac.updatedAt": nowIso,
          updatedAt: nowIso,
        },
      },
      { upsert: true }
    );

    return {
      adminRole: "SUPER_OWNER",
      isSuperOwner: true,
      staffId: null,
      uid,
      email: superOwnerEmail,
      displayName: updatedOwner.displayName,
      photoURL: updatedOwner.photoURL,
      sessionVersion: updatedOwner.sessionVersion,
      permissions: computeEffectivePermissions("SUPER_OWNER"),
      bootstrapped: false,
    };
  }

  // ---------------------------------------------------------------------------
  // CASE 2: INVITED GOOGLE STAFF MEMBER
  // ---------------------------------------------------------------------------
  const staffIndex = rbac.staff.findIndex(
    (s) => String(s?.email || "").trim().toLowerCase() === email
  );
  if (staffIndex < 0) {
    const deniedAudit = {
      eventId: `GAUTH-${nowMs}-${crypto.randomBytes(4).toString("hex")}`,
      event: "UNINVITED_GOOGLE_ADMIN_BLOCKED",
      actorEmail: email,
      actorUid: uid,
      occurredAt: nowIso,
    };
    await col.updateOne(
      { _id: SECURITY_GUARD_DOC_ID },
      {
        $set: {
          "googleRbac.authAuditTrail": appendBoundedTrail(
            rbac.authAuditTrail,
            deniedAudit
          ),
          "googleRbac.updatedAt": nowIso,
        },
      },
      { upsert: true }
    );
    const err = new Error(
      "Access Denied: This Google account is not authorized as UMMO staff. Request an invitation from the Super Owner."
    );
    err.statusCode = 403;
    err.code = "ADMIN_IDENTITY_FORBIDDEN";
    throw err;
  }

  const staffMember = { ...rbac.staff[staffIndex] };

  if (staffMember.status === STAFF_STATES.SUSPENDED) {
    const err = new Error("Your staff administrator account is currently suspended.");
    err.statusCode = 403;
    err.code = "STAFF_SUSPENDED";
    throw err;
  }

  if (staffMember.status === STAFF_STATES.REVOKED) {
    const err = new Error("Your staff administrator invitation has been revoked.");
    err.statusCode = 403;
    err.code = "STAFF_REVOKED";
    throw err;
  }

  if (isInvitationExpired(staffMember, nowMs)) {
    const err = new Error(
      "This staff invitation has expired. Ask the Super Owner to issue a new invitation."
    );
    err.statusCode = 403;
    err.code = "STAFF_INVITE_EXPIRED";
    throw err;
  }

  if (staffMember.boundUid && staffMember.boundUid !== uid) {
    const err = new Error(
      "Forbidden: Staff invitation is bound to a different Google UID."
    );
    err.statusCode = 403;
    err.code = "STAFF_UID_MISMATCH";
    throw err;
  }

  const wasPending = staffMember.status === STAFF_STATES.PENDING;
  const updatedStaff = {
    ...staffMember,
    status: STAFF_STATES.ACTIVE,
    boundUid: uid,
    displayName:
      verifiedToken.displayName || staffMember.displayName || email.split("@")[0],
    photoURL: verifiedToken.photoURL || staffMember.photoURL || "",
    acceptedAt: staffMember.acceptedAt || nowIso,
    lastLoginAt: nowIso,
    updatedAt: nowIso,
    sessionVersion: Math.max(1, Number(staffMember.sessionVersion || 1)),
    activityHistory: appendBoundedTrail(
      staffMember.activityHistory,
      {
        activityId: `ACT-${nowMs}-${crypto.randomBytes(3).toString("hex")}`,
        action: wasPending ? "INVITATION_ACCEPTED_AND_SIGNED_IN" : "STAFF_GOOGLE_SIGN_IN",
        summary: wasPending
          ? `Accepted ${staffMember.rolePreset} invitation and bound Google UID.`
          : `Signed in via verified Google identity (${staffMember.rolePreset}).`,
        occurredAt: nowIso,
      },
      100
    ),
  };

  const nextStaffList = rbac.staff.map((s, idx) =>
    idx === staffIndex ? updatedStaff : s
  );
  const staffLoginAudit = {
    eventId: `GAUTH-${nowMs}-${crypto.randomBytes(4).toString("hex")}`,
    event: wasPending ? "STAFF_INVITE_ACCEPTED" : "STAFF_GOOGLE_LOGIN_OK",
    actorEmail: email,
    actorUid: uid,
    rolePreset: updatedStaff.rolePreset,
    staffId: updatedStaff.staffId,
    occurredAt: nowIso,
  };

  await col.updateOne(
    { _id: SECURITY_GUARD_DOC_ID },
    {
      $set: {
        "googleRbac.staff": nextStaffList.map(encodeStaffForMongo),
        "googleRbac.authAuditTrail": appendBoundedTrail(
          rbac.authAuditTrail,
          staffLoginAudit
        ),
        "googleRbac.updatedAt": nowIso,
        updatedAt: nowIso,
      },
    },
    { upsert: true }
  );

  const effectivePermissions = computeEffectivePermissions(
    updatedStaff.rolePreset,
    updatedStaff.permissionOverrides
  );

  return {
    adminRole: updatedStaff.rolePreset,
    isSuperOwner: false,
    staffId: updatedStaff.staffId,
    uid,
    email,
    displayName: updatedStaff.displayName,
    photoURL: updatedStaff.photoURL,
    sessionVersion: updatedStaff.sessionVersion,
    permissions: effectivePermissions,
    bootstrapped: false,
  };
}

/**
 * Invites a new staff member by Google email (`SUPER_OWNER` only).
 */
export async function inviteStaffMemberDurable({
  db,
  caller,
  email,
  displayName = "",
  rolePreset = "ORDER_OPS",
  permissionOverrides = {},
  expiresInHours = 72,
  notes = "",
  env = process.env,
  nowMs = Date.now(),
}) {
  if (!caller?.isSuperOwner) {
    const err = new Error("Forbidden: Only SUPER_OWNER can invite or manage staff authority.");
    err.statusCode = 403;
    err.code = "SUPER_OWNER_REQUIRED";
    throw err;
  }

  await assertPreviewWriteAllowed(db, env);

  const cleanEmail = String(email || "").trim().toLowerCase();
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!cleanEmail || !emailRegex.test(cleanEmail)) {
    const err = new Error("A valid Google email address is required for staff invitation.");
    err.statusCode = 400;
    throw err;
  }

  const superOwnerEmail = getSuperOwnerEmail(env);
  if (cleanEmail === superOwnerEmail) {
    const err = new Error(
      "Cannot create a staff invitation for the pinned SUPER_OWNER email."
    );
    err.statusCode = 400;
    throw err;
  }

  const cleanPreset = String(rolePreset || "CUSTOM_ROLE").trim().toUpperCase();
  if (!ALLOWED_STAFF_ROLE_IDS.has(cleanPreset)) {
    const err = new Error(
      `Invalid role preset '${cleanPreset}'. Allowed: ${Array.from(ALLOWED_STAFF_ROLE_IDS).join(", ")}.`
    );
    err.statusCode = 400;
    throw err;
  }

  const hours = Math.min(720, Math.max(1, Number(expiresInHours) || 72));
  const nowIso = new Date(nowMs).toISOString();
  const expiresAtIso = new Date(nowMs + hours * 3600 * 1000).toISOString();
  const safeOverrides = sanitizePermissionOverrides(permissionOverrides);
  const effectivePermissions = computeEffectivePermissions(cleanPreset, safeOverrides);

  const col = db.collection("store_config");
  const currentDoc = await col.findOne({ _id: SECURITY_GUARD_DOC_ID });
  const rbac = normalizeGoogleRbacDoc(currentDoc?.googleRbac || null, env);

  const existingIdx = rbac.staff.findIndex(
    (s) => String(s?.email || "").toLowerCase() === cleanEmail
  );

  if (
    existingIdx >= 0 &&
    [STAFF_STATES.ACTIVE, STAFF_STATES.SUSPENDED].includes(rbac.staff[existingIdx].status)
  ) {
    const err = new Error(
      `Staff member ${cleanEmail} already exists (${rbac.staff[existingIdx].status}). Edit their existing record instead.`
    );
    err.statusCode = 409;
    err.code = "STAFF_ALREADY_EXISTS";
    throw err;
  }

  const prevVersion =
    existingIdx >= 0 ? Number(rbac.staff[existingIdx].sessionVersion || 1) : 0;

  const staffRecord = {
    staffId:
      existingIdx >= 0 && rbac.staff[existingIdx].staffId
        ? rbac.staff[existingIdx].staffId
        : `STF-${nowMs}-${crypto.randomBytes(4).toString("hex")}`,
    email: cleanEmail,
    displayName: String(displayName || cleanEmail.split("@")[0]).trim().slice(0, 100),
    photoURL: "",
    rolePreset: cleanPreset,
    permissionOverrides: safeOverrides,
    effectivePermissions,
    status: STAFF_STATES.PENDING,
    boundUid: "",
    invitedBy: caller.email || superOwnerEmail,
    invitedAt: nowIso,
    expiresAt: expiresAtIso,
    acceptedAt: null,
    lastLoginAt: null,
    suspendedAt: null,
    revokedAt: null,
    sessionVersion: prevVersion + 1,
    notes: String(notes || "").trim().slice(0, 280),
    updatedAt: nowIso,
    activityHistory: [
      {
        activityId: `ACT-${nowMs}-${crypto.randomBytes(3).toString("hex")}`,
        action: "STAFF_INVITED",
        summary: `Invited by ${caller.email || superOwnerEmail} as ${cleanPreset} (expires ${expiresAtIso}).`,
        occurredAt: nowIso,
      },
    ],
  };

  const nextStaff =
    existingIdx >= 0
      ? rbac.staff.map((s, idx) => (idx === existingIdx ? staffRecord : s))
      : [staffRecord, ...rbac.staff];

  const auditEntry = {
    eventId: `GAUTH-${nowMs}-${crypto.randomBytes(4).toString("hex")}`,
    event: "STAFF_INVITATION_CREATED",
    actorEmail: caller.email || superOwnerEmail,
    targetEmail: cleanEmail,
    rolePreset: cleanPreset,
    staffId: staffRecord.staffId,
    occurredAt: nowIso,
  };

  await col.updateOne(
    { _id: SECURITY_GUARD_DOC_ID },
    {
      $set: {
        "googleRbac.staff": nextStaff.map(encodeStaffForMongo),
        "googleRbac.authAuditTrail": appendBoundedTrail(
          rbac.authAuditTrail,
          auditEntry
        ),
        "googleRbac.updatedAt": nowIso,
        updatedAt: nowIso,
      },
    },
    { upsert: true }
  );

  return staffRecord;
}

/**
 * Updates a staff member's role, granular permission overrides, or lifecycle state
 * (`SUSPEND`, `ACTIVATE`, `REVOKE`, `CANCEL_INVITE`, `REVOKE_SESSIONS`).
 * Every security-impacting change increments `sessionVersion` in MongoDB for immediate
 * cross-instance session revocation across all Vercel serverless workers.
 */
export async function mutateStaffAuthorityDurable({
  db,
  caller,
  staffId,
  operation = "UPDATE_PERMISSIONS",
  rolePreset,
  permissionOverrides,
  displayName,
  expiresInHours,
  notes,
  env = process.env,
  nowMs = Date.now(),
}) {
  if (!caller?.isSuperOwner) {
    const err = new Error("Forbidden: Only SUPER_OWNER can modify staff roles, permissions, or access state.");
    err.statusCode = 403;
    err.code = "SUPER_OWNER_REQUIRED";
    throw err;
  }

  await assertPreviewWriteAllowed(db, env);

  const cleanStaffId = String(staffId || "").trim();
  if (!cleanStaffId) {
    const err = new Error("Valid staffId is required.");
    err.statusCode = 400;
    throw err;
  }

  const col = db.collection("store_config");
  const currentDoc = await col.findOne({ _id: SECURITY_GUARD_DOC_ID });
  const rbac = normalizeGoogleRbacDoc(currentDoc?.googleRbac || null, env);

  const idx = rbac.staff.findIndex((s) => String(s?.staffId) === cleanStaffId);
  if (idx < 0) {
    const err = new Error("Staff record not found.");
    err.statusCode = 404;
    throw err;
  }

  const existing = rbac.staff[idx];
  const nowIso = new Date(nowMs).toISOString();
  const op = String(operation || "UPDATE_PERMISSIONS").trim().toUpperCase();

  let nextPreset = existing.rolePreset;
  if (rolePreset !== undefined) {
    const candidate = String(rolePreset).trim().toUpperCase();
    if (!ALLOWED_STAFF_ROLE_IDS.has(candidate)) {
      const err = new Error(`Disallowed role preset '${candidate}'.`);
      err.statusCode = 400;
      throw err;
    }
    nextPreset = candidate;
  }

  const nextOverrides =
    permissionOverrides !== undefined
      ? sanitizePermissionOverrides(permissionOverrides)
      : sanitizePermissionOverrides(existing.permissionOverrides);

  const nextEffective = computeEffectivePermissions(nextPreset, nextOverrides);
  let nextStatus = existing.status;
  let nextExpiresAt = existing.expiresAt;
  let activitySummary = "";

  if (op === "SUSPEND") {
    nextStatus = STAFF_STATES.SUSPENDED;
    activitySummary = `Account suspended by ${caller.email}; active sessions immediately revoked.`;
  } else if (op === "ACTIVATE" || op === "REACTIVATE") {
    if (existing.status === STAFF_STATES.REVOKED) {
      const err = new Error("Revoked invitations cannot be reactivated; send a new invitation.");
      err.statusCode = 400;
      throw err;
    }
    nextStatus = existing.boundUid ? STAFF_STATES.ACTIVE : STAFF_STATES.PENDING;
    if (nextStatus === STAFF_STATES.PENDING) {
      const hrs = Math.min(720, Math.max(1, Number(expiresInHours) || 72));
      nextExpiresAt = new Date(nowMs + hrs * 3600 * 1000).toISOString();
    }
    activitySummary = `Access restored to ${nextStatus} by ${caller.email}.`;
  } else if (op === "REVOKE" || op === "CANCEL_INVITE") {
    nextStatus = STAFF_STATES.REVOKED;
    activitySummary =
      existing.status === STAFF_STATES.PENDING
        ? `Pending invitation cancelled by ${caller.email}.`
        : `Staff authority permanently revoked by ${caller.email}.`;
  } else if (op === "REVOKE_SESSIONS") {
    activitySummary = `All active sessions force-revoked by ${caller.email}.`;
  } else {
    if (expiresInHours !== undefined && existing.status === STAFF_STATES.PENDING) {
      const hrs = Math.min(720, Math.max(1, Number(expiresInHours) || 72));
      nextExpiresAt = new Date(nowMs + hrs * 3600 * 1000).toISOString();
    }
    const enabledCount = Object.values(nextEffective).filter(Boolean).length;
    activitySummary = `Permissions updated (${nextPreset}, ${enabledCount} capabilities active) by ${caller.email}.`;
  }

  // Always bump sessionVersion so every serverless instance drops stale tokens and refreshes effective claims
  const nextSessionVersion = Math.max(1, Number(existing.sessionVersion || 1)) + 1;

  const updatedStaff = {
    ...existing,
    displayName:
      displayName !== undefined
        ? String(displayName || existing.displayName).trim().slice(0, 100)
        : existing.displayName,
    rolePreset: nextPreset,
    permissionOverrides: nextOverrides,
    effectivePermissions: nextEffective,
    status: nextStatus,
    expiresAt: nextExpiresAt,
    suspendedAt: op === "SUSPEND" ? nowIso : existing.suspendedAt,
    revokedAt:
      op === "REVOKE" || op === "CANCEL_INVITE" ? nowIso : existing.revokedAt,
    notes:
      notes !== undefined
        ? String(notes || "").trim().slice(0, 280)
        : existing.notes,
    sessionVersion: nextSessionVersion,
    updatedAt: nowIso,
    activityHistory: appendBoundedTrail(
      existing.activityHistory,
      {
        activityId: `ACT-${nowMs}-${crypto.randomBytes(3).toString("hex")}`,
        action: op,
        summary: activitySummary,
        occurredAt: nowIso,
      },
      100
    ),
  };

  const nextStaffList = rbac.staff.map((s, i) => (i === idx ? updatedStaff : s));
  const auditEntry = {
    eventId: `GAUTH-${nowMs}-${crypto.randomBytes(4).toString("hex")}`,
    event: `STAFF_${op}`,
    actorEmail: caller.email,
    targetEmail: updatedStaff.email,
    staffId: updatedStaff.staffId,
    rolePreset: updatedStaff.rolePreset,
    status: updatedStaff.status,
    sessionVersion: nextSessionVersion,
    occurredAt: nowIso,
  };

  await col.updateOne(
    { _id: SECURITY_GUARD_DOC_ID },
    {
      $set: {
        "googleRbac.staff": nextStaffList.map(encodeStaffForMongo),
        "googleRbac.authAuditTrail": appendBoundedTrail(
          rbac.authAuditTrail,
          auditEntry
        ),
        "googleRbac.updatedAt": nowIso,
        updatedAt: nowIso,
      },
    },
    { upsert: true }
  );

  return updatedStaff;
}

/**
 * Appends an operational action to a staff member's `activityHistory` in `security_guard`.
 */
export async function recordStaffOperationalActivityDurable({
  db,
  caller,
  action,
  summary,
  env = process.env,
  nowMs = Date.now(),
}) {
  if (!db || !caller?.staffId || typeof db.collection !== "function") return;
  try {
    await assertPreviewWriteAllowed(db, env);
    const col = db.collection("store_config");
    const doc = await col.findOne({ _id: SECURITY_GUARD_DOC_ID });
    if (!doc?.googleRbac?.staff) return;
    const nowIso = new Date(nowMs).toISOString();
    const nextStaff = doc.googleRbac.staff.map((s) => {
      if (String(s?.staffId) !== String(caller.staffId)) return s;
      return {
        ...s,
        lastActiveAt: nowIso,
        activityHistory: appendBoundedTrail(
          s.activityHistory,
          {
            activityId: `ACT-${nowMs}-${crypto.randomBytes(3).toString("hex")}`,
            action: String(action || "STAFF_ACTION").slice(0, 80),
            summary: String(summary || "").slice(0, 260),
            occurredAt: nowIso,
          },
          100
        ),
      };
    });
    await col.updateOne(
      { _id: SECURITY_GUARD_DOC_ID },
      { $set: { "googleRbac.staff": nextStaff } }
    );
  } catch {
    // Non-blocking telemetry update; primary audit log is committed inside transaction
  }
}

/**
 * Local CLI-only Owner Google UID Recovery (`scripts/owner-admin-recovery.mjs`).
 * Never exposed via any HTTP route. Increments `sessionVersion` & `recoveryCount` to
 * revoke all active owner sessions immediately.
 */
export async function resetSuperOwnerUidBindingForLocalCliRecovery({
  db,
  newFirebaseUid = "",
  reason = "Authorized local CLI owner recovery",
  env = process.env,
  nowMs = Date.now(),
}) {
  if (!db || typeof db.collection !== "function") {
    throw new Error("MongoDB connection is required for owner recovery.");
  }
  await assertPreviewWriteAllowed(db, env);

  const col = db.collection("store_config");
  const doc = await col.findOne({ _id: SECURITY_GUARD_DOC_ID });
  const rbac = normalizeGoogleRbacDoc(doc?.googleRbac || null, env);
  const nowIso = new Date(nowMs).toISOString();
  const cleanNewUid = String(newFirebaseUid || "").trim();

  const nextOwner = {
    ...rbac.superOwner,
    email: getSuperOwnerEmail(env),
    uid: cleanNewUid,
    boundAt: cleanNewUid ? nowIso : null,
    immutable: Boolean(cleanNewUid),
    sessionVersion: Math.max(1, Number(rbac.superOwner.sessionVersion || 1)) + 1,
    recoveryCount: Math.max(0, Number(rbac.superOwner.recoveryCount || 0)) + 1,
  };

  const auditEntry = {
    eventId: `GAUTH-${nowMs}-${crypto.randomBytes(4).toString("hex")}`,
    event: cleanNewUid
      ? "SUPER_OWNER_UID_REBOUND_VIA_LOCAL_CLI"
      : "SUPER_OWNER_UID_RESET_FOR_REBOOTSTRAP_VIA_LOCAL_CLI",
    actorEmail: nextOwner.email,
    actorUid: cleanNewUid || "UNBOUND_AWAITING_GOOGLE_BOOTSTRAP",
    reason: String(reason || "").slice(0, 200),
    occurredAt: nowIso,
  };

  await col.updateOne(
    { _id: SECURITY_GUARD_DOC_ID },
    {
      $set: {
        "googleRbac.superOwner": nextOwner,
        "googleRbac.authAuditTrail": appendBoundedTrail(
          rbac.authAuditTrail,
          auditEntry
        ),
        "googleRbac.updatedAt": nowIso,
        updatedAt: nowIso,
      },
    },
    { upsert: true }
  );

  return nextOwner;
}
