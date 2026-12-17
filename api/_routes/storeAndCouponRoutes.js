import { projectStoreDataForDemoAdmin } from "../_services/demoProjection.js";
import {
  commitDurableMongoWrite,
  getFullState,
  requireDurableMongoDb,
  saveCloudMirrorState,
} from "../db.js";
import {
  asSafeEmail,
  asSafeId,
  canAccessUser,
  hasAdminPermission,
  parseJsonBody,
  requireAdminPermission,
  resolveCaller,
  sendJson,
} from "../security.js";
import { validateCouponEligibility } from "../orderService.js";
import { getConfiguredGatewaysStatus } from "../paymentService.js";
import { triggerRestockNotificationsForVariant } from "../_services/waitlistAndNotificationService.js";
import {
  buildCanonicalVariantKey,
  maskContactDisplay,
  recordAuditLog,
} from "../_services/v3DomainModel.js";

export async function handleStoreAndCouponRoutes({
  req,
  res,
  method,
  path,
  urlObj,
}) {
  if (path === "/store-data") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state, source } = await getFullState();
    const caller = resolveCaller(req, state);
    const requestedUid = asSafeId(urlObj.searchParams.get("userUid"), 128);
    const productId = asSafeId(urlObj.searchParams.get("productId"), 64);

    if (caller.isDemoAdmin) {
      if (source !== "mongodb-atlas") {
        sendJson(req, res, 503, { error: "Live business data is unavailable.", code: "DB_UNAVAILABLE" });
      } else {
        sendJson(req, res, 200, { ...projectStoreDataForDemoAdmin(state, getConfiguredGatewaysStatus()), source });
      }
      return true;
    }

    if (caller.isAdmin) {
      const canViewOrders = hasAdminPermission(caller, "orders.view");
      const canViewCustomers = hasAdminPermission(caller, "customers.view");
      const canExportCustomers = hasAdminPermission(caller, "customers.export");
      const canViewPayments =
        hasAdminPermission(caller, "payments.view") ||
        hasAdminPermission(caller, "refunds.view");
      const canViewMarketing = hasAdminPermission(caller, "marketing.view");

      const maskPii = !caller.isSuperOwner && !canExportCustomers && !canViewCustomers;
      const rawOrders = canViewOrders
        ? requestedUid
          ? state.orders.filter((o) => String(o.userUid || o.id) === requestedUid)
          : state.orders
        : [];
      const projectedOrders = maskPii
        ? rawOrders.map((o) => ({
            ...o,
            email: maskContactDisplay(o.email || ""),
            phone: maskContactDisplay(o.phone || ""),
            streetAddress: o.streetAddress ? "***" : "",
          }))
        : rawOrders;

      const rawUsers = canViewCustomers ? state.users : [];
      const projectedUsers =
        !caller.isSuperOwner && !canExportCustomers
          ? rawUsers.map((u) => ({
              ...u,
              phone: u.phone ? maskContactDisplay(u.phone) : "",
            }))
          : rawUsers;

      sendJson(req, res, 200, {
        status: "ok",
        source,
        storeConfig: state.storeConfig,
        orders: projectedOrders,
        payments: canViewPayments ? state.payments || [] : [],
        paymentGateways: getConfiguredGatewaysStatus(),
        users: projectedUsers,
        addresses: canViewCustomers
          ? requestedUid
            ? state.addresses[requestedUid] || []
            : state.addresses
          : {},
        reviews: productId ? state.reviews[productId] || [] : state.reviews,
        messages: canViewCustomers ? state.messages : [],
        subscribers: canViewMarketing ? state.subscribers : [],
      });
      return true;
    }

    const effectiveUid =
      requestedUid && canAccessUser(caller, requestedUid)
        ? requestedUid
        : caller.uid || "";

    const scopedOrders = effectiveUid
      ? state.orders.filter(
          (o) =>
            String(o.userUid || o.id) === effectiveUid ||
            (caller.email &&
              String(o.email || "").toLowerCase() === caller.email)
        )
      : [];

    const scopedOrderIds = new Set(
      scopedOrders.map((o) => String(o.orderId || o.id))
    );
    const scopedPayments = (state.payments || []).filter((p) =>
      scopedOrderIds.has(String(p.orderId))
    );

    const scopedUsers = effectiveUid
      ? state.users.filter((u) => String(u.uid) === effectiveUid)
      : [];

    const scopedAddresses = effectiveUid
      ? state.addresses[effectiveUid] || []
      : [];

    sendJson(req, res, 200, {
      status: "ok",
      source,
      storeConfig: state.storeConfig,
      orders: scopedOrders,
      payments: scopedPayments,
      paymentGateways: getConfiguredGatewaysStatus(),
      users: scopedUsers,
      addresses: scopedAddresses,
      reviews: productId ? state.reviews[productId] || [] : state.reviews,
      messages: [],
      subscribers: [],
    });
    return true;
  }

  if (path === "/store-config") {
    if (method !== "POST" && method !== "PUT") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body, hadOperator } = await parseJsonBody(req);
    if (hadOperator) {
      sendJson(req, res, 400, {
        error: "Disallowed query operators in payload.",
      });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    if (!caller.isAdmin) {
      sendJson(req, res, 403, {
        error: "Admin authorization required to modify store configuration.",
      });
      return true;
    }

    // Granular server-side RBAC enforcement for every mutated storeConfig domain
    if (!caller.isSuperOwner) {
      let attemptedRecognizedSection = false;
      if (Array.isArray(body.coupons)) {
        attemptedRecognizedSection = true;
        if (
          !requireAdminPermission(
            req,
            res,
            caller,
            ["coupons.create", "coupons.update", "coupons.delete"],
            { mode: "any" }
          )
        ) {
          return true;
        }
      }
      if (Array.isArray(body.discountCampaigns)) {
        attemptedRecognizedSection = true;
        if (
          !requireAdminPermission(
            req,
            res,
            caller,
            ["discounts.create", "discounts.update", "discounts.delete"],
            { mode: "any" }
          )
        ) {
          return true;
        }
      }
      if (body.banners && typeof body.banners === "object") {
        attemptedRecognizedSection = true;
        if (
          !requireAdminPermission(
            req,
            res,
            caller,
            ["content.create", "content.update", "content.approve"],
            { mode: "any" }
          )
        ) {
          return true;
        }
      }
      if (body.featuredCollection && typeof body.featuredCollection === "object") {
        attemptedRecognizedSection = true;
        if (
          !requireAdminPermission(
            req,
            res,
            caller,
            ["marketing.create", "marketing.update", "content.update"],
            { mode: "any" }
          )
        ) {
          return true;
        }
      }
      if (body.customTaxonomy && typeof body.customTaxonomy === "object") {
        attemptedRecognizedSection = true;
        if (
          !requireAdminPermission(
            req,
            res,
            caller,
            ["categories.create", "categories.update", "categories.delete"],
            { mode: "any" }
          )
        ) {
          return true;
        }
      }
      if (Array.isArray(body.deletedIds)) {
        attemptedRecognizedSection = true;
        const prevDeleted = new Set(
          (state.storeConfig?.deletedIds || []).map((id) => String(id))
        );
        const hasNewDeletion = body.deletedIds.some(
          (id) => !prevDeleted.has(String(id))
        );
        if (
          hasNewDeletion &&
          !requireAdminPermission(req, res, caller, "products.delete")
        ) {
          return true;
        }
      }
      if (Array.isArray(body.customProducts)) {
        attemptedRecognizedSection = true;
        const prevCustomIds = new Set(
          (state.storeConfig?.customProducts || []).map((p) => String(p.id))
        );
        const createsBrandNewCustom = body.customProducts.some(
          (p) => p && Number(p.id) > 194 && !prevCustomIds.has(String(p.id))
        );
        if (createsBrandNewCustom) {
          if (!requireAdminPermission(req, res, caller, "products.create")) {
            return true;
          }
        } else if (
          !requireAdminPermission(
            req,
            res,
            caller,
            ["products.update", "products.create", "inventory.update"],
            { mode: "any" }
          )
        ) {
          return true;
        }
      }
      if (body.cartRules && typeof body.cartRules === "object") {
        attemptedRecognizedSection = true;
        if (!requireAdminPermission(req, res, caller, "shipping.approve")) {
          return true;
        }
      }
      if (!attemptedRecognizedSection) {
        sendJson(req, res, 403, {
          error: "Forbidden: Unrecognized or unauthorized store configuration mutation.",
          code: "RBAC_PERMISSION_DENIED",
        });
        return true;
      }
    }

    const updatedConfig = {
      ...state.storeConfig,
      ...(Array.isArray(body.coupons) ? { coupons: body.coupons } : {}),
      ...(body.banners && typeof body.banners === "object"
        ? { banners: body.banners }
        : {}),
      ...(body.featuredCollection && typeof body.featuredCollection === "object"
        ? { featuredCollection: body.featuredCollection }
        : {}),
      ...(Array.isArray(body.customProducts)
        ? { customProducts: body.customProducts }
        : {}),
      ...(Array.isArray(body.deletedIds)
        ? {
            deletedIds: body.deletedIds
              .map((id) => asSafeId(id, 64))
              .filter(Boolean),
          }
        : {}),
      ...(body.cartRules && typeof body.cartRules === "object"
        ? { cartRules: body.cartRules }
        : {}),
      ...(Array.isArray(body.discountCampaigns)
        ? { discountCampaigns: body.discountCampaigns }
        : {}),
      ...(body.customTaxonomy && typeof body.customTaxonomy === "object"
        ? { customTaxonomy: body.customTaxonomy }
        : {}),
      updatedAt: new Date().toISOString(),
    };

    const prevCustomMap = new Map(
      (state.storeConfig?.customProducts || []).map((p) => [String(p.id), p])
    );

    await commitDurableMongoWrite(async (db) => {
      await db
        .collection("store_config")
        .updateOne(
          { _id: "global" },
          { $set: updatedConfig },
          { upsert: true }
        );
      await recordAuditLog(state, db, {
        action: "STORE_CONFIG_UPDATED",
        caller,
        targetType: "store_config",
        targetId: "global",
        summary: `Store configuration updated by ${caller.email || "admin"} (${caller.adminRole || "SUPER_OWNER"}).`,
      });

      if (Array.isArray(body.customProducts)) {
        const tempState = { ...state, storeConfig: updatedConfig };
        for (const nextProd of body.customProducts) {
          if (!nextProd || nextProd.active === false || nextProd.status === "ARCHIVED") {
            continue;
          }
          const pid = String(nextProd.id);
          const prevProd = prevCustomMap.get(pid);
          if (Array.isArray(nextProd.variants) && nextProd.variants.length > 0) {
            const prevVarMap = new Map(
              (prevProd?.variants || []).map((v) => [
                buildCanonicalVariantKey(v.size, v.color),
                Number(v.stock ?? 0),
              ])
            );
            for (const nv of nextProd.variants) {
              const vk = buildCanonicalVariantKey(nv.size, nv.color);
              const beforeStock = prevVarMap.has(vk) ? prevVarMap.get(vk) : 0;
              const afterStock = Number(nv.stock ?? 0);
              if (beforeStock <= 0 && afterStock > 0) {
                await triggerRestockNotificationsForVariant(
                  {
                    productId: pid,
                    size: nv.size || "",
                    color: nv.color || "",
                    previousStock: beforeStock,
                    newStock: afterStock,
                  },
                  tempState,
                  db,
                  caller
                );
              }
            }
          } else if (prevProd && Number(prevProd.stock ?? 0) <= 0 && Number(nextProd.stock ?? 0) > 0) {
            await triggerRestockNotificationsForVariant(
              {
                productId: pid,
                size: "",
                color: "",
                previousStock: Number(prevProd.stock ?? 0),
                newStock: Number(nextProd.stock ?? 0),
              },
              tempState,
              db,
              caller
            );
          }
        }
      }
    });

    state.storeConfig = updatedConfig;
    await saveCloudMirrorState(state);

    sendJson(req, res, 200, {
      status: "ok",
      storeConfig: updatedConfig,
    });
    return true;
  }

  if (path === "/coupons/validate") {
    if (method !== "POST") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { sanitized: body, hadOperator } = await parseJsonBody(req);
    if (hadOperator) {
      sendJson(req, res, 400, {
        error: "Disallowed query operators in payload.",
      });
      return true;
    }
    const { state } = await getFullState();
    const caller = resolveCaller(req, state);
    const subtotal = Math.max(0, Number(body.subtotal || 0));
    const eligibleAmount = Math.max(
      0,
      Number(body.eligibleAmount ?? subtotal)
    );
    const userUid = caller.uid || asSafeId(body.userUid, 128);
    const userEmail = asSafeEmail(body.email) || caller.email || "";
    const userPhone = asSafeId(body.phone, 40);

    const result = validateCouponEligibility({
      couponCode: body.couponCode || body.code,
      subtotal,
      eligibleAmount,
      state,
      userUid,
      userEmail,
      userPhone,
    });

    sendJson(req, res, 200, {
      status: "ok",
      valid: result.valid,
      couponDiscount: result.couponDiscount,
      couponCode: result.validatedCouponCode,
      coupon: result.coupon,
    });
    return true;
  }

  return false;
}
