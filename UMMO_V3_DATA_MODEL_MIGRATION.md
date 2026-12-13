# UMMO V3 — DATA MODEL, CURRENCY POLICY & NON-DESTRUCTIVE MIGRATION (GATE 23)

## 1. Domain Collections & Schema Contracts (`api/_services/v3DomainModel.js`)
Schema Version: `V3_SCHEMA_VERSION = 3`

| Collection | Primary Key / Unique Keys | Authoritative Role |
| :--- | :--- | :--- |
| `store_config` | `_id: "global" \| "security_guard"` | Backward-compatible storefront catalog overrides, campaigns, coupons, banners, featured collection, and scrypt owner credentials. |
| `orders` / `payments` / `users` | `orderId`, `paymentId`, `uid` | Authoritative financial orders, payment ledger, and customer profiles (historic snapshots preserved untouched). |
| `products` / `product_variants` | `productId`, `sku`, `(productId, variantKey)` | Normalized product & per-variant purchasable inventory schema (`size:<s\|std>\|color:<c\|std>`). |
| `inventory_movements` | `movementId`, `idempotencyKey` | Auditable variant stock delta log. |
| `bulk_import_jobs` | `importJobId` | Staged bulk import previews, row errors, checkpoints, and `beforeSnapshots` for compensating undo/rollback. |
| `waitlist_requests` | `waitlistId`, `idempotencyKey` | Variant-specific restock requests with AES-256-GCM encrypted contact fields (`v3gcm:...`) and 90-day retention (`expiresAt`). |
| `consent_records` | `consentId`, `(subjectHash, purpose)` | Immutable opt-in/withdrawal audit trail separating `RESTOCK_ALERT` from optional `MARKETING`. |
| `notification_outbox` / `notification_deliveries` | `jobId`, `idempotencyKey`, `deliveryId` | Durable transactional notification jobs with lease locking (`lockedBy`, `lockedUntil`), exponential retry, and delivery audit logs. |
| `knowledge_documents` | `docId` | Versioned RAG knowledge records (`PUBLIC`, `CUSTOMER_AUTH`, `ADMIN_ONLY`) with SHA-256 checksums. |
| `ai_conversations` | `conversationId` | Grounded AI assistant transcripts, tool-call citations, and token estimates. |
| `support_tickets` | `ticketId` | Unified customer care & RMA workflow records with SLA timestamps and message threads. |
| `commerce_events` / `audit_logs` | `eventId`, `auditId` | Idempotent domain events (`PRODUCT_CREATED`, `VARIANT_STOCK_CHANGED`, `PRICE_CHANGED`, `POLICY_PUBLISHED`) and admin audit trail. |

## 2. Explicit Currency Policy (Gate 23.8)
- **Authoritative Store Currency**: `USD` (`$`), enforced in `CURRENCY_POLICY` (`api/_services/v3DomainModel.js`), `api/orderService.js`, `api/_services/bulkImportService.js`, and `src/i18n/LocalizationContext.jsx`.
- **No Silent Conversion**: Even when the customer toggles the storefront UI language to `বাংলা (bn)`, financial amounts remain strictly formatted in `$ USD` (`allowSilentConversion: false`). Any future BDT migration requires explicit founder approval and payment gateway settlement review.

## 3. Forward-Only Dry-Run Migration & Backup/Restore Evidence (`scripts/v3-migration-dry-run.mjs`)
- Command: `npm run migration:dry-run`
- Live Read-Only Atlas Projection Result (`ummo_ecommerce`, MongoDB `8.0.40` Enterprise):
  - `orders`: 10 untouched, `payments`: 4 untouched, `users`: 7 untouched
  - `totalCanonicalProducts`: `194` (`193` active, `1` soft-archived in `deletedIds`)
  - `totalPurchasableVariants`: `868` (`uniqueSkusVerified: true`)
  - Isolated Backup & Restore Drill: `10` products + financial order snapshot dumped, simulated loss (`0` docs), restored (`10` docs, `$120.00 USD` order total intact -> `passed: true`).

## 4. Non-Destructive Live `ummo_ecommerce_preview` Atlas Verification & Backup/Restore
- Command: `npm run preview:verify-db` (`scripts/provision-and-verify-preview-db.mjs`)
- **Default Safe Mode (`NON_DESTRUCTIVE_VERIFY_DEFAULT`)**: Never erases or overwrites existing `ummo_ecommerce_preview` records during ordinary verification (`existingPreviewRecordsPreserved: true`, using `$setOnInsert` / non-overwriting upserts, uniquely keyed ephemeral constraint probes cleaned up solely by exact probe ID, and asserting `previewCountsAfter[col] >= previewCountsBefore[col]` across all tracked collections).
- **Explicit Destructive-Reset Guard (`Gate 34.12`)**: Full preview resets are blocked unless **both** `--destructive-reset` CLI flag **and** `CONFIRM_PREVIEW_DB_RESET="DESTROY_AND_RESEED_PREVIEW"` are supplied (`assertDestructivePreviewResetAuthorized()`), and a mandatory pre-reset snapshot backup is written before any collection drop.
- Executed strictly against **`ummo_ecommerce_preview`** on MongoDB Atlas `8.0.40` (with pre/post read-only snapshots proving **0 changes** to production `ummo_ecommerce`):
  - **16 V3 Collections & 38 Custom Indexes Created & Verified Live**: Including `idx_products_sku_unique` (`unique: true`), `idx_variants_sku_unique` (`unique: true`), `idx_orders_orderId_unique`, `idx_waitlist_idempotency`, and `idx_outbox_idempotency_unique`.
  - **Unique SKU Constraints (`E11000`)**: Live duplicate inserts rejected on both `products.sku` and `product_variants.sku`.
  - **AES-256-GCM Customer Contact Encryption**: Verified raw stored BSON in `ummo_ecommerce_preview.waitlist_requests` contains only `v3gcm:...` ciphertext (`0` plaintext emails or phone numbers).
  - **Notification Outbox Deduplication**: Verified `E11000` rejection of duplicate `idempotencyKey` jobs on live Atlas.
  - **SHA-256 Snapshot Backup & Isolated Scratch-Collection Restore Validation**: Exported a 17-collection SHA-256 checksummed snapshot (`verification-evidence/backups/preview-db-snapshot-latest.json`, git-ignored) and validated full restore inside both an isolated in-memory engine and a disposable Atlas scratch collection (`__restore_validation_scratch_<hex>`) without erasing live preview collections (`isolatedRestoreValidated: true`).

## 5. Verification Classification
- **IMPLEMENTED**: `api/_services/v3DomainModel.js`, `api/_services/inMemoryMongoMock.js`, `scripts/v3-migration-dry-run.mjs`, `scripts/provision-and-verify-preview-db.mjs`, per-variant stock enforcement in `api/orderService.js`.
- **TESTED**: `Gate 23` test in `tests/v3-enterprise-intelligence.test.mjs` + live `ummo_ecommerce_preview` Atlas index/encryption/restore verification.
- **PROVIDER-VERIFIED**: Live MongoDB Atlas `8.0.40` index creation, unique `E11000` SKU enforcement, and restore drill on `ummo_ecommerce_preview` (`ummo_ecommerce` untouched).
- **BLOCKED / NOT DONE**: Live index creation / collection write migration on production `ummo_ecommerce` intentionally held behind `FOUNDER_APPROVED_MIGRATION=true` (strictly forbidden without founder authorization).
