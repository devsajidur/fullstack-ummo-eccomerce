import { asSafeEmail, asSafeId } from "./security.js";
import {
  buildCanonicalVariantKey,
  recomputeParentStockFromVariants,
  resolveAuthoritativeVariantInventory,
} from "./_services/v3DomainModel.js";

export const SHIPPING_RATES = {
  flat: 8,
  pickup: 0,
  free: 0,
  express: 15,
};

const ALLOWED_PAYMENT_METHODS = new Set([
  "sslcommerz",
  "stripe",
  "bank-transfer",
  "check",
  "cod",
  "paypal",
]);

const CLOUDINARY_CLOUD_NAME =
  process.env.CLOUDINARY_CLOUD_NAME || "wxjt7d8q";

/**
 * Validates and sanitizes an optional product-specific customer message.
 * Max length: 500 Unicode characters. Strips executable HTML/script payloads.
 */
export function sanitizeProductMessage(rawMsg) {
  if (rawMsg === null || rawMsg === undefined || rawMsg === "") return "";
  if (typeof rawMsg !== "string") {
    const err = new Error("Invalid product message format.");
    err.statusCode = 400;
    throw err;
  }
  if (rawMsg.length > 500) {
    const err = new Error(
      `Product message exceeds maximum length of 500 characters (received ${rawMsg.length}).`
    );
    err.statusCode = 400;
    throw err;
  }
  return rawMsg
    .replace(/<\s*\/?\s*(script|iframe|object|embed|style|svg|math|link|meta)[^>]*>/gi, "")
    .replace(/javascript\s*:/gi, "")
    .replace(/on\w+\s*=/gi, "")
    .replace(/[<>]/g, "")
    .trim();
}

export function resolveServerProductImage(itemId, catalogOverride, rawItem) {
  const candidates = [
    catalogOverride?.thumbnail,
    catalogOverride?.image,
    Array.isArray(catalogOverride?.images) ? catalogOverride.images[0] : "",
    rawItem?.productImageSnapshot,
    rawItem?.thumbnail,
    rawItem?.image,
    Array.isArray(rawItem?.images) ? rawItem.images[0] : "",
  ];
  for (const c of candidates) {
    const safe = asSafeId(c, 350);
    if (
      safe &&
      (safe.startsWith("https://") ||
        safe.startsWith("http://") ||
        safe.startsWith("/"))
    ) {
      return safe;
    }
  }
  const numericId = Number(itemId);
  if (Number.isInteger(numericId) && numericId >= 1 && numericId <= 194) {
    return `https://res.cloudinary.com/${CLOUDINARY_CLOUD_NAME}/image/upload/f_auto,q_auto,w_400,c_limit/ummo_products/product_${numericId}`;
  }
  return `https://res.cloudinary.com/${CLOUDINARY_CLOUD_NAME}/image/upload/f_auto,q_auto,w_400,c_limit/ummo_products/product_1`;
}

const DEFAULT_COUPONS = [
  { code: "WELCOME10", type: "percentage", value: 10, minOrder: 30, maxUsesPerUser: 1, active: true },
  { code: "UMMO20", type: "fixed", value: 20, minOrder: 100, maxUsesPerUser: 1, active: true },
  { code: "VIP25", type: "percentage", value: 25, minOrder: 200, maxUsesPerUser: 1, active: true },
];

export function getMergedServerCoupons(storeConfig) {
  const customCoupons = Array.isArray(storeConfig?.coupons)
    ? storeConfig.coupons
    : [];
  const customCodeSet = new Set(
    customCoupons.map((c) => String(c?.code || "").trim().toUpperCase())
  );
  return [
    ...customCoupons,
    ...DEFAULT_COUPONS.filter(
      (d) => !customCodeSet.has(String(d.code).trim().toUpperCase())
    ),
  ];
}

/**
 * Authoritatively validates a coupon code against store rules, expiration,
 * minimum spend, global redemption limits, and per-customer usage history.
 */
