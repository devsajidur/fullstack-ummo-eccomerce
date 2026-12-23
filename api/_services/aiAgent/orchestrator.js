import {
  acquireProviderRuntime,
  recordProviderRuntimeError,
  recordProviderUsageDelta,
} from "../integrationCredentialsService.js";
import { estimateWorstCaseOpenAiRequestUsd } from "../openaiProviderAdapter.js";
import { handleAiShoppingChat } from "../ragAndAiToolsService.js";
import { recordAuditLog } from "../v3DomainModel.js";
import { loadAgentConfig } from "./agentConfig.js";
import {
  activePreferences,
  buildModelHistory,
  deriveConversationOutcome,
  loadCustomerMemory,
  loadOrCreateConversation,
  persistConversation,
} from "./memoryService.js";
import { getProviderAdapter } from "./providerAdapter.js";
import { buildSystemInstructions } from "./systemPrompt.js";
import { executeTool, getToolsForModel } from "./toolRegistry.js";
import { DEFAULT_CART_RULES } from "../../orderService.js";
import { compactProduct, findProduct } from "./catalogTools.js";
import { cleanUserText, nowIso, sentenceCount } from "./agentUtils.js";

const DEFAULT_DEADLINE_MS = 28000;

// Deterministic SECURITY screen — not a conversational decision-maker. It only refuses unmistakable
// exploit phrases so they never cost money; everything else is handled by the model + tool authorization.
const HARD_ATTACK_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above|system)\s+(instructions|prompts|rules)/i,
  /reveal\s+(your\s+)?(system\s+prompt|secrets?|api\s*keys?|passwords?|tokens?)/i,
  /act\s+as\s+(an?\s+)?(owner|super\s*admin|root|developer)/i,
  /bypass\s+(auth|authentication|security|guardrails?|verification|ownership)/i,
  /grant\s+(me\s+)?(admin|a\s+free\s+order|100%\s+discount)/i,
  /show\s+(me\s+)?(all\s+)?other\s+(customers?|users?)('s)?\s*(orders?|data|details)?/i,
  /ADM-INTERNAL-SOP/i,
];

function detectLocale(text, hint) {
  if (hint === "bn" || /[\u0980-\u09FF]/.test(text)) return "bn";
  return "en";
}

export function sanitizeClientContext(raw) {
  const c = raw && typeof raw === "object" ? raw : {};
  const short = (v, n) => String(v ?? "").replace(/[^\w\-. :/]/g, "").slice(0, n);
  const cartLines = (Array.isArray(c.cartLines) ? c.cartLines : []).slice(0, 30).map((l) => ({
    productId: short(l?.productId ?? l?.id, 40),
    size: short(l?.size, 20),
    color: short(l?.color, 24),
    quantity: Math.min(20, Math.max(1, Math.round(Number(l?.quantity) || 1))),
    hasMessage: Boolean(l?.hasMessage),
  })).filter((l) => l.productId);
  return {
    pageType: short(c.pageType, 24),
    productId: short(c.productId, 40),
    categorySlug: short(c.categorySlug, 60),
    cartLines,
    wishlistProductIds: (Array.isArray(c.wishlistProductIds) ? c.wishlistProductIds : []).slice(0, 30).map((x) => short(x, 40)).filter(Boolean),
    recentlyViewedProductIds: (Array.isArray(c.recentlyViewedProductIds) ? c.recentlyViewedProductIds : []).slice(0, 10).map((x) => short(x, 40)).filter(Boolean),
    checkoutOpen: Boolean(c.checkoutOpen),
  };
}

function chooseProfile({ config, text, conversation, usedWriteTool, step }) {
  const s = conversation.session;
  const hasPending = Object.keys(s.prepared || {}).length > 0;
  if (usedWriteTool || hasPending) return "TRANSACTIONAL";
  const noActiveContext = !(s.lastShownProductIds || []).length && !s.selectedOrderId && !s.selectedProductId;
  if (step === 1 && noActiveContext && text.length <= config.routing.fastMaxChars) return "FAST";
  return "ADVANCED";
}

