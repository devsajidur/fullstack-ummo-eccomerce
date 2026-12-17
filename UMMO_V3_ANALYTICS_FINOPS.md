# UMMO V3 — ANALYTICS, SEO, OPERATIONS, SECURITY & FINOPS GOVERNANCE (GATE 33)

## 1. Reconciled Admin Analytics (`api/_services/analyticsFinOpsAndCrmService.js` + `AdminAnalyticsFinOpsTab.jsx`)
- **Backend Endpoint**: `GET /api/v1/admin/analytics-finops` (Owner-Admin protected).
- **Financial Reconciliation**:
  - Computes `grossRevenueUsd`, `netActiveRevenueUsd` (excluding `CANCELLED`), `verifiedPaidRevenueUsd` (`paymentStatus === "PAID"`), `paymentsCollectionReconciledPaidUsd` (cross-checked directly against `payments` documents), `refundedRevenueUsd`, and `averageOrderValueUsd` (AOV).
  - **Gross Margin Guardrail**: `grossMargin` is reported **only** when ordered SKUs carry verified `costPrice` metadata (`hasVerifiedCostData`); otherwise explicitly withheld rather than estimated.
- **First-Party Consent-Aware Funnel (`POST /api/v1/analytics/signal`)**:
  - Filters crawler/audit User-Agents (`Googlebot`, `Lighthouse`, `HeadlessChrome`, `WhatsApp`, `facebookexternalhit`), respects customer `analyticsOptOut`, strips all customer PII, deduplicates via `idempotencyKey`, and aggregates `PRODUCT_VIEW -> ADD_TO_CART -> CHECKOUT_START -> Active Orders` plus `topZeroResultQueries`.

## 2. Infrastructure Tier & FinOps Governance
| Service | Current Tier / Usage | Commercial & Scaling Boundaries | V3 Cost Control Active |
| :--- | :--- | :--- | :--- |
| **Vercel** | Single consolidated serverless router (`api/index.js`, 1/12 functions used). | Vercel Hobby is restricted to non-commercial personal/preview use; commercial storefront operation requires **Vercel Pro ($20/mo/seat)**. | Zero cron/background polling loops; chunked bulk imports avoid serverless timeout retries. |
| **MongoDB Atlas** | `ummo_ecommerce` on MongoDB `8.0.40` (`orders: 10, payments: 4, users: 7`). | M0 Free Tier caps storage at `512 MB` and `500` connections; upgrade to Flex/M10 when storage exceeds `400 MB`. | Pooled singleton client (`maxPoolSize: 10`), 3s read cache, bounded query limits (`limit(200)`). |
| **Cloudinary** | `wxjt7d8q` signed product/banner CDN. | Free plan provides 25 monthly credits across storage, bandwidth, and transformations. | `f_auto,q_auto` transforms, lazy loading (`loading="lazy"`), 5MB upload cap, server-only signing. |
| **AI / RAG** | Grounded deterministic NLU + local BM25/synonym RAG. | External LLM/Embedding APIs incur per-token charges if enabled. | `AI_PROVIDER_ENABLED="false"` & `AI_EMBEDDINGS_ENABLED="false"` by default (**$0.00 spend**); `$5.00/mo` & `50,000` daily token cap configured. |
| **WhatsApp Cloud API** | Transactional outbox + manual copy fallback. | Official Meta Cloud API charges per template conversation upon live activation. | `WHATSAPP_CLOUD_API_ENABLED="false"` & `WHATSAPP_BUDGET_APPROVED="false"` by default (**$0.00 spend**). |

## 3. Verification Classification
- **IMPLEMENTED & TESTED**: Reconciled financial metrics, bot-filtered first-party signals, zero-result search tracking, dependency/RBAC checks, and isolated backup/restore drill (`scripts/v3-migration-dry-run.mjs`).
- **PROVIDER-VERIFIED**: MongoDB Atlas `8.0.40` connectivity & read-only collection audit.
- **SIMULATED / BLOCKED**: Paid AI and WhatsApp providers remain disabled at `$0.00` spend until explicit founder authorization.
