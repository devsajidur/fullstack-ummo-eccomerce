import {
  commitDurableMongoWrite,
  getFullState,
  saveCloudMirrorState,
} from "../db.js";
import {
  asSafeId,
  parseJsonBody,
  resolveCaller,
  sendDemoReadOnlyForbidden,
  sendJson,
} from "../security.js";
import {
  BULK_JOB_STATES,
  BULK_SCHEMA_ID,
  BULK_TEMPLATE_COLUMNS,
  createBulkImportPreviewJob,
  executeBulkImportChunk,
  exportCatalogToBulkCsv,
  generateBulkCsvTemplate,
  rollbackBulkImportJob,
} from "../_services/bulkImportService.js";
import {
  buildCanonicalVariantId,
  buildCanonicalVariantKey,
  recomputeParentStockFromVariants,
  recordAuditLog,
  resolveAuthoritativeVariantInventory,
  V3_COLLECTIONS,
} from "../_services/v3DomainModel.js";
import {
  buildAdminWaitlistDemandSummary,
  dispatchNotificationOutboxBatch,
  sanitizeWaitlistForClient,
  submitVariantWaitlistRequest,
  triggerRestockNotificationsForVariant,
  verifyWhatsAppWebhookSignature,
  withdrawWaitlistSubscription,
} from "../_services/waitlistAndNotificationService.js";
import { INITIAL_CATALOG_SEED } from "../../src/services/catalogSeed.js";
import { normalizeColorList, normalizeSizeList } from "../../src/utils/productVariants.js";

function requireOwnerAdmin(req, res, caller) {
  if (caller.isDemoAdmin) {
    sendDemoReadOnlyForbidden(req, res);
    return false;
  }
  if (!caller.isAdmin) {
    sendJson(req, res, caller.isAuthenticated ? 403 : 401, {
      error: "Owner Administrator authorization required.",
      code: "OWNER_ADMIN_REQUIRED",
    });
    return false;
  }
  return true;
}

