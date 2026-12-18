import crypto from "node:crypto";
import { getAdminTokenSecret } from "../security.js";

export const V3_SCHEMA_VERSION = 3;

/**
 * Gate 23.8 — Explicit Store Currency Policy
 * Existing product catalog and historic orders are denominated in USD.
 * Do NOT silently relabel USD amounts as BDT or convert historical totals
 * without an explicit founder-approved migration and settlement review.
 */
export const CURRENCY_POLICY = Object.freeze({
  authoritativeCurrency: "USD",
  symbol: "$",
  locale: "en-US",
  allowSilentConversion: false,
  founderApprovalRequiredForMigration: true,
  supportedSettlementGateways: {
    cod: ["USD"],
    stripe: ["USD"],
    sslcommerz: ["USD", "BDT_SANDBOX_EXPLICIT_ONLY"],
  },
});

export const V3_COLLECTIONS = Object.freeze({
  PRODUCTS: "products",
  PRODUCT_VARIANTS: "product_variants",
  INVENTORY_MOVEMENTS: "inventory_movements",
  MEDIA_ASSETS: "media_assets",
  BULK_IMPORT_JOBS: "bulk_import_jobs",
  WAITLIST_REQUESTS: "waitlist_requests",
  CONSENT_RECORDS: "consent_records",
  NOTIFICATION_OUTBOX: "notification_outbox",
  NOTIFICATION_DELIVERIES: "notification_deliveries",
  KNOWLEDGE_DOCUMENTS: "knowledge_documents",
  KNOWLEDGE_CHUNKS: "knowledge_chunks",
  AI_CONVERSATIONS: "ai_conversations",
  SUPPORT_TICKETS: "support_tickets",
  COMMERCE_EVENTS: "commerce_events",
  AUDIT_LOGS: "audit_logs",
  INTEGRATION_CREDENTIALS: "integration_credentials",
  INTEGRATION_AUDIT_LOGS: "integration_audit_logs",
  INTEGRATION_USAGE_LEDGER: "integration_usage_ledger",
});

export const COMMERCE_EVENT_TYPES = Object.freeze({
  PRODUCT_CREATED: "PRODUCT_CREATED",
  PRODUCT_UPDATED: "PRODUCT_UPDATED",
  PRODUCT_ARCHIVED: "PRODUCT_ARCHIVED",
  PRICE_CHANGED: "PRICE_CHANGED",
  VARIANT_STOCK_CHANGED: "VARIANT_STOCK_CHANGED",
  DISCOUNT_STARTED: "DISCOUNT_STARTED",
  DISCOUNT_EXPIRED: "DISCOUNT_EXPIRED",
  ORDER_CREATED: "ORDER_CREATED",
  ORDER_STATUS_CHANGED: "ORDER_STATUS_CHANGED",
  POLICY_PUBLISHED: "POLICY_PUBLISHED",
  WAITLIST_REQUESTED: "WAITLIST_REQUESTED",
  WAITLIST_WITHDRAWN: "WAITLIST_WITHDRAWN",
  SUPPORT_TICKET_CREATED: "SUPPORT_TICKET_CREATED",
  ANALYTICS_SIGNAL: "ANALYTICS_SIGNAL",
});

/**
 * Gate 23.5 — Planned MongoDB Atlas Indexes (MongoDB 8.0 Enterprise compatible)
 */
