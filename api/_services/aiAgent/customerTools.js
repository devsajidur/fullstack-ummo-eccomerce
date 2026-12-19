import { aiToolCreateSupportTicket } from "../ragAndAiToolsService.js";
import { recordAuditLog, V3_COLLECTIONS } from "../v3DomainModel.js";
import { asSafeEmail, asSafeId } from "../../security.js";
import { issueConfirmationToken, verifyConfirmationToken } from "./confirmationTokens.js";
import { findProduct } from "./catalogTools.js";
import { pushOutcomeEvent, summarizeConversationForHandoff } from "./memoryService.js";
import {
  callerCanUseCustomerTools,
  callerOwnsRecord,
  cleanUserText,
  deliveredAtOf,
  digest,
  findOrderForCaller,
  listOrdersForCaller,
  maskPii,
  newId,
  nowIso,
  orderLineQty,
  persistDoc,
  projectOrderItems,
} from "./agentUtils.js";

export const RETURN_REQUESTS_COLLECTION = "return_requests";
export const AI_FEEDBACK_COLLECTION = "ai_feedback";
export const RETURN_WINDOW_DAYS = 30;

const AUTH_REQUIRED = {
  error: "AUTH_REQUIRED",
  message:
    "The customer is not signed in. Ask them to sign in to their UOMO account (private order data cannot be shared otherwise).",
  clientAction: { type: "PROMPT_SIGN_IN" },
};

export function requireCustomer(ctx) {
  return callerCanUseCustomerTools(ctx.caller) ? null : AUTH_REQUIRED;
}

