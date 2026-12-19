import {
  OPENAI_SUPPORTED_MODELS,
} from "../openaiProviderAdapter.js";

export const AGENT_CONFIG_COLLECTION = "ai_agent_config";
export const AGENT_CONFIG_DOC_ID = "agent_config";
export const MODEL_PROFILE_NAMES = Object.freeze([
  "FAST",
  "ADVANCED",
  "TRANSACTIONAL",
]);

export const FOLLOW_UP_KINDS = Object.freeze({
  CART_REMINDER: { marketing: true },
  WISHLIST_PRICE_DROP: { marketing: true },
  POST_DELIVERY_CHECK: { marketing: false },
  SUPPORT_CASE_CHECK: { marketing: false },
});

export function createDefaultAgentConfig() {
  return {
    _id: AGENT_CONFIG_DOC_ID,
    configRevision: 1,
    persona: {
      assistantName: "UOMO Assistant",
      tone: "warm, concise, professional",
      maxSentencesDefault: 3,
      customGuidelines: "",
      disclosureLine:
        "আমি UOMO-এর AI অ্যাসিস্ট্যান্ট। / I'm UOMO's AI assistant.",
    },
    // model: null => use the provider's owner-selected model (Admin → AI Providers). Set a supported model id to route a profile differently.
    modelProfiles: {
      FAST: { model: null, maxOutputTokens: 220 },
      ADVANCED: { model: null, maxOutputTokens: 380 },
      TRANSACTIONAL: { model: null, maxOutputTokens: 320 },
    },
    routing: { fastMaxChars: 48, maxToolSteps: 6 },
    tools: { disabled: [] },
    approvals: {
      returnRequiresConfirmation: true,
      cancellationRequiresConfirmation: true,
      ticketRequiresConfirmation: true,
      waitlistRequiresConfirmation: true,
      maxAutoDiscountPct: 0,
    },
    proactive: {
      enabled: true,
      maxPerSession: 2,
      cooldownMinutes: 30,
      suppressOnCheckout: true,
      triggers: {
        compareViews: true,
        soldOutView: true,
        savedCart: true,
        revisitProduct: true,
        sizeHesitation: true,
      },
    },
    followUps: {
      enabled: false, // outbound/in-app follow-ups are OFF until the owner enables them
      maxMarketingPer7Days: 1,
      cartReminderDelayMinutes: 60,
    },
    memory: {
      preferenceMemoryEnabled: true,
      retentionDays: 180,
    },
    safety: {
      pauseAllAiReplies: false,
      pauseReason: "",
    },
    updatedAt: null,
    updatedBy: null,
  };
}

function cleanText(v, max) {
  return String(v ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, max);
}

function boundedInt(v, min, max, fallback) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function bool(v, fallback) {
  return typeof v === "boolean" ? v : fallback;
}

function configError(message, code = "AGENT_CONFIG_INVALID") {
  const err = new Error(message);
  err.statusCode = 400;
  err.code = code;
  return err;
}

/**
 * Deep-merges a (possibly partial) patch into the current config with strict validation.
 * Unknown keys are dropped; model ids must exist in the supported catalog.
 */
