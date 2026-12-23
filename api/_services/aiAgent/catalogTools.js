import {
  aiToolGetActiveOffers,
  aiToolGetPublicPolicy,
  getAuthoritativeMergedCatalog,
  tokenizeWithSynonyms,
} from "../ragAndAiToolsService.js";
import { resolveAuthoritativeVariantInventory } from "../v3DomainModel.js";
import { resolveProductVariants } from "../../../src/utils/productVariants.js";
import { DEFAULT_CART_RULES, SHIPPING_RATES } from "../../orderService.js";
import { maskPii } from "./agentUtils.js";

const STOPWORDS = new Set([
  "show", "find", "search", "me", "for", "the", "a", "an", "in", "under", "below", "with",
  "and", "or", "of", "to", "i", "want", "need", "looking", "please", "something", "any",
  "gift", "wedding", "party", "occasion", "wife", "husband", "friend", "good", "nice",
  "best", "beautiful", "pretty", "stylish", "elegant", "affordable", "cheap", "budget",
  "recommend", "suggestion", "option", "options", "available",
]);

const CATEGORY_ALIAS_FRAGMENTS = {
  handbag: "bags",
  handbags: "bags",
  purse: "bags",
  purses: "bags",
  bag: "bags",
  tote: "bags",
  sneaker: "shoes",
  sneakers: "shoes",
  footwear: "shoes",
  shoe: "shoes",
  heel: "shoes",
  heels: "shoes",
  sandal: "shoes",
  sandals: "shoes",
  jewelry: "jewellery",
  jewelery: "jewellery",
  necklace: "jewellery",
  earring: "jewellery",
  earrings: "jewellery",
  ring: "jewellery",
  dress: "dresses",
  gown: "dresses",
  suit: "dresses",
  shirt: "shirts",
  watch: "watches",
  perfume: "fragrances",
  cologne: "fragrances",
  scent: "fragrances",
  skincare: "skin-care",
  sunglass: "sunglasses",
  eyewear: "sunglasses",
  phone: "smartphones",
  laptop: "laptops",
  tablet: "tablets",
};

function matchesCategoryFilter(productCategory, requestedCategory) {
  if (!requestedCategory) return true;
  const pCat = String(productCategory || "").toLowerCase();
  const req = String(requestedCategory || "").trim().toLowerCase();
  if (!req) return true;
  if (pCat.includes(req) || req.includes(pCat)) return true;
  const mapped = CATEGORY_ALIAS_FRAGMENTS[req];
  if (mapped && pCat.includes(mapped)) return true;
  for (const part of req.split(/[\s,/_-]+/)) {
    const alias = CATEGORY_ALIAS_FRAGMENTS[part];
    if (alias && pCat.includes(alias)) return true;
  }
  return false;
}

const COMPLEMENT_MAP = {
  "womens-dresses": ["womens-bags", "womens-shoes", "womens-jewellery", "womens-watches", "sunglasses"],
  tops: ["womens-bags", "womens-shoes", "womens-jewellery", "sunglasses"],
  "womens-bags": ["womens-shoes", "womens-jewellery", "womens-watches", "womens-dresses"],
  "womens-shoes": ["womens-bags", "womens-dresses", "womens-jewellery"],
  "mens-shirts": ["mens-shoes", "mens-watches", "sunglasses"],
  "mens-shoes": ["mens-shirts", "mens-watches", "sunglasses"],
  "mens-watches": ["mens-shirts", "mens-shoes", "sunglasses"],
};

export function catalogOf(state) {
  return getAuthoritativeMergedCatalog(state).filter(
    (p) => p && p.status !== "draft" && p.isVisible !== false
  );
}

export function findProduct(state, productId) {
  const id = String(productId ?? "").trim();
  if (!id) return null;
  return (
    catalogOf(state).find(
      (p) =>
        String(p.id) === id ||
        String(p.sku || "").toLowerCase() === id.toLowerCase()
    ) || null
  );
}

