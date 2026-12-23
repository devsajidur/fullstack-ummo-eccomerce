import crypto from "node:crypto";
import { getAdminTokenSecret } from "../security.js";
import { timingSafeStringMatch } from "./adminPasswordCrypto.js";
import { V3_COLLECTIONS } from "./v3DomainModel.js";
import {
  buildMaskedCredentialMetadata,
  decryptIntegrationSecret,
  encryptIntegrationSecret,
  isIntegrationsMasterKeyConfigured,
  redactSecretsFromText,
  resolveIntegrationsMasterKeyRing,
  rewrapIntegrationSecretToActiveMasterKey,
  VAULT_CIPHER_ALGORITHM,
} from "./integrationVaultCrypto.js";
import {
  DEFAULT_OPENAI_MODEL,
  estimateWorstCaseOpenAiRequestUsd,
  getOpenAiModelSpec,
  getProviderCatalogEntry,
  INTEGRATION_PROVIDER_CATALOG,
  PROVIDER_BALANCE_UNAVAILABLE_TEXT,
  runOpenAiGroundedChatCompletion,
  testOpenAiConnection,
  validateOpenAiKeySyntax,
} from "./openaiProviderAdapter.js";

export const GLOBAL_ROUTING_DOC_ID = "ai_global_routing";
export const FRESH_AUTH_MAX_AGE_MS = 15 * 60 * 1000; // 15 minutes
export const REAUTH_PROOF_TTL_MS = 10 * 60 * 1000; // 10 minutes

export const FALLBACK_MODES = Object.freeze({
  GROUNDED_CATALOG_AND_FAQ: "GROUNDED_CATALOG_AND_FAQ",
  STRICT_TICKET_ESCALATION: "STRICT_TICKET_ESCALATION",
});

function providerDocId(providerId) {
  return `provider:${String(providerId || "").trim().toLowerCase()}`;
}

function getUtcDayAndMonthKeys(now = new Date()) {
  const iso = now.toISOString();
  return {
    dayKey: iso.slice(0, 10), // YYYY-MM-DD
    monthKey: iso.slice(0, 7), // YYYY-MM
    nowIso: iso,
  };
}

export function createDefaultGlobalRoutingDoc() {
  return {
    _id: GLOBAL_ROUTING_DOC_ID,
    defaultProviderId: "openai",
    paidAiEnabled: false, // Default paid AI to DISABLED
    emergencyDisabled: false,
    emergencyReason: "",
    fallbackMode: FALLBACK_MODES.GROUNDED_CATALOG_AND_FAQ,
    configRevision: 1,
    updatedAt: null,
    updatedBy: "system_default",
  };
}

export function createDefaultProviderDoc(providerId = "openai") {
  const entry = getProviderCatalogEntry(providerId);
  return {
    _id: providerDocId(providerId),
    providerId: String(providerId).toLowerCase(),
    category: entry?.category || "AI_PROVIDERS",
    enabled: false, // Disabled until owner configures & activates
    selectedModel: entry?.defaultModel || DEFAULT_OPENAI_MODEL,
    maxOutputTokens: 360,
    budgets: {
      dailyBudgetUsd: 1.0,
      monthlyBudgetUsd: 5.0,
      safetyMarginPct: 15,
    },
    activeVersion: null,
    stagedVersion: null,
    versions: [],
    providerBalance: {
      available: false,
      balanceUsd: null,
      display: PROVIDER_BALANCE_UNAVAILABLE_TEXT,
      billingUrl:
        entry?.billingConsoleUrl ||
        "https://platform.openai.com/settings/organization/billing/overview",
      checkedAt: null,
    },
    recentErrors: [],
    configRevision: 1,
    updatedAt: null,
    updatedBy: null,
  };
}

/**
 * Issues a short-lived HMAC-signed fresh re-authentication proof token bound to the caller's session.
 */
export function issueFreshReauthProofToken(caller, nowMs = Date.now()) {
  const secret = getAdminTokenSecret();
  if (!secret || !caller?.isAdmin) {
    const err = new Error("AUTH_SECRET is required to issue fresh authentication proof.");
    err.statusCode = 503;
    throw err;
  }
  const payload = {
    purpose: "INTEGRATIONS_FRESH_REAUTH_V5",
    uid: String(caller.uid || ""),
    email: String(caller.email || "").toLowerCase(),
    jti: String(caller.adminSession?.jti || ""),
    iat: nowMs,
    exp: nowMs + REAUTH_PROOF_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`ummo-reauth-v5::${encoded}`)
    .digest("base64url");
  return {
    freshAuthToken: `${encoded}.${sig}`,
    expiresAt: new Date(payload.exp).toISOString(),
    validForSeconds: Math.floor(REAUTH_PROOF_TTL_MS / 1000),
  };
}