export function validateCouponEligibility({
  couponCode,
  subtotal,
  eligibleAmount,
  state,
  userUid = "",
  userEmail = "",
  userPhone = "",
}) {
  const submittedCode = asSafeId(couponCode, 32).toUpperCase();
  if (!submittedCode) {
    return { valid: true, couponDiscount: 0, validatedCouponCode: null, coupon: null };
  }

  const availableCoupons = getMergedServerCoupons(state?.storeConfig);
  const rawMatch = availableCoupons.find(
    (c) => String(c?.code || "").trim().toUpperCase() === submittedCode
  );

  if (!rawMatch) {
    const err = new Error(`Invalid coupon code: ${submittedCode}`);
    err.statusCode = 400;
    throw err;
  }

  if (rawMatch.active === false) {
    const err = new Error(`Coupon ${submittedCode} is currently inactive.`);
    err.statusCode = 400;
    throw err;
  }

  // 1. Check expiration timestamp
  if (rawMatch.expiresAt && rawMatch.expiresAt !== "none") {
    const expMs = new Date(rawMatch.expiresAt).getTime();
    if (!Number.isNaN(expMs) && expMs <= Date.now()) {
      const err = new Error(`Coupon ${submittedCode} has expired.`);
      err.statusCode = 400;
      throw err;
    }
  }

  // 2. Check minimum order subtotal
  const minOrder = Math.max(0, Number(rawMatch.minOrder || 0));
  if (Number(subtotal || 0) < minOrder) {
    const err = new Error(
      `Order subtotal ($${Number(subtotal || 0).toFixed(2)}) does not meet minimum requirement ($${minOrder}) for coupon ${submittedCode}.`
    );
    err.statusCode = 400;
    throw err;
  }

  // 3. Check global & per-customer usage limits across non-cancelled orders
  const allOrders = Array.isArray(state?.orders) ? state.orders : [];
  const activeRedemptions = allOrders.filter(
    (o) =>
      String(o?.status || "").toUpperCase() !== "CANCELLED" &&
      String(o?.couponCode || "").trim().toUpperCase() === submittedCode
  );

  const maxTotalUses = Number(rawMatch.maxTotalUses || 0);
  if (maxTotalUses > 0 && activeRedemptions.length >= maxTotalUses) {
    const err = new Error(
      `Coupon ${submittedCode} has reached its maximum redemption limit (${maxTotalUses}).`
    );
    err.statusCode = 400;
    throw err;
  }

  const maxUsesPerUser = Math.max(1, Number(rawMatch.maxUsesPerUser ?? 1));
  const cleanUid = String(userUid || "").trim();
  const cleanEmail = String(userEmail || "").trim().toLowerCase();
  const cleanPhone = String(userPhone || "").replace(/\D/g, "");

  if (cleanUid || cleanEmail || cleanPhone.length >= 6) {
    const userRedemptions = activeRedemptions.filter((o) => {
      const orderUid = String(o?.userUid || o?.id || "").trim();
      const orderEmail = String(o?.email || "").trim().toLowerCase();
      const orderPhone = String(o?.billing?.phone || "").replace(/\D/g, "");

      const uidMatched =
        cleanUid &&
        cleanUid !== "guest" &&
        orderUid &&
        orderUid !== "guest" &&
        orderUid === cleanUid;
      const emailMatched = cleanEmail && orderEmail && orderEmail === cleanEmail;
      const phoneMatched =
        cleanPhone.length >= 6 &&
        orderPhone.length >= 6 &&
        orderPhone === cleanPhone;

      return Boolean(uidMatched || emailMatched || phoneMatched);
    });

    if (userRedemptions.length >= maxUsesPerUser) {
      const err = new Error(
        `You have already used coupon ${submittedCode} (limit: ${maxUsesPerUser} use${maxUsesPerUser > 1 ? "s" : ""} per customer).`
      );
      err.statusCode = 400;
      throw err;
    }
  }

  // 4. Calculate clamped discount amount
  const baseEligible = Math.max(0, Number(eligibleAmount ?? subtotal ?? 0));
  let couponDiscount = 0;
  if (rawMatch.type === "percentage") {
    const safePct = Math.min(90, Math.max(0, Number(rawMatch.value || 0)));
    let rawDisc = (baseEligible * safePct) / 100;
    const maxCap = Number(rawMatch.maxDiscountAmount || 0);
    if (maxCap > 0) {
      rawDisc = Math.min(rawDisc, maxCap);
    }
    couponDiscount = Number(Math.min(baseEligible, rawDisc).toFixed(2));
  } else {
    const safeFixed = Math.max(0, Number(rawMatch.value || 0));
    couponDiscount = Number(Math.min(baseEligible, safeFixed).toFixed(2));
  }

  return {
    valid: true,
    couponDiscount,
    validatedCouponCode: String(rawMatch.code).toUpperCase(),
    coupon: rawMatch,
  };
}

