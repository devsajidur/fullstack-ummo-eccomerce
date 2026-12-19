import { redactSecretsFromText } from "./integrationVaultCrypto.js";

export const OPENAI_API_BASE_URL = "https://api.openai.com/v1";
export const PROVIDER_BALANCE_UNAVAILABLE_TEXT =
  "Provider balance unavailable — view provider billing.";

export const OPENAI_SUPPORTED_MODELS = Object.freeze([
  {
    id: "gpt-4o-mini",
    label: "GPT-4o mini (Recommended — Fast & Cost-Efficient)",
    inputUsdPer1M: 0.15,
    outputUsdPer1M: 0.6,
    maxOutputTokensCap: 600,
    recommended: true,
  },
  {
    id: "gpt-4.1-mini",
    label: "GPT-4.1 mini (Balanced Multilingual & Grounded Synthesis)",
    inputUsdPer1M: 0.4,
    outputUsdPer1M: 1.6,
    maxOutputTokensCap: 600,
    recommended: false,
  },
  {
    id: "gpt-4.1-nano",
    label: "GPT-4.1 nano (Ultra-Low Latency & Spend)",
    inputUsdPer1M: 0.1,
    outputUsdPer1M: 0.4,
    maxOutputTokensCap: 500,
    recommended: false,
  },
  {
    id: "gpt-4o",
    label: "GPT-4o (Flagship Synthesis — Higher Token Cost)",
    inputUsdPer1M: 2.5,
    outputUsdPer1M: 10.0,
    maxOutputTokensCap: 600,
    recommended: false,
  },
]);

export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";

export function getOpenAiModelSpec(modelId) {
  const clean = String(modelId || "").trim();
  return (
    OPENAI_SUPPORTED_MODELS.find((m) => m.id === clean) ||
    OPENAI_SUPPORTED_MODELS[0]
  );
}

/**
 * Estimates USD cost for prompt + completion tokens using the selected model's published rates.
 */
export function estimateOpenAiCostUsd(
  modelId,
  promptTokens = 0,
  completionTokens = 0
) {
  const spec = getOpenAiModelSpec(modelId);
  const inCost =
    (Math.max(0, Number(promptTokens) || 0) / 1_000_000) * spec.inputUsdPer1M;
  const outCost =
    (Math.max(0, Number(completionTokens) || 0) / 1_000_000) *
    spec.outputUsdPer1M;
  return Number((inCost + outCost).toFixed(8));
}

/**
 * Conservative worst-case pre-request cost reservation before issuing a billable OpenAI request.
 */
export function estimateWorstCaseOpenAiRequestUsd(
  modelId,
  promptText = "",
  maxOutputTokens = 360
) {
  const estPromptTokens = Math.max(120, Math.ceil(String(promptText).length / 3) + 180);
  const cappedOut = Math.max(64, Math.min(800, Number(maxOutputTokens) || 360));
  return {
    estimatedPromptTokens: estPromptTokens,
    reservedCompletionTokens: cappedOut,
    worstCaseUsd: estimateOpenAiCostUsd(modelId, estPromptTokens, cappedOut),
  };
}

let customOpenAiFetchForTest = null;

export function setOpenAiFetchForTest(fn) {
  customOpenAiFetchForTest = typeof fn === "function" ? fn : null;
}

function getEffectiveFetch(overrideFetch) {
  return overrideFetch || customOpenAiFetchForTest || globalThis.fetch;
}

export { getEffectiveFetch };

export function validateOpenAiKeySyntax(rawKey) {
  const trimmed = String(rawKey || "").trim();
  if (!trimmed) {
    return { valid: false, reason: "API key cannot be empty." };
  }
  if (!trimmed.startsWith("sk-") || trimmed.length < 20 || /\s/.test(trimmed)) {
    return {
      valid: false,
      reason:
        "Invalid OpenAI API key format. Expected a secret key starting with 'sk-' or 'sk-proj-' without whitespace.",
    };
  }
  return { valid: true, reason: null };
}

/**
 * Executes a real authenticated OpenAI API connectivity & model availability test.
 * Never logs or returns the secret key.
 */
