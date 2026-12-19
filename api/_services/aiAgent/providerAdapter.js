import {
  OPENAI_API_BASE_URL,
  estimateOpenAiCostUsd,
  getEffectiveFetch,
  getOpenAiModelSpec,
} from "../openaiProviderAdapter.js";
import { redactSecretsFromText } from "../integrationVaultCrypto.js";

/**
 * Provider adapter registry. Only providers with a real, tested tool-calling
 * implementation are registered here — the Admin UI must never advertise others as live.
 *
 * Normalized generate() contract:
 *   input:  { apiKey, model, instructions, input[], tools[], maxOutputTokens, temperature, timeoutMs, fetchImpl }
 *   output: { text, toolCalls:[{callId,name,arguments}], outputItems[], usage, costUsd, model, latencyMs, truncated }
 */
const openAiResponsesAdapter = {
  id: "openai",
  apiStyle: "responses",
  supportsToolCalling: true,
  async generate({
    apiKey,
    model,
    instructions,
    input,
    tools = [],
    maxOutputTokens = 320,
    temperature = 0.3,
    timeoutMs = 14000,
    fetchImpl,
  }) {
    const doFetch = getEffectiveFetch(fetchImpl);
    if (typeof doFetch !== "function") {
      const err = new Error("Server fetch runtime unavailable.");
      err.code = "FETCH_RUNTIME_UNAVAILABLE";
      throw err;
    }
    const spec = getOpenAiModelSpec(model);
    const boundedOut = Math.max(
      64,
      Math.min(spec.maxOutputTokensCap, Number(maxOutputTokens) || 320)
    );

    const body = {
      model: spec.id,
      instructions,
      input,
      max_output_tokens: boundedOut,
      temperature,
      store: false,
    };
    if (tools.length > 0) {
      body.tools = tools.map((t) => ({
        type: "function",
        name: t.name,
        description: t.description,
        parameters: t.parameters,
        strict: false,
      }));
      body.tool_choice = "auto";
      body.parallel_tool_calls = false;
    }

    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await doFetch(`${OPENAI_API_BASE_URL}/responses`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${String(apiKey).trim()}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify(body),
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

      const outputItems = Array.isArray(payload?.output) ? payload.output : [];
      let text = "";
      const toolCalls = [];
      for (const item of outputItems) {
        if (item?.type === "message" && Array.isArray(item.content)) {
          for (const c of item.content) {
            if (c?.type === "output_text" && typeof c.text === "string") {
              text += c.text;
            }
          }
        } else if (item?.type === "function_call") {
          toolCalls.push({
            callId: String(item.call_id || item.id || ""),
            name: String(item.name || ""),
            arguments: String(item.arguments || "{}"),
          });
        }
      }
      if (!text && typeof payload?.output_text === "string") {
        text = payload.output_text;
      }
      text = redactSecretsFromText(String(text).trim(), [apiKey]);

      const promptTokens = Math.max(
        1,
        Number(payload?.usage?.input_tokens) ||
          Math.ceil(
            (String(instructions).length + JSON.stringify(input).length) / 4
          )
      );
      const completionTokens = Math.max(
        0,
        Number(payload?.usage?.output_tokens) || Math.ceil(text.length / 4)
      );
      return {
        text,
        toolCalls,
        outputItems,
        usage: {
          promptTokens,
          completionTokens,
          totalTokens:
            Number(payload?.usage?.total_tokens) ||
            promptTokens + completionTokens,
        },
        costUsd: estimateOpenAiCostUsd(spec.id, promptTokens, completionTokens),
        model: String(payload?.model || spec.id),
        latencyMs,
        truncated:
          payload?.status === "incomplete" &&
          payload?.incomplete_details?.reason === "max_output_tokens",
      };
    } catch (err) {
      if (err?.name === "AbortError") {
        const e = new Error(`Provider inference timed out after ${timeoutMs}ms.`);
        e.code = "PROVIDER_TIMEOUT";
        throw e;
      }
      err.message = redactSecretsFromText(err?.message || "Provider error", [apiKey]);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  },
};

const REGISTRY = Object.freeze({ openai: openAiResponsesAdapter });

export function getProviderAdapter(providerId) {
  return REGISTRY[String(providerId || "").toLowerCase()] || null;
}

export function listImplementedAgentProviders() {
  return Object.values(REGISTRY).map((a) => ({
    providerId: a.id,
    apiStyle: a.apiStyle,
    supportsToolCalling: a.supportsToolCalling,
  }));
}
