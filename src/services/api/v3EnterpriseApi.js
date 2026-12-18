import { apiClient } from "./httpClient";

// Gate 24 — Bulk Product, Variant & Multi-Image Import API
export async function fetchBulkImportTemplate() {
  const { data } = await apiClient.get("/admin/bulk-import/template");
  return data;
}

export async function exportBulkCatalogCsv() {
  const { data } = await apiClient.get("/admin/bulk-import/export");
  return data;
}

export async function fetchBulkImportJobs() {
  const { data } = await apiClient.get("/admin/bulk-import/jobs");
  return data?.jobs || [];
}

export async function previewBulkImportPayload(payload) {
  const { data } = await apiClient.post("/admin/bulk-import/preview", payload);
  return data;
}

export async function executeBulkImportChunkOnServer(payload) {
  const { data } = await apiClient.post("/admin/bulk-import/execute", payload);
  return data;
}

export async function cancelBulkImportJobOnServer(importJobId) {
  const { data } = await apiClient.post("/admin/bulk-import/cancel", { importJobId });
  return data;
}

export async function rollbackBulkImportJobOnServer(importJobId) {
  const { data } = await apiClient.post("/admin/bulk-import/rollback", { importJobId });
  return data;
}

export async function updateVariantStockOnServer(payload) {
  const { data } = await apiClient.post("/admin/variants/stock", payload);
  return data;
}

// Gate 26 & 27 — Variant Waitlist, Consent & Notification Engine API
export async function submitVariantWaitlistToServer(payload) {
  const { data } = await apiClient.post("/waitlist", payload);
  return data;
}

export async function fetchMyWaitlistFromServer() {
  const { data } = await apiClient.get("/waitlist/my");
  return data?.waitlist || [];
}

export async function optOutWaitlistOnServer(payload) {
  const { data } = await apiClient.post("/waitlist/opt-out", payload);
  return data;
}

export async function fetchMyNotificationsFromServer() {
  const { data } = await apiClient.get("/notifications/my");
  return data?.notifications || [];
}

export async function fetchAdminWaitlistDemandFromServer() {
  const { data } = await apiClient.get("/admin/waitlist-demand");
  return data;
}

export async function dispatchNotificationOutboxOnServer(payload = {}) {
  const { data } = await apiClient.post("/admin/notifications/dispatch", payload);
  return data;
}

// Gate 28, 29 & 30 — Bilingual AI Shopping Assistant & AI Admin Center API
export async function sendAiAssistantChatMessage(payload) {
  const { data } = await apiClient.post("/ai/chat", payload);
  return data;
}

export async function fetchAdminAiCenterSnapshot() {
  const { data } = await apiClient.get("/admin/ai-center");
  return data;
}

export async function saveAdminKnowledgeDocument(payload) {
  const { data } = await apiClient.post("/admin/ai-center/knowledge", payload);
  return data;
}

export async function runAdminAiEvaluationSuite() {
  const { data } = await apiClient.post("/admin/ai-center/evaluate", {});
  return data;
}

export async function generateAdminProductAiDraft(productId) {
  const { data } = await apiClient.post("/admin/ai-center/content-draft", { productId });
  return data;
}

export async function updateAdminAiAutomationSettings(payload) {
  const { data } = await apiClient.post("/admin/ai-center/settings", payload);
  return data;
}

// Gate 31 & 33 — Unified Support Tickets, Privacy Export & Analytics/FinOps API
export async function fetchSupportTicketsFromServer() {
  const { data } = await apiClient.get("/support/tickets");
  return data?.tickets || [];
}

export async function createSupportTicketOnServer(payload) {
  const { data } = await apiClient.post("/support/tickets", payload);
  return data;
}

export async function updateSupportTicketOnServer(payload) {
  const { data } = await apiClient.patch("/support/tickets", payload);
  return data;
}

