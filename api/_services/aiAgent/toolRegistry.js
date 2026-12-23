import {
  toolCompareProducts,
  toolGetActivePromotions,
  toolGetPolicyInformation,
  toolGetProductDetails,
  toolGetProductVariants,
  toolGetShippingOptions,
  toolGetVariantAvailability,
  toolListCategories,
  toolRecommendProducts,
  toolSearchProducts,
} from "./catalogTools.js";
import {
  toolCheckReturnEligibility,
  toolCollectCustomerFeedback,
  toolCreateSupportTicket,
  toolGetAuthenticatedCustomerProfile,
  toolGetMyDeliveryStatus,
  toolGetMyOrder,
  toolGetMyReturns,
  toolGetMySupportTickets,
  toolListMyOrders,
  toolListMyWishlist,
  toolPrepareReturnRequest,
  toolRequestHumanHandoff,
  toolRequestOrderCancellation,
  toolSubmitConfirmedReturnRequest,
  toolUpdatePermittedSupportInformation,
  FEEDBACK_TYPES,
  TICKET_CATEGORY_RULES,
} from "./customerTools.js";
import {
  toolAddProductToCart,
  toolApplyEligibleCoupon,
  toolCreateRestockSubscription,
  toolGetMyCart,
  toolPrepareCheckout,
  toolPresentProducts,
  toolSaveWishlistItem,
  toolUpdateCart,
} from "./salesTools.js";
import {
  toolGetCommunicationPreferences,
  toolGetMyRememberedPreferences,
  toolSavePreferenceWithConsent,
  toolSchedulePermittedFollowUp,
  toolUpdateCommunicationPreferences,
} from "./engagementTools.js";
import { PREFERENCE_KEYS } from "./memoryService.js";
import { FOLLOW_UP_KINDS } from "./agentConfig.js";
import { maskPii } from "./agentUtils.js";

const str = (description, extra = {}) => ({ type: "string", description, ...extra });
const num = (description, extra = {}) => ({ type: "number", description, ...extra });
const obj = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });

/**
 * risk: READ | CLIENT_ACTION | WRITE | CONFIRMED_WRITE
 * auth: NONE | CUSTOMER (customer tools return AUTH_REQUIRED guidance for guests)
 */