export function mergeAgentConfigPatch(current, patch = {}) {
  const base = { ...createDefaultAgentConfig(), ...(current || {}) };
  const out = JSON.parse(JSON.stringify(base));
  const p = patch && typeof patch === "object" ? patch : {};

  if (p.persona && typeof p.persona === "object") {
    const pp = p.persona;
    if (pp.assistantName !== undefined) {
      out.persona.assistantName = cleanText(pp.assistantName, 40) || "UOMO Assistant";
    }
    if (pp.tone !== undefined) out.persona.tone = cleanText(pp.tone, 120);
    if (pp.maxSentencesDefault !== undefined) {
      out.persona.maxSentencesDefault = boundedInt(pp.maxSentencesDefault, 1, 6, 3);
    }
    if (pp.customGuidelines !== undefined) {
      out.persona.customGuidelines = cleanText(pp.customGuidelines, 1500);
    }
    if (pp.disclosureLine !== undefined) {
      out.persona.disclosureLine = cleanText(pp.disclosureLine, 200);
    }
  }

  if (p.modelProfiles && typeof p.modelProfiles === "object") {
    for (const name of MODEL_PROFILE_NAMES) {
      const src = p.modelProfiles[name];
      if (!src || typeof src !== "object") continue;
      if (src.model !== undefined) {
        if (src.model === null || src.model === "") {
          out.modelProfiles[name].model = null;
        } else {
          const id = String(src.model);
          if (!OPENAI_SUPPORTED_MODELS.some((m) => m.id === id)) {
            throw configError(`Unsupported model "${id}" for profile ${name}.`);
          }
          out.modelProfiles[name].model = id;
        }
      }
      if (src.maxOutputTokens !== undefined) {
        out.modelProfiles[name].maxOutputTokens = boundedInt(
          src.maxOutputTokens,
          80,
          600,
          out.modelProfiles[name].maxOutputTokens
        );
      }
    }
  }

  if (p.routing && typeof p.routing === "object") {
    if (p.routing.fastMaxChars !== undefined) {
      out.routing.fastMaxChars = boundedInt(p.routing.fastMaxChars, 0, 200, 48);
    }
    if (p.routing.maxToolSteps !== undefined) {
      out.routing.maxToolSteps = boundedInt(p.routing.maxToolSteps, 1, 8, 6);
    }
  }

  if (p.tools && Array.isArray(p.tools.disabled)) {
    out.tools.disabled = [
      ...new Set(
        p.tools.disabled
          .map((t) => cleanText(t, 64))
          .filter((t) => /^[A-Za-z][A-Za-z0-9]+$/.test(t))
      ),
    ].slice(0, 60);
  }

  if (p.approvals && typeof p.approvals === "object") {
    const a = p.approvals;
    out.approvals.returnRequiresConfirmation = true; // non-negotiable
    out.approvals.cancellationRequiresConfirmation = true;
    out.approvals.ticketRequiresConfirmation = bool(
      a.ticketRequiresConfirmation,
      out.approvals.ticketRequiresConfirmation
    );
    out.approvals.waitlistRequiresConfirmation = true;
    // The agent is never allowed to grant discounts beyond published coupons.
    out.approvals.maxAutoDiscountPct = 0;
  }

  if (p.proactive && typeof p.proactive === "object") {
    const pr = p.proactive;
    out.proactive.enabled = bool(pr.enabled, out.proactive.enabled);
    if (pr.maxPerSession !== undefined) {
      out.proactive.maxPerSession = boundedInt(pr.maxPerSession, 0, 5, 2);
    }
    if (pr.cooldownMinutes !== undefined) {
      out.proactive.cooldownMinutes = boundedInt(pr.cooldownMinutes, 5, 1440, 30);
    }
    out.proactive.suppressOnCheckout = true; // non-negotiable
    if (pr.triggers && typeof pr.triggers === "object") {
      for (const k of Object.keys(out.proactive.triggers)) {
        out.proactive.triggers[k] = bool(pr.triggers[k], out.proactive.triggers[k]);
      }
    }
  }

  if (p.followUps && typeof p.followUps === "object") {
    const f = p.followUps;
    out.followUps.enabled = bool(f.enabled, out.followUps.enabled);
    if (f.maxMarketingPer7Days !== undefined) {
      out.followUps.maxMarketingPer7Days = boundedInt(f.maxMarketingPer7Days, 0, 3, 1);
    }
    if (f.cartReminderDelayMinutes !== undefined) {
      out.followUps.cartReminderDelayMinutes = boundedInt(
        f.cartReminderDelayMinutes,
        15,
        2880,
        60
      );
    }
  }

  if (p.memory && typeof p.memory === "object") {
    out.memory.preferenceMemoryEnabled = bool(
      p.memory.preferenceMemoryEnabled,
      out.memory.preferenceMemoryEnabled
    );
    if (p.memory.retentionDays !== undefined) {
      out.memory.retentionDays = boundedInt(p.memory.retentionDays, 7, 730, 180);
    }
  }

  if (p.safety && typeof p.safety === "object") {
    out.safety.pauseAllAiReplies = bool(
      p.safety.pauseAllAiReplies,
      out.safety.pauseAllAiReplies
    );
    if (p.safety.pauseReason !== undefined) {
      out.safety.pauseReason = cleanText(p.safety.pauseReason, 200);
    }
  }

  return out;
}

export async function loadAgentConfig(db) {
  const defaults = createDefaultAgentConfig();
  if (!db) return defaults;
  try {
    const doc = await db
      .collection(AGENT_CONFIG_COLLECTION)
      .findOne({ _id: AGENT_CONFIG_DOC_ID });
    if (!doc) return defaults;
    const merged = mergeAgentConfigPatch(defaults, doc);
    merged.configRevision = Number(doc.configRevision || 1);
    merged.updatedAt = doc.updatedAt || null;
    merged.updatedBy = doc.updatedBy || null;
    return merged;
  } catch {
    return defaults;
  }
}

export async function saveAgentConfig(db, patch, caller, expectedRevision = null) {
  if (!db) {
    const err = new Error("Database unavailable; configuration was not saved.");
    err.statusCode = 503;
    err.code = "DB_UNAVAILABLE";
    throw err;
  }
  const current = await loadAgentConfig(db);
  if (
    expectedRevision !== null &&
    expectedRevision !== undefined &&
    Number(expectedRevision) !== Number(current.configRevision)
  ) {
    const err = new Error(
      "Agent configuration changed since you loaded it. Reload and retry."
    );
    err.statusCode = 409;
    err.code = "AGENT_CONFIG_REVISION_CONFLICT";
    throw err;
  }
  const next = mergeAgentConfigPatch(current, patch);
  next.configRevision = Number(current.configRevision || 1) + 1;
  next.updatedAt = new Date().toISOString();
  next.updatedBy = caller?.email || "owner";
  await db
    .collection(AGENT_CONFIG_COLLECTION)
    .updateOne({ _id: AGENT_CONFIG_DOC_ID }, { $set: next }, { upsert: true });
  return next;
}
