import { V3_COLLECTIONS } from "../v3DomainModel.js";
import { FOLLOW_UP_KINDS } from "./agentConfig.js";
import { consumePending, markPendingConsumed, preparePending, requireCustomer } from "./customerTools.js";
import { findProduct } from "./catalogTools.js";
import {
  AI_CUSTOMER_MEMORY_COLLECTION,
  activePreferences,
  deleteCustomerMemory,
  loadCustomerMemory,
  pushOutcomeEvent,
  saveCustomerPreference,
  validatePreferenceValue,
} from "./memoryService.js";
import { newId, nowIso, persistDoc } from "./agentUtils.js";

export const AI_FOLLOWUPS_COLLECTION = "ai_followups";
const OPEN_COMPLAINT_CATEGORIES = new Set(["DAMAGED_ITEM", "WRONG_ITEM", "MISSING_ITEM", "DELIVERY_PROBLEM", "MISSING_PARCEL", "PAYMENT_ISSUE", "COMPLAINT", "REFUND_STATUS"]);

function stripId(doc) {
  const d = { ...doc };
  delete d._id;
  return d;
}

function userDocOf(ctx) {
  return (
    (ctx.state.users || []).find((u) => String(u.uid) === String(ctx.caller.uid)) || {
      uid: ctx.caller.uid,
      email: ctx.caller.email || "",
      role: "CUSTOMER",
    }
  );
}

async function patchUserEngagement(ctx, patch) {
  const existing = userDocOf(ctx);
  const next = {
    ...existing,
    aiEngagement: { ...(existing.aiEngagement || {}), ...patch, updatedAt: nowIso() },
    updatedAt: nowIso(),
  };
  await persistDoc(ctx.db, "users", { uid: String(ctx.caller.uid) }, stripId(next));
  ctx.state.users = [next, ...(ctx.state.users || []).filter((u) => String(u.uid) !== String(ctx.caller.uid))];
  return next;
}

async function loadFollowUps(db, _state, uid) {
  if (!db) return [];
  try {
    const docs = await db.collection(AI_FOLLOWUPS_COLLECTION).find({ userUid: String(uid) }).toArray();
    return Array.isArray(docs) ? docs : [];
  } catch {
    return [];
  }
}

function hasOpenComplaint(state, caller) {
  return (state.v3?.supportTickets || []).some(
    (t) =>
      (String(t.userUid) === String(caller.uid) || (caller.email && String(t.contactEmail || "").toLowerCase() === String(caller.email).toLowerCase())) &&
      OPEN_COMPLAINT_CATEGORIES.has(String(t.category || "")) &&
      ["OPEN", "IN_PROGRESS"].includes(String(t.status || "").toUpperCase())
  );
}

// ---------------------------------------------------------------------------
// Preferences (consent-gated customer memory)
// ---------------------------------------------------------------------------
export async function toolSavePreferenceWithConsent({ key, value, confirmationToken = "" }, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  if (!ctx.config.memory.preferenceMemoryEnabled) return { saved: false, reason: "PREFERENCE_MEMORY_DISABLED_BY_OWNER" };
  if (!ctx.db) return { error: "PERSISTENCE_UNAVAILABLE" };
  if (!confirmationToken) {
    const check = validatePreferenceValue(key, value);
    if (!check.ok) return { saved: false, error: check.error };
    return preparePending(ctx, "savePreferenceWithConsent", { key, value: check.value }, {
      remember: { [key]: check.value },
      note: "Saved only for personalizing future chats; the customer can view or delete it any time.",
    });
  }
  const consumed = consumePending(ctx, "savePreferenceWithConsent", confirmationToken);
  if (!consumed.ok) return consumed.result;
  try {
    await saveCustomerPreference(ctx.db, {
      uid: ctx.caller.uid,
      key: consumed.payload.key,
      value: consumed.payload.value,
      conversationId: ctx.conversation.conversationId,
      retentionDays: ctx.config.memory.retentionDays,
    });
  } catch (err) {
    return { saved: false, error: String(err?.message || "invalid").slice(0, 120) };
  }
  markPendingConsumed(ctx, consumed.tid);
  return { saved: true, key: consumed.payload.key, note: "The customer can view or delete remembered preferences any time (Account → AI memory)." };
}

