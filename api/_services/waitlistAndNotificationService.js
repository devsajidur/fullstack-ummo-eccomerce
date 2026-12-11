import crypto from "node:crypto";
import { INITIAL_CATALOG_SEED } from "../../src/services/catalogSeed.js";
import { asSafeEmail, asSafeId } from "../security.js";
import {
  buildCanonicalVariantId,
  buildCanonicalVariantKey,
  COMMERCE_EVENT_TYPES,
  decryptContactField,
  encryptContactField,
  hashContactIdentifier,
  maskContactDisplay,
  publishCommerceEvent,
  recordAuditLog,
  resolveAuthoritativeVariantInventory,
  V3_COLLECTIONS,
} from "./v3DomainModel.js";

export const WAITLIST_STATES = Object.freeze({
  REQUESTED: "REQUESTED",
  VERIFICATION_PENDING: "VERIFICATION_PENDING",
  WAITING: "WAITING",
  NOTIFICATION_QUEUED: "NOTIFICATION_QUEUED",
  NOTIFIED: "NOTIFIED",
  CONVERTED: "CONVERTED",
  EXPIRED: "EXPIRED",
  CANCELLED: "CANCELLED",
  SUPPRESSED: "SUPPRESSED",
});

export const OUTBOX_STATES = Object.freeze({
  PENDING: "PENDING",
  CLAIMED: "CLAIMED",
  SENT: "SENT",
  SIMULATED_TEST: "SIMULATED_TEST",
  DISABLED_PROVIDER: "DISABLED_PROVIDER",
  SUPPRESSED_OPT_OUT: "SUPPRESSED_OPT_OUT",
  SOLD_OUT_SUPPRESSED: "SOLD_OUT_SUPPRESSED",
  FAILED_RETRYABLE: "FAILED_RETRYABLE",
  DEAD_LETTER: "DEAD_LETTER",
});

export const CONSENT_VERSION = "UMMO_CONSENT_V3.0";
export const WAITLIST_DISCLAIMER_EN =
  "Waitlist request is not a reservation, preorder, payment obligation, or guaranteed price. Restocked items are sold first-come, first-served subject to live availability.";
export const WAITLIST_DISCLAIMER_BN =
  "ওয়েটলিস্ট রিকোয়েস্ট কোনো রিজার্ভেশন, প্রি-অর্ডার বা নিশ্চিত মূল্যের প্রতিশ্রুতি নয়। স্টক ফিরে এলে প্রাপ্যতা সাপেক্ষে আগে আসলে আগে পাবেন ভিত্তিতে ক্রয় করা যাবে।";

export const APPROVED_NOTIFICATION_TEMPLATES = Object.freeze({
  RESTOCK_ALERT: {
    id: "RESTOCK_ALERT",
    version: "3.0",
    category: "TRANSACTIONAL_OPT_IN",
    requiredConsent: "RESTOCK_ALERT",
    render({ productTitle, variantLabel, price, productUrl, locale = "en", optOutCode }) {
      if (locale === "bn") {
        return `${productTitle}${variantLabel ? ` (${variantLabel})` : ""} এখন আবার স্টকে এসেছে ($${Number(price || 0).toFixed(2)} USD)। স্টক সীমিত এবং প্রাপ্যতা সাপেক্ষে: ${productUrl} | বন্ধ করতে কোড: ${optOutCode}`;
      }
      return `Good news from UOMO: "${productTitle}"${variantLabel ? ` (${variantLabel})` : ""} is back in stock at $${Number(price || 0).toFixed(2)} USD. Stock is subject to availability (not reserved): ${productUrl} | Opt-out token: ${optOutCode}`;
    },
  },
  ORDER_CONFIRMATION: {
    id: "ORDER_CONFIRMATION",
    version: "3.0",
    category: "TRANSACTIONAL",
    requiredConsent: null,
    render({ orderId, total }) {
      return `UOMO Order #${orderId} received ($${Number(total || 0).toFixed(2)} USD). Track status in your account dashboard.`;
    },
  },
  ORDER_DISPATCHED: {
    id: "ORDER_DISPATCHED",
    version: "3.0",
    category: "TRANSACTIONAL",
    requiredConsent: null,
    render({ orderId }) {
      return `Your UOMO Order #${orderId} has been dispatched and is on its way.`;
    },
  },
  DELIVERY_UPDATE: {
    id: "DELIVERY_UPDATE",
    version: "3.0",
    category: "TRANSACTIONAL",
    requiredConsent: null,
    render({ orderId, status }) {
      return `UOMO Order #${orderId} status update: ${status}.`;
    },
  },
  REFUND_UPDATE: {
    id: "REFUND_UPDATE",
    version: "3.0",
    category: "TRANSACTIONAL",
    requiredConsent: null,
    render({ orderId, amount }) {
      return `Refund processed for UOMO Order #${orderId}: $${Number(amount || 0).toFixed(2)} USD.`;
    },
  },
  PRICE_DROP_ALERT: {
    id: "PRICE_DROP_ALERT",
    version: "3.0",
    category: "TRANSACTIONAL_OPT_IN",
    requiredConsent: "PRICE_DROP_ALERT",
    render({ productTitle, price, productUrl }) {
      return `Price drop alert: "${productTitle}" is now $${Number(price || 0).toFixed(2)} USD at UOMO. View: ${productUrl}`;
    },
  },
  OPTIONAL_PROMOTION: {
    id: "OPTIONAL_PROMOTION",
    version: "3.0",
    category: "MARKETING",
    requiredConsent: "MARKETING",
    render({ campaignTitle, shopUrl }) {
      return `UOMO Exclusive Offer: ${campaignTitle}. Explore at ${shopUrl} (Reply STOP or use dashboard preferences to opt out).`;
    },
  },
});