export const DEFAULT_CART_RULES = {
  freeShippingEnabled: true,
  freeShippingThreshold: 150,
  tieredDiscountEnabled: true,
  tieredMinSpend: 200,
  tieredDiscountPercent: 10,
  giftWrapEnabled: true,
  giftWrapFee: 5,
};

function getActiveFeaturedDiscountForId(itemId, featuredCollection) {
  if (
    !featuredCollection ||
    typeof featuredCollection !== "object" ||
    featuredCollection.enabled === false
  ) {
    return 0;
  }
  const pct = Math.min(
    90,
    Math.max(0, Number(featuredCollection.discountPercentage || 0))
  );
  if (pct <= 0) return 0;
  const ids = Array.isArray(featuredCollection.productIds)
    ? featuredCollection.productIds.map(String)
    : [];
  if (!ids.includes(String(itemId))) return 0;
  if (
    featuredCollection.timerEnabled !== false &&
    featuredCollection.countdownDate
  ) {
    const endMs = Date.parse(featuredCollection.countdownDate);
    if (Number.isFinite(endMs) && endMs <= Date.now()) {
      return 0;
    }
  }
  return pct;
}

function computeEffectiveServerPrice(product, featuredDiscountPct = 0) {
  const basePrice = Number(product.originalPrice ?? product.price ?? 0);
  let ownPct = Number(product.discountPercentage || 0);
  if (ownPct > 0 && product.discountEndTime && product.discountEndTime !== "none") {
    const endMs = new Date(product.discountEndTime).getTime();
    if (!Number.isNaN(endMs) && endMs <= Date.now()) {
      ownPct = 0;
    }
  }
  const bestPct = Math.max(ownPct, Number(featuredDiscountPct || 0));
  if (bestPct <= 0) return Number(basePrice.toFixed(2));
  return Number((basePrice * (1 - bestPct / 100)).toFixed(2));
}

/**
 * Validates and constructs an authoritative order on the server.
 * Prevents price tampering, negative/excessive quantities, out-of-stock checkout,
 * deleted product checkout, coupon abuse, shipping tampering, and payment status spoofing.
 */
