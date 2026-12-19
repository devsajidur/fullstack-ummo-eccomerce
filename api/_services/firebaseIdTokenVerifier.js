import crypto from "node:crypto";

export const GOOGLE_SECURETOKEN_CERTS_URL =
  "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

export const DEFAULT_FIREBASE_PROJECT_ID = "ummo-eccomerce";

let cachedCerts = null;
let cachedCertsExpiresAtMs = 0;
let customCertProviderForTest = null;

export function getExpectedFirebaseProjectId(env = process.env) {
  const configured = String(
    env?.FIREBASE_PROJECT_ID ||
      env?.VITE_FIREBASE_PROJECT_ID ||
      DEFAULT_FIREBASE_PROJECT_ID
  ).trim();
  return configured || DEFAULT_FIREBASE_PROJECT_ID;
}

export function setFirebaseCertProviderForTest(providerFn = null) {
  customCertProviderForTest =
    typeof providerFn === "function" ? providerFn : null;
  cachedCerts = null;
  cachedCertsExpiresAtMs = 0;
}

function parseMaxAgeSeconds(cacheControlHeader = "") {
  const match = String(cacheControlHeader || "").match(/max-age=(\d+)/i);
  if (!match) return 3600;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 30 ? parsed : 3600;
}

async function fetchGoogleSecureTokenCerts(forceRefresh = false) {
  if (customCertProviderForTest) {
    return await customCertProviderForTest(forceRefresh);
  }
  const now = Date.now();
  if (!forceRefresh && cachedCerts && cachedCertsExpiresAtMs > now + 5000) {
    return cachedCerts;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) {
      const err = new Error(
        `Failed to fetch Firebase public signing certificates (HTTP ${res.status}).`
      );
      err.statusCode = 503;
      err.code = "FIREBASE_CERTS_UNAVAILABLE";
      throw err;
    }
    const certs = await res.json();
    if (!certs || typeof certs !== "object" || Object.keys(certs).length === 0) {
      const err = new Error("Received empty Firebase certificate set.");
      err.statusCode = 503;
      err.code = "FIREBASE_CERTS_INVALID";
      throw err;
    }
    const maxAgeSec = parseMaxAgeSeconds(res.headers.get("cache-control"));
    cachedCerts = certs;
    cachedCertsExpiresAtMs = now + maxAgeSec * 1000;
    return certs;
  } finally {
    clearTimeout(timer);
  }
}

function decodeJwtSegmentJson(segment) {
  const raw = Buffer.from(String(segment || ""), "base64url").toString("utf8");
  return JSON.parse(raw);
}

/**
 * Cryptographically verifies a Firebase Google ID Token (RS256 JWT) server-side.
 * Enforces:
 *  - RS256 signature against Google's X.509 SecureToken certificate for `header.kid`
 *  - `aud === projectId` and `iss === https://securetoken.google.com/<projectId>`
 *  - `exp` (not expired), `iat` & `auth_time` (not in future)
 *  - non-empty `sub` (Firebase UID <= 128 chars)
 *  - `email` present and `email_verified === true`
 *  - `firebase.sign_in_provider === "google.com"` (when `requireGoogleProvider` is true)
 */
