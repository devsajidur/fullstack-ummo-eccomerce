import crypto from "node:crypto";

export const VAULT_CIPHER_ALGORITHM = "aes-256-gcm";
export const DEFAULT_MASTER_KEY_VERSION = "mk-v1";

/**
 * Patterns matching sensitive API keys, bearer tokens, and secret credentials
 * so they are scrubbed unconditionally from logs, diagnostics, errors, and audit records.
 */
const SECRET_REDACTION_PATTERNS = [
  /\bsk-(?:proj-|svcacct-|live-|test-)?[A-Za-z0-9_-]{10,}\b/g,
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bsk-ant-[A-Za-z0-9_-]{12,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{14,}\b/gi,
  /\bwhsec_[A-Za-z0-9_-]{12,}\b/g,
];

export function redactSecretsFromText(input, explicitSecrets = []) {
  if (input === null || input === undefined) return "";
  let out = String(input);
  for (const rawSecret of explicitSecrets) {
    const s = typeof rawSecret === "string" ? rawSecret.trim() : "";
    if (s.length >= 6) {
      out = out.split(s).join("[REDACTED_SECRET]");
    }
  }
  for (const re of SECRET_REDACTION_PATTERNS) {
    out = out.replace(re, "[REDACTED_API_KEY]");
  }
  return out;
}

/**
 * Parses server-side master encryption key ring from environment variables ONLY.
 * Never reads master keys from MongoDB, store_config, or client requests.
 *
 * Supported env variables:
 *   - INTEGRATIONS_MASTER_KEY (primary active master secret, >= 32 chars or 64 hex chars or 32-byte base64)
 *   - INTEGRATIONS_MASTER_KEY_VERSION (optional version label, defaults to "mk-v1")
 *   - INTEGRATIONS_MASTER_KEY_PREVIOUS (optional previous master secret for seamless key rotation)
 *   - INTEGRATIONS_MASTER_KEY_PREVIOUS_VERSION (defaults to "mk-v0")
 */
export function resolveIntegrationsMasterKeyRing(env = process.env) {
  const activeVersion =
    String(env?.INTEGRATIONS_MASTER_KEY_VERSION || DEFAULT_MASTER_KEY_VERSION)
      .trim()
      .slice(0, 40) || DEFAULT_MASTER_KEY_VERSION;

  const rawPrimary = String(env?.INTEGRATIONS_MASTER_KEY || "").trim();
  const keys = new Map();

  const parseRawKeyMaterial = (raw) => {
    if (!raw) return null;
    if (/^[0-9a-fA-F]{64}$/.test(raw)) {
      return Buffer.from(raw, "hex");
    }
    if (raw.length >= 43 && /^[A-Za-z0-9+/=_-]+$/.test(raw)) {
      try {
        const decoded = Buffer.from(raw, "base64");
        if (decoded.length >= 32) {
          return decoded;
        }
      } catch {
        // fall through to UTF-8 passphrase check
      }
    }
    const utf8Buf = Buffer.from(raw, "utf8");
    if (utf8Buf.length >= 32) {
      return utf8Buf;
    }
    return null;
  };

  const primaryMaterial = parseRawKeyMaterial(rawPrimary);
  if (primaryMaterial) {
    keys.set(activeVersion, primaryMaterial);
  }

  const rawPrev = String(env?.INTEGRATIONS_MASTER_KEY_PREVIOUS || "").trim();
  const prevVersion =
    String(env?.INTEGRATIONS_MASTER_KEY_PREVIOUS_VERSION || "mk-v0")
      .trim()
      .slice(0, 40) || "mk-v0";
  const prevMaterial = parseRawKeyMaterial(rawPrev);
  if (prevMaterial && !keys.has(prevVersion)) {
    keys.set(prevVersion, prevMaterial);
  }

  return {
    configured: Boolean(primaryMaterial),
    activeKeyVersion: primaryMaterial ? activeVersion : null,
    availableKeyVersions: Array.from(keys.keys()),
    getKeyMaterial(version) {
      return keys.get(version) || null;
    },
    getAllKeyMaterials() {
      return Array.from(keys.values());
    },
  };
}

export function isIntegrationsMasterKeyConfigured(env = process.env) {
  return resolveIntegrationsMasterKeyRing(env).configured;
}

function deriveSubkey(masterMaterial, saltBuf, contextInfo) {
  return Buffer.from(
    crypto.hkdfSync(
      "sha256",
      masterMaterial,
      saltBuf,
      `ummo-integration-vault-v5::${contextInfo}`,
      32
    )
  );
}

function buildCanonicalAad({
  providerId,
  category = "AI_PROVIDERS",
  credentialId,
  version,
}) {
  return Buffer.from(
    JSON.stringify({
      alg: VAULT_CIPHER_ALGORITHM,
      category: String(category || "AI_PROVIDERS"),
      providerId: String(providerId || ""),
      credentialId: String(credentialId || ""),
      version: Number(version || 1),
    }),
    "utf8"
  );
}

/**
 * Generates a non-reversible masked display hint and HMAC fingerprint.
 * Never reveals enough entropy to reconstruct any secret.
 */
export function buildMaskedCredentialMetadata(rawApiKey, env = process.env) {
  const clean = String(rawApiKey || "").trim();
  if (!clean) {
    return { maskedHint: "••••••••", fingerprint: "" };
  }

  let maskedHint = "••••••••••••";
  if (clean.length >= 16) {
    const prefixMatch = clean.match(/^(sk-proj-|sk-ant-|sk-|AIza)/);
    const prefix = prefixMatch ? prefixMatch[1] : clean.slice(0, 4);
    const suffix = clean.slice(-4);
    maskedHint = `${prefix}••••••••${suffix}`;
  } else if (clean.length >= 10) {
    maskedHint = `${clean.slice(0, 2)}••••••••${clean.slice(-2)}`;
  }

  const ring = resolveIntegrationsMasterKeyRing(env);
  const hmacKey =
    (ring.activeKeyVersion && ring.getKeyMaterial(ring.activeKeyVersion)) ||
    Buffer.from("ummo-fingerprint-domain-separator-v5", "utf8");
  const digest = crypto
    .createHmac("sha256", hmacKey)
    .update(`cred-fp::${clean}`)
    .digest("hex")
    .slice(0, 16);

  return {
    maskedHint,
    fingerprint: `fp_${digest}`,
    keyLength: clean.length,
  };
}

/**
 * Encrypts a provider API secret using AES-256-GCM with a unique 96-bit random IV,
 * 128-bit HKDF salt, AAD context binding, and master-key version tracking.
 */
export function encryptIntegrationSecret(
  plaintextSecret,
  { providerId, category = "AI_PROVIDERS", credentialId, version = 1 },
  env = process.env
) {
  const cleanSecret = String(plaintextSecret || "").trim();
  if (!cleanSecret) {
    const err = new Error("API credential value cannot be empty.");
    err.statusCode = 400;
    err.code = "EMPTY_CREDENTIAL";
    err.exposeMessage = true;
    throw err;
  }
  if (cleanSecret.length > 4096 || /[\0\r\n]/.test(cleanSecret)) {
    const err = new Error("API credential contains invalid control characters or length.");
    err.statusCode = 400;
    err.code = "INVALID_CREDENTIAL_FORMAT";
    err.exposeMessage = true;
    throw err;
  }

  const ring = resolveIntegrationsMasterKeyRing(env);
  if (!ring.configured || !ring.activeKeyVersion) {
    const err = new Error(
      "INTEGRATIONS_MASTER_KEY is not configured on the server. Provision a 32+ byte INTEGRATIONS_MASTER_KEY once in Vercel environment settings to encrypt database-backed API credentials."
    );
    err.statusCode = 503;
    err.code = "MASTER_KEY_NOT_CONFIGURED";
    err.exposeMessage = true;
    throw err;
  }

  const keyVersion = ring.activeKeyVersion;
  const masterMaterial = ring.getKeyMaterial(keyVersion);
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const aad = buildCanonicalAad({
    providerId,
    category,
    credentialId,
    version,
  });
  const derivedKey = deriveSubkey(masterMaterial, salt, keyVersion);

  const cipher = crypto.createCipheriv(VAULT_CIPHER_ALGORITHM, derivedKey, iv, {
    authTagLength: 16,
  });
  cipher.setAAD(aad);
  const encryptedBuf = Buffer.concat([
    cipher.update(cleanSecret, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return {
    alg: VAULT_CIPHER_ALGORITHM,
    keyVersion,
    iv: iv.toString("base64"),
    salt: salt.toString("base64"),
    authTag: authTag.toString("base64"),
    ciphertext: encryptedBuf.toString("base64"),
  };
}

/**
 * Decrypts and authenticates an AES-256-GCM integration secret strictly in server memory.
 * Fails closed if ciphertext, IV, authTag, AAD binding, or master key version is invalid.
 */
export function decryptIntegrationSecret(
  envelope,
  { providerId, category = "AI_PROVIDERS", credentialId, version = 1 },
  env = process.env
) {
  if (
    !envelope ||
    typeof envelope !== "object" ||
    envelope.alg !== VAULT_CIPHER_ALGORITHM ||
    !envelope.ciphertext ||
    !envelope.iv ||
    !envelope.authTag ||
    !envelope.salt ||
    !envelope.keyVersion
  ) {
    const err = new Error("Stored credential ciphertext envelope is malformed.");
    err.statusCode = 500;
    err.code = "CREDENTIAL_ENVELOPE_CORRUPTED";
    throw err;
  }

  const ring = resolveIntegrationsMasterKeyRing(env);
  if (!ring.configured) {
    const err = new Error(
      "INTEGRATIONS_MASTER_KEY is missing; encrypted credentials cannot be decrypted."
    );
    err.statusCode = 503;
    err.code = "MASTER_KEY_NOT_CONFIGURED";
    err.exposeMessage = true;
    throw err;
  }

  const exactMaterial = ring.getKeyMaterial(envelope.keyVersion);
  const candidateMaterials = exactMaterial
    ? [exactMaterial]
    : typeof ring.getAllKeyMaterials === "function"
      ? ring.getAllKeyMaterials()
      : [];
  if (candidateMaterials.length === 0) {
    const err = new Error(
      `Master encryption key version "${envelope.keyVersion}" is not loaded in the server key ring.`
    );
    err.statusCode = 503;
    err.code = "MASTER_KEY_VERSION_UNAVAILABLE";
    err.exposeMessage = true;
    throw err;
  }

  let salt;
  let iv;
  let authTag;
  let ciphertext;
  try {
    salt = Buffer.from(envelope.salt, "base64");
    iv = Buffer.from(envelope.iv, "base64");
    authTag = Buffer.from(envelope.authTag, "base64");
    ciphertext = Buffer.from(envelope.ciphertext, "base64");
    if (iv.length !== 12 || authTag.length !== 16 || salt.length < 16) {
      throw new Error("Invalid nonce or authentication tag length");
    }
  } catch {
    const err = new Error("Stored credential ciphertext envelope is malformed.");
    err.statusCode = 500;
    err.code = "CREDENTIAL_ENVELOPE_CORRUPTED";
    throw err;
  }

  const aad = buildCanonicalAad({
    providerId,
    category,
    credentialId,
    version,
  });

  for (const masterMaterial of candidateMaterials) {
    try {
      const derivedKey = deriveSubkey(masterMaterial, salt, envelope.keyVersion);
      const decipher = crypto.createDecipheriv(
        VAULT_CIPHER_ALGORITHM,
        derivedKey,
        iv,
        { authTagLength: 16 }
      );
      decipher.setAAD(aad);
      decipher.setAuthTag(authTag);
      const plainBuf = Buffer.concat([
        decipher.update(ciphertext),
        decipher.final(),
      ]);
      return plainBuf.toString("utf8");
    } catch {
      // Try next candidate in ring (if any); AES-256-GCM authTag enforces exact cryptographic match
    }
  }

  if (!exactMaterial) {
    const err = new Error(
      `Master encryption key version "${envelope.keyVersion}" is not loaded in the server key ring.`
    );
    err.statusCode = 503;
    err.code = "MASTER_KEY_VERSION_UNAVAILABLE";
    err.exposeMessage = true;
    throw err;
  }
  const err = new Error(
    "Authenticated decryption failed for integration credential (tampered ciphertext, AAD mismatch, or INTEGRATIONS_MASTER_KEY changed since key was saved)."
  );
  err.statusCode = 500;
  err.code = "CREDENTIAL_AUTH_DECRYPT_FAILED";
  throw err;
}

/**
 * Re-wraps an existing encrypted envelope to the active master key version without
 * ever exposing plaintext outside server memory.
 */
export function rewrapIntegrationSecretToActiveMasterKey(
  envelope,
  binding,
  env = process.env
) {
  const ring = resolveIntegrationsMasterKeyRing(env);
  if (!ring.configured || !ring.activeKeyVersion) {
    const err = new Error("INTEGRATIONS_MASTER_KEY is not configured.");
    err.statusCode = 503;
    err.code = "MASTER_KEY_NOT_CONFIGURED";
    throw err;
  }
  if (envelope?.keyVersion === ring.activeKeyVersion) {
    return { rewrapped: false, envelope };
  }
  const plain = decryptIntegrationSecret(envelope, binding, env);
  const nextEnvelope = encryptIntegrationSecret(plain, binding, env);
  return { rewrapped: true, envelope: nextEnvelope };
}