export const TOOL_DEFINITIONS = [
  // ----- Catalog -----
  { name: "listCategories", risk: "READ", auth: "NONE", description: "List departments/categories with product counts. Use to map customer wording (e.g. 'bag', 'juta') to real category slugs.", parameters: obj({}), handler: toolListCategories },
  { name: "searchProducts", risk: "READ", auth: "NONE", description: "Search the live catalog with hard filters. Translate the customer's words into English product nouns yourself (avoid filler words like 'wedding' or 'gift' in query). Returns price, discount, colors, sizes, stock. Retry broader if empty.", parameters: obj({ query: str("English product nouns, e.g. 'handbag' or 'sneakers'. Leave empty when filtering by department/category."), department: str("men|women|kids|beauty|electronics|home-living|sports|groceries|fragrances"), category: str("category slug, e.g. womens-bags, womens-dresses, womens-shoes, womens-watches, womens-jewellery, tops, mens-shirts, mens-shoes, mens-watches, sunglasses, fragrances, beauty, skin-care, furniture, home-decoration, kitchen-accessories, laptops, smartphones, mobile-accessories, tablets, sports-accessories, groceries"), color: str("a color name"), size: str("a size"), minPriceUsd: num("min USD"), maxPriceUsd: num("max USD (customer budget)"), inStockOnly: { type: "boolean" }, sort: str("", { enum: ["relevance", "price_asc", "price_desc", "discount"] }), limit: { type: "integer", minimum: 1, maximum: 10 } }), handler: toolSearchProducts },
  { name: "getProductDetails", risk: "READ", auth: "NONE", description: "Full live facts for ONE product (price, discount, colors, sizes, stock, warranty, return eligibility, real reviews if any).", parameters: obj({ productId: str("id or sku"), size: str(""), color: str("") }, ["productId"]), handler: toolGetProductDetails },
  { name: "getProductVariants", risk: "READ", auth: "NONE", description: "Color × size availability matrix for one product.", parameters: obj({ productId: str("id or sku") }, ["productId"]), handler: toolGetProductVariants },
  { name: "getVariantAvailability", risk: "READ", auth: "NONE", description: "Exact stock for one size/color combination.", parameters: obj({ productId: str(""), size: str(""), color: str("") }, ["productId"]), handler: toolGetVariantAvailability },
  { name: "compareProducts", risk: "READ", auth: "NONE", description: "Side-by-side verified facts for 2–3 products.", parameters: obj({ productIds: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 3 } }, ["productIds"]), handler: toolCompareProducts },
  { name: "recommendProducts", risk: "READ", auth: "NONE", description: "Ranked suggestions. mode: needs (budget/color/department/category/keywords), cheaper_alternative / similar / complementary (need basedOnProductId), gift. Never ranked by merchant margin.", parameters: obj({ mode: str("", { enum: ["needs", "cheaper_alternative", "similar", "complementary", "gift"] }), basedOnProductId: str(""), department: str("men|women|kids|beauty|electronics|home-living|sports|groceries|fragrances"), category: str("category slug, e.g. womens-bags, womens-dresses, womens-shoes, womens-watches, womens-jewellery, tops, mens-shirts, mens-shoes, mens-watches, sunglasses, fragrances"), colors: { type: "array", items: { type: "string" } }, budgetMaxUsd: num(""), keywords: str("English product keywords"), limit: { type: "integer", minimum: 1, maximum: 8 } }), handler: toolRecommendProducts },
  { name: "getActivePromotions", risk: "READ", auth: "NONE", description: "Verified currently-active discounts (optionally for one product/category). Expired offers are excluded.", parameters: obj({ productId: str(""), category: str("") }), handler: toolGetActivePromotions },
  { name: "getShippingOptions", risk: "READ", auth: "NONE", description: "Delivery options, prices and the free-shipping threshold.", parameters: obj({}), handler: toolGetShippingOptions },
  { name: "getPolicyInformation", risk: "READ", auth: "NONE", description: "Published store policies (returns, warranty, delivery, sizing, promotions). Public documents only.", parameters: obj({ topic: str("what the customer asks about"), locale: str("", { enum: ["en", "bn"] }) }, ["topic"]), handler: toolGetPolicyInformation },
  { name: "presentProducts", risk: "READ", auth: "NONE", description: "Show up to 3 product cards under your reply. Use ONLY when seeing the item helps the customer; skip for pure Q&A.", parameters: obj({ productIds: { type: "array", items: { type: "string" }, maxItems: 3 }, headline: str("") }, ["productIds"]), handler: toolPresentProducts },

  // ----- Customer (own data only) -----
  { name: "getAuthenticatedCustomerProfile", risk: "READ", auth: "CUSTOMER", description: "Signed-in customer's own basic profile & communication settings.", parameters: obj({}), handler: toolGetAuthenticatedCustomerProfile },
  { name: "listMyOrders", risk: "READ", auth: "CUSTOMER", description: "The signed-in customer's recent orders.", parameters: obj({ limit: { type: "integer", minimum: 1, maximum: 10 } }), handler: toolListMyOrders },
  { name: "getMyOrder", risk: "READ", auth: "CUSTOMER", description: "One of the signed-in customer's own orders in detail.", parameters: obj({ orderId: str("") }, ["orderId"]), handler: toolGetMyOrder },
  { name: "getMyDeliveryStatus", risk: "READ", auth: "CUSTOMER", description: "Real courier/tracking record for the customer's own order (never invented).", parameters: obj({ orderId: str("") }, ["orderId"]), handler: toolGetMyDeliveryStatus },
  { name: "listMyWishlist", risk: "READ", auth: "NONE", description: "Items saved in this browser's wishlist (live prices).", parameters: obj({}), handler: toolListMyWishlist },
  { name: "getMyCart", risk: "READ", auth: "NONE", description: "The customer's current bag, repriced live.", parameters: obj({}), handler: toolGetMyCart },
  { name: "getMyReturns", risk: "READ", auth: "CUSTOMER", description: "The customer's own return/RMA requests and their real status.", parameters: obj({}), handler: toolGetMyReturns },
  { name: "getMySupportTickets", risk: "READ", auth: "CUSTOMER", description: "The customer's own support tickets and status.", parameters: obj({}), handler: toolGetMySupportTickets },
  { name: "getMyRememberedPreferences", risk: "READ", auth: "CUSTOMER", description: "Preferences the customer previously allowed UOMO to remember.", parameters: obj({}), handler: toolGetMyRememberedPreferences },
  { name: "getCommunicationPreferences", risk: "READ", auth: "CUSTOMER", description: "Customer's follow-up / marketing / suggestion preferences.", parameters: obj({}), handler: toolGetCommunicationPreferences },

  // ----- Sales (client-side actions are validated server-side) -----
  { name: "addProductToCart", risk: "CLIENT_ACTION", auth: "NONE", description: "Validate stock/variant and add to the customer's bag. Needs size/color when the product has them (ask if unknown).", parameters: obj({ productId: str(""), size: str(""), color: str(""), quantity: { type: "integer", minimum: 1, maximum: 10 }, optionalMessage: str("") }, ["productId"]), handler: toolAddProductToCart },
  { name: "updateCart", risk: "CLIENT_ACTION", auth: "NONE", description: "Change quantity (0 removes) of a line already in the bag.", parameters: obj({ productId: str(""), size: str(""), color: str(""), quantity: { type: "integer", minimum: 0, maximum: 10 } }, ["productId", "quantity"]), handler: toolUpdateCart },
  { name: "applyEligibleCoupon", risk: "CLIENT_ACTION", auth: "NONE", description: "Check a published coupon against the real bag and apply it if eligible. Cannot create discounts.", parameters: obj({ code: str("") }, ["code"]), handler: toolApplyEligibleCoupon },
  { name: "prepareCheckout", risk: "CLIENT_ACTION", auth: "NONE", description: "Verify the bag is purchasable and take the customer to secure checkout. Never takes payment.", parameters: obj({}), handler: toolPrepareCheckout },
  { name: "saveWishlistItem", risk: "CLIENT_ACTION", auth: "NONE", description: "Save a product to this browser's wishlist.", parameters: obj({ productId: str("") }, ["productId"]), handler: toolSaveWishlistItem },
  { name: "createRestockSubscription", risk: "CONFIRMED_WRITE", auth: "NONE", description: "Restock alert for an out-of-stock variant. Signed-in: first call returns a confirmationToken; after the customer says yes in a new message, call again with it.", parameters: obj({ productId: str(""), size: str(""), color: str(""), includeEmail: { type: "boolean" }, email: str(""), confirmationToken: str("") }, ["productId"]), handler: toolCreateRestockSubscription },

  // ----- Service -----
  { name: "checkReturnEligibility", risk: "READ", auth: "CUSTOMER", description: "Real eligibility (status, 30-day window, items, quantities) for one of the customer's orders.", parameters: obj({ orderId: str("") }, ["orderId"]), handler: toolCheckReturnEligibility },
  { name: "prepareReturnRequest", risk: "READ", auth: "CUSTOMER", description: "Validate a return request and get a confirmationToken + summary. Nothing is submitted yet.", parameters: obj({ orderId: str(""), items: { type: "array", items: obj({ productId: str(""), quantity: { type: "integer", minimum: 1 } }, ["productId"]) }, reason: str("customer's reason"), resolutionType: str("", { enum: ["REFUND", "EXCHANGE", "STORE_CREDIT"] }), notes: str(""), evidenceDescription: str("what the customer describes (text only)") }, ["orderId", "reason"]), handler: toolPrepareReturnRequest },
  { name: "submitConfirmedReturnRequest", risk: "CONFIRMED_WRITE", auth: "CUSTOMER", description: "Create the RMA ONLY after the customer explicitly confirmed in a NEW message. Requires the confirmationToken from prepareReturnRequest. Does not refund money.", parameters: obj({ confirmationToken: str("") }, ["confirmationToken"]), handler: toolSubmitConfirmedReturnRequest },
  { name: "createSupportTicket", risk: "CONFIRMED_WRITE", auth: "NONE", description: `Open a categorized case (${Object.keys(TICKET_CATEGORY_RULES).join(", ")}). First call prepares & returns a confirmationToken; after the customer says yes in a new message call again with the token. Priority is set by policy, not by you.`, parameters: obj({ category: str("", { enum: Object.keys(TICKET_CATEGORY_RULES) }), subject: str(""), summary: str("what happened, in the customer's facts"), orderId: str(""), evidenceDescription: str(""), contactEmail: str("for guests"), confirmationToken: str("") }, ["category"]), handler: toolCreateSupportTicket },
  { name: "updatePermittedSupportInformation", risk: "WRITE", auth: "CUSTOMER", description: "Append extra information to the customer's own open ticket.", parameters: obj({ ticketId: str(""), additionalInfo: str("") }, ["ticketId", "additionalInfo"]), handler: toolUpdatePermittedSupportInformation },
  { name: "requestOrderCancellation", risk: "CONFIRMED_WRITE", auth: "CUSTOMER", description: "Request cancellation of an unshipped order (files a request for staff; does not cancel or refund). Two-step with confirmationToken.", parameters: obj({ orderId: str(""), reason: str(""), confirmationToken: str("") }, ["orderId"]), handler: toolRequestOrderCancellation },
  { name: "requestHumanHandoff", risk: "WRITE", auth: "NONE", description: "Create a real ticket with a verified summary and flag the chat for a human. Use when the customer asks for a person, or financial authorization / disputes / fraud / repeated failure require staff.", parameters: obj({ reason: str(""), urgency: str("", { enum: ["NORMAL", "HIGH"] }), contactEmail: str("guests only") }, ["reason"]), handler: toolRequestHumanHandoff },
  { name: "collectCustomerFeedback", risk: "WRITE", auth: "NONE", description: "Record structured feedback (not a public review). Never write positive reviews for customers.", parameters: obj({ type: str("", { enum: FEEDBACK_TYPES }), sentiment: str("", { enum: ["POSITIVE", "NEUTRAL", "NEGATIVE", "UNSURE"] }), rating: { type: "integer", minimum: 1, maximum: 5 }, text: str(""), orderId: str(""), productId: str(""), tags: { type: "array", items: { type: "string" } } }, ["type", "text"]), handler: toolCollectCustomerFeedback },

  // ----- Engagement -----
  { name: "savePreferenceWithConsent", risk: "CONFIRMED_WRITE", auth: "CUSTOMER", description: `Remember a preference the customer stated (keys: ${Object.keys(PREFERENCE_KEYS).join(", ")}). Two-step: first call prepares & returns a confirmationToken — ask the customer if you may remember it; only after they say yes in a new message call again with the token.`, parameters: obj({ key: str("", { enum: Object.keys(PREFERENCE_KEYS) }), value: str("the preference value (text, number as string, or comma-separated list e.g. 'Black, Navy')"), confirmationToken: str("") }, ["key"]), handler: toolSavePreferenceWithConsent },
  { name: "schedulePermittedFollowUp", risk: "CONFIRMED_WRITE", auth: "CUSTOMER", description: `One consented, capped, in-app follow-up (${Object.keys(FOLLOW_UP_KINDS).join(", ")}). Two-step with confirmationToken. Fails if owner disabled follow-ups, customer opted out, complaint is open or cap reached.`, parameters: obj({ kind: str("", { enum: Object.keys(FOLLOW_UP_KINDS) }), productId: str(""), orderId: str(""), ticketId: str(""), delayMinutes: { type: "integer", minimum: 15, maximum: 10080 }, confirmationToken: str("") }, ["kind"]), handler: toolSchedulePermittedFollowUp },
  { name: "updateCommunicationPreferences", risk: "CONFIRMED_WRITE", auth: "CUSTOMER", description: "marketingFollowUps=false stops all promotional follow-ups immediately (use whenever the customer says stop/no marketing). true needs confirmation. proactiveSuggestions toggles suggestion popups.", parameters: obj({ marketingFollowUps: { type: "boolean" }, proactiveSuggestions: { type: "boolean" }, confirmationToken: str("") }), handler: toolUpdateCommunicationPreferences },
];