export async function verifyFirebaseGoogleIdToken(
  idToken,
  {
    env = process.env,
    nowMs = Date.now(),
    requireGoogleProvider = true,
    requireVerifiedEmail = true,
  } = {}
) {
  if (!idToken || typeof idToken !== "string") {
    const err = new Error("Firebase Google ID token is required.");
    err.statusCode = 401;
    err.code = "ID_TOKEN_MISSING";
    throw err;
  }

  const trimmed = idToken.trim();
  const segments = trimmed.split(".");
  if (segments.length !== 3 || segments.some((s) => !s)) {
    const err = new Error("Malformed Firebase ID token format.");
    err.statusCode = 401;
    err.code = "ID_TOKEN_MALFORMED";
    throw err;
  }

  let header;
  let payload;
  try {
    header = decodeJwtSegmentJson(segments[0]);
    payload = decodeJwtSegmentJson(segments[1]);
  } catch {
    const err = new Error("Unable to decode Firebase ID token claims.");
    err.statusCode = 401;
    err.code = "ID_TOKEN_MALFORMED";
    throw err;
  }

  if (!header || header.alg !== "RS256" || !header.kid || typeof header.kid !== "string") {
    const err = new Error("Firebase ID token must use RS256 with a valid key ID.");
    err.statusCode = 401;
    err.code = "ID_TOKEN_ALG_INVALID";
    throw err;
  }

  let certs = await fetchGoogleSecureTokenCerts(false);
  let publicKeyPem = certs?.[header.kid];
  if (!publicKeyPem) {
    certs = await fetchGoogleSecureTokenCerts(true);
    publicKeyPem = certs?.[header.kid];
  }
  if (!publicKeyPem || typeof publicKeyPem !== "string") {
    const err = new Error("Unknown Firebase signing key identifier (kid).");
    err.statusCode = 401;
    err.code = "ID_TOKEN_KID_UNKNOWN";
    throw err;
  }

  const signingInput = `${segments[0]}.${segments[1]}`;
  const signatureBuf = Buffer.from(segments[2], "base64url");
  let signatureValid = false;
  try {
    const verifier = crypto.createVerify("RSA-SHA256");
    verifier.update(signingInput);
    verifier.end();
    signatureValid = verifier.verify(publicKeyPem, signatureBuf);
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    const err = new Error("Firebase ID token cryptographic signature verification failed.");
    err.statusCode = 401;
    err.code = "ID_TOKEN_SIGNATURE_INVALID";
    throw err;
  }

  const expectedProjectId = getExpectedFirebaseProjectId(env);
  const expectedIssuer = `https://securetoken.google.com/${expectedProjectId}`;
  const nowSec = Math.floor(Number(nowMs) / 1000);
  const clockSkewSec = 60;

  if (payload?.aud !== expectedProjectId) {
    const err = new Error("Firebase ID token audience (aud) mismatch.");
    err.statusCode = 401;
    err.code = "ID_TOKEN_AUD_MISMATCH";
    throw err;
  }

  if (payload?.iss !== expectedIssuer) {
    const err = new Error("Firebase ID token issuer (iss) mismatch.");
    err.statusCode = 401;
    err.code = "ID_TOKEN_ISS_MISMATCH";
    throw err;
  }

  const expSec = Number(payload?.exp || 0);
  const iatSec = Number(payload?.iat || 0);
  const authTimeSec = Number(payload?.auth_time || iatSec || 0);

  if (!Number.isFinite(expSec) || expSec <= nowSec - clockSkewSec) {
    const err = new Error("Firebase ID token has expired. Please sign in again.");
    err.statusCode = 401;
    err.code = "ID_TOKEN_EXPIRED";
    throw err;
  }

  if (!Number.isFinite(iatSec) || iatSec > nowSec + clockSkewSec) {
    const err = new Error("Firebase ID token issued-at (iat) timestamp is invalid.");
    err.statusCode = 401;
    err.code = "ID_TOKEN_IAT_INVALID";
    throw err;
  }

  if (Number.isFinite(authTimeSec) && authTimeSec > nowSec + clockSkewSec) {
    const err = new Error("Firebase ID token auth_time timestamp is invalid.");
    err.statusCode = 401;
    err.code = "ID_TOKEN_AUTHTIME_INVALID";
    throw err;
  }

  const uid = typeof payload?.sub === "string" ? payload.sub.trim() : "";
  if (!uid || uid.length > 128) {
    const err = new Error("Firebase ID token subject (UID) is missing or invalid.");
    err.statusCode = 401;
    err.code = "ID_TOKEN_UID_INVALID";
    throw err;
  }

  const email =
    typeof payload?.email === "string" ? payload.email.trim().toLowerCase() : "";
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (requireVerifiedEmail && (!email || !emailRegex.test(email))) {
    const err = new Error("Google account email claim is missing or invalid.");
    err.statusCode = 401;
    err.code = "ID_TOKEN_EMAIL_INVALID";
    throw err;
  }

  if (requireVerifiedEmail && payload?.email_verified !== true) {
    const err = new Error("Google account email must be verified.");
    err.statusCode = 403;
    err.code = "GOOGLE_EMAIL_UNVERIFIED";
    throw err;
  }

  const signInProvider = String(payload?.firebase?.sign_in_provider || "").trim();
  if (requireGoogleProvider && signInProvider !== "google.com") {
    const err = new Error(
      "Administrator sign-in requires a verified Google OAuth provider session (google.com)."
    );
    err.statusCode = 403;
    err.code = "GOOGLE_PROVIDER_REQUIRED";
    throw err;
  }

  return {
    uid,
    email: emailRegex.test(email) ? email : "",
    emailVerified: payload?.email_verified === true,
    signInProvider: signInProvider || "unknown",
    displayName:
      typeof payload?.name === "string" && payload.name.trim()
        ? payload.name.trim().slice(0, 100)
        : email.split("@")[0],
    photoURL:
      typeof payload?.picture === "string" && payload.picture.startsWith("https://")
        ? payload.picture.trim().slice(0, 350)
        : "",
    iat: iatSec,
    exp: expSec,
    authTime: authTimeSec,
  };
}
