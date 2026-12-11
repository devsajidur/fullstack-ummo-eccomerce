# UMMO V3 — VARIANT-SPECIFIC OUT-OF-STOCK WAITLIST & CONSENT (GATE 26)

## 1. Implementation Architecture
- **Backend Service & Routes**: `api/_services/waitlistAndNotificationService.js` + `api/_routes/v3CatalogWaitlistAndNotificationRoutes.js` (`/api/v1/waitlist`, `/api/v1/waitlist/my`, `/api/v1/waitlist/opt-out`, `/api/v1/admin/waitlist-demand`).
- **Storefront UI**: `src/components/shopsingle/details/VariantWaitlistModal.jsx` + variant-specific stock resolver in `src/components/shopsingle/ProductDetails.jsx` and `src/utils/productVariants.js`.
- **Admin Demand Console**: `src/components/admin/AdminWaitlistDemandTab.jsx` + Customer Self-Service Management in `src/components/profile/ProfileSupportAndPrivacyTab.jsx`.

## 2. Functional & Privacy Guarantees
1. **Per-Variant Stock Truth**: When `Black / L` has `stock <= 0`, `Add to Cart` and `Buy Now` are removed for `Black / L` and replaced by `Notify Me When Available`, while `Blue / M` (`stock > 0`) continues purchasing normally. Server-side `validateAndBuildServerOrder()` re-checks variant stock immediately before order confirmation to block overselling.
2. **Separate Explicit Consent**:
   - `restockConsent` (Required transactional restock alert opt-in)
   - `marketingConsent` (Optional promotional opt-in — defaults strictly to `false`; never bundled with restock alerts)
   - Immutable `consent_records` persist `consentVersion` (`UMMO_CONSENT_V3.0`), `consentText`, `grantedAt`, `source`, `channels`, and `withdrawnAt`.
3. **PII Encryption & Retention**: Raw WhatsApp phone (`+880...`) and email are encrypted at rest using AES-256-GCM (`v3gcm:...`), keyed deterministically via `subjectHash` for idempotent spam prevention, displayed masked (`+8801****78`), and assigned a 90-day retention expiry (`expiresAt`).
4. **Non-Reservation Terms**: Both UI and notification templates explicitly state that a waitlist request is not a reservation, preorder, payment obligation, or guaranteed price.

## 3. Verification Classification
- **IMPLEMENTED**: Full variant waitlist submission, math challenge & rate-limit abuse guard, AES-256-GCM contact encryption, opt-out withdrawal, and Admin Demand Console + PII-free CSV export.
- **TESTED**: `Gate 25, 26 & 27` integration test (`tests/v3-enterprise-intelligence.test.mjs`) + Playwright mobile (`390px`) & desktop (`1440px`) browser E2E flow.
- **PROVIDER-VERIFIED / SIMULATED / BLOCKED / NOT DONE**: On-site delivery verified end-to-end; external WhatsApp/SMTP live messaging remains disabled until provider credentials and budget are approved.
