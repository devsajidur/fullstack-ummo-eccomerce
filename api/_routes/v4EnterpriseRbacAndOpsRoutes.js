import crypto from "node:crypto";
import {
  commitAtomicMongoTransaction,
  commitDurableMongoWrite,
  getFullState,
  requireDurableMongoDb,
  runTrackedMongoOp,
  saveCloudMirrorState,
  stripMongoImmutableId,
} from "../db.js";
import {
  ADMIN_TOKEN_TTL_MS,
  asSafeEmail,
  asSafeId,
  canAccessUser,
  checkAdminLoginRateLimitDurable,
  clearAdminLoginFailuresDurable,
  createAdminSessionToken,
  hasAdminPermission,
  isAuthSecretConfigured,
  isDemoAdminEnabled,
  isLegacyOwnerAuthEnabled,
  parseJsonBody,
  recordAdminLoginFailureDurable,
  requireAdminPermission,
  requireSuperOwner,
  resolveCaller,
  sendJson,
  setAdminAuthCookies,
  syncSecurityGuardFromDb,
} from "../security.js";
import {
  getExpectedFirebaseProjectId,
  verifyFirebaseGoogleIdToken,
} from "../_services/firebaseIdTokenVerifier.js";
import {
  authenticateVerifiedGoogleAdmin,
  inviteStaffMemberDurable,
  isInvitationExpired,
  loadAuthoritativeGoogleRbac,
  mutateStaffAuthorityDurable,
  PERMISSION_GROUPS,
  recordStaffOperationalActivityDurable,
  SENSITIVE_PERMISSION_KEYS,
  STAFF_ROLE_PRESETS,
} from "../_services/enterpriseRbacService.js";
import {
  buildCanonicalVariantId,
  buildCanonicalVariantKey,
  maskContactDisplay,
  recomputeParentStockFromVariants,
  recordAuditLog,
  resolveAuthoritativeVariantInventory,
  V3_COLLECTIONS,
} from "../_services/v3DomainModel.js";
import { triggerRestockNotificationsForVariant } from "../_services/waitlistAndNotificationService.js";
import { refundPaymentByAdmin } from "../paymentService.js";
import { INITIAL_CATALOG_SEED } from "../../src/services/catalogSeed.js";
import {
  normalizeColorList,
  normalizeSizeList,
} from "../../src/utils/productVariants.js";

const RETURN_REQUESTS_COLLECTION = "return_requests";

async function resolveOrderWithDbFallback(state, db, orderId) {
  let found = (state.orders || []).find(
    (o) => String(o.orderId || o.id) === String(orderId)
  );
  if (found) return found;
  if (db && typeof db.collection === "function") {
    try {
      const col = db.collection("orders");
      if (typeof col?.findOne === "function") {
        found = await col.findOne({
          $or: [{ orderId: String(orderId) }, { id: String(orderId) }],
        });
        if (found) {
          state.orders = [found, ...(state.orders || [])];
          return found;
        }
      }
    } catch {
      // fallback
    }
  }
  return null;
}

async function refreshOrdersFromDbIfPresent(state, db) {
  if (db && typeof db.collection === "function") {
    try {
      const col = db.collection("orders");
      if (typeof col?.find === "function") {
        const docs = await col.find({}).toArray();
        if (Array.isArray(docs) && docs.length > (state.orders || []).length) {
          state.orders = docs;
        }
      }
    } catch {
      // fallback
    }
  }
  return state.orders || [];
}

async function loadReturnRequests(db, state) {
  if (Array.isArray(state.returnRequests)) {
    return state.returnRequests;
  }
  if (db && typeof db.collection === "function") {
    try {
      const col = db.collection(RETURN_REQUESTS_COLLECTION);
      if (typeof col?.find === "function") {
        const docs = await col.find({}).toArray();
        state.returnRequests = Array.isArray(docs) ? docs : [];
        return state.returnRequests;
      }
    } catch {
      // fallback
    }
  }
  state.returnRequests = [];
  return state.returnRequests;
}

async function loadInventoryMovements(db, state) {
  if (Array.isArray(state.v3?.inventoryMovements) && state.v3.inventoryMovements.length > 0) {
    return state.v3.inventoryMovements;
  }
  if (db && typeof db.collection === "function") {
    try {
      const col = db.collection(V3_COLLECTIONS.INVENTORY_MOVEMENTS);
      if (typeof col?.find === "function") {
        const docs = await col.find({}).toArray();
        if (!state.v3) state.v3 = {};
        state.v3.inventoryMovements = Array.isArray(docs)
          ? docs.sort(
              (a, b) =>
                Date.parse(b.occurredAt || 0) - Date.parse(a.occurredAt || 0)
            )
          : [];
        return state.v3.inventoryMovements;
      }
    } catch {
      // fallback
    }
  }
  return state.v3?.inventoryMovements || [];
}