const BY_NAME = new Map(TOOL_DEFINITIONS.map((t) => [t.name, t]));

export function getToolNames() {
  return TOOL_DEFINITIONS.map((t) => t.name);
}

export function getToolsForModel(config) {
  const disabled = new Set(config?.tools?.disabled || []);
  return TOOL_DEFINITIONS.filter((t) => !disabled.has(t.name)).map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  }));
}

export function describeToolsForAdmin(config) {
  const disabled = new Set(config?.tools?.disabled || []);
  return TOOL_DEFINITIONS.map((t) => ({ name: t.name, risk: t.risk, auth: t.auth, enabled: !disabled.has(t.name), description: t.description.slice(0, 140) }));
}

// Minimal JSON-schema validator that also strips undeclared properties (mass-assignment guard).
function validateAgainst(schema, value, path = "args") {
  if (schema.type === "object") {
    if (value === undefined || value === null) value = {};
    if (typeof value !== "object" || Array.isArray(value)) return { ok: false, error: `${path} must be an object` };
    const out = {};
    for (const [k, sub] of Object.entries(schema.properties || {})) {
      if (value[k] === undefined || value[k] === null || value[k] === "") continue;
      const r = validateAgainst(sub, value[k], `${path}.${k}`);
      if (!r.ok) return r;
      out[k] = r.value;
    }
    for (const req of schema.required || []) {
      if (out[req] === undefined) return { ok: false, error: `${path}.${req} is required` };
    }
    return { ok: true, value: out };
  }
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  if (types.includes("array") && Array.isArray(value)) {
    const items = value.slice(0, schema.maxItems || 20);
    if (schema.minItems && items.length < schema.minItems) return { ok: false, error: `${path} needs at least ${schema.minItems} items` };
    const outArr = [];
    for (const [i, it] of items.entries()) {
      const r = schema.items ? validateAgainst(schema.items, it, `${path}[${i}]`) : { ok: true, value: it };
      if (!r.ok) return r;
      outArr.push(r.value);
    }
    return { ok: true, value: outArr };
  }
  if (types.includes("string") && typeof value === "string") {
    if (schema.enum && !schema.enum.includes(value)) return { ok: false, error: `${path} must be one of ${schema.enum.join("|")}` };
    return { ok: true, value: value.slice(0, 1200) };
  }
  if ((types.includes("number") || types.includes("integer")) && (typeof value === "number" || (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))))) {
    let n = Number(value);
    if (types.includes("integer")) n = Math.round(n);
    if (schema.minimum !== undefined) n = Math.max(schema.minimum, n);
    if (schema.maximum !== undefined) n = Math.min(schema.maximum, n);
    return { ok: true, value: n };
  }
  if (types.includes("boolean") && typeof value === "boolean") return { ok: true, value };
  if (types.includes("string") && typeof value === "number") return { ok: true, value: String(value) };
  if (types.includes("string") && Array.isArray(value)) {
    return { ok: true, value: value.map((x) => String(x ?? "")).join(", ").slice(0, 1200) };
  }
  return { ok: false, error: `${path} has the wrong type` };
}

