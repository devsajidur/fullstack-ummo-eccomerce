import crypto from "node:crypto";
import { validateCouponEligibility } from "../../orderService.js";
import { submitVariantWaitlistRequest } from "../waitlistAndNotificationService.js";
import { resolveAuthoritativeVariantInventory } from "../v3DomainModel.js";
import { pushOutcomeEvent } from "./memoryService.js";
import { asSafeEmail } from "../../security.js";
import { cleanUserText, callerCanUseCustomerTools } from "./agentUtils.js";
import { compactProduct, findProduct, toolGetShippingOptions, variantMatrix } from "./catalogTools.js";
import { consumePending, markPendingConsumed, preparePending } from "./customerTools.js";

function actionId() {
  return `ACT-${crypto.randomBytes(5).toString("hex")}`;
}

function variantOptions(p) {
  const c = compactProduct(p);
  return { sizes: c.sizes, colors: c.colors };
}

function cartLinesOf(ctx) {
  return Array.isArray(ctx.clientContext?.cartLines) ? ctx.clientContext.cartLines : [];
}

function liveCartSnapshot(ctx) {
  const lines = [];
  let subtotal = 0;
  for (const l of cartLinesOf(ctx)) {
    const p = findProduct(ctx.state, l.productId);
    if (!p) {
      lines.push({ productId: l.productId, valid: false, problem: "PRODUCT_NO_LONGER_AVAILABLE" });
      continue;
    }
    const inv = resolveAuthoritativeVariantInventory(p, l.size || "", l.color || "", p.stock ?? 20);
    const unit = Number(p.effectivePrice);
    const qty = Math.max(1, Number(l.quantity || 1));
    const stock = Number(inv.stock);
    const line = {
      productId: String(p.id),
      title: p.title,
      size: l.size || null,
      color: l.color || null,
      quantity: qty,
      unitPriceUsd: Number(unit.toFixed(2)),
      lineTotalUsd: Number((unit * qty).toFixed(2)),
      inStock: stock >= qty,
      availableUnits: stock,
      hasCustomerMessage: Boolean(l.hasMessage),
    };
    subtotal += unit * qty;
    lines.push({ valid: true, ...line });
  }
  return { lines, subtotalUsd: Number(subtotal.toFixed(2)) };
}

export function toolGetMyCart(_args, ctx) {
  const snap = liveCartSnapshot(ctx);
  return {
    source: "THIS_BROWSER_CART_REPRICED_LIVE",
    checkedAt: new Date().toISOString(),
    lineCount: snap.lines.length,
    ...snap,
    note: "Prices/stock are recomputed live from the catalog. Final totals are computed by the server at checkout.",
  };
}

export function toolPresentProducts({ productIds = [], headline = "" }, ctx) {
  const shown = [];
  for (const id of productIds.slice(0, 3)) {
    const p = findProduct(ctx.state, id);
    if (p) shown.push(String(p.id));
  }
  ctx.presentedProductIds = shown;
  ctx.session.lastShownProductIds = shown.length ? shown : ctx.session.lastShownProductIds;
  return { presented: shown, headline: cleanUserText(headline, 80), note: "Product cards will be shown under your message. Do not also paste links." };
}