function variantSpec(p) {
  const v = resolveProductVariants(p);
  const explicit =
    (Array.isArray(p.colors) && p.colors.length > 0) ||
    (Array.isArray(p.sizes) && p.sizes.length > 0);
  return {
    sizes: v.sizes || [],
    colors: (v.colors || []).map((c) => c.name),
    source: explicit ? "PRODUCT_DEFINED" : "STORE_CATEGORY_DEFAULTS",
  };
}

export function compactProduct(p) {
  const v = variantSpec(p);
  const stock = Number(p.stock ?? 20);
  return {
    productId: String(p.id),
    title: p.title,
    brand: p.brand || "UOMO",
    category: p.category,
    department: p.department,
    priceUsd: Number(Number(p.effectivePrice ?? p.price ?? 0).toFixed(2)),
    regularPriceUsd: Number(Number(p.regularPrice ?? p.price ?? 0).toFixed(2)),
    activeDiscountPercent: p.isDiscountActive ? Number(p.activeDiscountPercentage || 0) : 0,
    inStock: stock > 0,
    stockUnits: stock,
    colors: v.colors,
    sizes: v.sizes,
    variantSource: v.source,
    url: `/shop/${p.id}`,
  };
}

function matchReasonsFor(p, { budgetMax, colors = [], department }) {
  const reasons = [];
  const price = Number(p.effectivePrice ?? p.price ?? 0);
  if (budgetMax && price <= budgetMax) reasons.push(`within_budget($${price.toFixed(2)} <= $${budgetMax})`);
  const v = variantSpec(p);
  const hit = colors.filter((c) => v.colors.some((vc) => vc.toLowerCase().includes(String(c).toLowerCase())));
  if (hit.length) reasons.push(`color_available:${hit.join("/")}`);
  if (department && String(p.department || "").toLowerCase() === String(department).toLowerCase()) {
    reasons.push(`department:${p.department}`);
  }
  if (p.isDiscountActive && p.activeDiscountPercentage > 0) {
    reasons.push(`verified_active_discount:${p.activeDiscountPercentage}%`);
  }
  if (Number(p.stock ?? 20) > 0) reasons.push("in_stock");
  return reasons;
}

function scoreTokens(p, tokens) {
  if (!tokens.length) return 0;
  const title = String(p.title || "").toLowerCase();
  const cat = String(p.category || "").toLowerCase();
  const full = `${p.title} ${p.titleBn || ""} ${p.description || ""} ${p.category} ${p.brand || ""} ${(p.tags || []).join(" ")} ${p.subcategory || ""} ${p.department || ""}`.toLowerCase();
  let score = 0;
  for (const tok of tokens) {
    if (tok.length < 2) continue;
    if (title.includes(tok)) score += 5;
    else if (cat.includes(tok)) score += 4;
    else if (full.includes(tok)) score += 2;
  }
  return score;
}

const PRIMARY_COLOR_WORDS = [
  "black", "white", "blue", "red", "green", "yellow", "pink", "purple",
  "orange", "brown", "grey", "gray", "navy", "ivory", "beige", "tan",
  "olive", "burgundy", "gold", "silver",
];

function colorTitleAffinity(p, requestedColor) {
  if (!requestedColor) return 0;
  const want = String(requestedColor).trim().toLowerCase();
  if (!want) return 0;
  const title = String(p.title || "").toLowerCase();
  if (title.includes(want)) return 12;
  // If options are only category defaults and the product title explicitly names a DIFFERENT color
  // (e.g. "Blue Women's Handbag" when customer asked for "Black"), deprioritize it behind matching/neutral items.
  const spec = variantSpec(p);
  if (spec.source === "STORE_CATEGORY_DEFAULTS") {
    const mentionsOtherColor = PRIMARY_COLOR_WORDS.some(
      (c) => c !== want && new RegExp(`\\b${c}\\b`, "i").test(title)
    );
    if (mentionsOtherColor) return -8;
  }
  return 0;
}

