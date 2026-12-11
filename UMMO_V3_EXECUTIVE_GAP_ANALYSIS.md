# UMMO V3 — EXECUTIVE GAP ANALYSIS & DISCREPANCY RESOLUTION

## 1. Repository Baseline Truth (Gate 23.1)
- **Repository**: `https://github.com/devsajidur/fullstack-ummo-eccomerce.git`
- **Production Main Baseline**: Commit `03f61f5` (`main` / `origin/main`)
- **Isolated V3 Feature Branch**: `feature/ummo-enterprise-commerce-v3` (Production promotion hold active — `main` untouched)
- **Database**: MongoDB Atlas `ummo_ecommerce` (MongoDB `8.0.40-patch` Enterprise)
- **Serverless Topology**: Consolidated single Vercel Serverless entrypoint (`api/index.js`) with modular `_routes/` and `_services/` (1/12 Vercel Hobby function budget used).

## 2. Documentation & Prior-Release Discrepancies Resolved
| Area | Previous Guide / Legacy Reports | Actual Repository Truth Found | V3 Resolution Applied |
| :--- | :--- | :--- | :--- |
| **Public Demo Admin** | Guide mentioned public demo admin; V2 reports claimed public admin shortcuts were removed; Founder Decision Point #6 requires isolating/removing public admin entry to AI/private features. | `DEMO_ADMIN_ENABLED` in `api/security.js` defaults to `false` unless explicitly set `"true"` in env; `isDemoAdminBlockedRequest` fails closed (`403 DEMO_READ_ONLY`) on unallowlisted routes. | Kept `DEMO_ADMIN_ENABLED="false"` by default; physically isolated all V3 Bulk Import, Waitlist Demand, Outbox, AI Control Center, and FinOps endpoints + UI tabs (`ownerOnly: true`) from any demo token (`403 DEMO_READ_ONLY` / `OWNER_ADMIN_REQUIRED`). |
| **Bilingual EN/BN vs Pure-English Gate** | An earlier V2 test (`tests/security-and-mongodb.test.mjs`) banned Bengali characters and `TRANSLATIONS.bn`. | V3 Gates 24, 26, 29, 32, and 34 explicitly require EN/BN bilingual product fields, Bangla/Banglish AI assistant, and EN/BN UI flows while prohibiting silent USD-to-BDT conversion. | Restored bilingual `TRANSLATIONS.en` + `TRANSLATIONS.bn` and `EN / বাংলা` switcher while enforcing strict `$ USD` currency non-conversion (`CURRENCY_POLICY.allowSilentConversion = false`). |
| **Sale Card Timers** | Legacy guide referenced `react-countdown`; Gate 25.5 prohibits ticking or static timers on listing cards. | `src/components/layout/common/Product.jsx` renders only crossed-out prior price, effective price, and `-% OFF` badge; live countdown renders only on `ProductDetails.jsx`. | Verified and preserved strict Gate 25.5 compliance across all listing cards. |
| **Test Isolation** | `tests/security-and-mongodb.test.mjs` previously executed mutating tests against live `ummo_ecommerce`, colliding with live `security_guard` and `deletedIds: ["1"]`. | Live Atlas had `orders: 10, payments: 4, users: 7, store_config: 2`. | Built `api/_services/inMemoryMongoMock.js`; live Atlas test performs strictly read-only `ping`/`countDocuments`, while all mutating tests run in disposable isolated memory (`0` production mutations). |

## 3. Status Classification Matrix
- **IMPLEMENTED**: Gates 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, and 34 modular backend services, API routes, and responsive EN/BN UI components on `feature/ummo-enterprise-commerce-v3`.
- **TESTED**: Isolated unit, integration, RBAC, SSRF/prompt-injection negative tests, 115-row chunked bulk import + rollback, variant stockout/restock outbox cycle, and backup/restore drill.
- **PROVIDER-VERIFIED**: MongoDB Atlas `8.0.40` read-only ping, connection pooling, and collection inspection (`ummo_ecommerce`).
- **SIMULATED**: WhatsApp Business Cloud API outbox recording & manual fallback (`DISABLED_PROVIDER`), Email notification test recorder (`SIMULATED_TEST`), Stripe/SSLCommerz webhook/IPN test harnesses, and AI outage FAQ fallback mode (`FALLBACK_FAQ_MODE`).
- **BLOCKED (External Credentials / Founder Authorization)**:
  - Live Meta WhatsApp Cloud API sending (`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, approved Meta templates, and `WHATSAPP_BUDGET_APPROVED` not provisioned per zero-spend directive).
  - External paid LLM/Embedding API inference (`AI_PROVIDER_ENABLED=false` & `AI_EMBEDDINGS_ENABLED=false` by default per FinOps zero-spend cap).
  - Live production deployment / merge to `main` (held pending explicit founder sign-off).
- **NOT DONE**: Silent USD-to-BDT currency relabeling or historical order total conversion (intentionally prohibited by Gate 23.8 & Founder Decision Point #1).