export async function toolGetMyRememberedPreferences(_args, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  const mem = await loadCustomerMemory(ctx.db, ctx.caller.uid);
  return { preferences: activePreferences(mem), consentGiven: Boolean(mem?.consent?.preferenceMemory) };
}

// ---------------------------------------------------------------------------
// Communication preferences
// ---------------------------------------------------------------------------
export function toolGetCommunicationPreferences(_args, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  const u = userDocOf(ctx);
  return {
    marketingFollowUps: !u.aiEngagement?.marketingOptOut && Boolean(u.aiEngagement?.marketingOptIn),
    marketingOptedOut: Boolean(u.aiEngagement?.marketingOptOut),
    proactiveSuggestionsMuted: Boolean(u.aiEngagement?.proactiveMuted),
    orderUpdatesEmail: u.notificationPreferences?.orderUpdatesEmail ?? true,
    restockAlertsInApp: u.notificationPreferences?.restockAlertsInApp ?? true,
  };
}

export async function applyMarketingOptOut(ctx) {
  const uid = ctx.caller.uid;
  await patchUserEngagement(ctx, { marketingOptOut: true, marketingOptIn: false, optOutAt: nowIso() });
  const followUps = await loadFollowUps(ctx.db, ctx.state, uid);
  let cancelled = 0;
  for (const f of followUps) {
    if (f.status === "SCHEDULED" && FOLLOW_UP_KINDS[f.kind]?.marketing) {
      await persistDoc(ctx.db, AI_FOLLOWUPS_COLLECTION, { followUpId: f.followUpId }, { status: "CANCELLED", suppressedReason: "CUSTOMER_OPTED_OUT", updatedAt: nowIso() });
      cancelled += 1;
    }
  }
  for (const c of ctx.state.v3?.consentRecords || []) {
    if (String(c.userUid) === String(uid) && String(c.purpose || "").startsWith("AI_FOLLOWUP") && !c.withdrawnAt) {
      c.withdrawnAt = nowIso();
      await persistDoc(ctx.db, V3_COLLECTIONS.CONSENT_RECORDS, { consentId: c.consentId }, stripId(c));
    }
  }
  return { cancelledFollowUps: cancelled };
}

export async function toolUpdateCommunicationPreferences(args, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  if (!ctx.db) return { error: "PERSISTENCE_UNAVAILABLE" };
  const changes = {};
  if (args.marketingFollowUps === false) {
    const r = await applyMarketingOptOut(ctx);
    changes.marketingFollowUps = false;
    changes.cancelledScheduledFollowUps = r.cancelledFollowUps;
  } else if (args.marketingFollowUps === true) {
    if (!args.confirmationToken) {
      return preparePending(ctx, "updateCommunicationPreferences", { marketingFollowUps: true }, {
        change: "Allow occasional, relevant in-app follow-ups (e.g. a cart reminder you ask for).",
        note: "You can stop them any time by saying so.",
      });
    }
    const consumed = consumePending(ctx, "updateCommunicationPreferences", args.confirmationToken);
    if (!consumed.ok) return consumed.result;
    await patchUserEngagement(ctx, { marketingOptIn: true, marketingOptOut: false, optInAt: nowIso() });
    markPendingConsumed(ctx, consumed.tid);
    changes.marketingFollowUps = true;
  }
  if (typeof args.proactiveSuggestions === "boolean") {
    await patchUserEngagement(ctx, { proactiveMuted: !args.proactiveSuggestions });
    changes.proactiveSuggestions = args.proactiveSuggestions;
  }
  if (Object.keys(changes).length === 0) return { updated: false, message: "No recognized preference change." };
  pushOutcomeEvent(ctx.conversation, "COMM_PREFS_UPDATED", null);
  return { updated: true, changes };
}