export function toolAddProductToCart({ productId, size = "", color = "", quantity = 1, optionalMessage = "" }, ctx) {
  const p = findProduct(ctx.state, productId);
  if (!p) return { ok: false, error: "PRODUCT_NOT_FOUND" };
  const opts = variantOptions(p);
  if (opts.sizes.length > 0 && !size) return { ok: false, needsSelection: true, missing: "size", options: opts.sizes };
  if (opts.colors.length > 0 && !color) return { ok: false, needsSelection: true, missing: "color", options: opts.colors };
  if (size && opts.sizes.length && !opts.sizes.some((s) => s.toLowerCase() === size.toLowerCase())) {
    return { ok: false, error: "INVALID_SIZE", options: opts.sizes };
  }
  if (color && opts.colors.length && !opts.colors.some((c) => c.toLowerCase() === color.toLowerCase())) {
    return { ok: false, error: "INVALID_COLOR", options: opts.colors };
  }
  const canonicalSize = opts.sizes.find((s) => s.toLowerCase() === String(size).toLowerCase()) || "";
  const canonicalColor = opts.colors.find((c) => c.toLowerCase() === String(color).toLowerCase()) || "";
  const qty = Math.min(10, Math.max(1, Math.round(Number(quantity) || 1)));
  const inv = resolveAuthoritativeVariantInventory(p, canonicalSize, canonicalColor, p.stock ?? 20);
  const stock = Number(inv.stock);
  if (stock <= 0) {
    return { ok: false, error: "OUT_OF_STOCK", canJoinRestockList: true, suggestion: "Offer createRestockSubscription or a close alternative via recommendProducts." };
  }
  const inCart = cartLinesOf(ctx)
    .filter((l) => String(l.productId) === String(p.id) && (l.size || "") === canonicalSize && (l.color || "") === canonicalColor)
    .reduce((s, l) => s + Number(l.quantity || 1), 0);
  if (inCart + qty > stock) {
    return { ok: false, error: "EXCEEDS_AVAILABLE_STOCK", availableUnits: stock, alreadyInCart: inCart, maxAddable: Math.max(0, stock - inCart) };
  }
  const action = {
    type: "ADD_TO_CART",
    actionId: actionId(),
    payload: {
      id: p.id,
      productId: p.id,
      title: p.title,
      price: Number(p.effectivePrice),
      originalPrice: Number(p.regularPrice),
      discountPercent: p.isDiscountActive ? Number(p.activeDiscountPercentage) : 0,
      discountPercentage: p.isDiscountActive ? Number(p.activeDiscountPercentage) : 0,
      discountEndTime: p.isDiscountActive ? p.discountEndTime || null : null,
      thumbnail: p.thumbnail,
      image: p.thumbnail,
      quantity: qty,
      stock,
      size: canonicalSize,
      color: canonicalColor,
      optionalMessage: cleanUserText(optionalMessage, 500),
      category: p.category,
    },
  };
  ctx.clientActions.push(action);
  ctx.session.selectedProductId = String(p.id);
  pushOutcomeEvent(ctx.conversation, "CART_ADD_PROPOSED", action.actionId);
  return {
    status: "VALIDATED_AND_SENT_TO_CUSTOMER_BROWSER",
    line: { productId: String(p.id), title: p.title, size: canonicalSize || null, color: canonicalColor || null, quantity: qty, unitPriceUsd: Number(p.effectivePrice), lineTotalUsd: Number((p.effectivePrice * qty).toFixed(2)) },
    honesty:
      "The bag lives in the customer's browser. The page will apply this and the chat will show a verified confirmation. Say you are adding it now; do not claim the bag already contains it until confirmed.",
  };
}

export function toolUpdateCart({ productId, size = "", color = "", quantity }, ctx) {
  const line = cartLinesOf(ctx).find(
    (l) => String(l.productId) === String(productId) && (l.size || "") === String(size || "") && (l.color || "") === String(color || "")
  );
  if (!line) return { ok: false, error: "LINE_NOT_IN_CUSTOMER_CART", cartHint: "Call getMyCart to see exact lines." };
  const p = findProduct(ctx.state, productId);
  if (!p) return { ok: false, error: "PRODUCT_NOT_FOUND" };
  const q = Math.round(Number(quantity));
  if (!Number.isFinite(q) || q < 0 || q > 10) return { ok: false, error: "INVALID_QUANTITY" };
  if (q === 0) {
    const action = { type: "REMOVE_FROM_CART", actionId: actionId(), payload: { id: p.id, size: line.size || "", color: line.color || "" } };
    ctx.clientActions.push(action);
    return { status: "VALIDATED_AND_SENT_TO_CUSTOMER_BROWSER", change: "REMOVE", productId: String(p.id) };
  }
  const inv = resolveAuthoritativeVariantInventory(p, line.size || "", line.color || "", p.stock ?? 20);
  if (q > Number(inv.stock)) return { ok: false, error: "EXCEEDS_AVAILABLE_STOCK", availableUnits: Number(inv.stock) };
  const action = { type: "SET_CART_QUANTITY", actionId: actionId(), payload: { id: p.id, size: line.size || "", color: line.color || "", quantity: q } };
  ctx.clientActions.push(action);
  return { status: "VALIDATED_AND_SENT_TO_CUSTOMER_BROWSER", change: "SET_QUANTITY", productId: String(p.id), quantity: q };
}

export function toolApplyEligibleCoupon({ code }, ctx) {
  const snap = liveCartSnapshot(ctx);
  if (snap.lines.filter((l) => l.valid).length === 0) return { eligible: false, error: "CART_EMPTY", message: "The customer's bag is empty, so a coupon cannot be evaluated." };
  try {
    const result = validateCouponEligibility({
      couponCode: String(code || "").trim(),
      subtotal: snap.subtotalUsd,
      eligibleAmount: snap.subtotalUsd,
      state: ctx.state,
      userUid: ctx.caller?.uid || "",
      userEmail: ctx.caller?.email || "",
      userPhone: "",
    });
    const action = { type: "APPLY_COUPON", actionId: actionId(), payload: { coupon: result.coupon } };
    ctx.clientActions.push(action);
    return {
      eligible: true,
      code: result.validatedCouponCode,
      estimatedDiscountUsd: result.couponDiscount,
      subtotalUsd: snap.subtotalUsd,
      status: "VALIDATED_AND_SENT_TO_CUSTOMER_BROWSER",
      note: "Discount shown is an estimate; the server recomputes it at checkout. Never invent or promise a coupon that is not published.",
    };
  } catch (err) {
    return { eligible: false, reason: String(err?.message || "Coupon not eligible.").slice(0, 200) };
  }
}

