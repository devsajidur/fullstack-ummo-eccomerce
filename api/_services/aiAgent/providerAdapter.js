import {
  OPENAI_API_BASE_URL,
  estimateOpenAiCostUsd,
  getEffectiveFetch,
  getOpenAiModelSpec,
} from "../openaiProviderAdapter.js";
import { redactSecretsFromText } from "../integrationVaultCrypto.js";

/**
 * Converts normalized Responses-API `instructions` + `input` items into
 * Chat Completions `messages` so any restricted project key (missing `api.responses.write`)
 * or `/v1/responses` parameter mismatch seamlessly executes full multi-step tool calling
 * via `/v1/chat/completions`.
 */
function buildChatCompletionsMessages(instructions, input = []) {
  const messages = [];
  if (instructions) {
    messages.push({ role: "system", content: String(instructions) });
  }
  for (const item of Array.isArray(input) ? input : []) {
    if (!item || typeof item !== "object") continue;
    if (item.type === "function_call") {
      const tc = {
        id: String(item.call_id || item.id || `call_${messages.length}`),
        type: "function",
        function: {
          name: String(item.name || ""),
          arguments: String(item.arguments || "{}"),
        },
      };
      const prev = messages[messages.length - 1];
      if (prev && prev.role === "assistant") {
        prev.tool_calls = [...(prev.tool_calls || []), tc];
      } else {
        messages.push({ role: "assistant", content: null, tool_calls: [tc] });
      }
    } else if (item.type === "function_call_output") {
      messages.push({
        role: "tool",
        tool_call_id: String(item.call_id || ""),
        content: String(item.output ?? "{}"),
      });
    } else if (item.role === "user" || item.role === "assistant" || item.role === "system") {
      messages.push({
        role: item.role,
        content: String(item.content ?? ""),
      });
    }
  }
  return messages;
}

async function generateViaChatCompletions({
  doFetch,
  apiKey,
  spec,
  instructions,
  input,
  tools,
  boundedOut,
  temperature,
  signal,
  startedAt,
}) {
  const body = {
    model: spec.id,
    messages: buildChatCompletionsMessages(instructions, input),
    max_completion_tokens: boundedOut,
    temperature,
  };
  if (tools.length > 0) {
    body.tools = tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));
    body.tool_choice = "auto";
    body.parallel_tool_calls = true;
  }

  const resp = await doFetch(`${OPENAI_API_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${String(apiKey).trim()}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
    signal,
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
    err.code = payload?.error?.code || payload?.error?.type || `OPENAI_HTTP_${resp.status}`;
    err.latencyMs = latencyMs;
    throw err;
  }

  const choice = payload?.choices?.[0] || {};
  const msg = choice.message || {};
  const text = redactSecretsFromText(String(msg.content || "").trim(), [apiKey]);
  const toolCalls = [];
  const outputItems = [];
  if (text) {
    outputItems.push({
      type: "message",
      role: "assistant",
      content: [{ type: "output_text", text }],
    });
  }
  for (const tc of Array.isArray(msg.tool_calls) ? msg.tool_calls : []) {
    if (tc?.type === "function" && tc.function?.name) {
      const callId = String(tc.id || `call_${toolCalls.length + 1}`);
      const name = String(tc.function.name);
      const args = String(tc.function.arguments || "{}");
      toolCalls.push({ callId, name, arguments: args });
      outputItems.push({
        type: "function_call",
        id: callId,
        call_id: callId,
        name,
        arguments: args,
      });
    }
  }

  const promptTokens = Math.max(
    1,
    Number(payload?.usage?.prompt_tokens) ||
      Math.ceil((String(instructions).length + JSON.stringify(input).length) / 4)
  );
  const completionTokens = Math.max(
    0,
    Number(payload?.usage?.completion_tokens) || Math.ceil(text.length / 4)
  );
  return {
    text,
    toolCalls,
    outputItems,
    usage: {
      promptTokens,
      completionTokens,
      totalTokens:
        Number(payload?.usage?.total_tokens) || promptTokens + completionTokens,
    },
    costUsd: estimateOpenAiCostUsd(spec.id, promptTokens, completionTokens),
    model: String(payload?.model || spec.id),
    latencyMs,
    truncated: choice.finish_reason === "length",
  };
}

function shouldFallbackToChatCompletions(status, payload) {
  if (status === 400 || status === 403 || status === 404) return true;
  if (status === 401) {
    const msg = String(payload?.error?.message || "").toLowerCase();
    return msg.includes("scope") || msg.includes("permission") || msg.includes("responses");
  }
  return false;
}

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
    timeoutMs = 18000,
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
      body.parallel_tool_calls = true;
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
        if (shouldFallbackToChatCompletions(resp.status, payload)) {
          return await generateViaChatCompletions({
            doFetch,
            apiKey,
            spec,
            instructions,
            input,
            tools,
            boundedOut,
            temperature,
            signal: controller.signal,
            startedAt,
          });
        }
        const err = new Error(
          redactSecretsFromText(
            payload?.error?.message || `OpenAI HTTP ${resp.status}`,
            [apiKey]
          ).slice(0, 240)
        );
        err.statusCode = resp.status;
        err.code = payload?.error?.code || payload?.error?.type || `OPENAI_HTTP_${resp.status}`;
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