export const V3_COLLECTION_INDEX_SPECS = Object.freeze({
  orders: [
    { name: "idx_orders_orderId_unique", key: { orderId: 1 }, unique: true },
    { name: "idx_orders_userUid_date", key: { userUid: 1, date: -1 } },
    { name: "idx_orders_idempotencyKey", key: { idempotencyKey: 1 } },
  ],
  payments: [
    { name: "idx_payments_orderId", key: { orderId: 1, createdAt: -1 } },
    { name: "idx_payments_tranId", key: { tranId: 1 } },
  ],
  users: [{ name: "idx_users_uid_unique", key: { uid: 1 }, unique: true }],
  products: [
    { name: "idx_products_productId_unique", key: { productId: 1 }, unique: true },
    { name: "idx_products_sku_unique", key: { sku: 1 }, unique: true, sparse: true },
    { name: "idx_products_slug", key: { slug: 1 } },
    { name: "idx_products_dept_status", key: { department: 1, status: 1 } },
  ],
  product_variants: [
    { name: "idx_variants_variantId_unique", key: { variantId: 1 }, unique: true },
    { name: "idx_variants_product_key", key: { productId: 1, variantKey: 1 }, unique: true },
    { name: "idx_variants_sku_unique", key: { sku: 1 }, unique: true, sparse: true },
  ],
  inventory_movements: [
    { name: "idx_inv_movements_product_time", key: { productId: 1, variantKey: 1, occurredAt: -1 } },
    { name: "idx_inv_movements_idempotency", key: { idempotencyKey: 1 }, unique: true, sparse: true },
  ],
  bulk_import_jobs: [
    { name: "idx_bulk_jobs_id_unique", key: { importJobId: 1 }, unique: true },
    { name: "idx_bulk_jobs_status_created", key: { status: 1, createdAt: -1 } },
  ],
  waitlist_requests: [
    { name: "idx_waitlist_id_unique", key: { waitlistId: 1 }, unique: true },
    { name: "idx_waitlist_match_status", key: { productId: 1, variantKey: 1, status: 1 } },
    { name: "idx_waitlist_idempotency", key: { idempotencyKey: 1 }, unique: true },
    { name: "idx_waitlist_userUid", key: { userUid: 1, createdAt: -1 } },
  ],
  consent_records: [
    { name: "idx_consent_id_unique", key: { consentId: 1 }, unique: true },
    { name: "idx_consent_subject_purpose", key: { subjectHash: 1, purpose: 1, channel: 1 } },
  ],
  notification_outbox: [
    { name: "idx_outbox_jobId_unique", key: { jobId: 1 }, unique: true },
    { name: "idx_outbox_idempotency_unique", key: { idempotencyKey: 1 }, unique: true },
    { name: "idx_outbox_schedule_claim", key: { status: 1, nextAttemptAt: 1, lockedUntil: 1 } },
  ],
  notification_deliveries: [
    { name: "idx_deliveries_jobId", key: { jobId: 1, deliveredAt: -1 } },
  ],
  knowledge_documents: [
    { name: "idx_knowledge_docId_unique", key: { docId: 1 }, unique: true },
    { name: "idx_knowledge_access_status", key: { accessLevel: 1, status: 1, locale: 1 } },
  ],
  ai_conversations: [
    { name: "idx_ai_conv_id_unique", key: { conversationId: 1 }, unique: true },
    { name: "idx_ai_conv_user_time", key: { userUid: 1, updatedAt: -1 } },
  ],
  support_tickets: [
    { name: "idx_tickets_id_unique", key: { ticketId: 1 }, unique: true },
    { name: "idx_tickets_user_status", key: { userUid: 1, status: 1, updatedAt: -1 } },
  ],
  commerce_events: [
    { name: "idx_events_id_unique", key: { eventId: 1 }, unique: true },
    { name: "idx_events_type_time", key: { eventType: 1, occurredAt: -1 } },
    { name: "idx_events_aggregate", key: { aggregateId: 1, occurredAt: -1 } },
  ],
  audit_logs: [
    { name: "idx_audit_id_unique", key: { auditId: 1 }, unique: true },
    { name: "idx_audit_time", key: { occurredAt: -1 } },
  ],
  return_requests: [
    { name: "idx_returns_id_unique", key: { returnId: 1 }, unique: true },
    { name: "idx_returns_order_user", key: { orderId: 1, userUid: 1, createdAt: -1 } },
  ],
  integration_credentials: [
    { name: "idx_int_creds_provider_unique", key: { providerId: 1 }, unique: true },
    { name: "idx_int_creds_category", key: { category: 1, enabled: 1 } },
  ],
  integration_audit_logs: [
    { name: "idx_int_audit_id_unique", key: { auditId: 1 }, unique: true },
    { name: "idx_int_audit_provider_time", key: { providerId: 1, occurredAt: -1 } },
  ],
  integration_usage_ledger: [
    { name: "idx_int_usage_period_unique", key: { ledgerKey: 1 }, unique: true },
    { name: "idx_int_usage_provider_day", key: { providerId: 1, dayKey: -1 } },
  ],
});

export function generateCanonicalSlug(title = "", fallbackId = "") {
  const base = String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  const suffix = String(fallbackId || "").trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
  if (base && suffix) return `${base}-${suffix}`;
  return base || suffix || `product-${Date.now()}`;
}