function productHasColor(p, color) {
  if (!color) return true;
  return variantSpec(p).colors.some((c) => c.toLowerCase().includes(String(color).toLowerCase()));
}
function productHasSize(p, size) {
  if (!size) return true;
  return variantSpec(p).sizes.some((s) => s.toLowerCase() === String(size).toLowerCase());
}

export function toolSearchProducts(args, ctx) {
  const {
    query = "",
    department = "",
    category = "",
    color = "",
    size = "",
    minPriceUsd = null,
    maxPriceUsd = null,
    inStockOnly = true,
    sort = "relevance",
    limit = 6,
  } = args;
  const tokens = tokenizeWithSynonyms(query).filter((t) => !STOPWORDS.has(t));
  const lim = Math.min(10, Math.max(1, Number(limit) || 6));
  const pool = [];
  const structuralPool = [];
  for (const p of catalogOf(ctx.state)) {
    if (department && String(p.department || "").toLowerCase() !== String(department).toLowerCase()) continue;
    if (category && !matchesCategoryFilter(p.category, category)) continue;
    const price = Number(p.effectivePrice ?? p.price ?? 0);
    if (maxPriceUsd !== null && maxPriceUsd !== undefined && price > Number(maxPriceUsd)) continue;
    if (minPriceUsd !== null && minPriceUsd !== undefined && price < Number(minPriceUsd)) continue;
    if (inStockOnly && Number(p.stock ?? 20) <= 0) continue;
    if (!productHasColor(p, color) || !productHasSize(p, size)) continue;
    const score = scoreTokens(p, tokens) + colorTitleAffinity(p, color);
    if (category || department) structuralPool.push({ p, score });
    if (tokens.length > 0 && scoreTokens(p, tokens) === 0) continue;
    pool.push({ p, score });
  }
  if (pool.length === 0 && structuralPool.length > 0 && category) {
    pool.push(...structuralPool);
  }
  pool.sort((a, b) => {
    if (sort === "price_asc") return a.p.effectivePrice - b.p.effectivePrice;
    if (sort === "price_desc") return b.p.effectivePrice - a.p.effectivePrice;
    if (sort === "discount") return b.p.activeDiscountPercentage - a.p.activeDiscountPercentage;
    return b.score - a.score || (b.p.isDiscountActive ? 1 : 0) - (a.p.isDiscountActive ? 1 : 0) || a.p.effectivePrice - b.p.effectivePrice;
  });
  const results = pool.slice(0, lim).map(({ p }) => ({
    ...compactProduct(p),
    matchReasons: matchReasonsFor(p, { budgetMax: maxPriceUsd, colors: color ? [color] : [], department }),
  }));
  ctx.session.lastShownProductIds = results.map((r) => r.productId);
  return {
    checkedAt: new Date().toISOString(),
    totalMatches: pool.length,
    appliedFilters: { query, department, category, color, size, minPriceUsd, maxPriceUsd, inStockOnly, sort },
    results,
    hint: results.length === 0 ? "No match. Try broader filters (drop color/size/budget) before telling the customer nothing exists." : undefined,
  };
}

export function toolListCategories(_args, ctx) {
  const byCat = new Map();
  for (const p of catalogOf(ctx.state)) {
    const k = `${p.department || "other"}::${p.category}`;
    byCat.set(k, (byCat.get(k) || 0) + 1);
  }
  const rows = [...byCat.entries()].map(([k, count]) => {
    const [department, category] = k.split("::");
    return { department, category, productCount: count };
  });
  return { categories: rows.sort((a, b) => a.department.localeCompare(b.department) || a.category.localeCompare(b.category)) };
}

export function variantMatrix(p) {
  const v = variantSpec(p);
  const colors = v.colors.length ? v.colors : [""];
  const sizes = v.sizes.length ? v.sizes : [""];
  const rows = [];
  for (const color of colors) {
    for (const size of sizes) {
      const inv = resolveAuthoritativeVariantInventory(p, size, color, p.stock ?? 20);
      rows.push({ color: color || null, size: size || null, stock: Number(inv.stock), inStock: Number(inv.stock) > 0 });
    }
  }
  return rows.slice(0, 120);
}