const waitlistRateBuckets = new Map();
const WAITLIST_MAX_PER_WINDOW = 12;
const WAITLIST_WINDOW_MS = 15 * 60 * 1000;

export function resetWaitlistRateLimitsForTest() {
  waitlistRateBuckets.clear();
}

function checkWaitlistAbuseLimit(key, nowMs = Date.now()) {
  const cleanKey = String(key || "anon").slice(0, 120);
  const existing = waitlistRateBuckets.get(cleanKey);
  if (!existing || nowMs - existing.startedAt > WAITLIST_WINDOW_MS) {
    waitlistRateBuckets.set(cleanKey, { count: 1, startedAt: nowMs });
    return true;
  }
  if (existing.count >= WAITLIST_MAX_PER_WINDOW) {
    return false;
  }
  existing.count += 1;
  return true;
}

export function validateInternationalPhone(rawPhone = "") {
  const cleaned = String(rawPhone || "")
    .trim()
    .replace(/[\s()-]/g, "");
  if (!cleaned) return { valid: false, normalized: "" };
  const withPlus = cleaned.startsWith("+") ? cleaned : `+${cleaned}`;
  if (!/^\+[1-9]\d{7,14}$/.test(withPlus)) {
    return { valid: false, normalized: "" };
  }
  return { valid: true, normalized: withPlus };
}

export function isWhatsAppCloudApiLiveEnabled(env = process.env, aiSettings = null) {
  if (String(env?.VERCEL_ENV || "").trim().toLowerCase() === "preview") {
    return false;
  }
  if (aiSettings && aiSettings.whatsappEnabled === false) return false;
  return (
    String(env?.WHATSAPP_CLOUD_API_ENABLED || "").toLowerCase() === "true" &&
    Boolean(String(env?.WHATSAPP_ACCESS_TOKEN || "").trim()) &&
    Boolean(String(env?.WHATSAPP_PHONE_NUMBER_ID || "").trim()) &&
    String(env?.WHATSAPP_BUDGET_APPROVED || "").toLowerCase() === "true"
  );
}

