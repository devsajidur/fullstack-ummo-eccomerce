import crypto from "node:crypto";

export const USD = "USD";

export function newId(prefix, bytes = 5) {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(bytes).toString("hex").toUpperCase()}`;
}

export function nowIso(nowMs = Date.now()) {
  return new Date(nowMs).toISOString();
}

export function stableStringify(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  return `{${Object.keys(value)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`)
    .join(",")}}`;
}

export function digest(value) {
  return crypto.createHash("sha256").update(stableStringify(value)).digest("hex").slice(0, 24);
}

/** Masks emails and phone-like sequences so logs / summaries never carry raw contact details. */
export function maskPii(text = "") {
  return String(text ?? "")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, (m) => {
      const [u, d] = m.split("@");
      return `${u.slice(0, 1)}***@${d}`;
    })
    .replace(/(?:\+?\d[\d\s().-]{8,}\d)/g, (m) => `${m.replace(/\D/g, "").slice(0, 3)}*******`);
}

export function cleanUserText(raw, max = 1000) {
  return String(raw ?? "")
    .replace(/<\s*\/?\s*script[^>]*>/gi, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .trim()
    .slice(0, max);
}

export function sameEmail(a, b) {
  return (
    Boolean(a) &&
    Boolean(b) &&
    String(a).trim().toLowerCase() === String(b).trim().toLowerCase()
  );
}

/**
 * Strict customer ownership. NOTE: admin/staff status NEVER grants access here —
 * the customer-facing agent only exposes the signed-in customer's own records.
 */
export function callerOwnsRecord(caller, record, uidFields = ["userUid", "uid"], emailFields = ["email", "customerEmail", "contactEmail"]) {
  if (!caller || !caller.isAuthenticated || caller.isDemoAdmin || caller.identityVerified !== true) return false;
  if (caller.uid) {
    for (const f of uidFields) {
      if (record?.[f] && String(record[f]) === String(caller.uid)) return true;
    }
  }
  // Email matching only with a cryptographically VERIFIED email (prevents unverified-signup impersonation).
  if (caller.email && caller.emailVerified === true) {
    for (const f of emailFields) {
      if (sameEmail(record?.[f], caller.email)) return true;
    }
  }
  return false;
}

export function callerCanUseCustomerTools(caller) {
  return Boolean(
    caller &&
      caller.isAuthenticated &&
      caller.identityVerified === true &&
      !caller.isDemoAdmin &&
      (caller.uid || caller.email)
  );
}

export async function findOrderForCaller(state, db, caller, orderId) {
  const id = String(orderId || "").trim();
  if (!id) return null;
  let found = (state.orders || []).find((o) => String(o.orderId || o.id) === id);
  if (!found && db && typeof db.collection === "function") {
    try {
      found = await db
        .collection("orders")
        .findOne({ $or: [{ orderId: id }, { id }] });
      if (found) state.orders = [found, ...(state.orders || [])];
    } catch {
      found = null;
    }
  }
  if (!found) return null;
  return callerOwnsRecord(caller, found, ["userUid", "id"]) ? found : null;
}

export function listOrdersForCaller(state, caller) {
  return (state.orders || [])
    .filter((o) => callerOwnsRecord(caller, o, ["userUid", "id"]))
    .sort((a, b) => Date.parse(b.date || 0) - Date.parse(a.date || 0));
}

export function orderLineQty(line) {
  return Math.max(1, Number(line?.quentity ?? line?.quantity ?? 1));
}

export function projectOrderItems(order) {
  const items = Array.isArray(order?.OrderItems) ? order.OrderItems : [];
  return items.map((it) => ({
    productId: String(it.id ?? it.productId ?? ""),
    title: String(it.title || it.productNameSnapshot || `Product #${it.id}`).slice(0, 120),
    quantity: orderLineQty(it),
    unitPriceUsd: Number(Number(it.price ?? it.unitPriceSnapshot ?? 0).toFixed(2)),
    size: String(it.selectedSize || it.size || ""),
    color: String(it.selectedColor || it.color || ""),
  }));
}

export function deliveredAtOf(order) {
  const tl = Array.isArray(order?.shippingTracking?.timeline)
    ? order.shippingTracking.timeline
    : [];
  const hit = tl.find((e) => String(e.status).toUpperCase() === "DELIVERED");
  if (hit?.occurredAt) return { at: hit.occurredAt, basis: "shipping_timeline" };
  if (order?.deliveredAt) return { at: order.deliveredAt, basis: "order.deliveredAt" };
  if (String(order?.status).toUpperCase() === "DELIVERED" && order?.updatedAt) {
    return { at: order.updatedAt, basis: "order.updatedAt_at_delivered_status" };
  }
  return { at: null, basis: "unknown" };
}

export async function persistDoc(db, collection, filter, doc) {
  if (!db) {
    const err = new Error("Durable database unavailable; action not completed.");
    err.statusCode = 503;
    err.code = "PERSISTENCE_UNAVAILABLE";
    throw err;
  }
  await db.collection(collection).updateOne(filter, { $set: doc }, { upsert: true });
}

export function sentenceCount(text = "") {
  const t = String(text).trim();
  if (!t) return 0;
  const m = t.match(/[^.!?।\n]+[.!?।]+|[^.!?।\n]+$/g);
  return m ? m.length : 1;
}
