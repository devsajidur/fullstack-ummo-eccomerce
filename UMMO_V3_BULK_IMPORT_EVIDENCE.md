# UMMO V3 — ENTERPRISE BULK PRODUCT, VARIANTS & MULTI-IMAGE IMPORT EVIDENCE (GATE 24)

## 1. Architecture & Security Controls
- **Backend Engine**: `api/_services/bulkImportService.js` + `api/_routes/v3CatalogWaitlistAndNotificationRoutes.js`
- **Mobile-Ready Admin UI**: `src/components/admin/AdminBulkImportTab.jsx` (Owner-Admin protected; hidden and `403`-blocked for Demo Admin, Customers, and Guests).
- **Supported & Unsupported Formats Disclosure**:
  - **Supported Now**: RFC-4180 UTF-8 **CSV (`.csv`)**, **JSON (`rows` array)**, and **JSON `assetManifest`** bulk import and CSV export work end-to-end.
  - **Not Yet Supported**: Direct binary **Excel (`.xlsx` / `.xls`)** upload is **not yet supported** (intentionally omitted to avoid ZIP-bomb, ReDoS, and prototype-pollution vulnerabilities in third-party binary spreadsheet parsers and serverless bundle bloat; operators export Excel workbooks as UTF-8 `.csv` using the downloadable V3 template).
- **Capabilities Delivered**:
  1. **Versioned Downloadable Template** (`GET /api/v1/admin/bulk-import/template`, `UMMO_BULK_CATALOG_V3.0`) with 41 documented columns (EN/BN titles & descriptions, parent SKU, variant SKU, barcode, size, color, hex, material, base/compare-at price, stock, thresholds, dimensions/weight, multi-image URLs, SKU-mapped filenames, video URL, alt text, SEO metadata, warranty/return flags) and flexible header synonym mapping.
  2. **SSRF, MIME & Magic-Byte Media Validation**: `validateSafeRemoteMediaUrl()` and `validateAssetManifestEntry()` enforce `https:` only, block private/loopback/cloud-metadata IPs (`localhost`, `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.169.254`), reject `.svg`/script extensions, enforce 5MB asset limit, and verify JPEG/PNG/GIF/WEBP magic bytes when supplied.
  3. **Staging Preview Before Commit** (`POST /api/v1/admin/bulk-import/preview`): Detects intra-batch & catalog SKU collisions, currency mismatches, invalid prices/barcodes, and unfamiliar categories (`categoryReviewQueue`) with zero database catalog writes prior to explicit admin confirmation.
  4. **Idempotent Serverless Chunking** (`POST /api/v1/admin/bulk-import/execute`): Commits bounded slices (`chunkSize` default 50, max 100) with `checkpointIndex` tracking (`DRAFT -> READY -> RUNNING -> COMPLETED | PARTIAL | CANCELED`). Differentiates `CREATE`, `UPDATE`, and `ARCHIVE` while honoring `PRESERVE_NON_EMPTY` vs `OVERWRITE_EXPLICIT`.
  5. **Compensating Undo / Rollback** (`POST /api/v1/admin/bulk-import/rollback`): Restores `beforeSnapshots` and removes newly created batch IDs in one click, recording immutable `audit_logs`.

## 2. 115-Row Synthetic Stress Test Evidence
- Verified in `tests/v3-enterprise-intelligence.test.mjs` (`Gate 24` test):
  - **105 valid rows** (100 distinct synthetic products + 5 multi-variant expansions) + **10 malicious/invalid rows** (SKU collision, localhost SSRF, AWS/GCP `169.254.169.254` metadata SSRF, `http://` link, `.svg` XSS payload, negative price, `compareAtPrice < basePrice`, `BDT` currency relabel attempt, negative stock, malformed barcode).
  - Preview isolated all 10 bad rows (`validRowCount: 105`, `errorRowCount: 10`, pre-commit catalog writes: `0`).
  - Executed across 3 chunks (`40 + 40 + 25 = 105`), verified `PARTIAL` completion, verified multi-variant stock aggregation (`SYNTH-100` -> 2 variants, total stock `10`), and verified `rollback` restored catalog to `0` synthetic records.

## 3. Verification Classification
- **IMPLEMENTED**: Full CSV/JSON/Asset-Manifest bulk import, export, chunk execution, cancellation, and compensating rollback.
- **TESTED**: 115-row mixed valid/invalid batch test + RBAC negative tests (`403` for Demo/Customer).
- **PROVIDER-VERIFIED**: Existing server-authorized `/api/v1/cloudinary-sign` flow preserved.
- **SIMULATED**: Remote image URL mapping & magic-byte validation tested with isolated synthetic fixtures (zero test writes to production catalog).
- **BLOCKED / NOT DONE**: Binary `.xlsx` macro-capable workbook parsing intentionally omitted in favor of zero-vulnerability RFC-4180 UTF-8 CSV + JSON import to prevent ZIP-bomb/prototype-pollution vulnerabilities in third-party `.xlsx` parsers.