function reviewSummary(state, productId) {
  const list = Array.isArray(state?.reviews?.[String(productId)]) ? state.reviews[String(productId)] : [];
  if (list.length === 0) {
    return { reviewCount: 0, note: "No customer reviews are recorded for this product. Do not claim reviews or ratings." };
  }
  const rated = list.filter((r) => Number.isFinite(Number(r.rating)));
  const avg = rated.length ? rated.reduce((s, r) => s + Number(r.rating), 0) / rated.length : null;
  return {
    reviewCount: list.length,
    averageRating: avg === null ? null : Number(avg.toFixed(2)),
    recentComments: list.slice(0, 2).map((r) => maskPii(String(r.comment || r.text || "")).slice(0, 160)),
  };
}

export function toolGetProductDetails({ productId, size = "", color = "" }, ctx) {
  const p = findProduct(ctx.state, productId);
  if (!p) return { found: false, error: `No active product with id/sku "${productId}".` };
  ctx.session.selectedProductId = String(p.id);
  const inv = resolveAuthoritativeVariantInventory(p, size, color, p.stock ?? 20);
  return {
    found: true,
    checkedAt: new Date().toISOString(),
    product: {
      ...compactProduct(p),
      description: String(p.description || "").slice(0, 500),
      tags: (p.tags || []).slice(0, 8),
      warranty: p.warrantyInfo || "30-Day Returns & Manufacturer Warranty",
      careInstructions: p.careInstructions || null,
      returnEligible: p.returnEligible !== false,
      returnNote: p.returnEligible === false ? "Final sale — not returnable." : "Eligible under the 30-day return policy (see policy).",
      sku: p.sku || `UMMO-${p.id}`,
      discountEndsAt: p.isDiscountActive ? p.discountEndTime || null : null,
      expiredDiscountIgnored: Boolean(p.isTimerExpired),
    },
    requestedVariant: size || color ? { size: size || null, color: color || null, stock: Number(inv.stock), inStock: Number(inv.stock) > 0 } : null,
    reviews: reviewSummary(ctx.state, p.id),
  };
}

export function toolGetProductVariants({ productId }, ctx) {
  const p = findProduct(ctx.state, productId);
  if (!p) return { found: false, error: `No active product "${productId}".` };
  ctx.session.selectedProductId = String(p.id);
  const v = variantSpec(p);
  return {
    found: true,
    productId: String(p.id),
    title: p.title,
    colors: v.colors,
    sizes: v.sizes,
    variantSource: v.source,
    sourceNote:
      v.source === "STORE_CATEGORY_DEFAULTS"
        ? "These options come from the store's category defaults, not a product-specific photo set. Do not claim a color matches the product name or photos."
        : "Options defined by the merchant for this product.",
    availability: variantMatrix(p),
  };
}

export function toolGetVariantAvailability({ productId, size = "", color = "" }, ctx) {
  const p = findProduct(ctx.state, productId);
  if (!p) return { found: false, error: `No active product "${productId}".` };
  const v = variantSpec(p);
  if (color && !productHasColor(p, color)) {
    return { found: true, available: false, reason: `Color "${color}" is not offered. Offered: ${v.colors.join(", ") || "n/a"}.` };
  }
  if (size && !productHasSize(p, size)) {
    return { found: true, available: false, reason: `Size "${size}" is not offered. Offered: ${v.sizes.join(", ") || "n/a"}.` };
  }
  const inv = resolveAuthoritativeVariantInventory(p, size, color, p.stock ?? 20);
  return {
    found: true,
    checkedAt: new Date().toISOString(),
    productId: String(p.id),
    size: size || null,
    color: color || null,
    stock: Number(inv.stock),
    available: Number(inv.stock) > 0,
    canJoinRestockList: Number(inv.stock) <= 0,
  };
}

