# UMMO V3 — PRODUCT DETAILS, UNIVERSAL SHARING & SEO-READY MEDIA (GATE 25)

## 1. Universal Privacy-Safe Product Sharing
- **Component**: `src/components/shopsingle/details/ProductShareSheet.jsx` + `buildSafeProductShareUrl()` in `src/utils/smartSearchAndCompare.js`.
- **Features**:
  - Uses Mobile Native Web Share API (`navigator.share`) on supported Android/iOS browsers with automatic accessible modal fallback offering **Copy Canonical Link**, **WhatsApp Share**, **Facebook Share**, and **Messenger Share**.
  - Generates permanent canonical URLs (`/shop/:id`) with an optional toggle to include non-sensitive variant deep-link parameters (`?size=L&color=Black`).
  - Strips and never exposes authentication tokens, user UIDs, emails, or cart state.

## 2. Single-Product Page, Media & Sale Card Upgrades
- **Deep-Link Variant Hydration**: `src/components/shopsingle/ProductDetails.jsx` reads `?size=...&color=...` query parameters on load and selects the exact variant, updating SKU, price, and variant-specific stock availability immediately.
- **Media Gallery**: `src/components/shopsingle/details/ProductImageGallery.jsx` adds click-to-zoom toggle, explicit `width`/`height` attributes, descriptive `alt` text (`product.imageAlt || product.title`), lazy-loaded thumbnails (`loading="lazy"`), and optional product `videoUrl` playback.
- **Specifications, Care, Delivery & Warranty**: Dedicated tabs display grounded shipping zones/estimates (`2–4 business days`, free shipping `>= $150.00 USD`), care instructions, 30-day return eligibility, and authenticity warranty.
- **Sale Card Compliance (Gate 25.5)**: Listing cards (`src/components/layout/common/Product.jsx`) display only valid crossed-out regular price, active discounted price, and `-% OFF` badge—zero ticking or static countdown badges appear on listing cards.
- **Per-Item Messages**: Optional per-product customer messages (max 500 chars, XSS-sanitized) and distinct cart lines per variant/message combination remain 100% intact.

## 3. Server-Visible Bot OpenGraph & Schema.org Structured Data
- **Server Renderer**: `api/_services/seoService.js` + `api/_routes/seoAndHealthRoutes.js` + `vercel.json` crawler rewrite (`WhatsApp`, `facebookexternalhit`, `Facebot`, `Messenger`, `Twitterbot`, `TelegramBot`, `LinkedInBot`, `Discordbot`, `Slackbot`, `Pinterest`, `Googlebot`, `bingbot`, `Applebot`).
- **Structured Data**: Server-rendered HTML includes `og:title`, `og:description`, `og:image`, `og:url`, `twitter:card`, `link[rel="canonical"]`, and JSON-LD `Product` + `Offer` (`priceCurrency: "USD"`, variant-accurate `InStock` / `OutOfStock` availability, `OfferShippingDetails`, and 30-day `MerchantReturnPolicy`).

## 4. Verification Classification
- **IMPLEMENTED**: `ProductShareSheet.jsx`, upgraded `ProductDetails.jsx`, `ProductImageGallery.jsx`, `seoService.js`, and `vercel.json`.
- **TESTED**: Verified canonical URL cleanliness and variant `InStock` vs `OutOfStock` bot HTML rendering in `tests/v3-enterprise-intelligence.test.mjs` + baseline SEO sitemap tests.
- **PROVIDER-VERIFIED / SIMULATED / BLOCKED / NOT DONE**: Crawler User-Agent HTML responses verified locally via `/api/v1/seo-product`; live social-platform scraper cache refresh applies only after founder merges to `main`.
