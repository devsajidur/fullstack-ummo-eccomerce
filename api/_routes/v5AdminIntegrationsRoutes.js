import { commitDurableMongoWrite, getFullState, requireDurableMongoDb } from "../db.js";
import {
  asSafeId,
  isLegacyOwnerAuthEnabled,
  parseJsonBody,
  requireAdminPermission,
  requireSuperOwner,
  resolveCaller,
  sendJson,
  verifyAdminPasswordCredentials,
} from "../security.js";
import { verifyFirebaseGoogleIdToken } from "../_services/firebaseIdTokenVerifier.js";
import {
  assertFreshAdminAuthOrThrow,
  exportEncryptedCredentialsBackupBundle,
  getAdminIntegrationsSnapshot,
  issueFreshReauthProofToken,
  mutateCredentialVersionLifecycle,
  recordIntegrationAuditLog,
  rotateVaultCiphertextsToActiveMasterKey,
  saveOrReplaceProviderCredential,
  testStoredProviderCredential,
  updateGlobalAiRoutingConfig,
  updateProviderSettingsAndBudgets,
} from "../_services/integrationCredentialsService.js";

const integrationRateBuckets = new Map();
const MAX_MUTATIONS_PER_5_MIN = 20;
const MAX_CONN_TESTS_PER_5_MIN = 10;