export function toolCompareProducts({ productIds = [] }, ctx) {
  const items = [];
  for (const id of productIds.slice(0, 3)) {
    const p = findProduct(ctx.state, id);
    if (p) items.push(p);
  }
  if (items.length < 2) return { error: "Need at least two valid active products to compare." };
  const compact = items.map((p) => ({
    ...compactProduct(p),
    warranty: p.warrantyInfo || "30-Day Returns & Manufacturer Warranty",
    returnEligible: p.returnEligible !== false,
    reviews: reviewSummary(ctx.state, p.id),
  }));
  const prices = compact.map((c) => c.priceUsd);
  const colorSets = compact.map((c) => new Set(c.colors.map((x) => x.toLowerCase())));
  const sharedColors = [...colorSets[0]].filter((c) => colorSets.every((s) => s.has(c)));
  ctx.session.lastShownProductIds = compact.map((c) => c.productId);
  return {
    checkedAt: new Date().toISOString(),
    products: compact,
    differences: {
      cheapestProductId: compact[prices.indexOf(Math.min(...prices))].productId,
      priceSpreadUsd: Number((Math.max(...prices) - Math.min(...prices)).toFixed(2)),
      sharedColors,
      sameCategory: new Set(compact.map((c) => c.category)).size === 1,
      note: "Only compare facts present above. Subjective claims (comfort, quality) must not be asserted as fact.",
    },
  };
}

export function toolRecommendProducts(args, ctx) {
  const {
    mode = "needs",
    basedOnProductId = "",
    department = "",
    category = "",
    colors = [],
    budgetMaxUsd = null,
    keywords = "",
    limit = 4,
  } = args;
  const lim = Math.min(8, Math.max(1, Number(limit) || 4));
  const all = catalogOf(ctx.state).filter((p) => Number(p.stock ?? 20) > 0);
  const base = basedOnProductId ? findProduct(ctx.state, basedOnProductId) : null;
  let pool = all;
  let relation = "matches stated needs";

  if (mode === "cheaper_alternative") {
    if (!base) return { error: "basedOnProductId is required for cheaper_alternative." };
    pool = all.filter(
      (p) =>
        String(p.id) !== String(base.id) &&
        p.category === base.category &&
        p.effectivePrice < base.effectivePrice
    );
    pool.sort((a, b) => b.effectivePrice - a.effectivePrice); // closest-below first
    relation = `same category as "${base.title}" but cheaper`;
  } else if (mode === "similar") {
    if (!base) return { error: "basedOnProductId is required for similar." };
    pool = all.filter(
      (p) =>
        String(p.id) !== String(base.id) &&
        p.category === base.category &&
        p.effectivePrice >= base.effectivePrice * 0.6 &&
        p.effectivePrice <= base.effectivePrice * 1.4
    );
    relation = `similar category/price to "${base.title}"`;
  } else if (mode === "complementary") {
    if (!base) return { error: "basedOnProductId is required for complementary." };
    const cats = COMPLEMENT_MAP[base.category] || [];
    pool = all.filter(
      (p) =>
        String(p.id) !== String(base.id) &&
        p.department === base.department &&
        p.category !== base.category &&
        (cats.length === 0 || cats.includes(p.category))
    );
    relation = `different category in the same department as "${base.title}" (styling suggestion, not a fact about fit)`;
  } else {
    const tokens = tokenizeWithSynonyms(keywords).filter((t) => !STOPWORDS.has(t));
    const deptOrCatFiltered = all.filter((p) => {
      if (department && String(p.department || "").toLowerCase() !== String(department).toLowerCase()) return false;
      if (category && !matchesCategoryFilter(p.category, category)) return false;
      return true;
    });
    const tokenFiltered = tokens.length
      ? deptOrCatFiltered.filter((p) => scoreTokens(p, tokens) > 0)
      : deptOrCatFiltered;
    pool =
      tokenFiltered.length > 0 || (!category && !department)
        ? tokenFiltered
        : deptOrCatFiltered;
  }

  if (budgetMaxUsd !== null && budgetMaxUsd !== undefined) {
    pool = pool.filter((p) => p.effectivePrice <= Number(budgetMaxUsd));
  }
  const colorList = (Array.isArray(colors) ? colors : [colors]).filter(Boolean);
  if (colorList.length) {
    const withColor = pool.filter((p) => colorList.some((c) => productHasColor(p, c)));
    if (withColor.length) pool = withColor;
  }
  if (mode === "needs" || mode === "gift") {
    pool.sort((a, b) => {
      const ca = colorList.reduce((acc, c) => acc + colorTitleAffinity(a, c), 0);
      const cb = colorList.reduce((acc, c) => acc + colorTitleAffinity(b, c), 0);
      if (cb !== ca) return cb - ca;
      const ra = matchReasonsFor(a, { budgetMax: budgetMaxUsd, colors: colorList, department }).length;
      const rb = matchReasonsFor(b, { budgetMax: budgetMaxUsd, colors: colorList, department }).length;
      return rb - ra || b.effectivePrice - a.effectivePrice;
    });
  }
  const results = pool.slice(0, lim).map((p) => ({
    ...compactProduct(p),
    matchReasons: matchReasonsFor(p, { budgetMax: budgetMaxUsd, colors: colorList, department }),
  }));
  ctx.session.lastShownProductIds = results.map((r) => r.productId);
  return {
    checkedAt: new Date().toISOString(),
    mode,
    relation,
    results,
    rankingPolicy:
      "Ranked by customer constraints, verified availability and price fit. Never ranked by merchant margin. Only cite matchReasons as facts.",
  };
}

