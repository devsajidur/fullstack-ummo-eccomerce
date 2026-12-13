const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "/api/v1";
const DEFAULT_TIMEOUT_MS = 8000;

let accessToken = null;
export const setAccessToken = (token) => {
  accessToken = token;
};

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
  const response = await apiClient.post("/admin/login", { email, password });
  return response.data;
}

export async function logoutAdminWithServer() {
  const response = await apiClient.post("/admin/logout");
  return response.data;
}

export async function verifyAdminSessionWithServer() {
  const response = await apiClient.get("/admin/session");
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