export async function handleV4EnterpriseRbacAndOpsRoutes({
  req,
  res,
  method,
  path,
  urlObj,
  securityDb,
}) {
  // ---------------------------------------------------------------------------
  // 1. PUBLIC SAFE ADMIN AUTH CONFIG (NO SECRETS / NO EMAIL EXPOSURE)
  // ---------------------------------------------------------------------------
  if (path === "/admin/auth/config") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const rbac = securityDb
      ? await loadAuthoritativeGoogleRbac(securityDb)
      : null;
    sendJson(req, res, 200, {
      status: "ok",
      googleAuthEnabled: true,
      firebaseProjectId: getExpectedFirebaseProjectId(),
      superOwnerBootstrapped: Boolean(rbac?.superOwner?.uid),
      demoAdminEnabled: isDemoAdminEnabled(),
      legacyPasswordEnabled: isLegacyOwnerAuthEnabled(),
    });
    return true;
  }

  // ---------------------------------------------------------------------------
  // 2. SERVER-VERIFIED FIREBASE GOOGLE SUPER_OWNER & STAFF LOGIN
  // ---------------------------------------------------------------------------
  if (path === "/admin/auth/google") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    if (!isAuthSecretConfigured()) {
      sendJson(req, res, 503, {
        error:
          "Administrator authentication is unavailable because AUTH_SECRET is not configured on the server.",
        code: "AUTH_SECRET_MISSING",
      });
      return true;
    }
    if (!securityDb) {
      sendJson(req, res, 503, {
        error:
          "Administrator Google authentication requires an active MongoDB connection (fail-closed).",
        code: "DB_UNAVAILABLE",
      });
      return true;
    }

    const { sanitized: body, hadOperator } = await parseJsonBody(req);
    if (hadOperator) {
      sendJson(req, res, 400, { error: "Invalid request parameters." });
      return true;
    }

    const clientIp =
      String(
        req.headers?.["x-forwarded-for"] ||
          req.headers?.["x-real-ip"] ||
          "local"
      )
        .split(",")[0]
        .trim() || "local";
    const rateKey = `google-admin::${clientIp}`;
    const rateStatus = await checkAdminLoginRateLimitDurable(rateKey, securityDb);
    if (!rateStatus.allowed) {
      res.setHeader("Retry-After", String(rateStatus.retryAfterSeconds));
      sendJson(req, res, 429, {
        error: `Too many failed administrator authentication attempts. Retry in ${rateStatus.retryAfterSeconds}s.`,
        code: "RATE_LIMITED",
        retryAfterSeconds: rateStatus.retryAfterSeconds,
      });
      return true;
    }

    const authHeader = String(req.headers?.authorization || "").trim();
    const bearerIdToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const rawIdToken =
      typeof body.idToken === "string" && body.idToken.trim()
        ? body.idToken.trim()
        : bearerIdToken;

    let verifiedGoogle;
    try {
      verifiedGoogle = await verifyFirebaseGoogleIdToken(rawIdToken);
    } catch (verifyErr) {
      await recordAdminLoginFailureDurable(rateKey, securityDb);
      sendJson(req, res, verifyErr.statusCode || 401, {
        error: verifyErr.message || "Google ID token verification failed.",
        code: verifyErr.code || "ID_TOKEN_INVALID",
      });
      return true;
    }

    let authOutcome;
    try {
      authOutcome = await authenticateVerifiedGoogleAdmin({
        verifiedToken: verifiedGoogle,
        db: securityDb,
        clientIp,
        userAgent: req.headers?.["user-agent"] || "",
      });
    } catch (rbacErr) {
      await recordAdminLoginFailureDurable(
        `${rateKey}::${verifiedGoogle.email}`,
        securityDb
      );
      sendJson(req, res, rbacErr.statusCode || 403, {
        error: rbacErr.message || "Google administrator authorization denied.",
        code: rbacErr.code || "ADMIN_IDENTITY_FORBIDDEN",
      });
      return true;
    }

    await clearAdminLoginFailuresDurable(rateKey, securityDb);
    await syncSecurityGuardFromDb(securityDb);

    const adminToken = createAdminSessionToken({
      uid: authOutcome.uid,
      email: authOutcome.email,
      role: "ADMIN",
      adminRole: authOutcome.adminRole,
      authProvider: "GOOGLE",
      staffId: authOutcome.staffId,
      sessionVersion: authOutcome.sessionVersion,
      ttlMs: ADMIN_TOKEN_TTL_MS,
    });

    const csrfToken = setAdminAuthCookies(
      req,
      res,
      adminToken,
      ADMIN_TOKEN_TTL_MS
    );

    const { state } = await getFullState();
    await recordAuditLog(state, securityDb, {
      action: authOutcome.isSuperOwner
        ? authOutcome.bootstrapped
          ? "SUPER_OWNER_GOOGLE_BOOTSTRAPPED"
          : "SUPER_OWNER_GOOGLE_LOGIN"
        : "STAFF_GOOGLE_LOGIN",
      caller: {
        uid: authOutcome.uid,
        email: authOutcome.email,
        isAdmin: true,
      },
      targetType: "admin_session",
      targetId: authOutcome.staffId || authOutcome.uid,
      summary: `${authOutcome.adminRole} Google session established for ${authOutcome.email}.`,
    });

    sendJson(req, res, 200, {
      status: "ok",
      adminToken,
      csrfToken,
      bootstrapped: authOutcome.bootstrapped,
      expiresAt: new Date(Date.now() + ADMIN_TOKEN_TTL_MS).toISOString(),
      user: {
        uid: authOutcome.uid,
        email: authOutcome.email,
        name: authOutcome.displayName,
        displayName: authOutcome.displayName,
        photoURL: authOutcome.photoURL,
        role: "ADMIN",
        adminRole: authOutcome.adminRole,
        isSuperOwner: authOutcome.isSuperOwner,
        staffId: authOutcome.staffId,
        authProvider: "GOOGLE",
        permissions: authOutcome.permissions,
      },
    });
    return true;
  }

  // ---------------------------------------------------------------------------
  // 3. ENTERPRISE STAFF RBAC MANAGEMENT (SUPER_OWNER ONLY FOR STAFF MUTATIONS)
  // ---------------------------------------------------------------------------
  if (path === "/admin/rbac/schema") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!caller.isAdmin || caller.isDemoAdmin) {
      sendJson(req, res, caller.isAuthenticated ? 403 : 401, {
        error: "Administrator authentication required.",
      });
      return true;
    }
    sendJson(req, res, 200, {
      status: "ok",
      permissionGroups: PERMISSION_GROUPS,
      rolePresets: STAFF_ROLE_PRESETS,
      sensitivePermissionKeys: SENSITIVE_PERMISSION_KEYS,
      callerAuthority: {
        adminRole: caller.adminRole,
        isSuperOwner: caller.isSuperOwner,
        staffId: caller.staffId,
        permissions: caller.permissions,
      },
    });
    return true;
  }

  if (path === "/admin/rbac/staff") {
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireSuperOwner(req, res, caller)) {
      return true;
    }
    const db = securityDb || (await requireDurableMongoDb());

    if (method === "GET") {
      const rbac = await loadAuthoritativeGoogleRbac(db);
      const nowMs = Date.now();
      const enrichedStaff = (rbac?.staff || []).map((s) => ({
        ...s,
        isExpired: isInvitationExpired(s, nowMs),
        effectiveStatus: isInvitationExpired(s, nowMs) ? "EXPIRED" : s.status,
      }));
      sendJson(req, res, 200, {
        status: "ok",
        superOwner: {
          email: rbac.superOwner.email,
          uidBound: Boolean(rbac.superOwner.uid),
          boundUidPreview: rbac.superOwner.uid
            ? `${rbac.superOwner.uid.slice(0, 6)}...${rbac.superOwner.uid.slice(-4)}`
            : null,
          boundAt: rbac.superOwner.boundAt,
          lastLoginAt: rbac.superOwner.lastLoginAt,
          immutable: rbac.superOwner.immutable,
          sessionVersion: rbac.superOwner.sessionVersion,
        },
        staff: enrichedStaff,
        authAuditTrail: (rbac.authAuditTrail || []).slice(0, 100),
        permissionGroups: PERMISSION_GROUPS,
        rolePresets: STAFF_ROLE_PRESETS,
        sensitivePermissionKeys: SENSITIVE_PERMISSION_KEYS,
      });
      return true;
    }

    if (method === "POST") {
      const { sanitized: body, hadOperator } = await parseJsonBody(req);
      if (hadOperator) {
        sendJson(req, res, 400, { error: "Disallowed query operators in payload." });
        return true;
      }
      const created = await inviteStaffMemberDurable({
        db,
        caller,
        email: body.email,
        displayName: body.displayName || "",
        rolePreset: body.rolePreset || "ORDER_OPS",
        permissionOverrides: body.permissionOverrides || {},
        expiresInHours: body.expiresInHours ?? 72,
        notes: body.notes || "",
      });
      await syncSecurityGuardFromDb(db);
      await recordAuditLog(state, db, {
        action: "STAFF_INVITATION_ISSUED",
        caller,
        targetType: "staff_member",
        targetId: created.staffId,
        summary: `Invited ${created.email} with role ${created.rolePreset} (expires ${created.expiresAt}).`,
      });
      sendJson(req, res, 201, { status: "ok", staff: created });
      return true;
    }

    if (method === "PATCH") {
      const { sanitized: body, hadOperator } = await parseJsonBody(req);
      if (hadOperator) {
        sendJson(req, res, 400, { error: "Disallowed query operators in payload." });
        return true;
      }
      const updated = await mutateStaffAuthorityDurable({
        db,
        caller,
        staffId: asSafeId(body.staffId, 80),
        operation: body.operation || "UPDATE_PERMISSIONS",
        rolePreset: body.rolePreset,
        permissionOverrides: body.permissionOverrides,
        displayName: body.displayName,
        expiresInHours: body.expiresInHours,
        notes: body.notes,
      });
      await syncSecurityGuardFromDb(db);
      await recordAuditLog(state, db, {
        action: `STAFF_${String(body.operation || "UPDATE_PERMISSIONS").toUpperCase()}`,
        caller,
        targetType: "staff_member",
        targetId: updated.staffId,
        summary: `Updated staff ${updated.email} -> status=${updated.status}, role=${updated.rolePreset}, sessionVersion=${updated.sessionVersion}.`,
      });
      sendJson(req, res, 200, { status: "ok", staff: updated });
      return true;
    }

    sendJson(req, res, 405, { error: "Method not allowed" });
    return true;
  }

  // ---------------------------------------------------------------------------
  // 4. ATOMIC INVENTORY STEPPER & MOVEMENT LEDGER (IDEMPOTENT + CONCURRENCY-SAFE)
  // ---------------------------------------------------------------------------
  if (path === "/admin/inventory/movements") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireAdminPermission(req, res, caller, "inventory.view")) {
      return true;
    }
    const db = securityDb || (await requireDurableMongoDb());
    const allMovements = await loadInventoryMovements(db, state);
    const filterPid = asSafeId(urlObj.searchParams.get("productId") || "", 64);
    const filtered = filterPid
      ? allMovements.filter((m) => String(m.productId) === filterPid)
      : allMovements;

    sendJson(req, res, 200, {
      status: "ok",
      movements: filtered.slice(0, 200),
    });
    return true;
  }

  if (path === "/admin/inventory/adjust") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body, hadOperator } = await parseJsonBody(req);
    if (hadOperator) {
      sendJson(req, res, 400, { error: "Disallowed query operators in payload." });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireAdminPermission(req, res, caller, "inventory.update")) {
      return true;
    }

    const db = await requireDurableMongoDb();
    const productId = asSafeId(body.productId, 64);
    const size = asSafeId(body.size || "", 32);
    const color = asSafeId(body.color || "", 32);
    const reason =
      asSafeId(body.reason || "Mobile Admin Stepper Adjustment", 200) ||
      "Inventory Adjustment";
    const idempotencyKey = asSafeId(
      req.headers?.["idempotency-key"] ||
        req.headers?.["Idempotency-Key"] ||
        body.idempotencyKey ||
        "",
      128
    );

    if (!productId) {
      sendJson(req, res, 400, { error: "Valid productId is required." });
      return true;
    }

    const hasDelta = body.delta !== undefined && body.delta !== null;
    const hasTarget = body.targetStock !== undefined && body.targetStock !== null;
    if (!hasDelta && !hasTarget) {
      sendJson(req, res, 400, {
        error: "Either integer delta or targetStock must be provided.",
      });
      return true;
    }
    if (hasDelta && (!Number.isInteger(Number(body.delta)) || Math.abs(Number(body.delta)) > 50000)) {
      sendJson(req, res, 400, { error: "delta must be a bounded integer." });
      return true;
    }
    if (hasTarget && (!Number.isInteger(Number(body.targetStock)) || Number(body.targetStock) < 0 || Number(body.targetStock) > 100000)) {
      sendJson(req, res, 400, { error: "targetStock must be an integer between 0 and 100000." });
      return true;
    }

    // Large write-off guard (> 25 units removed in single action requires inventory.approve)
    if (
      hasDelta &&
      Number(body.delta) < -25 &&
      !hasAdminPermission(caller, "inventory.approve")
    ) {
      sendJson(req, res, 403, {
        error:
          "Large inventory write-offs (>25 units) require 'inventory.approve' permission.",
        code: "RBAC_PERMISSION_DENIED",
        missingPermissions: ["inventory.approve"],
      });
      return true;
    }

    const movementsList = await loadInventoryMovements(db, state);
    if (idempotencyKey) {
      const existingMove = movementsList.find(
        (m) => m.idempotencyKey && m.idempotencyKey === idempotencyKey
      );
      if (existingMove) {
        sendJson(req, res, 200, {
          status: "ok",
          idempotentReplay: true,
          movement: existingMove,
          previousStock: existingMove.previousStock,
          newStock: existingMove.newStock,
        });
        return true;
      }
      if (typeof db?.collection === "function") {
        const dbExisting = await db
          .collection(V3_COLLECTIONS.INVENTORY_MOVEMENTS)
          .findOne({ idempotencyKey });
        if (dbExisting) {
          sendJson(req, res, 200, {
            status: "ok",
            idempotentReplay: true,
            movement: dbExisting,
            previousStock: dbExisting.previousStock,
            newStock: dbExisting.newStock,
          });
          return true;
        }
      }
    }

    // Read fresh store_config directly inside durable transaction boundary to prevent lost updates
    let movementRecord = null;
    let updatedProdSnapshot = null;
    let restockTrigger = { queuedJobs: 0, matchedWaitlists: 0 };

    await commitAtomicMongoTransaction(
      async (txDb, session) => {
        const sessionOpt = session ? { session } : {};
        const liveGlobalDoc =
          (await txDb
            .collection("store_config")
            .findOne({ _id: "global" }, sessionOpt)) || state.storeConfig || {};
        const customList = Array.isArray(liveGlobalDoc.customProducts)
          ? [...liveGlobalDoc.customProducts]
          : [];
        const existingCustom = customList.find((p) => String(p.id) === productId);
        const existingSeed = INITIAL_CATALOG_SEED.find(
          (p) => String(p.id) === productId
        );
        if (!existingCustom && !existingSeed) {
          const notFound = new Error(`Product ${productId} not found.`);
          notFound.statusCode = 404;
          notFound.exposeMessage = true;
          throw notFound;
        }

        const baseProd = { ...(existingSeed || {}), ...(existingCustom || {}) };
        const useVariant = Boolean(
          size || color || (Array.isArray(baseProd.variants) && baseProd.variants.length > 0 && (size || color))
        );

        let prevStock = 0;
        let nextStock = 0;
        let vKey = buildCanonicalVariantKey(size, color);
        let vId = buildCanonicalVariantId(productId, size, color);

        if (useVariant) {
          const prevInv = resolveAuthoritativeVariantInventory(
            baseProd,
            size,
            color,
            baseProd.stock ?? 20
          );
          prevStock = Number(prevInv.stock ?? 0);
          nextStock = hasDelta
            ? prevStock + Number(body.delta)
            : Number(body.targetStock);
        } else {
          prevStock = Math.max(0, Number(baseProd.stock ?? 20));
          nextStock = hasDelta
            ? prevStock + Number(body.delta)
            : Number(body.targetStock);
          vKey = "parent";
          vId = `${productId}::PARENT`;
        }

        if (nextStock < 0) {
          const stockErr = new Error(
            `Insufficient stock for adjustment (current: ${prevStock}, requested change: ${body.delta}).`
          );
          stockErr.statusCode = 409;
          stockErr.code = "INSUFFICIENT_STOCK";
          stockErr.exposeMessage = true;
          throw stockErr;
        }

        const nowIso = new Date().toISOString();
        if (useVariant) {
          const existingVariants = Array.isArray(baseProd.variants)
            ? [...baseProd.variants]
            : [];
          const vIdx = existingVariants.findIndex(
            (v) => buildCanonicalVariantKey(v.size, v.color) === vKey
          );
          const entry = {
            ...(vIdx >= 0 ? existingVariants[vIdx] : {}),
            variantId: vId,
            variantKey: vKey,
            size,
            color,
            price: Number(
              (vIdx >= 0 ? existingVariants[vIdx]?.price : null) ||
                baseProd.price ||
                29.99
            ),
            stock: nextStock,
            status: "ACTIVE",
          };
          if (vIdx >= 0) existingVariants[vIdx] = entry;
          else existingVariants.push(entry);

          updatedProdSnapshot = recomputeParentStockFromVariants({
            ...baseProd,
            hasCustomVariants: true,
            sizes: size
              ? normalizeSizeList([...(baseProd.sizes || []), size])
              : normalizeSizeList(baseProd.sizes || []),
            colors: color
              ? normalizeColorList([...(baseProd.colors || []), color])
              : normalizeColorList(baseProd.colors || []),
            variants: existingVariants,
            updatedAt: nowIso,
          });
        } else {
          updatedProdSnapshot = {
            ...baseProd,
            stock: nextStock,
            updatedAt: nowIso,
          };
        }

        const nextConfig = stripMongoImmutableId({
          ...liveGlobalDoc,
          customProducts: [
            updatedProdSnapshot,
            ...customList.filter((p) => String(p.id) !== productId),
          ],
          updatedAt: nowIso,
        });

        movementRecord = {
          movementId: `MOV-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
          productId,
          productTitle: String(updatedProdSnapshot.title || `Product #${productId}`),
          variantId: vId,
          variantKey: vKey,
          size: size || null,
          color: color || null,
          previousStock: prevStock,
          delta: nextStock - prevStock,
          newStock: nextStock,
          reason,
          actorUid: caller.uid || "admin",
          actorEmail: caller.email || "admin",
          actorRole: caller.adminRole || "SUPER_OWNER",
          ...(idempotencyKey ? { idempotencyKey } : {}),
          occurredAt: nowIso,
        };

        await runTrackedMongoOp("store_config", "updateOne", () =>
          txDb
            .collection("store_config")
            .updateOne(
              { _id: "global" },
              { $set: nextConfig },
              { upsert: true, ...sessionOpt }
            )
        );
        await runTrackedMongoOp(
          V3_COLLECTIONS.INVENTORY_MOVEMENTS,
          "insertOne",
          () =>
            txDb
              .collection(V3_COLLECTIONS.INVENTORY_MOVEMENTS)
              .insertOne({ ...movementRecord }, sessionOpt)
        );

        state.storeConfig = { ...state.storeConfig, ...nextConfig };

        if (prevStock <= 0 && nextStock > 0) {
          restockTrigger = await triggerRestockNotificationsForVariant(
            {
              productId,
              size,
              color,
              previousStock: prevStock,
              newStock: nextStock,
            },
            state,
            txDb,
            caller
          );
        }

        await recordAuditLog(state, txDb, {
          action: "INVENTORY_STEPPER_ADJUSTED",
          caller,
          targetType: "inventory",
          targetId: vId,
          summary: `${movementRecord.productTitle} (${vKey}) stock ${prevStock} -> ${nextStock} (${movementRecord.delta >= 0 ? "+" : ""}${movementRecord.delta}) · ${reason}`,
        });
      },
      { collection: "store_config", operation: "inventoryAdjust" }
    );

    if (!state.v3) state.v3 = {};
    state.v3.inventoryMovements = [
      movementRecord,
      ...(state.v3.inventoryMovements || []),
    ].slice(0, 500);
    await recordStaffOperationalActivityDurable({
      db,
      caller,
      action: "INVENTORY_ADJUSTED",
      summary: `${movementRecord.productTitle}: ${movementRecord.previousStock} -> ${movementRecord.newStock}`,
    });
    await saveCloudMirrorState(state);

    sendJson(req, res, 200, {
      status: "ok",
      idempotentReplay: false,
      product: updatedProdSnapshot,
      movement: movementRecord,
      previousStock: movementRecord.previousStock,
      newStock: movementRecord.newStock,
      restockNotifications: restockTrigger,
    });
    return true;
  }

  // ---------------------------------------------------------------------------
  // 5. REAL SHIPPING & FULFILLMENT CHECKPOINTS (ZERO FABRICATED COURIERS)
  // ---------------------------------------------------------------------------
  if (path === "/admin/orders/shipping") {
    if (method !== "POST" && method !== "PATCH") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body, hadOperator } = await parseJsonBody(req);
    if (hadOperator) {
      sendJson(req, res, 400, { error: "Invalid request parameters." });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireAdminPermission(req, res, caller, "shipping.update")) {
      return true;
    }

    const orderId = asSafeId(body.orderId, 64);
    const db = await requireDurableMongoDb();
    const targetOrder = await resolveOrderWithDbFallback(state, db, orderId);
    if (!targetOrder) {
      sendJson(req, res, 404, { error: "Order not found." });
      return true;
    }
    const nowIso = new Date().toISOString();
    const carrierName = asSafeId(body.carrierName ?? targetOrder.shippingTracking?.carrierName ?? "", 80);
    const trackingNumber = asSafeId(body.trackingNumber ?? targetOrder.shippingTracking?.trackingNumber ?? "", 80);
    const dispatchHub = asSafeId(body.dispatchHub ?? targetOrder.shippingTracking?.dispatchHub ?? "", 80);
    const estimatedDelivery = asSafeId(body.estimatedDelivery ?? targetOrder.shippingTracking?.estimatedDelivery ?? "", 64);
    const checkpointNote = asSafeId(body.checkpointNote || "", 240);
    const nextStatusRaw = body.status ? asSafeId(body.status, 32).toUpperCase() : "";
    const allowedFulfillment = new Set(["PROCESSING", "SHIPPED", "DELIVERED"]);
    const nextStatus = allowedFulfillment.has(nextStatusRaw)
      ? nextStatusRaw
      : targetOrder.status;

    const prevTimeline = Array.isArray(targetOrder.shippingTracking?.timeline)
      ? targetOrder.shippingTracking.timeline
      : [];
    const nextTimeline = checkpointNote
      ? [
          {
            checkpointId: `SHP-${Date.now()}`,
            status: nextStatus,
            hub: dispatchHub || null,
            note: checkpointNote,
            recordedBy: caller.email || "admin",
            occurredAt: nowIso,
          },
          ...prevTimeline,
        ].slice(0, 30)
      : prevTimeline;

    const shippingTracking = {
      carrierName: carrierName || null,
      trackingNumber: trackingNumber || null,
      dispatchHub: dispatchHub || null,
      estimatedDelivery: estimatedDelivery || null,
      updatedAt: nowIso,
      updatedBy: caller.email || "admin",
      timeline: nextTimeline,
    };

    await commitDurableMongoWrite(async (txDb) => {
      await txDb.collection("orders").updateOne(
        { $or: [{ orderId }, { id: orderId }] },
        {
          $set: {
            status: nextStatus,
            shippingTracking,
            updatedAt: nowIso,
          },
        }
      );
      await recordAuditLog(state, txDb, {
        action: "ORDER_SHIPPING_UPDATED",
        caller,
        targetType: "order",
        targetId: orderId,
        summary: `Updated shipping for ${orderId} (status=${nextStatus}, carrier=${carrierName || "unspecified"}, tracking=${trackingNumber || "none"}).`,
      });
    });

    state.orders = state.orders.map((o) =>
      String(o.orderId || o.id) === orderId
        ? { ...o, status: nextStatus, shippingTracking, updatedAt: nowIso }
        : o
    );
    await recordStaffOperationalActivityDurable({
      db,
      caller,
      action: "ORDER_SHIPPING_UPDATED",
      summary: `Order ${orderId} shipping updated (${nextStatus}).`,
    });
    await saveCloudMirrorState(state);

    sendJson(req, res, 200, {
      status: "ok",
      orderId,
      orderStatus: nextStatus,
      shippingTracking,
    });
    return true;
  }

  // ---------------------------------------------------------------------------
  // 6. RETURNS, RMA & RETURNED-ITEM INVENTORY RECONCILIATION
  // ---------------------------------------------------------------------------
  if (path === "/returns") {
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!caller.isAuthenticated) {
      sendJson(req, res, 401, { error: "Authentication required to access returns." });
      return true;
    }
    const db = securityDb || (await requireDurableMongoDb());
    const allReturns = await loadReturnRequests(db, state);

    if (method === "GET") {
      if (caller.isAdmin && !caller.isDemoAdmin) {
        if (!requireAdminPermission(req, res, caller, "returns.view")) {
          return true;
        }
        sendJson(req, res, 200, { status: "ok", returns: allReturns });
        return true;
      }
      const myReturns = allReturns.filter(
        (r) =>
          String(r.userUid) === String(caller.uid) ||
          (caller.email &&
            String(r.customerEmail || "").toLowerCase() ===
              String(caller.email).toLowerCase())
      );
      sendJson(req, res, 200, { status: "ok", returns: myReturns });
      return true;
    }

    if (method === "POST") {
      const { sanitized: body, hadOperator } = await parseJsonBody(req);
      if (hadOperator) {
        sendJson(req, res, 400, { error: "Invalid return request payload." });
        return true;
      }
      if (caller.isAdmin && !caller.isSuperOwner && !hasAdminPermission(caller, "returns.create")) {
        sendJson(req, res, 403, {
          error: "Missing 'returns.create' permission.",
          code: "RBAC_PERMISSION_DENIED",
        });
        return true;
      }

      const orderId = asSafeId(body.orderId, 64);
      const targetOrder = await resolveOrderWithDbFallback(state, db, orderId);
      if (!targetOrder) {
        sendJson(req, res, 404, { error: "Order not found." });
        return true;
      }

      // Strict customer data isolation (IDOR prevention)
      if (!caller.isAdmin) {
        const ownsOrder =
          (caller.uid && String(targetOrder.userUid) === String(caller.uid)) ||
          (caller.email &&
            String(targetOrder.email || "").toLowerCase() ===
              String(caller.email).toLowerCase());
        if (!ownsOrder) {
          sendJson(req, res, 403, {
            error: "Forbidden: You can only submit a return request for your own order.",
            code: "IDOR_FORBIDDEN",
          });
          return true;
        }
      }

      const reason = asSafeId(body.reason || "", 300);
      if (!reason || reason.length < 4) {
        sendJson(req, res, 400, {
          error: "Please provide a clear return or refund reason.",
        });
        return true;
      }

      const orderItems = Array.isArray(targetOrder.OrderItems)
        ? targetOrder.OrderItems
        : [];
      const requestedItemsRaw = Array.isArray(body.items) && body.items.length > 0
        ? body.items
        : orderItems.map((it) => ({
            productId: it.id,
            quantity: it.quentity || it.quantity || 1,
            selectedSize: it.selectedSize || "",
            selectedColor: it.selectedColor || "",
          }));

      const validatedItems = [];
      let estimatedRefundUsd = 0;
      for (const reqIt of requestedItemsRaw) {
        const pid = String(reqIt.productId || reqIt.id || "");
        const matchLine = orderItems.find((oi) => String(oi.id) === pid);
        if (!matchLine) continue;
        const maxQty = Math.max(1, Number(matchLine.quentity || matchLine.quantity || 1));
        const qty = Math.min(maxQty, Math.max(1, Math.round(Number(reqIt.quantity || 1))));
        const unitPrice = Number(matchLine.price || 0);
        validatedItems.push({
          productId: pid,
          title: String(matchLine.title || `Product #${pid}`),
          quantity: qty,
          unitPrice,
          selectedSize: String(matchLine.selectedSize || reqIt.selectedSize || ""),
          selectedColor: String(matchLine.selectedColor || reqIt.selectedColor || ""),
        });
        estimatedRefundUsd += unitPrice * qty;
      }

      if (validatedItems.length === 0) {
        sendJson(req, res, 400, {
          error: "No valid order items matched the return request.",
        });
        return true;
      }

      const cappedRefundUsd = Number(
        Math.min(Number(targetOrder.totalAmount || estimatedRefundUsd), estimatedRefundUsd).toFixed(2)
      );
      const resolutionRaw = String(body.resolutionType || "REFUND").toUpperCase();
      const resolutionType = ["REFUND", "EXCHANGE", "STORE_CREDIT"].includes(resolutionRaw)
        ? resolutionRaw
        : "REFUND";

      const nowIso = new Date().toISOString();
      const rmaDoc = {
        returnId: `RMA-${Date.now()}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
        orderId,
        userUid: String(targetOrder.userUid || caller.uid || "guest"),
        customerEmail: String(targetOrder.email || caller.email || ""),
        customerName: String(
          `${targetOrder.firstName || ""} ${targetOrder.lastName || ""}`.trim() ||
            "Customer"
        ),
        items: validatedItems,
        reason,
        customerNotes: asSafeId(body.customerNotes || "", 500),
        resolutionType,
        requestedRefundAmount: cappedRefundUsd,
        currency: "USD",
        status: "REQUESTED",
        inventoryReconciled: false,
        refundExecuted: false,
        adminNotes: "",
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await commitDurableMongoWrite(async (txDb) => {
        await txDb
          .collection(RETURN_REQUESTS_COLLECTION)
          .updateOne({ returnId: rmaDoc.returnId }, { $set: rmaDoc }, { upsert: true });
        await recordAuditLog(state, txDb, {
          action: "RETURN_RMA_REQUESTED",
          caller,
          targetType: "return_request",
          targetId: rmaDoc.returnId,
          summary: `RMA ${rmaDoc.returnId} submitted for order ${orderId} ($${cappedRefundUsd} USD).`,
        });
      });

      state.returnRequests = [rmaDoc, ...allReturns];
      await saveCloudMirrorState(state);

      sendJson(req, res, 201, { status: "ok", returnRequest: rmaDoc });
      return true;
    }

    sendJson(req, res, 405, { error: "Method not allowed" });
    return true;
  }

  if (path === "/admin/returns") {
    if (method !== "PATCH" && method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body, hadOperator } = await parseJsonBody(req);
    if (hadOperator) {
      sendJson(req, res, 400, { error: "Invalid request parameters." });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    const db = await requireDurableMongoDb();
    const allReturns = await loadReturnRequests(db, state);

    const returnId = asSafeId(body.returnId, 64);
    const existing = allReturns.find((r) => String(r.returnId) === returnId);
    if (!existing) {
      sendJson(req, res, 404, { error: "Return request (RMA) not found." });
      return true;
    }

    const nextStatus = asSafeId(body.status || existing.status, 32).toUpperCase();
    const allowedRmaStatuses = new Set([
      "REQUESTED",
      "INSPECTING",
      "APPROVED",
      "REJECTED",
      "COMPLETED",
    ]);
    if (!allowedRmaStatuses.has(nextStatus)) {
      sendJson(req, res, 400, { error: "Disallowed RMA status." });
      return true;
    }

    const needsApprovePerm =
      nextStatus === "APPROVED" ||
      nextStatus === "COMPLETED" ||
      body.restockItems === true;
    if (
      !requireAdminPermission(
        req,
        res,
        caller,
        needsApprovePerm ? "returns.approve" : "returns.update"
      )
    ) {
      return true;
    }

    if (body.executeRefund === true) {
      if (!requireAdminPermission(req, res, caller, "refunds.approve")) {
        return true;
      }
    }

    const nowIso = new Date().toISOString();
    let reconciledNow = false;
    const newMovements = [];

    if (body.restockItems === true && !existing.inventoryReconciled) {
      const customList = Array.isArray(state.storeConfig?.customProducts)
        ? [...state.storeConfig.customProducts]
        : [];

      for (const item of existing.items || []) {
        const pid = String(item.productId);
        const qty = Math.max(1, Number(item.quantity || 1));
        const curCustom = customList.find((p) => String(p.id) === pid);
        const curSeed = INITIAL_CATALOG_SEED.find((p) => String(p.id) === pid);
        if (!curCustom && !curSeed) continue;

        const baseProd = { ...(curSeed || {}), ...(curCustom || {}) };
        const sz = String(item.selectedSize || "");
        const cl = String(item.selectedColor || "");
        const hasVars = Boolean(
          (sz || cl) && Array.isArray(baseProd.variants) && baseProd.variants.length > 0
        );

        let updatedProd;
        let prevStock = 0;
        let nextStock = 0;
        let vKey = "parent";
        if (hasVars) {
          vKey = buildCanonicalVariantKey(sz, cl);
          const prevInv = resolveAuthoritativeVariantInventory(
            baseProd,
            sz,
            cl,
            baseProd.stock ?? 20
          );
          prevStock = Number(prevInv.stock ?? 0);
          nextStock = prevStock + qty;
          const nextVars = baseProd.variants.map((v) =>
            buildCanonicalVariantKey(v.size, v.color) === vKey
              ? { ...v, stock: nextStock }
              : v
          );
          updatedProd = recomputeParentStockFromVariants({
            ...baseProd,
            variants: nextVars,
            updatedAt: nowIso,
          });
        } else {
          prevStock = Math.max(0, Number(baseProd.stock ?? 20));
          nextStock = prevStock + qty;
          updatedProd = { ...baseProd, stock: nextStock, updatedAt: nowIso };
        }

        const existingIdx = customList.findIndex((p) => String(p.id) === pid);
        if (existingIdx >= 0) customList[existingIdx] = updatedProd;
        else customList.unshift(updatedProd);

        newMovements.push({
          movementId: `MOV-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`,
          productId: pid,
          productTitle: String(updatedProd.title || item.title),
          variantId: buildCanonicalVariantId(pid, sz, cl),
          variantKey: vKey,
          size: sz || null,
          color: cl || null,
          previousStock: prevStock,
          delta: qty,
          newStock: nextStock,
          reason: `Returned-Item Inventory Reconciliation (${existing.returnId})`,
          actorUid: caller.uid || "admin",
          actorEmail: caller.email || "admin",
          actorRole: caller.adminRole || "SUPER_OWNER",
          idempotencyKey: `rma-restock::${existing.returnId}::${pid}::${vKey}`,
          occurredAt: nowIso,
        });
      }

      state.storeConfig = {
        ...state.storeConfig,
        customProducts: customList,
        updatedAt: nowIso,
      };
      reconciledNow = true;
    }

    let refundResult = null;
    if (body.executeRefund === true && !existing.refundExecuted) {
      await resolveOrderWithDbFallback(state, db, existing.orderId);
      const requestedAmt =
        body.refundAmount !== undefined
          ? Number(body.refundAmount)
          : Number(existing.requestedRefundAmount || 0);
      refundResult = refundPaymentByAdmin({
        orderId: existing.orderId,
        refundAmount: requestedAmt,
        reason: `RMA ${existing.returnId}: ${existing.reason}`,
        restockItems: false, // Already reconciled cleanly per-item above when requested
        state,
        caller,
      });
    }

    const updatedRma = {
      ...existing,
      status: refundResult ? "COMPLETED" : nextStatus,
      inventoryReconciled: existing.inventoryReconciled || reconciledNow,
      refundExecuted: existing.refundExecuted || Boolean(refundResult),
      ...(refundResult
        ? {
            refundedAmount: Number(
              refundResult.refundAmount ?? existing.requestedRefundAmount
            ),
            refundedAt: nowIso,
          }
        : {}),
      adminNotes:
        body.adminNotes !== undefined
          ? asSafeId(body.adminNotes, 400)
          : existing.adminNotes,
      reviewedBy: caller.email || "admin",
      updatedAt: nowIso,
    };

    await commitDurableMongoWrite(async (txDb) => {
      await txDb
        .collection(RETURN_REQUESTS_COLLECTION)
        .updateOne(
          { returnId },
          { $set: stripMongoImmutableId(updatedRma) },
          { upsert: true }
        );
      if (reconciledNow) {
        await txDb
          .collection("store_config")
          .updateOne(
            { _id: "global" },
            { $set: stripMongoImmutableId(state.storeConfig) },
            { upsert: true }
          );
        for (const mov of newMovements) {
          await txDb
            .collection(V3_COLLECTIONS.INVENTORY_MOVEMENTS)
            .insertOne({ ...mov });
        }
      }
      if (refundResult) {
        await txDb
          .collection("payments")
          .updateOne(
            { paymentId: refundResult.payment.paymentId },
            { $set: stripMongoImmutableId(refundResult.payment) },
            { upsert: true }
          );
        if (refundResult.order) {
          await txDb
            .collection("orders")
            .updateOne(
              {
                $or: [
                  { orderId: refundResult.order.orderId },
                  { id: refundResult.order.orderId },
                ],
              },
              { $set: stripMongoImmutableId(refundResult.order) }
            );
        }
      }
      await recordAuditLog(state, txDb, {
        action: "RETURN_RMA_PROCESSED",
        caller,
        targetType: "return_request",
        targetId: returnId,
        summary: `RMA ${returnId} -> ${updatedRma.status} (restocked=${reconciledNow}, refund=${Boolean(refundResult)}).`,
      });
    });

    if (newMovements.length > 0) {
      if (!state.v3) state.v3 = {};
      state.v3.inventoryMovements = [
        ...newMovements,
        ...(state.v3.inventoryMovements || []),
      ].slice(0, 500);
    }
    state.returnRequests = allReturns.map((r) =>
      String(r.returnId) === returnId ? updatedRma : r
    );
    await recordStaffOperationalActivityDurable({
      db,
      caller,
      action: "RETURN_RMA_PROCESSED",
      summary: `Processed ${returnId} -> ${updatedRma.status}`,
    });
    await saveCloudMirrorState(state);

    sendJson(req, res, 200, {
      status: "ok",
      returnRequest: updatedRma,
      inventoryReconciledNow: reconciledNow,
      refundResult,
    });
    return true;
  }

  // ---------------------------------------------------------------------------
  // 7. CUSTOMER NOTIFICATION PREFERENCES & ACCOUNT ISOLATION
  // ---------------------------------------------------------------------------
  if (path === "/customer/preferences") {
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!caller.isAuthenticated || !caller.uid) {
      sendJson(req, res, 401, {
        error: "Sign in required to manage account preferences.",
      });
      return true;
    }

    const targetUid = asSafeId(
      urlObj.searchParams.get("userUid") || caller.uid,
      128
    );
    if (!canAccessUser(caller, targetUid)) {
      sendJson(req, res, 403, {
        error: "Forbidden: Cannot access another customer's preferences.",
        code: "IDOR_FORBIDDEN",
      });
      return true;
    }

    const existingUser = (state.users || []).find(
      (u) => String(u.uid) === targetUid
    );
    const defaultPrefs = {
      orderUpdatesEmail: true,
      restockAlertsInApp: true,
      promotionalDropsEmail: false,
      preferredLocale: "en",
      specialDeliveryInstructions: "",
    };

    if (method === "GET") {
      sendJson(req, res, 200, {
        status: "ok",
        preferences: {
          ...defaultPrefs,
          ...(existingUser?.notificationPreferences || {}),
        },
      });
      return true;
    }

    if (method === "PUT" || method === "POST") {
      const { sanitized: body, hadOperator } = await parseJsonBody(req);
      if (hadOperator) {
        sendJson(req, res, 400, { error: "Invalid preferences payload." });
        return true;
      }

      const nextPrefs = {
        orderUpdatesEmail:
          typeof body.orderUpdatesEmail === "boolean"
            ? body.orderUpdatesEmail
            : existingUser?.notificationPreferences?.orderUpdatesEmail ?? true,
        restockAlertsInApp:
          typeof body.restockAlertsInApp === "boolean"
            ? body.restockAlertsInApp
            : existingUser?.notificationPreferences?.restockAlertsInApp ?? true,
        promotionalDropsEmail:
          typeof body.promotionalDropsEmail === "boolean"
            ? body.promotionalDropsEmail
            : existingUser?.notificationPreferences?.promotionalDropsEmail ?? false,
        preferredLocale: body.preferredLocale === "bn" ? "bn" : "en",
        specialDeliveryInstructions: asSafeId(
          body.specialDeliveryInstructions ??
            existingUser?.notificationPreferences?.specialDeliveryInstructions ??
            "",
          300
        ),
        updatedAt: new Date().toISOString(),
      };

      const nextUserDoc = {
        ...(existingUser || {
          uid: targetUid,
          email: caller.email || "",
          role: "CUSTOMER",
        }),
        notificationPreferences: nextPrefs,
        updatedAt: nextPrefs.updatedAt,
      };

      await commitDurableMongoWrite(async (txDb) => {
        await txDb
          .collection("users")
          .updateOne(
            { uid: targetUid },
            { $set: stripMongoImmutableId(nextUserDoc) },
            { upsert: true }
          );
      });

      state.users = [
        nextUserDoc,
        ...(state.users || []).filter((u) => String(u.uid) !== targetUid),
      ];
      await saveCloudMirrorState(state);

      sendJson(req, res, 200, { status: "ok", preferences: nextPrefs });
      return true;
    }

    sendJson(req, res, 405, { error: "Method not allowed" });
    return true;
  }

  // ---------------------------------------------------------------------------
  // 8. ADMIN AUDIT LOGS & REAL BUSINESS REPORTS (WITH RBAC & CSV EXPORT)
  // ---------------------------------------------------------------------------
  if (path === "/admin/audit-logs") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireAdminPermission(req, res, caller, "reports.view")) {
      return true;
    }
    const db = securityDb || (await requireDurableMongoDb());
    const movements = await loadInventoryMovements(db, state);
    const audits = state.v3?.auditLogs || [];
    sendJson(req, res, 200, {
      status: "ok",
      auditLogs: audits.slice(0, 200),
      inventoryMovements: movements.slice(0, 100),
    });
    return true;
  }

  if (path === "/admin/reports/summary") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    const format = String(urlObj.searchParams.get("format") || "json").toLowerCase();

    if (
      !requireAdminPermission(
        req,
        res,
        caller,
        format === "csv" ? ["reports.view", "reports.export"] : "reports.view"
      )
    ) {
      return true;
    }

    const db = securityDb || (await requireDurableMongoDb());
    const allReturns = await loadReturnRequests(db, state);
    const orders = await refreshOrdersFromDbIfPresent(state, db);
    const payments = state.payments || [];

    const nonCancelled = orders.filter((o) => o.status !== "CANCELLED");
    const grossOrderValueUsd = Number(
      nonCancelled
        .reduce((sum, o) => sum + Number(o.totalAmount || 0), 0)
        .toFixed(2)
    );
    const paidOrders = orders.filter(
      (o) =>
        String(o.paymentStatus || "").toUpperCase() === "PAID" ||
        String(o.paymentStatus || "").toUpperCase() === "PARTIALLY_REFUNDED"
    );
    const settledRevenueUsd = Number(
      paidOrders
        .reduce(
          (sum, o) =>
            sum +
            Math.max(
              0,
              Number(o.totalAmount || 0) - Number(o.refundedAmount || 0)
            ),
          0
        )
        .toFixed(2)
    );
    const totalRefundedUsd = Number(
      orders
        .reduce((sum, o) => sum + Number(o.refundedAmount || 0), 0)
        .toFixed(2)
    );

    const statusBreakdown = {};
    for (const o of orders) {
      const st = String(o.status || "PENDING").toUpperCase();
      statusBreakdown[st] = (statusBreakdown[st] || 0) + 1;
    }

    const canExportPii = hasAdminPermission(caller, "customers.export");
    const recentOrderLedger = orders.slice(0, 100).map((o) => ({
      orderId: o.orderId || o.id,
      date: o.date || o.createdAt || null,
      status: o.status || "PENDING",
      paymentStatus: o.paymentStatus || "UNPAID",
      paymentMethod: o.paymentGateway || o.paymentMethod || "cod",
      totalAmountUsd: Number(o.totalAmount || 0),
      refundedAmountUsd: Number(o.refundedAmount || 0),
      customerEmail: canExportPii
        ? o.email || ""
        : maskContactDisplay(o.email || ""),
    }));

    if (format === "csv") {
      const header =
        "orderId,date,status,paymentStatus,paymentMethod,totalAmountUsd,refundedAmountUsd,customerEmail";
      const lines = recentOrderLedger.map((row) =>
        [
          row.orderId,
          row.date || "",
          row.status,
          row.paymentStatus,
          row.paymentMethod,
          row.totalAmountUsd.toFixed(2),
          row.refundedAmountUsd.toFixed(2),
          `"${String(row.customerEmail || "").replace(/"/g, '""')}"`,
        ].join(",")
      );
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="ummo-v4-orders-report.csv"'
      );
      res.end([header, ...lines].join("\n"));
      return true;
    }

    sendJson(req, res, 200, {
      status: "ok",
      currency: "USD",
      generatedAt: new Date().toISOString(),
      kpis: {
        totalOrders: orders.length,
        paidOrdersCount: paidOrders.length,
        grossOrderValueUsd,
        settledRevenueUsd,
        totalRefundedUsd,
        totalPaymentsRecorded: payments.length,
        openReturnsCount: allReturns.filter(
          (r) => r.status === "REQUESTED" || r.status === "INSPECTING"
        ).length,
        totalCustomers: (state.users || []).filter((u) => u.role !== "ADMIN")
          .length,
      },
      statusBreakdown,
      recentOrderLedger,
    });
    return true;
  }

  return false;
}