function requireDb(ctx) {
  if (!ctx.db) {
    const err = new Error("Durable database unavailable; action not completed.");
    err.code = "PERSISTENCE_UNAVAILABLE";
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Confirmation flow (prepare → customer says yes in a LATER turn → submit)
// ---------------------------------------------------------------------------
export function preparePending(ctx, toolName, payload, summaryForCustomer) {
  const { token, tid, expiresAt } = issueConfirmationToken({
    conversationId: ctx.conversation.conversationId,
    uid: ctx.caller?.uid || ctx.caller?.email || "",
    toolName,
    turnIndex: ctx.turnIndex,
  });
  const prepared = { ...(ctx.session.prepared || {}) };
  prepared[tid] = { tool: toolName, payload, token, summary: summaryForCustomer, createdAt: nowIso(), expiresAt };
  const keys = Object.keys(prepared);
  if (keys.length > 6) delete prepared[keys[0]];
  ctx.session.prepared = prepared;
  return {
    status: "CONFIRMATION_REQUIRED",
    confirmationToken: token,
    summaryForCustomer,
    instruction:
      "Nothing has been done yet. Briefly restate this summary to the customer and ask for an explicit yes. Only after the customer answers yes in a NEW message, call the submit step with this exact confirmationToken.",
    expiresInMinutes: 15,
  };
}

export function consumePending(ctx, toolName, token) {
  const v = verifyConfirmationToken(token, {
    conversationId: ctx.conversation.conversationId,
    uid: ctx.caller?.uid || ctx.caller?.email || "",
    toolName,
    currentTurnIndex: ctx.turnIndex,
    consumed: ctx.session.consumedTokens || [],
  });
  if (!v.ok) {
    return {
      ok: false,
      result: {
        error: v.reason,
        message:
          v.reason === "CUSTOMER_CONFIRMATION_TURN_REQUIRED"
            ? "The customer has not confirmed yet. Ask for confirmation and wait for their next message."
            : "Confirmation is invalid or expired. Prepare the action again.",
      },
    };
  }
  const rec = ctx.session.prepared?.[v.tid];
  if (!rec || rec.tool !== toolName) {
    return { ok: false, result: { error: "PREPARED_ACTION_NOT_FOUND", message: "No matching prepared action. Prepare it again." } };
  }
  return { ok: true, tid: v.tid, payload: rec.payload };
}

export function markPendingConsumed(ctx, tid) {
  ctx.session.consumedTokens = [...(ctx.session.consumedTokens || []), tid].slice(-30);
  const prepared = { ...(ctx.session.prepared || {}) };
  delete prepared[tid];
  ctx.session.prepared = prepared;
}

// ---------------------------------------------------------------------------
// Profile / orders / delivery
// ---------------------------------------------------------------------------
export function toolGetAuthenticatedCustomerProfile(_args, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  const user =
    ctx.caller.dbUser ||
    (ctx.state.users || []).find((u) => String(u.uid) === String(ctx.caller.uid)) ||
    {};
  return {
    displayName: user.username || user.displayName || null,
    email: maskPii(ctx.caller.email || user.email || ""),
    memberSince: user.createdAt || null,
    orderCount: listOrdersForCaller(ctx.state, ctx.caller).length,
    communicationPreferences: {
      orderUpdatesEmail: user.notificationPreferences?.orderUpdatesEmail ?? true,
      restockAlertsInApp: user.notificationPreferences?.restockAlertsInApp ?? true,
      marketingOptedOut: Boolean(user.aiEngagement?.marketingOptOut),
    },
  };
}

export function toolListMyOrders({ limit = 5 }, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  const orders = listOrdersForCaller(ctx.state, ctx.caller).slice(0, Math.min(10, Math.max(1, Number(limit) || 5)));
  ctx.session.lastShownOrderIds = orders.map((o) => String(o.orderId || o.id));
  return {
    checkedAt: nowIso(),
    count: orders.length,
    orders: orders.map((o) => ({
      orderId: String(o.orderId || o.id),
      placedAt: o.date || null,
      status: o.status || "PENDING",
      paymentStatus: o.paymentStatus || "PENDING",
      totalUsd: Number(Number(o.total ?? o.totalAmount ?? 0).toFixed(2)),
      itemTitles: projectOrderItems(o).slice(0, 3).map((i) => i.title),
      itemCount: (o.OrderItems || []).length,
    })),
  };
}

async function auditDenied(ctx, orderId) {
  try {
    await recordAuditLog(ctx.state, ctx.db, {
      action: "AI_AGENT_ORDER_ACCESS_DENIED",
      caller: ctx.caller,
      targetType: "order",
      targetId: String(orderId).slice(0, 64),
      summary: "Agent denied access to an order that is not owned by the signed-in customer (or does not exist).",
    });
  } catch {
    // best-effort
  }
}

export async function toolGetMyOrder({ orderId }, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  const order = await findOrderForCaller(ctx.state, ctx.db, ctx.caller, orderId);
  if (!order) {
    await auditDenied(ctx, orderId);
    return {
      found: false,
      message: `No order "${String(orderId).slice(0, 40)}" was found on this customer's own account. Do not reveal whether it exists elsewhere.`,
    };
  }
  const id = String(order.orderId || order.id);
  ctx.session.selectedOrderId = id;
  const tracking = order.shippingTracking || null;
  return {
    found: true,
    checkedAt: nowIso(),
    order: {
      orderId: id,
      placedAt: order.date || null,
      status: order.status || "PENDING",
      paymentStatus: order.paymentStatus || "PENDING",
      paymentMethod: order.paymentMethod || null,
      totalUsd: Number(Number(order.total ?? order.totalAmount ?? 0).toFixed(2)),
      shippingMethod: order.shippingMethod || "flat",
      items: projectOrderItems(order),
      trackingRecorded: Boolean(tracking?.trackingNumber),
    },
  };
}

export async function toolGetMyDeliveryStatus({ orderId }, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  const order = await findOrderForCaller(ctx.state, ctx.db, ctx.caller, orderId);
  if (!order) {
    await auditDenied(ctx, orderId);
    return { found: false, message: "No such order on this customer's account." };
  }
  ctx.session.selectedOrderId = String(order.orderId || order.id);
  const t = order.shippingTracking || {};
  const timeline = (Array.isArray(t.timeline) ? t.timeline : []).slice(0, 5).map((e) => ({
    status: e.status,
    hub: e.hub || null,
    note: String(e.note || "").slice(0, 120),
    at: e.occurredAt || null,
  }));
  return {
    found: true,
    orderId: String(order.orderId || order.id),
    fulfillmentStatus: order.status || "PENDING",
    courier: t.carrierName || null,
    trackingNumber: t.trackingNumber || null,
    dispatchHub: t.dispatchHub || null,
    estimatedDelivery: t.estimatedDelivery || null,
    timeline,
    trackingRecorded: Boolean(t.trackingNumber),
    note: t.trackingNumber
      ? undefined
      : "No courier tracking number has been recorded for this order yet. State only the fulfillment status; never invent tracking details or ETAs.",
  };
}

export function toolListMyWishlist(_args, ctx) {
  const ids = Array.isArray(ctx.clientContext?.wishlistProductIds) ? ctx.clientContext.wishlistProductIds : [];
  const items = [];
  for (const id of ids.slice(0, 20)) {
    const p = findProduct(ctx.state, id);
    if (p) {
      items.push({ productId: String(p.id), title: p.title, priceUsd: Number(p.effectivePrice), inStock: Number(p.stock ?? 20) > 0, category: p.category });
    }
  }
  return {
    source: "THIS_BROWSER_ONLY",
    note: "Wishlist is stored in this browser, not synced across devices. Prices/stock above are live.",
    count: items.length,
    items,
  };
}

async function loadAllReturns(ctx) {
  if (Array.isArray(ctx.state.returnRequests)) return ctx.state.returnRequests;
  let docs = [];
  if (ctx.db) {
    try {
      docs = await ctx.db.collection(RETURN_REQUESTS_COLLECTION).find({}).toArray();
    } catch {
      docs = [];
    }
  }
  ctx.state.returnRequests = Array.isArray(docs) ? docs : [];
  return ctx.state.returnRequests;
}

export async function toolGetMyReturns(_args, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  const all = await loadAllReturns(ctx);
  const mine = all.filter((r) => callerOwnsRecord(ctx.caller, r, ["userUid"], ["customerEmail"]));
  return {
    checkedAt: nowIso(),
    count: mine.length,
    returns: mine.slice(0, 10).map((r) => ({
      returnId: r.returnId,
      orderId: r.orderId,
      status: r.status,
      resolutionType: r.resolutionType,
      requestedRefundUsd: r.requestedRefundAmount,
      refundExecuted: Boolean(r.refundExecuted),
      items: (r.items || []).map((i) => `${i.quantity}× ${i.title}`),
      createdAt: r.createdAt,
      staffNote: r.adminNotes ? "Staff have added a note (not disclosed in chat)." : null,
    })),
    note: "refundExecuted=false means no money has been returned yet. Never promise refund timing beyond published policy.",
  };
}

async function loadMyTickets(ctx) {
  let list = ctx.state.v3?.supportTickets || [];
  if (ctx.db && list.length === 0) {
    try {
      list = await ctx.db.collection(V3_COLLECTIONS.SUPPORT_TICKETS).find({}).toArray();
    } catch {
      list = [];
    }
  }
  return list.filter((t) => callerOwnsRecord(ctx.caller, t, ["userUid"], ["contactEmail"]));
}

export async function toolGetMySupportTickets(_args, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  const mine = await loadMyTickets(ctx);
  return {
    checkedAt: nowIso(),
    count: mine.length,
    tickets: mine.slice(0, 8).map((t) => ({
      ticketId: t.ticketId,
      category: t.category || "GENERAL",
      subject: t.subject,
      status: t.status,
      severity: t.severity,
      orderId: t.orderId || null,
      slaDueAt: t.slaDueAt,
      lastUpdate: t.updatedAt,
      humanReplyCount: (t.messages || []).filter((m) => String(m.senderRole).toUpperCase().includes("STAFF") || String(m.senderRole).toUpperCase().includes("AGENT")).length,
    })),
  };
}

// ---------------------------------------------------------------------------
// Returns
// ---------------------------------------------------------------------------
export function computeReturnEligibility(order, state, existingReturns, nowMs = Date.now()) {
  const status = String(order.status || "").toUpperCase();
  const base = { orderId: String(order.orderId || order.id), orderStatus: status, windowDays: RETURN_WINDOW_DAYS };
  if (status === "CANCELLED") return { ...base, eligible: false, reason: "ORDER_CANCELLED", message: "This order was cancelled, so there is nothing to return." };
  if (["PENDING", "PROCESSING"].includes(status)) {
    return { ...base, eligible: false, reason: "NOT_SHIPPED_YET", message: "The order has not shipped yet. A cancellation request is the right path, not a return.", suggestedTool: "requestOrderCancellation" };
  }
  if (status === "SHIPPED") {
    return { ...base, eligible: false, reason: "NOT_DELIVERED_YET", message: "The order is still in transit. Returns can be opened after delivery." };
  }
  if (status !== "DELIVERED") {
    return { ...base, eligible: false, reason: "UNKNOWN_STATUS", message: `Order status "${status}" is not eligible for a return request.` };
  }
  const delivered = deliveredAtOf(order);
  const basisIso = delivered.at || order.updatedAt || order.date || null;
  const windowEnds = basisIso ? Date.parse(basisIso) + RETURN_WINDOW_DAYS * 86400000 : null;
  if (windowEnds && nowMs > windowEnds) {
    return {
      ...base,
      eligible: false,
      reason: "RETURN_WINDOW_EXPIRED",
      windowEndedAt: new Date(windowEnds).toISOString(),
      windowBasis: delivered.basis,
      message: "The 30-day return window has passed. A human team member can review exceptions.",
      suggestedTool: "requestHumanHandoff",
    };
  }
  const active = (existingReturns || []).filter(
    (r) => String(r.orderId) === base.orderId && !["REJECTED", "CANCELLED"].includes(String(r.status).toUpperCase())
  );
  const alreadyQty = new Map();
  for (const r of active) {
    for (const it of r.items || []) {
      alreadyQty.set(String(it.productId), (alreadyQty.get(String(it.productId)) || 0) + Number(it.quantity || 0));
    }
  }
  const eligibleItems = [];
  const ineligibleItems = [];
  for (const it of projectOrderItems(order)) {
    const prod = findProduct(state, it.productId);
    if (prod && prod.returnEligible === false) {
      ineligibleItems.push({ ...it, reason: "FINAL_SALE_ITEM" });
      continue;
    }
    const remaining = it.quantity - (alreadyQty.get(it.productId) || 0);
    if (remaining <= 0) {
      ineligibleItems.push({ ...it, reason: "ALREADY_IN_ACTIVE_RETURN" });
    } else {
      eligibleItems.push({ ...it, maxReturnQuantity: remaining });
    }
  }
  return {
    ...base,
    eligible: eligibleItems.length > 0,
    reason: eligibleItems.length > 0 ? "ELIGIBLE" : "NO_ELIGIBLE_ITEMS",
    windowEndsAt: windowEnds ? new Date(windowEnds).toISOString() : null,
    windowBasis: delivered.basis,
    eligibleItems,
    ineligibleItems,
    existingReturnIds: active.map((r) => r.returnId),
    policy: "30-day returns for unworn items with tags/packaging. Approval and any refund are decided by staff after inspection.",
  };
}

export async function toolCheckReturnEligibility({ orderId }, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  const order = await findOrderForCaller(ctx.state, ctx.db, ctx.caller, orderId);
  if (!order) {
    await auditDenied(ctx, orderId);
    return { found: false, message: "No such order on this customer's account." };
  }
  ctx.session.selectedOrderId = String(order.orderId || order.id);
  const returns = await loadAllReturns(ctx);
  return { found: true, checkedAt: nowIso(), ...computeReturnEligibility(order, ctx.state, returns) };
}

export async function toolPrepareReturnRequest(args, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  const { orderId, items = [], reason = "", resolutionType = "REFUND", notes = "", evidenceDescription = "" } = args;
  const order = await findOrderForCaller(ctx.state, ctx.db, ctx.caller, orderId);
  if (!order) {
    await auditDenied(ctx, orderId);
    return { found: false, message: "No such order on this customer's account." };
  }
  const returns = await loadAllReturns(ctx);
  const elig = computeReturnEligibility(order, ctx.state, returns);
  if (!elig.eligible) return { prepared: false, eligibility: elig };
  const cleanReason = cleanUserText(reason, 300);
  if (cleanReason.length < 4) return { prepared: false, error: "REASON_REQUIRED", message: "Ask the customer for a short reason first." };

  const requested = Array.isArray(items) && items.length ? items : elig.eligibleItems.map((i) => ({ productId: i.productId, quantity: i.maxReturnQuantity }));
  const validated = [];
  let estimated = 0;
  for (const r of requested) {
    const match = elig.eligibleItems.find((e) => e.productId === String(r.productId));
    if (!match) continue;
    const qty = Math.min(match.maxReturnQuantity, Math.max(1, Math.round(Number(r.quantity || 1))));
    validated.push({ productId: match.productId, title: match.title, quantity: qty, unitPrice: match.unitPriceUsd, selectedSize: match.size, selectedColor: match.color });
    estimated += match.unitPriceUsd * qty;
  }
  if (!validated.length) return { prepared: false, error: "NO_VALID_ITEMS", eligibleItems: elig.eligibleItems };
  const resolution = ["REFUND", "EXCHANGE", "STORE_CREDIT"].includes(String(resolutionType).toUpperCase()) ? String(resolutionType).toUpperCase() : "REFUND";
  const estimatedRefundUsd = Number(Math.min(Number(order.total ?? order.totalAmount ?? estimated), estimated).toFixed(2));
  const payload = {
    orderId: elig.orderId,
    items: validated,
    reason: cleanReason,
    resolutionType: resolution,
    notes: cleanUserText(`${notes} ${evidenceDescription ? `Evidence: ${evidenceDescription}` : ""}`, 500),
    estimatedRefundUsd,
  };
  return preparePending(
    ctx,
    "submitConfirmedReturnRequest",
    payload,
    {
      orderId: payload.orderId,
      items: validated.map((v) => `${v.quantity}× ${v.title}${v.selectedSize ? ` (${v.selectedSize}` : ""}${v.selectedColor ? `${v.selectedSize ? "/" : " ("}${v.selectedColor}` : ""}${v.selectedSize || v.selectedColor ? ")" : ""}`),
      reason: payload.reason,
      resolution: payload.resolutionType,
      estimatedRefundUsd,
      honestyNote: "This creates a return REQUEST for staff review. It does not approve or pay a refund.",
      evidenceNote: "Photo upload is not available in chat; staff can request photos on the ticket if needed.",
    }
  );
}

export async function toolSubmitConfirmedReturnRequest({ confirmationToken }, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  requireDb(ctx);
  const consumed = consumePending(ctx, "submitConfirmedReturnRequest", confirmationToken);
  if (!consumed.ok) return consumed.result;
  const p = consumed.payload;
  const order = await findOrderForCaller(ctx.state, ctx.db, ctx.caller, p.orderId);
  if (!order) return { error: "ORDER_NOT_FOUND_OR_NOT_OWNED" };

  const returns = await loadAllReturns(ctx);
  const idempotencyKey = digest({ o: p.orderId, i: p.items, r: p.reason, u: ctx.caller.uid || ctx.caller.email });
  const existing = returns.find((r) => r.aiIdempotencyKey === idempotencyKey);
  if (existing) {
    markPendingConsumed(ctx, consumed.tid);
    return { submitted: true, alreadyExisted: true, returnId: existing.returnId, status: existing.status };
  }
  // Re-verify eligibility at submit time (state may have changed since prepare).
  const elig = computeReturnEligibility(order, ctx.state, returns);
  if (!elig.eligible) return { submitted: false, eligibility: elig };

  const doc = {
    returnId: newId("RMA", 3),
    orderId: p.orderId,
    userUid: String(order.userUid || ctx.caller.uid || ""),
    customerEmail: String(order.email || ctx.caller.email || ""),
    customerName: String(`${order.firstName || ""} ${order.lastName || ""}`.trim() || "Customer"),
    items: p.items,
    reason: p.reason,
    customerNotes: p.notes,
    resolutionType: p.resolutionType,
    requestedRefundAmount: p.estimatedRefundUsd,
    currency: "USD",
    status: "REQUESTED",
    inventoryReconciled: false,
    refundExecuted: false,
    adminNotes: "",
    source: "AI_AGENT",
    aiConversationId: ctx.conversation.conversationId,
    aiIdempotencyKey: idempotencyKey,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  await persistDoc(ctx.db, RETURN_REQUESTS_COLLECTION, { returnId: doc.returnId }, doc);
  ctx.state.returnRequests = [doc, ...returns];
  await recordAuditLog(ctx.state, ctx.db, {
    action: "RETURN_RMA_REQUESTED",
    caller: ctx.caller,
    targetType: "return_request",
    targetId: doc.returnId,
    summary: `RMA ${doc.returnId} submitted via AI agent for order ${doc.orderId} ($${doc.requestedRefundAmount} USD, confirmed by customer).`,
  });
  markPendingConsumed(ctx, consumed.tid);
  pushOutcomeEvent(ctx.conversation, "RMA_CREATED", doc.returnId);
  return {
    submitted: true,
    returnId: doc.returnId,
    status: doc.status,
    refundExecuted: false,
    nextSteps:
      "Staff review the request; the customer can track it under My Returns. No refund has been paid. Do not promise approval or a specific date.",
  };
}

// ---------------------------------------------------------------------------
// Tickets, complaints, cancellation, handoff
// ---------------------------------------------------------------------------
export const TICKET_CATEGORY_RULES = Object.freeze({
  DAMAGED_ITEM: { severity: "HIGH", needsOrder: true },
  WRONG_ITEM: { severity: "HIGH", needsOrder: true },
  MISSING_ITEM: { severity: "HIGH", needsOrder: true },
  DELIVERY_PROBLEM: { severity: "MEDIUM", needsOrder: true },
  MISSING_PARCEL: { severity: "HIGH", needsOrder: true },
  PAYMENT_ISSUE: { severity: "URGENT", needsOrder: false },
  REFUND_STATUS: { severity: "MEDIUM", needsOrder: false },
  ACCOUNT_ACCESS: { severity: "HIGH", needsOrder: false },
  ADDRESS_CHANGE: { severity: "MEDIUM", needsOrder: true },
  WARRANTY_OR_EXCHANGE: { severity: "MEDIUM", needsOrder: false },
  COMPLAINT: { severity: "MEDIUM", needsOrder: false },
  CANCELLATION_REQUEST: { severity: "HIGH", needsOrder: true },
  HUMAN_HANDOFF: { severity: "MEDIUM", needsOrder: false },
  GENERAL: { severity: "LOW", needsOrder: false },
});

async function createTicketRecord(ctx, { category, subject, summary, orderId, evidenceDescription, contactEmail }) {
  requireDb(ctx);
  const rule = TICKET_CATEGORY_RULES[category] || TICKET_CATEGORY_RULES.GENERAL;
  const res = await aiToolCreateSupportTicket(
    {
      subject,
      summary,
      contactEmail,
      severity: rule.severity,
      channelRef: "AI_AGENT",
      orderId,
      consentGranted: true,
      category,
      conversationId: ctx.conversation.conversationId,
      evidenceDescription,
      source: "AI_AGENT",
    },
    ctx.state,
    ctx.db,
    ctx.caller
  );
  pushOutcomeEvent(ctx.conversation, "TICKET_CREATED", res.ticketId);
  return { ...res, category, severity: rule.severity };
}

export async function toolCreateSupportTicket(args, ctx) {
  const { category = "GENERAL", subject = "", summary = "", orderId = "", evidenceDescription = "", contactEmail = "", confirmationToken = "" } = args;
  const cat = String(category).toUpperCase();
  const rule = TICKET_CATEGORY_RULES[cat];
  if (!rule) return { error: "UNKNOWN_CATEGORY", validCategories: Object.keys(TICKET_CATEGORY_RULES) };

  if (confirmationToken) {
    const consumed = consumePending(ctx, "createSupportTicket", confirmationToken);
    if (!consumed.ok) return consumed.result;
    const p = consumed.payload;
    const duplicate = (ctx.state.v3?.supportTickets || []).find(
      (t) => t.aiConversationId === ctx.conversation.conversationId && t.category === p.category && String(t.orderId || "") === String(p.orderId || "") && t.status === "OPEN"
    );
    if (duplicate) {
      markPendingConsumed(ctx, consumed.tid);
      return { created: true, alreadyExisted: true, ticketId: duplicate.ticketId, severity: duplicate.severity, slaDueAt: duplicate.slaDueAt, humanTookOver: false };
    }
    const res = await createTicketRecord(ctx, p);
    markPendingConsumed(ctx, consumed.tid);
    return { created: true, ticketId: res.ticketId, category: res.category, severity: res.severity, slaDueAt: res.slaDueAt, humanTookOver: false, note: "A human specialist will review it. No human has joined this chat." };
  }

  // PREPARE phase
  const cleanSummary = cleanUserText(summary, 1100);
  if (cleanSummary.length < 10) return { error: "SUMMARY_TOO_SHORT", message: "Collect a clear description of the problem first." };
  const email = asSafeEmail(contactEmail) || ctx.caller?.email || "";
  if (!callerCanUseCustomerTools(ctx.caller) && !email) {
    return { error: "CONTACT_EMAIL_REQUIRED", message: "Guest customers must provide a contact email so staff can reply." };
  }
  let verifiedOrderId = "";
  if (orderId) {
    if (!callerCanUseCustomerTools(ctx.caller)) return AUTH_REQUIRED;
    const order = await findOrderForCaller(ctx.state, ctx.db, ctx.caller, orderId);
    if (!order) {
      await auditDenied(ctx, orderId);
      return { error: "ORDER_NOT_FOUND_ON_ACCOUNT" };
    }
    verifiedOrderId = String(order.orderId || order.id);
  } else if (rule.needsOrder) {
    return { error: "ORDER_REQUIRED", message: "This category needs the related order. Ask which order, or use listMyOrders." };
  }
  const payload = {
    category: cat,
    subject: cleanUserText(subject, 100) || cleanSummary.slice(0, 64),
    summary: cleanSummary,
    orderId: verifiedOrderId,
    evidenceDescription: cleanUserText(evidenceDescription, 500),
    contactEmail: email,
  };
  return preparePending(ctx, "createSupportTicket", payload, {
    category: cat,
    priorityAssignedByPolicy: rule.severity,
    orderId: verifiedOrderId || null,
    summary: cleanSummary.slice(0, 220),
    note: "This opens a ticket for a human specialist. Photo upload is not available in chat.",
  });
}

export async function toolUpdatePermittedSupportInformation({ ticketId, additionalInfo }, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  requireDb(ctx);
  const mine = await loadMyTickets(ctx);
  const t = mine.find((x) => x.ticketId === asSafeId(ticketId, 80));
  if (!t) return { error: "TICKET_NOT_FOUND_ON_ACCOUNT" };
  if (["CLOSED", "RESOLVED"].includes(String(t.status).toUpperCase())) return { error: "TICKET_CLOSED", message: "Closed tickets cannot be updated; open a new one." };
  const body = cleanUserText(additionalInfo, 800);
  if (body.length < 3) return { error: "EMPTY_UPDATE" };
  const msg = { messageId: newId("MSG", 2), senderRole: "CUSTOMER", senderName: ctx.caller.email || "Customer", body, via: "AI_AGENT", createdAt: nowIso() };
  const updated = { ...t, messages: [...(t.messages || []), msg], updatedAt: nowIso() };
  await persistDoc(ctx.db, V3_COLLECTIONS.SUPPORT_TICKETS, { ticketId: t.ticketId }, { messages: updated.messages, updatedAt: updated.updatedAt });
  ctx.state.v3.supportTickets = (ctx.state.v3.supportTickets || []).map((x) => (x.ticketId === t.ticketId ? updated : x));
  return { updated: true, ticketId: t.ticketId };
}

export async function toolRequestOrderCancellation({ orderId, reason = "", confirmationToken = "" }, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  if (confirmationToken) {
    const consumed = consumePending(ctx, "requestOrderCancellation", confirmationToken);
    if (!consumed.ok) return consumed.result;
    const p = consumed.payload;
    const order = await findOrderForCaller(ctx.state, ctx.db, ctx.caller, p.orderId);
    if (!order) return { error: "ORDER_NOT_FOUND_OR_NOT_OWNED" };
    const st = String(order.status || "").toUpperCase();
    if (!["PENDING", "PROCESSING"].includes(st)) {
      return { requested: false, error: "NO_LONGER_CANCELLABLE", orderStatus: st };
    }
    const open = (ctx.state.v3?.supportTickets || []).find(
      (t) => t.category === "CANCELLATION_REQUEST" && String(t.orderId) === p.orderId && ["OPEN", "IN_PROGRESS"].includes(String(t.status).toUpperCase())
    );
    if (open) {
      markPendingConsumed(ctx, consumed.tid);
      return { requested: true, alreadyExisted: true, ticketId: open.ticketId };
    }
    const res = await createTicketRecord(ctx, {
      category: "CANCELLATION_REQUEST",
      subject: `Cancellation request for ${p.orderId}`,
      summary: `Customer asked to cancel order ${p.orderId} (status ${st}, payment ${order.paymentStatus || "PENDING"}). Reason: ${p.reason}`,
      orderId: p.orderId,
      evidenceDescription: "",
      contactEmail: ctx.caller.email || "",
    });
    markPendingConsumed(ctx, consumed.tid);
    pushOutcomeEvent(ctx.conversation, "CANCELLATION_REQUESTED", res.ticketId);
    return {
      requested: true,
      ticketId: res.ticketId,
      orderCancelledAutomatically: false,
      note: "A cancellation REQUEST was filed for staff. The order is not cancelled until staff process it; paid orders are refunded by staff, not by this assistant.",
    };
  }

  const order = await findOrderForCaller(ctx.state, ctx.db, ctx.caller, orderId);
  if (!order) {
    await auditDenied(ctx, orderId);
    return { found: false, message: "No such order on this customer's account." };
  }
  const st = String(order.status || "").toUpperCase();
  if (st === "CANCELLED") return { eligible: false, reason: "ALREADY_CANCELLED" };
  if (!["PENDING", "PROCESSING"].includes(st)) {
    return {
      eligible: false,
      reason: st === "SHIPPED" ? "ALREADY_SHIPPED" : "NOT_CANCELLABLE",
      orderStatus: st,
      message: "Only orders that have not shipped can be cancelled. After delivery, a return request is the path.",
    };
  }
  return preparePending(
    ctx,
    "requestOrderCancellation",
    { orderId: String(order.orderId || order.id), reason: cleanUserText(reason, 240) || "Customer requested cancellation" },
    {
      orderId: String(order.orderId || order.id),
      orderStatus: st,
      paymentStatus: order.paymentStatus || "PENDING",
      honestyNote: "This files a cancellation request for staff. It does not cancel the order or refund payment by itself.",
    }
  );
}

export async function toolRequestHumanHandoff({ reason = "", urgency = "NORMAL", contactEmail = "" }, ctx) {
  requireDb(ctx);
  const conv = ctx.conversation;
  if (conv.handoff?.status === "HUMAN_REQUESTED" && conv.handoff.ticketId) {
    return { requested: true, alreadyRequested: true, ticketId: conv.handoff.ticketId, humanHasJoined: false };
  }
  if (conv.handoff?.status === "HUMAN_ACTIVE") {
    return { requested: true, humanHasJoined: true, note: "A human is already handling this conversation." };
  }
  const email = asSafeEmail(contactEmail) || ctx.caller?.email || "";
  if (!callerCanUseCustomerTools(ctx.caller) && !email) {
    return { error: "CONTACT_EMAIL_REQUIRED", message: "Ask the (guest) customer for an email address so a human can reply." };
  }
  const summary = `${cleanUserText(reason, 400) || "Customer asked for a human agent."}\n\n--- Conversation summary (PII masked) ---\n${summarizeConversationForHandoff(conv)}`;
  const urg = String(urgency).toUpperCase() === "HIGH" ? "HIGH" : "MEDIUM";
  const res = await aiToolCreateSupportTicket(
    {
      subject: "Human agent requested via AI chat",
      summary,
      contactEmail: email,
      severity: urg,
      channelRef: "AI_AGENT_HANDOFF",
      consentGranted: true,
      category: "HUMAN_HANDOFF",
      conversationId: conv.conversationId,
      source: "AI_AGENT",
    },
    ctx.state,
    ctx.db,
    ctx.caller
  );
  conv.handoff = { ...conv.handoff, status: "HUMAN_REQUESTED", ticketId: res.ticketId, requestedAt: nowIso() };
  pushOutcomeEvent(conv, "HANDOFF_REQUESTED", res.ticketId);
  return {
    requested: true,
    ticketId: res.ticketId,
    slaDueAt: res.slaDueAt,
    humanHasJoined: false,
    note: "A real ticket with a verified summary now exists. No human has joined yet — say so plainly. Staff replies will appear in this chat.",
  };
}

// ---------------------------------------------------------------------------
// Feedback
// ---------------------------------------------------------------------------
export const FEEDBACK_TYPES = Object.freeze([
  "DELIVERY_EXPERIENCE",
  "PRODUCT_QUALITY",
  "SIZE_FIT",
  "SUPPORT_EXPERIENCE",
  "PURCHASE_EXPERIENCE",
  "NOT_PURCHASED_REASON",
  "PRODUCT_REQUEST",
  "SUGGESTION",
  "COMPLAINT_RESOLUTION",
]);

export async function toolCollectCustomerFeedback(args, ctx) {
  requireDb(ctx);
  const type = String(args.type || "").toUpperCase();
  if (!FEEDBACK_TYPES.includes(type)) return { error: "UNKNOWN_FEEDBACK_TYPE", validTypes: FEEDBACK_TYPES };
  const text = cleanUserText(args.text, 600);
  if (text.length < 2 && !args.rating) return { error: "EMPTY_FEEDBACK" };
  const sentiment = ["POSITIVE", "NEUTRAL", "NEGATIVE", "UNSURE"].includes(String(args.sentiment).toUpperCase()) ? String(args.sentiment).toUpperCase() : "UNSURE";
  let orderId = "";
  if (args.orderId) {
    if (!callerCanUseCustomerTools(ctx.caller)) return AUTH_REQUIRED;
    const order = await findOrderForCaller(ctx.state, ctx.db, ctx.caller, args.orderId);
    if (!order) return { error: "ORDER_NOT_FOUND_ON_ACCOUNT" };
    orderId = String(order.orderId || order.id);
  }
  const rating = Number.isFinite(Number(args.rating)) && Number(args.rating) >= 1 && Number(args.rating) <= 5 ? Math.round(Number(args.rating)) : null;
  const doc = {
    feedbackId: newId("FBK", 3),
    conversationId: ctx.conversation.conversationId,
    userUid: ctx.caller?.uid || "guest",
    type,
    sentiment,
    rating,
    text: maskPii(text),
    tags: (Array.isArray(args.tags) ? args.tags : []).slice(0, 5).map((t) => cleanUserText(t, 24)).filter(Boolean),
    orderId: orderId || null,
    productId: args.productId ? String(args.productId).slice(0, 40) : null,
    status: "NEW",
    isPublicReview: false,
    createdAt: nowIso(),
  };
  await persistDoc(ctx.db, AI_FEEDBACK_COLLECTION, { feedbackId: doc.feedbackId }, doc);
  pushOutcomeEvent(ctx.conversation, "FEEDBACK_RECORDED", doc.feedbackId);
  const next = [];
  if (sentiment === "NEGATIVE") {
    if (type === "SIZE_FIT") next.push("EXCHANGE_OR_RETURN_ELIGIBILITY");
    if (type === "DELIVERY_EXPERIENCE") next.push("SUPPORT_TICKET_DELIVERY_PROBLEM");
    if (type === "PRODUCT_QUALITY") next.push("RETURN_ELIGIBILITY_OR_TICKET_DAMAGED_ITEM");
    next.push("HUMAN_HANDOFF_IF_CUSTOMER_WANTS");
  }
  return {
    recorded: true,
    feedbackId: doc.feedbackId,
    storedAs: "structured internal feedback (NOT a public review)",
    suggestedNextActions: next,
  };
}
