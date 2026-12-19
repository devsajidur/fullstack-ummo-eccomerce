import { verifyFirebaseGoogleIdToken } from "../firebaseIdTokenVerifier.js";

function header(req, name) {
  const v = req.headers?.[name] ?? req.headers?.[name.toLowerCase()];
  return Array.isArray(v) ? String(v[0] || "") : String(v || "");
}

/**
 * Customer identity for the AI agent.
 *
 * The storefront API historically trusts unverified X-User-Uid / X-User-Email headers
 * (any visitor can claim any customer). The agent therefore IGNORES those headers for private data and
 * only treats a caller as a customer when a Firebase ID token is cryptographically verified server-side
 * (signature, issuer, audience, expiry).
 *
 *  - email-based record matching is only allowed when the token's email is verified
 *  - the customer agent never grants admin / staff privileges, even for an admin browser session
 */
export async function resolveVerifiedCustomerCaller(req, state, baseCaller, { env = process.env, nowMs = Date.now() } = {}) {
  const guest = {
    ...baseCaller,
    uid: "",
    email: "",
    emailVerified: false,
    isAuthenticated: false,
    identityVerified: false,
    isAdmin: false,
    isSuperOwner: false,
    isStaffAdmin: false,
    isDemoAdmin: false,
    permissions: {},
    dbUser: null,
    claimedUnverifiedUid: baseCaller?.uid || "",
  };
  const token = header(req, "x-firebase-id-token").trim();
  if (!token) return guest;
  try {
    const v = await verifyFirebaseGoogleIdToken(token, { env, nowMs, requireGoogleProvider: false, requireVerifiedEmail: false });
    const dbUser = (state?.users || []).find((u) => String(u.uid) === String(v.uid)) || null;
    return {
      ...guest,
      uid: v.uid,
      email: v.email || "",
      emailVerified: v.emailVerified === true,
      isAuthenticated: true,
      identityVerified: true,
      authProvider: v.signInProvider,
      dbUser,
    };
  } catch {
    return guest;
  }
}
