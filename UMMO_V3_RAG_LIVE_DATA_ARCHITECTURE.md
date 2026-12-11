# UMMO V3 — DUAL-PLANE RAG KNOWLEDGE PLATFORM & LIVE COMMERCE DATA CONTRACTS (GATE 28)

## 1. Strictly Separated Dual-Plane Architecture (`api/_services/ragAndAiToolsService.js`)

### Plane A — Stable Versioned Document Knowledge (`knowledge_documents` & Chunks)
- Stores published store FAQs, Shipping & Delivery zones, 30-Day Return & Authenticity Warranty policies, Sizing & Material Care guides, and Promotion/Waitlist rules in both English (`en`) and Bangla (`bn`).
- Every record tracks `docId`, `title`, `type`, `accessLevel` (`PUBLIC`, `CUSTOMER_AUTH`, `ADMIN_ONLY`), `sourceRef`, `locale`, `status` (`PUBLISHED`, `DRAFT`, `ARCHIVED`), `version`, `validFrom`, `validTo`, `checksum` (SHA-256), and `canonicalUrl`.
- **Hard Isolation Boundary**: `retrievePublicKnowledge()` physically excludes any document where `accessLevel === "ADMIN_ONLY"` or `status !== "PUBLISHED"`, and `upsertAdminKnowledgeDocument()` rejects accidental credential/URI strings (`mongodb+srv://`, `sk_live_`, `scrypt$`) in `PUBLIC` records.

### Plane B — Authoritative Live Commerce Tools (Question-Time Backend Queries)
- Prices, stock levels, active discounts, and customer order statuses are **never** answered from static RAG text chunks.
- At query time, the assistant invokes backend-defined allowlisted functions reading live authoritative state:
  - `searchProducts` (typo-tolerant + Banglish/Bangla synonym expansion)
  - `getProductDetails` (live per-variant stock, `$ USD` price, and active discount window)
  - `getActiveOffers` (server-computed non-expired campaigns only)
  - `getNewArrivals`
  - `getPublicPolicy` (returns exact `[docId vX]` citation)
  - `getMyOrderStatus` (verifies `caller.isAuthenticated` and `order.userUid === caller.uid` on every query)
  - `createSupportTicket` (requires `consentGranted === true`)
  - `openWaitlist` (returns safe `OPEN_WAITLIST_MODAL` UI action without silent subscription)

## 2. Verification Classification
- **IMPLEMENTED**: Dual-plane RAG store, bounded chunker, bilingual synonym tokenizer, admin knowledge revisioning/publishing, and all 8 allowlisted live commerce tools.
- **TESTED**: Verified `ADMIN_ONLY` isolation (`ADM-INTERNAL-SOP-SECRET` returns 0 public hits), live policy publish/citation refresh, and expired-discount refusal in `tests/v3-enterprise-intelligence.test.mjs`.
- **PROVIDER-VERIFIED / SIMULATED**: Local deterministic BM25/synonym retrieval active (`$0.00` spend).
- **BLOCKED / NOT DONE**: Paid external vector embedding API calls (`AI_EMBEDDINGS_ENABLED="false"` by default until founder approves provider and spend ceiling).
