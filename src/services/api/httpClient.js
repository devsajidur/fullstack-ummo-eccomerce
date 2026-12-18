const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "/api/v1";
const DEFAULT_TIMEOUT_MS = 12000;
const AUTH_TIMEOUT_MS = 20000;
const ADMIN_CSRF_STORAGE_KEY = "ummo_admin_csrf_token";

let accessToken = null;
export const setAccessToken = (token) => {
  accessToken = token;
};

function readCookieValue(name) {
  try {
    if (typeof document === "undefined" || !document.cookie) return "";
    for (const part of document.cookie.split(";")) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      if (k === name) {
        return decodeURIComponent(part.slice(idx + 1).trim());
      }
    }
  } catch {
    // ignore
  }
  return "";
}

export function saveAdminCsrfToken(token) {
  try {
    if (typeof sessionStorage !== "undefined") {
      if (token) sessionStorage.setItem(ADMIN_CSRF_STORAGE_KEY, String(token));
      else sessionStorage.removeItem(ADMIN_CSRF_STORAGE_KEY);
    }
    if (typeof localStorage !== "undefined") {
      if (token) localStorage.setItem(ADMIN_CSRF_STORAGE_KEY, String(token));
      else localStorage.removeItem(ADMIN_CSRF_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export function getAdminCsrfToken() {
  const fromCookie = readCookieValue("ummo_csrf_token");
  if (fromCookie) return fromCookie;
  try {
    return (
      (typeof sessionStorage !== "undefined" &&
        sessionStorage.getItem(ADMIN_CSRF_STORAGE_KEY)) ||
      (typeof localStorage !== "undefined" &&
        localStorage.getItem(ADMIN_CSRF_STORAGE_KEY)) ||
      ""
    );
  } catch {
    return "";
  }
}

function buildAuthAndSessionHeaders(extraHeaders = {}) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json",
    ...extraHeaders,
  };
  if (accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }
  try {
    if (typeof localStorage !== "undefined") {
      const rawUser = localStorage.getItem("ummo_active_user");
      const activeUser = rawUser ? JSON.parse(rawUser) : null;
      const adminToken =
        (typeof sessionStorage !== "undefined" &&
          sessionStorage.getItem("ummo_admin_session_token")) ||
        localStorage.getItem("ummo_admin_session_token") ||
        "";
      if (activeUser?.uid) {
        headers["X-User-Uid"] = String(activeUser.uid);
      }
      if (activeUser?.email) {
        headers["X-User-Email"] = String(activeUser.email);
      }
      const isCustomerSession =
        activeUser &&
        String(activeUser.role || "").toUpperCase() !== "ADMIN";
      if (adminToken && !isCustomerSession) {
        headers["X-Admin-Token"] = adminToken;
      }
      const csrfToken = getAdminCsrfToken();
      if (csrfToken && !isCustomerSession) {
        headers["X-CSRF-Token"] = csrfToken;
      }
    }
  } catch {
    // ignore storage access errors
  }
  return headers;
}

function buildRequestUrl(path, params) {
  const rawPath = String(path || "");
  const base = rawPath.startsWith("http")
    ? rawPath
    : `${API_BASE_URL.replace(/\/$/, "")}/${rawPath.replace(/^\//, "")}`;
  if (!params || typeof params !== "object") return base;
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) {
      search.set(k, String(v));
    }
  }
  const qs = search.toString();
  if (!qs) return base;
  return `${base}${base.includes("?") ? "&" : "?"}${qs}`;
}

