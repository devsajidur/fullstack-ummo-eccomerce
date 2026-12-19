import crypto from "node:crypto";
import { V3_COLLECTIONS } from "../v3DomainModel.js";
import { cleanUserText, maskPii, nowIso } from "./agentUtils.js";

export const AI_CUSTOMER_MEMORY_COLLECTION = "ai_customer_memory";
export const MAX_STORED_TURNS = 60;
export const HISTORY_TURNS_FOR_MODEL = 10;

export const PREFERENCE_KEYS = Object.freeze({
  preferredColors: { type: "list", max: 6 },
  shoeSize: { type: "text", max: 12 },
  clothingSize: { type: "text", max: 12 },
  typicalBudgetUsd: { type: "number", min: 1, max: 100000 },
  stylePreferences: { type: "list", max: 6 },
  preferredLanguage: { type: "enum", values: ["en", "bn", "banglish"] },
});

export function createConversationId() {
  return `CONV-${Date.now()}-${crypto.randomBytes(8).toString("hex")}`;
}

export function createEmptyConversation({ conversationId, caller, channel = "WEB", locale = "en", retentionDays = 180 }) {
  const now = nowIso();
  return {
    conversationId,
    userUid: caller?.uid || "guest",
    channel,
    locale,
    messages: [],
    session: {
      turnCount: 0,
      selectedProductId: null,
      selectedOrderId: null,
      lastShownProductIds: [],
      lastShownOrderIds: [],
      prepared: {},
      consumedTokens: [],
      lastClientResults: [],
      proactiveShown: 0,
    },
    handoff: { status: "AI_ACTIVE", ticketId: null, requestedAt: null, claimedBy: null, claimedAt: null },
    staffMessages: [],
    outcome: { events: [] },
    csat: null,
    metrics: {
      aiTurns: 0,
      fallbackTurns: 0,
      totalCostUsd: 0,
      totalTokens: 0,
      toolCalls: 0,
      toolFailures: 0,
      unsupportedPriceFlags: 0,
      unsupportedActionFlags: 0,
    },
    tokenEstimate: 0,
    hasUnanswered: false,
    createdAt: now,
    updatedAt: now,
    expiresAt: new Date(Date.now() + retentionDays * 86400000).toISOString(),
  };
}

/**
 * Loads a conversation with identity enforcement:
 *  - Conversation owned by an authenticated uid is only visible to that uid.
 *  - Guest conversations are bearer-capability (unguessable 64-bit+ id); an authenticated
 *    caller opening a guest conversation claims it.
 *  Otherwise a fresh conversation is created — never leaking another identity's thread.
 */
