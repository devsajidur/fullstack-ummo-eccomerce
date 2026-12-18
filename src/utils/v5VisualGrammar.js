/**
 * UMMO V5 — Visual Architecture Helpers
 *
 * Provides deterministic object-stage pastel backdrops, authentic micro-tags,
 * and genuine UMMO transparent WebP studio cutouts extracted from the V5
 * creative studio (falling back seamlessly to verified Cloudinary / custom
 * admin photographs for all 194+ catalog SKUs).
 *
 * Strictly zero invented ratings, zero fake authenticity claims, and zero
 * fabricated prices or stock figures.
 */

const V5_CUTOUT_PRODUCT_IDS = new Set([
  "7",
  "8",
  "9",
  "11",
  "12",
  "34",
  "83",
  "85",
  "88",
  "90",
  "91",
  "94",
  "98",
  "101",
  "173",
  "174",
  "177",
  "181",
]);

const V5_PASTEL_PALETTE = [
  "#c6e8c8", // sage mint
  "#cde2e5", // glacier cyan
  "#dcd9eb", // lavender mist
  "#e9d2d7", // blush rose
  "#d8e5e9", // cool sky
  "#e5d7c8", // warm sand
  "#d9e7e3", // seafoam
  "#e2e6d8", // olive chalk
  "#e7dce6", // orchid mist
  "#f1e3d5", // apricot cream
  "#d5e3d8", // botanical mist
  "#eee0d9", // terracotta blush
];

/**
 * Returns the transparent WebP studio cutout path (`/images/v5/p{id}.webp`) when
 * one exists for a standard catalog SKU and the admin has not uploaded a custom
 * replacement photo. Otherwise returns `null` so the standard verified image resolves.
 */
export function getV5StudioCutout(item, resolvedId) {
  const idStr = String(resolvedId ?? item?.id ?? "").trim();
  if (!idStr || !V5_CUTOUT_PRODUCT_IDS.has(idStr)) {
    return null;
  }
  const rawThumb = String(item?.thumbnail || item?.image || "").trim();
  // If admin uploaded a brand-new custom image outside the default product_{id} seed, honor the custom upload
  if (
    rawThumb &&
    !rawThumb.includes(`ummo_products/product_${idStr}`) &&
    !rawThumb.startsWith("/images/v5/") &&
    item?.isCustomEditedImage === true
  ) {
    return null;
  }
  return `/images/v5/p${idStr}.webp`;
}

/**
 * Deterministically assigns a V5 pastel object backdrop based on category & SKU ID
 * so catalogue grids have curated visual rhythm without uniform beige monotony.
 */
export function getV5ObjectBackdrop(item, resolvedId = "") {
  const cat = String(item?.category || item?.department || "").toLowerCase();
  const numId = Math.abs(Number(resolvedId || item?.id || 0)) || 0;

  if (cat.includes("shoe") || cat.includes("sneaker")) {
    const sneakerTones = ["#c6e8c8", "#d8e5e9", "#f1e3d5"];
    return sneakerTones[numId % sneakerTones.length];
  }
  if (cat.includes("bag") || cat.includes("leather")) {
    const bagTones = ["#cde2e5", "#e5d7c8"];
    return bagTones[numId % bagTones.length];
  }
  if (cat.includes("watch")) {
    const watchTones = ["#dcd9eb", "#e2e6d8"];
    return watchTones[numId % watchTones.length];
  }
  if (cat.includes("dress") || cat.includes("women") || cat.includes("top")) {
    const fashionTones = ["#e9d2d7", "#e7dce6", "#eee0d9"];
    return fashionTones[numId % fashionTones.length];
  }
  if (
    cat.includes("laptop") ||
    cat.includes("smartphone") ||
    cat.includes("mobile") ||
    cat.includes("tablet")
  ) {
    return "#d9e7e3";
  }
  if (cat.includes("fragrance") || cat.includes("beauty") || cat.includes("skin")) {
    return "#d5e3d8";
  }
  if (cat.includes("shirt") || cat.includes("men")) {
    return "#eee0d9";
  }
  return V5_PASTEL_PALETTE[numId % V5_PASTEL_PALETTE.length];
}

/**
 * Produces an honest, real-data micro tag for V5 product tiles.
 */
export function getV5EditorialTag(item, discountState, isOutOfStock = false) {
  if (isOutOfStock) return "SOLD OUT";
  if (
    discountState?.isDiscountActive &&
    Number(discountState?.discountPercentage) > 0
  ) {
    return `-${Math.round(Number(discountState.discountPercentage))}% OFF`;
  }
  if (item?.isCustomNew) return "NEW DROP";

  const cat = String(item?.category || "").toLowerCase();
  if (cat.includes("shoe")) return "THE DROP";
  if (cat.includes("bag")) return "THE OBJECT";
  if (cat.includes("watch") || cat.includes("jewel")) return "ICONS";
  if (cat.includes("dress") || cat.includes("women")) return "NEW SEASON";
  if (cat.includes("shirt") || cat.includes("men")) return "WARDROBE";
  if (cat.includes("fragrance") || cat.includes("beauty")) return "ESSENTIALS";
  if (
    cat.includes("laptop") ||
    cat.includes("smartphone") ||
    cat.includes("mobile") ||
    cat.includes("tablet")
  ) {
    return "TECH OBJECT";
  }
  return "SELECTED";
}