function checkIntegrationRateLimit(key, limit, nowMs = Date.now()) {
  const safeKey = String(key || "anon").slice(0, 140);
  const rec = integrationRateBuckets.get(safeKey);
  const windowMs = 5 * 60 * 1000;
  if (!rec || nowMs - rec.startedAt > windowMs) {
    integrationRateBuckets.set(safeKey, { count: 1, startedAt: nowMs });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (rec.count >= limit) {
    return {
      allowed: false,
      retryAfterSec: Math.max(
        1,
        Math.ceil((rec.startedAt + windowMs - nowMs) / 1000)
      ),
    };
  }
  rec.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

export function resetIntegrationRateLimitsForTest() {
  integrationRateBuckets.clear();
}

function extractFreshAuthToken(req, body = {}) {
  const hdr =
    req?.headers?.["x-fresh-auth-token"] ||
    req?.headers?.["X-Fresh-Auth-Token"] ||
    "";
  if (typeof hdr === "string" && hdr.trim()) return hdr.trim();
  if (typeof body?.freshAuthToken === "string" && body.freshAuthToken.trim()) {
    return body.freshAuthToken.trim();
  }
  return "";
}

export async function handleV5AdminIntegrationsRoutes({
  req,
  res,
  method,
  path,
}) {
  if (!path.startsWith("/admin/integrations")) {
    return false;
  }

  const { state } = await getFullState();
  const caller = resolveCaller(req, state);

  // --------------------------------------------------------------------------
  // 1. GET /admin/integrations — Masked Integration Control Center Snapshot
  // --------------------------------------------------------------------------
  if (path === "/admin/integrations" && method === "GET") {
    if (!requireAdminPermission(req, res, caller, "integrations.view")) {
      return true;
    }
    const db = await requireDurableMongoDb();
    const freshToken = extractFreshAuthToken(req);
    const snapshot = await getAdminIntegrationsSnapshot(db, caller, freshToken);
    sendJson(req, res, 200, { status: "ok", ...snapshot });
    return true;
  }

  // --------------------------------------------------------------------------
  // 2. POST /admin/integrations/reverify-auth — Fresh Identity Verification
  // --------------------------------------------------------------------------
  if (path === "/admin/integrations/reverify-auth") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    if (!requireAdminPermission(req, res, caller, "integrations.view")) {
      return true;
    }

    const rl = checkIntegrationRateLimit(`reauth:${caller.uid || caller.email}`, 10);
    if (!rl.allowed) {
      sendJson(req, res, 429, {
        error: `Too many re-verification attempts. Retry in ${rl.retryAfterSec}s.`,
        code: "RATE_LIMITED",
      });
      return true;
    }

    const { sanitized: body, hadOperator } = await parseJsonBody(req);
    if (hadOperator) {
      sendJson(req, res, 400, { error: "Invalid request payload." });
      return true;
    }

    const db = await requireDurableMongoDb();

    if (typeof body.idToken === "string" && body.idToken.trim()) {
      const verifiedGoogle = await verifyFirebaseGoogleIdToken(body.idToken.trim());
      if (
        String(verifiedGoogle.email || "").toLowerCase() !==
          String(caller.email || "").toLowerCase() ||
        (caller.authProvider === "GOOGLE" &&
          String(verifiedGoogle.uid || "") !== String(caller.uid || ""))
      ) {
        await recordIntegrationAuditLog(db, {
          caller,
          action: "FRESH_REAUTH_IDENTITY_MISMATCH",
          outcome: "DENIED",
          summary: "Re-authentication Google identity did not match active admin session.",
        });
        sendJson(req, res, 403, {
          error: "Re-authentication Google account must match the active administrator session.",
          code: "REAUTH_IDENTITY_MISMATCH",
        });
        return true;
      }
      const proof = issueFreshReauthProofToken(caller);
      await recordIntegrationAuditLog(db, {
        caller,
        action: "FRESH_REAUTH_VERIFIED_GOOGLE",
        outcome: "SUCCESS",
        summary: "Verified fresh Google identity for sensitive integration changes.",
      });
      sendJson(req, res, 200, { status: "ok", ...proof });
      return true;
    }

    if (typeof body.password === "string" && body.password.length > 0) {
      if (!caller.isSuperOwner || !isLegacyOwnerAuthEnabled()) {
        sendJson(req, res, 403, {
          error: "Password re-verification is restricted to transitional SUPER_OWNER login.",
          code: "GOOGLE_REAUTH_REQUIRED",
        });
        return true;
      }
      const okPass = verifyAdminPasswordCredentials(caller.email, body.password);
      if (!okPass) {
        await recordIntegrationAuditLog(db, {
          caller,
          action: "FRESH_REAUTH_PASSWORD_FAILED",
          outcome: "DENIED",
          summary: "Invalid owner password submitted during fresh re-authentication.",
          explicitSecrets: [body.password],
        });
        sendJson(req, res, 401, {
          error: "Invalid owner password.",
          code: "INVALID_REAUTH_CREDENTIALS",
        });
        return true;
      }
      const proof = issueFreshReauthProofToken(caller);
      await recordIntegrationAuditLog(db, {
        caller,
        action: "FRESH_REAUTH_VERIFIED_PASSWORD",
        outcome: "SUCCESS",
        summary: "Verified fresh owner credential for sensitive integration changes.",
        explicitSecrets: [body.password],
      });
      sendJson(req, res, 200, { status: "ok", ...proof });
      return true;
    }

    sendJson(req, res, 400, {
      error: "Provide a fresh verified Google idToken (or owner password) to re-verify identity.",
      code: "MISSING_REAUTH_PROOF",
    });
    return true;
  }

  // --------------------------------------------------------------------------
  // 3. POST/PATCH /admin/integrations/routing — Default Provider, Paid AI & Fallback
  // --------------------------------------------------------------------------
  if (path === "/admin/integrations/routing") {
    if (method !== "POST" && method !== "PATCH") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    if (!requireAdminPermission(req, res, caller, "integrations.activate_paid")) {
      return true;
    }

    const { sanitized: body, hadOperator } = await parseJsonBody(req);
    if (hadOperator) {
      sendJson(req, res, 400, { error: "Invalid routing payload." });
      return true;
    }

    const freshToken = extractFreshAuthToken(req, body);
    assertFreshAdminAuthOrThrow(caller, freshToken);

    let routing;
    await commitDurableMongoWrite(async (db) => {
      routing = await updateGlobalAiRoutingConfig(db, {
        defaultProviderId: body.defaultProviderId,
        paidAiEnabled: body.paidAiEnabled,
        emergencyDisabled: body.emergencyDisabled,
        emergencyReason: body.emergencyReason,
        fallbackMode: body.fallbackMode,
        caller,
      });
    });

    sendJson(req, res, 200, { status: "ok", routing });
    return true;
  }

  // --------------------------------------------------------------------------
  // 4. POST /admin/integrations/emergency-disable — Immediate Global Kill-Switch
  //    (Never blocked by stale fresh-auth timer so an owner can ALWAYS shut off spend immediately!)
  // --------------------------------------------------------------------------
  if (path === "/admin/integrations/emergency-disable") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    if (!requireAdminPermission(req, res, caller, "integrations.activate_paid")) {
      return true;
    }
    const { sanitized: body } = await parseJsonBody(req);
    let routing;
    await commitDurableMongoWrite(async (db) => {
      routing = await updateGlobalAiRoutingConfig(db, {
        paidAiEnabled: false,
        emergencyDisabled: true,
        emergencyReason:
          body?.reason || "Emergency kill-switch triggered from Admin Control Center",
        caller,
      });
    });
    sendJson(req, res, 200, { status: "ok", routing });
    return true;
  }

  // --------------------------------------------------------------------------
  // 5. GET/POST /admin/integrations/backup & /rewrap-master-key (SUPER_OWNER ONLY)
  // --------------------------------------------------------------------------
  if (path === "/admin/integrations/backup" && method === "GET") {
    if (!requireSuperOwner(req, res, caller)) return true;
    const freshToken = extractFreshAuthToken(req);
    assertFreshAdminAuthOrThrow(caller, freshToken);
    const db = await requireDurableMongoDb();
    const backup = await exportEncryptedCredentialsBackupBundle(db, caller);
    sendJson(req, res, 200, { status: "ok", ...backup });
    return true;
  }

  if (path === "/admin/integrations/rewrap-master-key" && method === "POST") {
    if (!requireSuperOwner(req, res, caller)) return true;
    const { sanitized: body } = await parseJsonBody(req);
    const freshToken = extractFreshAuthToken(req, body);
    assertFreshAdminAuthOrThrow(caller, freshToken);
    let out;
    await commitDurableMongoWrite(async (db) => {
      out = await rotateVaultCiphertextsToActiveMasterKey(db, caller);
    });
    sendJson(req, res, 200, { status: "ok", ...out });
    return true;
  }

  // --------------------------------------------------------------------------
  // 6. Provider-Scoped Endpoints: /admin/integrations/providers/:providerId/...
  // --------------------------------------------------------------------------
  const provMatch = path.match(
    /^\/admin\/integrations\/providers\/([a-z0-9_-]+)(?:\/([a-z0-9_-]+))?$/i
  );
  if (provMatch) {
    const providerId = asSafeId(provMatch[1], 40).toLowerCase();
    const subAction = provMatch[2] ? provMatch[2].toLowerCase() : "";

    // 6a. Save / Replace API Credential
    if (subAction === "credentials" && method === "POST") {
      if (!requireAdminPermission(req, res, caller, "integrations.credentials")) {
        return true;
      }
      const rl = checkIntegrationRateLimit(
        `cred-write:${caller.uid || caller.email}`,
        MAX_MUTATIONS_PER_5_MIN
      );
      if (!rl.allowed) {
        sendJson(req, res, 429, {
          error: `Credential write rate limit reached. Retry in ${rl.retryAfterSec}s.`,
          code: "RATE_LIMITED",
        });
        return true;
      }

      const { sanitized: body, hadOperator } = await parseJsonBody(req);
      if (hadOperator) {
        sendJson(req, res, 400, { error: "Disallowed query operators in payload." });
        return true;
      }

      const freshToken = extractFreshAuthToken(req, body);
      assertFreshAdminAuthOrThrow(caller, freshToken);

      let provider;
      await commitDurableMongoWrite(async (db) => {
        provider = await saveOrReplaceProviderCredential(db, {
          providerId,
          rawApiKey: body.apiKey || "",
          label: body.label || "",
          activationMode: body.activationMode || "VALIDATE_AND_ACTIVATE",
          revokePrevious: body.revokePrevious === true,
          expectedRevision: body.expectedRevision ?? null,
          caller,
        });
      });

      sendJson(req, res, 200, { status: "ok", provider });
      return true;
    }

    // 6b. Explicit Connection Test (Active or Staged Credential)
    if (subAction === "test" && method === "POST") {
      if (!requireAdminPermission(req, res, caller, "integrations.test")) {
        return true;
      }
      const rl = checkIntegrationRateLimit(
        `cred-test:${caller.uid || caller.email}`,
        MAX_CONN_TESTS_PER_5_MIN
      );
      if (!rl.allowed) {
        sendJson(req, res, 429, {
          error: `Connection test rate limit reached. Retry in ${rl.retryAfterSec}s.`,
          code: "RATE_LIMITED",
        });
        return true;
      }

      const { sanitized: body, hadOperator } = await parseJsonBody(req);
      if (hadOperator) {
        sendJson(req, res, 400, { error: "Invalid test request payload." });
        return true;
      }

      if (body.activateOnSuccess === true) {
        if (!requireAdminPermission(req, res, caller, "integrations.credentials")) {
          return true;
        }
        const freshToken = extractFreshAuthToken(req, body);
        assertFreshAdminAuthOrThrow(caller, freshToken);
      }

      let out;
      await commitDurableMongoWrite(async (db) => {
        out = await testStoredProviderCredential(db, {
          providerId,
          targetVersion:
            body.version !== undefined && body.version !== null
              ? Number(body.version)
              : null,
          activateOnSuccess: body.activateOnSuccess === true,
          revokePrevious: body.revokePrevious === true,
          expectedRevision: body.expectedRevision ?? null,
          caller,
        });
      });

      sendJson(req, res, 200, { status: "ok", ...out });
      return true;
    }

    // 6c. Activate Standby/Staged Version OR Revoke Version
    if ((subAction === "activate" || subAction === "revoke") && method === "POST") {
      if (!requireAdminPermission(req, res, caller, "integrations.credentials")) {
        return true;
      }
      const { sanitized: body, hadOperator } = await parseJsonBody(req);
      if (hadOperator) {
        sendJson(req, res, 400, { error: "Invalid credential lifecycle payload." });
        return true;
      }
      const freshToken = extractFreshAuthToken(req, body);
      assertFreshAdminAuthOrThrow(caller, freshToken);

      let provider;
      await commitDurableMongoWrite(async (db) => {
        provider = await mutateCredentialVersionLifecycle(db, {
          providerId,
          version: Number(body.version),
          operation: subAction.toUpperCase(),
          revokePrevious: body.revokePrevious === true,
          expectedRevision: body.expectedRevision ?? null,
          caller,
        });
      });

      sendJson(req, res, 200, { status: "ok", provider });
      return true;
    }

    // 6d. Update Provider Model, Enable Toggle & Spend Budgets
    if (
      (subAction === "settings" || subAction === "") &&
      (method === "PATCH" || method === "POST")
    ) {
      const { sanitized: body, hadOperator } = await parseJsonBody(req);
      if (hadOperator) {
        sendJson(req, res, 400, { error: "Invalid settings payload." });
        return true;
      }

      const touchesBudget =
        body.dailyBudgetUsd !== undefined ||
        body.monthlyBudgetUsd !== undefined ||
        body.safetyMarginPct !== undefined;
      const touchesEnableOrModel =
        body.enabled !== undefined ||
        body.selectedModel !== undefined ||
        body.maxOutputTokens !== undefined;

      if (
        touchesBudget &&
        !requireAdminPermission(req, res, caller, "integrations.budgets")
      ) {
        return true;
      }
      if (
        touchesEnableOrModel &&
        !requireAdminPermission(req, res, caller, "integrations.activate_paid")
      ) {
        return true;
      }

      const freshToken = extractFreshAuthToken(req, body);
      assertFreshAdminAuthOrThrow(caller, freshToken);

      let provider;
      await commitDurableMongoWrite(async (db) => {
        provider = await updateProviderSettingsAndBudgets(db, {
          providerId,
          enabled: body.enabled,
          selectedModel: body.selectedModel,
          maxOutputTokens: body.maxOutputTokens,
          dailyBudgetUsd: body.dailyBudgetUsd,
          monthlyBudgetUsd: body.monthlyBudgetUsd,
          safetyMarginPct: body.safetyMarginPct,
          expectedRevision: body.expectedRevision ?? null,
          caller,
        });
      });

      sendJson(req, res, 200, { status: "ok", provider });
      return true;
    }

    sendJson(req, res, 405, { error: "Method not allowed" });
    return true;
  }

  return false;
}