export function normalizeVariantDimension(val) {
  return String(val ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 48);
}

/**
 * Builds a deterministic, case-insensitive variant key for `(size, color)`.
 * Example: `size:l|color:black` or `size:std|color:std`
 */
export function buildCanonicalVariantKey(size = "", color = "") {
  const s = normalizeVariantDimension(size).toLowerCase() || "std";
  const c = normalizeVariantDimension(color).toLowerCase() || "std";
  return `size:${s}|color:${c}`;
}

export function buildCanonicalVariantId(productId, size = "", color = "") {
  const pid = String(productId ?? "").trim();
  const s = (normalizeVariantDimension(size) || "STD").replace(/[^a-zA-Z0-9_-]/g, "_");
  const c = (normalizeVariantDimension(color) || "STD").replace(/[^a-zA-Z0-9_-]/g, "_");
  return `${pid}::${s}::${c}`;
}

/**
 * Resolves authoritative per-variant stock and price when configured on a product,
 * falling back cleanly to parent product stock/price for legacy single-stock items.
 */
export function resolveAuthoritativeVariantInventory(
  product,
  selectedSize = "",
  selectedColor = "",
  fallbackStock = 25
) {
  if (!product || typeof product !== "object") {
    return {
      variantKey: buildCanonicalVariantKey(selectedSize, selectedColor),
      variantId: buildCanonicalVariantId("unknown", selectedSize, selectedColor),
      hasVariantMatrix: false,
      stock: Number(fallbackStock),
      priceOverride: null,
      sku: "",
      status: Number(fallbackStock) > 0 ? "IN_STOCK" : "OUT_OF_STOCK",
    };
  }

  const reqSize = normalizeVariantDimension(selectedSize);
  const reqColor = normalizeVariantDimension(selectedColor);
  const exactKey = buildCanonicalVariantKey(reqSize, reqColor);
  const sizeOnlyKey = buildCanonicalVariantKey(reqSize, "");
  const colorOnlyKey = buildCanonicalVariantKey("", reqColor);

  const variantsList = Array.isArray(product.variants) ? product.variants : [];
  const stockMap =
    product.variantStockMap && typeof product.variantStockMap === "object"
      ? product.variantStockMap
      : null;

  if (variantsList.length > 0) {
    const matched =
      variantsList.find(
        (v) =>
          buildCanonicalVariantKey(v.size, v.color) === exactKey ||
          (v.variantKey && String(v.variantKey).toLowerCase() === exactKey)
      ) ||
      (reqSize && !reqColor
        ? variantsList.find(
            (v) => normalizeVariantDimension(v.size).toLowerCase() === reqSize.toLowerCase()
          )
        : null) ||
      (!reqSize && reqColor
        ? variantsList.find(
            (v) => normalizeVariantDimension(v.color).toLowerCase() === reqColor.toLowerCase()
          )
        : null);

    if (matched) {
      const vStock = Math.max(0, Number(matched.stock ?? 0));
      const vPrice =
        matched.price !== undefined && Number(matched.price) > 0
          ? Number(matched.price)
          : null;
      return {
        variantKey: buildCanonicalVariantKey(matched.size ?? reqSize, matched.color ?? reqColor),
        variantId:
          matched.variantId ||
          buildCanonicalVariantId(product.id, matched.size ?? reqSize, matched.color ?? reqColor),
        hasVariantMatrix: true,
        stock: Number.isFinite(vStock) ? vStock : 0,
        priceOverride: vPrice,
        sku: String(matched.sku || product.sku || `UMMO-${product.id}`),
        status:
          matched.status === "ARCHIVED"
            ? "ARCHIVED"
            : vStock > 0
              ? "IN_STOCK"
              : "OUT_OF_STOCK",
      };
    }
  }

  if (stockMap) {
    const mapVal =
      stockMap[exactKey] ??
      (reqColor === "" ? stockMap[sizeOnlyKey] : undefined) ??
      (reqSize === "" ? stockMap[colorOnlyKey] : undefined);
    if (mapVal !== undefined) {
      const vStock = Math.max(0, Number(mapVal));
      return {
        variantKey: exactKey,
        variantId: buildCanonicalVariantId(product.id, reqSize, reqColor),
        hasVariantMatrix: true,
        stock: Number.isFinite(vStock) ? vStock : 0,
        priceOverride: null,
        sku: String(product.sku || `UMMO-${product.id}`),
        status: vStock > 0 ? "IN_STOCK" : "OUT_OF_STOCK",
      };
    }
  }

  const parentStock =
    product.stock !== undefined ? Math.max(0, Number(product.stock)) : Number(fallbackStock);

  return {
    variantKey: exactKey,
    variantId: buildCanonicalVariantId(product.id, reqSize, reqColor),
    hasVariantMatrix: false,
    stock: Number.isFinite(parentStock) ? parentStock : 0,
    priceOverride: null,
    sku: String(product.sku || `UMMO-${product.id}`),
    status: parentStock > 0 ? "IN_STOCK" : "OUT_OF_STOCK",
  };
}

