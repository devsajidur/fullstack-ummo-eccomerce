/**
 * Gate 32 — Typo-Tolerant, Banglish/Bangla Synonym Search & Side-by-Side Product Compare Engine
 */

const BANGLISH_MAP = {
  jama: ["shirt", "dress", "top", "mens-shirts", "womens-dresses"],
  panjabi: ["shirt", "mens-shirts"],
  saree: ["dress", "womens-dresses"],
  juta: ["shoe", "shoes", "mens-shoes", "womens-shoes", "sneaker"],
  bag: ["womens-bags", "handbag", "tote"],
  ghori: ["watch", "watches", "mens-watches", "womens-watches"],
  choshma: ["sunglasses", "eyewear"],
  perfume: ["fragrances", "scent", "eau"],
  attar: ["fragrances", "perfume"],
  mobile: ["smartphones", "phone"],
  laptop: ["laptops"],
  meye: ["women", "womens"],
  chele: ["men", "mens"],
  baccha: ["kids"],
  "জুতা": ["shoes", "mens-shoes", "womens-shoes"],
  "ব্যাগ": ["womens-bags", "bag"],
  "ঘড়ি": ["watches", "mens-watches", "womens-watches"],
  "পারফিউম": ["fragrances", "perfume"],
  "জামা": ["shirt", "dress", "mens-shirts", "womens-dresses"],
  "ড্রেস": ["dress", "womens-dresses"],
  "মোবাইল": ["smartphones"],
};

function isTypoClose(wordA = "", wordB = "") {
  if (wordA === wordB) return true;
  if (wordA.length < 4 || wordB.length < 4 || Math.abs(wordA.length - wordB.length) > 1) {
    return false;
  }
  let i = 0;
  let j = 0;
  let diffs = 0;
  while (i < wordA.length && j < wordB.length) {
    if (wordA[i] === wordB[j]) {
      i += 1;
      j += 1;
    } else {
      diffs += 1;
      if (diffs > 1) return false;
      if (wordA.length > wordB.length) i += 1;
      else if (wordB.length > wordA.length) j += 1;
      else {
        i += 1;
        j += 1;
      }
    }
  }
  if (i < wordA.length || j < wordB.length) diffs += 1;
  return diffs <= 1;
}

export function searchCatalogWithTypoAndSynonyms(products = [], rawQuery = "", selectedCat = "") {
  const q = String(rawQuery || "").toLowerCase().trim();
  const tokens = q.split(/\s+/).filter(Boolean);
  const expanded = new Set(tokens);
  for (const t of tokens) {
    if (BANGLISH_MAP[t]) {
      BANGLISH_MAP[t].forEach((syn) => expanded.add(syn));
    }
  }
  const searchTerms = Array.from(expanded);

  const scored = [];
  for (const item of products) {
    if (selectedCat && item.category !== selectedCat) continue;
    if (searchTerms.length === 0) {
      if (selectedCat) scored.push({ item, score: 1 });
      continue;
    }

    const title = String(item.title || "").toLowerCase();
    const titleBn = String(item.titleBn || "").toLowerCase();
    const cat = String(item.category || "").toLowerCase();
    const brand = String(item.brand || "").toLowerCase();
    const sku = String(item.sku || "").toLowerCase();
    const desc = String(item.description || "").toLowerCase();
    const words = `${title} ${brand} ${cat}`
      .split(/[^a-z0-9\u0980-\u09FF-]+/)
      .filter(Boolean);

    let score = 0;
    for (const term of searchTerms) {
      if (title.includes(term) || titleBn.includes(term)) score += 6;
      else if (sku.includes(term)) score += 6;
      else if (cat.includes(term) || brand.includes(term)) score += 4;
      else if (desc.includes(term)) score += 2;
      else if (words.some((w) => isTypoClose(w, term))) score += 2.5;
    }

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.item);
}

// Lightweight reactive Product Compare Store (persisted in sessionStorage, max 4 products)
const COMPARE_KEY = "ummo_v3_compare_products";
const compareListeners = new Set();

export function getComparedProducts() {
  try {
    if (typeof sessionStorage === "undefined") return [];
    const raw = sessionStorage.getItem(COMPARE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveComparedProducts(list) {
  try {
    if (typeof sessionStorage !== "undefined") {
      sessionStorage.setItem(COMPARE_KEY, JSON.stringify(list));
    }
  } catch {
    // ignore storage quota errors
  }
  compareListeners.forEach((fn) => {
    try {
      fn(list);
    } catch {
      // ignore listener errors
    }
  });
}

export function toggleProductInCompare(product) {
  if (!product?.id) return { list: getComparedProducts(), added: false };
  const current = getComparedProducts();
  const exists = current.some((p) => String(p.id) === String(product.id));
  if (exists) {
    const next = current.filter((p) => String(p.id) !== String(product.id));
    saveComparedProducts(next);
    return { list: next, added: false };
  }
  const compact = {
    id: product.id,
    title: product.title,
    brand: product.brand || "UOMO",
    category: product.category || "",
    price: Number(product.price || 0),
    discountPercentage: Number(product.discountPercentage || 0),
    stock: Number(product.stock ?? 20),
    rating: Number(product.rating || 4.5),
    warrantyInfo: product.warrantyInfo || "30-Day Standard Return Policy",
    thumbnail: product.thumbnail || product.image || "",
    sizes: product.sizes || [],
    colors: product.colors || [],
  };
  const next = [...current.slice(-3), compact];
  saveComparedProducts(next);
  return { list: next, added: true };
}

export function clearComparedProducts() {
  saveComparedProducts([]);
}

export function subscribeCompareChanges(listener) {
  compareListeners.add(listener);
  return () => compareListeners.delete(listener);
}

/**
 * Gate 25 — Builds a permanent, canonical, privacy-safe share URL for a product.
 * Strips any auth tokens, cart data, or PII query parameters.
 */
export function buildSafeProductShareUrl(productId, selectedSize = "", selectedColor = "") {
  const origin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "https://fullstack-ummo-eccomerce.vercel.app";
  const safeId = encodeURIComponent(String(productId || "").trim());
  const params = new URLSearchParams();
  if (selectedSize && String(selectedSize).length <= 24) {
    params.set("size", String(selectedSize).trim());
  }
  if (selectedColor && String(selectedColor).length <= 24) {
    params.set("color", String(selectedColor).trim());
  }
  const qs = params.toString();
  return `${origin}/shop/${safeId}${qs ? `?${qs}` : ""}`;
}
