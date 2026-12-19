import {
  addToCart,
  applyCoupon,
  RemoveItem,
  setCartItemQuantity,
} from "../../slices/cartSlice";
import { addWishList } from "../../slices/wishListSlice";

/**
 * Executes the server-validated "client actions" the AI agent asks the browser to perform.
 *
 * The cart/wishlist live in this browser (Redux + localStorage), so the server can only VALIDATE an action
 * (price, stock, variant). The browser applies it and reports the REAL outcome back — the assistant never
 * claims success the browser did not confirm.
 */

const MAX_ACTIONS_PER_TURN = 6;
// Only same-site, known storefront routes can be opened by the agent (no external or protocol URLs).
const NAVIGABLE_PREFIXES = ["/shop", "/billing", "/profile", "/cart", "/wishlist", "/faq", "/contact", "/login", "/"];

export function isSafeInternalPath(path) {
  const p = String(path || "");
  if (!p.startsWith("/") || p.startsWith("//") || p.includes("\\")) return false;
  for (let i = 0; i < p.length; i += 1) {
    if (p.charCodeAt(i) < 32) return false;
  }
  if (/^\/(?:[a-z]+:)/i.test(p)) return false;
  if (p === "/") return true;
  return NAVIGABLE_PREFIXES.some((prefix) => prefix !== "/" && (p === prefix || p.startsWith(`${prefix}/`) || p.startsWith(`${prefix}?`)));
}

const norm = (v) => String(v ?? "").trim();

function findLine(state, { id, size, color, optionalMessage }) {
  return (state.cart?.products || []).find(
    (l) =>
      norm(l.id) === norm(id) &&
      norm(l.size) === norm(size) &&
      norm(l.color) === norm(color) &&
      norm(l.optionalMessage) === norm(optionalMessage)
  );
}

function runOne(action, { dispatch, getState, navigate }) {
  const base = { actionId: String(action?.actionId || ""), type: String(action?.type || "") };
  const payload = action?.payload || {};
  try {
    switch (action?.type) {
      case "ADD_TO_CART": {
        const before = findLine(getState(), payload)?.quantity || 0;
        dispatch(addToCart(payload));
        const after = findLine(getState(), payload)?.quantity || 0;
        if (after > before) {
          return { ...base, ok: true, detail: `Bag now has ${after} × ${payload.title}` };
        }
        return { ...base, ok: false, detail: "Browser did not add the item (stock limit or invalid line)." };
      }
      case "SET_CART_QUANTITY": {
        dispatch(setCartItemQuantity(payload));
        const line = (getState().cart?.products || []).find((l) => norm(l.id) === norm(payload.id) && norm(l.size) === norm(payload.size) && norm(l.color) === norm(payload.color));
        if (line && Number(line.quantity) === Number(payload.quantity)) {
          return { ...base, ok: true, detail: `Quantity set to ${line.quantity}` };
        }
        return { ...base, ok: false, detail: line ? `Quantity is ${line.quantity} (stock cap applied)` : "Line not found in bag." };
      }
      case "REMOVE_FROM_CART": {
        dispatch(RemoveItem(payload));
        const still = (getState().cart?.products || []).some((l) => norm(l.id) === norm(payload.id) && norm(l.size) === norm(payload.size) && norm(l.color) === norm(payload.color));
        return { ...base, ok: !still, detail: still ? "Item still in bag." : "Item removed from bag." };
      }
      case "APPLY_COUPON": {
        if (!payload.coupon || typeof payload.coupon !== "object") return { ...base, ok: false, detail: "Missing coupon payload." };
        dispatch(applyCoupon(payload.coupon));
        const applied = getState().cart?.appliedCoupon;
        return { ...base, ok: Boolean(applied), detail: applied ? "Coupon applied to the bag." : "Coupon was not applied." };
      }
      case "SAVE_WISHLIST": {
        dispatch(addWishList(payload));
        const saved = (getState().wishList?.wishProduct || []).some((p) => norm(p.id) === norm(payload.id));
        return { ...base, ok: saved, detail: saved ? "Saved to wishlist (this browser)." : "Could not save to wishlist." };
      }
      case "NAVIGATE": {
        if (!isSafeInternalPath(payload.path)) return { ...base, ok: false, detail: "Blocked: unsafe path." };
        navigate(payload.path);
        return { ...base, ok: true, detail: `Opened ${payload.path}` };
      }
      case "OPEN_WAITLIST_MODAL": {
        const id = encodeURIComponent(norm(payload.productId));
        if (!id) return { ...base, ok: false, detail: "Missing product." };
        const q = new URLSearchParams();
        if (payload.size) q.set("size", norm(payload.size));
        if (payload.color) q.set("color", norm(payload.color));
        navigate(`/shop/${id}${q.toString() ? `?${q}` : ""}`);
        return { ...base, ok: true, detail: "Opened the product page for the restock form." };
      }
      case "PROMPT_SIGN_IN":
        navigate("/login");
        return { ...base, ok: true, detail: "Opened sign-in." };
      default:
        return { ...base, ok: false, detail: "Unsupported action." };
    }
  } catch (err) {
    return { ...base, ok: false, detail: String(err?.message || "Action failed").slice(0, 120) };
  }
}

export function runClientActions(actions, deps) {
  const list = Array.isArray(actions) ? actions.slice(0, MAX_ACTIONS_PER_TURN) : [];
  return list.map((a) => runOne(a, deps));
}

/** Compact, non-sensitive snapshot of the page + bag the agent may use to resolve "this one", "my bag", etc. */
export function buildAiClientContext(pathname, state, extra = {}) {
  const path = String(pathname || "/");
  const productMatch = path.match(/^\/shop\/([^/?#]+)/);
  let pageType = "other";
  if (path === "/") pageType = "home";
  else if (productMatch) pageType = "product";
  else if (path.startsWith("/shop")) pageType = "shop";
  else if (path.startsWith("/billing")) pageType = "checkout";
  else if (path.startsWith("/profile")) pageType = "account";
  return {
    pageType,
    productId: productMatch ? decodeURIComponent(productMatch[1]) : "",
    checkoutOpen: pageType === "checkout",
    cartLines: (state.cart?.products || []).slice(0, 30).map((l) => ({
      productId: String(l.productId ?? l.id),
      size: norm(l.size),
      color: norm(l.color),
      quantity: Number(l.quantity) || 1,
    })),
    wishlistProductIds: (state.wishList?.wishProduct || []).slice(0, 50).map((p) => String(p.id)),
    ...extra,
  };
}