export async function exportMyAccountPrivacyData() {
  const { data } = await apiClient.get("/privacy/my-data");
  return data;
}

export async function emitFirstPartyAnalyticsSignal(payload) {
  try {
    if (
      typeof localStorage !== "undefined" &&
      localStorage.getItem("ummo_analytics_opt_out") === "true"
    ) {
      return { recorded: false };
    }
    const { data } = await apiClient.post("/analytics/signal", payload);
    return data;
  } catch {
    return { recorded: false };
  }
}

export async function fetchAdminAnalyticsAndFinOps() {
  const { data } = await apiClient.get("/admin/analytics-finops");
  return data;
}

// ============================================================================
// V5 — ADMIN-MANAGED AI API & ENCRYPTED INTEGRATION CONTROL CENTER
// ============================================================================
const FRESH_REAUTH_STORAGE_KEY = "ummo_admin_fresh_reauth_token";

export function getStoredFreshReauthToken() {
  try {
    return typeof sessionStorage !== "undefined"
      ? sessionStorage.getItem(FRESH_REAUTH_STORAGE_KEY) || ""
      : "";
  } catch {
    return "";
  }
}

export function saveStoredFreshReauthToken(token = "") {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (token) sessionStorage.setItem(FRESH_REAUTH_STORAGE_KEY, token);
    else sessionStorage.removeItem(FRESH_REAUTH_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function withFreshAuthHeader() {
  const tok = getStoredFreshReauthToken();
  return tok ? { headers: { "X-Fresh-Auth-Token": tok } } : {};
}

export async function fetchAdminIntegrationsSnapshot() {
  const { data } = await apiClient.get(
    "/admin/integrations",
    withFreshAuthHeader()
  );
  return data;
}

export async function reverifyAdminFreshIdentity(payload) {
  const { data } = await apiClient.post(
    "/admin/integrations/reverify-auth",
    payload
  );
  if (data?.freshAuthToken) {
    saveStoredFreshReauthToken(data.freshAuthToken);
  }
  return data;
}

export async function saveAdminProviderCredential(providerId, payload) {
  const { data } = await apiClient.post(
    `/admin/integrations/providers/${encodeURIComponent(providerId)}/credentials`,
    payload,
    withFreshAuthHeader()
  );
  return data;
}

export async function testAdminProviderConnection(providerId, payload = {}) {
  const { data } = await apiClient.post(
    `/admin/integrations/providers/${encodeURIComponent(providerId)}/test`,
    payload,
    withFreshAuthHeader()
  );
  return data;
}

export async function activateAdminProviderCredentialVersion(
  providerId,
  payload
) {
  const { data } = await apiClient.post(
    `/admin/integrations/providers/${encodeURIComponent(providerId)}/activate`,
    payload,
    withFreshAuthHeader()
  );
  return data;
}

export async function revokeAdminProviderCredentialVersion(providerId, payload) {
  const { data } = await apiClient.post(
    `/admin/integrations/providers/${encodeURIComponent(providerId)}/revoke`,
    payload,
    withFreshAuthHeader()
  );
  return data;
}

export async function updateAdminProviderSettingsAndBudgets(
  providerId,
  payload
) {
  const { data } = await apiClient.patch(
    `/admin/integrations/providers/${encodeURIComponent(providerId)}/settings`,
    payload,
    withFreshAuthHeader()
  );
  return data;
}

export async function updateAdminGlobalAiRouting(payload) {
  const { data } = await apiClient.patch(
    "/admin/integrations/routing",
    payload,
    withFreshAuthHeader()
  );
  return data;
}

export async function triggerAdminEmergencyAiDisable(reason = "") {
  const { data } = await apiClient.post(
    "/admin/integrations/emergency-disable",
    { reason }
  );
  return data;
}

export async function exportAdminEncryptedVaultBackup() {
  const { data } = await apiClient.get(
    "/admin/integrations/backup",
    withFreshAuthHeader()
  );
  return data;
}