// ---------------------------------------------------------------------------
// Follow-ups (consent-aware, capped, in-app only)
// ---------------------------------------------------------------------------
export async function toolSchedulePermittedFollowUp(args, ctx) {
  const denied = requireCustomer(ctx);
  if (denied) return denied;
  if (!ctx.config.followUps.enabled) return { scheduled: false, reason: "FOLLOW_UPS_DISABLED_BY_OWNER" };
  if (!ctx.db) return { error: "PERSISTENCE_UNAVAILABLE" };
  const kind = String(args.kind || "").toUpperCase();
  const spec = FOLLOW_UP_KINDS[kind];
  if (!spec) return { error: "UNKNOWN_KIND", validKinds: Object.keys(FOLLOW_UP_KINDS) };
  const u = userDocOf(ctx);

  if (spec.marketing) {
    if (u.aiEngagement?.marketingOptOut) return { scheduled: false, reason: "CUSTOMER_OPTED_OUT_OF_MARKETING" };
    if (hasOpenComplaint(ctx.state, ctx.caller)) return { scheduled: false, reason: "UNRESOLVED_COMPLAINT_SALES_MESSAGES_PAUSED" };
    const existing = await loadFollowUps(ctx.db, ctx.state, ctx.caller.uid);
    const weekAgo = Date.now() - 7 * 86400000;
    const recent = existing.filter(
      (f) => FOLLOW_UP_KINDS[f.kind]?.marketing && ["SCHEDULED", "DELIVERED"].includes(f.status) && Date.parse(f.createdAt || 0) > weekAgo
    );
    if (recent.length >= ctx.config.followUps.maxMarketingPer7Days) {
      return { scheduled: false, reason: "FREQUENCY_CAP_REACHED" };
    }
  }

  let productId = "";
  let priceAtSchedule = null;
  if (args.productId) {
    const p = findProduct(ctx.state, args.productId);
    if (!p) return { error: "PRODUCT_NOT_FOUND" };
    productId = String(p.id);
    priceAtSchedule = Number(p.effectivePrice);
  }
  if ((kind === "CART_REMINDER" || kind === "WISHLIST_PRICE_DROP") && !productId) {
    return { error: "PRODUCT_REQUIRED" };
  }
  const delay = Math.min(7 * 1440, Math.max(kind === "CART_REMINDER" ? ctx.config.followUps.cartReminderDelayMinutes : 15, Math.round(Number(args.delayMinutes) || ctx.config.followUps.cartReminderDelayMinutes)));

  if (!args.confirmationToken) {
    return preparePending(ctx, "schedulePermittedFollowUp", { kind, productId, orderId: String(args.orderId || ""), ticketId: String(args.ticketId || ""), delayMinutes: delay, priceAtSchedule }, {
      kind,
      when: `in about ${delay} minutes`,
      where: "as one in-app message in this chat (no email/SMS/WhatsApp)",
      note: "At most one, only if still relevant, and you can opt out any time.",
    });
  }
  const consumed = consumePending(ctx, "schedulePermittedFollowUp", args.confirmationToken);
  if (!consumed.ok) return consumed.result;
  const p = consumed.payload;
  const existing = await loadFollowUps(ctx.db, ctx.state, ctx.caller.uid);
  const dup = existing.find((f) => f.status === "SCHEDULED" && f.kind === p.kind && f.payload?.productId === p.productId && f.payload?.orderId === p.orderId);
  if (dup) {
    markPendingConsumed(ctx, consumed.tid);
    return { scheduled: true, alreadyExisted: true, followUpId: dup.followUpId, dueAt: dup.dueAt };
  }
  const consentId = newId("CNS-AIF", 3);
  const consent = {
    consentId,
    subjectHash: String(ctx.caller.uid),
    userUid: ctx.caller.uid,
    purpose: `AI_FOLLOWUP_${p.kind}`,
    channels: ["IN_APP"],
    granted: true,
    consentVersion: "ai-followup-v1",
    consentText: "Customer explicitly asked, in chat, for one in-app follow-up message of this kind.",
    source: "ai_chat_explicit",
    grantedAt: nowIso(),
    withdrawnAt: null,
  };
  await persistDoc(ctx.db, V3_COLLECTIONS.CONSENT_RECORDS, { consentId }, consent);
  ctx.state.v3.consentRecords = [consent, ...(ctx.state.v3.consentRecords || [])];
  const doc = {
    followUpId: newId("FUP", 3),
    userUid: String(ctx.caller.uid),
    conversationId: ctx.conversation.conversationId,
    kind: p.kind,
    status: "SCHEDULED",
    channel: "IN_APP",
    dueAt: new Date(Date.now() + p.delayMinutes * 60000).toISOString(),
    payload: { productId: p.productId, orderId: p.orderId, ticketId: p.ticketId, priceAtSchedule: p.priceAtSchedule },
    consentId,
    locale: ctx.conversation.locale,
    createdAt: nowIso(),
  };
  await persistDoc(ctx.db, AI_FOLLOWUPS_COLLECTION, { followUpId: doc.followUpId }, doc);
  markPendingConsumed(ctx, consumed.tid);
  pushOutcomeEvent(ctx.conversation, "FOLLOWUP_SCHEDULED", doc.followUpId);
  return { scheduled: true, followUpId: doc.followUpId, dueAt: doc.dueAt, channel: "IN_APP", note: "Automated message — it will be labelled as automated, never presented as a human." };
}