export async function loadOrCreateConversation({ db, state, conversationId, caller, channel, locale, retentionDays, newConversationId = "" }) {
  const wanted = String(conversationId || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
  if (wanted) {
    let existing = (state?.v3?.aiConversations || []).find((c) => c.conversationId === wanted);
    if (!existing && db) {
      try {
        existing = await db.collection(V3_COLLECTIONS.AI_CONVERSATIONS).findOne({ conversationId: wanted });
      } catch {
        existing = null;
      }
    }
    if (existing) {
      const ownerUid = String(existing.userUid || "guest");
      const callerUid = String(caller?.uid || "");
      const mine = ownerUid === "guest" ? true : callerUid && callerUid === ownerUid;
      if (mine) {
        const conv = hydrateConversation(existing);
        if (ownerUid === "guest" && callerUid) {
          conv.userUid = callerUid; // claim
          conv.claimedFromGuestAt = nowIso();
        }
        return { conversation: conv, isNew: false };
      }
    }
  }
  return {
    conversation: createEmptyConversation({
      conversationId: newConversationId || createConversationId(),
      caller,
      channel,
      locale,
      retentionDays,
    }),
    isNew: true,
  };
}

export function hydrateConversation(doc) {
  const base = createEmptyConversation({
    conversationId: doc.conversationId,
    caller: { uid: doc.userUid === "guest" ? "" : doc.userUid },
  });
  const conv = { ...base, ...doc };
  conv.session = { ...base.session, ...(doc.session || {}) };
  conv.handoff = { ...base.handoff, ...(doc.handoff || {}) };
  conv.metrics = { ...base.metrics, ...(doc.metrics || {}) };
  conv.outcome = { events: [], ...(doc.outcome || {}) };
  conv.staffMessages = Array.isArray(doc.staffMessages) ? doc.staffMessages : [];
  conv.messages = Array.isArray(doc.messages) ? doc.messages : [];
  return conv;
}

/** Builds the model-visible Responses API input: bounded, text-only, oldest-first. */
export function buildModelHistory(conversation) {
  const turns = (conversation.messages || [])
    .filter((m) => m.userMessage || m.assistantReply)
    .slice(-HISTORY_TURNS_FOR_MODEL);
  const items = [];
  for (const t of turns) {
    if (t.userMessage) items.push({ role: "user", content: cleanUserText(t.userMessage, 700) });
    if (t.assistantReply && t.mode !== "HUMAN_HANDLING") {
      items.push({ role: "assistant", content: String(t.assistantReply).slice(0, 900) });
    }
  }
  for (const s of (conversation.staffMessages || []).slice(-3)) {
    items.push({
      role: "user",
      content: `[Note from a human UOMO team member to the customer: ${String(s.body).slice(0, 500)}]`,
    });
  }
  return items;
}

export function summarizeConversationForHandoff(conversation, maxTurns = 8) {
  const turns = (conversation.messages || []).slice(-maxTurns);
  const lines = turns.map(
    (t, i) =>
      `${i + 1}. Customer: ${maskPii(t.userMessage || "")} | AI: ${maskPii(
        String(t.assistantReply || "").slice(0, 220)
      )}`
  );
  const facts = [];
  if (conversation.session?.selectedProductId) facts.push(`product=${conversation.session.selectedProductId}`);
  if (conversation.session?.selectedOrderId) facts.push(`order=${conversation.session.selectedOrderId}`);
  return `${facts.length ? `Context: ${facts.join(", ")}\n` : ""}${lines.join("\n")}`.slice(0, 1800);
}

export function pushOutcomeEvent(conversation, type, ref = null) {
  conversation.outcome.events = [
    ...(conversation.outcome.events || []),
    { type, ref, at: nowIso() },
  ].slice(-30);
}

/**
 * Derives a transparent outcome label from recorded events — never from API success alone.
 */
export function deriveConversationOutcome(conv) {
  const types = (conv.outcome?.events || []).map((e) => e.type);
  if (conv.csat?.rating >= 4) return "RESOLVED_CONFIRMED_BY_CUSTOMER";
  if (conv.csat?.rating && conv.csat.rating <= 2) return "CUSTOMER_DISSATISFIED";
  if (conv.handoff?.status === "HUMAN_ACTIVE") return "HUMAN_HANDLING";
  if (conv.handoff?.status === "HUMAN_REQUESTED" || types.includes("HANDOFF_REQUESTED")) return "ESCALATED_PENDING_HUMAN";
  if (types.some((t) => ["RMA_CREATED", "TICKET_CREATED", "CANCELLATION_REQUESTED", "WAITLIST_CREATED"].includes(t))) {
    return "ACTION_COMPLETED_AWAITING_CONFIRMATION";
  }
  if (types.includes("CART_ADD_PROPOSED")) return "ASSISTED_CART";
  if ((conv.metrics?.fallbackTurns || 0) > 0 && (conv.metrics?.aiTurns || 0) === 0) return "FALLBACK_ONLY_UNRESOLVED";
  if (conv.hasUnanswered) return "UNRESOLVED";
  return "ANSWERED_NO_CONFIRMATION";
}

// ---------------------------------------------------------------------------
// Customer preference memory — consent-gated, customer-controllable.
// ---------------------------------------------------------------------------
export function validatePreferenceValue(key, value) {
  const spec = PREFERENCE_KEYS[key];
  if (!spec) return { ok: false, error: `Unsupported preference key "${key}".` };
  if (spec.type === "list") {
    const arr = (Array.isArray(value) ? value : String(value || "").split(","))
      .map((v) => cleanUserText(v, 32))
      .filter(Boolean)
      .slice(0, spec.max);
    return arr.length ? { ok: true, value: arr } : { ok: false, error: "Empty list." };
  }
  if (spec.type === "text") {
    const v = cleanUserText(value, spec.max);
    return v ? { ok: true, value: v } : { ok: false, error: "Empty value." };
  }
  if (spec.type === "number") {
    const n = Number(value);
    if (!Number.isFinite(n) || n < spec.min || n > spec.max) return { ok: false, error: "Number out of range." };
    return { ok: true, value: Math.round(n * 100) / 100 };
  }
  if (spec.type === "enum") {
    const v = String(value || "").toLowerCase();
    return spec.values.includes(v) ? { ok: true, value: v } : { ok: false, error: "Unsupported value." };
  }
  return { ok: false, error: "Unsupported type." };
}

export async function loadCustomerMemory(db, uid) {
  if (!db || !uid) return null;
  try {
    return await db.collection(AI_CUSTOMER_MEMORY_COLLECTION).findOne({ uid: String(uid) });
  } catch {
    return null;
  }
}

export async function saveCustomerPreference(db, { uid, key, value, conversationId, retentionDays = 180 }) {
  const check = validatePreferenceValue(key, value);
  if (!check.ok) {
    const err = new Error(check.error);
    err.statusCode = 400;
    throw err;
  }
  const existing = (await loadCustomerMemory(db, uid)) || { uid: String(uid), preferences: {}, createdAt: nowIso() };
  const now = nowIso();
  const doc = {
    ...existing,
    uid: String(uid),
    consent: { preferenceMemory: true, grantedAt: existing.consent?.grantedAt || now, source: "ai_chat_explicit" },
    preferences: {
      ...(existing.preferences || {}),
      [key]: {
        value: check.value,
        savedAt: now,
        source: "CUSTOMER_STATED",
        conversationId,
        expiresAt: new Date(Date.now() + retentionDays * 86400000).toISOString(),
      },
    },
    updatedAt: now,
  };
  delete doc._id;
  await db.collection(AI_CUSTOMER_MEMORY_COLLECTION).updateOne({ uid: String(uid) }, { $set: doc }, { upsert: true });
  return doc;
}

export function activePreferences(memoryDoc, nowMs = Date.now()) {
  if (!memoryDoc?.consent?.preferenceMemory) return {};
  const out = {};
  for (const [k, v] of Object.entries(memoryDoc.preferences || {})) {
    if (v?.expiresAt && Date.parse(v.expiresAt) < nowMs) continue;
    out[k] = v.value;
  }
  return out;
}

export async function deleteCustomerMemory(db, uid) {
  if (!db || !uid) return { deleted: false };
  await db.collection(AI_CUSTOMER_MEMORY_COLLECTION).updateOne(
    { uid: String(uid) },
    { $set: { uid: String(uid), preferences: {}, consent: { preferenceMemory: false, withdrawnAt: nowIso() }, updatedAt: nowIso() } },
    { upsert: true }
  );
  return { deleted: true };
}

/** Right-to-delete: removes the customer's AI conversations (messages) while keeping anonymized aggregate counters. */
export async function deleteCustomerConversations(db, state, uid) {
  if (!uid) return { deletedConversations: 0 };
  const col = db?.collection(V3_COLLECTIONS.AI_CONVERSATIONS);
  let count = 0;
  const mine = (state?.v3?.aiConversations || []).filter((c) => String(c.userUid) === String(uid));
  for (const c of mine) {
    const scrubbed = {
      conversationId: c.conversationId,
      userUid: "deleted",
      messages: [],
      staffMessages: [],
      session: {},
      deletedAt: nowIso(),
      metrics: c.metrics || {},
    };
    if (col) await col.updateOne({ conversationId: c.conversationId }, { $set: scrubbed }, { upsert: true });
    count += 1;
  }
  if (state?.v3) {
    state.v3.aiConversations = (state.v3.aiConversations || []).filter((c) => String(c.userUid) !== String(uid));
  }
  return { deletedConversations: count };
}

export async function persistConversation(db, state, conversation) {
  conversation.updatedAt = nowIso();
  conversation.messages = conversation.messages.slice(-MAX_STORED_TURNS);
  conversation.tokenEstimate = Number(conversation.metrics?.totalTokens || 0);
  if (!state.v3) state.v3 = {};
  const list = state.v3.aiConversations || [];
  state.v3.aiConversations = [conversation, ...list.filter((c) => c.conversationId !== conversation.conversationId)].slice(0, 300);
  if (db) {
    const doc = { ...conversation };
    delete doc._id;
    await db
      .collection(V3_COLLECTIONS.AI_CONVERSATIONS)
      .updateOne({ conversationId: conversation.conversationId }, { $set: doc }, { upsert: true });
  }
}
