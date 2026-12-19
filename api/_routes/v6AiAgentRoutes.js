import { commitDurableMongoWrite, getFullState, saveCloudMirrorState } from "../db.js";
import {
  asSafeId,
  parseJsonBody,
  requireAdminPermission,
  requireSuperOwner,
  resolveCaller,
  sendJson,
} from "../security.js";
import { V3_COLLECTIONS, recordAuditLog } from "../_services/v3DomainModel.js";
import { acquireProviderRuntime, loadProviderUsageSummary } from "../_services/integrationCredentialsService.js";
import { loadAgentConfig, saveAgentConfig } from "../_services/aiAgent/agentConfig.js";
import {
  deleteCustomerConversations,
  deleteCustomerMemory,
  deriveConversationOutcome,
  hydrateConversation,
  loadOrCreateConversation,
  persistConversation,
} from "../_services/aiAgent/memoryService.js";
import { recordClientActionResult, runAgentTurn } from "../_services/aiAgent/orchestrator.js";
import { describeToolsForAdmin } from "../_services/aiAgent/toolRegistry.js";
import {
  AI_FOLLOWUPS_COLLECTION,
  applyMarketingOptOut,
  deliverDueFollowUps,
  exportCustomerAiData,
} from "../_services/aiAgent/engagementTools.js";
import { AI_FEEDBACK_COLLECTION } from "../_services/aiAgent/customerTools.js";
import { listImplementedAgentProviders } from "../_services/aiAgent/providerAdapter.js";
import { maskPii, newId, nowIso } from "../_services/aiAgent/agentUtils.js";
import { resolveVerifiedCustomerCaller } from "../_services/aiAgent/customerIdentity.js";
import { handleMetaWebhook, getChannelStatusSummary, issueChannelLinkCode } from "../_services/aiAgent/channelAdapters.js";

const chatBuckets = new Map();
const dailyTurns = new Map();

export function resetAiAgentRateLimitsForTest() {
  chatBuckets.clear();
  dailyTurns.clear();
}

function rateLimitOk(key, perMinute = 20, nowMs = Date.now()) {
  const rec = chatBuckets.get(key);
  if (!rec || nowMs - rec.startedAt > 60000) {
    chatBuckets.set(key, { count: 1, startedAt: nowMs });
    return true;
  }
  if (rec.count >= perMinute) return false;
  rec.count += 1;
  return true;
}

function dailyCapOk(key, cap, nowMs = Date.now()) {
  const day = new Date(nowMs).toISOString().slice(0, 10);
  const rec = dailyTurns.get(key);
  if (!rec || rec.day !== day) {
    dailyTurns.set(key, { day, count: 1 });
    return true;
  }
  if (rec.count >= cap) return false;
  rec.count += 1;
  return true;
}

async function customerCaller(req, state) {
  return resolveVerifiedCustomerCaller(req, state, resolveCaller(req, state));
}

function clientIp(req) {
  return (
    String(req.headers?.["x-forwarded-for"] || req.headers?.["x-real-ip"] || "local")
      .split(",")[0]
      .trim() || "local"
  );
}

async function readBody(req, res) {
  const { sanitized, hadOperator } = await parseJsonBody(req);
  if (hadOperator) {
    sendJson(req, res, 400, { error: "Disallowed query operators in payload." });
    return null;
  }
  return sanitized;
}

async function loadConversationsForAdmin(state, db) {
  let docs = [];
  if (db) {
    try {
      docs = await db.collection(V3_COLLECTIONS.AI_CONVERSATIONS).find({}).toArray();
    } catch {
      docs = [];
    }
  }
  if (!docs.length) docs = state.v3?.aiConversations || [];
  return docs
    .filter((c) => c.userUid !== "deleted")
    .sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0))
    .slice(0, 500);
}

