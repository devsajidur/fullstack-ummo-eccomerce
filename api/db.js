import crypto from "node:crypto";
import { MongoClient } from "mongodb";
import { loadServerEnv } from "./_services/envLoader.js";
import { createInitialV3State, V3_COLLECTIONS } from "./_services/v3DomainModel.js";

loadServerEnv();

export const PRODUCTION_DB_NAME = "ummo_ecommerce";

const FORBIDDEN_PREVIEW_DB_NAMES = new Set([
  "ummo_ecommerce",
  "admin",
  "local",
  "config",
]);

const EXPLICIT_PREVIEW_DB_RE =
  /(?:^|[_-])(?:preview|staging|sandbox|qa|test)(?:$|[_-])/i;

const FORBIDDEN_PREVIEW_USERNAMES = new Set([
  "admin",
  "root",
  "atlasadmin",
  "postgres",
  "ummo_prod",
  "ummo_production",
]);

const FORBIDDEN_PREVIEW_ADMIN_ROLES = new Set([
  "atlasAdmin",
  "root",
  "readWriteAnyDatabase",
  "dbAdminAnyDatabase",
  "userAdminAnyDatabase",
  "readAnyDatabase",
  "atlasDataAccessAdmin",
  "atlasDataAccessReadWrite",
  "atlasDataAccessReadWriteWithIndex",
  "atlasDataAccessReadOnly",
  "atlasDataAccessReadOnlyWithIndex",
  "clusterAdmin",
  "hostManager",
  "backup",
  "restore",
  "__system",
]);

const DATA_OR_DDL_ACTIONS = new Set([
  "find",
  "insert",
  "update",
  "remove",
  "createCollection",
  "dropCollection",
  "dropDatabase",
  "createIndex",
  "dropIndex",
  "collMod",
  "renameCollectionSameDB",
  "bypassDocumentValidation",
  "emptycapped",
  "convertToCapped",
]);

const MUTATING_COLLECTION_METHODS = new Set([
  "insertOne",
  "insertMany",
  "updateOne",
  "updateMany",
  "replaceOne",
  "deleteOne",
  "deleteMany",
  "findOneAndUpdate",
  "findOneAndReplace",
  "findOneAndDelete",
  "bulkWrite",
  "drop",
  "createIndex",
  "createIndexes",
  "dropIndex",
  "dropIndexes",
  "rename",
]);

function sha256Hex(val) {
  return crypto.createHash("sha256").update(String(val || "")).digest("hex");
}

export function isVercelPreviewDeployment(env = process.env) {
  const mode = String(env?.VERCEL_ENV || env?.UMMO_ENV || "")
    .trim()
    .toLowerCase();
  return mode === "preview";
}