export async function handleV3CatalogWaitlistAndNotificationRoutes({
  req,
  res,
  method,
  path,
  urlObj,
}) {
  // --------------------------------------------------------------------------
  // GATE 24 — ENTERPRISE BULK PRODUCT, VARIANTS & MULTI-IMAGE IMPORT
  // --------------------------------------------------------------------------
  if (path === "/admin/bulk-import/template") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireOwnerAdmin(req, res, caller)) return true;

    const format = String(urlObj.searchParams.get("format") || "json").toLowerCase();
    const csv = generateBulkCsvTemplate();
    if (format === "csv") {
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="ummo-bulk-catalog-v3-template.csv"'
      );
      res.end(csv);
      return true;
    }
    sendJson(req, res, 200, {
      status: "ok",
      schemaVersion: BULK_SCHEMA_ID,
      columns: BULK_TEMPLATE_COLUMNS,
      csvTemplate: csv,
    });
    return true;
  }

  if (path === "/admin/bulk-import/export") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireOwnerAdmin(req, res, caller)) return true;

    const csv = exportCatalogToBulkCsv(state);
    const format = String(urlObj.searchParams.get("format") || "json").toLowerCase();
    if (format === "csv") {
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/csv; charset=utf-8");
      res.setHeader(
        "Content-Disposition",
        'attachment; filename="ummo-catalog-export-v3.csv"'
      );
      res.end(csv);
      return true;
    }
    sendJson(req, res, 200, {
      status: "ok",
      schemaVersion: BULK_SCHEMA_ID,
      exportedAt: new Date().toISOString(),
      csv,
    });
    return true;
  }

  if (path === "/admin/bulk-import/jobs") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireOwnerAdmin(req, res, caller)) return true;

    const jobs = (state.v3?.bulkImportJobs || []).map((j) => ({
      importJobId: j.importJobId,
      schemaVersion: j.schemaVersion,
      updatePolicy: j.updatePolicy,
      status: j.status,
      totalRows: j.totalRows,
      validRowCount: j.validRowCount,
      errorRowCount: j.errorRowCount,
      proposedSummary: j.proposedSummary,
      checkpointIndex: j.checkpointIndex,
      processedOperations: j.processedOperations,
      createdCount: Array.isArray(j.createdProductIds) ? j.createdProductIds.length : 0,
      createdBy: j.createdBy,
      approvedBy: j.approvedBy,
      createdAt: j.createdAt,
      updatedAt: j.updatedAt,
    }));

    sendJson(req, res, 200, { status: "ok", jobs });
    return true;
  }

  if (path === "/admin/bulk-import/preview") {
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
    if (!requireOwnerAdmin(req, res, caller)) return true;

    let previewJob;
    await commitDurableMongoWrite(async (db) => {
      previewJob = await createBulkImportPreviewJob({
        csvText: body.csvText || "",
        rows: Array.isArray(body.rows) ? body.rows : null,
        columnMapping:
          body.columnMapping && typeof body.columnMapping === "object"
            ? body.columnMapping
            : {},
        assetManifest: Array.isArray(body.assetManifest) ? body.assetManifest : [],
        updatePolicy: body.updatePolicy || "PRESERVE_NON_EMPTY",
        state,
        db,
        caller,
      });
    });
    await saveCloudMirrorState(state);

    sendJson(req, res, 200, {
      status: "ok",
      job: {
        ...previewJob,
        stagedOperationsCount: previewJob.stagedOperations?.length || 0,
        stagedOperations: undefined,
      },
    });
    return true;
  }

  if (path === "/admin/bulk-import/execute") {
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
    if (!requireOwnerAdmin(req, res, caller)) return true;

    const importJobId = asSafeId(body.importJobId, 64);
    if (!importJobId) {
      sendJson(req, res, 400, { error: "Valid importJobId is required." });
      return true;
    }

    let execResult;
    await commitDurableMongoWrite(async (db) => {
      execResult = await executeBulkImportChunk({
        importJobId,
        chunkSize: body.chunkSize,
        onVariantStockRestocked: async (transition, st, txDb, actCaller) => {
          await triggerRestockNotificationsForVariant(transition, st, txDb, actCaller);
        },
        state,
        db,
        caller,
      });
    });
    await saveCloudMirrorState(state);

    sendJson(req, res, 200, {
      status: "ok",
      importJobId: execResult.job.importJobId,
      jobStatus: execResult.job.status,
      chunkProcessed: execResult.chunkProcessed,
      remaining: execResult.remaining,
      processedOperations: execResult.job.processedOperations,
      createdProductIds: execResult.job.createdProductIds,
      idempotentReplay: execResult.idempotentReplay,
    });
    return true;
  }

  if (path === "/admin/bulk-import/cancel") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body } = await parseJsonBody(req);
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireOwnerAdmin(req, res, caller)) return true;

    const importJobId = asSafeId(body.importJobId, 64);
    const existing = (state.v3?.bulkImportJobs || []).find(
      (j) => j.importJobId === importJobId
    );
    if (!existing) {
      sendJson(req, res, 404, { error: "Import job not found." });
      return true;
    }

    const updated = {
      ...existing,
      status: BULK_JOB_STATES.CANCELED,
      updatedAt: new Date().toISOString(),
    };
    await commitDurableMongoWrite(async (db) => {
      await db
        .collection(V3_COLLECTIONS.BULK_IMPORT_JOBS)
        .updateOne({ importJobId }, { $set: updated }, { upsert: true });
      await recordAuditLog(state, db, {
        action: "BULK_IMPORT_CANCELED",
        caller,
        targetType: "bulk_import_job",
        targetId: importJobId,
        summary: `Canceled import job ${importJobId} at checkpoint ${existing.checkpointIndex}.`,
      });
    });
    state.v3.bulkImportJobs = state.v3.bulkImportJobs.map((j) =>
      j.importJobId === importJobId ? updated : j
    );
    await saveCloudMirrorState(state);

    sendJson(req, res, 200, { status: "ok", importJobId, jobStatus: updated.status });
    return true;
  }

  if (path === "/admin/bulk-import/rollback") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body } = await parseJsonBody(req);
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireOwnerAdmin(req, res, caller)) return true;

    const importJobId = asSafeId(body.importJobId, 64);
    if (!importJobId) {
      sendJson(req, res, 400, { error: "Valid importJobId is required." });
      return true;
    }

    let rbResult;
    await commitDurableMongoWrite(async (db) => {
      rbResult = await rollbackBulkImportJob({ importJobId, state, db, caller });
    });
    await saveCloudMirrorState(state);

    sendJson(req, res, 200, {
      status: "ok",
      importJobId,
      jobStatus: rbResult.job.status,
      idempotentReplay: rbResult.idempotentReplay,
    });
    return true;
  }

  // --------------------------------------------------------------------------
  // GATE 23 & 26 — DIRECT VARIANT STOCK & PRICE MUTATION WITH RESTOCK EVENT
  // --------------------------------------------------------------------------
  if (path === "/admin/variants/stock") {
    if (method !== "POST" && method !== "PATCH") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body, hadOperator } = await parseJsonBody(req);
    if (hadOperator) {
      sendJson(req, res, 400, { error: "Invalid request payload." });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireOwnerAdmin(req, res, caller)) return true;

    const productId = asSafeId(body.productId, 64);
    const size = asSafeId(body.size || "", 32);
    const color = asSafeId(body.color || "", 32);
    const newStock = Number(body.stock);
    if (!productId || !Number.isInteger(newStock) || newStock < 0 || newStock > 100000) {
      sendJson(req, res, 400, {
        error: "Valid productId and non-negative integer stock are required.",
      });
      return true;
    }

    const customList = Array.isArray(state.storeConfig?.customProducts)
      ? [...state.storeConfig.customProducts]
      : [];
    const existingCustom = customList.find((p) => String(p.id) === productId);
    const existingSeed = INITIAL_CATALOG_SEED.find((p) => String(p.id) === productId);
    if (!existingCustom && !existingSeed) {
      sendJson(req, res, 404, { error: `Product ${productId} not found.` });
      return true;
    }

    const baseProd = { ...(existingSeed || {}), ...(existingCustom || {}) };
    const prevInv = resolveAuthoritativeVariantInventory(
      baseProd,
      size,
      color,
      baseProd.stock ?? 20
    );
    const vKey = buildCanonicalVariantKey(size, color);
    const vId = buildCanonicalVariantId(productId, size, color);

    const existingVariants = Array.isArray(baseProd.variants) ? [...baseProd.variants] : [];
    const idx = existingVariants.findIndex(
      (v) => buildCanonicalVariantKey(v.size, v.color) === vKey
    );
    const nextPrice =
      body.price !== undefined && Number(body.price) > 0
        ? Number(body.price)
        : Number(baseProd.price || 29.99);

    const entry = {
      ...(idx >= 0 ? existingVariants[idx] : {}),
      variantId: vId,
      variantKey: vKey,
      size,
      color,
      price: nextPrice,
      stock: newStock,
      status: "ACTIVE",
    };
    if (idx >= 0) existingVariants[idx] = entry;
    else existingVariants.push(entry);

    const nextSizes = size
      ? normalizeSizeList([...(baseProd.sizes || []), size])
      : normalizeSizeList(baseProd.sizes || []);
    const nextColors = color
      ? normalizeColorList([...(baseProd.colors || []), color])
      : normalizeColorList(baseProd.colors || []);

    const updatedProd = recomputeParentStockFromVariants({
      ...baseProd,
      price: body.price !== undefined && Number(body.price) > 0 ? Number(body.price) : baseProd.price,
      hasCustomVariants: true,
      sizes: nextSizes,
      colors: nextColors,
      variants: existingVariants,
      updatedAt: new Date().toISOString(),
    });

    state.storeConfig = {
      ...state.storeConfig,
      customProducts: [
        updatedProd,
        ...customList.filter((p) => String(p.id) !== productId),
      ],
      updatedAt: new Date().toISOString(),
    };

    let restockTrigger = { queuedJobs: 0, matchedWaitlists: 0 };
    await commitDurableMongoWrite(async (db) => {
      await db
        .collection("store_config")
        .updateOne({ _id: "global" }, { $set: state.storeConfig }, { upsert: true });

      if (prevInv.stock <= 0 && newStock > 0) {
        restockTrigger = await triggerRestockNotificationsForVariant(
          {
            productId,
            size,
            color,
            previousStock: prevInv.stock,
            newStock,
          },
          state,
          db,
          caller
        );
      }

      await recordAuditLog(state, db, {
        action: "VARIANT_STOCK_UPDATED",
        caller,
        targetType: "product_variant",
        targetId: vId,
        summary: `Variant ${vId} stock ${prevInv.stock} -> ${newStock} (queued ${restockTrigger.queuedJobs} restock alerts).`,
      });
    });
    await saveCloudMirrorState(state);

    sendJson(req, res, 200, {
      status: "ok",
      product: updatedProd,
      variantKey: vKey,
      previousStock: prevInv.stock,
      newStock,
      restockNotifications: restockTrigger,
    });
    return true;
  }

  // --------------------------------------------------------------------------
  // GATE 26 — CUSTOMER VARIANT WAITLIST & CONSENT ENDPOINTS
  // --------------------------------------------------------------------------
  if (path === "/waitlist") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body, hadOperator } = await parseJsonBody(req);
    if (hadOperator) {
      sendJson(req, res, 400, { error: "Disallowed operators in payload." });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    const clientIp =
      String(req.headers?.["x-forwarded-for"] || req.headers?.["x-real-ip"] || "local")
        .split(",")[0]
        .trim() || "local";

    let result;
    await commitDurableMongoWrite(async (db) => {
      result = await submitVariantWaitlistRequest({
        body,
        state,
        db,
        caller,
        clientIp,
      });
    });
    await saveCloudMirrorState(state);

    sendJson(req, res, result.updatedExisting ? 200 : 201, {
      status: "ok",
      ...result,
    });
    return true;
  }

  if (path === "/waitlist/my") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!caller.isAuthenticated || !caller.uid) {
      sendJson(req, res, 401, { error: "Sign in required to view your waitlist subscriptions." });
      return true;
    }
    const myItems = (state.v3?.waitlistRequests || [])
      .filter((w) => String(w.userUid) === String(caller.uid))
      .map(sanitizeWaitlistForClient);

    sendJson(req, res, 200, { status: "ok", waitlist: myItems });
    return true;
  }

  if (path === "/waitlist/opt-out") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body, hadOperator } = await parseJsonBody(req);
    if (hadOperator) {
      sendJson(req, res, 400, { error: "Invalid request payload." });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);

    let updated;
    await commitDurableMongoWrite(async (db) => {
      updated = await withdrawWaitlistSubscription({
        waitlistId: asSafeId(body.waitlistId || "", 64),
        optOutToken: asSafeId(body.optOutToken || "", 64),
        purpose: String(body.purpose || "ALL").toUpperCase(),
        state,
        db,
        caller,
      });
    });
    await saveCloudMirrorState(state);

    sendJson(req, res, 200, { status: "ok", waitlist: updated });
    return true;
  }

  // --------------------------------------------------------------------------
  // GATE 27 — CUSTOMER IN-APP NOTIFICATIONS & ADMIN OUTBOX / WHATSAPP WEBHOOK
  // --------------------------------------------------------------------------
  if (path === "/notifications/my") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!caller.isAuthenticated || !caller.uid) {
      sendJson(req, res, 401, { error: "Sign in required to view notifications." });
      return true;
    }
    const list = (state.v3?.notificationDeliveries || []).filter(
      (d) => String(d.userUid) === String(caller.uid)
    );
    sendJson(req, res, 200, { status: "ok", notifications: list });
    return true;
  }

  if (path === "/admin/waitlist-demand") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireOwnerAdmin(req, res, caller)) return true;

    const summary = buildAdminWaitlistDemandSummary(state);
    sendJson(req, res, 200, { status: "ok", ...summary });
    return true;
  }

  if (path === "/admin/notifications/dispatch") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body } = await parseJsonBody(req);
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!requireOwnerAdmin(req, res, caller)) return true;

    let report;
    await commitDurableMongoWrite(async (db) => {
      report = await dispatchNotificationOutboxBatch({
        workerId: asSafeId(body.workerId || "", 48) || undefined,
        maxJobs: Math.min(50, Math.max(1, Number(body.maxJobs || 25))),
        simulateTransientFailure: Boolean(body.simulateTransientFailure),
        state,
        db,
      });
    });
    await saveCloudMirrorState(state);

    sendJson(req, res, 200, { status: "ok", ...report });
    return true;
  }

  if (path === "/webhooks/whatsapp") {
    if (method === "GET") {
      const mode = urlObj.searchParams.get("hub.mode");
      const verifyToken = urlObj.searchParams.get("hub.verify_token");
      const challenge = urlObj.searchParams.get("hub.challenge");
      const expectedToken = String(process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || "").trim();
      if (mode === "subscribe" && expectedToken && verifyToken === expectedToken) {
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/plain");
        res.end(String(challenge || ""));
        return true;
      }
      sendJson(req, res, 403, { error: "WhatsApp webhook verification failed or disabled." });
      return true;
    }

    if (method === "POST") {
      const appSecret = String(process.env.WHATSAPP_APP_SECRET || "").trim();
      const sigHeader =
        req.headers?.["x-hub-signature-256"] || req.headers?.["X-Hub-Signature-256"] || "";
      const rawPayload = typeof req.body === "string" ? req.body : JSON.stringify(req.body || {});
      if (!appSecret || !verifyWhatsAppWebhookSignature(rawPayload, sigHeader, appSecret)) {
        sendJson(req, res, 401, {
          error: "Invalid or unconfigured WhatsApp X-Hub-Signature-256 signature.",
          code: "WEBHOOK_SIGNATURE_INVALID",
        });
        return true;
      }
      sendJson(req, res, 200, { status: "ok", received: true });
      return true;
    }

    sendJson(req, res, 405, { error: "Method not allowed" });
    return true;
  }

  return false;
}
