import crypto from "node:crypto";
import { INITIAL_CATALOG_SEED } from "../../src/services/catalogSeed.js";
import { classifyProductTaxonomy, getAllDepartments } from "../../src/utils/categoryTaxonomy.js";
import { normalizeColorList, normalizeSizeList } from "../../src/utils/productVariants.js";
import { CLOUDINARY_CLOUD_NAME } from "../db.js";
import { asSafeId } from "../security.js";
import {
  buildCanonicalVariantId,
  buildCanonicalVariantKey,
  COMMERCE_EVENT_TYPES,
  CURRENCY_POLICY,
  generateCanonicalSlug,
  publishCommerceEvent,
  recomputeParentStockFromVariants,
  recordAuditLog,
  V3_COLLECTIONS,
  V3_SCHEMA_VERSION,
} from "./v3DomainModel.js";

export const BULK_SCHEMA_ID = "UMMO_BULK_CATALOG_V3.0";
export const MAX_CSV_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_BULK_ROWS = 2000;
export const DEFAULT_CHUNK_SIZE = 50;
export const MAX_CHUNK_SIZE = 100;

export const BULK_JOB_STATES = Object.freeze({
  DRAFT: "DRAFT",
  VALIDATING: "VALIDATING",
  READY: "READY",
  RUNNING: "RUNNING",
  PARTIAL: "PARTIAL",
  FAILED: "FAILED",
  COMPLETED: "COMPLETED",
  CANCELED: "CANCELED",
  ROLLED_BACK: "ROLLED_BACK",
});

export const BULK_TEMPLATE_COLUMNS = [
  { key: "operation", required: false, enum: ["CREATE", "UPDATE", "ARCHIVE"], example: "CREATE" },
  { key: "productId", required: false, example: "BULK-1001" },
  { key: "sku", required: true, example: "UMMO-JKT-1001" },
  { key: "barcode", required: false, example: "8901234567890" },
  { key: "title", required: true, example: "Heritage Wool Overcoat" },
  { key: "titleBn", required: false, example: "হেরিটেজ উল ওভারকোট" },
  { key: "description", required: true, example: "Tailored winter wool blend overcoat with satin lining." },
  { key: "descriptionBn", required: false, example: "শীতের জন্য প্রিমিয়াম উল ব্লেন্ড ওভারকোট।" },
  { key: "brand", required: false, example: "UOMO Atelier" },
  { key: "department", required: false, example: "men" },
  { key: "category", required: true, example: "mens-shirts" },
  { key: "subcategory", required: false, example: "Outerwear" },
  { key: "tags", required: false, example: "winter|wool|coat" },
  { key: "attributes", required: false, example: "fit:Regular|season:Winter" },
  { key: "specifications", required: false, example: "Fabric:80% Wool 20% Nylon|Lining:Satin" },
  { key: "sizeChart", required: false, example: "M:Chest 40in|L:Chest 42in" },
  { key: "variantSku", required: false, example: "UMMO-JKT-1001-BLK-L" },
  { key: "color", required: false, example: "Black" },
  { key: "colorHex", required: false, example: "#1F2937" },
  { key: "size", required: false, example: "L" },
  { key: "material", required: false, example: "Wool Blend" },
  { key: "basePrice", required: true, example: "149.00" },
  { key: "compareAtPrice", required: false, example: "189.00" },
  { key: "currency", required: false, enum: ["USD"], example: "USD" },
  { key: "taxClass", required: false, example: "STANDARD" },
  { key: "discountPercentage", required: false, example: "15" },
  { key: "discountStartTime", required: false, example: "" },
  { key: "discountEndTime", required: false, example: "" },
  { key: "stock", required: true, example: "18" },
  { key: "lowStockThreshold", required: false, example: "5" },
  { key: "dimensionsCm", required: false, example: "60x45x8" },
  { key: "weightGrams", required: false, example: "950" },
  { key: "shippingClass", required: false, example: "STANDARD" },
  { key: "status", required: false, enum: ["ACTIVE", "DRAFT", "ARCHIVED"], example: "ACTIVE" },
  { key: "featured", required: false, enum: ["true", "false"], example: "false" },
  { key: "imageUrls", required: false, example: "https://res.cloudinary.com/wxjt7d8q/image/upload/f_auto,q_auto,w_800/ummo_products/product_12" },
  { key: "imageFilenames", required: false, example: "UMMO-JKT-1001-main.jpg|UMMO-JKT-1001-02.jpg" },
  { key: "videoUrl", required: false, example: "" },
  { key: "imageAlt", required: false, example: "Front view of Heritage Wool Overcoat in Black" },
  { key: "seoSlug", required: false, example: "heritage-wool-overcoat" },
  { key: "seoTitle", required: false, example: "Heritage Wool Overcoat | UOMO" },
  { key: "seoDescription", required: false, example: "Shop the UOMO Heritage Wool Overcoat with 30-day returns." },
  { key: "warrantyFlag", required: false, example: "1-Year Craftsmanship Warranty" },
  { key: "returnEligible", required: false, enum: ["true", "false"], example: "true" },
];

const HEADER_SYNONYMS = {
  op: "operation",
  action: "operation",
  id: "productId",
  product_id: "productId",
  product_sku: "sku",
  ean: "barcode",
  upc: "barcode",
  name: "title",
  product_name: "title",
  name_bn: "titleBn",
  title_bn: "titleBn",
  desc: "description",
  description_bn: "descriptionBn",
  dept: "department",
  sub_category: "subcategory",
  variant_sku: "variantSku",
  price: "basePrice",
  base_price: "basePrice",
  compare_at_price: "compareAtPrice",
  regular_price: "compareAtPrice",
  qty: "stock",
  quantity: "stock",
  inventory: "stock",
  low_stock_threshold: "lowStockThreshold",
  images: "imageUrls",
  image_urls: "imageUrls",
  image_files: "imageFilenames",
  alt_text: "imageAlt",
  slug: "seoSlug",
  warranty: "warrantyFlag",
  returnable: "returnEligible",
};

/**
 * RFC-4180 compliant CSV parser supporting quoted commas, escaped quotes, and UTF-8 Bangla text.
 */
export function parseCsvRecords(csvText = "") {
  const clean = String(csvText || "").replace(/^\uFEFF/, "");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(field.trim());
      if (row.some((cell) => cell !== "")) rows.push(row);
      row = [];
      field = "";
      i += 1;
    } else if (ch === "\n" || ch === "\r") {
      row.push(field.trim());
      if (row.some((cell) => cell !== "")) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell !== "")) {
    rows.push(row);
  }

  if (rows.length === 0) return { headers: [], records: [] };
  const rawHeaders = rows[0];
  const records = rows.slice(1).map((cells, idx) => {
    const obj = { __rowNumber: idx + 2 };
    rawHeaders.forEach((h, colIdx) => {
      obj[h] = cells[colIdx] ?? "";
    });
    return obj;
  });
  return { headers: rawHeaders, records };
}