async function request(method, path, body, options = {}) {
  const url = buildRequestUrl(path, options.params);
  const headers = buildAuthAndSessionHeaders(options.headers);
  const timeoutMs = Number(options.timeout || DEFAULT_TIMEOUT_MS);
  const controller =
    typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;

  try {
    const hasBody =
      body !== undefined && method !== "GET" && method !== "HEAD";
    const res = await fetch(url, {
      method,
      headers,
      credentials: "include",
      ...(hasBody ? { body: JSON.stringify(body) } : {}),
      ...(controller ? { signal: controller.signal } : {}),
    });
    const text = await res.text();
    let data = text;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    } else {
      data = {};
    }
    if (!res.ok) {
      const err = new Error(
        (data && typeof data === "object" && (data.error || data.message)) ||
          `Request failed with status code ${res.status}`
      );
      err.status = res.status;
      err.response = { status: res.status, data, headers: res.headers };
      throw err;
    }
    return { data, status: res.status, headers: res.headers };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const apiClient = {
  get: (path, options) => request("GET", path, undefined, options),
  delete: (path, options) => request("DELETE", path, undefined, options),
  post: (path, body, options) => request("POST", path, body, options),
  put: (path, body, options) => request("PUT", path, body, options),
  patch: (path, body, options) => request("PATCH", path, body, options),
};

export async function loginAdminWithServer(email, password) {
  const response = await apiClient.post(
    "/admin/login",
    { email, password },
    { timeout: AUTH_TIMEOUT_MS }
  );
  if (response.data?.csrfToken) {
    saveAdminCsrfToken(response.data.csrfToken);
  }
  return response.data;
}

export async function loginAdminWithGoogleIdToken(idToken) {
  const response = await apiClient.post(
    "/admin/auth/google",
    { idToken },
    { timeout: AUTH_TIMEOUT_MS }
  );
  if (response.data?.csrfToken) {
    saveAdminCsrfToken(response.data.csrfToken);
  }
  return response.data;
}

export async function fetchAdminAuthConfig() {
  const response = await apiClient.get("/admin/auth/config", {
    timeout: AUTH_TIMEOUT_MS,
  });
  return response.data;
}

export async function logoutAdminWithServer() {
  const response = await apiClient.post("/admin/logout");
  saveAdminCsrfToken("");
  return response.data;
}

export async function verifyAdminSessionWithServer() {
  const response = await apiClient.get("/admin/session", {
    timeout: AUTH_TIMEOUT_MS,
  });
  if (response.data?.csrfToken) {
    saveAdminCsrfToken(response.data.csrfToken);
  }
  return response.data;
}

export async function changeAdminPasswordWithServer(
  currentPassword,
  newPassword
) {
  const response = await apiClient.post("/admin/password", {
    currentPassword,
    newPassword,
  });
  return response.data;
}

export async function fetchAdminRbacSchema() {
  const response = await apiClient.get("/admin/rbac/schema");
  return response.data;
}

export async function fetchAdminRbacStaff() {
  const response = await apiClient.get("/admin/rbac/staff");
  return response.data;
}

export async function inviteAdminStaffMember(payload) {
  const response = await apiClient.post("/admin/rbac/staff", payload);
  return response.data;
}

export async function mutateAdminStaffMember(payload) {
  const response = await apiClient.patch("/admin/rbac/staff", payload);
  return response.data;
}

export async function adjustInventoryStepperWithServer(
  payload,
  idempotencyKey = ""
) {
  const response = await apiClient.post("/admin/inventory/adjust", payload, {
    headers: idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {},
  });
  return response.data;
}

export async function fetchInventoryMovementsWithServer(productId = "") {
  const response = await apiClient.get("/admin/inventory/movements", {
    params: productId ? { productId } : undefined,
  });
  return response.data;
}

export async function updateOrderShippingWithServer(payload) {
  const response = await apiClient.post("/admin/orders/shipping", payload);
  return response.data;
}

export async function fetchReturnsWithServer() {
  const response = await apiClient.get("/returns");
  return response.data;
}

export async function submitReturnRequestWithServer(payload) {
  const response = await apiClient.post("/returns", payload);
  return response.data;
}

export async function processAdminReturnWithServer(payload) {
  const response = await apiClient.patch("/admin/returns", payload);
  return response.data;
}

export async function fetchCustomerPreferencesWithServer(userUid = "") {
  const response = await apiClient.get("/customer/preferences", {
    params: userUid ? { userUid } : undefined,
  });
  return response.data;
}

export async function saveCustomerPreferencesWithServer(payload) {
  const response = await apiClient.put("/customer/preferences", payload);
  return response.data;
}

export async function fetchAdminAuditLogsWithServer() {
  const response = await apiClient.get("/admin/audit-logs");
  return response.data;
}

export async function fetchAdminReportsSummaryWithServer(format = "json") {
  const response = await apiClient.get("/admin/reports/summary", {
    params: { format },
  });
  return response.data;
}