function conversationListItem(c) {
  const turns = c.messages || [];
  const last = turns[turns.length - 1] || {};
  return {
    conversationId: c.conversationId,
    channel: c.channel || "WEB",
    customer: c.userUid === "guest" ? "Guest" : `Customer ${String(c.userUid).slice(0, 8)}…`,
    locale: c.locale,
    turns: turns.length,
    lastCustomerMessage: maskPii(String(last.userMessage || "")).slice(0, 120),
    lastMode: last.mode || null,
    handoff: c.handoff?.status || "AI_ACTIVE",
    outcome: c.outcome?.label || deriveConversationOutcome(hydrateConversation(c)),
    csat: c.csat?.rating || null,
    costUsd: Number(c.metrics?.totalCostUsd || 0),
    flags: (c.metrics?.unsupportedPriceFlags || 0) + (c.metrics?.unsupportedActionFlags || 0),
    updatedAt: c.updatedAt,
  };
}

function buildOverviewMetrics(convs) {
  const m = {
    conversations: convs.length,
    aiTurns: 0,
    fallbackTurns: 0,
    humanHandledTurns: 0,
    totalCostUsd: 0,
    toolCalls: 0,
    toolFailures: 0,
    unsupportedPriceFlags: 0,
    unsupportedActionFlags: 0,
    escalated: 0,
    humanActive: 0,
    csatCount: 0,
    csatSum: 0,
    cartAssists: 0,
    rmaCreated: 0,
    ticketsCreated: 0,
    feedbackRecorded: 0,
    latencySum: 0,
    latencyCount: 0,
    sentenceSum: 0,
    sentenceTurns: 0,
    longReplies: 0,
    cardsShown: 0,
    outcomes: {},
  };
  for (const c of convs) {
    const mm = c.metrics || {};
    m.aiTurns += mm.aiTurns || 0;
    m.fallbackTurns += mm.fallbackTurns || 0;
    m.totalCostUsd += mm.totalCostUsd || 0;
    m.toolCalls += mm.toolCalls || 0;
    m.toolFailures += mm.toolFailures || 0;
    m.unsupportedPriceFlags += mm.unsupportedPriceFlags || 0;
    m.unsupportedActionFlags += mm.unsupportedActionFlags || 0;
    if (c.csat?.rating) { m.csatCount += 1; m.csatSum += c.csat.rating; }
    if (["HUMAN_REQUESTED", "HUMAN_ACTIVE"].includes(c.handoff?.status)) m.escalated += 1;
    if (c.handoff?.status === "HUMAN_ACTIVE") m.humanActive += 1;
    const label = c.outcome?.label || "UNKNOWN";
    m.outcomes[label] = (m.outcomes[label] || 0) + 1;
    for (const e of c.outcome?.events || []) {
      if (e.type === "CART_ADD_PROPOSED") m.cartAssists += 1;
      if (e.type === "RMA_CREATED") m.rmaCreated += 1;
      if (e.type === "TICKET_CREATED") m.ticketsCreated += 1;
      if (e.type === "FEEDBACK_RECORDED") m.feedbackRecorded += 1;
    }
    for (const t of c.messages || []) {
      if (t.mode === "HUMAN_HANDLING") m.humanHandledTurns += 1;
      if (t.aiGenerated) {
        m.latencySum += t.latencyMs || 0;
        m.latencyCount += 1;
        m.sentenceSum += t.quality?.sentences || 0;
        m.sentenceTurns += 1;
        if ((t.quality?.sentences || 0) > 5) m.longReplies += 1;
        m.cardsShown += (t.productIds || []).length;
      }
    }
  }
  return {
    conversations: m.conversations,
    aiTurns: m.aiTurns,
    fallbackTurns: m.fallbackTurns,
    humanHandledTurns: m.humanHandledTurns,
    escalatedConversations: m.escalated,
    humanActiveConversations: m.humanActive,
    escalationRatePct: m.conversations ? Number(((m.escalated / m.conversations) * 100).toFixed(1)) : 0,
    avgCostPerConversationUsd: m.conversations ? Number((m.totalCostUsd / m.conversations).toFixed(6)) : 0,
    totalCostUsd: Number(m.totalCostUsd.toFixed(6)),
    toolCalls: m.toolCalls,
    toolFailureRatePct: m.toolCalls ? Number(((m.toolFailures / m.toolCalls) * 100).toFixed(1)) : 0,
    avgAiLatencyMs: m.latencyCount ? Math.round(m.latencySum / m.latencyCount) : null,
    avgReplySentences: m.sentenceTurns ? Number((m.sentenceSum / m.sentenceTurns).toFixed(2)) : null,
    longReplies: m.longReplies,
    avgCardsPerAiTurn: m.sentenceTurns ? Number((m.cardsShown / m.sentenceTurns).toFixed(2)) : null,
    unsupportedPriceFlags: m.unsupportedPriceFlags,
    unsupportedActionFlags: m.unsupportedActionFlags,
    customerSatisfaction: m.csatCount ? { average: Number((m.csatSum / m.csatCount).toFixed(2)), responses: m.csatCount } : { average: null, responses: 0 },
    assistedCartAdds: m.cartAssists,
    rmaRequestsCreated: m.rmaCreated,
    ticketsCreated: m.ticketsCreated,
    feedbackRecorded: m.feedbackRecorded,
    outcomes: m.outcomes,
    notes: [
      "Outcomes are derived from recorded events and customer ratings — an API success is never counted as a resolved customer problem.",
      "assistedPurchaseConversion is NOT measured here: orders are not yet attributed to AI conversations.",
    ],
  };
}

