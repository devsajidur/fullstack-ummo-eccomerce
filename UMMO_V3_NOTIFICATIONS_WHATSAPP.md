# UMMO V3 — EVENT-DRIVEN NOTIFICATIONS, WHATSAPP & SAFE FALLBACKS (GATE 27)

## 1. Transactional Outbox & Worker Architecture
- **Engine**: `api/_services/waitlistAndNotificationService.js` (`triggerRestockNotificationsForVariant`, `dispatchNotificationOutboxBatch`, `verifyWhatsAppWebhookSignature`).
- **Outbox Fields**: `jobId`, `eventId`, `waitlistId`, `recipientKey`, `channel` (`IN_APP | EMAIL | WHATSAPP`), `templateId` (`RESTOCK_ALERT`, `ORDER_CONFIRMATION`, `ORDER_DISPATCHED`, `DELIVERY_UPDATE`, `REFUND_UPDATE`, `PRICE_DROP_ALERT`, `OPTIONAL_PROMOTION`), `templateVersion` (`3.0`), `payload`, `idempotencyKey`, `status`, `attemptCount`, `lockedBy`, `lockedUntil`, `nextAttemptAt`, `expiresAt`, `providerMessageId`, `manualFallbackText`, and `lastError`.
- **Serverless-Safe Locking & Deduplication**:
  - Workers claim jobs using durable shared-state leases (`lockedBy`, `lockedUntil`) rather than volatile process memory.
  - Pre-send checks verify: (a) subscription has not expired or opted out (`SUPPRESSED_OPT_OUT`), and (b) the restocked variant has not sold out again (`SOLD_OUT_SUPPRESSED`).
  - Transient errors schedule exponential backoff (`2^attempt * 30s` -> `FAILED_RETRYABLE`) and move exhausted jobs to `DEAD_LETTER`.

## 2. WhatsApp Business Platform Safety & Manual Fallback
- **Zero Unauthorized Live Sending**: `isWhatsAppCloudApiLiveEnabled()` requires `WHATSAPP_CLOUD_API_ENABLED="true"`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, and `WHATSAPP_BUDGET_APPROVED="true"`.
- **Safe Fallback Mode**: When unconfigured/disabled (default), jobs transition to `DISABLED_PROVIDER` without contacting real recipients and generate an approved `manualFallbackText` with a 1-click **Copy Manual Message** action in `AdminWaitlistDemandTab.jsx`.
- **Webhook Verification**: `/api/v1/webhooks/whatsapp` enforces constant-time HMAC-SHA256 verification of `X-Hub-Signature-256` against `WHATSAPP_APP_SECRET` (returning `401 WEBHOOK_SIGNATURE_INVALID` on forged/unconfigured calls).

## 3. Verification Classification
- **IMPLEMENTED**: Transactional outbox, lease-based worker batch dispatcher, exponential backoff, dead-lettering, pre-send opt-out/stock re-checks, manual copy fallback, and WhatsApp HMAC webhook verifier.
- **TESTED**: Duplicate stock event deduplication, simulated worker failure/restart recovery, opt-out suppression, and forged vs valid WhatsApp webhook signature tests (`tests/v3-enterprise-intelligence.test.mjs`).
- **PROVIDER-VERIFIED**: None for live Meta WhatsApp Cloud API (intentionally disabled; `$0.00` spent).
- **SIMULATED**: `EMAIL_TEST_RECORDER` and `WHATSAPP_SAFE_FALLBACK_MANUAL` outbox modes.
- **BLOCKED (External Credentials / Founder Approval)**: Live Meta WhatsApp Cloud API delivery requires official Meta Business Account credentials, approved template IDs, and founder budget approval (`WHATSAPP_BUDGET_APPROVED=true`).
- **NOT DONE**: Unofficial personal-WhatsApp scraping/automation (strictly prohibited by policy).