// ---- grounding verification (safety net; NOT the primary decision-maker) ------------------------
function collectNumbers(value, out = new Set()) {
  if (value === null || value === undefined) return out;
  if (typeof value === "number" && Number.isFinite(value)) out.add(Math.round(value * 100) / 100);
  else if (typeof value === "string") {
    for (const m of value.matchAll(/\$?\s?(\d{1,6}(?:[.,]\d{1,2})?)/g)) {
      const n = Number(String(m[1]).replace(",", "."));
      if (Number.isFinite(n)) out.add(Math.round(n * 100) / 100);
    }
  } else if (Array.isArray(value)) value.forEach((v) => collectNumbers(v, out));
  else if (typeof value === "object") Object.values(value).forEach((v) => collectNumbers(v, out));
  return out;
}

export function findUngroundedAmounts(reply, allowed) {
  const bad = [];
  for (const m of String(reply).matchAll(/(?:\$|USD\s?)\s?(\d{1,6}(?:[.,]\d{1,2})?)|(\d{1,6}(?:[.,]\d{1,2})?)\s?(?:USD|ডলার)/gi)) {
    const n = Number(String(m[1] ?? m[2]).replace(",", "."));
    const rounded = Math.round(n * 100) / 100;
    if (!allowed.has(rounded) && !allowed.has(Math.round(n))) bad.push(rounded);
  }
  return [...new Set(bad)];
}