export function validateAndBuildServerOrder(body, state, caller, idempotencyKey = "") {
  const rawItems = Array.isArray(body.OrderItems)
    ? body.OrderItems
    : Array.isArray(body.items)
      ? body.items
      : [];

  if (rawItems.length === 0) {
    const err = new Error("Cart is empty. Cannot place an order with zero items.");
    err.statusCode = 400;
    throw err;
  }

  if (rawItems.length > 50) {
    const err = new Error("Too many distinct line items in a single order (max 50).");
    err.statusCode = 400;
    throw err;
  }

  const deletedIds = new Set(
    (state.storeConfig?.deletedIds || []).map((id) => String(id))
  );
  const customProducts = Array.isArray(state.storeConfig?.customProducts)
    ? state.storeConfig.customProducts
    : [];
  const customMap = new Map(customProducts.map((p) => [String(p.id), p]));
  const featuredCollection = state.storeConfig?.featuredCollection || null;

  const validatedItems = [];
  const unlockedFreeGifts = [];
  let authoritativeSubtotal = 0;

  for (const rawItem of rawItems) {
    const itemId = asSafeId(rawItem?.id ?? rawItem?.productId, 64);
    if (!itemId) {
      const err = new Error("Invalid product ID in order items.");
      err.statusCode = 400;
      throw err;
    }

    if (deletedIds.has(itemId)) {
      const err = new Error(`Product ${itemId} is no longer available.`);
      err.statusCode = 400;
      throw err;
    }

    const rawQtyVal = rawItem?.quantity ?? rawItem?.quentity;
    const qty = Number(rawQtyVal);
    if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
      const err = new Error(
        `Invalid quantity (${rawQtyVal}) for product ${itemId}. Must be an integer between 1 and 99.`
      );
      err.statusCode = 400;
      throw err;
    }

    const catalogOverride = customMap.get(itemId);
    if (catalogOverride && catalogOverride.active === false) {
      const err = new Error(`Product ${itemId} is currently inactive.`);
      err.statusCode = 400;
      throw err;
    }

    const rawSizeVal = rawItem?.size ?? rawItem?.selectedSize;
    const resolvedSize =
      rawSizeVal === undefined ? "M" : asSafeId(rawSizeVal, 32);
    const rawColorVal = rawItem?.color ?? rawItem?.selectedColor;
    const resolvedColor =
      rawColorVal === undefined ? "Black" : asSafeId(rawColorVal, 32);

    // Gate 23 & Gate 26 — Variant-specific inventory check (falls back to parent stock when no variant matrix exists)
    const fallbackItemStock =
      catalogOverride?.stock !== undefined
        ? Number(catalogOverride.stock)
        : rawItem?.stock !== undefined
          ? Number(rawItem.stock)
          : 25;
    const variantInv = catalogOverride
      ? resolveAuthoritativeVariantInventory(
          catalogOverride,
          resolvedSize,
          resolvedColor,
          fallbackItemStock
        )
      : {
          hasVariantMatrix: false,
          stock: fallbackItemStock,
          priceOverride: null,
          variantKey: buildCanonicalVariantKey(resolvedSize, resolvedColor),
        };
    const authoritativeStock = variantInv.stock;

    if (
      variantInv.status === "ARCHIVED" ||
      Number.isNaN(authoritativeStock) ||
      authoritativeStock <= 0 ||
      qty > authoritativeStock
    ) {
      const variantLabel = [resolvedColor, resolvedSize].filter(Boolean).join(" / ");
      const err = new Error(
        `Insufficient stock for "${catalogOverride?.title || rawItem?.title || itemId}"${variantLabel && variantInv.hasVariantMatrix ? ` (${variantLabel})` : ""}. Available: ${Math.max(0, authoritativeStock)}, requested: ${qty}.`
      );
      err.statusCode = 400;
      throw err;
    }

    // Price integrity check (including variant priceOverride and active Featured Collection discount)
    const featuredPct = getActiveFeaturedDiscountForId(
      itemId,
      featuredCollection
    );
    let unitPrice;
    if (catalogOverride && (Number(variantInv.priceOverride) > 0 || Number(catalogOverride.price) > 0)) {
      const pricedProduct =
        Number(variantInv.priceOverride) > 0
          ? { ...catalogOverride, price: Number(variantInv.priceOverride), originalPrice: Number(variantInv.priceOverride) }
          : catalogOverride;
      unitPrice = computeEffectiveServerPrice(pricedProduct, featuredPct);
    } else {
      if (
        rawItem?.discountEndTime &&
        rawItem.discountEndTime !== "none" &&
        new Date(rawItem.discountEndTime).getTime() <= Date.now() &&
        Number(rawItem?.originalPrice) > Number(rawItem?.price)
      ) {
        const reg = Number(rawItem.originalPrice);
        unitPrice =
          featuredPct > 0
            ? Number((reg * (1 - featuredPct / 100)).toFixed(2))
            : reg;
      } else {
        unitPrice = Number(rawItem?.price);
      }
    }

    if (!Number.isFinite(unitPrice) || unitPrice <= 0 || unitPrice > 100000) {
      const err = new Error(`Invalid or tampered price for product ${itemId}.`);
      err.statusCode = 400;
      throw err;
    }

    // Detect explicit client price tampering when catalog product exists
    if (
      catalogOverride &&
      rawItem?.price !== undefined &&
      Math.abs(Number(rawItem.price) - unitPrice) > 1.0 &&
      Number(rawItem.price) < unitPrice - 1.0
    ) {
      const err = new Error(
        `Price tampering detected for product ${itemId}. Submitted ${rawItem.price}, expected ${unitPrice}.`
      );
      err.statusCode = 400;
      throw err;
    }

    unitPrice = Number(unitPrice.toFixed(2));
    authoritativeSubtotal += unitPrice * qty;

    const fg = catalogOverride?.freeGift || rawItem?.freeGift;
    if (fg && fg.enabled && fg.giftName) {
      const minBuy = Math.max(1, Number(fg.minBuyQty || 1));
      const giftPerBundle = Math.max(1, Number(fg.giftQty || 1));
      if (qty >= minBuy) {
        const multiplier = Math.floor(qty / minBuy);
        const earnedQty = multiplier * giftPerBundle;
        const safeParentTitle = asSafeId(
          catalogOverride?.title || rawItem?.title || "Product",
          160
        );
        unlockedFreeGifts.push({
          parentProductId: itemId,
          parentTitle: safeParentTitle,
          parentProductTitle: safeParentTitle,
          giftName: asSafeId(fg.giftName, 120),
          giftImage: asSafeId(fg.giftImage || "", 300),
          totalFreeGiftQty: earnedQty,
          earnedGiftQty: earnedQty,
        });
      }
    }

    const resolvedThumb = resolveServerProductImage(
      itemId,
      catalogOverride,
      rawItem
    );
    const resolvedTitle = asSafeId(
      catalogOverride?.title ||
        rawItem?.productNameSnapshot ||
        rawItem?.title ||
        rawItem?.name ||
        `Product #${itemId}`,
      160
    );
    const rawItemMsg =
      rawItem?.optionalMessage ??
      rawItem?.itemMessage ??
      rawItem?.productMessage ??
      "";
    const validatedMessage = sanitizeProductMessage(rawItemMsg);
    const variantId = `${itemId}-${resolvedSize || "std"}-${resolvedColor || "std"}`;
    const variantKey = buildCanonicalVariantKey(resolvedSize, resolvedColor);

    validatedItems.push({
      id: itemId,
      productId: itemId,
      variantId,
      variantKey,
      title: resolvedTitle,
      productNameSnapshot: resolvedTitle,
      price: unitPrice,
      unitPriceSnapshot: unitPrice,
      quantity: qty,
      image: resolvedThumb,
      thumbnail: resolvedThumb,
      productImageSnapshot: resolvedThumb,
      size: resolvedSize,
      color: resolvedColor,
      selectedSize: resolvedSize,
      selectedColor: resolvedColor,
      optionalMessage: validatedMessage,
    });
  }

  authoritativeSubtotal = Number(authoritativeSubtotal.toFixed(2));

  // Cart rules & Tiered VIP discount calculation
  const rules = {
    ...DEFAULT_CART_RULES,
    ...(state.storeConfig?.cartRules || {}),
  };

  const tieredDiscount =
    rules.tieredDiscountEnabled && authoritativeSubtotal >= Number(rules.tieredMinSpend || 200)
      ? Number(
          (
            (authoritativeSubtotal * Number(rules.tieredDiscountPercent || 10)) /
            100
          ).toFixed(2)
        )
      : 0;

  const resolvedUserUid =
    caller?.uid || asSafeId(body.userUid || body.id, 128) || "guest";
  const resolvedEmail = asSafeEmail(body.email) || caller?.email || "";
  const rawBilling = body.billing && typeof body.billing === "object" ? body.billing : {};

  // Authoritative Coupon validation (expiry, minOrder, per-user & global limits)
  const eligibleAmount = Math.max(0, authoritativeSubtotal - tieredDiscount);
  const {
    couponDiscount,
    validatedCouponCode,
  } = validateCouponEligibility({
    couponCode: body.couponCode,
    subtotal: authoritativeSubtotal,
    eligibleAmount,
    state,
    userUid: resolvedUserUid,
    userEmail: resolvedEmail,
    userPhone: rawBilling.phone || body.phone || "",
  });

  // Authoritative Shipping calculation
  const shippingMethod = Object.prototype.hasOwnProperty.call(
    SHIPPING_RATES,
    body.shippingMethod
  )
    ? body.shippingMethod
    : "flat";
  const freeShippingUnlocked =
    Boolean(rules.freeShippingEnabled) &&
    authoritativeSubtotal >= Number(rules.freeShippingThreshold || 150);
  const shippingCost = freeShippingUnlocked ? 0 : SHIPPING_RATES[shippingMethod];

  const giftWrap = Boolean(body.giftWrap);
  const giftWrapCost = giftWrap ? Number(rules.giftWrapFee || 5) : 0;
  const vat = 19;

  const authoritativeTotal = Number(
    Math.max(
      0,
      authoritativeSubtotal -
        tieredDiscount -
        couponDiscount +
        shippingCost +
        giftWrapCost +
        vat
    ).toFixed(2)
  );

  // Payment method & status integrity (never trust client 'PAID' status)
  const paymentMethod = ALLOWED_PAYMENT_METHODS.has(body.paymentMethod)
    ? body.paymentMethod
    : "bank-transfer";

  const orderId =
    asSafeId(body.orderId, 64) ||
    (idempotencyKey ? `ORD-${idempotencyKey.slice(0, 24)}` : `ORD-${Date.now()}`);

  return {
    orderId,
    id: orderId,
    idempotencyKey: asSafeId(idempotencyKey, 128) || orderId,
    userUid: resolvedUserUid,
    username: asSafeId(body.username || `${body.firstName || ""} ${body.lastName || ""}`.trim(), 120),
    firstName: asSafeId(body.firstName, 60),
    lastName: asSafeId(body.lastName, 60),
    email: resolvedEmail,
    OrderItems: validatedItems,
    freeGifts: unlockedFreeGifts,
    subtotal: authoritativeSubtotal,
    tieredDiscount,
    discount: couponDiscount,
    couponCode: validatedCouponCode,
    shipping: shippingCost,
    freeShippingUnlocked,
    shippingMethod,
    giftWrap,
    giftWrapCost,
    giftNote: asSafeId(body.giftNote, 250),
    vat,
    total: authoritativeTotal,
    totalAmount: authoritativeTotal,
    paymentMethod,
    paymentGateway:
      paymentMethod === "sslcommerz" || paymentMethod === "stripe"
        ? paymentMethod
        : paymentMethod,
    paymentStatus: "PENDING_VERIFICATION",
    status: "PENDING",
    inventoryDeducted: false,
    inventoryRestocked: false,
    date: new Date().toISOString(),
    billing: {
      company: asSafeId(rawBilling.company, 120),
      country: asSafeId(rawBilling.country || "Bangladesh", 80),
      streetAddress: asSafeId(rawBilling.streetAddress, 200),
      apartment: asSafeId(rawBilling.apartment, 120),
      city: asSafeId(rawBilling.city, 100),
      postcode: asSafeId(rawBilling.postcode, 40),
      province: asSafeId(rawBilling.province, 100),
      phone: asSafeId(rawBilling.phone, 40),
      orderNotes: asSafeId(rawBilling.orderNotes, 500),
    },
  };
}

