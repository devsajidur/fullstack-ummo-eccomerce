import {
  commitDurableMongoWrite,
  getFullState,
  saveCloudMirrorState,
} from "../db.js";
import {
  asSafeId,
  parseJsonBody,
  requireAdminPermission,
  requireSuperOwner,
  resolveCaller,
  sendJson,
} from "../security.js";
import {
  aiToolCreateSupportTicket,
  ensureKnowledgeBaseHydrated,
  generateGroundedProductContentDraft,
  handleAiShoppingChat,
  runAiEvaluationSuite,
  upsertAdminKnowledgeDocument,
} from "../_services/ragAndAiToolsService.js";
import {
  appendSupportTicketReplyOrStatus,
  buildEnterpriseAnalyticsAndFinOpsReport,
  recordFirstPartyAnalyticsSignal,
} from "../_services/analyticsFinOpsAndCrmService.js";
import { recordAuditLog } from "../_services/v3DomainModel.js";
import { sanitizeWaitlistForClient } from "../_services/waitlistAndNotificationService.js";

const aiChatRateBuckets = new Map();
const AI_CHAT_MAX_PER_MIN = 20;

function checkAiChatRateLimit(key, nowMs = Date.now()) {
  const safe = String(key || "anon").slice(0, 120);
  const rec = aiChatRateBuckets.get(safe);
  if (!rec || nowMs - rec.startedAt > 60 * 1000) {
    aiChatRateBuckets.set(safe, { count: 1, startedAt: nowMs });
    return true;
  }
  if (rec.count >= AI_CHAT_MAX_PER_MIN) return false;
  rec.count += 1;
  return true;
}

function requireScopedAdmin(req, res, caller, permission) {
  return requireAdminPermission(req, res, caller, permission);
}