export function verifyFreshReauthProofToken(token, caller, nowMs = Date.now()) {
  if (!token || typeof token !== "string" || !token.includes(".")) return false;
  const secret = getAdminTokenSecret();
  if (!secret || !caller?.isAdmin) return false;
  const [encoded, providedSig] = token.split(".");
  if (!encoded || !providedSig) return false;
  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(`ummo-reauth-v5::${encoded}`)
    .digest("base64url");
  if (!timingSafeStringMatch(providedSig, expectedSig)) return false;

  try {
    const decoded = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (decoded?.purpose !== "INTEGRATIONS_FRESH_REAUTH_V5") return false;
    if (!decoded.exp || Number(decoded.exp) <= nowMs) return false;
    if (String(decoded.uid || "") !== String(caller.uid || "")) return false;
    if (
      String(decoded.email || "").toLowerCase() !==
      String(caller.email || "").toLowerCase()
    ) {
      return false;
    }
    if (
      caller.adminSession?.jti &&
      String(decoded.jti || "") !== String(caller.adminSession.jti)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Verifies whether the caller satisfies fresh identity verification for sensitive
 * credential, paid-AI activation, or spend-cap mutations.
 */
export function evaluateFreshAdminAuthStatus(
  caller,
  providedFreshToken = "",
  nowMs = Date.now()
) {
  if (!caller?.isAdmin || caller.isDemoAdmin) {
    return { fresh: false, reason: "NOT_ADMIN", sessionAgeSeconds: null };
  }
  if (providedFreshToken && verifyFreshReauthProofToken(providedFreshToken, caller, nowMs)) {
    return {
      fresh: true,
      method: "REAUTH_PROOF_TOKEN",
      sessionAgeSeconds: caller.adminSession?.iat
        ? Math.max(0, Math.floor((nowMs - Number(caller.adminSession.iat)) / 1000))
        : 0,
    };
  }
  const iat = Number(caller.adminSession?.iat || 0);
  if (iat > 0) {
    const ageMs = Math.max(0, nowMs - iat);
    if (ageMs <= FRESH_AUTH_MAX_AGE_MS) {
      return {
        fresh: true,
        method: "RECENT_SESSION_LOGIN",
        sessionAgeSeconds: Math.floor(ageMs / 1000),
        remainingFreshSeconds: Math.max(
          0,
          Math.floor((FRESH_AUTH_MAX_AGE_MS - ageMs) / 1000)
        ),
      };
    }
    return {
      fresh: false,
      reason: "SESSION_OLDER_THAN_15M",
      sessionAgeSeconds: Math.floor(ageMs / 1000),
    };
  }
  // Explicit server-to-server UMMO_ADMIN_KEY header has no interactive cookie age
  if (caller.authProvider === "ADMIN_KEY") {
    return { fresh: true, method: "SERVER_ADMIN_KEY", sessionAgeSeconds: 0 };
  }
  return { fresh: false, reason: "FRESH_VERIFICATION_MISSING", sessionAgeSeconds: null };
}

export function assertFreshAdminAuthOrThrow(
  caller,
  providedFreshToken = "",
  nowMs = Date.now()
) {
  const status = evaluateFreshAdminAuthStatus(caller, providedFreshToken, nowMs);
  if (!status.fresh) {
    const err = new Error(
      "Fresh administrator identity verification is required for sensitive API key, budget, or paid-AI changes. Please re-verify your identity."
    );
    err.statusCode = 401;
    err.code = "FRESH_AUTH_REQUIRED";
    err.exposeMessage = true;
    throw err;
  }
  return status;
}

/**
 * Records an immutable integration audit log entry with mandatory secret redaction.
 */
export async function recordIntegrationAuditLog(
  db,
  {
    caller,
    providerId = "global",
    action,
    outcome = "SUCCESS",
    credentialVersion = null,
    maskedHint = null,
    summary = "",
    explicitSecrets = [],
  }
) {
  if (!db) return null;
  const nowIso = new Date().toISOString();
  const auditDoc = {
    auditId: `INT-AUD-${Date.now()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`,
    occurredAt: nowIso,
    actorUid: String(caller?.uid || "system"),
    actorEmail: String(caller?.email || "system"),
    actorRole: String(caller?.adminRole || "SYSTEM"),
    providerId: String(providerId || "global").toLowerCase(),
    action: String(action || "INTEGRATION_EVENT"),
    outcome: String(outcome || "SUCCESS"),
    credentialVersion:
      credentialVersion !== null && credentialVersion !== undefined
        ? Number(credentialVersion)
        : null,
    maskedHint: maskedHint ? redactSecretsFromText(maskedHint, explicitSecrets) : null,
    summary: redactSecretsFromText(summary, explicitSecrets).slice(0, 420),
  };

  await db.collection(V3_COLLECTIONS.INTEGRATION_AUDIT_LOGS).insertOne(auditDoc);
  return auditDoc;
}

function sanitizeVersionForAdmin(ver) {
  if (!ver || typeof ver !== "object") return null;
  return {
    version: Number(ver.version),
    credentialId: ver.credentialId,
    status: ver.status,
    maskedHint: ver.maskedHint || "••••••••",
    fingerprint: ver.fingerprint || "",
    cipherAlg: ver.encryptedEnvelope?.alg || VAULT_CIPHER_ALGORITHM,
    keyVersion: ver.encryptedEnvelope?.keyVersion || ver.keyVersion || null,
    hasCiphertext: Boolean(ver.encryptedEnvelope?.ciphertext),
    label: ver.label || "",
    createdAt: ver.createdAt || null,
    createdBy: ver.createdBy || null,
    validatedAt: ver.validatedAt || null,
    validationStatus: ver.validationStatus || "UNTESTED",
    lastTestMessage: ver.lastTestMessage || "",
    lastLatencyMs: ver.lastLatencyMs ?? null,
    activatedAt: ver.activatedAt || null,
    revokedAt: ver.revokedAt || null,
    revokedBy: ver.revokedBy || null,
  };
}

export function computeEffectiveBudgetCaps(budgets = {}) {
  const dailyBudgetUsd = Math.max(0, Number(budgets.dailyBudgetUsd ?? 1.0));
  const monthlyBudgetUsd = Math.max(0, Number(budgets.monthlyBudgetUsd ?? 5.0));
  const safetyMarginPct = Math.min(
    50,
    Math.max(0, Number(budgets.safetyMarginPct ?? 15))
  );
  const factor = (100 - safetyMarginPct) / 100;
  return {
    dailyBudgetUsd: Number(dailyBudgetUsd.toFixed(4)),
    monthlyBudgetUsd: Number(monthlyBudgetUsd.toFixed(4)),
    safetyMarginPct,
    effectiveDailyAdmissionCapUsd: Number((dailyBudgetUsd * factor).toFixed(6)),
    effectiveMonthlyAdmissionCapUsd: Number(
      (monthlyBudgetUsd * factor).toFixed(6)
    ),
    budgetVsCreditDisclaimer:
      "Application daily/monthly spend caps limit estimated UMMO inference usage and are NOT a prepaid provider credit balance.",
  };
}

export function getValidatedActiveCredentialEntry(providerDoc) {
  if (!providerDoc || !providerDoc.activeVersion) return null;
  const activeVerObj = (providerDoc.versions || []).find(
    (v) =>
      Number(v.version) === Number(providerDoc.activeVersion) &&
      v.status === "ACTIVE" &&
      v.encryptedEnvelope
  );
  if (!activeVerObj || activeVerObj.validationStatus !== "VALID") return null;
  return activeVerObj;
}

export function hasValidatedActiveCredential(providerDoc) {
  return Boolean(getValidatedActiveCredentialEntry(providerDoc));
}

export function isProviderEffectivelyEnabled(providerDoc, catalogEntry) {
  if (!providerDoc) return false;
  if (catalogEntry && !catalogEntry.implemented) return false;
  if (providerDoc.explicitlyDisabled === true) return false;
  if (providerDoc.enabled === true) return true;
  return hasValidatedActiveCredential(providerDoc);
}

export function isEmergencyDisableCurrentlyActive(routingDoc, defaultProviderDoc) {
  if (!routingDoc?.emergencyDisabled) return false;
  const activeVer = getValidatedActiveCredentialEntry(defaultProviderDoc);
  if (!activeVer) return true;
  const keyActivatedMs = Date.parse(activeVer.activatedAt || activeVer.createdAt || "");
  const routingUpdatedMs = Date.parse(routingDoc.updatedAt || "");
  if (
    Number.isFinite(keyActivatedMs) &&
    Number.isFinite(routingUpdatedMs) &&
    keyActivatedMs > routingUpdatedMs
  ) {
    return false;
  }
  return true;
}

export function isPaidAiEffectivelyAuthorized(
  routingDoc,
  defaultProviderDoc,
  defaultCatalogEntry
) {
  if (isEmergencyDisableCurrentlyActive(routingDoc, defaultProviderDoc)) {
    return false;
  }
  if (routingDoc?.explicitlyDisabledPaidAi === true) {
    return false;
  }
  if (routingDoc?.paidAiEnabled === true) {
    return true;
  }
  // Paid AI stays OFF ($0.00 spend) by default unless an authorized owner has explicitly
  // validated & activated a live API credential for the default provider.
  return (
    hasValidatedActiveCredential(defaultProviderDoc) &&
    isProviderEffectivelyEnabled(defaultProviderDoc, defaultCatalogEntry)
  );
}

export function projectProviderForAdminResponse(
  providerDoc,
  catalogEntry,
  usageSummary,
  env = process.env
) {
  const doc = providerDoc || createDefaultProviderDoc(catalogEntry.providerId);
  const safeVersions = Array.isArray(doc.versions)
    ? doc.versions.map(sanitizeVersionForAdmin).filter(Boolean)
    : [];
  const activeCred =
    doc.activeVersion !== null && doc.activeVersion !== undefined
      ? safeVersions.find((v) => v.version === Number(doc.activeVersion)) || null
      : null;
  const stagedCred =
    doc.stagedVersion !== null && doc.stagedVersion !== undefined
      ? safeVersions.find((v) => v.version === Number(doc.stagedVersion)) || null
      : null;

  let activeCredentialDecryptable = null;
  let decryptFailureCode = null;
  const rawActiveObj =
    doc.activeVersion !== null && doc.activeVersion !== undefined
      ? (doc.versions || []).find(
          (v) =>
            Number(v.version) === Number(doc.activeVersion) &&
            v.status === "ACTIVE" &&
            v.encryptedEnvelope
        )
      : null;
  if (rawActiveObj && isIntegrationsMasterKeyConfigured(env)) {
    try {
      let probe = decryptIntegrationSecret(
        rawActiveObj.encryptedEnvelope,
        {
          providerId: catalogEntry.providerId,
          category: doc.category || catalogEntry.category || "AI_PROVIDERS",
          credentialId: rawActiveObj.credentialId,
          version: rawActiveObj.version,
        },
        env
      );
      activeCredentialDecryptable = Boolean(probe);
      probe = "";
    } catch (err) {
      activeCredentialDecryptable = false;
      decryptFailureCode = err?.code || "CREDENTIAL_AUTH_DECRYPT_FAILED";
    }
  }

  return {
    providerId: catalogEntry.providerId,
    category: catalogEntry.category,
    name: catalogEntry.name,
    implemented: catalogEntry.implemented,
    statusLabel: catalogEntry.statusLabel,
    requiresSeparateFinancialApproval: Boolean(
      catalogEntry.requiresSeparateFinancialApproval
    ),
    description: catalogEntry.description,
    supportedModels: catalogEntry.supportedModels || [],
    defaultModel: catalogEntry.defaultModel,
    billingConsoleUrl: catalogEntry.billingConsoleUrl || null,
    enabled: isProviderEffectivelyEnabled(doc, catalogEntry),
    selectedModel: doc.selectedModel || catalogEntry.defaultModel,
    maxOutputTokens: Number(doc.maxOutputTokens || 360),
    configRevision: Number(doc.configRevision || 1),
    budgets: computeEffectiveBudgetCaps(doc.budgets),
    providerBalance: {
      available: Boolean(doc.providerBalance?.available),
      balanceUsd:
        doc.providerBalance?.available &&
        Number.isFinite(doc.providerBalance?.balanceUsd)
          ? Number(doc.providerBalance.balanceUsd)
          : null,
      display:
        doc.providerBalance?.display || PROVIDER_BALANCE_UNAVAILABLE_TEXT,
      billingUrl:
        catalogEntry.billingConsoleUrl ||
        "https://platform.openai.com/settings/organization/billing/overview",
      checkedAt: doc.providerBalance?.checkedAt || null,
    },
    usage: usageSummary || {
      today: {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        successfulRequests: 0,
        failedRequests: 0,
        fallbackRequests: 0,
      },
      month: {
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        successfulRequests: 0,
        failedRequests: 0,
        fallbackRequests: 0,
      },
    },
    activeVersion: doc.activeVersion ?? null,
    stagedVersion: doc.stagedVersion ?? null,
    activeCredential: activeCred,
    activeCredentialDecryptable,
    decryptFailureCode,
    stagedCredential: stagedCred,
    versions: safeVersions,
    recentErrors: Array.isArray(doc.recentErrors)
      ? doc.recentErrors.slice(0, 15)
      : [],
    updatedAt: doc.updatedAt || null,
    updatedBy: doc.updatedBy || null,
  };
}

export async function loadProviderUsageSummary(
  db,
  providerId = "openai",
  now = new Date()
) {
  const emptyBucket = () => ({
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    estimatedCostUsd: 0,
    successfulRequests: 0,
    failedRequests: 0,
    fallbackRequests: 0,
  });
  if (!db) {
    return { today: emptyBucket(), month: emptyBucket() };
  }
  const { dayKey, monthKey } = getUtcDayAndMonthKeys(now);
  const cleanId = String(providerId || "openai").toLowerCase();
  const [dayDoc, monthDoc] = await Promise.all([
    db
      .collection(V3_COLLECTIONS.INTEGRATION_USAGE_LEDGER)
      .findOne({ ledgerKey: `day:${cleanId}:${dayKey}` }),
    db
      .collection(V3_COLLECTIONS.INTEGRATION_USAGE_LEDGER)
      .findOne({ ledgerKey: `month:${cleanId}:${monthKey}` }),
  ]);

  const normalize = (d) =>
    d
      ? {
          promptTokens: Number(d.promptTokens || 0),
          completionTokens: Number(d.completionTokens || 0),
          totalTokens: Number(d.totalTokens || 0),
          estimatedCostUsd: Number(Number(d.estimatedCostUsd || 0).toFixed(6)),
          successfulRequests: Number(d.successfulRequests || 0),
          failedRequests: Number(d.failedRequests || 0),
          fallbackRequests: Number(d.fallbackRequests || 0),
        }
      : emptyBucket();

  return {
    dayKey,
    monthKey,
    today: normalize(dayDoc),
    month: normalize(monthDoc),
  };
}

/**
 * Loads the complete masked Integration Control Center snapshot directly from MongoDB
 * without exposing any decrypted or raw ciphertext secrets.
 */
export async function getAdminIntegrationsSnapshot(
  db,
  caller,
  providedFreshToken = "",
  env = process.env
) {
  const ring = resolveIntegrationsMasterKeyRing(env);
  const freshStatus = evaluateFreshAdminAuthStatus(caller, providedFreshToken);

  const [routingDoc, storedDocs, auditLogs, openAiUsage] = db
    ? await Promise.all([
        db
          .collection(V3_COLLECTIONS.INTEGRATION_CREDENTIALS)
          .findOne({ _id: GLOBAL_ROUTING_DOC_ID }),
        db
          .collection(V3_COLLECTIONS.INTEGRATION_CREDENTIALS)
          .find({ category: { $exists: true } })
          .limit(30)
          .toArray(),
        db
          .collection(V3_COLLECTIONS.INTEGRATION_AUDIT_LOGS)
          .find({})
          .sort({ occurredAt: -1 })
          .limit(60)
          .toArray(),
        loadProviderUsageSummary(db, "openai"),
      ])
    : [null, [], [], await loadProviderUsageSummary(null, "openai")];

  const docMap = new Map(
    (storedDocs || []).map((d) => [String(d.providerId || "").toLowerCase(), d])
  );
  const routing = {
    ...createDefaultGlobalRoutingDoc(),
    ...(routingDoc || {}),
  };

  const providers = INTEGRATION_PROVIDER_CATALOG.map((entry) =>
    projectProviderForAdminResponse(
      docMap.get(entry.providerId) || null,
      entry,
      entry.providerId === "openai" ? openAiUsage : undefined
    )
  );

  const defaultProviderId = routing.defaultProviderId || "openai";
  const defaultEntry = getProviderCatalogEntry(defaultProviderId);
  const defaultProviderDoc = docMap.get(defaultProviderId) || null;
  const effectiveEmergency = isEmergencyDisableCurrentlyActive(
    routingDoc,
    defaultProviderDoc
  );
  const effectivePaidAi = isPaidAiEffectivelyAuthorized(
    routingDoc,
    defaultProviderDoc,
    defaultEntry
  );

  return {
    masterKeyStatus: {
      configured: ring.configured,
      activeKeyVersion: ring.activeKeyVersion,
      availableKeyVersions: ring.availableKeyVersions,
      cipherAlgorithm: VAULT_CIPHER_ALGORITHM,
      separatedFromDatabase: true,
    },
    freshAuthStatus: freshStatus,
    routing: {
      defaultProviderId,
      paidAiEnabled: effectivePaidAi,
      emergencyDisabled: effectiveEmergency,
      emergencyReason: routing.emergencyReason || "",
      fallbackMode:
        routing.fallbackMode || FALLBACK_MODES.GROUNDED_CATALOG_AND_FAQ,
      configRevision: Number(routing.configRevision || 1),
      updatedAt: routing.updatedAt || null,
      updatedBy: routing.updatedBy || null,
    },
    providers,
    auditLogs: auditLogs || [],
  };
}

async function saveProviderDocOptimistic(db, nextDoc, expectedRevision = null) {
  const col = db.collection(V3_COLLECTIONS.INTEGRATION_CREDENTIALS);
  const existing = await col.findOne({ _id: nextDoc._id });

  if (!existing) {
    if (
      expectedRevision !== null &&
      expectedRevision !== undefined &&
      Number(expectedRevision) > 1
    ) {
      const err = new Error(
        "Concurrent credential modification detected. Reload provider state and retry."
      );
      err.statusCode = 409;
      err.code = "CONCURRENT_ROTATION_CONFLICT";
      err.exposeMessage = true;
      throw err;
    }
    const toInsert = {
      ...nextDoc,
      configRevision: 1,
    };
    try {
      await col.insertOne(toInsert);
      return toInsert;
    } catch (dupErr) {
      if (dupErr?.code === 11000) {
        const err = new Error(
          "Concurrent credential initialization detected. Please retry."
        );
        err.statusCode = 409;
        err.code = "CONCURRENT_ROTATION_CONFLICT";
        err.exposeMessage = true;
        throw err;
      }
      throw dupErr;
    }
  }

  const currentRev = Number(existing.configRevision || 1);
  if (
    expectedRevision !== null &&
    expectedRevision !== undefined &&
    Number(expectedRevision) !== currentRev
  ) {
    const err = new Error(
      `Concurrent credential modification detected (expected revision ${expectedRevision}, found ${currentRev}).`
    );
    err.statusCode = 409;
    err.code = "CONCURRENT_ROTATION_CONFLICT";
    err.exposeMessage = true;
    throw err;
  }

  const nextRev = currentRev + 1;
  const payload = { ...nextDoc, configRevision: nextRev };
  delete payload._id;

  const upd = await col.updateOne(
    { _id: nextDoc._id, configRevision: currentRev },
    { $set: payload }
  );
  if (!upd || upd.matchedCount === 0) {
    const err = new Error(
      "Concurrent credential rotation conflict detected across serverless instances. Previous active key was preserved safely."
    );
    err.statusCode = 409;
    err.code = "CONCURRENT_ROTATION_CONFLICT";
    err.exposeMessage = true;
    throw err;
  }
  return { _id: nextDoc._id, ...payload };
}

/**
 * Adds or replaces an encrypted provider API credential in MongoDB without redeploy.
 * Supports safe staging or atomic validate-before-activate so an invalid replacement
 * NEVER overwrites or breaks an existing valid active credential.
 */
export async function saveOrReplaceProviderCredential(
  db,
  {
    providerId,
    rawApiKey,
    label = "",
    activationMode = "VALIDATE_AND_ACTIVATE", // "STAGE_ONLY" | "VALIDATE_AND_ACTIVATE" | "ACTIVATE_IMMEDIATELY"
    revokePrevious = false,
    expectedRevision = null,
    caller,
    fetchImpl,
    env = process.env,
  }
) {
  const entry = getProviderCatalogEntry(providerId);
  if (!entry) {
    const err = new Error(`Unknown integration provider: "${providerId}".`);
    err.statusCode = 404;
    err.code = "UNKNOWN_PROVIDER";
    err.exposeMessage = true;
    throw err;
  }
  if (!entry.implemented) {
    const err = new Error(
      `${entry.name} adapter is planned and not yet implemented. Only verified backend adapters may store active credentials.`
    );
    err.statusCode = 501;
    err.code = "PROVIDER_NOT_IMPLEMENTED";
    err.exposeMessage = true;
    throw err;
  }

  const cleanKey = String(rawApiKey || "").trim();
  if (entry.providerId === "openai") {
    const syntax = validateOpenAiKeySyntax(cleanKey);
    if (!syntax.valid) {
      await recordIntegrationAuditLog(db, {
        caller,
        providerId: entry.providerId,
        action: "CREDENTIAL_SAVE_REJECTED_SYNTAX",
        outcome: "REJECTED",
        summary: syntax.reason,
        explicitSecrets: [cleanKey],
      });
      const err = new Error(syntax.reason);
      err.statusCode = 400;
      err.code = "INVALID_KEY_SYNTAX";
      err.exposeMessage = true;
      throw err;
    }
  }

  const col = db.collection(V3_COLLECTIONS.INTEGRATION_CREDENTIALS);
  const existing =
    (await col.findOne({ _id: providerDocId(entry.providerId) })) ||
    createDefaultProviderDoc(entry.providerId);

  const maxExistingVer = (existing.versions || []).reduce(
    (max, v) => Math.max(max, Number(v.version || 0)),
    0
  );
  const nextVersionNum = maxExistingVer + 1;
  const credentialId = `CRED-${entry.providerId.toUpperCase()}-V${nextVersionNum}-${crypto
    .randomBytes(3)
    .toString("hex")
    .toUpperCase()}`;

  // Encrypt secret with AES-256-GCM + unique IV + HKDF salt + AAD context binding
  const encryptedEnvelope = encryptIntegrationSecret(
    cleanKey,
    {
      providerId: entry.providerId,
      category: entry.category,
      credentialId,
      version: nextVersionNum,
    },
    env
  );
  // Self-verify round-trip decryption before persisting to MongoDB
  const roundTripCheck = decryptIntegrationSecret(
    encryptedEnvelope,
    {
      providerId: entry.providerId,
      category: entry.category,
      credentialId,
      version: nextVersionNum,
    },
    env
  );
  if (roundTripCheck !== cleanKey) {
    const err = new Error("Encryption self-check failed before database save.");
    err.statusCode = 500;
    err.code = "VAULT_SELF_CHECK_FAILED";
    throw err;
  }
  const { maskedHint, fingerprint } = buildMaskedCredentialMetadata(cleanKey, env);
  const nowIso = new Date().toISOString();

  let validationStatus = "UNTESTED";
  let validatedAt = null;
  let lastTestMessage = "";
  let lastLatencyMs = null;
  let nextBalance = existing.providerBalance;

  if (activationMode === "VALIDATE_AND_ACTIVATE") {
    const testRes = await testOpenAiConnection({
      apiKey: cleanKey,
      model: existing.selectedModel || entry.defaultModel,
      fetchImpl,
    });
    if (!testRes.ok) {
      const errEntry = {
        occurredAt: nowIso,
        code: testRes.errorCode || "OPENAI_VALIDATION_FAILED",
        httpStatus: testRes.httpStatus || 400,
        message: testRes.message,
        fallbackUsed: false,
      };
      // Persist error diagnostic safely WITHOUT replacing or touching activeVersion!
      const untouchedWithError = {
        ...existing,
        recentErrors: [errEntry, ...(existing.recentErrors || [])].slice(0, 20),
        updatedAt: nowIso,
      };
      await saveProviderDocOptimistic(db, untouchedWithError, expectedRevision);
      await recordIntegrationAuditLog(db, {
        caller,
        providerId: entry.providerId,
        action: "CREDENTIAL_VALIDATION_FAILED",
        outcome: "FAILED",
        credentialVersion: nextVersionNum,
        maskedHint,
        summary: `Rejected new key (${maskedHint}): ${testRes.message}. Previous active key preserved.`,
        explicitSecrets: [cleanKey],
      });
      const err = new Error(
        `Connection validation failed (${testRes.errorCode}): ${testRes.message}. Existing active credential remains unchanged.`
      );
      err.statusCode = 400;
      err.code = "CREDENTIAL_VALIDATION_FAILED";
      err.exposeMessage = true;
      throw err;
    }

    validationStatus = "VALID";
    validatedAt = nowIso;
    lastTestMessage = testRes.message;
    lastLatencyMs = testRes.latencyMs;
    nextBalance = {
      available: testRes.providerBalanceAvailable,
      balanceUsd: testRes.providerBalanceUsd,
      display: testRes.providerBalanceDisplay,
      billingUrl: testRes.billingUrl,
      checkedAt: nowIso,
    };
  }

  const shouldActivate =
    activationMode === "VALIDATE_AND_ACTIVATE" ||
    activationMode === "ACTIVATE_IMMEDIATELY";

  const updatedPriorVersions = (existing.versions || []).map((v) => {
    if (shouldActivate && v.status === "ACTIVE") {
      return revokePrevious
        ? {
            ...v,
            status: "REVOKED",
            encryptedEnvelope: null,
            revokedAt: nowIso,
            revokedBy: caller?.email || "owner",
          }
        : {
            ...v,
            status: "STANDBY",
          };
    }
    if (!shouldActivate && v.status === "STAGED") {
      return { ...v, status: "STANDBY" };
    }
    return v;
  });

  const newVersionEntry = {
    version: nextVersionNum,
    credentialId,
    status: shouldActivate ? "ACTIVE" : "STAGED",
    encryptedEnvelope,
    keyVersion: encryptedEnvelope.keyVersion,
    maskedHint,
    fingerprint,
    label: String(label || "").replace(/[<>]/g, "").trim().slice(0, 80),
    createdAt: nowIso,
    createdBy: caller?.email || "owner",
    validatedAt,
    validationStatus,
    lastTestMessage,
    lastLatencyMs,
    activatedAt: shouldActivate ? nowIso : null,
    revokedAt: null,
    revokedBy: null,
  };

  const nextDoc = {
    ...existing,
    ...(shouldActivate
      ? { enabled: true, explicitlyDisabled: false }
      : {}),
    activeVersion: shouldActivate ? nextVersionNum : existing.activeVersion,
    stagedVersion: shouldActivate
      ? existing.stagedVersion === existing.activeVersion
        ? null
        : null
      : nextVersionNum,
    versions: [newVersionEntry, ...updatedPriorVersions].slice(0, 15),
    providerBalance: nextBalance,
    updatedAt: nowIso,
    updatedBy: caller?.email || "owner",
  };

  const saved = await saveProviderDocOptimistic(db, nextDoc, expectedRevision);

  if (
    shouldActivate &&
    validationStatus === "VALID" &&
    (caller?.isSuperOwner || caller?.permissions?.["integrations.activate_paid"])
  ) {
    const existingRouting = await col.findOne({ _id: GLOBAL_ROUTING_DOC_ID });
    await col.updateOne(
      { _id: GLOBAL_ROUTING_DOC_ID },
      {
        $set: {
          defaultProviderId: existingRouting?.defaultProviderId || entry.providerId,
          paidAiEnabled: true,
          explicitlyDisabledPaidAi: false,
          emergencyDisabled: false,
          emergencyReason: "",
          fallbackMode:
            existingRouting?.fallbackMode || FALLBACK_MODES.GROUNDED_CATALOG_AND_FAQ,
          configRevision: Number(existingRouting?.configRevision || 1) + 1,
          updatedAt: nowIso,
          updatedBy: caller?.email || "owner",
        },
      },
      { upsert: true }
    );
  }

  await recordIntegrationAuditLog(db, {
    caller,
    providerId: entry.providerId,
    action: shouldActivate ? "CREDENTIAL_SAVED_AND_ACTIVATED" : "CREDENTIAL_STAGED",
    outcome: "SUCCESS",
    credentialVersion: nextVersionNum,
    maskedHint,
    summary: shouldActivate
      ? `Encrypted & activated ${entry.name} credential v${nextVersionNum} (${maskedHint})${
          revokePrevious ? " and revoked prior active version" : ""
        }.`
      : `Encrypted & staged ${entry.name} credential v${nextVersionNum} (${maskedHint}) pending explicit connection test.`,
    explicitSecrets: [cleanKey],
  });

  const usage = await loadProviderUsageSummary(db, entry.providerId);
  return projectProviderForAdminResponse(saved, entry, usage);
}

/**
 * Explicitly tests a stored encrypted credential (staged or active) on demand.
 * Optionally promotes a STAGED credential to ACTIVE atomically upon successful validation.
 */
export async function testStoredProviderCredential(
  db,
  {
    providerId,
    targetVersion = null,
    activateOnSuccess = false,
    revokePrevious = false,
    expectedRevision = null,
    caller,
    fetchImpl,
    env = process.env,
  }
) {
  const entry = getProviderCatalogEntry(providerId);
  if (!entry || !entry.implemented) {
    const err = new Error("Requested provider adapter is not implemented.");
    err.statusCode = 501;
    err.code = "PROVIDER_NOT_IMPLEMENTED";
    err.exposeMessage = true;
    throw err;
  }

  const col = db.collection(V3_COLLECTIONS.INTEGRATION_CREDENTIALS);
  const existing = await col.findOne({ _id: providerDocId(entry.providerId) });
  if (!existing || !Array.isArray(existing.versions) || existing.versions.length === 0) {
    const err = new Error(`No stored API credential found for ${entry.name}.`);
    err.statusCode = 404;
    err.code = "CREDENTIAL_NOT_FOUND";
    err.exposeMessage = true;
    throw err;
  }

  const chosenVerNum =
    targetVersion !== null && targetVersion !== undefined
      ? Number(targetVersion)
      : existing.stagedVersion ?? existing.activeVersion;
  const verObj = existing.versions.find((v) => Number(v.version) === Number(chosenVerNum));
  if (!verObj || verObj.status === "REVOKED" || !verObj.encryptedEnvelope) {
    const err = new Error(
      `Credential version v${chosenVerNum} is missing or has been revoked.`
    );
    err.statusCode = 400;
    err.code = "CREDENTIAL_VERSION_UNAVAILABLE";
    err.exposeMessage = true;
    throw err;
  }

  let decryptedKey = "";
  try {
    decryptedKey = decryptIntegrationSecret(
      verObj.encryptedEnvelope,
      {
        providerId: entry.providerId,
        category: existing.category || entry.category || "AI_PROVIDERS",
        credentialId: verObj.credentialId,
        version: verObj.version,
      },
      env
    );
  } catch (decErr) {
    const usage = await loadProviderUsageSummary(db, entry.providerId);
    return {
      testResult: {
        ok: false,
        httpStatus: 400,
        errorCode: decErr?.code || "KEY_REQUIRES_RESAVE",
        message:
          "This older saved key can no longer be read by the server. Paste your OpenAI API key once in the box below and tap 'Encrypt & Save Credential'.",
      },
      provider: projectProviderForAdminResponse(existing, entry, usage, env),
    };
  }

  const testRes = await testOpenAiConnection({
    apiKey: decryptedKey,
    model: existing.selectedModel || entry.defaultModel,
    fetchImpl,
  });
  const nowIso = new Date().toISOString();

  const promoteNow = Boolean(activateOnSuccess && testRes.ok);
  const nextVersions = existing.versions.map((v) => {
    if (Number(v.version) === Number(verObj.version)) {
      return {
        ...v,
        status: promoteNow ? "ACTIVE" : v.status,
        validatedAt: nowIso,
        validationStatus: testRes.ok ? "VALID" : "INVALID",
        lastTestMessage: testRes.message,
        lastLatencyMs: testRes.latencyMs,
        ...(promoteNow ? { activatedAt: nowIso } : {}),
      };
    }
    if (promoteNow && v.status === "ACTIVE") {
      return revokePrevious
        ? {
            ...v,
            status: "REVOKED",
            encryptedEnvelope: null,
            revokedAt: nowIso,
            revokedBy: caller?.email || "owner",
          }
        : { ...v, status: "STANDBY" };
    }
    return v;
  });

  const nextRecentErrors = testRes.ok
    ? existing.recentErrors || []
    : [
        {
          occurredAt: nowIso,
          code: testRes.errorCode || "CONNECTION_TEST_FAILED",
          httpStatus: testRes.httpStatus || 502,
          message: testRes.message,
          fallbackUsed: false,
        },
        ...(existing.recentErrors || []),
      ].slice(0, 20);

  const nextDoc = {
    ...existing,
    activeVersion: promoteNow ? verObj.version : existing.activeVersion,
    stagedVersion:
      promoteNow && existing.stagedVersion === verObj.version
        ? null
        : existing.stagedVersion,
    versions: nextVersions,
    providerBalance: {
      available: testRes.providerBalanceAvailable,
      balanceUsd: testRes.providerBalanceUsd,
      display: testRes.providerBalanceDisplay,
      billingUrl: testRes.billingUrl,
      checkedAt: nowIso,
    },
    recentErrors: nextRecentErrors,
    updatedAt: nowIso,
    updatedBy: caller?.email || "owner",
  };

  const saved = await saveProviderDocOptimistic(db, nextDoc, expectedRevision);

  await recordIntegrationAuditLog(db, {
    caller,
    providerId: entry.providerId,
    action: promoteNow
      ? "CREDENTIAL_TESTED_AND_ACTIVATED"
      : "CREDENTIAL_CONNECTION_TESTED",
    outcome: testRes.ok ? "SUCCESS" : "FAILED",
    credentialVersion: verObj.version,
    maskedHint: verObj.maskedHint,
    summary: testRes.message,
    explicitSecrets: [decryptedKey],
  });

  const usage = await loadProviderUsageSummary(db, entry.providerId);
  return {
    testResult: testRes,
    provider: projectProviderForAdminResponse(saved, entry, usage),
  };
}

/**
 * Atomically promotes a standby/staged version to ACTIVE or revokes any version without redeploy.
 */
export async function mutateCredentialVersionLifecycle(
  db,
  {
    providerId,
    version,
    operation, // "ACTIVATE" | "REVOKE"
    revokePrevious = false,
    expectedRevision = null,
    caller,
  }
) {
  const entry = getProviderCatalogEntry(providerId);
  if (!entry || !entry.implemented) {
    const err = new Error("Provider adapter is not implemented.");
    err.statusCode = 501;
    err.code = "PROVIDER_NOT_IMPLEMENTED";
    err.exposeMessage = true;
    throw err;
  }

  const col = db.collection(V3_COLLECTIONS.INTEGRATION_CREDENTIALS);
  const existing = await col.findOne({ _id: providerDocId(entry.providerId) });
  const targetVerNum = Number(version);
  const target = (existing?.versions || []).find(
    (v) => Number(v.version) === targetVerNum
  );
  if (!existing || !target) {
    const err = new Error(`Credential version v${targetVerNum} not found.`);
    err.statusCode = 404;
    err.code = "CREDENTIAL_VERSION_NOT_FOUND";
    err.exposeMessage = true;
    throw err;
  }

  const nowIso = new Date().toISOString();

  if (operation === "ACTIVATE") {
    if (target.status === "REVOKED" || !target.encryptedEnvelope) {
      const err = new Error("Revoked credentials cannot be reactivated.");
      err.statusCode = 400;
      err.code = "CREDENTIAL_ALREADY_REVOKED";
      err.exposeMessage = true;
      throw err;
    }

    const nextVersions = existing.versions.map((v) => {
      if (Number(v.version) === targetVerNum) {
        return { ...v, status: "ACTIVE", activatedAt: nowIso };
      }
      if (v.status === "ACTIVE") {
        return revokePrevious
          ? {
              ...v,
              status: "REVOKED",
              encryptedEnvelope: null,
              revokedAt: nowIso,
              revokedBy: caller?.email || "owner",
            }
          : { ...v, status: "STANDBY" };
      }
      return v;
    });

    const saved = await saveProviderDocOptimistic(
      db,
      {
        ...existing,
        activeVersion: targetVerNum,
        stagedVersion:
          existing.stagedVersion === targetVerNum ? null : existing.stagedVersion,
        versions: nextVersions,
        updatedAt: nowIso,
        updatedBy: caller?.email || "owner",
      },
      expectedRevision
    );

    await recordIntegrationAuditLog(db, {
      caller,
      providerId: entry.providerId,
      action: "CREDENTIAL_VERSION_ACTIVATED",
      outcome: "SUCCESS",
      credentialVersion: targetVerNum,
      maskedHint: target.maskedHint,
      summary: `Activated ${entry.name} credential v${targetVerNum} (${target.maskedHint}).`,
    });

    const usage = await loadProviderUsageSummary(db, entry.providerId);
    return projectProviderForAdminResponse(saved, entry, usage);
  }

  if (operation === "REVOKE") {
    const wasActive = Number(existing.activeVersion) === targetVerNum;
    const nextVersions = existing.versions.map((v) =>
      Number(v.version) === targetVerNum
        ? {
            ...v,
            status: "REVOKED",
            encryptedEnvelope: null, // Cryptographic erasure of ciphertext envelope
            revokedAt: nowIso,
            revokedBy: caller?.email || "owner",
          }
        : v
    );

    const saved = await saveProviderDocOptimistic(
      db,
      {
        ...existing,
        activeVersion: wasActive ? null : existing.activeVersion,
        stagedVersion:
          Number(existing.stagedVersion) === targetVerNum
            ? null
            : existing.stagedVersion,
        enabled: wasActive ? false : existing.enabled,
        ...(wasActive ? { explicitlyDisabled: true } : {}),
        versions: nextVersions,
        updatedAt: nowIso,
        updatedBy: caller?.email || "owner",
      },
      expectedRevision
    );

    await recordIntegrationAuditLog(db, {
      caller,
      providerId: entry.providerId,
      action: "CREDENTIAL_VERSION_REVOKED",
      outcome: "SUCCESS",
      credentialVersion: targetVerNum,
      maskedHint: target.maskedHint,
      summary: `Revoked and erased ciphertext for ${entry.name} credential v${targetVerNum} (${target.maskedHint})${
        wasActive ? "; provider disabled safely" : ""
      }.`,
    });

    const usage = await loadProviderUsageSummary(db, entry.providerId);
    return projectProviderForAdminResponse(saved, entry, usage);
  }

  const err = new Error(`Unsupported lifecycle operation: "${operation}".`);
  err.statusCode = 400;
  err.exposeMessage = true;
  throw err;
}

/**
 * Updates provider model, enable state, maxOutputTokens, and daily/monthly spend caps.
 */
export async function updateProviderSettingsAndBudgets(
  db,
  {
    providerId,
    enabled,
    selectedModel,
    maxOutputTokens,
    dailyBudgetUsd,
    monthlyBudgetUsd,
    safetyMarginPct,
    expectedRevision = null,
    caller,
  }
) {
  const entry = getProviderCatalogEntry(providerId);
  if (!entry || !entry.implemented) {
    const err = new Error("Cannot configure unimplemented provider adapter.");
    err.statusCode = 501;
    err.code = "PROVIDER_NOT_IMPLEMENTED";
    err.exposeMessage = true;
    throw err;
  }

  const col = db.collection(V3_COLLECTIONS.INTEGRATION_CREDENTIALS);
  const existing =
    (await col.findOne({ _id: providerDocId(entry.providerId) })) ||
    createDefaultProviderDoc(entry.providerId);

  if (enabled === true && !existing.activeVersion) {
    const err = new Error(
      `Cannot enable ${entry.name} before saving and activating a valid API credential.`
    );
    err.statusCode = 400;
    err.code = "ACTIVE_CREDENTIAL_REQUIRED";
    err.exposeMessage = true;
    throw err;
  }

  const nextModel =
    selectedModel !== undefined
      ? getOpenAiModelSpec(selectedModel).id
      : existing.selectedModel || entry.defaultModel;

  const nextBudgets = {
    dailyBudgetUsd:
      dailyBudgetUsd !== undefined
        ? Math.max(0, Math.min(10000, Number(dailyBudgetUsd) || 0))
        : Number(existing.budgets?.dailyBudgetUsd ?? 1.0),
    monthlyBudgetUsd:
      monthlyBudgetUsd !== undefined
        ? Math.max(0, Math.min(100000, Number(monthlyBudgetUsd) || 0))
        : Number(existing.budgets?.monthlyBudgetUsd ?? 5.0),
    safetyMarginPct:
      safetyMarginPct !== undefined
        ? Math.min(50, Math.max(0, Number(safetyMarginPct) || 0))
        : Number(existing.budgets?.safetyMarginPct ?? 15),
  };

  if (nextBudgets.dailyBudgetUsd > nextBudgets.monthlyBudgetUsd && nextBudgets.monthlyBudgetUsd > 0) {
    const err = new Error("Daily budget cap cannot exceed monthly budget cap.");
    err.statusCode = 400;
    err.code = "INVALID_BUDGET_HIERARCHY";
    err.exposeMessage = true;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const nextDoc = {
    ...existing,
    enabled:
      enabled !== undefined
        ? Boolean(enabled)
        : isProviderEffectivelyEnabled(existing, entry),
    ...(enabled !== undefined ? { explicitlyDisabled: !enabled } : {}),
    selectedModel: nextModel,
    maxOutputTokens:
      maxOutputTokens !== undefined
        ? Math.max(80, Math.min(600, Number(maxOutputTokens) || 360))
        : Number(existing.maxOutputTokens || 360),
    budgets: nextBudgets,
    updatedAt: nowIso,
    updatedBy: caller?.email || "owner",
  };

  const saved = await saveProviderDocOptimistic(db, nextDoc, expectedRevision);

  await recordIntegrationAuditLog(db, {
    caller,
    providerId: entry.providerId,
    action: "PROVIDER_CONFIG_OR_BUDGET_UPDATED",
    outcome: "SUCCESS",
    credentialVersion: saved.activeVersion,
    summary: `Updated ${entry.name}: enabled=${saved.enabled}, model=${saved.selectedModel}, dailyCap=$${nextBudgets.dailyBudgetUsd.toFixed(
      2
    )}, monthlyCap=$${nextBudgets.monthlyBudgetUsd.toFixed(2)}, safetyMargin=${
      nextBudgets.safetyMarginPct
    }%.`,
  });

  const usage = await loadProviderUsageSummary(db, entry.providerId);
  return projectProviderForAdminResponse(saved, entry, usage);
}

/**
 * Updates global AI routing, paid-AI authorization, fallback policy, or emergency kill switch.
 */
export async function updateGlobalAiRoutingConfig(
  db,
  {
    defaultProviderId,
    paidAiEnabled,
    emergencyDisabled,
    emergencyReason = "",
    fallbackMode,
    caller,
  }
) {
  const col = db.collection(V3_COLLECTIONS.INTEGRATION_CREDENTIALS);
  const existing =
    (await col.findOne({ _id: GLOBAL_ROUTING_DOC_ID })) ||
    createDefaultGlobalRoutingDoc();

  let nextDefault = existing.defaultProviderId || "openai";
  if (defaultProviderId !== undefined) {
    const entry = getProviderCatalogEntry(defaultProviderId);
    if (!entry || !entry.implemented || entry.category !== "AI_PROVIDERS") {
      const err = new Error(
        `Cannot set "${defaultProviderId}" as default AI provider because its adapter is not implemented.`
      );
      err.statusCode = 400;
      err.code = "PROVIDER_NOT_IMPLEMENTED";
      err.exposeMessage = true;
      throw err;
    }
    nextDefault = entry.providerId;
  }

  const nextEmergency =
    emergencyDisabled !== undefined
      ? Boolean(emergencyDisabled)
      : Boolean(existing.emergencyDisabled);
  const nextPaid = nextEmergency
    ? false
    : paidAiEnabled !== undefined
      ? Boolean(paidAiEnabled)
      : Boolean(existing.paidAiEnabled);

  const nextFallback =
    fallbackMode && Object.values(FALLBACK_MODES).includes(fallbackMode)
      ? fallbackMode
      : existing.fallbackMode || FALLBACK_MODES.GROUNDED_CATALOG_AND_FAQ;

  const nowIso = new Date().toISOString();
  const nextRev = Number(existing.configRevision || 1) + 1;
  const nextExplicitDisable =
    nextEmergency || paidAiEnabled === false
      ? true
      : paidAiEnabled === true
        ? false
        : Boolean(existing.explicitlyDisabledPaidAi);
  const nextRouting = {
    defaultProviderId: nextDefault,
    paidAiEnabled: nextPaid,
    explicitlyDisabledPaidAi: nextExplicitDisable,
    emergencyDisabled: nextEmergency,
    emergencyReason: nextEmergency
      ? String(emergencyReason || "Emergency disable triggered by owner")
          .replace(/[<>]/g, "")
          .slice(0, 180)
      : "",
    fallbackMode: nextFallback,
    configRevision: nextRev,
    updatedAt: nowIso,
    updatedBy: caller?.email || "owner",
  };

  await col.updateOne(
    { _id: GLOBAL_ROUTING_DOC_ID },
    { $set: nextRouting },
    { upsert: true }
  );

  if (nextEmergency) {
    // Immediately disable active AI providers in DB so all serverless instances halt outbound calls
    const openAiDoc = await col.findOne({ _id: providerDocId("openai") });
    if (openAiDoc) {
      await col.updateOne(
        { _id: providerDocId("openai") },
        {
          $set: {
            enabled: false,
            explicitlyDisabled: true,
            updatedAt: nowIso,
            updatedBy: caller?.email || "owner",
          },
          $inc: { configRevision: 1 },
        }
      );
    }
  }

  await recordIntegrationAuditLog(db, {
    caller,
    providerId: "global",
    action: nextEmergency
      ? "EMERGENCY_AI_KILL_SWITCH_ENGAGED"
      : "GLOBAL_AI_ROUTING_UPDATED",
    outcome: "SUCCESS",
    summary: nextEmergency
      ? `EMERGENCY DISABLE engaged: all external billable AI calls halted immediately (${nextRouting.emergencyReason}).`
      : `Global AI routing updated: defaultProvider=${nextDefault}, paidAiEnabled=${nextPaid}, fallback=${nextFallback}.`,
  });

  return { _id: GLOBAL_ROUTING_DOC_ID, ...nextRouting };
}

/**
 * Exports an integrity-signed encrypted recovery bundle (NEVER plaintext keys;
 * requires the separate server-side INTEGRATIONS_MASTER_KEY to decrypt) and
 * supports rotating ciphertexts to the active master key version.
 */
export async function exportEncryptedCredentialsBackupBundle(db, caller) {
  const secret = getAdminTokenSecret();
  const docs = await db
    .collection(V3_COLLECTIONS.INTEGRATION_CREDENTIALS)
    .find({})
    .limit(50)
    .toArray();
  const exportedAt = new Date().toISOString();
  const payload = {
    schema: "UMMO_INTEGRATIONS_ENCRYPTED_VAULT_BACKUP_V5",
    exportedAt,
    exportedBy: caller?.email || "owner",
    containsPlaintextSecrets: false,
    documents: docs,
  };
  const canonical = JSON.stringify(payload);
  const signature = secret
    ? crypto
        .createHmac("sha256", secret)
        .update(`vault-backup-v5::${canonical}`)
        .digest("hex")
    : "";

  await recordIntegrationAuditLog(db, {
    caller,
    providerId: "global",
    action: "ENCRYPTED_VAULT_BACKUP_EXPORTED",
    outcome: "SUCCESS",
    summary: `Exported encrypted vault recovery snapshot (${docs.length} document(s), ciphertext-only).`,
  });

  return { bundle: payload, hmacSha256: signature };
}

export async function rotateVaultCiphertextsToActiveMasterKey(
  db,
  caller,
  env = process.env
) {
  const col = db.collection(V3_COLLECTIONS.INTEGRATION_CREDENTIALS);
  const docs = await col.find({ category: { $exists: true } }).limit(30).toArray();
  let rewrappedCount = 0;
  const nowIso = new Date().toISOString();

  for (const doc of docs) {
    if (!Array.isArray(doc.versions)) continue;
    let changed = false;
    const nextVersions = doc.versions.map((ver) => {
      if (!ver.encryptedEnvelope || ver.status === "REVOKED") return ver;
      const res = rewrapIntegrationSecretToActiveMasterKey(
        ver.encryptedEnvelope,
        {
          providerId: doc.providerId,
          category: doc.category,
          credentialId: ver.credentialId,
          version: ver.version,
        },
        env
      );
      if (res.rewrapped) {
        changed = true;
        rewrappedCount += 1;
        return {
          ...ver,
          encryptedEnvelope: res.envelope,
          keyVersion: res.envelope.keyVersion,
        };
      }
      return ver;
    });
    if (changed) {
      await saveProviderDocOptimistic(db, {
        ...doc,
        versions: nextVersions,
        updatedAt: nowIso,
        updatedBy: caller?.email || "owner",
      });
    }
  }

  await recordIntegrationAuditLog(db, {
    caller,
    providerId: "global",
    action: "MASTER_KEY_CIPHERTEXT_REWRAP",
    outcome: "SUCCESS",
    summary: `Re-wrapped ${rewrappedCount} stored credential version(s) to the active INTEGRATIONS_MASTER_KEY version.`,
  });

  return { rewrappedCount };
}

async function recordUsageDelta(
  db,
  providerId,
  {
    promptTokens = 0,
    completionTokens = 0,
    totalTokens = 0,
    estimatedCostUsd = 0,
    successfulRequests = 0,
    failedRequests = 0,
    fallbackRequests = 0,
  },
  now = new Date()
) {
  if (!db) return;
  const { dayKey, monthKey, nowIso } = getUtcDayAndMonthKeys(now);
  const cleanId = String(providerId || "openai").toLowerCase();
  const col = db.collection(V3_COLLECTIONS.INTEGRATION_USAGE_LEDGER);

  const incSpec = {
    promptTokens: Number(promptTokens || 0),
    completionTokens: Number(completionTokens || 0),
    totalTokens: Number(totalTokens || 0),
    estimatedCostUsd: Number(estimatedCostUsd || 0),
    successfulRequests: Number(successfulRequests || 0),
    failedRequests: Number(failedRequests || 0),
    fallbackRequests: Number(fallbackRequests || 0),
  };

  await Promise.all([
    col.updateOne(
      { ledgerKey: `day:${cleanId}:${dayKey}` },
      {
        $set: {
          providerId: cleanId,
          periodType: "DAY",
          dayKey,
          monthKey,
          updatedAt: nowIso,
        },
        $inc: incSpec,
      },
      { upsert: true }
    ),
    col.updateOne(
      { ledgerKey: `month:${cleanId}:${monthKey}` },
      {
        $set: {
          providerId: cleanId,
          periodType: "MONTH",
          dayKey,
          monthKey,
          updatedAt: nowIso,
        },
        $inc: incSpec,
      },
      { upsert: true }
    ),
  ]);
}

/**
 * Dynamic, zero-redeploy runtime inference bridge called by `handleAiShoppingChat`.
 * Reads active provider configuration & spend caps directly from MongoDB,
 * performs conservative pre-request budget admission, executes grounded OpenAI inference
 * when authorized, and falls back safely on disabled state, budget cap, or API failure.
 */
export async function attemptDynamicProviderGroundedInference({
  db,
  userMessage,
  detectedLocale = "en",
  groundedFacts = {},
  fetchImpl,
  env = process.env,
}) {
  if (!db) {
    return {
      executed: false,
      reason: "DB_UNAVAILABLE_FOR_VAULT",
      fallbackMode: FALLBACK_MODES.GROUNDED_CATALOG_AND_FAQ,
      externalCostUsd: 0,
    };
  }

  const col = db.collection(V3_COLLECTIONS.INTEGRATION_CREDENTIALS);
  const routingDoc = await col.findOne({ _id: GLOBAL_ROUTING_DOC_ID });
  const routing = routingDoc || createDefaultGlobalRoutingDoc();

  const fallbackMode =
    routing.fallbackMode || FALLBACK_MODES.GROUNDED_CATALOG_AND_FAQ;

  const activeProviderId = routing.defaultProviderId || "openai";
  const catalogEntry = getProviderCatalogEntry(activeProviderId);
  const providerDoc = await col.findOne({
    _id: providerDocId(activeProviderId),
  });
  if (isEmergencyDisableCurrentlyActive(routingDoc, providerDoc)) {
    return {
      executed: false,
      reason: "EMERGENCY_DISABLED",
      fallbackMode,
      externalCostUsd: 0,
    };
  }
  if (!isPaidAiEffectivelyAuthorized(routingDoc, providerDoc, catalogEntry)) {
    return {
      executed: false,
      reason: "PAID_AI_DISABLED_BY_DEFAULT",
      fallbackMode,
      externalCostUsd: 0,
    };
  }
  if (
    !providerDoc ||
    !isProviderEffectivelyEnabled(providerDoc, catalogEntry) ||
    !providerDoc.activeVersion
  ) {
    return {
      executed: false,
      reason: "PROVIDER_NOT_ENABLED_OR_NO_ACTIVE_KEY",
      fallbackMode,
      externalCostUsd: 0,
    };
  }

  if (!isIntegrationsMasterKeyConfigured(env)) {
    return {
      executed: false,
      reason: "MASTER_KEY_NOT_CONFIGURED",
      fallbackMode,
      externalCostUsd: 0,
    };
  }

  const activeVerObj = (providerDoc.versions || []).find(
    (v) =>
      Number(v.version) === Number(providerDoc.activeVersion) &&
      v.status === "ACTIVE" &&
      v.encryptedEnvelope
  );
  if (!activeVerObj) {
    return {
      executed: false,
      reason: "ACTIVE_CREDENTIAL_MISSING_OR_REVOKED",
      fallbackMode,
      externalCostUsd: 0,
    };
  }

  // Conservative Pre-Request Budget & Safety-Margin Admission Check
  const caps = computeEffectiveBudgetCaps(providerDoc.budgets);
  const usage = await loadProviderUsageSummary(db, activeProviderId);
  const reservation = estimateWorstCaseOpenAiRequestUsd(
    providerDoc.selectedModel || DEFAULT_OPENAI_MODEL,
    `${userMessage} ${JSON.stringify(groundedFacts)}`,
    providerDoc.maxOutputTokens || 360
  );

  if (
    caps.effectiveDailyAdmissionCapUsd <= 0 ||
    caps.effectiveMonthlyAdmissionCapUsd <= 0 ||
    usage.today.estimatedCostUsd + reservation.worstCaseUsd >
      caps.effectiveDailyAdmissionCapUsd ||
    usage.month.estimatedCostUsd + reservation.worstCaseUsd >
      caps.effectiveMonthlyAdmissionCapUsd
  ) {
    await recordUsageDelta(db, activeProviderId, { fallbackRequests: 1 });
    return {
      executed: false,
      reason: "BUDGET_SAFETY_CAP_REACHED",
      fallbackMode,
      externalCostUsd: 0,
    };
  }

  let decryptedKey = "";
  try {
    decryptedKey = decryptIntegrationSecret(
      activeVerObj.encryptedEnvelope,
      {
        providerId: activeProviderId,
        category: providerDoc.category || "AI_PROVIDERS",
        credentialId: activeVerObj.credentialId,
        version: activeVerObj.version,
      },
      env
    );

    const completion = await runOpenAiGroundedChatCompletion({
      apiKey: decryptedKey,
      model: providerDoc.selectedModel || DEFAULT_OPENAI_MODEL,
      userMessage,
      detectedLocale,
      groundedFacts,
      maxOutputTokens: providerDoc.maxOutputTokens || 360,
      fetchImpl,
    });

    await recordUsageDelta(db, activeProviderId, {
      promptTokens: completion.promptTokens,
      completionTokens: completion.completionTokens,
      totalTokens: completion.totalTokens,
      estimatedCostUsd: completion.estimatedCostUsd,
      successfulRequests: 1,
    });

    return {
      executed: true,
      providerId: activeProviderId,
      model: completion.model,
      credentialVersion: activeVerObj.version,
      reply: completion.reply,
      promptTokens: completion.promptTokens,
      completionTokens: completion.completionTokens,
      totalTokens: completion.totalTokens,
      externalCostUsd: completion.estimatedCostUsd,
      latencyMs: completion.latencyMs,
      fallbackMode,
    };
  } catch (err) {
    const nowIso = new Date().toISOString();
    const safeErrMsg = redactSecretsFromText(
      err?.message || "Provider inference failed.",
      [decryptedKey]
    ).slice(0, 240);

    await recordUsageDelta(db, activeProviderId, {
      failedRequests: 1,
      fallbackRequests: 1,
    });

    await col
      .updateOne(
        { _id: providerDocId(activeProviderId) },
        {
          $set: {
            recentErrors: [
              {
                occurredAt: nowIso,
                code: err?.code || "OPENAI_RUNTIME_ERROR",
                httpStatus: err?.statusCode || 502,
                message: safeErrMsg,
                fallbackUsed: true,
              },
              ...(providerDoc.recentErrors || []),
            ].slice(0, 20),
            updatedAt: nowIso,
          },
        }
      )
      .catch(() => {});

    return {
      executed: false,
      reason: "PROVIDER_INFERENCE_ERROR_FALLBACK",
      errorCode: err?.code || "OPENAI_RUNTIME_ERROR",
      fallbackMode,
      externalCostUsd: 0,
    };
  } finally {
    decryptedKey = "";
  }
}

// ============================================================================
// V6 AGENT RUNTIME — provider session acquisition for the tool-calling agent.
// Same vault, same routing doc, same budget admission as the legacy bridge,
// but returns the decrypted key for the duration of ONE agent turn instead of
// running a single grounded completion.
// ============================================================================

export async function recordProviderUsageDelta(db, providerId, delta, now) {
  return recordUsageDelta(db, providerId, delta || {}, now || new Date());
}

export async function recordProviderRuntimeError(db, providerId, err, redactList = []) {
  if (!db) return;
  const col = db.collection(V3_COLLECTIONS.INTEGRATION_CREDENTIALS);
  const providerDoc = await col.findOne({ _id: providerDocId(providerId) });
  const nowIso = new Date().toISOString();
  const message = redactSecretsFromText(
    err?.message || "Provider inference failed.",
    redactList
  ).slice(0, 240);
  await col
    .updateOne(
      { _id: providerDocId(providerId) },
      {
        $set: {
          recentErrors: [
            {
              occurredAt: nowIso,
              code: err?.code || "AGENT_RUNTIME_ERROR",
              httpStatus: err?.statusCode || 502,
              message,
              fallbackUsed: true,
            },
            ...((providerDoc && providerDoc.recentErrors) || []),
          ].slice(0, 20),
          updatedAt: nowIso,
        },
      }
    )
    .catch(() => {});
}

/**
 * Resolves the active provider session for an agent turn.
 * Returns { ok:false, reason, fallbackMode } when ANY gate is closed:
 *   no db, emergency disabled, paid AI disabled (default), provider disabled,
 *   no master key, no active credential, or budget caps already exhausted.
 * Returns { ok:true, ... , apiKey } otherwise. Caller MUST discard apiKey after the turn.
 */
export async function acquireProviderRuntime({ db, env = process.env } = {}) {
  if (!db) {
    return {
      ok: false,
      reason: "DB_UNAVAILABLE_FOR_VAULT",
      fallbackMode: FALLBACK_MODES.GROUNDED_CATALOG_AND_FAQ,
    };
  }
  const col = db.collection(V3_COLLECTIONS.INTEGRATION_CREDENTIALS);
  const routingDoc = await col.findOne({ _id: GLOBAL_ROUTING_DOC_ID });
  const routing = routingDoc || createDefaultGlobalRoutingDoc();
  const fallbackMode =
    routing.fallbackMode || FALLBACK_MODES.GROUNDED_CATALOG_AND_FAQ;

  const providerId = routing.defaultProviderId || "openai";
  const catalogEntry = getProviderCatalogEntry(providerId);
  const providerDoc = await col.findOne({ _id: providerDocId(providerId) });
  if (isEmergencyDisableCurrentlyActive(routingDoc, providerDoc)) {
    return { ok: false, reason: "EMERGENCY_DISABLED", fallbackMode };
  }
  if (!isPaidAiEffectivelyAuthorized(routingDoc, providerDoc, catalogEntry)) {
    return { ok: false, reason: "PAID_AI_DISABLED_BY_DEFAULT", fallbackMode };
  }
  if (
    !providerDoc ||
    !isProviderEffectivelyEnabled(providerDoc, catalogEntry) ||
    !providerDoc.activeVersion
  ) {
    return {
      ok: false,
      reason: "PROVIDER_NOT_ENABLED_OR_NO_ACTIVE_KEY",
      fallbackMode,
    };
  }
  if (!isIntegrationsMasterKeyConfigured(env)) {
    return { ok: false, reason: "MASTER_KEY_NOT_CONFIGURED", fallbackMode };
  }
  const activeVerObj = (providerDoc.versions || []).find(
    (v) =>
      Number(v.version) === Number(providerDoc.activeVersion) &&
      v.status === "ACTIVE" &&
      v.encryptedEnvelope
  );
  if (!activeVerObj) {
    return {
      ok: false,
      reason: "ACTIVE_CREDENTIAL_MISSING_OR_REVOKED",
      fallbackMode,
    };
  }

  const caps = computeEffectiveBudgetCaps(providerDoc.budgets);
  const usage = await loadProviderUsageSummary(db, providerId);
  if (
    caps.effectiveDailyAdmissionCapUsd <= 0 ||
    caps.effectiveMonthlyAdmissionCapUsd <= 0 ||
    usage.today.estimatedCostUsd >= caps.effectiveDailyAdmissionCapUsd ||
    usage.month.estimatedCostUsd >= caps.effectiveMonthlyAdmissionCapUsd
  ) {
    await recordUsageDelta(db, providerId, { fallbackRequests: 1 });
    return { ok: false, reason: "BUDGET_SAFETY_CAP_REACHED", fallbackMode };
  }

  let apiKey = "";
  try {
    apiKey = decryptIntegrationSecret(
      activeVerObj.encryptedEnvelope,
      {
        providerId,
        category: providerDoc.category || "AI_PROVIDERS",
        credentialId: activeVerObj.credentialId,
        version: activeVerObj.version,
      },
      env
    );
  } catch (err) {
    return {
      ok: false,
      reason: "CREDENTIAL_DECRYPT_FAILED",
      errorCode: err?.code || "CREDENTIAL_AUTH_DECRYPT_FAILED",
      fallbackMode,
    };
  }

  return {
    ok: true,
    providerId,
    providerDoc,
    routing,
    apiKey,
    credentialVersion: activeVerObj.version,
    defaultModel: providerDoc.selectedModel || DEFAULT_OPENAI_MODEL,
    maxOutputTokens: providerDoc.maxOutputTokens || 360,
    caps,
    usage,
    fallbackMode,
  };
}

/**
 * Zero-secret, strictly allowlisted runtime health summary for operational diagnostics.
 * Never returns error strings, hints, fingerprints, or secret material.
 */
export async function getSafeAiProviderHealthSummary(db, env = process.env) {
  const rt = await acquireProviderRuntime({ db, env });
  let lastErrorCategory = "NONE";
  if (db) {
    try {
      const pDoc = await db
        .collection(V3_COLLECTIONS.INTEGRATION_CREDENTIALS)
        .findOne({ _id: providerDocId("openai") });
      const latest = Array.isArray(pDoc?.recentErrors) ? pDoc.recentErrors[0] : null;
      if (latest) {
        const code = String(latest.code || "").toLowerCase();
        const msg = String(latest.message || "").toLowerCase();
        const status = Number(latest.httpStatus || 0);
        if (code.includes("insufficient_quota") || msg.includes("current quota") || msg.includes("billing")) {
          lastErrorCategory = "OPENAI_INSUFFICIENT_QUOTA";
        } else if (status === 429 || code.includes("rate_limit")) {
          lastErrorCategory = "OPENAI_RATE_LIMITED";
        } else if ((status === 401 || status === 403) && (msg.includes("scope") || msg.includes("permission"))) {
          lastErrorCategory = "OPENAI_MISSING_SCOPE";
        } else if (status === 401 || code.includes("invalid_api_key")) {
          lastErrorCategory = "OPENAI_INVALID_API_KEY";
        } else if (status === 400 || code.includes("invalid_")) {
          lastErrorCategory = "OPENAI_SCHEMA_OR_PARAM_ERROR";
        } else if (status === 404 || code.includes("model_not_found")) {
          lastErrorCategory = "OPENAI_MODEL_NOT_AVAILABLE";
        } else if (code.includes("timeout")) {
          lastErrorCategory = "OPENAI_TIMEOUT";
        } else if (status >= 500) {
          lastErrorCategory = "OPENAI_UPSTREAM_5XX";
        } else {
          lastErrorCategory = "OPENAI_OTHER_ERROR";
        }
      }
    } catch {
      lastErrorCategory = "UNKNOWN";
    }
  }
  if (rt.ok) {
    // Discard decrypted key immediately
    rt.apiKey = "";
  }
  return {
    liveReady: Boolean(rt.ok),
    gateCategory: rt.ok ? "READY" : String(rt.reason || "NOT_READY"),
    decryptSubCode: !rt.ok && rt.errorCode ? String(rt.errorCode) : null,
    lastErrorCategory,
  };
}