/**
 * Deducts inventory for ordered items in `state.storeConfig.customProducts`.
 * Idempotent per order when an order object is passed (`order.inventoryDeducted`).
 */
export function deductOrderInventory(
  state,
  orderItemsOrOrder,
  optionalOrderObj = null
) {
  if (!Array.isArray(state?.storeConfig?.customProducts)) return;
  const isOrderObj =
    orderItemsOrOrder &&
    !Array.isArray(orderItemsOrOrder) &&
    typeof orderItemsOrOrder === "object";
  const targetOrder = isOrderObj ? orderItemsOrOrder : optionalOrderObj;
  if (targetOrder && targetOrder.inventoryDeducted) {
    return;
  }
  const orderItems = isOrderObj
    ? orderItemsOrOrder.OrderItems || []
    : Array.isArray(orderItemsOrOrder)
      ? orderItemsOrOrder
      : [];

  const qtyByProduct = new Map();
  const qtyByProductVariant = new Map();
  for (const item of orderItems) {
    const id = String(item.id || item.productId);
    const qty = Number(item.quantity || 1);
    qtyByProduct.set(id, (qtyByProduct.get(id) || 0) + qty);
    const vKey =
      item.variantKey ||
      buildCanonicalVariantKey(
        item.size ?? item.selectedSize ?? "",
        item.color ?? item.selectedColor ?? ""
      );
    const composite = `${id}::${vKey}`;
    qtyByProductVariant.set(composite, (qtyByProductVariant.get(composite) || 0) + qty);
  }

  state.storeConfig.customProducts = state.storeConfig.customProducts.map((p) => {
    const pid = String(p.id);
    const deduct = qtyByProduct.get(pid);
    if (!deduct) return p;

    let updated = { ...p };
    let mutatedVariant = false;

    if (Array.isArray(updated.variants) && updated.variants.length > 0) {
      updated.variants = updated.variants.map((v) => {
        const vk = buildCanonicalVariantKey(v.size, v.color);
        const vDeduct = qtyByProductVariant.get(`${pid}::${vk}`);
        if (!vDeduct) return v;
        mutatedVariant = true;
        return {
          ...v,
          stock: Math.max(0, Number(v.stock ?? 0) - vDeduct),
        };
      });
    }

    if (updated.variantStockMap && typeof updated.variantStockMap === "object") {
      const nextMap = { ...updated.variantStockMap };
      for (const [vk, curVal] of Object.entries(nextMap)) {
        const vDeduct = qtyByProductVariant.get(`${pid}::${vk}`);
        if (vDeduct) {
          mutatedVariant = true;
          nextMap[vk] = Math.max(0, Number(curVal ?? 0) - vDeduct);
        }
      }
      updated.variantStockMap = nextMap;
    }

    if (mutatedVariant) {
      return recomputeParentStockFromVariants(updated);
    }

    const currentStock = Number(updated.stock ?? 25);
    return {
      ...updated,
      stock: Math.max(0, currentStock - deduct),
    };
  });

  if (targetOrder) {
    targetOrder.inventoryDeducted = true;
  }
}