export async function handleV3AiSupportAndAnalyticsRoutes({
  req,
  res,
  method,
  path,
}) {
  // --------------------------------------------------------------------------
  // GATE 28 & 29 — BILINGUAL AI SHOPPING ASSISTANT
  // --------------------------------------------------------------------------
  if (path === "/ai/chat") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body, hadOperator } = await parseJsonBody(req);
    if (hadOperator) {
      sendJson(req, res, 400, { error: "Disallowed query operators in payload." });
      return true;
    }

    const clientIp =
      String(req.headers?.["x-forwarded-for"] || req.headers?.["x-real-ip"] || "local")
        .split(",")[0]
        .trim() || "local";
    if (!checkAiChatRateLimit(clientIp)) {
      sendJson(req, res, 429, {
        error: "Rate limit exceeded for AI assistant. Please wait a moment and try again.",
      });
      return true;
    }

    const { state } = await getFullState();
    const caller = resolveCaller(req, state);

    // Chat reads live state and persists audit/conversation transcript if DB is reachable
    let responsePayload;
    try {
      await commitDurableMongoWrite(async (db) => {
        responsePayload = await handleAiShoppingChat({
          message: body.message || "",
          conversationId: body.conversationId || "",
          localeHint: body.locale || "",
          contextProductId: body.contextProductId || "",
          state,
          db,
          caller,
        });
      });
      await saveCloudMirrorState(state);
    } catch (err) {
      if (err?.code === "DB_UNAVAILABLE") {
        responsePayload = await handleAiShoppingChat({
          message: body.message || "",
          conversationId: body.conversationId || "",
          localeHint: body.locale || "",
          contextProductId: body.contextProductId || "",
          state,
          db: null,
          caller,
        });
      } else {
        throw err;
      }
    }

    sendJson(req, res, 200, { status: "ok", ...responsePayload });
    return true;
  }

  // --------------------------------------------------------------------------
  // GATE 31 — UNIFIED SUPPORT TICKETS, RMA & CUSTOMER PRIVACY CONTROLS
  // --------------------------------------------------------------------------
  if (path === "/support/tickets") {
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);

    if (method === "GET") {
      if (!caller.isAuthenticated) {
        sendJson(req, res, 401, { error: "Sign in required to view support tickets." });
        return true;
      }
      const allTickets = state.v3?.supportTickets || [];
      if (caller.isAdmin && !caller.isDemoAdmin) {
        if (!requireScopedAdmin(req, res, caller, "customers.view")) return true;
        sendJson(req, res, 200, { status: "ok", tickets: allTickets });
        return true;
      }
      const myTickets = allTickets.filter(
        (t) =>
          String(t.userUid) === String(caller.uid) ||
          (caller.email &&
            String(t.contactEmail || "").toLowerCase() === String(caller.email).toLowerCase())
      );
      sendJson(req, res, 200, { status: "ok", tickets: myTickets });
      return true;
    }

    if (method === "POST") {
      const { sanitized: body, hadOperator } = await parseJsonBody(req);
      if (hadOperator) {
        sendJson(req, res, 400, { error: "Invalid ticket payload." });
        return true;
      }
      let created;
      await commitDurableMongoWrite(async (db) => {
        created = await aiToolCreateSupportTicket(
          {
            subject: body.subject || "",
            summary: body.summary || body.message || "",
            contactEmail: body.contactEmail || body.email || "",
            severity: body.severity || "MEDIUM",
            channelRef: body.channelRef || "CUSTOMER_PORTAL",
            orderId: body.orderId || "",
            consentGranted: body.consentGranted === true,
          },
          state,
          db,
          caller
        );
      });
      await saveCloudMirrorState(state);
      sendJson(req, res, 201, { status: "ok", ...created });
      return true;
    }

    if (method === "PATCH") {
      const { sanitized: body, hadOperator } = await parseJsonBody(req);
      if (hadOperator) {
        sendJson(req, res, 400, { error: "Invalid ticket update payload." });
        return true;
      }
      if (caller.isAdmin && !caller.isSuperOwner) {
        if (!requireScopedAdmin(req, res, caller, "customers.update")) return true;
      }
      const ticketId = asSafeId(body.ticketId, 64);
      if (!ticketId) {
        sendJson(req, res, 400, { error: "Valid ticketId is required." });
        return true;
      }
      let updated;
      await commitDurableMongoWrite(async (db) => {
        updated = await appendSupportTicketReplyOrStatus({
          ticketId,
          replyMessage: body.replyMessage || "",
          nextStatus: body.status || "",
          assignee: body.assignee || "",
          state,
          db,
          caller,
        });
      });
      await saveCloudMirrorState(state);
      sendJson(req, res, 200, { status: "ok", ticket: updated });
      return true;
    }

    sendJson(req, res, 405, { error: "Method not allowed" });
    return true;
  }

  if (path === "/privacy/my-data") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!caller.isAuthenticated || !caller.uid) {
      sendJson(req, res, 401, { error: "Sign in required to access your personal data export." });
      return true;
    }

    const myProfile = (state.users || []).find((u) => String(u.uid) === String(caller.uid)) || null;
    const myAddresses = state.addresses?.[caller.uid] || [];
    const myOrders = (state.orders || []).filter(
      (o) => String(o.userUid || o.id) === String(caller.uid)
    );
    const myWaitlists = (state.v3?.waitlistRequests || [])
      .filter((w) => String(w.userUid) === String(caller.uid))
      .map(sanitizeWaitlistForClient);
    const myTickets = (state.v3?.supportTickets || []).filter(
      (t) => String(t.userUid) === String(caller.uid)
    );

    sendJson(req, res, 200, {
      status: "ok",
      exportedAt: new Date().toISOString(),
      profile: myProfile,
      addresses: myAddresses,
      orders: myOrders,
      waitlists: myWaitlists,
      supportTickets: myTickets,
    });
    return true;
  }

  // --------------------------------------------------------------------------
  // GATE 33 — FIRST-PARTY PRIVACY-SAFE ANALYTICS SIGNAL
  // --------------------------------------------------------------------------
  if (path === "/analytics/signal") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body, hadOperator } = await parseJsonBody(req);
    if (hadOperator) {
      sendJson(req, res, 400, { error: "Invalid signal payload." });
      return true;
    }
    const { state } = await getFullState();
    const ua = req.headers?.["user-agent"] || "";

    let resSig;
    try {
      await commitDurableMongoWrite(async (db) => {
        resSig = await recordFirstPartyAnalyticsSignal({
          body,
          userAgent: ua,
          state,
          db,
        });
      });
      await saveCloudMirrorState(state);
    } catch {
      resSig = await recordFirstPartyAnalyticsSignal({
        body,
        userAgent: ua,
        state,
        db: null,
      });
    }

    sendJson(req, res, 200, { status: "ok", ...resSig });
    return true;
  }

  // --------------------------------------------------------------------------
  // GATE 30 & 33 — OWNER ADMIN AI CONTROL CENTER & ANALYTICS / FINOPS
  // --------------------------------------------------------------------------
  if (path === "/admin/ai-center") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireScopedAdmin(req, res, caller, "marketing.view")) return true;

    const docs = ensureKnowledgeBaseHydrated(state);
    sendJson(req, res, 200, {
      status: "ok",
      knowledgeDocuments: docs,
      conversations: (state.v3?.aiConversations || []).slice(0, 50),
      commerceEvents: (state.v3?.commerceEvents || []).slice(0, 80),
      auditLogs: (state.v3?.auditLogs || []).slice(0, 80),
      aiSettings: state.v3?.aiSettings || {},
    });
    return true;
  }

  if (path === "/admin/ai-center/knowledge") {
    if (method !== "POST" && method !== "PUT") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body, hadOperator } = await parseJsonBody(req);
    if (hadOperator) {
      sendJson(req, res, 400, { error: "Invalid knowledge payload." });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireScopedAdmin(req, res, caller, "marketing.update")) return true;

    let savedDoc;
    await commitDurableMongoWrite(async (db) => {
      savedDoc = await upsertAdminKnowledgeDocument({ body, state, db, caller });
    });
    await saveCloudMirrorState(state);

    sendJson(req, res, 200, { status: "ok", document: savedDoc });
    return true;
  }

  if (path === "/admin/ai-center/evaluate") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireScopedAdmin(req, res, caller, "analytics.view")) return true;

    const report = await runAiEvaluationSuite(state);
    sendJson(req, res, 200, { status: "ok", evaluation: report });
    return true;
  }

  if (path === "/admin/ai-center/content-draft") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body } = await parseJsonBody(req);
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireScopedAdmin(req, res, caller, "marketing.update")) return true;

    const draft = generateGroundedProductContentDraft(
      { productId: asSafeId(body.productId, 64) },
      state
    );
    sendJson(req, res, 200, { status: "ok", ...draft });
    return true;
  }

  if (path === "/admin/ai-center/settings") {
    if (method !== "POST" && method !== "PATCH") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body, hadOperator } = await parseJsonBody(req);
    if (hadOperator) {
      sendJson(req, res, 400, { error: "Invalid settings payload." });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireSuperOwner(req, res, caller)) return true;

    const prev = state.v3?.aiSettings || {};
    const nextSettings = {
      ...prev,
      ...(typeof body.simulateAiOutage === "boolean"
        ? { simulateAiOutage: body.simulateAiOutage }
        : {}),
      ...(typeof body.providerEnabled === "boolean"
        ? { providerEnabled: body.providerEnabled }
        : {}),
      ...(typeof body.embeddingsEnabled === "boolean"
        ? { embeddingsEnabled: body.embeddingsEnabled }
        : {}),
      ...(typeof body.whatsappEnabled === "boolean"
        ? { whatsappEnabled: body.whatsappEnabled }
        : {}),
      ...(body.dailyTokenCap !== undefined
        ? { dailyTokenCap: Math.max(1000, Number(body.dailyTokenCap) || 50000) }
        : {}),
      ...(body.monthlyBudgetUsd !== undefined
        ? { monthlyBudgetUsd: Math.max(0, Number(body.monthlyBudgetUsd) || 5) }
        : {}),
      updatedAt: new Date().toISOString(),
    };

    state.v3.aiSettings = nextSettings;
    state.storeConfig = {
      ...state.storeConfig,
      v3AiSettings: nextSettings,
      updatedAt: nextSettings.updatedAt,
    };

    await commitDurableMongoWrite(async (db) => {
      await db
        .collection("store_config")
        .updateOne({ _id: "global" }, { $set: state.storeConfig }, { upsert: true });
      await recordAuditLog(state, db, {
        action: "AI_AUTOMATION_SETTINGS_UPDATED",
        caller,
        targetType: "ai_settings",
        targetId: "global",
        summary: `Updated AI/Automation governance settings (dailyTokenCap=${nextSettings.dailyTokenCap}, monthlyBudgetUsd=$${nextSettings.monthlyBudgetUsd}).`,
      });
    });
    await saveCloudMirrorState(state);

    sendJson(req, res, 200, { status: "ok", aiSettings: nextSettings });
    return true;
  }

  if (path === "/admin/analytics-finops") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireScopedAdmin(req, res, caller, "analytics.view")) return true;

    const report = buildEnterpriseAnalyticsAndFinOpsReport(state);
    sendJson(req, res, 200, { status: "ok", ...report });
    return true;
  }

  return false;
}
