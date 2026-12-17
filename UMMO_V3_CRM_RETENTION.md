# UMMO V3 — CUSTOMER SERVICE, RETENTION & CUSTOMER LIFECYCLE (GATE 31 & GATE 32)

## 1. Unified Support, RMA & Customer Privacy Lifecycle (Gate 31)
- **Backend Endpoints**: `/api/v1/support/tickets` (`GET`, `POST`, `PATCH`), `/api/v1/privacy/my-data` (`GET`), `/api/v1/messages` (auto-linked to `support_tickets`), and `/api/v1/reviews` (Verified-Buyer badge + XSS moderation).
- **Customer Self-Service UI**: `src/components/profile/ProfileSupportAndPrivacyTab.jsx` mounted inside `src/pages/ProfilePage.jsx` (`?tab=support`).
  - **Support & RMA Tickets**: Create and track support/exchange/RMA tickets linked to `orderId` with explicit consent, SLA target (`4h` Urgent / `12h` High / `24h` Medium), status (`OPEN`, `IN_PROGRESS`, `WAITING_CUSTOMER`, `RMA_APPROVED`, `RESOLVED`, `CLOSED`), and threaded replies. Customers can view only their own tickets (`userUid` / `email` ownership enforced server-side).
  - **Waitlist & On-Site Alerts**: View active restock subscriptions, read delivered on-site restock notifications, and withdraw consent (`Opt Out`) in one click.
  - **Privacy & Communications Controls**: Toggle anonymous first-party analytics opt-out (`ummo_analytics_opt_out`) and download a complete personal account data export (`JSON`) covering profile, addresses, orders, waitlists, and support tickets.
- **Verified-Buyer Product Reviews**: `isVerifiedBuyerForProduct()` checks non-cancelled customer orders before awarding `verifiedBuyer: true` in `api/_routes/customerAndInboxRoutes.js` and displaying the **Verified Buyer** badge in `src/components/shopsingle/Reviews.jsx`.
- **Financial & Loyalty Guardrail**: No unapproved loyalty-point financial liabilities or spam abandoned-cart claims were enabled (`$0.00` unapproved liability).

## 2. Advanced Discovery, Side-by-Side Compare & International Trust (Gate 32)
- **Typo-Tolerant & Banglish/Bangla Search**: `src/utils/smartSearchAndCompare.js` (`searchCatalogWithTypoAndSynonyms`) powers `Header.jsx`, `SearchOpan.jsx`, and `src/slices/productSlice.js` (`/shop?q=...`), resolving 1-edit-distance typos (`sneekers` -> `Sneakers`) and Banglish/Bangla terms (`juta`/`জুতা`, `jama`/`জামা`, `ghori`/`ঘড়ি`, `bag`/`ব্যাগ`, `attar`/`পারফিউম`).
- **Product Comparison Matrix**: `src/components/shop/ProductCompareDrawer.jsx` lets customers compare up to 4 items side-by-side (effective `$ USD` price, active discount, live stock, brand/category, rating, and warranty).
- **Grounded Shipping & Payment Disclosure**: Shipping estimates (`2–4 business days`, free `>= $150.00 USD`) and active payment methods reflect real backend rules without advertising unconfigured international gateways.

## 3. Verification Classification
- **IMPLEMENTED & TESTED**: Unified support tickets, AI chat escalation handoff, verified-buyer review checks, typo/Banglish search, side-by-side product comparison, and personal data JSON export.
- **SIMULATED / BLOCKED / NOT DONE**: External courier tracking webhooks and loyalty point financial accrual intentionally withheld pending provider integration and founder financial policy sign-off.