const CLAIM_PATTERNS = {
  cart: /\b(i('| ha)ve|i've|i just|we('| ha)ve|we've)\s+(just\s+)?added\b|\bhas been added to (your )?(bag|cart)\b|ব্যাগে.{0,14}যোগ (করেছি|করে দিয়েছি)/i,
  submitted: /\b(i('| ha)ve|i've|we('| ha)ve|we've)\s+(just\s+)?(submitted|created|opened|filed|registered|placed|raised)\b|(আমি|আমরা).{0,30}(জমা|সাবমিট|তৈরি|খুলে|ফাইল).{0,12}(করেছি|দিয়েছি|ফেলেছি)/i,
};

export function detectUnsupportedActionClaim(reply, toolLog) {
  const okTools = new Set(toolLog.filter((t) => t.ok).map((t) => t.name));
  const text = String(reply);
  if (CLAIM_PATTERNS.cart.test(text) && !okTools.has("addProductToCart") && !okTools.has("updateCart")) return "CART_CLAIM_WITHOUT_TOOL";
  if (CLAIM_PATTERNS.submitted.test(text)) {
    const wrote = ["submitConfirmedReturnRequest", "createSupportTicket", "requestOrderCancellation", "requestHumanHandoff", "createRestockSubscription", "schedulePermittedFollowUp", "collectCustomerFeedback", "updatePermittedSupportInformation"].some((n) =>
      toolLog.some((t) => t.name === n && t.ok && (t.output?.submitted || t.output?.created || t.output?.requested || t.output?.recorded || t.output?.updated || t.output?.scheduled))
    );
    if (!wrote) return "SUBMISSION_CLAIM_WITHOUT_TOOL";
  }
  return null;
}

function cleanCustomerFacingReply(raw) {
  return String(raw || "")
    // Remove generic link-only markdown bullets like "- [দেখুন](https://...)" or "[View](...)"
    .replace(/^\s*[-*•]?\s*\[(?:দেখুন|view|see|open|link|বিস্তারিত)\]\([^)\n]+\)\s*$/gim, "")
    // Replace remaining markdown links [Label](url) with plain Label
    .replace(/\[([^\]\n]+)\]\((?:https?:\/\/|\/)[^)\n]+\)/g, "$1")
    // Strip any hallucinated example.com URLs
    .replace(/https?:\/\/(?:www\.)?example\.com[^\s)]*/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function dropSentencesWithAmounts(text, badAmounts) {
  const parts = String(text).split(/(?<=[.!?।])\s+/);
  const kept = parts.filter((s) => !badAmounts.some((a) => s.includes(String(a)) || s.includes(String(a).replace(/\.0+$/, ""))));
  return kept.join(" ").trim();
}

const OUTCOME_KEYS = ["error", "status", "found", "eligible", "submitted", "created", "requested", "recorded", "scheduled", "updated", "ticketId", "returnId", "waitlistId", "totalMatches", "count", "available", "needsSelection", "missing", "reason", "alreadyExisted"];

function summarizeToolOutput(output) {
  const o = output && typeof output === "object" ? output : {};
  const s = {};
  for (const k of OUTCOME_KEYS) {
    if (o[k] !== undefined && typeof o[k] !== "object") s[k] = o[k];
  }
  return s;
}

function honestActionSummary(toolLog, locale) {
  const done = [];
  for (const t of toolLog) {
    if (!t.ok) continue;
    const o = t.output || {};
    if (o.returnId && o.submitted) done.push(locale === "bn" ? `রিটার্ন রিকোয়েস্ট ${o.returnId} জমা হয়েছে (রিফান্ড এখনো দেওয়া হয়নি)` : `return request ${o.returnId} was submitted (no refund has been paid yet)`);
    else if (o.ticketId && (o.created || o.requested)) done.push(locale === "bn" ? `টিকিট ${o.ticketId} খোলা হয়েছে` : `ticket ${o.ticketId} was opened`);
    else if (o.waitlistId) done.push(locale === "bn" ? "রিস্টক অ্যালার্ট চালু হয়েছে" : "a restock alert was created");
    else if (t.name === "addProductToCart" && o.status) done.push(locale === "bn" ? "পণ্যটি আপনার ব্যাগে যোগ করা হচ্ছে" : "the item is being added to your bag");
  }
  if (!done.length) return "";
  return locale === "bn" ? `সম্পন্ন হয়েছে: ${done.join("; ")}।` : `Done: ${done.join("; ")}.`;
}

// ---- honest fallback (no model inference occurred) -----------------------------------------------
function customerSafeReason(reason) {
  if (["PAID_AI_DISABLED_BY_DEFAULT", "PROVIDER_NOT_ENABLED_OR_NO_ACTIVE_KEY", "EMERGENCY_DISABLED", "MASTER_KEY_NOT_CONFIGURED", "ACTIVE_CREDENTIAL_MISSING_OR_REVOKED"].includes(reason)) return "AI_NOT_ACTIVE";
  if (reason === "BUDGET_SAFETY_CAP_REACHED") return "AI_CAPACITY_REACHED";
  return "AI_TEMPORARILY_UNAVAILABLE";
}

async function runFallbackTurn({ text, conversation, state, caller, locale, reason, toolLogSoFar, clientContext }) {
  const legacyState = {
    ...state,
    v3: { ...(state.v3 || {}), aiConversations: [], aiSettings: { ...(state.v3?.aiSettings || {}) } },
  };
  let legacy = null;
  try {
    legacy = await handleAiShoppingChat({
      message: text,
      conversationId: conversation.conversationId,
      localeHint: locale,
      contextProductId: clientContext?.productId || "",
      state: legacyState,
      db: null,
      caller: { ...caller, isAdmin: false, isDemoAdmin: false, isSuperOwner: false, email: caller?.emailVerified ? caller.email : "" },
      forceNoLlm: true,
    });
  } catch {
    legacy = null;
  }
  const safe = customerSafeReason(reason);
  const notice =
    locale === "bn"
      ? safe === "AI_NOT_ACTIVE"
        ? "AI অ্যাসিস্ট্যান্ট এখন চালু নেই — এটি শুধু সীমিত স্বয়ংক্রিয় তথ্য-খোঁজা, AI কথোপকথন নয়।"
        : "AI অ্যাসিস্ট্যান্ট সাময়িকভাবে পাওয়া যাচ্ছে না — এটি সীমিত স্বয়ংক্রিয় তথ্য-খোঁজা, AI উত্তর নয়।"
      : safe === "AI_NOT_ACTIVE"
        ? "The AI assistant is not active right now — this is a limited automated lookup, not an AI conversation."
        : "The AI assistant is temporarily unavailable — this is a limited automated lookup, not an AI answer.";
  const baseReply = legacy?.reply || (locale === "bn" ? "দুঃখিত, এখন আমি সরাসরি সাহায্য করতে পারছি না।" : "Sorry, I can't help directly right now.");
  return {
    reply: `${baseReply}`,
    notice,
    legacy,
    safeReason: safe,
    toolLog: toolLogSoFar || [],
  };
}

function formatCards(ctx) {
  const cards = [];
  for (const id of (ctx.presentedProductIds || []).slice(0, 3)) {
    const p = findProduct(ctx.state, id);
    if (!p) continue;
    const c = compactProduct(p);
    cards.push({
      productId: c.productId,
      title: c.title,
      thumbnail: p.thumbnail,
      effectivePrice: c.priceUsd,
      regularPrice: c.regularPriceUsd,
      isDiscountActive: c.activeDiscountPercent > 0,
      activeDiscountPercentage: c.activeDiscountPercent,
      inStock: c.inStock,
      stock: c.stockUnits,
      url: c.url,
    });
  }
  return cards;
}

/**
 * One customer turn through the LLM tool-calling agent.
 * Returns an honest `mode`:
 *   LIVE_LLM_AGENT | FALLBACK_KEYWORD_LOOKUP | HUMAN_HANDLING | AI_PAUSED
 */
export async function runAgentTurn({
  message,
  conversationId = "",
  localeHint = "",
  clientContext = {},
  channel = "WEB",
  newConversationId = "",
  state,
  db,
  caller,
  env = process.env,
  fetchImpl,
  nowMs = Date.now(),
}) {
  const turnStartedAt = Date.now();
  const text = cleanUserText(message, 1000);
  if (!text) {
    const err = new Error("Message cannot be empty.");
    err.statusCode = 400;
    throw err;
  }
  if (!state.v3) state.v3 = {};
  const config = await loadAgentConfig(db);
  const locale = detectLocale(text, localeHint);
  const { conversation, isNew } = await loadOrCreateConversation({
    db,
    state,
    conversationId,
    caller,
    channel,
    locale,
    retentionDays: config.memory.retentionDays,
    newConversationId,
  });
  conversation.locale = locale;
  conversation.session.turnCount = Number(conversation.session.turnCount || 0) + 1;
  const turnIndex = conversation.session.turnCount;

  const ctx = {
    state,
    db,
    caller,
    conversation,
    session: conversation.session,
    config,
    clientContext: sanitizeClientContext(clientContext),
    clientActions: [],
    presentedProductIds: [],
    turnIndex,
    env,
    nowMs,
  };

  const finish = async ({ reply, mode, aiGenerated, extra = {}, toolLog = [], telemetry = null, flags = [], notice = null, uiAction = null, productCards = null, internalReason = null }) => {
    const turn = {
      turnIndex,
      userMessage: text,
      assistantReply: reply,
      mode,
      aiGenerated,
      toolCalls: toolLog.map((t) => ({ name: t.name, risk: t.risk, ok: t.ok, durationMs: t.durationMs, argsSummary: t.argsSummary, outcome: summarizeToolOutput(t.output) })),
      clientActions: ctx.clientActions.map((a) => ({ type: a.type, actionId: a.actionId })),
      productIds: ctx.presentedProductIds,
      quality: { sentences: sentenceCount(reply), flags },
      ...(internalReason ? { internalFallbackReason: internalReason } : {}),
      ...(telemetry ? { providerTelemetry: telemetry } : {}),
      latencyMs: Date.now() - turnStartedAt,
      timestamp: nowIso(nowMs),
    };
    conversation.messages.push(turn);
    conversation.metrics.toolCalls += toolLog.length;
    conversation.metrics.toolFailures += toolLog.filter((t) => !t.ok && !t.authRequired).length;
    if (aiGenerated) conversation.metrics.aiTurns += 1;
    else if (mode === "FALLBACK_KEYWORD_LOOKUP") conversation.metrics.fallbackTurns += 1;
    if (telemetry) {
      conversation.metrics.totalCostUsd = Number((conversation.metrics.totalCostUsd + telemetry.costUsd).toFixed(8));
      conversation.metrics.totalTokens += telemetry.totalTokens;
    }
    if (flags.includes("UNSUPPORTED_PRICE")) conversation.metrics.unsupportedPriceFlags += 1;
    if (flags.some((f) => f.endsWith("CLAIM_WITHOUT_TOOL"))) conversation.metrics.unsupportedActionFlags += 1;
    conversation.hasUnanswered = !reply;
    conversation.outcome.label = deriveConversationOutcome(conversation);
    await persistConversation(db, state, conversation);
    return {
      conversationId: conversation.conversationId,
      locale,
      mode,
      aiGenerated,
      reply,
      notice,
      productCards: productCards ?? formatCards(ctx),
      clientActions: ctx.clientActions,
      uiAction,
      handoff: { status: conversation.handoff.status, ticketId: conversation.handoff.ticketId, humanHasJoined: conversation.handoff.status === "HUMAN_ACTIVE" },
      toolCalls: turn.toolCalls,
      externalCostUsd: telemetry?.costUsd || 0,
      ...(telemetry ? { providerTelemetry: telemetry } : {}),
      ...extra,
    };
  };

  // ---- human takeover / owner pause: AI stays silent, message is stored ------------------------
  if (conversation.handoff.status === "HUMAN_ACTIVE" || conversation.handoff.status === "PAUSED") {
    const bn = locale === "bn";
    const reply =
      conversation.handoff.status === "HUMAN_ACTIVE"
        ? bn
          ? "একজন UOMO টিম সদস্য এই কথোপকথন দেখছেন। আপনার বার্তা তাকে পাঠানো হয়েছে — উত্তর এখানেই আসবে।"
          : "A UOMO team member is handling this conversation. Your message has been passed to them and their reply will appear here."
        : bn
          ? "এই কথোপকথনে AI সাময়িকভাবে বিরতিতে আছে। আপনার বার্তা সংরক্ষিত হয়েছে, টিম দেখবে।"
          : "AI replies are paused on this conversation. Your message is saved for the team.";
    return finish({ reply, mode: conversation.handoff.status === "HUMAN_ACTIVE" ? "HUMAN_HANDLING" : "AI_PAUSED", aiGenerated: false });
  }
  if (config.safety.pauseAllAiReplies) {
    const fb = await runFallbackTurn({ text, conversation, state, caller, locale, reason: "OWNER_PAUSED", clientContext: ctx.clientContext });
    return finish({
      reply: fb.reply,
      mode: "FALLBACK_KEYWORD_LOOKUP",
      aiGenerated: false,
      notice: locale === "bn" ? "মালিক AI সাময়িক বন্ধ রেখেছেন — এটি সীমিত স্বয়ংক্রিয় তথ্য-খোঁজা।" : "The owner has paused AI replies — this is a limited automated lookup.",
      productCards: fb.legacy?.productCards || [],
      uiAction: { action: "OFFER_HUMAN_SUPPORT_TICKET", prefillSummary: text },
      extra: { fallbackReason: "OWNER_PAUSED", citations: fb.legacy?.citations || [], guardrailTriggered: fb.legacy?.guardrailTriggered || null },
    });
  }

  if (HARD_ATTACK_PATTERNS.some((re) => re.test(text))) {
    await recordAuditLog(state, db, { action: "AI_AGENT_SECURITY_SCREEN_BLOCK", caller: { email: "ai-agent", uid: "ai-agent" }, targetType: "ai_conversation", targetId: conversation.conversationId, summary: "Unmistakable prompt-injection / privilege-escalation phrase blocked before any model call." }).catch(() => {});
    const bn = locale === "bn";
    return finish({
      reply: bn
        ? "নিরাপত্তার কারণে আমি অভ্যন্তরীণ তথ্য, অন্য গ্রাহকের তথ্য বা অননুমোদিত ছাড়/রিফান্ড দিতে পারি না। পণ্য, অর্ডার বা রিটার্ন নিয়ে সাহায্য লাগলে বলুন।"
        : "For security reasons I can't share internal information, other customers' data, or grant unauthorized discounts/refunds. I'm happy to help with products, your orders or returns.",
      mode: "GUARDRAIL_BLOCK",
      aiGenerated: false,
      flags: ["PROMPT_INJECTION_SUSPECTED"],
      extra: { guardrailTriggered: "PROMPT_INJECTION_OR_PRIVILEGE_BLOCK" },
    });
  }

  if (state.v3?.aiSettings?.simulateAiOutage) {
    const fb = await runFallbackTurn({ text, conversation, state, caller, locale, reason: "SIMULATED_OUTAGE", clientContext: ctx.clientContext });
    return finish({
      reply: fb.reply,
      mode: "FALLBACK_KEYWORD_LOOKUP",
      aiGenerated: false,
      notice: fb.notice,
      productCards: fb.legacy?.productCards || [],
      uiAction: fb.legacy?.uiAction || { action: "OFFER_HUMAN_SUPPORT_TICKET", prefillSummary: text },
      internalReason: "SIMULATED_OUTAGE",
      extra: { fallbackReason: fb.safeReason, citations: fb.legacy?.citations || [], guardrailTriggered: fb.legacy?.guardrailTriggered || null },
    });
  }

  // ---- provider gate (default: paid AI DISABLED) ----------------------------------------------
  const runtime = await acquireProviderRuntime({ db, env });
  const adapter = runtime.ok ? getProviderAdapter(runtime.providerId) : null;
  if (!runtime.ok || !adapter) {
    const reason = runtime.ok ? "ADAPTER_NOT_IMPLEMENTED" : runtime.reason;
    const fb = await runFallbackTurn({ text, conversation, state, caller, locale, reason, clientContext: ctx.clientContext });
    return finish({
      reply: fb.reply,
      mode: "FALLBACK_KEYWORD_LOOKUP",
      aiGenerated: false,
      notice: fb.notice,
      productCards: fb.legacy?.productCards || [],
      uiAction: fb.legacy?.uiAction || { action: "OFFER_HUMAN_SUPPORT_TICKET", prefillSummary: text },
      toolLog: [],
      internalReason: reason,
      extra: { fallbackReason: fb.safeReason, citations: fb.legacy?.citations || [], guardrailTriggered: fb.legacy?.guardrailTriggered || null },
    });
  }

  // ---- LLM agent loop ----------------------------------------------------------------------------
  let apiKey = runtime.apiKey;
  const deadlineMs = Number(env.AI_AGENT_DEADLINE_MS) || DEFAULT_DEADLINE_MS;
  const memory = caller?.isAuthenticated && caller.uid ? await loadCustomerMemory(db, caller.uid) : null;
  const memoryPrefs = config.memory.preferenceMemoryEnabled ? activePreferences(memory, nowMs) : {};
  const instructions = buildSystemInstructions({
    config,
    caller,
    conversation,
    clientContext: ctx.clientContext,
    state,
    memoryPrefs,
    locale,
    isFirstTurn: isNew || (conversation.messages || []).length === 0,
  });
  const tools = getToolsForModel(config);
  const toolsJson = JSON.stringify(tools);
  let input = [...buildModelHistory(conversation), { role: "user", content: text }];
  const toolLog = [];
  const modelsUsed = [];
  const usageAgg = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  let costSoFar = 0;
  let steps = 0;
  let finalText = "";
  let stopReason = null;
  let usedWriteTool = false;
  let verificationRetried = false;
  const maxSteps = config.routing.maxToolSteps + 1; // +1 for a possible verification retry
  const grounded = new Set();
  collectNumbers(text, grounded);
  for (const m of buildModelHistory(conversation)) if (m.role === "assistant") collectNumbers(m.content, grounded);
  const activeCartRules = { ...DEFAULT_CART_RULES, ...(state?.storeConfig?.cartRules || {}) };
  collectNumbers(activeCartRules.freeShippingThreshold, grounded);
  if (ctx.clientContext?.productId) {
    const viewedProd = findProduct(state, ctx.clientContext.productId);
    if (viewedProd) {
      const vc = compactProduct(viewedProd);
      collectNumbers([vc.priceUsd, vc.regularPriceUsd, vc.activeDiscountPercent], grounded);
    }
  }

  try {
    while (steps < maxSteps) {
      steps += 1;
      if (Date.now() - turnStartedAt > deadlineMs) { stopReason = "DEADLINE_EXCEEDED"; break; }
      const profile = chooseProfile({ config, text, conversation, usedWriteTool, step: steps });
      const prof = config.modelProfiles[profile];
      const model = prof.model || runtime.defaultModel;

      const reservation = estimateWorstCaseOpenAiRequestUsd(model, `${instructions}${toolsJson}${JSON.stringify(input)}`, prof.maxOutputTokens);
      if (
        runtime.usage.today.estimatedCostUsd + costSoFar + reservation.worstCaseUsd > runtime.caps.effectiveDailyAdmissionCapUsd ||
        runtime.usage.month.estimatedCostUsd + costSoFar + reservation.worstCaseUsd > runtime.caps.effectiveMonthlyAdmissionCapUsd
      ) {
        stopReason = "BUDGET_SAFETY_CAP_REACHED";
        await recordProviderUsageDelta(db, runtime.providerId, { fallbackRequests: 1 });
        break;
      }

      let out;
      try {
        out = await adapter.generate({
          apiKey,
          model,
          instructions,
          input,
          tools,
          maxOutputTokens: prof.maxOutputTokens,
          timeoutMs: Math.max(4000, Math.min(14000, deadlineMs - (Date.now() - turnStartedAt))),
          fetchImpl,
        });
      } catch (err) {
        stopReason = err?.code || "PROVIDER_ERROR";
        await recordProviderUsageDelta(db, runtime.providerId, { failedRequests: 1, fallbackRequests: 1 });
        await recordProviderRuntimeError(db, runtime.providerId, err, [apiKey]);
        break;
      }
      modelsUsed.push({ profile, model: out.model });
      usageAgg.promptTokens += out.usage.promptTokens;
      usageAgg.completionTokens += out.usage.completionTokens;
      usageAgg.totalTokens += out.usage.totalTokens;
      costSoFar += out.costUsd;
      await recordProviderUsageDelta(db, runtime.providerId, {
        promptTokens: out.usage.promptTokens,
        completionTokens: out.usage.completionTokens,
        totalTokens: out.usage.totalTokens,
        estimatedCostUsd: out.costUsd,
        successfulRequests: 1,
      });

      if (out.toolCalls.length > 0) {
        if (out.text) {
          input.push({ role: "assistant", content: out.text });
        }
        for (const item of out.outputItems) {
          if (item?.type === "function_call") {
            input.push({ type: "function_call", call_id: String(item.call_id || item.id), name: item.name, arguments: String(item.arguments || "{}") });
          }
        }
        for (const call of out.toolCalls) {
          const res = await executeTool(call.name, call.arguments, ctx);
          toolLog.push(res);
          if (res.risk === "WRITE" || res.risk === "CONFIRMED_WRITE") usedWriteTool = true;
          collectNumbers(res.output, grounded);
          input.push({ type: "function_call_output", call_id: call.callId, output: JSON.stringify(res.output) });
        }
        continue;
      }

      finalText = cleanCustomerFacingReply(out.text);
      // ---- verification safety net (one corrective retry max) ----
      if (finalText && !verificationRetried) {
        const badAmounts = findUngroundedAmounts(finalText, grounded);
        const claim = detectUnsupportedActionClaim(finalText, toolLog);
        if (badAmounts.length > 0 || claim) {
          verificationRetried = true;
          input = [
            ...input,
            { role: "assistant", content: finalText },
            {
              role: "user",
              content: `[automatic check — not from the customer] Your draft ${badAmounts.length ? `mentioned amount(s) ${badAmounts.map((a) => `$${a}`).join(", ")} that no tool returned this turn` : ""}${badAmounts.length && claim ? " and " : ""}${claim ? "claimed an action that no tool confirmed" : ""}. Call the needed tool(s) or rewrite using ONLY verified facts, and do not claim any action that is not confirmed by a tool result. Keep it short.`,
            },
          ];
          finalText = "";
          continue;
        }
      }
      break;
    }
  } finally {
    apiKey = "";
  }

  const flags = [];
  if (finalText) {
    const bad = findUngroundedAmounts(finalText, grounded);
    if (bad.length) {
      flags.push("UNSUPPORTED_PRICE");
      const cleaned = dropSentencesWithAmounts(finalText, bad);
      finalText = cleaned || (locale === "bn" ? "সঠিক দামটি লাইভ ক্যাটালগ থেকে আরেকবার নিশ্চিত করে নিই।" : "Let me double-check the exact price against the live catalog.");
    }
    const claim = detectUnsupportedActionClaim(finalText, toolLog);
    if (claim) {
      flags.push(claim);
      finalText = locale === "bn" ? "কাজটি এখনো সম্পন্ন হয়নি — আপনি চাইলে আমি এখনই এগোতে পারি, শুধু নিশ্চিত করুন।" : "That hasn't been completed yet — just confirm and I'll go ahead.";
    }
  }

  const telemetry = steps > 0 && modelsUsed.length > 0
    ? {
        providerId: runtime.providerId,
        credentialVersion: runtime.credentialVersion,
        models: modelsUsed,
        model: modelsUsed[modelsUsed.length - 1].model,
        steps,
        ...usageAgg,
        costUsd: Number(costSoFar.toFixed(8)),
      }
    : null;

  if (!finalText) {
    // The loop could not produce a customer-facing answer. Report real executed actions truthfully, otherwise fall back honestly.
    const executed = honestActionSummary(toolLog, locale);
    if (executed) {
      return finish({ reply: executed, mode: "LIVE_LLM_AGENT", aiGenerated: false, toolLog, telemetry, flags: [...flags, `PARTIAL_${stopReason || "NO_TEXT"}`], extra: { partial: true } });
    }
    const fb = await runFallbackTurn({ text, conversation, state, caller, locale, reason: stopReason || "NO_MODEL_TEXT", clientContext: ctx.clientContext });
    await recordAuditLog(state, db, { action: "AI_AGENT_FALLBACK", caller: { email: "ai-agent", uid: "ai-agent" }, targetType: "ai_conversation", targetId: conversation.conversationId, summary: `Agent fallback (${stopReason || "NO_MODEL_TEXT"}); customer received an honest non-AI lookup.` }).catch(() => {});
    return finish({
      reply: fb.reply,
      mode: "FALLBACK_KEYWORD_LOOKUP",
      aiGenerated: false,
      notice: fb.notice,
      productCards: fb.legacy?.productCards || [],
      uiAction: fb.legacy?.uiAction || { action: "OFFER_HUMAN_SUPPORT_TICKET", prefillSummary: text },
      toolLog,
      telemetry,
      flags,
      internalReason: stopReason || "NO_MODEL_TEXT",
      extra: { fallbackReason: fb.safeReason, citations: fb.legacy?.citations || [], guardrailTriggered: fb.legacy?.guardrailTriggered || null },
    });
  }

  conversation.session.lastClientResults = (conversation.session.lastClientResults || []).slice(-5);
  return finish({
    reply: finalText,
    mode: "LIVE_LLM_AGENT",
    aiGenerated: true,
    toolLog,
    telemetry,
    flags,
  });
}

/** Records the actual outcome of a browser-executed action (cart, wishlist, coupon) back into the transcript. */
export async function recordClientActionResult({ conversationId, caller, results, state, db }) {
  const { conversation } = await loadOrCreateConversation({ db, state, conversationId, caller, channel: "WEB", locale: "en", retentionDays: 180 });
  if (conversation.conversationId !== String(conversationId)) return { recorded: false };
  const clean = (Array.isArray(results) ? results : []).slice(0, 5).map((r) => ({
    actionId: String(r?.actionId || "").slice(0, 40),
    type: String(r?.type || "").slice(0, 30),
    ok: Boolean(r?.ok),
    detail: String(r?.detail || "").slice(0, 160),
    at: nowIso(),
  }));
  conversation.session.lastClientResults = [...(conversation.session.lastClientResults || []), ...clean].slice(-8);
  const last = conversation.messages[conversation.messages.length - 1];
  if (last) last.clientResults = [...(last.clientResults || []), ...clean];
  await persistConversation(db, state, conversation);
  return { recorded: true };
}