export function toolGetActivePromotions({ productId = "", category = "" }, ctx) {
  const res = aiToolGetActiveOffers({ productId, category, limit: 6 }, ctx.state);
  return {
    checkedAt: res.checkedAt,
    totalActiveOffers: res.totalActiveOffers ?? (res.offers || []).length,
    productHasActiveOffer: res.hasActiveOffer,
    previousOfferExpired: res.wasExpiredOffer,
    offers: (res.offers || []).map((o) => ({
      productId: o.productId,
      title: o.title,
      priceUsd: o.effectivePrice,
      regularPriceUsd: o.regularPrice,
      discountPercent: o.activeDiscountPercentage,
    })),
  };
}

export function toolGetShippingOptions(_args, ctx) {
  const rules = { ...DEFAULT_CART_RULES, ...(ctx.state?.storeConfig?.cartRules || {}) };
  return {
    currency: "USD",
    options: [
      { method: "flat", label: "Standard delivery", priceUsd: SHIPPING_RATES.flat, estimate: "2–4 business days (per published policy)" },
      { method: "express", label: "Express delivery", priceUsd: SHIPPING_RATES.express, estimate: "1–2 business days (per published policy)" },
      { method: "pickup", label: "Store pickup", priceUsd: SHIPPING_RATES.pickup, estimate: "per store policy" },
    ],
    freeShipping: {
      enabled: Boolean(rules.freeShippingEnabled),
      thresholdUsd: Number(rules.freeShippingThreshold || 0),
      note: "Applied automatically at checkout by the server when the eligible subtotal reaches the threshold.",
    },
  };
}

export function toolGetPolicyInformation({ topic = "", locale = "en" }, ctx) {
  const res = aiToolGetPublicPolicy({ topic, locale }, ctx.state);
  return {
    checkedAt: res.checkedAt,
    found: res.found,
    policies: (res.citations || []).map((c) => ({
      docId: c.docId,
      title: c.title,
      version: c.version,
      excerpt: String(c.excerpt || "").slice(0, 700),
      url: c.canonicalUrl,
    })),
    note: res.found ? undefined : "No published policy matched. Do not invent policy; offer a human handoff.",
  };
}