/**
 * Recomputes total parent stock from `product.variants` or `product.variantStockMap`
 * whenever variant-level stock is mutated, keeping parent & variant truth consistent.
 */
export function recomputeParentStockFromVariants(product) {
  if (!product || typeof product !== "object") return product;
  if (Array.isArray(product.variants) && product.variants.length > 0) {
    const total = product.variants.reduce(
      (sum, v) =>
        v?.status === "ARCHIVED" ? sum : sum + Math.max(0, Number(v?.stock ?? 0)),
      0
    );
    const nextMap = { ...(product.variantStockMap || {}) };
    for (const v of product.variants) {
      const k = buildCanonicalVariantKey(v.size, v.color);
      nextMap[k] = Math.max(0, Number(v?.stock ?? 0));
    }
    return {
      ...product,
      variantStockMap: nextMap,
      stock: total,
    };
  }
  if (product.variantStockMap && typeof product.variantStockMap === "object") {
    const vals = Object.values(product.variantStockMap).map((n) =>
      Math.max(0, Number(n || 0))
    );
    if (vals.length > 0) {
      return {
        ...product,
        stock: vals.reduce((a, b) => a + b, 0),
      };
    }
  }
  return product;
}

/**
 * Encrypts sensitive customer contact PII (WhatsApp phone / email) at rest
 * using AES-256-GCM keyed from server secret so plaintext PII isn't unnecessarily exposed.
 */
function getPiiEncryptionKey() {
  const secret =
    String(process.env.PII_ENCRYPTION_KEY || "").trim() ||
    String(process.env.WAITLIST_PII_KEY || "").trim() ||
    getAdminTokenSecret() ||
    "ummo-v3-ephemeral-dev-pii-protection-key";
  return crypto.createHash("sha256").update(`ummo-pii-v3::${secret}`).digest();
}

