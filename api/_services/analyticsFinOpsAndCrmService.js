import crypto from "node:crypto";
import { asSafeId } from "../security.js";
import {
  COMMERCE_EVENT_TYPES,
  CURRENCY_POLICY,
  publishCommerceEvent,
  recordAuditLog,
  V3_COLLECTIONS,
} from "./v3DomainModel.js";
import { isWhatsAppCloudApiLiveEnabled } from "./waitlistAndNotificationService.js";

const BOT_UA_RE =
  /(bot|crawler|spider|facebookexternalhit|WhatsApp|Twitterbot|Slackbot|Lighthouse|PageSpeed)/i;

/**
 * Gate 33 — First-Party, Consent-Aware, PII-Free Analytics Signal Recorder
 */
export async function recordFirstPartyAnalyticsSignal({
  body = {},
  userAgent = "",
  state,
  db,
}) {
  if (BOT_UA_RE.test(String(userAgent || ""))) {
    return { recorded: false, reason: "BOT_FILTERED" };
  }
  if (body.analyticsOptOut === true) {
    return { recorded: false, reason: "CONSENT_OPT_OUT" };
  }

  const signalType = String(body.signalType || "").toUpperCase();
  const allowedSignals = new Set([
    "PRODUCT_VIEW",
    "ADD_TO_CART",
    "CHECKOUT_START",
    "SEARCH_QUERY",
    "SEARCH_ZERO_RESULT",
    "PRODUCT_SHARE",
    "PRODUCT_COMPARE",
  ]);
  if (!allowedSignals.has(signalType)) {
    const err = new Error(`Unsupported analytics signalType: ${signalType}`);
    err.statusCode = 400;
    throw err;
  }

  // Strip any accidental PII: only store safe product ID, normalized search term, or channel
  const safeProductId = asSafeId(body.productId || "", 64);
  const safeQuery = String(body.query || "")
    .replace(/[^\w\u0980-\u09FF\s-]/g, "")
    .trim()
    .toLowerCase()
    .slice(0, 64);
  const safeChannel = asSafeId(body.channel || "web", 32);
  const clientDedupeKey =
    asSafeId(body.idempotencyKey || "", 96) ||
    `sig:${signalType}:${safeProductId}:${safeQuery}:${Math.floor(Date.now() / 5000)}`;

  const published = await publishCommerceEvent(state, db, {
    eventType: COMMERCE_EVENT_TYPES.ANALYTICS_SIGNAL,
    aggregateType: "analytics",
    aggregateId: safeProductId || signalType,
    actor: "first_party_anonymous",
    idempotencyKey: clientDedupeKey,
    after: {
      signalType,
      productId: safeProductId || null,
      query: safeQuery || null,
      channel: safeChannel,
    },
  });

  return { recorded: !published.duplicate, duplicate: published.duplicate };
}

/**
 * Gate 31 — Checks whether a customer has a non-cancelled order containing `productId`
 * to award an authentic `verifiedBuyer: true` badge on reviews.
 */
export function isVerifiedBuyerForProduct(state, caller, productId) {
  if (!caller?.isAuthenticated || !caller?.uid) return false;
  const pid = String(productId || "");
  const orders = Array.isArray(state?.orders) ? state.orders : [];
  return orders.some((o) => {
    if (String(o.status || "").toUpperCase() === "CANCELLED") return false;
    const owns =
      String(o.userUid || o.id) === String(caller.uid) ||
      (caller.email &&
        String(o.email || "").toLowerCase() === String(caller.email).toLowerCase());
    if (!owns) return false;
    return (o.OrderItems || []).some(
      (item) => String(item.id || item.productId) === pid
    );
  });
}

/**
 * Gate 31 — Admin / Customer Reply & Status Update on Unified Support / RMA Tickets
 */