function escapeCsvCell(val) {
  const s = String(val ?? "");
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function generateBulkCsvTemplate() {
  const headers = BULK_TEMPLATE_COLUMNS.map((c) => c.key);
  const example1 = BULK_TEMPLATE_COLUMNS.map((c) => c.example);
  const example2 = headers.map((k) => {
    const overrides = {
      operation: "CREATE",
      productId: "BULK-1001",
      sku: "UMMO-JKT-1001",
      variantSku: "UMMO-JKT-1001-NVY-M",
      color: "Navy",
      colorHex: "#1B365D",
      size: "M",
      stock: "12",
      imageFilenames: "UMMO-JKT-1001-NVY-main.jpg",
    };
    return overrides[k] ?? BULK_TEMPLATE_COLUMNS.find((c) => c.key === k)?.example ?? "";
  });
  return [
    headers.map(escapeCsvCell).join(","),
    example1.map(escapeCsvCell).join(","),
    example2.map(escapeCsvCell).join(","),
  ].join("\n");
}

/**
 * SSRF & Unsafe Media URL Validator (Gate 24 & Gate 33)
 * Rejects private/loopback/link-local hosts, non-HTTPS protocols, and SVG/script payloads.
 */
export function validateSafeRemoteMediaUrl(rawUrl) {
  const str = String(rawUrl || "").trim();
  if (!str) return { valid: false, reason: "EMPTY_URL" };
  let parsed;
  try {
    parsed = new URL(str);
  } catch {
    return { valid: false, reason: "MALFORMED_URL" };
  }

  if (parsed.protocol !== "https:") {
    return { valid: false, reason: "HTTPS_REQUIRED" };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost") ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    return { valid: false, reason: "SSRF_PRIVATE_HOST_BLOCKED" };
  }

  const lowerPath = parsed.pathname.toLowerCase();
  if (/\.(svg|svgz|html|htm|js|mjs|php|exe|sh|bat|cmd)(\?|$)/i.test(lowerPath)) {
    return { valid: false, reason: "UNSAFE_MEDIA_EXTENSION_BLOCKED" };
  }

  return { valid: true, normalizedUrl: parsed.toString() };
}

/**
 * Validates uploaded image magic bytes / base64 header or asset metadata when supplied in a ZIP/asset manifest.
 */
export function validateAssetManifestEntry(entry = {}) {
  const filename = String(entry.filename || "").trim();
  const mimeType = String(entry.mimeType || "").toLowerCase().trim();
  const bytes = Number(entry.bytes || 0);
  const magicHex = String(entry.magicHex || "").toLowerCase().replace(/\s+/g, "");

  if (!filename || /\.(svg|html|js|exe|php)$/i.test(filename)) {
    return { valid: false, error: `Disallowed asset filename: ${filename || "empty"}` };
  }
  const allowedMimes = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/avif", "image/gif"]);
  if (mimeType && !allowedMimes.has(mimeType)) {
    return { valid: false, error: `Unsupported MIME type (${mimeType}) for ${filename}` };
  }
  if (bytes > 5 * 1024 * 1024) {
    return { valid: false, error: `Image ${filename} exceeds 5MB limit` };
  }
  if (magicHex) {
    const isJpeg = magicHex.startsWith("ffd8ff");
    const isPng = magicHex.startsWith("89504e47");
    const isGif = magicHex.startsWith("47494638");
    const isRiffWebp = magicHex.startsWith("52494646");
    if (!isJpeg && !isPng && !isGif && !isRiffWebp) {
      return { valid: false, error: `Magic-byte signature mismatch on ${filename}` };
    }
  }
  if (entry.url) {
    const urlCheck = validateSafeRemoteMediaUrl(entry.url);
    if (!urlCheck.valid) {
      return { valid: false, error: `Asset URL rejected (${urlCheck.reason}) for ${filename}` };
    }
  }
  return { valid: true };
}

function mapIncomingRow(rawRow, customColumnMapping = {}) {
  const mapped = { __rowNumber: rawRow.__rowNumber || 0 };
  const knownKeys = new Map(BULK_TEMPLATE_COLUMNS.map((c) => [c.key.toLowerCase(), c.key]));

  for (const [rawCol, val] of Object.entries(rawRow)) {
    if (rawCol === "__rowNumber") continue;
    const explicitTarget = customColumnMapping?.[rawCol];
    if (explicitTarget && knownKeys.has(String(explicitTarget).toLowerCase())) {
      mapped[knownKeys.get(String(explicitTarget).toLowerCase())] = val;
      continue;
    }
    const cleanKey = String(rawCol || "")
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_");
    const direct = knownKeys.get(cleanKey.replace(/_/g, ""));
    if (direct) {
      mapped[direct] = val;
      continue;
    }
    if (knownKeys.has(cleanKey)) {
      mapped[knownKeys.get(cleanKey)] = val;
      continue;
    }
    const syn = HEADER_SYNONYMS[cleanKey];
    if (syn) {
      mapped[syn] = val;
    }
  }
  return mapped;
}

function parseKeyValPipe(str = "") {
  const out = {};
  const parts = String(str || "")
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean);
  for (const part of parts) {
    const idx = part.indexOf(":");
    if (idx === -1) {
      out[part] = "Yes";
    } else {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k) out[k] = v;
    }
  }
  return out;
}

/**
 * Gate 24 Preview & Validation Pipeline
 * Evaluates all rows without mutating `store_config` or `products`.
 */