export function toolPrepareCheckout(_args, ctx) {
  const snap = liveCartSnapshot(ctx);
  const valid = snap.lines.filter((l) => l.valid);
  if (valid.length === 0) return { ready: false, error: "CART_EMPTY" };
  const problems = valid.filter((l) => !l.inStock).map((l) => `${l.title}: only ${l.availableUnits} available`);
  const ship = toolGetShippingOptions({}, ctx);
  const freeUnlocked = ship.freeShipping.enabled && snap.subtotalUsd >= ship.freeShipping.thresholdUsd;
  if (problems.length === 0) {
    ctx.clientActions.push({ type: "NAVIGATE", actionId: actionId(), payload: { path: "/billing" } });
  }
  return {
    ready: problems.length === 0,
    problems,
    subtotalUsd: snap.subtotalUsd,
    freeStandardShippingUnlocked: freeUnlocked,
    shippingOptions: ship.options,
    freeShippingThresholdUsd: ship.freeShipping.thresholdUsd,
    note: "No payment is taken by the assistant. Final totals, discounts and payment happen on the secure checkout page, computed by the server.",
  };
}

export function toolSaveWishlistItem({ productId }, ctx) {
  const p = findProduct(ctx.state, productId);
  if (!p) return { ok: false, error: "PRODUCT_NOT_FOUND" };
  ctx.clientActions.push({
    type: "SAVE_WISHLIST",
    actionId: actionId(),
    payload: {
      id: p.id,
      title: p.title,
      price: Number(p.effectivePrice),
      originalPrice: Number(p.regularPrice),
      discountPercentage: p.isDiscountActive ? Number(p.activeDiscountPercentage) : 0,
      thumbnail: p.thumbnail,
      category: p.category,
    },
  });
  return { status: "VALIDATED_AND_SENT_TO_CUSTOMER_BROWSER", productId: String(p.id), note: "Wishlist is stored in this browser only." };
}

export async function toolCreateRestockSubscription(args, ctx) {
  const { productId, size = "", color = "", email = "", includeEmail = false, confirmationToken = "" } = args;
  const p = findProduct(ctx.state, productId);
  if (!p) return { error: "PRODUCT_NOT_FOUND" };
  if (!callerCanUseCustomerTools(ctx.caller)) {
    // Guests need the human-verification step in the existing waitlist form.
    ctx.clientActions.push({ type: "OPEN_WAITLIST_MODAL", actionId: actionId(), payload: { productId: String(p.id), size, color } });
    return { status: "GUEST_USES_WAITLIST_FORM", note: "Guests complete the existing waitlist form (with its anti-bot check). The form is being opened for them." };
  }
  const inv = resolveAuthoritativeVariantInventory(p, size, color, p.stock ?? 20);
  if (Number(inv.stock) > 0) {
    return { error: "VARIANT_IN_STOCK", availableUnits: Number(inv.stock), message: "That variant is in stock; offer addProductToCart instead." };
  }
  if (!confirmationToken) {
    return preparePending(
      ctx,
      "createRestockSubscription",
      { productId: String(p.id), size, color, email: includeEmail ? asSafeEmail(email) || ctx.caller.email || "" : "", channels: includeEmail ? ["IN_APP", "EMAIL"] : ["IN_APP"] },
      {
        product: p.title,
        variant: [color, size].filter(Boolean).join(" / ") || "Standard",
        channels: includeEmail ? "in-app + email" : "in-app",
        disclosure: "A restock alert only — not a reservation or a guaranteed price. You can withdraw any time.",
      }
    );
  }
  if (!ctx.db) return { error: "PERSISTENCE_UNAVAILABLE" };
  const consumed = consumePending(ctx, "createRestockSubscription", confirmationToken);
  if (!consumed.ok) return consumed.result;
  const q = consumed.payload;
  try {
    const res = await submitVariantWaitlistRequest({
      body: {
        productId: q.productId,
        size: q.size,
        color: q.color,
        requestedQty: 1,
        restockConsent: true,
        marketingConsent: false,
        channels: q.channels,
        email: q.email,
        preferredLanguage: ctx.conversation.locale === "bn" ? "bn" : "en",
      },
      state: ctx.state,
      db: ctx.db,
      caller: ctx.caller,
      clientIp: "ai-agent",
    });
    markPendingConsumed(ctx, consumed.tid);
    pushOutcomeEvent(ctx.conversation, "WAITLIST_CREATED", res.waitlist?.waitlistId);
    return { created: true, updatedExisting: Boolean(res.updatedExisting), waitlistId: res.waitlist?.waitlistId, disclaimer: res.disclaimer };
  } catch (err) {
    return { created: false, error: err?.code || "WAITLIST_FAILED", message: String(err?.message || "").slice(0, 200) };
  }
}

export { variantMatrix };