export async function testOpenAiConnection({
  apiKey,
  model = DEFAULT_OPENAI_MODEL,
  timeoutMs = 8000,
  fetchImpl,
}) {
  const syntax = validateOpenAiKeySyntax(apiKey);
  if (!syntax.valid) {
    return {
      ok: false,
      httpStatus: 400,
      errorCode: "INVALID_KEY_SYNTAX",
      message: syntax.reason,
      modelVerified: false,
      latencyMs: 0,
      providerBalanceAvailable: false,
      providerBalanceUsd: null,
      providerBalanceDisplay: PROVIDER_BALANCE_UNAVAILABLE_TEXT,
      billingUrl: "https://platform.openai.com/settings/organization/billing/overview",
    };
  }

  const doFetch = getEffectiveFetch(fetchImpl);
  if (typeof doFetch !== "function") {
    return {
      ok: false,
      httpStatus: 503,
      errorCode: "FETCH_RUNTIME_UNAVAILABLE",
      message: "Server fetch runtime is unavailable.",
      modelVerified: false,
      latencyMs: 0,
      providerBalanceAvailable: false,
      providerBalanceUsd: null,
      providerBalanceDisplay: PROVIDER_BALANCE_UNAVAILABLE_TEXT,
      billingUrl: "https://platform.openai.com/settings/organization/billing/overview",
    };
  }

  const targetModel = getOpenAiModelSpec(model).id;
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await doFetch(`${OPENAI_API_BASE_URL}/models`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${String(apiKey).trim()}`,
        Accept: "application/json",
      },
      signal: controller.signal,
    });

    const latencyMs = Math.max(1, Date.now() - startedAt);
    let payload = null;
    try {
      payload = await resp.json();
    } catch {
      payload = null;
    }

    if (!resp.ok) {
      const rawErrMsg =
        payload?.error?.message ||
        `OpenAI API returned HTTP ${resp.status}`;
      const safeMsg = redactSecretsFromText(rawErrMsg, [apiKey]).slice(0, 260);
      return {
        ok: false,
        httpStatus: resp.status,
        errorCode:
          payload?.error?.code ||
          (resp.status === 401
            ? "OPENAI_INVALID_API_KEY"
            : resp.status === 429
              ? "OPENAI_QUOTA_OR_RATE_LIMIT"
              : "OPENAI_API_ERROR"),
        message: safeMsg,
        modelVerified: false,
        latencyMs,
        providerBalanceAvailable: false,
        providerBalanceUsd: null,
        providerBalanceDisplay: PROVIDER_BALANCE_UNAVAILABLE_TEXT,
        billingUrl:
          "https://platform.openai.com/settings/organization/billing/overview",
      };
    }

    const availableIds = Array.isArray(payload?.data)
      ? payload.data.map((m) => String(m?.id || ""))
      : [];
    const modelFound =
      availableIds.length === 0 ||
      availableIds.some(
        (id) => id === targetModel || id.startsWith(`${targetModel}-`)
      );

    return {
      ok: true,
      httpStatus: resp.status,
      errorCode: null,
      message: modelFound
        ? `Authenticated with OpenAI API (${latencyMs}ms). Model "${targetModel}" is available.`
        : `Authenticated with OpenAI API (${latencyMs}ms), though model "${targetModel}" was not listed in project models.`,
      modelVerified: modelFound,
      selectedModel: targetModel,
      modelsCount: availableIds.length,
      latencyMs,
      providerBalanceAvailable: false,
      providerBalanceUsd: null,
      providerBalanceDisplay: PROVIDER_BALANCE_UNAVAILABLE_TEXT,
      billingUrl:
        "https://platform.openai.com/settings/organization/billing/overview",
    };
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const isTimeout = err?.name === "AbortError";
    const safeMsg = isTimeout
      ? `OpenAI connection test timed out after ${timeoutMs}ms.`
      : redactSecretsFromText(err?.message || "Network connection to OpenAI failed.", [
          apiKey,
        ]).slice(0, 240);
    return {
      ok: false,
      httpStatus: isTimeout ? 504 : 502,
      errorCode: isTimeout ? "OPENAI_TIMEOUT" : "OPENAI_NETWORK_ERROR",
      message: safeMsg,
      modelVerified: false,
      latencyMs,
      providerBalanceAvailable: false,
      providerBalanceUsd: null,
      providerBalanceDisplay: PROVIDER_BALANCE_UNAVAILABLE_TEXT,
      billingUrl:
        "https://platform.openai.com/settings/organization/billing/overview",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Executes real server-side OpenAI Chat Completions inference strictly grounded
 * on pre-verified UMMO catalog, variant inventory, order-ownership, and PUBLIC RAG facts.
 *
 * Security invariants:
 *   - Never receives ADMIN_ONLY documents, database URIs, encryption keys, or other users' orders.
 *   - Enforces strict temperature (0.2), bounded max_completion_tokens, and 9s timeout.
 */
export async function runOpenAiGroundedChatCompletion({
  apiKey,
  model = DEFAULT_OPENAI_MODEL,
  userMessage,
  detectedLocale = "en",
  groundedFacts = {},
  maxOutputTokens = 360,
  timeoutMs = 9500,
  fetchImpl,
}) {
  const doFetch = getEffectiveFetch(fetchImpl);
  if (typeof doFetch !== "function") {
    const err = new Error("Server fetch runtime unavailable.");
    err.code = "FETCH_RUNTIME_UNAVAILABLE";
    throw err;
  }

  const spec = getOpenAiModelSpec(model);
  const boundedMaxTokens = Math.max(
    80,
    Math.min(spec.maxOutputTokensCap, Number(maxOutputTokens) || 360)
  );

  const localeInstruction =
    detectedLocale === "bn"
      ? "Respond naturally in Bengali (বাংলা), while keeping product prices strictly in $ USD (never convert USD to BDT)."
      : detectedLocale === "banglish"
        ? "Respond helpfully in clear English or polite Banglish matching the customer's tone, keeping all product prices strictly in $ USD."
        : "Respond concisely and warmly in English, keeping all product prices strictly in $ USD.";

  const systemPrompt = [
    "You are the official UOMO Studio Shopping Concierge.",
    "STRICT GROUNDING RULES:",
    "1. Use ONLY the verified JSON facts supplied in GROUNDED_STORE_FACTS.",
    "2. Never invent products, prices, discounts, stock quantities, shipping timelines, or order statuses.",
    "3. All authoritative prices are in $ USD. Never convert USD prices to BDT.",
    "4. If an item or variant is out of stock (0 available), state clearly that it is out of stock and invite the shopper to join the back-in-stock waitlist.",
    "5. If a promotion is expired or absent, state the current authoritative price without claiming an active discount.",
    "6. Never claim to issue refunds, change prices, or act as a human support agent; offer the verified Customer Support Ticket option when human assistance is needed.",
    localeInstruction,
  ].join("\n");

  const safeFactsJson = JSON.stringify(
    {
      checkedAtUtc: new Date().toISOString(),
      currency: "USD",
      products: Array.isArray(groundedFacts.products)
        ? groundedFacts.products.slice(0, 5).map((p) => ({
            productId: p.productId,
            title: p.title,
            category: p.category,
            regularPriceUsd: p.regularPrice,
            effectivePriceUsd: p.effectivePrice,
            isDiscountActive: p.isDiscountActive,
            activeDiscountPercentage: p.activeDiscountPercentage,
            selectedVariant: p.selectedVariant || null,
            inStock: p.inStock,
            stock: p.stock,
          }))
        : [],
      policyCitations: Array.isArray(groundedFacts.citations)
        ? groundedFacts.citations.slice(0, 3).map((c) => ({
            docId: c.docId,
            title: c.title,
            version: c.version,
            excerpt: String(c.excerpt || "").slice(0, 550),
          }))
        : [],
      verifiedCallerOrder: groundedFacts.verifiedCallerOrder || null,
      fallbackBaselineSummary: String(groundedFacts.baselineSummary || "").slice(
        0,
        700
      ),
    },
    null,
    0
  );

  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const resp = await doFetch(`${OPENAI_API_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${String(apiKey).trim()}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        model: spec.id,
        temperature: 0.2,
        max_completion_tokens: boundedMaxTokens,
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: `GROUNDED_STORE_FACTS:\n${safeFactsJson}\n\nCUSTOMER_MESSAGE:\n${String(
              userMessage || ""
            ).slice(0, 600)}`,
          },
        ],
      }),
      signal: controller.signal,
    });

    const latencyMs = Math.max(1, Date.now() - startedAt);
    let payload = null;
    try {
      payload = await resp.json();
    } catch {
      payload = null;
    }

    if (!resp.ok) {
      const err = new Error(
        redactSecretsFromText(
          payload?.error?.message || `OpenAI HTTP ${resp.status}`,
          [apiKey]
        ).slice(0, 240)
      );
      err.statusCode = resp.status;
      err.code = payload?.error?.code || `OPENAI_HTTP_${resp.status}`;
      err.latencyMs = latencyMs;
      throw err;
    }

    const text = String(
      payload?.choices?.[0]?.message?.content || ""
    ).trim();
    if (!text) {
      const err = new Error("OpenAI returned an empty completion response.");
      err.code = "OPENAI_EMPTY_COMPLETION";
      err.latencyMs = latencyMs;
      throw err;
    }

    const promptTokens = Math.max(
      1,
      Number(payload?.usage?.prompt_tokens) ||
        Math.ceil((systemPrompt.length + safeFactsJson.length) / 4)
    );
    const completionTokens = Math.max(
      1,
      Number(payload?.usage?.completion_tokens) || Math.ceil(text.length / 4)
    );
    const totalTokens =
      Number(payload?.usage?.total_tokens) || promptTokens + completionTokens;
    const estimatedCostUsd = estimateOpenAiCostUsd(
      spec.id,
      promptTokens,
      completionTokens
    );

    return {
      reply: redactSecretsFromText(text, [apiKey]),
      model: String(payload?.model || spec.id),
      promptTokens,
      completionTokens,
      totalTokens,
      estimatedCostUsd,
      latencyMs,
    };
  } catch (err) {
    if (err?.name === "AbortError") {
      const timeoutErr = new Error(
        `OpenAI inference timed out after ${timeoutMs}ms.`
      );
      timeoutErr.code = "OPENAI_TIMEOUT";
      throw timeoutErr;
    }
    err.message = redactSecretsFromText(err?.message || "OpenAI inference error", [
      apiKey,
    ]);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Reusable Provider & Future Integrations Registry (Section 1 & Section 7).
 * Unimplemented providers are explicitly marked `implemented: false` so the UI
 * never advertises unimplemented integrations as functional.
 */
export const INTEGRATION_PROVIDER_CATALOG = Object.freeze([
  {
    providerId: "openai",
    category: "AI_PROVIDERS",
    name: "OpenAI Platform API",
    implemented: true,
    statusLabel: "IMPLEMENTED",
    requiresSeparateFinancialApproval: false,
    description:
      "Real server-side grounded chat completions (EN / বাংলা / Banglish) with live catalog, variant stock, and RAG policy verification.",
    supportedModels: OPENAI_SUPPORTED_MODELS,
    defaultModel: DEFAULT_OPENAI_MODEL,
    billingConsoleUrl:
      "https://platform.openai.com/settings/organization/billing/overview",
  },
  {
    providerId: "gemini",
    category: "AI_PROVIDERS",
    name: "Google Gemini API",
    implemented: false,
    statusLabel: "ADAPTER PLANNED",
    requiresSeparateFinancialApproval: false,
    description:
      "Reserved adapter slot in the encrypted integration vault for future Gemini multimodal & grounding workflows.",
    supportedModels: [],
    defaultModel: null,
    billingConsoleUrl: "https://aistudio.google.com/",
  },
  {
    providerId: "anthropic",
    category: "AI_PROVIDERS",
    name: "Anthropic Claude API",
    implemented: false,
    statusLabel: "ADAPTER PLANNED",
    requiresSeparateFinancialApproval: false,
    description:
      "Reserved adapter slot in the encrypted integration vault for future Claude assistant synthesis.",
    supportedModels: [],
    defaultModel: null,
    billingConsoleUrl: "https://console.anthropic.com/settings/billing",
  },
  {
    providerId: "whatsapp_cloud",
    category: "MESSAGING_AUTOMATION",
    name: "Meta WhatsApp Cloud API",
    implemented: false,
    statusLabel: "PLANNED HUB SLOT",
    requiresSeparateFinancialApproval: false,
    description:
      "Isolated vault architecture slot for Meta Business templates, restock notifications, and webhook secrets.",
    supportedModels: [],
    defaultModel: null,
  },
  {
    providerId: "email_sms",
    category: "MESSAGING_AUTOMATION",
    name: "Transactional Email & SMS",
    implemented: false,
    statusLabel: "PLANNED HUB SLOT",
    requiresSeparateFinancialApproval: false,
    description:
      "Isolated vault architecture slot for order receipts, OTP delivery, and restock alerts.",
    supportedModels: [],
    defaultModel: null,
  },
  {
    providerId: "courier_logistics",
    category: "COURIER_LOGISTICS",
    name: "Courier & Dispatch APIs",
    implemented: false,
    statusLabel: "PLANNED HUB SLOT",
    requiresSeparateFinancialApproval: false,
    description:
      "Isolated vault architecture slot for automated AWB creation and live courier webhook tracking.",
    supportedModels: [],
    defaultModel: null,
  },
  {
    providerId: "payments_vault",
    category: "PAYMENTS_FINANCIAL",
    name: "Payment Gateways (Tier-1 Financial)",
    implemented: false,
    statusLabel: "SEPARATE FINANCIAL GOVERNANCE",
    requiresSeparateFinancialApproval: true,
    description:
      "Financial settlement keys remain isolated under dual-control payment governance and are never mixed with AI credentials.",
    supportedModels: [],
    defaultModel: null,
  },
  {
    providerId: "analytics_connectors",
    category: "ANALYTICS_TELEMETRY",
    name: "Analytics & Telemetry Connectors",
    implemented: false,
    statusLabel: "PLANNED HUB SLOT",
    requiresSeparateFinancialApproval: false,
    description:
      "Isolated vault architecture slot for privacy-filtered server-side conversion forwarding.",
    supportedModels: [],
    defaultModel: null,
  },
]);

export function getProviderCatalogEntry(providerId) {
  const clean = String(providerId || "").trim().toLowerCase();
  return (
    INTEGRATION_PROVIDER_CATALOG.find((p) => p.providerId === clean) || null
  );
}