export async function createBulkImportPreviewJob({
  csvText = "",
  rows = null,
  columnMapping = {},
  assetManifest = [],
  updatePolicy = "PRESERVE_NON_EMPTY",
  state,
  db,
  caller,
}) {
  if (csvText && Buffer.byteLength(String(csvText), "utf8") > MAX_CSV_BYTES) {
    const err = new Error(`CSV file exceeds maximum size of ${MAX_CSV_BYTES / (1024 * 1024)}MB.`);
    err.statusCode = 413;
    throw err;
  }

  const parsed = Array.isArray(rows)
    ? {
        headers: Object.keys(rows[0] || {}),
        records: rows.map((r, idx) => ({ __rowNumber: idx + 2, ...r })),
      }
    : parseCsvRecords(csvText);

  if (parsed.records.length === 0) {
    const err = new Error("Import payload contains zero data rows.");
    err.statusCode = 400;
    throw err;
  }
  if (parsed.records.length > MAX_BULK_ROWS) {
    const err = new Error(`Row count (${parsed.records.length}) exceeds limit of ${MAX_BULK_ROWS} rows per batch.`);
    err.statusCode = 400;
    throw err;
  }

  // Validate optional ZIP/image asset manifest
  const assetUrlByFilename = new Map();
  const assetErrors = [];
  if (Array.isArray(assetManifest)) {
    for (const entry of assetManifest) {
      const check = validateAssetManifestEntry(entry);
      if (!check.valid) {
        assetErrors.push(check.error);
      } else if (entry.filename) {
        const resolvedUrl =
          entry.url ||
          `https://res.cloudinary.com/${CLOUDINARY_CLOUD_NAME}/image/upload/f_auto,q_auto,w_800/ummo_products/${encodeURIComponent(
            entry.filename.replace(/\.[^.]+$/, "")
          )}`;
        assetUrlByFilename.set(entry.filename.toLowerCase(), resolvedUrl);
      }
    }
  }

  const existingCustom = Array.isArray(state?.storeConfig?.customProducts)
    ? state.storeConfig.customProducts
    : [];
  const existingById = new Map();
  const existingBySku = new Map();

  for (const seed of INITIAL_CATALOG_SEED) {
    const pid = String(seed.id);
    const sku = String(seed.sku || `UMMO-${pid}`).toUpperCase();
    existingById.set(pid, seed);
    existingBySku.set(sku, seed);
  }
  for (const cp of existingCustom) {
    const pid = String(cp.id);
    const sku = String(cp.sku || `UMMO-${pid}`).toUpperCase();
    existingById.set(pid, cp);
    existingBySku.set(sku, cp);
  }

  const knownDepts = new Set(getAllDepartments().map((d) => d.slug));
  const seenVariantSkusInBatch = new Map();
  const seenPrimarySkuToProductKey = new Map();

  const validOperations = [];
  const rowErrors = [];
  const categoryReviewQueue = [];
  const duplicateSkuCollisions = [];

  for (const rawRow of parsed.records) {
    const row = mapIncomingRow(rawRow, columnMapping);
    const rowNum = row.__rowNumber;
    const errorsForRow = [];

    const op = String(row.operation || "CREATE").trim().toUpperCase();
    if (!["CREATE", "UPDATE", "ARCHIVE"].includes(op)) {
      errorsForRow.push(`Invalid operation "${op}". Allowed: CREATE, UPDATE, ARCHIVE.`);
    }

    const sku = String(row.sku || "").trim().toUpperCase();
    const explicitId = asSafeId(row.productId || "", 64);
    if (!sku && !explicitId) {
      errorsForRow.push("Missing required SKU (or productId for UPDATE/ARCHIVE).");
    }

    const existingMatch =
      (explicitId && existingById.get(explicitId)) ||
      (sku && existingBySku.get(sku)) ||
      null;

    const targetProductId = String(
      explicitId ||
        existingMatch?.id ||
        `BULK-${sku.replace(/[^A-Z0-9_-]/g, "").slice(0, 28) || rowNum}`
    );

    // Detect SKU collisions across different product IDs within the same batch
    if (sku) {
      const prevOwnerId = seenPrimarySkuToProductKey.get(sku);
      if (prevOwnerId && prevOwnerId !== targetProductId) {
        const msg = `Duplicate parent SKU "${sku}" collides between product "${prevOwnerId}" and "${targetProductId}" at row ${rowNum}.`;
        errorsForRow.push(msg);
        duplicateSkuCollisions.push({ rowNumber: rowNum, sku, conflictWith: prevOwnerId });
      } else if (op === "CREATE" && existingBySku.has(sku) && !prevOwnerId && String(existingBySku.get(sku).id) !== targetProductId) {
        const msg = `SKU "${sku}" already exists in catalog (Product #${existingBySku.get(sku).id}). Use operation=UPDATE to modify.`;
        errorsForRow.push(msg);
        duplicateSkuCollisions.push({ rowNumber: rowNum, sku, conflictWith: String(existingBySku.get(sku).id) });
      }
    }

    const variantSku = String(row.variantSku || "").trim().toUpperCase();
    if (variantSku) {
      if (seenVariantSkusInBatch.has(variantSku)) {
        const msg = `Duplicate variantSku "${variantSku}" already appeared at row ${seenVariantSkusInBatch.get(variantSku)}.`;
        errorsForRow.push(msg);
        duplicateSkuCollisions.push({
          rowNumber: rowNum,
          sku: variantSku,
          conflictWith: `row:${seenVariantSkusInBatch.get(variantSku)}`,
        });
      }
    }

    const currency = String(row.currency || CURRENCY_POLICY.authoritativeCurrency)
      .trim()
      .toUpperCase();
    if (currency !== CURRENCY_POLICY.authoritativeCurrency) {
      errorsForRow.push(
        `Unsupported currency "${currency}". Store authoritative currency is ${CURRENCY_POLICY.authoritativeCurrency}.`
      );
    }

    const barcode = String(row.barcode || "").trim();
    if (barcode && !/^[A-Za-z0-9-]{6,32}$/.test(barcode)) {
      errorsForRow.push(`Invalid barcode format "${barcode}" (expected 6-32 alphanumeric chars).`);
    }

    if (op !== "ARCHIVE") {
      const title = String(row.title || existingMatch?.title || "").trim();
      if (!title) errorsForRow.push("Missing required product title.");

      const rawPrice =
        row.basePrice !== undefined && row.basePrice !== ""
          ? Number(row.basePrice)
          : Number(existingMatch?.price ?? NaN);
      if (!Number.isFinite(rawPrice) || rawPrice <= 0 || rawPrice > 100000) {
        errorsForRow.push(`Invalid basePrice "${row.basePrice}". Must be between 0.01 and 100000.00.`);
      }

      if (row.compareAtPrice !== undefined && row.compareAtPrice !== "") {
        const cmp = Number(row.compareAtPrice);
        if (!Number.isFinite(cmp) || (Number.isFinite(rawPrice) && cmp < rawPrice)) {
          errorsForRow.push(
            `compareAtPrice (${row.compareAtPrice}) must be >= basePrice (${rawPrice}).`
          );
        }
      }

      const rawStock =
        row.stock !== undefined && row.stock !== ""
          ? Number(row.stock)
          : Number(existingMatch?.stock ?? 0);
      if (!Number.isInteger(rawStock) || rawStock < 0 || rawStock > 100000) {
        errorsForRow.push(`Invalid stock "${row.stock}". Must be a non-negative integer.`);
      }
    }

    // Resolve and validate images (explicit URLs + SKU filename matching)
    const resolvedImages = [];
    const rawUrls = String(row.imageUrls || "")
      .split(/[|;]/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const u of rawUrls) {
      const check = validateSafeRemoteMediaUrl(u);
      if (!check.valid) {
        errorsForRow.push(`Unsafe or invalid imageUrl "${u}" (${check.reason}).`);
      } else {
        resolvedImages.push(check.normalizedUrl);
      }
    }

    const rawFiles = String(row.imageFilenames || "")
      .split(/[|;]/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const fname of rawFiles) {
      if (/\.(svg|html|js|php|exe)$/i.test(fname)) {
        errorsForRow.push(`Unsafe image filename "${fname}".`);
      } else if (assetUrlByFilename.has(fname.toLowerCase())) {
        resolvedImages.push(assetUrlByFilename.get(fname.toLowerCase()));
      } else {
        resolvedImages.push(
          `https://res.cloudinary.com/${CLOUDINARY_CLOUD_NAME}/image/upload/f_auto,q_auto,w_800/ummo_products/${encodeURIComponent(
            fname.replace(/\.[^.]+$/, "")
          )}`
        );
      }
    }

    // Auto-associate SKU-named manifest files (e.g. SKU123-main.jpg, SKU123-02.jpg)
    if (sku && assetUrlByFilename.size > 0) {
      const lowerSku = sku.toLowerCase();
      for (const [fname, url] of assetUrlByFilename.entries()) {
        if (fname.startsWith(`${lowerSku}-`) && !resolvedImages.includes(url)) {
          resolvedImages.push(url);
        }
      }
    }

    if (row.videoUrl) {
      const vCheck = validateSafeRemoteMediaUrl(row.videoUrl);
      if (!vCheck.valid) {
        errorsForRow.push(`Unsafe videoUrl "${row.videoUrl}" (${vCheck.reason}).`);
      }
    }

    if (errorsForRow.length > 0) {
      rowErrors.push({
        rowNumber: rowNum,
        sku: sku || explicitId || `ROW-${rowNum}`,
        operation: op,
        errors: errorsForRow,
        rawRow,
      });
      continue;
    }

    if (sku) seenPrimarySkuToProductKey.set(sku, targetProductId);
    if (variantSku) seenVariantSkusInBatch.set(variantSku, rowNum);

    const catInput = String(row.category || existingMatch?.category || "uncategorized").trim();
    const tax = classifyProductTaxonomy({
      title: row.title || existingMatch?.title || "",
      category: catInput,
      department: row.department || existingMatch?.department || "",
    });
    const needsCategoryReview =
      tax.department === "uncategorized" ||
      (row.department && !knownDepts.has(String(row.department).trim().toLowerCase()));
    if (needsCategoryReview) {
      categoryReviewQueue.push({
        rowNumber: rowNum,
        productId: targetProductId,
        sku,
        submittedCategory: catInput,
        submittedDepartment: row.department || "",
        assignedFallbackDepartment: tax.department,
      });
    }

    validOperations.push({
      rowNumber: rowNum,
      operation: op,
      productId: targetProductId,
      sku: sku || `UMMO-${targetProductId}`,
      barcode,
      title: String(row.title || "").trim(),
      titleBn: String(row.titleBn || "").trim(),
      description: String(row.description || "").trim(),
      descriptionBn: String(row.descriptionBn || "").trim(),
      brand: String(row.brand || "").trim(),
      department:
        row.department && knownDepts.has(String(row.department).trim().toLowerCase())
          ? String(row.department).trim().toLowerCase()
          : tax.department === "uncategorized"
            ? "men"
            : tax.department,
      category: catInput,
      subcategory: String(row.subcategory || tax.subcategory || "").trim(),
      tags: String(row.tags || "")
        .split("|")
        .map((t) => t.trim())
        .filter(Boolean),
      attributes: parseKeyValPipe(row.attributes),
      specifications: parseKeyValPipe(row.specifications),
      sizeChart: parseKeyValPipe(row.sizeChart),
      variantSku,
      color: String(row.color || "").trim(),
      colorHex: String(row.colorHex || "").trim(),
      size: String(row.size || "").trim(),
      material: String(row.material || "").trim(),
      basePrice:
        row.basePrice !== undefined && row.basePrice !== "" ? Number(row.basePrice) : null,
      compareAtPrice:
        row.compareAtPrice !== undefined && row.compareAtPrice !== ""
          ? Number(row.compareAtPrice)
          : null,
      currency: CURRENCY_POLICY.authoritativeCurrency,
      taxClass: String(row.taxClass || "STANDARD").trim(),
      discountPercentage:
        row.discountPercentage !== undefined && row.discountPercentage !== ""
          ? Math.min(90, Math.max(0, Number(row.discountPercentage)))
          : null,
      discountStartTime: String(row.discountStartTime || "").trim(),
      discountEndTime: String(row.discountEndTime || "").trim(),
      stock: row.stock !== undefined && row.stock !== "" ? Number(row.stock) : null,
      lowStockThreshold:
        row.lowStockThreshold !== undefined && row.lowStockThreshold !== ""
          ? Math.max(0, Number(row.lowStockThreshold))
          : 5,
      dimensionsCm: String(row.dimensionsCm || "").trim(),
      weightGrams: row.weightGrams ? Number(row.weightGrams) : null,
      shippingClass: String(row.shippingClass || "STANDARD").trim(),
      status: ["ACTIVE", "DRAFT", "ARCHIVED"].includes(String(row.status || "").toUpperCase())
        ? String(row.status).toUpperCase()
        : op === "ARCHIVE"
          ? "ARCHIVED"
          : "ACTIVE",
      featured: String(row.featured || "").toLowerCase() === "true",
      images: resolvedImages,
      videoUrl: String(row.videoUrl || "").trim(),
      imageAlt: String(row.imageAlt || "").trim(),
      seoSlug: String(row.seoSlug || "").trim(),
      seoTitle: String(row.seoTitle || "").trim(),
      seoDescription: String(row.seoDescription || "").trim(),
      warrantyFlag: String(row.warrantyFlag || "").trim(),
      returnEligible: String(row.returnEligible || "true").toLowerCase() !== "false",
      existedBefore: Boolean(existingMatch),
    });
  }

  // Group valid rows by productId to compute preview summary and changed-row diffs
  const groupedByProduct = new Map();
  for (const item of validOperations) {
    if (!groupedByProduct.has(item.productId)) {
      groupedByProduct.set(item.productId, []);
    }
    groupedByProduct.get(item.productId).push(item);
  }

  let proposedCreates = 0;
  let proposedUpdates = 0;
  let proposedArchives = 0;
  const diffPreview = [];

  for (const [pid, items] of groupedByProduct.entries()) {
    const first = items[0];
    const existing = existingById.get(pid);
    if (first.operation === "ARCHIVE" || first.status === "ARCHIVED") {
      proposedArchives += 1;
      diffPreview.push({
        productId: pid,
        sku: first.sku,
        action: "ARCHIVE",
        beforePrice: existing?.price ?? null,
        afterPrice: existing?.price ?? first.basePrice,
        variantRows: items.length,
        thumbnailPreview: first.images[0] || existing?.thumbnail || "",
      });
    } else if (existing) {
      proposedUpdates += 1;
      diffPreview.push({
        productId: pid,
        sku: first.sku,
        action: "UPDATE",
        beforeTitle: existing.title,
        afterTitle:
          updatePolicy === "OVERWRITE_EXPLICIT" && first.title
            ? first.title
            : existing.title || first.title,
        beforePrice: existing.price,
        afterPrice:
          updatePolicy === "OVERWRITE_EXPLICIT" && first.basePrice !== null
            ? first.basePrice
            : existing.price ?? first.basePrice,
        variantRows: items.length,
        thumbnailPreview: first.images[0] || existing.thumbnail || "",
      });
    } else {
      proposedCreates += 1;
      diffPreview.push({
        productId: pid,
        sku: first.sku,
        action: "CREATE",
        afterTitle: first.title,
        afterPrice: first.basePrice,
        variantRows: items.length,
        thumbnailPreview: first.images[0] || "",
      });
    }
  }

  const importJobId = `IMP-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const nowIso = new Date().toISOString();
  const jobDoc = {
    importJobId,
    schemaVersion: BULK_SCHEMA_ID,
    updatePolicy:
      updatePolicy === "OVERWRITE_EXPLICIT" ? "OVERWRITE_EXPLICIT" : "PRESERVE_NON_EMPTY",
    status:
      validOperations.length > 0 ? BULK_JOB_STATES.READY : BULK_JOB_STATES.FAILED,
    totalRows: parsed.records.length,
    validRowCount: validOperations.length,
    errorRowCount: rowErrors.length,
    assetErrors,
    proposedSummary: {
      creates: proposedCreates,
      updates: proposedUpdates,
      archives: proposedArchives,
      distinctProducts: groupedByProduct.size,
      duplicateCollisions: duplicateSkuCollisions.length,
      categoryReviewCount: categoryReviewQueue.length,
    },
    diffPreview: diffPreview.slice(0, 150),
    rowErrors,
    duplicateSkuCollisions,
    categoryReviewQueue,
    stagedOperations: validOperations,
    checkpointIndex: 0,
    processedOperations: 0,
    createdProductIds: [],
    beforeSnapshots: {},
    committedProductIds: [],
    createdBy: caller?.email || "admin",
    approvedBy: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  if (!state.v3) state.v3 = {};
  state.v3.bulkImportJobs = [
    jobDoc,
    ...(state.v3.bulkImportJobs || []).filter((j) => j.importJobId !== importJobId),
  ];

  if (db) {
    await db
      .collection(V3_COLLECTIONS.BULK_IMPORT_JOBS)
      .updateOne({ importJobId }, { $set: jobDoc }, { upsert: true });
  }

  await recordAuditLog(state, db, {
    action: "BULK_IMPORT_PREVIEW_CREATED",
    caller,
    targetType: "bulk_import_job",
    targetId: importJobId,
    summary: `Staged ${validOperations.length}/${parsed.records.length} valid rows (${proposedCreates} creates, ${proposedUpdates} updates, ${proposedArchives} archives, ${rowErrors.length} errors).`,
  });

  return jobDoc;
}

/**
 * Gate 24 Chunked Idempotent Commit Engine
 * Commits at most `chunkSize` staged rows per invocation so large imports
 * never exceed serverless execution timeouts and remain safely resumable.
 */
export async function executeBulkImportChunk({
  importJobId,
  chunkSize = DEFAULT_CHUNK_SIZE,
  onVariantStockRestocked = null,
  state,
  db,
  caller,
}) {
  const safeChunkSize = Math.min(MAX_CHUNK_SIZE, Math.max(1, Number(chunkSize || DEFAULT_CHUNK_SIZE)));
  const jobs = state?.v3?.bulkImportJobs || [];
  let job = jobs.find((j) => j.importJobId === importJobId);
  if (!job && db) {
    job = await db.collection(V3_COLLECTIONS.BULK_IMPORT_JOBS).findOne({ importJobId });
  }
  if (!job) {
    const err = new Error(`Bulk import job ${importJobId} not found.`);
    err.statusCode = 404;
    throw err;
  }
  if (job.status === BULK_JOB_STATES.CANCELED || job.status === BULK_JOB_STATES.ROLLED_BACK) {
    const err = new Error(`Bulk import job ${importJobId} is ${job.status} and cannot be executed.`);
    err.statusCode = 400;
    throw err;
  }
  if (job.status === BULK_JOB_STATES.COMPLETED) {
    return { job, idempotentReplay: true, chunkProcessed: 0, remaining: 0 };
  }

  const staged = Array.isArray(job.stagedOperations) ? job.stagedOperations : [];
  if (staged.length === 0) {
    const err = new Error("No valid rows available to commit in this import job.");
    err.statusCode = 400;
    throw err;
  }

  const startIdx = Math.max(0, Number(job.checkpointIndex || 0));
  const slice = staged.slice(startIdx, startIdx + safeChunkSize);

  const customList = Array.isArray(state.storeConfig?.customProducts)
    ? [...state.storeConfig.customProducts]
    : [];
  const customMap = new Map(customList.map((p) => [String(p.id), p]));
  const seedMap = new Map(INITIAL_CATALOG_SEED.map((p) => [String(p.id), p]));
  const deletedSet = new Set((state.storeConfig?.deletedIds || []).map(String));

  const createdProductIds = new Set(job.createdProductIds || []);
  const committedProductIds = new Set(job.committedProductIds || []);
  const beforeSnapshots = { ...(job.beforeSnapshots || {}) };
  const stockTransitions = [];
  const overwrite = job.updatePolicy === "OVERWRITE_EXPLICIT";

  for (const opRow of slice) {
    const pid = String(opRow.productId);
    const existingCustom = customMap.get(pid);
    const existingSeed = seedMap.get(pid);
    const priorRecord = existingCustom || existingSeed || null;

    if (!(pid in beforeSnapshots)) {
      beforeSnapshots[pid] = {
        existedInCustom: Boolean(existingCustom),
        wasDeleted: deletedSet.has(pid),
        snapshot: existingCustom ? JSON.parse(JSON.stringify(existingCustom)) : null,
      };
    }

    if (opRow.operation === "ARCHIVE" || opRow.status === "ARCHIVED") {
      if (existingSeed) {
        deletedSet.add(pid);
      }
      if (existingCustom) {
        const archived = {
          ...existingCustom,
          active: false,
          isVisible: false,
          status: "ARCHIVED",
          updatedAt: new Date().toISOString(),
        };
        customMap.set(pid, archived);
      }
      committedProductIds.add(pid);
      await publishCommerceEvent(state, db, {
        eventType: COMMERCE_EVENT_TYPES.PRODUCT_ARCHIVED,
        aggregateId: pid,
        actor: caller?.email || "admin",
        idempotencyKey: `bulk:${importJobId}:row:${opRow.rowNumber}:archive`,
        after: { productId: pid, status: "ARCHIVED" },
      });
      continue;
    }

    deletedSet.delete(pid);
    const isBrandNew = !priorRecord;
    if (isBrandNew) {
      createdProductIds.add(pid);
    }

    const baseObj = existingCustom
      ? { ...existingCustom }
      : existingSeed
        ? { ...existingSeed }
        : {
            id: pid,
            isCustomNew: true,
            createdAt: new Date().toISOString(),
          };

    const pickField = (incomingVal, existingVal, fallbackVal = "") => {
      const hasIncoming =
        incomingVal !== null &&
        incomingVal !== undefined &&
        incomingVal !== "" &&
        !(Array.isArray(incomingVal) && incomingVal.length === 0);
      const hasExisting =
        existingVal !== null &&
        existingVal !== undefined &&
        existingVal !== "" &&
        !(Array.isArray(existingVal) && existingVal.length === 0);
      if (isBrandNew) return hasIncoming ? incomingVal : fallbackVal;
      if (overwrite) return hasIncoming ? incomingVal : hasExisting ? existingVal : fallbackVal;
      return hasExisting ? existingVal : hasIncoming ? incomingVal : fallbackVal;
    };

    const nextPrice = Number(
      pickField(opRow.basePrice, baseObj.price, 29.99)
    );
    const defaultImg = `https://res.cloudinary.com/${CLOUDINARY_CLOUD_NAME}/image/upload/f_auto,q_auto,w_800/ummo_products/product_1`;
    const mergedImages =
      opRow.images.length > 0
        ? overwrite || !Array.isArray(baseObj.images) || baseObj.images.length === 0
          ? opRow.images
          : [...new Set([...baseObj.images, ...opRow.images])]
        : Array.isArray(baseObj.images) && baseObj.images.length > 0
          ? baseObj.images
          : [baseObj.thumbnail || defaultImg];

    // Variant matrix assembly
    const existingVariants = Array.isArray(baseObj.variants) ? [...baseObj.variants] : [];
    let nextVariants = existingVariants;
    let nextSizes = normalizeSizeList(baseObj.sizes || []);
    let nextColors = normalizeColorList(baseObj.colors || []);

    if (opRow.size || opRow.color || opRow.variantSku) {
      const vKey = buildCanonicalVariantKey(opRow.size, opRow.color);
      const vId = buildCanonicalVariantId(pid, opRow.size, opRow.color);
      const existingVarIdx = nextVariants.findIndex(
        (v) => buildCanonicalVariantKey(v.size, v.color) === vKey
      );
      const prevVarStock =
        existingVarIdx >= 0 ? Number(nextVariants[existingVarIdx].stock ?? 0) : 0;
      const newVarStock =
        opRow.stock !== null ? Math.max(0, Number(opRow.stock)) : prevVarStock;

      const variantEntry = {
        variantId: vId,
        variantKey: vKey,
        sku: opRow.variantSku || `${opRow.sku}-${opRow.size || "STD"}-${opRow.color || "STD"}`,
        size: opRow.size || "",
        color: opRow.color || "",
        colorHex: opRow.colorHex || "#1F2937",
        material: opRow.material || "",
        price: nextPrice,
        currency: CURRENCY_POLICY.authoritativeCurrency,
        stock: newVarStock,
        lowStockThreshold: opRow.lowStockThreshold ?? 5,
        images: opRow.images.length > 0 ? opRow.images : mergedImages.slice(0, 2),
        status: opRow.status || "ACTIVE",
      };

      if (existingVarIdx >= 0) {
        nextVariants[existingVarIdx] = variantEntry;
      } else {
        nextVariants.push(variantEntry);
      }

      if (opRow.size) {
        nextSizes = normalizeSizeList([...nextSizes, opRow.size]);
      }
      if (opRow.color) {
        nextColors = normalizeColorList([
          ...nextColors,
          opRow.colorHex ? { name: opRow.color, hex: opRow.colorHex } : opRow.color,
        ]);
      }

      if (prevVarStock <= 0 && newVarStock > 0 && opRow.status === "ACTIVE") {
        stockTransitions.push({
          productId: pid,
          variantKey: vKey,
          variantId: vId,
          size: opRow.size || "",
          color: opRow.color || "",
          previousStock: prevVarStock,
          newStock: newVarStock,
        });
      }
    }

    const prevPrice = Number(baseObj.price || 0);
    let updatedProduct = {
      ...baseObj,
      id: pid,
      sku: pickField(opRow.sku, baseObj.sku, `UMMO-${pid}`),
      barcode: pickField(opRow.barcode, baseObj.barcode, ""),
      slug: pickField(opRow.seoSlug, baseObj.slug, generateCanonicalSlug(opRow.title || baseObj.title, pid)),
      title: pickField(opRow.title, baseObj.title, `Product ${pid}`),
      titleBn: pickField(opRow.titleBn, baseObj.titleBn, ""),
      description: pickField(opRow.description, baseObj.description, ""),
      descriptionBn: pickField(opRow.descriptionBn, baseObj.descriptionBn, ""),
      brand: pickField(opRow.brand, baseObj.brand, "UOMO"),
      department: pickField(opRow.department, baseObj.department, "men"),
      category: pickField(opRow.category, baseObj.category, "mens-shirts"),
      subcategory: pickField(opRow.subcategory, baseObj.subcategory, ""),
      tags: opRow.tags.length > 0 ? opRow.tags : baseObj.tags || [],
      attributes:
        Object.keys(opRow.attributes).length > 0
          ? { ...(baseObj.attributes || {}), ...opRow.attributes }
          : baseObj.attributes || {},
      specifications:
        Object.keys(opRow.specifications).length > 0
          ? { ...(baseObj.specifications || {}), ...opRow.specifications }
          : baseObj.specifications || {},
      sizeChart:
        Object.keys(opRow.sizeChart).length > 0
          ? { ...(baseObj.sizeChart || {}), ...opRow.sizeChart }
          : baseObj.sizeChart || {},
      price: nextPrice,
      compareAtPrice: pickField(opRow.compareAtPrice, baseObj.compareAtPrice, null),
      currency: CURRENCY_POLICY.authoritativeCurrency,
      taxClass: pickField(opRow.taxClass, baseObj.taxClass, "STANDARD"),
      discountPercentage: Number(
        pickField(opRow.discountPercentage, baseObj.discountPercentage, 0)
      ),
      discountStartTime: pickField(opRow.discountStartTime, baseObj.discountStartTime, ""),
      discountEndTime: pickField(opRow.discountEndTime, baseObj.discountEndTime, ""),
      stock: opRow.stock !== null ? Math.max(0, Number(opRow.stock)) : Number(baseObj.stock ?? 20),
      lowStockThreshold: opRow.lowStockThreshold ?? baseObj.lowStockThreshold ?? 5,
      dimensionsCm: pickField(opRow.dimensionsCm, baseObj.dimensionsCm, ""),
      weightGrams: pickField(opRow.weightGrams, baseObj.weightGrams, null),
      shippingClass: pickField(opRow.shippingClass, baseObj.shippingClass, "STANDARD"),
      status: opRow.status || "ACTIVE",
      active: (opRow.status || "ACTIVE") === "ACTIVE",
      isVisible: (opRow.status || "ACTIVE") === "ACTIVE",
      featured: opRow.featured || Boolean(baseObj.featured),
      thumbnail: mergedImages[0] || defaultImg,
      images: mergedImages,
      videoUrl: pickField(opRow.videoUrl, baseObj.videoUrl, ""),
      imageAlt: pickField(opRow.imageAlt, baseObj.imageAlt, opRow.title || baseObj.title || ""),
      seo: {
        slug: pickField(opRow.seoSlug, baseObj.seo?.slug, generateCanonicalSlug(opRow.title || baseObj.title, pid)),
        title: pickField(opRow.seoTitle, baseObj.seo?.title, ""),
        description: pickField(opRow.seoDescription, baseObj.seo?.description, ""),
      },
      warrantyInfo: pickField(opRow.warrantyFlag, baseObj.warrantyInfo, "Authentic UOMO Quality Guarantee"),
      returnEligible: opRow.returnEligible,
      hasCustomVariants: nextSizes.length > 0 || nextColors.length > 0 || Boolean(baseObj.hasCustomVariants),
      sizes: nextSizes,
      colors: nextColors,
      variants: nextVariants,
      schemaVersion: V3_SCHEMA_VERSION,
      version: Number(baseObj.version || 0) + 1,
      updatedAt: new Date().toISOString(),
      updatedBy: caller?.email || "admin",
    };

    if (nextVariants.length > 0) {
      updatedProduct = recomputeParentStockFromVariants(updatedProduct);
    }

    customMap.set(pid, updatedProduct);
    committedProductIds.add(pid);

    await publishCommerceEvent(state, db, {
      eventType: isBrandNew
        ? COMMERCE_EVENT_TYPES.PRODUCT_CREATED
        : COMMERCE_EVENT_TYPES.PRODUCT_UPDATED,
      aggregateId: pid,
      actor: caller?.email || "admin",
      idempotencyKey: `bulk:${importJobId}:row:${opRow.rowNumber}:save`,
      before: isBrandNew ? null : { price: prevPrice },
      after: { price: updatedProduct.price, stock: updatedProduct.stock, sku: updatedProduct.sku },
    });

    if (!isBrandNew && prevPrice > 0 && prevPrice !== updatedProduct.price) {
      await publishCommerceEvent(state, db, {
        eventType: COMMERCE_EVENT_TYPES.PRICE_CHANGED,
        aggregateId: pid,
        actor: caller?.email || "admin",
        idempotencyKey: `bulk:${importJobId}:row:${opRow.rowNumber}:price`,
        before: { price: prevPrice },
        after: { price: updatedProduct.price },
      });
    }
  }

  const nextCheckpoint = startIdx + slice.length;
  const isFinished = nextCheckpoint >= staged.length;
  const finalStatus = isFinished
    ? (job.errorRowCount || 0) > 0
      ? BULK_JOB_STATES.PARTIAL
      : BULK_JOB_STATES.COMPLETED
    : BULK_JOB_STATES.RUNNING;

  const nextCustomProducts = Array.from(customMap.values());
  const nextDeletedIds = Array.from(deletedSet);
  const nowIso = new Date().toISOString();

  const updatedJob = {
    ...job,
    status: finalStatus,
    checkpointIndex: nextCheckpoint,
    processedOperations: nextCheckpoint,
    createdProductIds: Array.from(createdProductIds),
    committedProductIds: Array.from(committedProductIds),
    beforeSnapshots,
    approvedBy: caller?.email || "admin",
    updatedAt: nowIso,
  };

  state.storeConfig = {
    ...state.storeConfig,
    customProducts: nextCustomProducts,
    deletedIds: nextDeletedIds,
    updatedAt: nowIso,
  };
  state.v3.bulkImportJobs = [
    updatedJob,
    ...(state.v3.bulkImportJobs || []).filter((j) => j.importJobId !== importJobId),
  ];

  if (db) {
    await db
      .collection("store_config")
      .updateOne({ _id: "global" }, { $set: state.storeConfig }, { upsert: true });
    await db
      .collection(V3_COLLECTIONS.BULK_IMPORT_JOBS)
      .updateOne({ importJobId }, { $set: updatedJob }, { upsert: true });
  }

  if (typeof onVariantStockRestocked === "function" && stockTransitions.length > 0) {
    for (const tr of stockTransitions) {
      await onVariantStockRestocked(tr, state, db, caller);
    }
  }

  if (isFinished) {
    await recordAuditLog(state, db, {
      action: "BULK_IMPORT_COMMITTED",
      caller,
      targetType: "bulk_import_job",
      targetId: importJobId,
      summary: `Committed ${updatedJob.processedOperations} staged rows (${updatedJob.createdProductIds.length} new products). Final state: ${finalStatus}.`,
    });
  }

  return {
    job: updatedJob,
    idempotentReplay: false,
    chunkProcessed: slice.length,
    remaining: Math.max(0, staged.length - nextCheckpoint),
  };
}