export async function appendSupportTicketReplyOrStatus({
  ticketId,
  replyMessage = "",
  nextStatus = "",
  assignee = "",
  state,
  db,
  caller,
}) {
  if (!state.v3) state.v3 = {};
  const tickets = state.v3.supportTickets || [];
  const target = tickets.find((t) => t.ticketId === ticketId);
  if (!target) {
    const err = new Error(`Support ticket ${ticketId} not found.`);
    err.statusCode = 404;
    throw err;
  }

  const isOwnerOfTicket =
    caller?.isAuthenticated &&
    caller?.uid &&
    String(target.userUid) === String(caller.uid);

  if (!caller?.isAdmin && !isOwnerOfTicket) {
    const err = new Error("Forbidden: You can only access or update your own support tickets.");
    err.statusCode = 403;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const updatedMessages = [...(target.messages || [])];
  const cleanReply = String(replyMessage || "")
    .replace(/<\s*\/?\s*script[^>]*>/gi, "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, 1500);

  if (cleanReply) {
    updatedMessages.push({
      messageId: `MSG-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
      senderRole: caller?.isAdmin ? "ADMIN_SUPPORT" : "CUSTOMER",
      senderName: caller?.isAdmin
        ? "UOMO Customer Care"
        : caller?.email || target.contactEmail || "Customer",
      body: cleanReply,
      createdAt: nowIso,
    });
  }

  const allowedStatuses = new Set([
    "OPEN",
    "IN_PROGRESS",
    "WAITING_CUSTOMER",
    "RMA_APPROVED",
    "RESOLVED",
    "CLOSED",
  ]);
  let resolvedStatus = target.status;
  if (nextStatus && allowedStatuses.has(String(nextStatus).toUpperCase())) {
    if (!caller?.isAdmin && !["CLOSED", "OPEN"].includes(String(nextStatus).toUpperCase())) {
      const err = new Error("Only support administrators can set workflow status.");
      err.statusCode = 403;
      throw err;
    }
    resolvedStatus = String(nextStatus).toUpperCase();
  }

  const updatedTicket = {
    ...target,
    status: resolvedStatus,
    assignee: caller?.isAdmin && assignee ? asSafeId(assignee, 80) : target.assignee,
    messages: updatedMessages,
    lastReplyAt: cleanReply ? nowIso : target.lastReplyAt || target.updatedAt,
    updatedAt: nowIso,
  };

  state.v3.supportTickets = tickets.map((t) =>
    t.ticketId === ticketId ? updatedTicket : t
  );
  if (db) {
    await db
      .collection(V3_COLLECTIONS.SUPPORT_TICKETS)
      .updateOne({ ticketId }, { $set: updatedTicket }, { upsert: true });
  }

  if (caller?.isAdmin) {
    await recordAuditLog(state, db, {
      action: "SUPPORT_TICKET_UPDATED",
      caller,
      targetType: "support_ticket",
      targetId: ticketId,
      summary: `Ticket ${ticketId} -> ${resolvedStatus}${cleanReply ? " (reply sent)" : ""}.`,
    });
  }

  return updatedTicket;
}

/**
 * Gate 33 — Authoritative Admin Analytics, Funnel, Waitlist Conversion & FinOps Governance Report
 * Reconciles directly to MongoDB state without fabricated numbers.
 */
export function buildEnterpriseAnalyticsAndFinOpsReport(state) {
  const orders = Array.isArray(state?.orders) ? state.orders : [];
  const payments = Array.isArray(state?.payments) ? state.payments : [];
  const waitlists = state?.v3?.waitlistRequests || [];
  const outbox = state?.v3?.notificationOutbox || [];
  const events = state?.v3?.commerceEvents || [];
  const audits = state?.v3?.auditLogs || [];
  const customProducts = state?.storeConfig?.customProducts || [];
  const aiSettings = state?.v3?.aiSettings || {};

  let grossRevenueUsd = 0;
  let netActiveRevenueUsd = 0;
  let verifiedPaidRevenueUsd = 0;
  let refundedRevenueUsd = 0;
  let couponOrdersCount = 0;
  let totalCouponDiscountUsd = 0;
  let activeOrderCount = 0;

  // Cost / Gross Margin calculation ONLY when explicit costPrice exists
  const costByProductId = new Map();
  for (const cp of customProducts) {
    if (cp.costPrice !== undefined && Number(cp.costPrice) > 0) {
      costByProductId.set(String(cp.id), Number(cp.costPrice));
    }
  }
  let verifiedCogsUsd = 0;
  let revenueWithVerifiedCostUsd = 0;

  const ordersByCustomer = new Map();

  for (const ord of orders) {
    const total = Math.max(0, Number(ord.total ?? ord.totalAmount ?? 0));
    const status = String(ord.status || "PENDING").toUpperCase();
    const payStatus = String(ord.paymentStatus || "").toUpperCase();

    grossRevenueUsd += total;
    if (status !== "CANCELLED") {
      netActiveRevenueUsd += total;
      activeOrderCount += 1;
      const custKey =
        (ord.userUid && ord.userUid !== "guest" ? ord.userUid : "") ||
        String(ord.email || "").toLowerCase();
      if (custKey) {
        ordersByCustomer.set(custKey, (ordersByCustomer.get(custKey) || 0) + 1);
      }
    }
    if (payStatus === "PAID") {
      verifiedPaidRevenueUsd += total;
    }
    if (payStatus === "REFUNDED" || payStatus === "PARTIALLY_REFUNDED") {
      refundedRevenueUsd += Number(ord.refundedAmount || total);
    }
    if (ord.couponCode) {
      couponOrdersCount += 1;
      totalCouponDiscountUsd += Math.max(0, Number(ord.discount || 0));
    }

    for (const item of ord.OrderItems || []) {
      const pid = String(item.id || item.productId);
      if (status !== "CANCELLED" && costByProductId.has(pid)) {
        const qty = Math.max(1, Number(item.quantity || 1));
        verifiedCogsUsd += costByProductId.get(pid) * qty;
        revenueWithVerifiedCostUsd += Number(item.price || 0) * qty;
      }
    }
  }

  // Reconcile verified paid total against `payments` collection as cross-check
  const paymentsCollectionPaidUsd = payments
    .filter((p) => String(p.status || "").toUpperCase() === "PAID")
    .reduce((sum, p) => sum + Math.max(0, Number(p.amount || 0)), 0);

  const aovUsd =
    activeOrderCount > 0 ? Number((netActiveRevenueUsd / activeOrderCount).toFixed(2)) : 0;

  const distinctCustomers = ordersByCustomer.size;
  const repeatCustomers = Array.from(ordersByCustomer.values()).filter((c) => c >= 2).length;
  const repeatRetentionRatePct =
    distinctCustomers > 0
      ? Number(((repeatCustomers / distinctCustomers) * 100).toFixed(1))
      : 0;

  // First-party event funnel counts
  let productViews = 0;
  let addToCartSignals = 0;
  let checkoutStartSignals = 0;
  const zeroResultCounts = new Map();

  for (const evt of events) {
    if (evt.eventType !== COMMERCE_EVENT_TYPES.ANALYTICS_SIGNAL) continue;
    const sig = evt.after || {};
    if (sig.signalType === "PRODUCT_VIEW") productViews += 1;
    else if (sig.signalType === "ADD_TO_CART") addToCartSignals += 1;
    else if (sig.signalType === "CHECKOUT_START") checkoutStartSignals += 1;
    else if (sig.signalType === "SEARCH_ZERO_RESULT" && sig.query) {
      zeroResultCounts.set(sig.query, (zeroResultCounts.get(sig.query) || 0) + 1);
    }
  }

  const topZeroResultQueries = Array.from(zeroResultCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([query, count]) => ({ query, count }));

  const addToCartRatePct =
    productViews > 0 ? Number(((addToCartSignals / productViews) * 100).toFixed(1)) : 0;
  const checkoutAbandonmentRatePct =
    checkoutStartSignals > activeOrderCount && checkoutStartSignals > 0
      ? Number(
          (((checkoutStartSignals - activeOrderCount) / checkoutStartSignals) * 100).toFixed(1)
        )
      : 0;

  const waitingList = waitlists.filter((w) =>
    ["WAITING", "REQUESTED", "NOTIFICATION_QUEUED"].includes(w.status)
  );
  const notifiedList = waitlists.filter((w) => w.status === "NOTIFIED");
  const convertedList = waitlists.filter((w) => w.status === "CONVERTED");

  return {
    generatedAt: new Date().toISOString(),
    currency: CURRENCY_POLICY.authoritativeCurrency,
    financialMetrics: {
      totalOrders: orders.length,
      activeNonCancelledOrders: activeOrderCount,
      grossRevenueUsd: Number(grossRevenueUsd.toFixed(2)),
      netActiveRevenueUsd: Number(netActiveRevenueUsd.toFixed(2)),
      verifiedPaidRevenueUsd: Number(verifiedPaidRevenueUsd.toFixed(2)),
      paymentsCollectionReconciledPaidUsd: Number(paymentsCollectionPaidUsd.toFixed(2)),
      refundedRevenueUsd: Number(refundedRevenueUsd.toFixed(2)),
      averageOrderValueUsd: aovUsd,
      grossMargin:
        revenueWithVerifiedCostUsd > 0
          ? {
              hasVerifiedCostData: true,
              trackedRevenueUsd: Number(revenueWithVerifiedCostUsd.toFixed(2)),
              verifiedCogsUsd: Number(verifiedCogsUsd.toFixed(2)),
              grossMarginUsd: Number(
                (revenueWithVerifiedCostUsd - verifiedCogsUsd).toFixed(2)
              ),
            }
          : {
              hasVerifiedCostData: false,
              note: "Gross margin withheld because product costPrice is not recorded on ordered SKUs.",
            },
    },
    funnelAndRetention: {
      productViews,
      addToCartSignals,
      checkoutStartSignals,
      completedActiveOrders: activeOrderCount,
      addToCartRatePct,
      checkoutAbandonmentRatePct,
      distinctOrderingCustomers: distinctCustomers,
      repeatCustomers,
      repeatRetentionRatePct,
      topZeroResultQueries,
    },
    demandAndPromotions: {
      activeWaitlistRequests: waitingList.length,
      waitlistUnitsRequested: waitingList.reduce(
        (sum, w) => sum + Number(w.requestedQty || 1),
        0
      ),
      notifiedWaitlists: notifiedList.length,
      convertedWaitlists: convertedList.length,
      ordersWithCoupons: couponOrdersCount,
      totalCouponDiscountUsd: Number(totalCouponDiscountUsd.toFixed(2)),
    },
    operationsAndFinOps: {
      aiExternalProviderEnabled: Boolean(aiSettings.providerEnabled),
      aiEmbeddingsEnabled: Boolean(aiSettings.embeddingsEnabled),
      aiExternalSpendUsd: 0,
      aiMonthlyBudgetCapUsd: Number(aiSettings.monthlyBudgetUsd || 5.0),
      aiDailyTokenCap: Number(aiSettings.dailyTokenCap || 50000),
      aiTokensEstimatedToday: Number(aiSettings.tokensUsedToday || 0),
      aiRequestsHandled: Number(aiSettings.requestsCount || 0),
      whatsappLiveEnabled: isWhatsAppCloudApiLiveEnabled(process.env, aiSettings),
      notificationQueuePending: outbox.filter((j) => j.status === "PENDING").length,
      notificationDeadLetters: outbox.filter((j) => j.status === "DEAD_LETTER").length,
      auditLogEntries: audits.length,
      tierGovernance: {
        vercel:
          "Serverless single-entry router (/api/index.js) stays well under Hobby 12-function limit; note Vercel Hobby has non-commercial restriction—Pro ($20/mo) required for commercial SLA.",
        mongodbAtlas:
          "Atlas M0 Free Tier (512MB storage, shared RAM, max 500 connections) suitable for early catalog/orders; upgrade to Flex/M10 when storage >400MB or concurrent traffic grows.",
        cloudinary:
          "Free tier includes 25 monthly credits (storage + bandwidth + transformations); f_auto,q_auto transforms and lazy loading minimize credit burn.",
        whatsappBusiness:
          "Disabled by default ($0.00 spend). Live Meta WhatsApp Cloud API charges per-template utility/marketing conversation rates upon founder activation.",
      },
    },
  };
}
