# UMMO V3 — AI ADMIN CONTROL CENTER & CONTENT COPILOT (GATE 30)

## 1. Functional Modules (`src/components/admin/AdminAiControlCenterTab.jsx`)
Strictly restricted to verified **Owner Admin** (`requireOwnerAdmin` on `/api/v1/admin/ai-center*` + `ownerOnly: true` in `AdminNavigationShell.jsx`; Demo Admin and Customers receive `HTTP 403`).

1. **Knowledge Center**: Create, edit, publish, unpublish (`DRAFT` / `ARCHIVED`), and re-index EN/BN knowledge documents with `PUBLIC`, `CUSTOMER_AUTH`, and `ADMIN_ONLY` access levels, version counters, and SHA-256 checksums.
2. **AI Evaluation Lab**: One-click mobile-friendly runner executing the 8 seeded accuracy & security regression cases (`POST /api/v1/admin/ai-center/evaluate`).
3. **AI Content Studio**: Generates grounded EN/BN titles, descriptions, feature bullets, image alt text, and SEO metadata strictly from structured product attributes (`POST /api/v1/admin/ai-center/content-draft`). Requires explicit Admin review and click on **Approve & Apply Bilingual Metadata** (`autoMutatedCatalog: false`).
4. **Conversation Inbox & Commerce Event Monitor**: Displays chat transcripts, token estimates, and live `commerce_events` (`PRODUCT_CREATED`, `PRICE_CHANGED`, `VARIANT_STOCK_CHANGED`, `POLICY_PUBLISHED`, `WAITLIST_REQUESTED`).
5. **Automation Rules, FinOps & Immutable Audit Log**: Displays daily token budget (`50,000`), monthly spend cap (`$5.00 USD`, actual external spend `$0.00 USD`), AI Outage fallback toggle, locked WhatsApp Cloud API status, and immutable `audit_logs` recording actor email, action, timestamp, and summary.

## 2. Verification Classification
- **IMPLEMENTED**: Complete mobile-operable 5-panel AI & Automation Admin Control Center and backend APIs.
- **TESTED**: Knowledge publication, 8-case Evaluation Lab execution, Content Draft non-mutation contract, RBAC `403` isolation for Demo/Customer callers, and mobile (`390px`) Playwright E2E operation.
- **PROVIDER-VERIFIED / SIMULATED / BLOCKED / NOT DONE**: Grounded deterministic Content Copilot active at `$0.00` cost; external LLM API generation remains disabled until founder budget approval.