async function mutateConversation({ id, state, mutator }) {
  const stateDoc = (state.v3?.aiConversations || []).find((c) => c.conversationId === id);
  let doc = stateDoc;
  await commitDurableMongoWrite(async (db) => {
    if (!doc) doc = await db.collection(V3_COLLECTIONS.AI_CONVERSATIONS).findOne({ conversationId: id });
    if (!doc) return;
    const conv = hydrateConversation(doc);
    await mutator(conv, db);
    await persistConversation(db, state, conv);
    doc = conv;
  });
  return doc || null;
}

export async function handleV6AiAgentRoutes({ req, res, method, path, urlObj }) {
  // ---------------------------------------------------------------------------
  // CUSTOMER CHAT
  // ---------------------------------------------------------------------------
  if (path === "/ai/chat") {
    if (method !== "POST") { sendJson(req, res, 405, { error: "Method not allowed" }); return true; }
    const body = await readBody(req, res);
    if (!body) return true;
    const ip = clientIp(req);
    if (!rateLimitOk(`ip:${ip}`, 20) || (body.conversationId && !rateLimitOk(`conv:${asSafeId(body.conversationId, 80)}`, 12))) {
      sendJson(req, res, 429, { error: "You're sending messages quickly — please wait a moment and try again." });
      return true;
    }
    const { state } = await getFullState();
    const caller = await customerCaller(req, state);
    const cap = caller.isAuthenticated ? Number(process.env.AI_AUTH_DAILY_TURNS || 300) : Number(process.env.AI_GUEST_DAILY_TURNS || 80);
    if (!dailyCapOk(caller.isAuthenticated ? `u:${caller.uid || caller.email}` : `ip:${ip}`, cap)) {
      sendJson(req, res, 429, { error: "Daily assistant message limit reached. A human agent can still help you via the Contact page." });
      return true;
    }

    let payload;
    try {
      await commitDurableMongoWrite(async (db) => {
        payload = await runAgentTurn({
          message: body.message || "",
          conversationId: body.conversationId || "",
          localeHint: body.locale || "",
          clientContext: body.clientContext || { productId: body.contextProductId },
          state,
          db,
          caller,
        });
      });
      await saveCloudMirrorState(state);
    } catch (err) {
      if (err?.code === "DB_UNAVAILABLE") {
        // Durable storage is down: NO AI, NO writes. Honest limited lookup only.
        payload = await runAgentTurn({
          message: body.message || "",
          conversationId: body.conversationId || "",
          localeHint: body.locale || "",
          clientContext: body.clientContext || {},
          state,
          db: null,
          caller,
        });
      } else {
        throw err;
      }
    }
    sendJson(req, res, 200, { status: "ok", ...payload });
    return true;
  }

  if (path === "/ai/chat/client-result") {
    if (method !== "POST") { sendJson(req, res, 405, { error: "Method not allowed" }); return true; }
    const body = await readBody(req, res);
    if (!body) return true;
    const { state } = await getFullState();
    const caller = await customerCaller(req, state);
    let out = { recorded: false };
    await commitDurableMongoWrite(async (db) => {
      out = await recordClientActionResult({ conversationId: body.conversationId, caller, results: body.results, state, db });
    });
    sendJson(req, res, 200, { status: "ok", ...out });
    return true;
  }

  if (path === "/ai/chat/sync") {
    if (method !== "POST") { sendJson(req, res, 405, { error: "Method not allowed" }); return true; }
    const body = await readBody(req, res);
    if (!body) return true;
    if (!rateLimitOk(`sync:${clientIp(req)}`, 40)) { sendJson(req, res, 429, { error: "Too many sync requests." }); return true; }
    const { state } = await getFullState();
    const caller = await customerCaller(req, state);
    let result = { handoff: { status: "AI_ACTIVE" }, staffMessages: [], followUps: [] };
    await commitDurableMongoWrite(async (db) => {
      const config = await loadAgentConfig(db);
      const { conversation, isNew } = await loadOrCreateConversation({ db, state, conversationId: body.conversationId, caller, channel: "WEB", locale: "en", retentionDays: config.memory.retentionDays });
      const after = Number(body.afterStaffIndex || 0);
      const followUps = await deliverDueFollowUps({ state, db, caller, config, clientContext: body.clientContext || {}, conversation: isNew ? null : conversation });
      if (followUps.length && !isNew) await persistConversation(db, state, conversation);
      result = {
        conversationId: isNew ? null : conversation.conversationId,
        handoff: { status: conversation.handoff.status, ticketId: conversation.handoff.ticketId, humanHasJoined: conversation.handoff.status === "HUMAN_ACTIVE" },
        staffMessages: (conversation.staffMessages || []).slice(after).map((m) => ({ body: m.body, at: m.at, from: "UOMO team (human)" })),
        staffMessageCount: (conversation.staffMessages || []).length,
        followUps,
        proactive: { enabled: config.proactive.enabled && !config.safety.pauseAllAiReplies, maxPerSession: config.proactive.maxPerSession, cooldownMinutes: config.proactive.cooldownMinutes, triggers: config.proactive.triggers, suppressOnCheckout: true },
      };
    });
    sendJson(req, res, 200, { status: "ok", ...result });
    return true;
  }

  if (path === "/ai/chat/rate") {
    if (method !== "POST") { sendJson(req, res, 405, { error: "Method not allowed" }); return true; }
    const body = await readBody(req, res);
    if (!body) return true;
    const rating = Math.round(Number(body.rating));
    if (!Number.isFinite(rating) || rating < 1 || rating > 5) { sendJson(req, res, 400, { error: "Rating must be 1–5." }); return true; }
    const { state } = await getFullState();
    const caller = await customerCaller(req, state);
    let saved = false;
    await commitDurableMongoWrite(async (db) => {
      const { conversation, isNew } = await loadOrCreateConversation({ db, state, conversationId: body.conversationId, caller, channel: "WEB", locale: "en", retentionDays: 180 });
      if (isNew) return;
      conversation.csat = { rating, comment: maskPii(String(body.comment || "")).slice(0, 300), at: nowIso() };
      conversation.outcome.label = deriveConversationOutcome(conversation);
      await persistConversation(db, state, conversation);
      saved = true;
    });
    await saveCloudMirrorState(state);
    sendJson(req, res, saved ? 200 : 404, saved ? { status: "ok" } : { error: "Conversation not found." });
    return true;
  }

  // ---------------------------------------------------------------------------
  // CUSTOMER DATA CONTROLS (memory export / delete / opt-out)
  // ---------------------------------------------------------------------------
  if (path === "/ai/memory") {
    const { state } = await getFullState();
    const caller = await customerCaller(req, state);
    if (!caller.isAuthenticated || !caller.uid || caller.isDemoAdmin) { sendJson(req, res, 401, { error: "Sign in required." }); return true; }
    if (method === "GET") {
      let data;
      await commitDurableMongoWrite(async (db) => { data = await exportCustomerAiData(db, state, caller.uid); });
      sendJson(req, res, 200, { status: "ok", ...data });
      return true;
    }
    if (method === "DELETE") {
      const everything = urlObj.searchParams.get("conversations") === "1";
      let result = {};
      await commitDurableMongoWrite(async (db) => {
        await deleteCustomerMemory(db, caller.uid);
        if (everything) result = await deleteCustomerConversations(db, state, caller.uid);
      });
      await saveCloudMirrorState(state);
      sendJson(req, res, 200, { status: "ok", memoryDeleted: true, ...result });
      return true;
    }
    sendJson(req, res, 405, { error: "Method not allowed" });
    return true;
  }

  if (path === "/ai/channel-link/code") {
    if (method !== "POST") { sendJson(req, res, 405, { error: "Method not allowed" }); return true; }
    const { state } = await getFullState();
    const caller = await customerCaller(req, state);
    if (!caller.isAuthenticated || !caller.uid || caller.isDemoAdmin) { sendJson(req, res, 401, { error: "Sign in required." }); return true; }
    let issued;
    await commitDurableMongoWrite(async (db) => { issued = await issueChannelLinkCode(db, caller); });
    sendJson(req, res, 200, { status: "ok", ...issued, instruction: "Send 'LINK <code>' to the UOMO chat on Messenger/WhatsApp to securely connect your account." });
    return true;
  }

  if (path === "/ai/followups/opt-out") {
    if (method !== "POST") { sendJson(req, res, 405, { error: "Method not allowed" }); return true; }
    const { state } = await getFullState();
    const caller = await customerCaller(req, state);
    if (!caller.isAuthenticated || !caller.uid || caller.isDemoAdmin) { sendJson(req, res, 401, { error: "Sign in required." }); return true; }
    let r = {};
    await commitDurableMongoWrite(async (db) => {
      r = await applyMarketingOptOut({ state, db, caller });
    });
    await saveCloudMirrorState(state);
    sendJson(req, res, 200, { status: "ok", marketingOptedOut: true, ...r });
    return true;
  }

  // ---------------------------------------------------------------------------
  // CHANNEL WEBHOOKS (Meta: Messenger / Instagram / WhatsApp) — framework; not "connected" until verified
  // ---------------------------------------------------------------------------
  if (path === "/webhooks/meta") {
    return handleMetaWebhook({ req, res, method, urlObj });
  }

  // ---------------------------------------------------------------------------
  // ADMIN AI COMMAND CENTER
  // ---------------------------------------------------------------------------
  if (!path.startsWith("/admin/ai-agent")) return false;
  const { state } = await getFullState();
  const caller = resolveCaller(req, state);

  if (path === "/admin/ai-agent/overview") {
    if (!requireAdminPermission(req, res, caller, "marketing.view")) return true;
    let payload;
    await commitDurableMongoWrite(async (db) => {
      const convs = await loadConversationsForAdmin(state, db);
      const config = await loadAgentConfig(db);
      const rt = await acquireProviderRuntime({ db });
      const usage = await loadProviderUsageSummary(db, "openai");
      payload = {
        runtime: {
          liveAiActive: Boolean(rt.ok),
          gateReason: rt.ok ? null : rt.reason,
          providerId: rt.providerId || null,
          paidAiDefaultDisabled: !rt.ok && rt.reason === "PAID_AI_DISABLED_BY_DEFAULT",
          usage,
          implementedProviders: listImplementedAgentProviders(),
        },
        config: { revision: config.configRevision, followUpsEnabled: config.followUps.enabled, proactiveEnabled: config.proactive.enabled, paused: config.safety.pauseAllAiReplies },
        metrics: buildOverviewMetrics(convs),
        channels: getChannelStatusSummary(),
      };
    });
    sendJson(req, res, 200, { status: "ok", ...payload });
    return true;
  }

  if (path === "/admin/ai-agent/config") {
    if (method === "GET") {
      if (!requireAdminPermission(req, res, caller, "marketing.view")) return true;
      let cfg;
      await commitDurableMongoWrite(async (db) => { cfg = await loadAgentConfig(db); });
      sendJson(req, res, 200, { status: "ok", config: cfg, tools: describeToolsForAdmin(cfg) });
      return true;
    }
    if (method === "PUT" || method === "PATCH") {
      if (!requireSuperOwner(req, res, caller)) return true;
      const body = await readBody(req, res);
      if (!body) return true;
      let saved;
      await commitDurableMongoWrite(async (db) => {
        saved = await saveAgentConfig(db, body.config || body, caller, body.expectedRevision);
        await recordAuditLog(state, db, { action: "AI_AGENT_CONFIG_UPDATED", caller, targetType: "ai_agent_config", targetId: "agent_config", summary: `AI agent configuration updated to revision ${saved.configRevision}.` });
      });
      await saveCloudMirrorState(state);
      sendJson(req, res, 200, { status: "ok", config: saved });
      return true;
    }
    sendJson(req, res, 405, { error: "Method not allowed" });
    return true;
  }

  if (path === "/admin/ai-agent/conversations" && method === "GET") {
    if (!requireAdminPermission(req, res, caller, "customers.view")) return true;
    let list = [];
    await commitDurableMongoWrite(async (db) => { list = await loadConversationsForAdmin(state, db); });
    const q = String(urlObj.searchParams.get("q") || "").toLowerCase().slice(0, 80);
    const handoff = String(urlObj.searchParams.get("handoff") || "");
    const outcome = String(urlObj.searchParams.get("outcome") || "");
    const items = list
      .map(conversationListItem)
      .filter((c) => (!handoff || c.handoff === handoff) && (!outcome || c.outcome === outcome) && (!q || `${c.lastCustomerMessage} ${c.conversationId}`.toLowerCase().includes(q)));
    sendJson(req, res, 200, { status: "ok", total: items.length, conversations: items.slice(0, 100) });
    return true;
  }

  if (path.startsWith("/admin/ai-agent/conversations/")) {
    const parts = path.split("/").filter(Boolean); // admin, ai-agent, conversations, :id, [:action]
    const id = asSafeId(parts[3], 80);
    const action = parts[4] || "";
    if (method === "GET" && !action) {
      if (!requireAdminPermission(req, res, caller, "customers.view")) return true;
      let doc = (state.v3?.aiConversations || []).find((c) => c.conversationId === id);
      await commitDurableMongoWrite(async (db) => {
        if (!doc) doc = await db.collection(V3_COLLECTIONS.AI_CONVERSATIONS).findOne({ conversationId: id });
      });
      if (!doc) { sendJson(req, res, 404, { error: "Conversation not found." }); return true; }
      sendJson(req, res, 200, {
        status: "ok",
        conversation: {
          ...conversationListItem(doc),
          handoffDetail: doc.handoff,
          staffMessages: doc.staffMessages || [],
          outcomeEvents: doc.outcome?.events || [],
          metrics: doc.metrics,
          csat: doc.csat,
          transcript: (doc.messages || []).map((t) => ({
            at: t.timestamp,
            mode: t.mode,
            aiGenerated: Boolean(t.aiGenerated),
            customer: t.userMessage,
            assistant: t.assistantReply,
            toolCalls: t.toolCalls || [],
            clientActions: t.clientActions || [],
            clientResults: t.clientResults || [],
            flags: t.quality?.flags || [],
            latencyMs: t.latencyMs,
            model: t.providerTelemetry?.model || null,
            costUsd: t.providerTelemetry?.costUsd || 0,
          })),
        },
      });
      return true;
    }
    if (method === "POST" && ["takeover", "reply", "release", "pause", "resume", "mark-resolved"].includes(action)) {
      if (!requireAdminPermission(req, res, caller, "customers.update")) return true;
      const body = (await readBody(req, res)) || {};
      let updated = null;
      updated = await mutateConversation({
        id,
        state,
        mutator: async (conv, db) => {
          if (action === "takeover") {
            conv.handoff = { ...conv.handoff, status: "HUMAN_ACTIVE", claimedBy: caller.email || "staff", claimedAt: nowIso() };
          } else if (action === "reply") {
            const text = String(body.message || "").replace(/[<>]/g, "").trim().slice(0, 1200);
            if (!text) return;
            if (conv.handoff.status !== "HUMAN_ACTIVE") conv.handoff = { ...conv.handoff, status: "HUMAN_ACTIVE", claimedBy: caller.email || "staff", claimedAt: nowIso() };
            conv.staffMessages = [...(conv.staffMessages || []), { messageId: newId("STF", 2), body: text, staffEmail: caller.email || "staff", at: nowIso() }];
          } else if (action === "release") {
            conv.handoff = { ...conv.handoff, status: "AI_ACTIVE", releasedAt: nowIso(), claimedBy: null };
          } else if (action === "pause") {
            conv.handoff = { ...conv.handoff, status: "PAUSED", pausedAt: nowIso() };
          } else if (action === "resume") {
            conv.handoff = { ...conv.handoff, status: "AI_ACTIVE" };
          } else if (action === "mark-resolved") {
            conv.outcome = { ...conv.outcome, events: [...(conv.outcome.events || []), { type: "STAFF_MARKED_RESOLVED", at: nowIso(), ref: caller.email || "staff" }], label: "RESOLVED_BY_STAFF" };
          }
          await recordAuditLog(state, db, { action: `AI_AGENT_CONVERSATION_${action.toUpperCase().replace("-", "_")}`, caller, targetType: "ai_conversation", targetId: conv.conversationId, summary: `Staff ${action} on AI conversation.` });
        },
      });
      if (!updated) { sendJson(req, res, 404, { error: "Conversation not found." }); return true; }
      await saveCloudMirrorState(state);
      sendJson(req, res, 200, { status: "ok", handoff: updated.handoff });
      return true;
    }
    sendJson(req, res, 405, { error: "Method not allowed" });
    return true;
  }

  if (path === "/admin/ai-agent/feedback" && method === "GET") {
    if (!requireAdminPermission(req, res, caller, "customers.view")) return true;
    let items = [];
    await commitDurableMongoWrite(async (db) => {
      try { items = await db.collection(AI_FEEDBACK_COLLECTION).find({}).toArray(); } catch { items = []; }
    });
    items.sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));
    sendJson(req, res, 200, { status: "ok", total: items.length, feedback: items.slice(0, 200).map((f) => ({ ...f, _id: undefined })) });
    return true;
  }

  if (path === "/admin/ai-agent/followups" && method === "GET") {
    if (!requireAdminPermission(req, res, caller, "marketing.view")) return true;
    let items = [];
    await commitDurableMongoWrite(async (db) => {
      try { items = await db.collection(AI_FOLLOWUPS_COLLECTION).find({}).toArray(); } catch { items = []; }
    });
    items.sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0));
    sendJson(req, res, 200, { status: "ok", total: items.length, followUps: items.slice(0, 200).map((f) => ({ followUpId: f.followUpId, kind: f.kind, status: f.status, dueAt: f.dueAt, suppressedReason: f.suppressedReason || null, channel: f.channel, customer: `${String(f.userUid).slice(0, 8)}…` })) });
    return true;
  }

  sendJson(req, res, 404, { error: `AI agent endpoint not found: ${path}` });
  return true;
}