function truncateResult(result) {
  let s = JSON.stringify(result);
  if (s.length <= 7000) return result;
  s = s.slice(0, 6800);
  return { truncated: true, partialJson: s };
}

/** Executes a tool call safely. Never throws: failures become structured results the model can reason about. */
export async function executeTool(name, rawArgs, ctx) {
  const startedAt = Date.now();
  const def = BY_NAME.get(name);
  const base = { name, risk: def?.risk || "UNKNOWN" };
  if (!def) return { ...base, ok: false, durationMs: 0, output: { error: "UNKNOWN_TOOL" } };
  if ((ctx.config?.tools?.disabled || []).includes(name)) {
    return { ...base, ok: false, durationMs: 0, output: { error: "TOOL_DISABLED_BY_OWNER", message: "This capability is switched off; offer a human handoff instead." } };
  }
  let args;
  try {
    const parsed = typeof rawArgs === "string" ? JSON.parse(rawArgs || "{}") : rawArgs || {};
    const v = validateAgainst(def.parameters, parsed);
    if (!v.ok) return { ...base, ok: false, durationMs: Date.now() - startedAt, output: { error: "INVALID_ARGUMENTS", message: v.error } };
    args = v.value;
  } catch {
    return { ...base, ok: false, durationMs: Date.now() - startedAt, output: { error: "INVALID_ARGUMENTS_JSON" } };
  }
  try {
    const out = await def.handler(args, ctx);
    const failed = Boolean(out?.error && !out?.confirmationToken) && out?.error !== "AUTH_REQUIRED";
    return {
      ...base,
      ok: !failed,
      authRequired: out?.error === "AUTH_REQUIRED",
      durationMs: Date.now() - startedAt,
      argsSummary: maskPii(JSON.stringify(args)).slice(0, 220),
      output: truncateResult(out),
    };
  } catch (err) {
    return {
      ...base,
      ok: false,
      durationMs: Date.now() - startedAt,
      argsSummary: maskPii(JSON.stringify(args)).slice(0, 220),
      output: { error: err?.code || "TOOL_RUNTIME_ERROR", message: String(err?.message || "").slice(0, 160) },
    };
  }
}