export function verifyWhatsAppWebhookSignature(rawBody, signatureHeader, appSecret) {
  if (!rawBody || !signatureHeader || !appSecret) return false;
  const sig = String(signatureHeader).trim();
  if (!sig.startsWith("sha256=")) return false;
  const expected =
    "sha256=" +
    crypto
      .createHmac("sha256", String(appSecret))
      .update(typeof rawBody === "string" ? rawBody : JSON.stringify(rawBody))
      .digest("hex");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function findAuthoritativeProduct(productId, state) {
  const pid = String(productId || "");
  const custom = (state?.storeConfig?.customProducts || []).find(
    (p) => String(p.id) === pid
  );
  const seed = INITIAL_CATALOG_SEED.find((p) => String(p.id) === pid);
  if (!custom && !seed) return null;
  return { ...(seed || {}), ...(custom || {}) };
}

/**
 * Gate 26 — Submit Variant-Specific Waitlist & Explicit Consent Record
 */
export async function submitVariantWaitlistRequest({
  body = {},
  state,
  db,
  caller,
  clientIp = "local",
}) {
  const productId = asSafeId(body.productId, 64);
  if (!productId) {
    const err = new Error("Valid productId is required.");
    err.statusCode = 400;
    throw err;
  }

  const product = findAuthoritativeProduct(productId, state);
  if (!product) {
    const err = new Error(`Product ${productId} not found.`);
    err.statusCode = 404;
    throw err;
  }

  // Guest anti-bot challenge check (signed-in users or valid arithmetic/honeypot check)
  if (body.honeypot && String(body.honeypot).trim() !== "") {
    const err = new Error("Automated spam submission rejected.");
    err.statusCode = 400;
    throw err;
  }
  if (!caller?.isAuthenticated) {
    const a = Number(body.challengeA);
    const b = Number(body.challengeB);
    const ans = Number(body.challengeAnswer);
    if (!Number.isInteger(a) || !Number.isInteger(b) || a + b !== ans) {
      const err = new Error("Please complete the human verification math check.");
      err.statusCode = 400;
      err.code = "CAPTCHA_REQUIRED";
      throw err;
    }
  }

  if (!checkWaitlistAbuseLimit(`${clientIp}::${caller?.uid || "guest"}`)) {
    const err = new Error("Too many waitlist requests. Please wait a few minutes and try again.");
    err.statusCode = 429;
    throw err;
  }

  const size = asSafeId(body.size || "", 32);
  const color = asSafeId(body.color || "", 32);
  const material = asSafeId(body.material || "", 48);
  const variantInv = resolveAuthoritativeVariantInventory(product, size, color, product.stock ?? 20);

  if (variantInv.stock > 0) {
    const err = new Error(
      "This variant is currently in stock and available for immediate purchase."
    );
    err.statusCode = 400;
    err.code = "VARIANT_ALREADY_IN_STOCK";
    throw err;
  }

  const requestedQty = Number(body.requestedQty ?? body.quantity ?? 1);
  if (!Number.isInteger(requestedQty) || requestedQty < 1 || requestedQty > 10) {
    const err = new Error("Requested quantity must be a positive integer between 1 and 10.");
    err.statusCode = 400;
    throw err;
  }

  // Strictly separate opt-in checkboxes
  if (body.restockConsent !== true) {
    const err = new Error(
      "Explicit opt-in consent for transactional restock alerts is required."
    );
    err.statusCode = 400;
    err.code = "CONSENT_REQUIRED";
    throw err;
  }
  const marketingConsentGranted = body.marketingConsent === true;

  const requestedChannels = Array.isArray(body.channels)
    ? body.channels
        .map((c) => String(c || "").toUpperCase())
        .filter((c) => ["IN_APP", "EMAIL", "WHATSAPP"].includes(c))
    : ["IN_APP"];
  const channels = requestedChannels.length > 0 ? [...new Set(requestedChannels)] : ["IN_APP"];

  const cleanEmail = asSafeEmail(body.email) || caller?.email || "";
  const phoneValidation = body.whatsappPhone
    ? validateInternationalPhone(body.whatsappPhone)
    : { valid: false, normalized: "" };

  if (channels.includes("WHATSAPP") && !phoneValidation.valid) {
    const err = new Error(
      "Valid WhatsApp phone number with international dialing code (e.g. +8801712345678) is required for WhatsApp alerts."
    );
    err.statusCode = 400;
    throw err;
  }
  if (channels.includes("EMAIL") && !cleanEmail) {
    const err = new Error("Valid email address is required for email restock alerts.");
    err.statusCode = 400;
    throw err;
  }
  if (!cleanEmail && !phoneValidation.valid && !caller?.uid) {
    const err = new Error("Please provide an international WhatsApp number or email address.");
    err.statusCode = 400;
    throw err;
  }

  const primaryContact = phoneValidation.normalized || cleanEmail || caller?.uid;
  const subjectHash = hashContactIdentifier(primaryContact);
  const variantKey = buildCanonicalVariantKey(size, color);
  const variantId = buildCanonicalVariantId(productId, size, color);
  const idempotencyKey = `wl:${productId}:${variantKey}:${subjectHash}`;
  const nowIso = new Date().toISOString();
  const preferredLanguage = String(body.preferredLanguage || "en").toLowerCase() === "bn" ? "bn" : "en";

  if (!state.v3) state.v3 = {};
  const existingList = state.v3.waitlistRequests || [];
  const existingIdx = existingList.findIndex(
    (w) =>
      w.idempotencyKey === idempotencyKey &&
      ![WAITLIST_STATES.CANCELLED, WAITLIST_STATES.SUPPRESSED, WAITLIST_STATES.CONVERTED].includes(
        w.status
      )
  );

  // Record explicit transactional restock consent
  const restockConsentDoc = {
    consentId: `CNS-RST-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
    subjectHash,
    userUid: caller?.uid || "",
    purpose: "RESTOCK_ALERT",
    channels,
    granted: true,
    consentVersion: CONSENT_VERSION,
    consentText:
      "I explicitly opt in to receive a back-in-stock alert for this requested product variant. I understand this is not a reservation or guaranteed price.",
    source: "product_waitlist_form",
    grantedAt: nowIso,
    withdrawnAt: null,
  };

  const newConsents = [restockConsentDoc];
  let marketingConsentId = null;
  if (marketingConsentGranted) {
    const mktConsentDoc = {
      consentId: `CNS-MKT-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
      subjectHash,
      userUid: caller?.uid || "",
      purpose: "MARKETING",
      channels,
      granted: true,
      consentVersion: CONSENT_VERSION,
      consentText:
        "I optionally opt in to receive general promotional offers and new collection updates from UOMO.",
      source: "product_waitlist_optional_checkbox",
      grantedAt: nowIso,
      withdrawnAt: null,
    };
    marketingConsentId = mktConsentDoc.consentId;
    newConsents.push(mktConsentDoc);
  }

  state.v3.consentRecords = [...newConsents, ...(state.v3.consentRecords || [])];
  if (db) {
    for (const cDoc of newConsents) {
      await db
        .collection(V3_COLLECTIONS.CONSENT_RECORDS)
        .updateOne({ consentId: cDoc.consentId }, { $set: cDoc }, { upsert: true });
    }
  }

  if (existingIdx >= 0) {
    const updatedExisting = {
      ...existingList[existingIdx],
      requestedQty,
      channels,
      preferredLanguage,
      restockConsentId: restockConsentDoc.consentId,
      ...(marketingConsentId ? { marketingConsentId } : {}),
      marketingOptIn: Boolean(marketingConsentGranted),
      status: WAITLIST_STATES.WAITING,
      updatedAt: nowIso,
    };
    state.v3.waitlistRequests = existingList.map((item, idx) =>
      idx === existingIdx ? updatedExisting : item
    );
    if (db) {
      await db
        .collection(V3_COLLECTIONS.WAITLIST_REQUESTS)
        .updateOne(
          { waitlistId: updatedExisting.waitlistId },
          { $set: updatedExisting },
          { upsert: true }
        );
    }
    return {
      waitlist: sanitizeWaitlistForClient(updatedExisting),
      updatedExisting: true,
      disclaimer:
        preferredLanguage === "bn" ? WAITLIST_DISCLAIMER_BN : WAITLIST_DISCLAIMER_EN,
    };
  }

  const waitlistId = `WL-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const optOutToken = crypto.randomBytes(12).toString("hex");
  const expiresAt = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString();

  const waitlistDoc = {
    waitlistId,
    idempotencyKey,
    optOutToken,
    productId,
    productTitleSnapshot: String(product.title || `Product #${productId}`).slice(0, 160),
    productThumbnailSnapshot: String(product.thumbnail || "").slice(0, 300),
    priceAtRequestUsd: Number(Number(product.price || 0).toFixed(2)),
    variantId,
    variantKey,
    size,
    color,
    material,
    requestedQty,
    userUid: caller?.uid || "",
    subjectHash,
    emailEncrypted: cleanEmail ? encryptContactField(cleanEmail) : "",
    phoneEncrypted: phoneValidation.normalized
      ? encryptContactField(phoneValidation.normalized)
      : "",
    contactMasked: maskContactDisplay(phoneValidation.normalized || cleanEmail || caller?.uid),
    preferredLanguage,
    channels,
    restockConsentId: restockConsentDoc.consentId,
    marketingConsentId,
    marketingOptIn: Boolean(marketingConsentGranted),
    status: WAITLIST_STATES.WAITING,
    notifiedCycleCount: 0,
    lastRestockCycleId: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    expiresAt,
  };

  state.v3.waitlistRequests = [waitlistDoc, ...existingList];
  if (db) {
    await db
      .collection(V3_COLLECTIONS.WAITLIST_REQUESTS)
      .updateOne({ waitlistId }, { $set: waitlistDoc }, { upsert: true });
  }

  await publishCommerceEvent(state, db, {
    eventType: COMMERCE_EVENT_TYPES.WAITLIST_REQUESTED,
    aggregateType: "waitlist",
    aggregateId: waitlistId,
    actor: caller?.uid || "guest",
    idempotencyKey: `evt:${idempotencyKey}:${requestedQty}`,
    after: {
      productId,
      variantKey,
      size,
      color,
      requestedQty,
      channels,
      marketingOptIn: Boolean(marketingConsentGranted),
    },
  });

  return {
    waitlist: sanitizeWaitlistForClient(waitlistDoc),
    updatedExisting: false,
    disclaimer:
      preferredLanguage === "bn" ? WAITLIST_DISCLAIMER_BN : WAITLIST_DISCLAIMER_EN,
  };
}