function followUpText(f, ctx, product) {
  const bn = f.locale === "bn";
  const title = product?.title || "";
  switch (f.kind) {
    case "CART_REMINDER":
      return bn
        ? `স্বয়ংক্রিয় রিমাইন্ডার: আপনার ব্যাগে "${title}" রয়ে গেছে। সাহায্য লাগলে এখানে লিখুন।`
        : `Automated reminder you asked for: "${title}" is still in your bag. I'm here if you need help deciding.`;
    case "WISHLIST_PRICE_DROP":
      return bn
        ? `স্বয়ংক্রিয় বার্তা: "${title}"-এর দাম এখন $${Number(product?.effectivePrice).toFixed(2)}।`
        : `Automated alert you asked for: "${title}" is now $${Number(product?.effectivePrice).toFixed(2)}.`;
    case "POST_DELIVERY_CHECK":
      return bn
        ? "স্বয়ংক্রিয় বার্তা: আপনার অর্ডারটি ডেলিভারড দেখাচ্ছে। পণ্যটি কেমন লাগল?"
        : "Automated check-in: your order shows as delivered. How did it go?";
    default:
      return bn ? "স্বয়ংক্রিয় ফলো-আপ: আপনার সাপোর্ট কেসের বিষয়ে কিছু আপডেট দরকার?" : "Automated follow-up on your support case — do you still need help?";
  }
}

/**
 * Called when the customer opens the widget. Re-validates EVERY condition at send time
 * (opt-out, complaint, frequency cap, cart state, price change, ticket status).
 */