export function encryptContactField(plaintext = "") {
  const clean = String(plaintext || "").trim();
  if (!clean) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getPiiEncryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(clean, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v3gcm:${iv.toString("base64url")}.${tag.toString("base64url")}.${enc.toString("base64url")}`;
}

export function decryptContactField(ciphertext = "") {
  const str = String(ciphertext || "").trim();
  if (!str) return "";
  if (!str.startsWith("v3gcm:")) return str;
  try {
    const parts = str.slice(6).split(".");
    if (parts.length !== 3) return "";
    const iv = Buffer.from(parts[0], "base64url");
    const tag = Buffer.from(parts[1], "base64url");
    const data = Buffer.from(parts[2], "base64url");
    const decipher = crypto.createDecipheriv("aes-256-gcm", getPiiEncryptionKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    return "";
  }
}

export function hashContactIdentifier(value = "") {
  const normalized = String(value || "").trim().toLowerCase();
  if (!normalized) return "";
  return crypto
    .createHmac("sha256", getPiiEncryptionKey())
    .update(normalized)
    .digest("hex")
    .slice(0, 32);
}

export function maskContactDisplay(value = "") {
  const clean = String(value || "").trim();
  if (!clean) return "";
  if (clean.includes("@")) {
    const [local, domain] = clean.split("@");
    const safeLocal =
      local.length <= 2
        ? `${local[0] || "*"}*`
        : `${local[0]}***${local[local.length - 1]}`;
    return `${safeLocal}@${domain || "***"}`;
  }
  const digits = clean.replace(/[^\d+]/g, "");
  if (digits.length <= 5) return "***";
  return `${digits.slice(0, 4)}****${digits.slice(-2)}`;
}

/**
 * Builds an immutable Gate 23.7 Commerce Event envelope.
 * Tolerates retries and duplicate publishing via `idempotencyKey`.
 */
export function buildCommerceEvent({
  eventType,
  aggregateType = "product",
  aggregateId,
  actor = "system",
  requestId = "",
  idempotencyKey = "",
  before = null,
  after = null,
  metadata = {},
}) {
  const nowIso = new Date().toISOString();
  const eventId = `EVT-${Date.now()}-${crypto.randomBytes(5).toString("hex")}`;
  return {
    eventId,
    eventType: String(eventType || "UNKNOWN_EVENT"),
    version: V3_SCHEMA_VERSION,
    occurredAt: nowIso,
    aggregateType: String(aggregateType || "entity"),
    aggregateId: String(aggregateId || ""),
    actor: String(actor || "system"),
    requestId: String(requestId || eventId),
    idempotencyKey: String(idempotencyKey || eventId),
    before,
    after,
    metadata: metadata && typeof metadata === "object" ? metadata : {},
  };
}

/**
 * Publishes a commerce event into `state.v3.commerceEvents` and optionally persists
 * to MongoDB `commerce_events` with idempotent deduplication.
 */
export async function publishCommerceEvent(state, db, eventParams) {
  const evt = buildCommerceEvent(eventParams);
  if (!state.v3) state.v3 = createInitialV3State();

  const existing = state.v3.commerceEvents.find(
    (e) => e.idempotencyKey && e.idempotencyKey === evt.idempotencyKey
  );
  if (existing) {
    return { event: existing, duplicate: true };
  }

  state.v3.commerceEvents = [evt, ...state.v3.commerceEvents].slice(0, 500);

  if (db && typeof db.collection === "function") {
    const col = db.collection(V3_COLLECTIONS.COMMERCE_EVENTS);
    if (typeof col?.updateOne === "function") {
      await col.updateOne(
        { idempotencyKey: evt.idempotencyKey },
        { $setOnInsert: evt },
        { upsert: true }
      );
    }
  }
  return { event: evt, duplicate: false };
}

/**
 * Appends an immutable audit record for administrative / AI / bulk / security actions.
 */
export async function recordAuditLog(state, db, {
  action,
  caller = null,
  targetType = "system",
  targetId = "",
  requestId = "",
  summary = "",
  beforeSafe = null,
  afterSafe = null,
}) {
  if (!state.v3) state.v3 = createInitialV3State();
  const auditId = `AUD-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const entry = {
    auditId,
    action: String(action || "ADMIN_ACTION"),
    actorUid: String(caller?.uid || "system"),
    actorEmail: String(caller?.email || "system"),
    actorRole: caller?.isDemoAdmin
      ? "DEMO_ADMIN"
      : caller?.isAdmin
        ? "OWNER_ADMIN"
        : caller?.isAuthenticated
          ? "CUSTOMER"
          : "ANONYMOUS",
    targetType: String(targetType || "system"),
    targetId: String(targetId || ""),
    requestId: String(requestId || auditId),
    summary: String(summary || "").slice(0, 400),
    beforeSafe,
    afterSafe,
    occurredAt: new Date().toISOString(),
  };

  state.v3.auditLogs = [entry, ...state.v3.auditLogs].slice(0, 500);
  if (db && typeof db.collection === "function") {
    const col = db.collection(V3_COLLECTIONS.AUDIT_LOGS);
    if (typeof col?.updateOne === "function") {
      await col.updateOne({ auditId }, { $set: entry }, { upsert: true });
    }
  }
  return entry;
}

export function createInitialV3State() {
  return {
    bulkImportJobs: [],
    waitlistRequests: [],
    consentRecords: [],
    notificationOutbox: [],
    notificationDeliveries: [],
    knowledgeDocuments: [],
    aiConversations: [],
    supportTickets: [],
    commerceEvents: [],
    auditLogs: [],
    inventoryMovements: [],
    aiSettings: {
      providerEnabled: false,
      embeddingsEnabled: false,
      whatsappEnabled: false,
      emailNotificationsEnabled: false,
      simulateAiOutage: false,
      dailyTokenCap: 50000,
      monthlyBudgetUsd: 5.0,
      tokensUsedToday: 0,
      requestsCount: 0,
      toolErrorCount: 0,
      updatedAt: null,
    },
  };
}