/**
 * Gate 24 Compensating Undo / Safe Rollback for Newly Created & Updated Batch Records
 */
export async function rollbackBulkImportJob({ importJobId, state, db, caller }) {
  const jobs = state?.v3?.bulkImportJobs || [];
  let job = jobs.find((j) => j.importJobId === importJobId);
  if (!job && db) {
    job = await db.collection(V3_COLLECTIONS.BULK_IMPORT_JOBS).findOne({ importJobId });
  }
  if (!job) {
    const err = new Error(`Bulk import job ${importJobId} not found.`);
    err.statusCode = 404;
    throw err;
  }
  if (job.status === BULK_JOB_STATES.ROLLED_BACK) {
    return { job, idempotentReplay: true };
  }

  const customMap = new Map(
    (state.storeConfig?.customProducts || []).map((p) => [String(p.id), p])
  );
  const deletedSet = new Set((state.storeConfig?.deletedIds || []).map(String));
  const snapshots = job.beforeSnapshots || {};

  for (const [pid, meta] of Object.entries(snapshots)) {
    if (!meta.existedInCustom) {
      customMap.delete(pid);
    } else if (meta.snapshot) {
      customMap.set(pid, meta.snapshot);
    }
    if (meta.wasDeleted) {
      deletedSet.add(pid);
    } else {
      deletedSet.delete(pid);
    }
  }

  for (const createdId of job.createdProductIds || []) {
    if (!snapshots[createdId]?.existedInCustom) {
      customMap.delete(String(createdId));
    }
  }

  const nowIso = new Date().toISOString();
  const updatedJob = {
    ...job,
    status: BULK_JOB_STATES.ROLLED_BACK,
    rolledBackBy: caller?.email || "admin",
    rolledBackAt: nowIso,
    updatedAt: nowIso,
  };

  state.storeConfig = {
    ...state.storeConfig,
    customProducts: Array.from(customMap.values()),
    deletedIds: Array.from(deletedSet),
    updatedAt: nowIso,
  };
  state.v3.bulkImportJobs = [
    updatedJob,
    ...(state.v3.bulkImportJobs || []).filter((j) => j.importJobId !== importJobId),
  ];

  if (db) {
    await db
      .collection("store_config")
      .updateOne({ _id: "global" }, { $set: state.storeConfig }, { upsert: true });
    await db
      .collection(V3_COLLECTIONS.BULK_IMPORT_JOBS)
      .updateOne({ importJobId }, { $set: updatedJob }, { upsert: true });
  }

  await recordAuditLog(state, db, {
    action: "BULK_IMPORT_ROLLED_BACK",
    caller,
    targetType: "bulk_import_job",
    targetId: importJobId,
    summary: `Rolled back import batch ${importJobId} (${Object.keys(snapshots).length} affected products restored).`,
  });

  return { job: updatedJob, idempotentReplay: false };
}