export async function deliverDueFollowUps({ state, db, caller, config, clientContext = {}, conversation = null, nowMs = Date.now() }) {
  if (!db || !caller?.isAuthenticated || !caller.uid) return [];
  const all = await loadFollowUps(db, state, caller.uid);
  const due = all.filter((f) => f.status === "SCHEDULED" && Date.parse(f.dueAt) <= nowMs);
  if (due.length === 0) return [];
  const user = (state.users || []).find((u) => String(u.uid) === String(caller.uid)) || {};
  const delivered = [];
  const weekAgo = nowMs - 7 * 86400000;
  let marketingDeliveredRecently = all.filter((f) => FOLLOW_UP_KINDS[f.kind]?.marketing && f.status === "DELIVERED" && Date.parse(f.deliveredAt || 0) > weekAgo).length;

  const suppress = async (f, reason) =>
    persistDoc(db, AI_FOLLOWUPS_COLLECTION, { followUpId: f.followUpId }, { status: "SUPPRESSED", suppressedReason: reason, updatedAt: nowIso() });

  for (const f of due) {
    const marketing = Boolean(FOLLOW_UP_KINDS[f.kind]?.marketing);
    if (!config?.followUps?.enabled) { await suppress(f, "FOLLOW_UPS_DISABLED"); continue; }
    if (marketing && user.aiEngagement?.marketingOptOut) { await suppress(f, "CUSTOMER_OPTED_OUT"); continue; }
    if (marketing && hasOpenComplaint(state, caller)) { await suppress(f, "UNRESOLVED_COMPLAINT"); continue; }
    if (marketing && marketingDeliveredRecently >= (config.followUps.maxMarketingPer7Days || 1)) { await suppress(f, "FREQUENCY_CAP"); continue; }
    const product = f.payload?.productId ? findProduct(state, f.payload.productId) : null;
    if (f.kind === "CART_REMINDER") {
      const inCart = (clientContext.cartLines || []).some((l) => String(l.productId) === String(f.payload.productId));
      if (!inCart || !product || Number(product.stock ?? 20) <= 0) { await suppress(f, "CART_CHANGED_OR_UNAVAILABLE"); continue; }
    } else if (f.kind === "WISHLIST_PRICE_DROP") {
      if (!product || !(Number(product.effectivePrice) < Number(f.payload.priceAtSchedule))) { await suppress(f, "NO_PRICE_DROP"); continue; }
    } else if (f.kind === "POST_DELIVERY_CHECK") {
      const order = (state.orders || []).find((o) => String(o.orderId || o.id) === String(f.payload.orderId));
      if (!order || String(order.status).toUpperCase() !== "DELIVERED") { await suppress(f, "ORDER_NOT_DELIVERED"); continue; }
    } else if (f.kind === "SUPPORT_CASE_CHECK") {
      const t = (state.v3?.supportTickets || []).find((x) => x.ticketId === f.payload.ticketId);
      if (!t || !["OPEN", "IN_PROGRESS"].includes(String(t.status).toUpperCase())) { await suppress(f, "TICKET_NOT_OPEN"); continue; }
    }
    const text = followUpText(f, { caller }, product);
    await persistDoc(db, AI_FOLLOWUPS_COLLECTION, { followUpId: f.followUpId }, { status: "DELIVERED", deliveredAt: nowIso(nowMs), renderedText: text, updatedAt: nowIso() });
    if (marketing) marketingDeliveredRecently += 1;
    delivered.push({ followUpId: f.followUpId, kind: f.kind, automated: true, text, productId: f.payload?.productId || null, conversationId: f.conversationId });
    if (conversation && conversation.conversationId === f.conversationId) {
      conversation.messages.push({ kind: "FOLLOW_UP", automated: true, userMessage: "", assistantReply: text, mode: "AUTOMATED_FOLLOW_UP", timestamp: nowIso(nowMs), toolCalls: [] });
    }
  }
  return delivered;
}

export async function exportCustomerAiData(db, state, uid) {
  const mem = await loadCustomerMemory(db, uid);
  const convs = (state.v3?.aiConversations || []).filter((c) => String(c.userUid) === String(uid));
  const fups = await loadFollowUps(db, state, uid);
  return {
    memory: mem ? { preferences: activePreferences(mem), consent: mem.consent || null } : null,
    conversations: convs.map((c) => ({ conversationId: c.conversationId, createdAt: c.createdAt, turns: (c.messages || []).map((m) => ({ at: m.timestamp, customer: m.userMessage, assistant: m.assistantReply })) })),
    followUps: fups.map((f) => ({ followUpId: f.followUpId, kind: f.kind, status: f.status, dueAt: f.dueAt })),
  };
}

export { AI_CUSTOMER_MEMORY_COLLECTION, deleteCustomerMemory };