export function sanitizeWaitlistForClient(doc) {
  if (!doc) return null;
  return {
    waitlistId: doc.waitlistId,
    optOutToken: doc.optOutToken,
    productId: doc.productId,
    productTitleSnapshot: doc.productTitleSnapshot,
    productThumbnailSnapshot: doc.productThumbnailSnapshot,
    variantId: doc.variantId,
    variantKey: doc.variantKey,
    size: doc.size,
    color: doc.color,
    material: doc.material,
    requestedQty: doc.requestedQty,
    contactMasked: doc.contactMasked,
    preferredLanguage: doc.preferredLanguage,
    channels: doc.channels,
    marketingOptIn: Boolean(doc.marketingOptIn),
    status: doc.status,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    expiresAt: doc.expiresAt,
  };
}

/**
 * Gate 26 & Gate 27 — Opt-Out / Consent Withdrawal & Suppression
 */
export async function withdrawWaitlistSubscription({
  waitlistId = "",
  optOutToken = "",
  purpose = "ALL",
  state,
  db,
  caller,
}) {
  if (!state.v3) state.v3 = {};
  const list = state.v3.waitlistRequests || [];
  const target = list.find(
    (w) =>
      (waitlistId && w.waitlistId === waitlistId) ||
      (optOutToken && w.optOutToken === optOutToken)
  );
  if (!target) {
    const err = new Error("Waitlist subscription not found.");
    err.statusCode = 404;
    throw err;
  }

  const authorizedByToken = Boolean(optOutToken && target.optOutToken === optOutToken);
  const authorizedByOwner =
    Boolean(caller?.isAdmin) ||
    Boolean(caller?.uid && target.userUid && caller.uid === target.userUid);

  if (!authorizedByToken && !authorizedByOwner) {
    const err = new Error("Forbidden: Valid opt-out token or account ownership required.");
    err.statusCode = 403;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const nextStatus =
    purpose === "MARKETING_ONLY" ? target.status : WAITLIST_STATES.CANCELLED;

  const updatedWaitlist = {
    ...target,
    status: nextStatus,
    marketingOptIn: false,
    withdrawnAt: nowIso,
    updatedAt: nowIso,
  };

  state.v3.waitlistRequests = list.map((w) =>
    w.waitlistId === target.waitlistId ? updatedWaitlist : w
  );

  // Withdraw matching consent records
  state.v3.consentRecords = (state.v3.consentRecords || []).map((c) => {
    if (c.subjectHash !== target.subjectHash) return c;
    if (purpose === "MARKETING_ONLY" && c.purpose !== "MARKETING") return c;
    return { ...c, granted: false, withdrawnAt: nowIso };
  });

  // Suppress any pending outbox jobs for this waitlist subscription
  if (purpose !== "MARKETING_ONLY") {
    state.v3.notificationOutbox = (state.v3.notificationOutbox || []).map((job) => {
      if (
        job.waitlistId === target.waitlistId &&
        [OUTBOX_STATES.PENDING, OUTBOX_STATES.FAILED_RETRYABLE].includes(job.status)
      ) {
        return {
          ...job,
          status: OUTBOX_STATES.SUPPRESSED_OPT_OUT,
          updatedAt: nowIso,
        };
      }
      return job;
    });
  }

  if (db) {
    await db
      .collection(V3_COLLECTIONS.WAITLIST_REQUESTS)
      .updateOne({ waitlistId: target.waitlistId }, { $set: updatedWaitlist });
    for (const job of state.v3.notificationOutbox || []) {
      if (job.waitlistId === target.waitlistId) {
        await db
          .collection(V3_COLLECTIONS.NOTIFICATION_OUTBOX)
          .updateOne({ jobId: job.jobId }, { $set: job });
      }
    }
  }

  await publishCommerceEvent(state, db, {
    eventType: COMMERCE_EVENT_TYPES.WAITLIST_WITHDRAWN,
    aggregateType: "waitlist",
    aggregateId: target.waitlistId,
    actor: caller?.uid || "customer_opt_out",
    idempotencyKey: `evt:withdraw:${target.waitlistId}:${purpose}:${nowIso.slice(0, 16)}`,
    after: { status: nextStatus, purpose },
  });

  return sanitizeWaitlistForClient(updatedWaitlist);
}

/**
 * Gate 26 & Gate 27 — Trigger Durable Outbox Jobs When an Out-of-Stock Variant Becomes Sellable.
 * Deduplicates strictly per `(productId, variantKey, restockCycleId, waitlistId)`.
 */
export async function triggerRestockNotificationsForVariant(
  {
    productId,
    size = "",
    color = "",
    previousStock = 0,
    newStock = 0,
    restockCycleId = "",
    siteBaseUrl = "https://fullstack-ummo-eccomerce.vercel.app",
  },
  state,
  db,
  caller = null
) {
  const pid = String(productId || "");
  if (!pid || Number(previousStock) > 0 || Number(newStock) <= 0) {
    return { queuedJobs: 0, matchedWaitlists: 0 };
  }

  const product = findAuthoritativeProduct(pid, state);
  if (!product || product.active === false || product.status === "ARCHIVED") {
    return { queuedJobs: 0, matchedWaitlists: 0 };
  }

  const targetVariantKey = buildCanonicalVariantKey(size, color);
  const cycleKey =
    restockCycleId || `cycle_${pid}_${targetVariantKey}_stock_${Number(newStock)}`;

  await publishCommerceEvent(state, db, {
    eventType: COMMERCE_EVENT_TYPES.VARIANT_STOCK_CHANGED,
    aggregateType: "product_variant",
    aggregateId: `${pid}::${targetVariantKey}`,
    actor: caller?.email || "system",
    idempotencyKey: `evt:restock:${cycleKey}`,
    before: { stock: Number(previousStock) },
    after: { stock: Number(newStock), variantKey: targetVariantKey, size, color },
  });

  if (!state.v3) state.v3 = {};
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const waitlists = state.v3.waitlistRequests || [];
  const outbox = state.v3.notificationOutbox || [];
  const existingIdempotencyKeys = new Set(outbox.map((j) => j.idempotencyKey));

  let matchedWaitlists = 0;
  let queuedJobs = 0;
  const createdJobs = [];

  for (let i = 0; i < waitlists.length; i += 1) {
    const wl = waitlists[i];
    if (String(wl.productId) !== pid) continue;
    if (wl.variantKey !== targetVariantKey) continue;
    if (![WAITLIST_STATES.WAITING, WAITLIST_STATES.REQUESTED].includes(wl.status)) {
      continue;
    }
    if (wl.expiresAt && Date.parse(wl.expiresAt) <= nowMs) {
      waitlists[i] = { ...wl, status: WAITLIST_STATES.EXPIRED, updatedAt: nowIso };
      continue;
    }

    matchedWaitlists += 1;
    const variantLabel = [wl.color, wl.size].filter(Boolean).join(" / ");
    const query = new URLSearchParams();
    if (wl.size) query.set("size", wl.size);
    if (wl.color) query.set("color", wl.color);
    const productUrl = `${siteBaseUrl}/shop/${encodeURIComponent(pid)}${
      query.toString() ? `?${query.toString()}` : ""
    }`;

    for (const channel of wl.channels || ["IN_APP"]) {
      const jobIdemp = `outbox:restock:${cycleKey}:${wl.waitlistId}:${channel}`;
      if (existingIdempotencyKeys.has(jobIdemp)) {
        continue;
      }
      existingIdempotencyKeys.add(jobIdemp);

      const jobDoc = {
        jobId: `NTF-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
        eventId: `evt:restock:${cycleKey}`,
        waitlistId: wl.waitlistId,
        recipientKey: wl.subjectHash,
        userUid: wl.userUid || "",
        contactMasked: wl.contactMasked,
        emailEncrypted: wl.emailEncrypted || "",
        phoneEncrypted: wl.phoneEncrypted || "",
        channel,
        templateId: "RESTOCK_ALERT",
        templateVersion: "3.0",
        category: "TRANSACTIONAL_OPT_IN",
        payload: {
          productId: pid,
          productTitle: product.title || wl.productTitleSnapshot,
          variantKey: targetVariantKey,
          size: wl.size,
          color: wl.color,
          variantLabel,
          price: Number(product.price || wl.priceAtRequestUsd || 0),
          productUrl,
          locale: wl.preferredLanguage || "en",
          optOutCode: wl.optOutToken,
        },
        idempotencyKey: jobIdemp,
        status: OUTBOX_STATES.PENDING,
        attemptCount: 0,
        maxAttempts: 4,
        lockedBy: null,
        lockedUntil: 0,
        nextAttemptAt: nowIso,
        expiresAt: new Date(nowMs + 7 * 24 * 3600 * 1000).toISOString(),
        providerMessageId: null,
        manualFallbackText: null,
        lastError: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      createdJobs.push(jobDoc);
      queuedJobs += 1;
    }

    waitlists[i] = {
      ...wl,
      status: WAITLIST_STATES.NOTIFICATION_QUEUED,
      lastRestockCycleId: cycleKey,
      updatedAt: nowIso,
    };
    if (db) {
      await db
        .collection(V3_COLLECTIONS.WAITLIST_REQUESTS)
        .updateOne({ waitlistId: wl.waitlistId }, { $set: waitlists[i] }, { upsert: true });
    }
  }

  if (createdJobs.length > 0) {
    state.v3.notificationOutbox = [...createdJobs, ...outbox];
    if (db) {
      for (const j of createdJobs) {
        await db
          .collection(V3_COLLECTIONS.NOTIFICATION_OUTBOX)
          .updateOne({ idempotencyKey: j.idempotencyKey }, { $setOnInsert: j }, { upsert: true });
      }
    }
  }

  return { queuedJobs, matchedWaitlists, restockCycleId: cycleKey };
}

/**
 * Gate 27 — Durable Worker Dispatcher with Safe Locking, Opt-Out Check, Re-Stock Re-Check,
 * Exponential Backoff, Dead-Letter Handling & Safe Test/Manual Fallback Modes.
 */
export async function dispatchNotificationOutboxBatch({
  workerId = `worker_${crypto.randomBytes(3).toString("hex")}`,
  maxJobs = 25,
  nowMs = Date.now(),
  simulateTransientFailure = false,
  state,
  db,
}) {
  if (!state.v3) state.v3 = {};
  const outbox = state.v3.notificationOutbox || [];
  const waitlists = state.v3.waitlistRequests || [];
  const consents = state.v3.consentRecords || [];
  const deliveries = state.v3.notificationDeliveries || [];

  const nowIso = new Date(nowMs).toISOString();
  const lockLeaseUntil = nowMs + 30 * 1000;

  let processed = 0;
  let sentCount = 0;
  let simulatedCount = 0;
  let suppressedCount = 0;
  let disabledProviderCount = 0;
  let retriedCount = 0;
  let deadLetterCount = 0;

  for (let i = 0; i < outbox.length && processed < maxJobs; i += 1) {
    const job = outbox[i];
    const isClaimableStatus =
      job.status === OUTBOX_STATES.PENDING ||
      job.status === OUTBOX_STATES.FAILED_RETRYABLE ||
      (job.status === OUTBOX_STATES.CLAIMED && Number(job.lockedUntil || 0) <= nowMs);

    if (!isClaimableStatus) continue;
    if (job.nextAttemptAt && Date.parse(job.nextAttemptAt) > nowMs) continue;

    // 1. Durable atomic claim
    processed += 1;
    const claimedJob = {
      ...job,
      status: OUTBOX_STATES.CLAIMED,
      lockedBy: workerId,
      lockedUntil: lockLeaseUntil,
      attemptCount: Number(job.attemptCount || 0) + 1,
      updatedAt: nowIso,
    };
    outbox[i] = claimedJob;

    // 2. Check expiration or consent withdrawal immediately before send
    const linkedWaitlist = job.waitlistId
      ? waitlists.find((w) => w.waitlistId === job.waitlistId)
      : null;

    const activeConsent = consents.find(
      (c) =>
        c.subjectHash === job.recipientKey &&
        c.purpose === (APPROVED_NOTIFICATION_TEMPLATES[job.templateId]?.requiredConsent || "RESTOCK_ALERT") &&
        c.granted === true &&
        !c.withdrawnAt
    );

    const optedOut =
      (linkedWaitlist &&
        [WAITLIST_STATES.CANCELLED, WAITLIST_STATES.SUPPRESSED, WAITLIST_STATES.EXPIRED].includes(
          linkedWaitlist.status
        )) ||
      (APPROVED_NOTIFICATION_TEMPLATES[job.templateId]?.requiredConsent && !activeConsent);

    if (optedOut) {
      outbox[i] = {
        ...claimedJob,
        status: OUTBOX_STATES.SUPPRESSED_OPT_OUT,
        lockedBy: null,
        lockedUntil: 0,
        lastError: "Recipient opted out or subscription expired prior to send.",
        updatedAt: nowIso,
      };
      suppressedCount += 1;
      continue;
    }

    // 3. Re-check live variant inventory so we never send a back-in-stock alert if already sold out again
    if (job.templateId === "RESTOCK_ALERT" && job.payload?.productId) {
      const liveProd = findAuthoritativeProduct(job.payload.productId, state);
      const liveVar = resolveAuthoritativeVariantInventory(
        liveProd,
        job.payload.size || "",
        job.payload.color || "",
        liveProd?.stock ?? 0
      );
      if (!liveProd || liveVar.stock <= 0) {
        outbox[i] = {
          ...claimedJob,
          status: OUTBOX_STATES.SOLD_OUT_SUPPRESSED,
          lockedBy: null,
          lockedUntil: 0,
          lastError: "Item sold out again prior to notification dispatch.",
          updatedAt: nowIso,
        };
        suppressedCount += 1;
        continue;
      }
    }

    // 4. Simulated transient worker/provider error -> exponential backoff or dead-letter
    if (simulateTransientFailure) {
      const attempts = claimedJob.attemptCount;
      if (attempts >= Number(claimedJob.maxAttempts || 4)) {
        outbox[i] = {
          ...claimedJob,
          status: OUTBOX_STATES.DEAD_LETTER,
          lockedBy: null,
          lockedUntil: 0,
          lastError: "Max retry attempts exhausted.",
          updatedAt: nowIso,
        };
        deadLetterCount += 1;
      } else {
        const backoffMs = Math.pow(2, attempts) * 30 * 1000;
        outbox[i] = {
          ...claimedJob,
          status: OUTBOX_STATES.FAILED_RETRYABLE,
          lockedBy: null,
          lockedUntil: 0,
          nextAttemptAt: new Date(nowMs + backoffMs).toISOString(),
          lastError: "Transient provider timeout; scheduled exponential backoff.",
          updatedAt: nowIso,
        };
        retriedCount += 1;
      }
      continue;
    }

    // 5. Render approved template text
    const templateDef =
      APPROVED_NOTIFICATION_TEMPLATES[job.templateId] ||
      APPROVED_NOTIFICATION_TEMPLATES.RESTOCK_ALERT;
    const renderedBody = templateDef.render(job.payload || {});

    // 6. Channel execution with strict non-billable / no-live-send guardrails
    let finalJobStatus = OUTBOX_STATES.SENT;
    let providerMode = "ON_SITE_IN_APP";
    let providerMessageId = `inapp_${job.jobId}`;

    if (job.channel === "WHATSAPP") {
      if (!isWhatsAppCloudApiLiveEnabled(process.env, state.v3?.aiSettings)) {
        finalJobStatus = OUTBOX_STATES.DISABLED_PROVIDER;
        providerMode = "WHATSAPP_SAFE_FALLBACK_MANUAL";
        providerMessageId = null;
        disabledProviderCount += 1;
      } else {
        // Even if env vars exist, test mode prevents real recipient contact during automated QA
        finalJobStatus = OUTBOX_STATES.SIMULATED_TEST;
        providerMode = "WHATSAPP_TEST_RECORDER";
        providerMessageId = `wa_sim_${job.jobId}`;
        simulatedCount += 1;
      }
    } else if (job.channel === "EMAIL") {
      finalJobStatus = OUTBOX_STATES.SIMULATED_TEST;
      providerMode = "EMAIL_TEST_RECORDER";
      providerMessageId = `mail_sim_${job.jobId}`;
      simulatedCount += 1;
    } else {
      sentCount += 1;
    }

    // Ensure decrypted phone/email is NEVER logged in plaintext; only build safe manual fallback text
    const hasPhone = Boolean(decryptContactField(job.phoneEncrypted));
    outbox[i] = {
      ...claimedJob,
      status: finalJobStatus,
      lockedBy: null,
      lockedUntil: 0,
      providerMessageId,
      manualFallbackText: renderedBody,
      manualChannelReady: hasPhone || Boolean(job.contactMasked),
      updatedAt: nowIso,
    };

    const deliveryDoc = {
      deliveryId: `DLV-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
      jobId: job.jobId,
      waitlistId: job.waitlistId || null,
      userUid: job.userUid || "",
      recipientMasked: job.contactMasked,
      channel: job.channel,
      templateId: job.templateId,
      messagePreview: renderedBody,
      status: finalJobStatus,
      providerMode,
      providerMessageId,
      deliveredAt: nowIso,
    };
    deliveries.unshift(deliveryDoc);

    if (linkedWaitlist && [OUTBOX_STATES.SENT, OUTBOX_STATES.SIMULATED_TEST, OUTBOX_STATES.DISABLED_PROVIDER].includes(finalJobStatus)) {
      const wlIdx = waitlists.findIndex((w) => w.waitlistId === linkedWaitlist.waitlistId);
      if (wlIdx >= 0) {
        waitlists[wlIdx] = {
          ...waitlists[wlIdx],
          status:
            finalJobStatus === OUTBOX_STATES.SENT || finalJobStatus === OUTBOX_STATES.SIMULATED_TEST
              ? WAITLIST_STATES.NOTIFIED
              : WAITLIST_STATES.NOTIFICATION_QUEUED,
          notifiedCycleCount: Number(waitlists[wlIdx].notifiedCycleCount || 0) + 1,
          updatedAt: nowIso,
        };
      }
    }
  }

  state.v3.notificationOutbox = outbox;
  state.v3.notificationDeliveries = deliveries.slice(0, 500);
  state.v3.waitlistRequests = waitlists;

  if (db) {
    for (const j of outbox.slice(0, 60)) {
      await db
        .collection(V3_COLLECTIONS.NOTIFICATION_OUTBOX)
        .updateOne({ jobId: j.jobId }, { $set: j }, { upsert: true });
    }
    for (const d of deliveries.slice(0, 30)) {
      await db
        .collection(V3_COLLECTIONS.NOTIFICATION_DELIVERIES)
        .updateOne({ deliveryId: d.deliveryId }, { $set: d }, { upsert: true });
    }
    for (const w of waitlists.slice(0, 60)) {
      await db
        .collection(V3_COLLECTIONS.WAITLIST_REQUESTS)
        .updateOne({ waitlistId: w.waitlistId }, { $set: w }, { upsert: true });
    }
  }

  return {
    workerId,
    processed,
    sentCount,
    simulatedCount,
    disabledProviderCount,
    suppressedCount,
    retriedCount,
    deadLetterCount,
  };
}

/**
 * Gate 26 — Admin Demand Console Aggregation
 */
export function buildAdminWaitlistDemandSummary(state) {
  const waitlists = state?.v3?.waitlistRequests || [];
  const outbox = state?.v3?.notificationOutbox || [];
  const deliveries = state?.v3?.notificationDeliveries || [];

  const byVariant = new Map();
  let totalActiveRequests = 0;
  let totalRequestedUnits = 0;
  let notifiedCount = 0;
  let convertedCount = 0;

  for (const wl of waitlists) {
    if (wl.status === WAITLIST_STATES.NOTIFIED) notifiedCount += 1;
    if (wl.status === WAITLIST_STATES.CONVERTED) convertedCount += 1;
    const isWaiting = [
      WAITLIST_STATES.WAITING,
      WAITLIST_STATES.REQUESTED,
      WAITLIST_STATES.NOTIFICATION_QUEUED,
    ].includes(wl.status);
    if (isWaiting) {
      totalActiveRequests += 1;
      totalRequestedUnits += Number(wl.requestedQty || 1);
    }

    const key = `${wl.productId}::${wl.variantKey}`;
    if (!byVariant.has(key)) {
      const liveProd = findAuthoritativeProduct(wl.productId, state);
      const liveVar = resolveAuthoritativeVariantInventory(
        liveProd,
        wl.size,
        wl.color,
        liveProd?.stock ?? 0
      );
      byVariant.set(key, {
        productId: wl.productId,
        productTitle: liveProd?.title || wl.productTitleSnapshot,
        variantKey: wl.variantKey,
        size: wl.size,
        color: wl.color,
        waitingRequests: 0,
        requestedUnits: 0,
        notifiedRequests: 0,
        currentLiveStock: liveVar.stock,
        unitPriceUsd: Number(liveProd?.price || wl.priceAtRequestUsd || 0),
        estimatedDemandRevenueUsd: 0,
      });
    }
    const bucket = byVariant.get(key);
    if (isWaiting) {
      bucket.waitingRequests += 1;
      bucket.requestedUnits += Number(wl.requestedQty || 1);
      bucket.estimatedDemandRevenueUsd = Number(
        (bucket.requestedUnits * bucket.unitPriceUsd).toFixed(2)
      );
    }
    if (wl.status === WAITLIST_STATES.NOTIFIED) {
      bucket.notifiedRequests += 1;
    }
  }

  const topRequestedVariants = Array.from(byVariant.values()).sort(
    (a, b) => b.requestedUnits - a.requestedUnits
  );

  return {
    metrics: {
      totalRecords: waitlists.length,
      activeWaitingRequests: totalActiveRequests,
      totalRequestedUnits,
      notifiedCount,
      convertedCount,
      outboxPending: outbox.filter((j) => j.status === OUTBOX_STATES.PENDING).length,
      outboxDisabledProvider: outbox.filter((j) => j.status === OUTBOX_STATES.DISABLED_PROVIDER)
        .length,
      outboxDeadLetter: outbox.filter((j) => j.status === OUTBOX_STATES.DEAD_LETTER).length,
      whatsappLiveProviderEnabled: isWhatsAppCloudApiLiveEnabled(
        process.env,
        state?.v3?.aiSettings
      ),
    },
    topRequestedVariants,
    recentRequests: waitlists.slice(0, 100).map((w) => ({
      ...sanitizeWaitlistForClient(w),
    })),
    recentOutboxJobs: outbox.slice(0, 80).map((j) => ({
      jobId: j.jobId,
      waitlistId: j.waitlistId,
      channel: j.channel,
      templateId: j.templateId,
      contactMasked: j.contactMasked,
      status: j.status,
      attemptCount: j.attemptCount,
      manualFallbackText: j.manualFallbackText,
      lastError: j.lastError,
      createdAt: j.createdAt,
      updatedAt: j.updatedAt,
    })),
    recentDeliveries: deliveries.slice(0, 50),
  };
}
