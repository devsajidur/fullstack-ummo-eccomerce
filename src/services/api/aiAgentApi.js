import { apiClient } from "./httpClient";
import { getCustomerFirebaseIdToken } from "../customerIdToken";

const AGENT_TIMEOUT_MS = 40000; // multi-step tool turns can take longer than a normal API call

async function customerAuthHeaders() {
  const token = await getCustomerFirebaseIdToken();
  return token ? { "X-Firebase-Id-Token": token } : {};
}

// ---------------------------------------------------------------------------
// Customer-facing agent
// ---------------------------------------------------------------------------
export async function sendAiAssistantChatMessage(payload) {
  const headers = await customerAuthHeaders();
  const { data } = await apiClient.post("/ai/chat", payload, {
    headers,
    timeout: AGENT_TIMEOUT_MS,
  });
  return data;
}

export async function reportAiClientActionResults(conversationId, results) {
  const headers = await customerAuthHeaders();
  const { data } = await apiClient.post(
    "/ai/chat/client-result",
    { conversationId, results },
    { headers }
  );
  return data;
}

export async function syncAiConversation(payload) {
  const headers = await customerAuthHeaders();
  const { data } = await apiClient.post("/ai/chat/sync", payload, { headers });
  return data;
}

export async function rateAiConversation(conversationId, rating, comment = "") {
  const headers = await customerAuthHeaders();
  const { data } = await apiClient.post(
    "/ai/chat/rate",
    { conversationId, rating, comment },
    { headers }
  );
  return data;
}

export async function exportMyAiMemory() {
  const headers = await customerAuthHeaders();
  const { data } = await apiClient.get("/ai/memory", { headers });
  return data;
}

export async function deleteMyAiMemory({ includeConversations = false } = {}) {
  const headers = await customerAuthHeaders();
  const { data } = await apiClient.delete(
    `/ai/memory${includeConversations ? "?conversations=1" : ""}`,
    { headers }
  );
  return data;
}

export async function optOutOfAiFollowUps() {
  const headers = await customerAuthHeaders();
  const { data } = await apiClient.post("/ai/followups/opt-out", {}, { headers });
  return data;
}

// ---------------------------------------------------------------------------
// Admin AI Command Center (cookie session + CSRF handled by httpClient)
// ---------------------------------------------------------------------------
export async function fetchAiAgentOverview() {
  const { data } = await apiClient.get("/admin/ai-agent/overview");
  return data;
}

export async function fetchAiAgentConfig() {
  const { data } = await apiClient.get("/admin/ai-agent/config");
  return data;
}

export async function saveAiAgentConfig(config, expectedRevision) {
  const { data } = await apiClient.put("/admin/ai-agent/config", {
    config,
    expectedRevision,
  });
  return data;
}

export async function fetchAiAgentConversations(params = {}) {
  const { data } = await apiClient.get("/admin/ai-agent/conversations", { params });
  return data;
}

export async function fetchAiAgentConversation(conversationId) {
  const { data } = await apiClient.get(
    `/admin/ai-agent/conversations/${encodeURIComponent(conversationId)}`
  );
  return data;
}

export async function actOnAiAgentConversation(conversationId, action, body = {}) {
  const { data } = await apiClient.post(
    `/admin/ai-agent/conversations/${encodeURIComponent(conversationId)}/${action}`,
    body
  );
  return data;
}

export async function fetchAiAgentFeedback() {
  const { data } = await apiClient.get("/admin/ai-agent/feedback");
  return data;
}

export async function fetchAiAgentFollowUps() {
  const { data } = await apiClient.get("/admin/ai-agent/followups");
  return data;
}