function extractLooseUriCredentials(rawUri) {
  const s = String(rawUri || "").trim();
  const m = s.match(/^mongodb(?:\+srv)?:\/\/([^/?#]+)(\/[^?#]*)?/i);
  if (!m) return null;
  const authority = m[1] || "";
  const atIdx = authority.lastIndexOf("@");
  if (atIdx <= 0) return null;
  const userInfo = authority.slice(0, atIdx);
  const colonIdx = userInfo.indexOf(":");
  if (colonIdx <= 0) return null;
  const rawUser = userInfo.slice(0, colonIdx);
  const rawPass = userInfo.slice(colonIdx + 1);
  let decodedUser = rawUser;
  let decodedPass = rawPass;
  try {
    decodedUser = decodeURIComponent(rawUser);
  } catch {
    // keep raw
  }
  try {
    decodedPass = decodeURIComponent(rawPass);
  } catch {
    // keep raw
  }
  return {
    usernameLower: decodedUser.trim().toLowerCase(),
    passwordFingerprint: sha256Hex(decodedPass),
    credentialFingerprint: sha256Hex(`${decodedUser.trim().toLowerCase()}:${decodedPass}`),
  };
}

export function parseStrictPreviewMongoUri(rawUri) {
  const raw = String(rawUri || "");
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, reasonCode: "PREVIEW_URI_MISSING" };
  }
  if (/\s/.test(trimmed) || /[;"'`\\]/.test(trimmed)) {
    return { valid: false, reasonCode: "PREVIEW_URI_MALFORMED" };
  }
  const anomaly = inspectRawMongoUriAnomaly(trimmed);
  if (anomaly.corruptionReason || anomaly.rawWriteConcernCorrupted) {
    return { valid: false, reasonCode: "PREVIEW_URI_MALFORMED" };
  }

  const m = trimmed.match(
    /^(mongodb(?:\+srv)?:\/\/)([^/?#]+)(\/[^?#]*)?(\?[^#]*)?$/i
  );
  if (!m) {
    return { valid: false, reasonCode: "PREVIEW_URI_MALFORMED" };
  }

  const scheme = m[1].toLowerCase();
  const authority = m[2] || "";
  const pathPart = m[3] || "";
  const atIdx = authority.lastIndexOf("@");
  if (atIdx <= 0 || authority.indexOf("@") !== atIdx) {
    return {
      valid: false,
      reasonCode: atIdx === -1 ? "PREVIEW_CREDENTIALS_MISSING" : "PREVIEW_URI_MALFORMED",
    };
  }

  const userInfo = authority.slice(0, atIdx);
  const hostPart = authority.slice(atIdx + 1);
  const colonIdx = userInfo.indexOf(":");
  if (colonIdx <= 0 || colonIdx === userInfo.length - 1) {
    return { valid: false, reasonCode: "PREVIEW_CREDENTIALS_MISSING" };
  }

  let decodedUser = "";
  let decodedPass = "";
  try {
    decodedUser = decodeURIComponent(userInfo.slice(0, colonIdx)).trim();
    decodedPass = decodeURIComponent(userInfo.slice(colonIdx + 1));
  } catch {
    return { valid: false, reasonCode: "PREVIEW_URI_MALFORMED" };
  }
  if (!decodedUser || !decodedPass) {
    return { valid: false, reasonCode: "PREVIEW_CREDENTIALS_MISSING" };
  }

  if (
    !hostPart ||
    !/^[a-zA-Z0-9.-]+(?::\d{1,5})?(?:,[a-zA-Z0-9.-]+(?::\d{1,5})?)*$/.test(hostPart)
  ) {
    return { valid: false, reasonCode: "PREVIEW_URI_MALFORMED" };
  }
  if (scheme.includes("+srv") && (hostPart.includes(",") || hostPart.includes(":"))) {
    return { valid: false, reasonCode: "PREVIEW_URI_MALFORMED" };
  }
  if (!hostPart.includes(".") && !hostPart.startsWith("localhost") && !hostPart.startsWith("127.")) {
    return { valid: false, reasonCode: "PREVIEW_URI_MALFORMED" };
  }

  const uriDbName = pathPart.replace(/^\/+/, "").trim();
  if (uriDbName && !/^[a-zA-Z0-9_-]{1,63}$/.test(uriDbName)) {
    return { valid: false, reasonCode: "PREVIEW_URI_MALFORMED" };
  }

  const usernameLower = decodedUser.toLowerCase();
  return {
    valid: true,
    reasonCode: null,
    normalizedUri: trimmed,
    uriDbName,
    usernameLower,
    passwordFingerprint: sha256Hex(decodedPass),
    credentialFingerprint: sha256Hex(`${usernameLower}:${decodedPass}`),
  };
}

/**
 * Evaluates Preview database isolation WITHOUT any bypass flag.
 * Requires BOTH:
 *  1. Explicit non-production `MONGODB_PREVIEW_DB_NAME` (never `ummo_ecommerce`).
 *  2. Dedicated `MONGODB_PREVIEW_URI` with valid syntax and credentials distinct from production URIs.
 */
export function evaluatePreviewDatabaseIsolation(env = process.env) {
  if (!isVercelPreviewDeployment(env)) {
    const prodOrConfiguredDb =
      String(env?.MONGODB_DB_NAME || PRODUCTION_DB_NAME).trim() ||
      PRODUCTION_DB_NAME;
    return {
      isPreview: false,
      isolated: true,
      reasonCode: null,
      errorMessage: null,
      targetDbName: prodOrConfiguredDb,
      previewUri: null,
    };
  }

  const rawPreviewDb = String(env?.MONGODB_PREVIEW_DB_NAME || "").trim();
  if (!rawPreviewDb) {
    return {
      isPreview: true,
      isolated: false,
      reasonCode: "PREVIEW_DB_NAME_MISSING",
      errorMessage:
        "Preview isolation requires an explicit non-production MONGODB_PREVIEW_DB_NAME (e.g. 'ummo_ecommerce_preview').",
      targetDbName: "",
      previewUri: null,
    };
  }

  if (!/^[a-zA-Z0-9_-]{3,63}$/.test(rawPreviewDb)) {
    return {
      isPreview: true,
      isolated: false,
      reasonCode: "PREVIEW_DB_NAME_MALFORMED",
      errorMessage:
        "MONGODB_PREVIEW_DB_NAME contains invalid characters or length.",
      targetDbName: "",
      previewUri: null,
    };
  }

  const lowerPreviewDb = rawPreviewDb.toLowerCase();
  const configuredProdDbLower = (
    String(env?.MONGODB_DB_NAME || PRODUCTION_DB_NAME).trim() || PRODUCTION_DB_NAME
  ).toLowerCase();

  if (
    FORBIDDEN_PREVIEW_DB_NAMES.has(lowerPreviewDb) ||
    lowerPreviewDb === PRODUCTION_DB_NAME ||
    (configuredProdDbLower === PRODUCTION_DB_NAME && lowerPreviewDb === configuredProdDbLower)
  ) {
    return {
      isPreview: true,
      isolated: false,
      reasonCode: "PREVIEW_TARGETS_PRODUCTION_DB",
      errorMessage:
        "Preview deployments are strictly forbidden from targeting production database 'ummo_ecommerce'.",
      targetDbName: "",
      previewUri: null,
    };
  }

  if (!EXPLICIT_PREVIEW_DB_RE.test(rawPreviewDb)) {
    return {
      isPreview: true,
      isolated: false,
      reasonCode: "PREVIEW_DB_NAME_NOT_EXPLICIT_PREVIEW",
      errorMessage:
        "MONGODB_PREVIEW_DB_NAME must explicitly identify a non-production database (e.g. 'ummo_ecommerce_preview').",
      targetDbName: "",
      previewUri: null,
    };
  }

  const parsedUri = parseStrictPreviewMongoUri(env?.MONGODB_PREVIEW_URI);
  if (!parsedUri.valid) {
    return {
      isPreview: true,
      isolated: false,
      reasonCode: parsedUri.reasonCode,
      errorMessage: `Preview database URI failed strict validation (${parsedUri.reasonCode}). Dedicated preview-only credentials in MONGODB_PREVIEW_URI are required.`,
      targetDbName: "",
      previewUri: null,
    };
  }

  if (parsedUri.uriDbName) {
    const uriDbLower = parsedUri.uriDbName.toLowerCase();
    if (FORBIDDEN_PREVIEW_DB_NAMES.has(uriDbLower) || uriDbLower === PRODUCTION_DB_NAME) {
      return {
        isPreview: true,
        isolated: false,
        reasonCode: "PREVIEW_TARGETS_PRODUCTION_DB",
        errorMessage:
          "MONGODB_PREVIEW_URI path targets forbidden production database 'ummo_ecommerce'.",
        targetDbName: "",
        previewUri: null,
      };
    }
    if (parsedUri.uriDbName !== rawPreviewDb) {
      return {
        isPreview: true,
        isolated: false,
        reasonCode: "PREVIEW_URI_DB_MISMATCH",
        errorMessage:
          "MONGODB_PREVIEW_URI database path must match MONGODB_PREVIEW_DB_NAME.",
        targetDbName: "",
        previewUri: null,
      };
    }
  }

  if (FORBIDDEN_PREVIEW_USERNAMES.has(parsedUri.usernameLower)) {
    return {
      isPreview: true,
      isolated: false,
      reasonCode: "PREVIEW_OVERPRIVILEGED_USERNAME",
      errorMessage:
        "Preview database URI cannot use a root/admin/production database username.",
      targetDbName: "",
      previewUri: null,
    };
  }

  const prodUriCandidates = [
    env?.MONGODB_URI,
    env?.MONGODB_URI_FALLBACK,
    env?.MONGO_URI,
    env?.MONGODB_URL,
  ].filter((v) => String(v || "").trim().length > 0);

  for (const prodRaw of prodUriCandidates) {
    const normProd = normalizeMongoUri(prodRaw);
    const prodCreds =
      extractLooseUriCredentials(prodRaw) || extractLooseUriCredentials(normProd);
    if (
      normProd === parsedUri.normalizedUri ||
      (prodCreds &&
        (prodCreds.usernameLower === parsedUri.usernameLower ||
          prodCreds.passwordFingerprint === parsedUri.passwordFingerprint ||
          prodCreds.credentialFingerprint === parsedUri.credentialFingerprint))
    ) {
      return {
        isPreview: true,
        isolated: false,
        reasonCode: "PREVIEW_SHARED_PRODUCTION_CREDENTIALS",
        errorMessage:
          "MONGODB_PREVIEW_URI shares credentials with a production MongoDB URI. Provision dedicated preview-only database credentials.",
        targetDbName: "",
        previewUri: null,
      };
    }
  }

  const forbiddenProdUser = String(env?.PRODUCTION_DB_USERNAME || "")
    .trim()
    .toLowerCase();
  if (forbiddenProdUser && forbiddenProdUser === parsedUri.usernameLower) {
    return {
      isPreview: true,
      isolated: false,
      reasonCode: "PREVIEW_SHARED_PRODUCTION_CREDENTIALS",
      errorMessage:
        "MONGODB_PREVIEW_URI matches PRODUCTION_DB_USERNAME. Provision a dedicated preview-only user.",
      targetDbName: "",
      previewUri: null,
    };
  }

  return {
    isPreview: true,
    isolated: true,
    reasonCode: null,
    errorMessage: null,
    targetDbName: rawPreviewDb,
    previewUri: parsedUri.normalizedUri,
    previewUsername: parsedUri.usernameLower,
  };
}

/**
 * Verifies via MongoDB server-side `connectionStatus` (`showPrivileges: true`) that
 * the authenticated database user CANNOT write to or read from `ummo_ecommerce` even if
 * all application-layer checks failed.
 */
export async function verifyServerSidePreviewPermissions(
  db,
  expectedPreviewDbName
) {
  if (!db || typeof db.command !== "function") {
    return {
      verified: false,
      reasonCode: "PREVIEW_SERVER_PERMISSIONS_UNVERIFIABLE",
      errorMessage: "Unable to verify server-side MongoDB privileges.",
      roles: [],
    };
  }

  const actualDbName = String(db.databaseName || "").trim();
  const actualDbLower = actualDbName.toLowerCase();
  if (!actualDbName || FORBIDDEN_PREVIEW_DB_NAMES.has(actualDbLower)) {
    return {
      verified: false,
      reasonCode: "PREVIEW_TARGETS_PRODUCTION_DB",
      errorMessage:
        "Database handle points to forbidden database 'ummo_ecommerce'.",
      roles: [],
    };
  }
  if (
    expectedPreviewDbName &&
    actualDbName !== String(expectedPreviewDbName).trim()
  ) {
    return {
      verified: false,
      reasonCode: "PREVIEW_DB_HANDLE_MISMATCH",
      errorMessage: `Connected database '${actualDbName}' does not match required preview database '${expectedPreviewDbName}'.`,
      roles: [],
    };
  }

  let res;
  try {
    res = await db.command({ connectionStatus: 1, showPrivileges: true });
  } catch {
    return {
      verified: false,
      reasonCode: "PREVIEW_SERVER_PERMISSIONS_UNVERIFIABLE",
      errorMessage:
        "MongoDB connectionStatus privilege check failed; refusing unverified preview database session.",
      roles: [],
    };
  }

  const roles = Array.isArray(res?.authInfo?.authenticatedUserRoles)
    ? res.authInfo.authenticatedUserRoles.map((r) => ({
        role: String(r?.role || ""),
        db: String(r?.db || ""),
      }))
    : [];
  const privs = Array.isArray(res?.authInfo?.authenticatedUserPrivileges)
    ? res.authInfo.authenticatedUserPrivileges
    : [];

  if (roles.length === 0) {
    return {
      verified: false,
      reasonCode: "PREVIEW_UNAUTHENTICATED_DB_SESSION",
      errorMessage:
        "Preview database session has no authenticated RBAC roles; refusing unauthenticated connection.",
      roles: [],
    };
  }

  for (const r of roles) {
    const rDbLower = r.db.toLowerCase();
    if (
      rDbLower === "" ||
      rDbLower === PRODUCTION_DB_NAME ||
      FORBIDDEN_PREVIEW_ADMIN_ROLES.has(r.role)
    ) {
      return {
        verified: false,
        reasonCode: "PREVIEW_SERVER_ROLE_OVERPRIVILEGED",
        errorMessage: `Database user holds server-side role '${r.role}@${r.db}' which is not isolated from '${PRODUCTION_DB_NAME}'. Grant ONLY 'readWrite@${expectedPreviewDbName}'.`,
        roles,
      };
    }
  }

  for (const p of privs) {
    const resObj = p?.resource || {};
    const actions = Array.isArray(p?.actions) ? p.actions : [];
    const hasDataOrDdlAction = actions.some((a) => DATA_OR_DDL_ACTIONS.has(a));
    if (!hasDataOrDdlAction) continue;
    const resDbLower = String(resObj.db ?? "").toLowerCase();
    if (
      resObj.anyResource === true ||
      resDbLower === "" ||
      resDbLower === PRODUCTION_DB_NAME
    ) {
      return {
        verified: false,
        reasonCode: "PREVIEW_SERVER_ROLE_OVERPRIVILEGED",
        errorMessage: `Database user holds server-side data privileges on '${resObj.db || "*"}', failing strict '${PRODUCTION_DB_NAME}' server isolation.`,
        roles,
      };
    }
  }

  const targetLower = String(expectedPreviewDbName).trim().toLowerCase();
  const hasScopedWriteRole = roles.some(
    (r) =>
      r.db.toLowerCase() === targetLower &&
      (r.role === "readWrite" || r.role === "dbOwner")
  );
  let canFindTarget = hasScopedWriteRole;
  let canInsertTarget = hasScopedWriteRole;
  let canUpdateTarget = hasScopedWriteRole;
  for (const p of privs) {
    const resObj = p?.resource || {};
    if (String(resObj.db || "").toLowerCase() !== targetLower) continue;
    const col = String(resObj.collection ?? "");
    if (col !== "" && col !== "orders" && col !== "store_config") continue;
    const actions = Array.isArray(p?.actions) ? p.actions : [];
    if (actions.includes("find")) canFindTarget = true;
    if (actions.includes("insert")) canInsertTarget = true;
    if (actions.includes("update")) canUpdateTarget = true;
  }

  if (!canFindTarget || !canInsertTarget || !canUpdateTarget) {
    return {
      verified: false,
      reasonCode: "PREVIEW_DB_WRITE_PRIVILEGE_MISSING",
      errorMessage: `Preview database user lacks required readWrite privileges on '${expectedPreviewDbName}'.`,
      roles,
    };
  }

  return {
    verified: true,
    reasonCode: null,
    errorMessage: null,
    roles,
    productionWritePreventedByServer: true,
  };
}

function createPreviewIsolationForbiddenError(reasonCode, message) {
  const err = new Error(
    message ||
      `Vercel Preview Isolation Block (${reasonCode}): Operation rejected to protect production database '${PRODUCTION_DB_NAME}'.`
  );
  err.statusCode = 403;
  err.exposeMessage = true;
  err.code = reasonCode || "PREVIEW_PROD_DB_PROTECTED";
  return err;
}

export function wrapDatabaseWithPreviewFirewall(rawDb, expectedPreviewDbName) {
  if (!rawDb || typeof rawDb !== "object" || rawDb.__previewFirewallWrapped) {
    return rawDb;
  }

  const assertWriteSafe = () => {
    if (!isVercelPreviewDeployment(process.env)) return;
    const actualDb = String(rawDb.databaseName || "").trim();
    if (!actualDb || FORBIDDEN_PREVIEW_DB_NAMES.has(actualDb.toLowerCase())) {
      throw createPreviewIsolationForbiddenError(
        "PREVIEW_TARGETS_PRODUCTION_DB",
        `Preview write blocked: database handle targets '${actualDb || PRODUCTION_DB_NAME}'.`
      );
    }
    const evalRes = evaluatePreviewDatabaseIsolation(process.env);
    if (!evalRes.isolated) {
      throw createPreviewIsolationForbiddenError(
        evalRes.reasonCode,
        evalRes.errorMessage
      );
    }
    if (
      expectedPreviewDbName &&
      actualDb !== expectedPreviewDbName
    ) {
      throw createPreviewIsolationForbiddenError(
        "PREVIEW_DB_HANDLE_MISMATCH",
        `Preview write blocked: handle database '${actualDb}' !== '${expectedPreviewDbName}'.`
      );
    }
  };

  const wrappedClient =
    rawDb.client && typeof rawDb.client === "object"
      ? new Proxy(rawDb.client, {
          get(target, prop, receiver) {
            if (prop === "db") {
              return (requestedDbName, opts) => {
                const reqName = String(
                  requestedDbName || expectedPreviewDbName || ""
                ).trim();
                if (
                  isVercelPreviewDeployment(process.env) &&
                  (!reqName ||
                    FORBIDDEN_PREVIEW_DB_NAMES.has(reqName.toLowerCase()) ||
                    (expectedPreviewDbName && reqName !== expectedPreviewDbName))
                ) {
                  throw createPreviewIsolationForbiddenError(
                    "PREVIEW_TARGETS_PRODUCTION_DB",
                    `Preview client forbidden from accessing database '${reqName || PRODUCTION_DB_NAME}'.`
                  );
                }
                return target.db(reqName, opts);
              };
            }
            const val = Reflect.get(target, prop, receiver);
            return typeof val === "function" ? val.bind(target) : val;
          },
        })
      : rawDb.client;

  return new Proxy(rawDb, {
    get(target, prop, receiver) {
      if (prop === "__previewFirewallWrapped") return true;
      if (prop === "client") return wrappedClient;
      if (prop === "collection") {
        return (colName, opts) => {
          const rawCol = target.collection(colName, opts);
          return new Proxy(rawCol, {
            get(colTarget, colProp, colReceiver) {
              const fn = Reflect.get(colTarget, colProp, colReceiver);
              if (
                typeof fn === "function" &&
                MUTATING_COLLECTION_METHODS.has(String(colProp))
              ) {
                return async (...args) => {
                  assertWriteSafe();
                  return await fn.apply(colTarget, args);
                };
              }
              return typeof fn === "function" ? fn.bind(colTarget) : fn;
            },
          });
        };
      }
      const val = Reflect.get(target, prop, receiver);
      return typeof val === "function" ? val.bind(target) : val;
    },
  });
}

export function getEffectiveDbName(env = process.env) {
  if (isVercelPreviewDeployment(env)) {
    const evalRes = evaluatePreviewDatabaseIsolation(env);
    return evalRes.isolated ? evalRes.targetDbName : "";
  }
  return (
    String(env?.MONGODB_DB_NAME || PRODUCTION_DB_NAME).trim() ||
    PRODUCTION_DB_NAME
  );
}

export const DB_NAME = getEffectiveDbName() || PRODUCTION_DB_NAME;

export function isPreviewProdDbWriteBlocked(env = process.env) {
  if (!isVercelPreviewDeployment(env)) return false;
  return !evaluatePreviewDatabaseIsolation(env).isolated;
}

export async function assertPreviewWriteAllowed(db = null, env = process.env) {
  if (!isVercelPreviewDeployment(env)) return true;
  const evalRes = evaluatePreviewDatabaseIsolation(env);
  if (!evalRes.isolated) {
    throw createPreviewIsolationForbiddenError(
      evalRes.reasonCode,
      evalRes.errorMessage
    );
  }
  if (db) {
    const actualDb = String(db.databaseName || "").trim();
    if (!actualDb || FORBIDDEN_PREVIEW_DB_NAMES.has(actualDb.toLowerCase())) {
      throw createPreviewIsolationForbiddenError(
        "PREVIEW_TARGETS_PRODUCTION_DB",
        "Preview write rejected: target database handle is 'ummo_ecommerce'."
      );
    }
    const permRes = await verifyServerSidePreviewPermissions(
      db,
      evalRes.targetDbName
    );
    if (!permRes.verified) {
      throw createPreviewIsolationForbiddenError(
        permRes.reasonCode,
        permRes.errorMessage
      );
    }
  }
  return true;
}

export function getCloudinaryCloudName() {
  return String(process.env.CLOUDINARY_CLOUD_NAME || "wxjt7d8q").trim();
}

export const CLOUDINARY_CLOUD_NAME = getCloudinaryCloudName();

export function getCloudinaryApiKey() {
  return String(process.env.CLOUDINARY_API_KEY || "").trim();
}

export const CLOUDINARY_API_KEY = getCloudinaryApiKey();

export function getCloudinarySecret() {
  return String(process.env.CLOUDINARY_API_SECRET || "").trim();
}

const URI_PREFIX_RE = /^(?:MONGODB_URI(?:_FALLBACK)?|MONGO_URI|MONGODB_URL)\s*=\s*/i;

export function inspectRawMongoUriAnomaly(raw) {
  const str = String(raw || "").trim();
  if (!str) {
    return {
      rawWriteConcernCorrupted: false,
      corruptionReason: null,
      autoNormalized: false,
    };
  }
  const hasEscapedNewline = /(?:\\[rn])+\s*$/.test(str) || /^\s*(?:\\[rn])+/.test(str);
  const strippedPrefix = str.replace(URI_PREFIX_RE, "").trim();
  const hasUnmatchedQuoteOrSemi =
    /[;"'`]\s*$/.test(strippedPrefix) &&
    !(
      (strippedPrefix.startsWith('"') && strippedPrefix.endsWith('"')) ||
      (strippedPrefix.startsWith("'") && strippedPrefix.endsWith("'")) ||
      (strippedPrefix.startsWith("`") && strippedPrefix.endsWith("`"))
    );

  const qIdx = strippedPrefix.indexOf("?");
  let hasPathAfterQuery = false;
  let invalidWriteConcern = false;
  if (qIdx !== -1) {
    const queryPart = strippedPrefix.slice(qIdx + 1);
    if (/\/[^&]*$/.test(queryPart)) {
      hasPathAfterQuery = true;
    }
    const params = queryPart.split("&");
    for (const param of params) {
      const eqIdx = param.indexOf("=");
      if (eqIdx === -1) continue;
      const key = param.slice(0, eqIdx).trim().toLowerCase();
      const val = param.slice(eqIdx + 1);
      if (key === "w") {
        if (val !== "majority" && !/^\d+$/.test(val)) {
          invalidWriteConcern = true;
        }
      }
    }
  }

  let corruptionReason = null;
  if (hasEscapedNewline) corruptionReason = "LITERAL_ESCAPED_NEWLINE";
  else if (hasPathAfterQuery) corruptionReason = "PATH_AFTER_QUERY";
  else if (hasUnmatchedQuoteOrSemi) corruptionReason = "TRAILING_QUOTE_OR_SEMICOLON";
  else if (invalidWriteConcern) corruptionReason = "INVALID_WRITE_CONCERN_VALUE";

  return {
    rawWriteConcernCorrupted: Boolean(invalidWriteConcern || (qIdx !== -1 && corruptionReason)),
    corruptionReason,
    autoNormalized: Boolean(corruptionReason),
  };
}

export function getMongoUriDiagnostic() {
  const candidates = [
    process.env.MONGODB_URI,
    process.env.MONGODB_URI_FALLBACK,
    process.env.MONGO_URI,
    process.env.MONGODB_URL,
  ].filter((v) => String(v || "").trim().length > 0);
  if (!candidates.length) {
    return {
      rawWriteConcernCorrupted: false,
      corruptionReason: null,
      autoNormalized: false,
    };
  }
  return inspectRawMongoUriAnomaly(candidates[0]);
}

export function normalizeMongoUri(raw) {
  let s = String(raw || "").trim();
  if (!s) return "";
  s = s.replace(/^(?:\\[rn])+|(?:\\[rn])+$/g, "").trim();
  s = s.replace(URI_PREFIX_RE, "").trim();
  while (
    s.length >= 2 &&
    ((s.startsWith('"') && s.endsWith('"')) ||
      (s.startsWith("'") && s.endsWith("'")) ||
      (s.startsWith("`") && s.endsWith("`")))
  ) {
    s = s.slice(1, -1).trim();
  }
  s = s.replace(/^(?:\\[rn])+|(?:\\[rn])+$/g, "").trim();
  s = s.replace(/^[`"']+|[`"';]+$/g, "").trim();

  const schemeMatch = s.match(/^(mongodb(?:\+srv)?:\/\/)(.*)$/i);
  if (schemeMatch) {
    const scheme = schemeMatch[1];
    const rest = schemeMatch[2];
    const slashIdx = rest.indexOf("/");
    const qMarkIdx = rest.indexOf("?");
    const splitIdx =
      slashIdx === -1
        ? qMarkIdx
        : qMarkIdx === -1
          ? slashIdx
          : Math.min(slashIdx, qMarkIdx);
    const authority = splitIdx === -1 ? rest : rest.slice(0, splitIdx);
    let tail = splitIdx === -1 ? "" : rest.slice(splitIdx);
    const lastAt = authority.lastIndexOf("@");
    const firstAt = authority.indexOf("@");
    const normalizedAuthority =
      firstAt !== -1 && firstAt !== lastAt
        ? `${authority.slice(0, lastAt).replace(/@/g, "%40")}@${authority.slice(lastAt + 1)}`
        : authority;

    const qIdx = tail.indexOf("?");
    if (qIdx !== -1) {
      const pathPart = tail.slice(0, qIdx) || "/";
      let queryStr = tail.slice(qIdx + 1);
      queryStr = queryStr.replace(/^(?:\\[rn])+|(?:\\[rn])+$/g, "").trim();
      queryStr = queryStr.replace(/[`"';]+$/g, "").trim();
      const cleanedParams = queryStr
        .split("&")
        .map((pair) => {
          const eqIdx = pair.indexOf("=");
          if (eqIdx === -1) return pair.trim();
          const k = pair.slice(0, eqIdx).trim();
          let v = pair
            .slice(eqIdx + 1)
            .replace(/(?:%0[ad]|%20|%22|%27|%60)+$/gi, "")
            .replace(/(?:\\[rn])+$/g, "")
            .replace(/[`"';]+$/g, "")
            .trim();
          if (k.toLowerCase() === "w") {
            v = v.replace(/\/.*$/, "").trim();
            if (v !== "majority" && !/^\d+$/.test(v)) {
              v = "majority";
            }
          } else if (
            ["retrywrites", "retryreads", "appname", "authsource"].includes(
              k.toLowerCase()
            )
          ) {
            v = v.replace(/\/.*$/, "").trim();
          }
          return `${k}=${v}`;
        })
        .filter(Boolean);
      tail = `${pathPart}?${cleanedParams.join("&")}`;
    }

    s = `${scheme}${normalizedAuthority}${tail}`;
  }
  return s;
}

export function isMongoConfigured(env = process.env) {
  return getMongoUris(env).length > 0;
}

export function getMongoUris(env = process.env) {
  if (isVercelPreviewDeployment(env)) {
    const evalRes = evaluatePreviewDatabaseIsolation(env);
    if (!evalRes.isolated || !evalRes.previewUri) {
      return [];
    }
    return [evalRes.previewUri];
  }
  const uris = [
    env?.MONGODB_URI,
    env?.MONGODB_URI_FALLBACK,
    env?.MONGO_URI,
    env?.MONGODB_URL,
  ]
    .map(normalizeMongoUri)
    .filter(Boolean);
  return [...new Set(uris)];
}

export function classifyMongoConnectError(err) {
  const name = String(err?.name || "Error").slice(0, 64);
  const code =
    typeof err?.code === "number" || typeof err?.code === "string"
      ? String(err.code).slice(0, 40)
      : null;
  const msg = String(err?.message || "");
  let category = "CONNECTION_ERROR";
  if (
    name === "MongoParseError" ||
    /invalid scheme|uri malformed|connection string|unescaped/i.test(msg)
  ) {
    category = "INVALID_URI_FORMAT";
  } else if (
    code === "18" ||
    code === "8000" ||
    /bad auth|authentication failed|auth failed|not authorized/i.test(msg)
  ) {
    category = "AUTH_FAILED";
  } else if (
    /ENOTFOUND|EREFUSED|ECONNREFUSED|querySrv|getaddrinfo|ESERVFAIL/i.test(
      `${code || ""} ${msg}`
    )
  ) {
    category = "DNS_LOOKUP_FAILED";
  } else if (/ERR_SSL|tlsv1|ssl|certificate/i.test(`${code || ""} ${msg}`)) {
    category = "TLS_HANDSHAKE_FAILED";
  } else if (
    name === "MongoServerSelectionError" ||
    name === "MongoNetworkTimeoutError" ||
    /Could not connect to any servers|ReplicaSetNoPrimary|timed out|ETIMEDOUT/i.test(
      `${code || ""} ${msg}`
    )
  ) {
    category = "NETWORK_OR_IP_ALLOWLIST_BLOCKED";
  }
  return { category, errorName: name, code };
}

let cachedMongoClient = null;
let cachedDb = null;
let inFlightConnectPromise = null;
let lastFailedAttemptMs = 0;
let lastMongoDiagnostic = null;
let lastWriteDiagnostic = null;
let forceDisconnectedForTest = false;
let mockMongoDbForTest = null;
const RETRY_COOLDOWN_MS = 2000;

export function getLastMongoDiagnostic() {
  return forceDisconnectedForTest
    ? { category: "TEST_DISCONNECTED", errorName: "TestDisconnect", code: null }
    : lastMongoDiagnostic;
}

export function getLastWriteDiagnostic() {
  return lastWriteDiagnostic;
}

export function clearLastWriteDiagnostic() {
  lastWriteDiagnostic = null;
}

export function setMongoDisconnectedForTest(disconnected) {
  forceDisconnectedForTest = Boolean(disconnected);
}

export function setMockMongoDbForTest(mockDb) {
  mockMongoDbForTest = mockDb || null;
  inMemoryState = createInitialMemoryState();
  lastMongoSyncMs = 0;
}

export function stripMongoImmutableId(doc) {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
    return doc;
  }
  const copy = { ...doc };
  delete copy._id;
  return copy;
}

export function classifyMongoWriteError(err, meta = {}) {
  const wcErr =
    err?.writeConcernError && typeof err.writeConcernError === "object"
      ? err.writeConcernError
      : null;
  const errorName = String(
    err?.name || (wcErr ? "MongoWriteConcernError" : "Error")
  ).slice(0, 64);
  const rawCode = wcErr?.code ?? err?.code;
  const parsedNum = Number(rawCode);
  const code =
    typeof rawCode === "number"
      ? rawCode
      : rawCode !== null && rawCode !== undefined && rawCode !== "" && Number.isFinite(parsedNum)
        ? parsedNum
        : null;
  const codeName =
    String(wcErr?.codeName || err?.codeName || "")
      .trim()
      .slice(0, 64) || null;
  const collection = String(
    err?.__ummoCollection || meta?.collection || "unknown"
  ).slice(0, 64);
  const operation = String(
    err?.__ummoOperation || meta?.operation || "write"
  ).slice(0, 64);
  const hint = `${errorName} ${codeName || ""} ${String(wcErr?.errmsg || err?.message || "")}`;

  let category = "WRITE_ERROR";
  if (
    code === 13 ||
    code === 18 ||
    code === 8000 ||
    /Unauthorized|not authorized|auth failed/i.test(hint)
  ) {
    category = "AUTHORIZATION";
  } else if (
    code === 121 ||
    /DocumentValidationFailure|Document failed validation/i.test(hint)
  ) {
    category = "VALIDATION";
  } else if (
    code === 11000 ||
    code === 11001 ||
    /DuplicateKey|E11000/i.test(hint)
  ) {
    category = "DUPLICATE_KEY";
  } else if (
    code === 66 ||
    /ImmutableField|immutable field '_id'/i.test(hint)
  ) {
    category = "IMMUTABLE_FIELD";
  } else if (
    errorName === "MongoWriteConcernError" ||
    Boolean(wcErr) ||
    code === 79 ||
    code === 100 ||
    /UnknownReplWriteConcern|UnsatisfiableWriteConcern|write concern/i.test(hint)
  ) {
    category = "WRITE_CONCERN";
  } else if (
    code === 112 ||
    code === 251 ||
    /WriteConflict|NoSuchTransaction|TransientTransactionError/i.test(hint)
  ) {
    category = "TRANSACTION_CONFLICT";
  }

  return {
    errorName,
    code,
    codeName,
    collection,
    operation,
    category,
  };
}

export async function runTrackedMongoOp(collection, operation, fn) {
  try {
    return await fn();
  } catch (err) {
    if (err && typeof err === "object") {
      if (!err.__ummoCollection) err.__ummoCollection = collection;
      if (!err.__ummoOperation) err.__ummoOperation = operation;
    }
    throw err;
  }
}

const FULL_WRITE_ROLES_ADMIN_DB = new Set([
  "atlasAdmin",
  "readWriteAnyDatabase",
  "dbAdminAnyDatabase",
  "atlasDataAccessReadWrite",
  "atlasDataAccessReadWriteWithIndex",
  "atlasDataAccessAdmin",
  "root",
]);

const READ_ROLES_ADMIN_DB = new Set([
  "readAnyDatabase",
  "atlasDataAccessReadOnly",
  "atlasDataAccessReadOnlyWithIndex",
  "clusterMonitor",
]);

export async function inspectMongoWritePermissions(
  db,
  collections = ["orders", "store_config"]
) {
  if (!db || typeof db.command !== "function") {
    return null;
  }
  try {
    const res = await db.command({ connectionStatus: 1, showPrivileges: true });
    const roles = Array.isArray(res?.authInfo?.authenticatedUserRoles)
      ? res.authInfo.authenticatedUserRoles.map((r) => ({
          role: String(r?.role || ""),
          db: String(r?.db || ""),
        }))
      : [];
    const privs = Array.isArray(res?.authInfo?.authenticatedUserPrivileges)
      ? res.authInfo.authenticatedUserPrivileges
      : [];

    const activeDbName =
      String(db?.databaseName || getEffectiveDbName() || DB_NAME).trim() ||
      DB_NAME;
    const hasGlobalReadWriteRole = roles.some(
      (r) =>
        (r.db === "admin" && FULL_WRITE_ROLES_ADMIN_DB.has(r.role)) ||
        (r.db === activeDbName && (r.role === "readWrite" || r.role === "dbOwner"))
    );
    const hasGlobalReadRole =
      hasGlobalReadWriteRole ||
      roles.some(
        (r) =>
          (r.db === "admin" && READ_ROLES_ADMIN_DB.has(r.role)) ||
          (r.db === activeDbName && r.role === "read")
      );

    const permissionsByCollection = {};
    for (const col of collections) {
      let canFind = hasGlobalReadRole;
      let canInsert = hasGlobalReadWriteRole;
      let canUpdate = hasGlobalReadWriteRole;

      for (const p of privs) {
        const resObj = p?.resource || {};
        const dbMatch = resObj.db === "" || resObj.db === activeDbName;
        const colMatch = resObj.collection === "" || resObj.collection === col;
        if (!dbMatch || !colMatch) continue;
        const actions = Array.isArray(p?.actions) ? p.actions : [];
        if (actions.includes("find")) canFind = true;
        if (actions.includes("insert")) canInsert = true;
        if (actions.includes("update")) canUpdate = true;
      }

      permissionsByCollection[col] = {
        find: Boolean(canFind),
        insert: Boolean(canInsert),
        update: Boolean(canUpdate),
        upsert: Boolean(canInsert && canUpdate),
      };
    }

    const allWritable = collections.every(
      (c) => permissionsByCollection[c]?.upsert
    );

    return {
      roles,
      collections: permissionsByCollection,
      allOrderCollectionsWritable: allWritable,
      requiredRoleCorrection: allWritable
        ? null
        : `Grant Atlas Built-in Role 'readWrite' on database '${activeDbName}' (readWrite@${activeDbName})`,
    };
  } catch {
    return null;
  }
}

export function createInitialMemoryState() {
  return {
    storeConfig: {
      coupons: null,
      banners: null,
      featuredCollection: null,
      customProducts: [],
      deletedIds: [],
      cartRules: null,
      discountCampaigns: null,
      customTaxonomy: null,
    },
    orders: [],
    payments: [],
    users: [],
    addresses: {},
    reviews: {},
    messages: [],
    subscribers: [],
    v3: createInitialV3State(),
    hydrated: false,
  };
}

let inMemoryState = createInitialMemoryState();
let lastMongoSyncMs = 0;
const STATE_CACHE_TTL_MS = 3000;

export function invalidateStateCache() {
  lastMongoSyncMs = 0;
}

/**
 * Establishes or reuses a pooled MongoDB Atlas connection (`ummo_ecommerce`).
 * Deduplicates concurrent cold-start connection requests.
 */
export async function getMongoDb(options = {}) {
  if (forceDisconnectedForTest) {
    return null;
  }

  const isPreview = isVercelPreviewDeployment(process.env);
  if (isPreview && !options.customUris) {
    const evalRes = evaluatePreviewDatabaseIsolation(process.env);
    if (!evalRes.isolated) {
      lastMongoDiagnostic = {
        category: evalRes.reasonCode,
        errorName: "PreviewIsolationError",
        code: evalRes.reasonCode,
      };
      return null;
    }
    if (mockMongoDbForTest) {
      const permCheck = await verifyServerSidePreviewPermissions(
        mockMongoDbForTest,
        evalRes.targetDbName
      );
      if (!permCheck.verified) {
        lastMongoDiagnostic = {
          category: permCheck.reasonCode,
          errorName: "PreviewServerPermissionError",
          code: permCheck.reasonCode,
        };
        return null;
      }
      return wrapDatabaseWithPreviewFirewall(
        mockMongoDbForTest,
        evalRes.targetDbName
      );
    }
  }

  if (mockMongoDbForTest) {
    return mockMongoDbForTest;
  }

  if (cachedDb && cachedMongoClient) {
    if (isPreview) {
      const evalRes = evaluatePreviewDatabaseIsolation(process.env);
      if (
        !evalRes.isolated ||
        String(cachedDb.databaseName || "") !== evalRes.targetDbName
      ) {
        await closeMongoConnection();
      } else {
        return cachedDb;
      }
    } else {
      return cachedDb;
    }
  }

  const now = Date.now();
  if (!options.forceRetry && now - lastFailedAttemptMs < RETRY_COOLDOWN_MS) {
    return null;
  }

  if (inFlightConnectPromise) {
    return inFlightConnectPromise;
  }

  const uris = options.customUris || getMongoUris();
  const timeoutMs = options.timeoutMs || 8000;

  inFlightConnectPromise = (async () => {
    const targetDbName = options.customDbName || getEffectiveDbName();
    if (!uris.length || !targetDbName) {
      const previewEval = isPreview
        ? evaluatePreviewDatabaseIsolation(process.env)
        : null;
      lastMongoDiagnostic =
        previewEval && !previewEval.isolated
          ? {
              category: previewEval.reasonCode,
              errorName: "PreviewIsolationError",
              code: previewEval.reasonCode,
            }
          : {
              category: "URI_NOT_CONFIGURED",
              errorName: "MissingEnv",
              code: null,
            };
      lastFailedAttemptMs = Date.now();
      return null;
    }
    for (const uri of uris) {
      if (!uri || typeof uri !== "string") continue;
      let client = null;
      try {
        client = new MongoClient(uri, {
          serverSelectionTimeoutMS: timeoutMs,
          connectTimeoutMS: timeoutMs,
          socketTimeoutMS: timeoutMs * 2,
          maxPoolSize: 10,
          minPoolSize: 0,
          maxIdleTimeMS: 30000,
          retryWrites: true,
          retryReads: true,
          w: "majority",
        });
        await client.connect();
        const rawDb = client.db(targetDbName);
        await rawDb.command({ ping: 1 });

        if (isPreview) {
          const permCheck = await verifyServerSidePreviewPermissions(
            rawDb,
            targetDbName
          );
          if (!permCheck.verified) {
            lastMongoDiagnostic = {
              category: permCheck.reasonCode,
              errorName: "PreviewServerPermissionError",
              code: permCheck.reasonCode,
            };
            await client.close().catch(() => {});
            client = null;
            continue;
          }
        }

        const safeDb = isPreview
          ? wrapDatabaseWithPreviewFirewall(rawDb, targetDbName)
          : rawDb;
        cachedMongoClient = client;
        cachedDb = safeDb;
        lastFailedAttemptMs = 0;
        lastMongoDiagnostic = null;
        return cachedDb;
      } catch (err) {
        lastMongoDiagnostic = classifyMongoConnectError(err);
        if (client) {
          await client.close().catch(() => {});
        }
      }
    }
    lastFailedAttemptMs = Date.now();
    return null;
  })();

  try {
    return await inFlightConnectPromise;
  } finally {
    inFlightConnectPromise = null;
  }
}

export async function closeMongoConnection() {
  if (cachedMongoClient) {
    const client = cachedMongoClient;
    cachedMongoClient = null;
    cachedDb = null;
    await client.close().catch(() => {});
  }
}

/**
 * Requires an active MongoDB Atlas connection for authoritative business writes.
 * Fails closed with HTTP 503 instead of silently acknowledging volatile memory writes.
 */
export async function requireDurableMongoDb() {
  await assertPreviewWriteAllowed(null, process.env);
  if (isVercelPreviewDeployment(process.env) && mockMongoDbForTest) {
    await assertPreviewWriteAllowed(mockMongoDbForTest, process.env);
  }
  const db = await getMongoDb({ forceRetry: true });
  if (!db) {
    if (
      isVercelPreviewDeployment(process.env) &&
      lastMongoDiagnostic?.code &&
      String(lastMongoDiagnostic.code).startsWith("PREVIEW_")
    ) {
      throw createPreviewIsolationForbiddenError(
        lastMongoDiagnostic.code,
        `Vercel Preview Isolation Block (${lastMongoDiagnostic.code}): Database session failed strict preview isolation verification.`
      );
    }
    const err = new Error(
      "Database persistence unavailable (MongoDB Atlas disconnected). Write operation aborted to prevent data loss."
    );
    err.statusCode = 503;
    err.exposeMessage = true;
    err.code = "DB_UNAVAILABLE";
    throw err;
  }
  return db;
}

/**
 * Executes a durable MongoDB write without swallowing errors.
 * Evicts the local state cache if a write fails so stale mutations never linger.
 */
export async function commitDurableMongoWrite(writeFn, meta = {}) {
  await assertPreviewWriteAllowed(null, process.env);
  if (isVercelPreviewDeployment(process.env) && mockMongoDbForTest) {
    await assertPreviewWriteAllowed(mockMongoDbForTest, process.env);
  }
  let db;
  try {
    db = await requireDurableMongoDb();
  } catch (connErr) {
    if (
      isVercelPreviewDeployment(process.env) &&
      lastMongoDiagnostic?.code &&
      String(lastMongoDiagnostic.code).startsWith("PREVIEW_")
    ) {
      throw createPreviewIsolationForbiddenError(
        lastMongoDiagnostic.code,
        `Vercel Preview Isolation Block (${lastMongoDiagnostic.code}): Database session failed strict preview isolation verification.`
      );
    }
    throw connErr;
  }
  await assertPreviewWriteAllowed(db, process.env);
  const guardedDb = isVercelPreviewDeployment(process.env)
    ? wrapDatabaseWithPreviewFirewall(db, getEffectiveDbName())
    : db;
  try {
    const out = await writeFn(guardedDb);
    lastWriteDiagnostic = null;
    return out;
  } catch (err) {
    inMemoryState.hydrated = false;
    lastMongoSyncMs = 0;
    if (err?.statusCode) {
      throw err;
    }
    const diagnostic = classifyMongoWriteError(err, meta);
    lastWriteDiagnostic = {
      ...diagnostic,
      occurredAt: new Date().toISOString(),
    };
    console.error("[UMMO_DB_WRITE_FAILED]", JSON.stringify(diagnostic));
    const writeErr = new Error(
      "Durable database write failed on MongoDB Atlas. Changes were not saved."
    );
    writeErr.statusCode = 503;
    writeErr.exposeMessage = true;
    writeErr.code = "DB_WRITE_FAILED";
    writeErr.diagnostic = diagnostic;
    throw writeErr;
  }
}

/**
 * Executes multi-collection MongoDB writes inside a causal ACID replica-set transaction
 * when sessions are supported, preventing partial writes across collections.
 */
export async function commitAtomicMongoTransaction(txFn, meta = {}) {
  return commitDurableMongoWrite(async (db) => {
    if (typeof db?.client?.startSession !== "function") {
      return await txFn(db, null);
    }
    const session = db.client.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await txFn(db, session);
      });
      return result;
    } catch (txErr) {
      const msg = String(txErr?.message || "");
      if (
        txErr?.code === 20 ||
        /Transaction numbers are only allowed on a replica set member or mongos/i.test(
          msg
        )
      ) {
        return await txFn(db, null);
      }
      throw txErr;
    } finally {
      await session.endSession().catch(() => {});
    }
  }, meta);
}

/**
 * Updates the in-process state cache after a MongoDB write.
 * Cloudinary is reserved strictly for media images, not database state.
 */
export async function saveCloudMirrorState(state) {
  if (state && typeof state === "object") {
    inMemoryState = state;
    lastMongoSyncMs = Date.now();
  }
}

function safeLoadOptionalCollection(db, colName, sortObj, maxDocs) {
  return Promise.resolve()
    .then(() =>
      db
        .collection(colName)
        .find({})
        .sort(sortObj)
        .limit(maxDocs)
        .toArray()
    )
    .catch(() => []);
}

/**
 * Loads authoritative database state from MongoDB Atlas (`ummo_ecommerce`)
 * with a short in-memory read cache to eliminate redundant queries across rapid requests.
 */
export async function getFullState(options = {}) {
  const now = Date.now();
  if (
    !forceDisconnectedForTest &&
    !options.forceRefresh &&
    inMemoryState.hydrated &&
    now - lastMongoSyncMs < STATE_CACHE_TTL_MS
  ) {
    return { state: inMemoryState, source: "mongodb-atlas" };
  }

  const db = await getMongoDb();
  if (!db) {
    return { state: inMemoryState, source: "memory-fallback" };
  }

  try {
    const [
      cfgDoc,
      ordersList,
      paymentsList,
      usersList,
      addressesList,
      reviewsList,
      messagesList,
      subscribersList,
      bulkJobsList,
      waitlistList,
      consentsList,
      outboxList,
      deliveriesList,
      knowledgeDocsList,
      aiConvsList,
      ticketsList,
      eventsList,
      auditsList,
      invMovementsList,
    ] = await Promise.all([
      db.collection("store_config").findOne({ _id: "global" }),
      db.collection("orders").find({}).sort({ date: -1 }).limit(200).toArray(),
      db
        .collection("payments")
        .find({})
        .sort({ createdAt: -1 })
        .limit(200)
        .toArray(),
      db.collection("users").find({}).limit(200).toArray(),
      db.collection("addresses").find({}).limit(200).toArray(),
      db.collection("reviews").find({}).limit(200).toArray(),
      db
        .collection("messages")
        .find({})
        .sort({ createdAt: -1 })
        .limit(100)
        .toArray(),
      db
        .collection("subscribers")
        .find({})
        .sort({ createdAt: -1 })
        .limit(200)
        .toArray(),
      safeLoadOptionalCollection(db, V3_COLLECTIONS.BULK_IMPORT_JOBS, { createdAt: -1 }, 100),
      safeLoadOptionalCollection(db, V3_COLLECTIONS.WAITLIST_REQUESTS, { createdAt: -1 }, 300),
      safeLoadOptionalCollection(db, V3_COLLECTIONS.CONSENT_RECORDS, { grantedAt: -1 }, 300),
      safeLoadOptionalCollection(db, V3_COLLECTIONS.NOTIFICATION_OUTBOX, { createdAt: -1 }, 300),
      safeLoadOptionalCollection(db, V3_COLLECTIONS.NOTIFICATION_DELIVERIES, { deliveredAt: -1 }, 300),
      safeLoadOptionalCollection(db, V3_COLLECTIONS.KNOWLEDGE_DOCUMENTS, { updatedAt: -1 }, 200),
      safeLoadOptionalCollection(db, V3_COLLECTIONS.AI_CONVERSATIONS, { updatedAt: -1 }, 200),
      safeLoadOptionalCollection(db, V3_COLLECTIONS.SUPPORT_TICKETS, { updatedAt: -1 }, 200),
      safeLoadOptionalCollection(db, V3_COLLECTIONS.COMMERCE_EVENTS, { occurredAt: -1 }, 400),
      safeLoadOptionalCollection(db, V3_COLLECTIONS.AUDIT_LOGS, { occurredAt: -1 }, 300),
      safeLoadOptionalCollection(db, V3_COLLECTIONS.INVENTORY_MOVEMENTS, { occurredAt: -1 }, 300),
    ]);

    if (cfgDoc) {
      inMemoryState.storeConfig = {
        ...inMemoryState.storeConfig,
        coupons: cfgDoc.coupons ?? inMemoryState.storeConfig.coupons,
        banners: cfgDoc.banners ?? inMemoryState.storeConfig.banners,
        featuredCollection:
          cfgDoc.featuredCollection ??
          inMemoryState.storeConfig.featuredCollection,
        customProducts:
          cfgDoc.customProducts ?? inMemoryState.storeConfig.customProducts,
        deletedIds: cfgDoc.deletedIds ?? inMemoryState.storeConfig.deletedIds,
        cartRules: cfgDoc.cartRules ?? inMemoryState.storeConfig.cartRules,
        discountCampaigns:
          cfgDoc.discountCampaigns ??
          inMemoryState.storeConfig.discountCampaigns,
        customTaxonomy:
          cfgDoc.customTaxonomy ?? inMemoryState.storeConfig.customTaxonomy,
      };
    }

    inMemoryState.orders = ordersList;
    inMemoryState.payments = paymentsList;
    inMemoryState.users = usersList;
    inMemoryState.messages = messagesList;
    inMemoryState.subscribers = subscribersList;
    inMemoryState.v3 = {
      ...createInitialV3State(),
      ...(cfgDoc?.v3AiSettings ? { aiSettings: { ...createInitialV3State().aiSettings, ...cfgDoc.v3AiSettings } } : {}),
      bulkImportJobs: bulkJobsList,
      waitlistRequests: waitlistList,
      consentRecords: consentsList,
      notificationOutbox: outboxList,
      notificationDeliveries: deliveriesList,
      knowledgeDocuments: knowledgeDocsList,
      aiConversations: aiConvsList,
      supportTickets: ticketsList,
      commerceEvents: eventsList,
      auditLogs: auditsList,
      inventoryMovements: invMovementsList,
    };

    const nextAddresses = {};
    addressesList.forEach((doc) => {
      if (doc.userUid) nextAddresses[doc.userUid] = doc.items || [];
    });
    inMemoryState.addresses = nextAddresses;

    const nextReviews = {};
    reviewsList.forEach((doc) => {
      if (doc.productId) nextReviews[doc.productId] = doc.items || [];
    });
    inMemoryState.reviews = nextReviews;

    inMemoryState.hydrated = true;
    lastMongoSyncMs = Date.now();

    return { state: inMemoryState, source: "mongodb-atlas" };
  } catch {
    return { state: inMemoryState, source: "memory-fallback" };
  }
}