/**
 * Restocks inventory when an order is CANCELLED or REFUNDED.
 * Idempotent per order (`order.inventoryRestocked`).
 */
export function restockOrderInventory(state, orderItemsOrOrder) {
  if (!Array.isArray(state?.storeConfig?.customProducts)) return;
  const isOrderObj =
    orderItemsOrOrder &&
    !Array.isArray(orderItemsOrOrder) &&
    typeof orderItemsOrOrder === "object";
  if (isOrderObj && orderItemsOrOrder.inventoryRestocked) {
    return;
  }
  const orderItems = isOrderObj
    ? orderItemsOrOrder.OrderItems || []
    : Array.isArray(orderItemsOrOrder)
      ? orderItemsOrOrder
      : [];

  const qtyByProduct = new Map();
  const qtyByProductVariant = new Map();
  for (const item of orderItems) {
    const id = String(item.id || item.productId);
    const qty = Number(item.quantity || 1);
    qtyByProduct.set(id, (qtyByProduct.get(id) || 0) + qty);
    const vKey =
      item.variantKey ||
      buildCanonicalVariantKey(
        item.size ?? item.selectedSize ?? "",
        item.color ?? item.selectedColor ?? ""
      );
    const composite = `${id}::${vKey}`;
    qtyByProductVariant.set(composite, (qtyByProductVariant.get(composite) || 0) + qty);
  }

  state.storeConfig.customProducts = state.storeConfig.customProducts.map((p) => {
    const pid = String(p.id);
    const addBack = qtyByProduct.get(pid);
    if (!addBack) return p;

    let updated = { ...p };
    let mutatedVariant = false;

    if (Array.isArray(updated.variants) && updated.variants.length > 0) {
      updated.variants = updated.variants.map((v) => {
        const vk = buildCanonicalVariantKey(v.size, v.color);
        const vAdd = qtyByProductVariant.get(`${pid}::${vk}`);
        if (!vAdd) return v;
        mutatedVariant = true;
        return {
          ...v,
          stock: Math.max(0, Number(v.stock ?? 0) + vAdd),
        };
      });
    }

    if (updated.variantStockMap && typeof updated.variantStockMap === "object") {
      const nextMap = { ...updated.variantStockMap };
      for (const [vk, curVal] of Object.entries(nextMap)) {
        const vAdd = qtyByProductVariant.get(`${pid}::${vk}`);
        if (vAdd) {
          mutatedVariant = true;
          nextMap[vk] = Math.max(0, Number(curVal ?? 0) + vAdd);
        }
      }
      updated.variantStockMap = nextMap;
    }

    if (mutatedVariant) {
      return recomputeParentStockFromVariants(updated);
    }

    const currentStock = Number(updated.stock ?? 25);
    return {
      ...updated,
      stock: currentStock + addBack,
    };
  });

  if (isOrderObj) {
    orderItemsOrOrder.inventoryRestocked = true;
  }
}