/**
 * Exports active + custom products and their variants as a downloadable V3 CSV.
 */
export function exportCatalogToBulkCsv(state) {
  const customProducts = Array.isArray(state?.storeConfig?.customProducts)
    ? state.storeConfig.customProducts
    : [];
  const deletedSet = new Set((state?.storeConfig?.deletedIds || []).map(String));
  const customMap = new Map(customProducts.map((p) => [String(p.id), p]));

  const allProducts = [
    ...customProducts.filter(
      (cp) => !INITIAL_CATALOG_SEED.some((s) => String(s.id) === String(cp.id))
    ),
    ...INITIAL_CATALOG_SEED.map((s) => ({
      ...s,
      ...(customMap.get(String(s.id)) || {}),
    })),
  ];

  const headers = BULK_TEMPLATE_COLUMNS.map((c) => c.key);
  const lines = [headers.map(escapeCsvCell).join(",")];

  for (const p of allProducts) {
    const pid = String(p.id);
    const isArchived = deletedSet.has(pid) || p.status === "ARCHIVED" || p.active === false;
    const variants =
      Array.isArray(p.variants) && p.variants.length > 0
        ? p.variants
        : [{ variantSku: "", size: "", color: "", colorHex: "", material: "", stock: p.stock ?? 20 }];

    for (const v of variants) {
      const rowObj = {
        operation: "UPDATE",
        productId: pid,
        sku: p.sku || `UMMO-${pid}`,
        barcode: p.barcode || "",
        title: p.title || "",
        titleBn: p.titleBn || "",
        description: p.description || "",
        descriptionBn: p.descriptionBn || "",
        brand: p.brand || "UOMO",
        department: p.department || "",
        category: p.category || "",
        subcategory: p.subcategory || "",
        tags: Array.isArray(p.tags) ? p.tags.join("|") : "",
        attributes: "",
        specifications: "",
        sizeChart: "",
        variantSku: v.sku || v.variantSku || "",
        color: v.color || "",
        colorHex: v.colorHex || "",
        size: v.size || "",
        material: v.material || "",
        basePrice: Number(v.price ?? p.price ?? 0).toFixed(2),
        compareAtPrice: p.compareAtPrice ? Number(p.compareAtPrice).toFixed(2) : "",
        currency: CURRENCY_POLICY.authoritativeCurrency,
        taxClass: p.taxClass || "STANDARD",
        discountPercentage: Number(p.discountPercentage || 0),
        discountStartTime: p.discountStartTime || "",
        discountEndTime: p.discountEndTime || "",
        stock: Number(v.stock ?? p.stock ?? 0),
        lowStockThreshold: Number(v.lowStockThreshold ?? p.lowStockThreshold ?? 5),
        dimensionsCm: p.dimensionsCm || "",
        weightGrams: p.weightGrams || "",
        shippingClass: p.shippingClass || "STANDARD",
        status: isArchived ? "ARCHIVED" : "ACTIVE",
        featured: Boolean(p.featured) ? "true" : "false",
        imageUrls: Array.isArray(p.images) ? p.images.join("|") : p.thumbnail || "",
        imageFilenames: "",
        videoUrl: p.videoUrl || "",
        imageAlt: p.imageAlt || p.title || "",
        seoSlug: p.seo?.slug || p.slug || "",
        seoTitle: p.seo?.title || "",
        seoDescription: p.seo?.description || "",
        warrantyFlag: p.warrantyInfo || "",
        returnEligible: p.returnEligible === false ? "false" : "true",
      };
      lines.push(headers.map((h) => escapeCsvCell(rowObj[h])).join(","));
    }
  }

  return lines.join("\n");
}
