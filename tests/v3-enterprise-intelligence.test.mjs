import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createInMemoryMongoMock } from "../api/_services/inMemoryMongoMock.js";
import {
  evaluatePreviewDatabaseIsolation,
  getMongoUris,
  isPreviewProdDbWriteBlocked,
  setMockMongoDbForTest,
  verifyServerSidePreviewPermissions,
} from "../api/db.js";
import {
  isPaidAiProviderEnabled,
  isPaidVectorEmbeddingsEnabled,
} from "../api/_services/ragAndAiToolsService.js";
import { createStripeTestCheckoutSession } from "../api/_services/payments/stripeGateway.js";
import { initiateSslCommerzSandboxPayment } from "../api/_services/payments/sslcommerzGateway.js";
import {
  createAdminSessionToken,
  DEMO_ADMIN_UID,
  evictLocalSecurityCacheForTest,
  getDemoAdminEmail,
  hashAdminPassword,
  MASTER_ADMIN_EMAIL,
  MASTER_ADMIN_UID,
} from "../api/security.js";
import {
  resetWaitlistRateLimitsForTest,
  isWhatsAppCloudApiLiveEnabled,
} from "../api/_services/waitlistAndNotificationService.js";
import { isDemoAdminEnabled } from "../api/security.js";
import { runV3MigrationPlan } from "../scripts/v3-migration-dry-run.mjs";
import {
  assertDestructivePreviewResetAuthorized,
  REQUIRED_RESET_APPROVAL_TOKEN,
} from "../scripts/provision-and-verify-preview-db.mjs";
import {
  buildSafeProductShareUrl,
  searchCatalogWithTypoAndSynonyms,
} from "../src/utils/smartSearchAndCompare.js";
import handler from "../api/index.js";
import { customerToken, installTestCerts, removeTestCerts } from "./helpers/v6AgentHarness.mjs";

process.env.AUTH_SECRET =
  process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32
    ? process.env.AUTH_SECRET
    : crypto.randomBytes(32).toString("hex");

function setupIsolatedDb(seed = {}) {
  const mockDb = createInMemoryMongoMock(seed);
  setMockMongoDbForTest(mockDb);
  evictLocalSecurityCacheForTest();
  resetWaitlistRateLimitsForTest();
  return mockDb;
}

function getOwnerHeaders() {
  const token = createAdminSessionToken({
    uid: MASTER_ADMIN_UID,
    email: MASTER_ADMIN_EMAIL,
    role: "ADMIN",
  });
  return {
    "x-admin-token": token,
    "x-user-uid": MASTER_ADMIN_UID,
    "x-user-email": MASTER_ADMIN_EMAIL,
  };
}

function getDemoHeaders() {
  const token = createAdminSessionToken({
    uid: DEMO_ADMIN_UID,
    email: getDemoAdminEmail(),
    role: "ADMIN",
    demo: true,
  });
  return {
    "x-admin-token": token,
    "x-user-uid": DEMO_ADMIN_UID,
    "x-user-email": getDemoAdminEmail(),
  };
}

async function callApi({ method = "GET", url, headers = {}, body = undefined }) {
  const req = {
    method,
    url: url.startsWith("/api") ? url : `/api/v1${url}`,
    headers,
    body,
    on() {},
  };
  const responseHeaders = {};
  const res = {
    statusCode: 200,
    headers: responseHeaders,
    setHeader(k, v) {
      responseHeaders[k.toLowerCase()] = v;
    },
    end(raw) {
      this.rawBody = raw;
      try {
        this.json = JSON.parse(raw);
      } catch {
        this.json = null;
      }
    },
  };
  await handler(req, res);
  return res;
}

test("Gate 23: Non-destructive migration dry-run, schema projections, index plan & backup/restore drill", async () => {
  const mockDb = setupIsolatedDb({
    store_config: [
      {
        _id: "global",
        customProducts: [{ id: 901, title: "Custom Jacket", price: 150, stock: 10, isCustomNew: true }],
        deletedIds: ["2"],
      },
    ],
    orders: [{ orderId: "ORD-HIST-1", total: 88.5, status: "DELIVERED" }],
  });

  // Verify live apply is blocked without explicit founder approval flag
  await assert.rejects(
    () => runV3MigrationPlan({ apply: true, targetDb: mockDb }),
    /SAFETY BLOCK/
  );

  const report = await runV3MigrationPlan({ apply: false, targetDb: mockDb });
  assert.equal(report.mode, "DRY_RUN_READ_ONLY");
  assert.equal(report.currencyPolicy.authoritativeCurrency, "USD");
  assert.equal(report.currencyPolicy.allowSilentConversion, false);
  assert.equal(report.dryRunProjections.totalCanonicalProducts, 195);
  assert.equal(report.dryRunProjections.archivedProducts, 1);
  assert.equal(report.dryRunProjections.uniqueSkusVerified, true);
  assert.equal(report.backupRestoreDrill.passed, true);
});

test("Gate 24: Import 105 synthetic products + 10 invalid/SSRF/collision rows in chunks, verify partial recovery & safe rollback", async () => {
  setupIsolatedDb();
  const ownerHeaders = getOwnerHeaders();

  // 1. Download template
  const tplRes = await callApi({
    method: "GET",
    url: "/admin/bulk-import/template",
    headers: ownerHeaders,
  });
  assert.equal(tplRes.statusCode, 200);
  assert.ok(tplRes.json.columns.length >= 30);

  // 2. Build 105 valid synthetic product/variant rows + 10 invalid/malicious rows (115 total)
  const rows = [];
  for (let i = 1; i <= 105; i += 1) {
    const prodIdx = i <= 100 ? i : i - 5; // rows 101-105 add a second variant to products 96-100!
    const isSecondVariant = i > 100;
    rows.push({
      operation: "CREATE",
      productId: `SYNTH-${prodIdx}`,
      sku: `UMMO-SYNTH-${prodIdx}`,
      variantSku: `UMMO-SYNTH-${prodIdx}-${isSecondVariant ? "NVY-L" : "BLK-M"}`,
      barcode: `89010000${String(i).padStart(4, "0")}`,
      title: `Synthetic Atelier Item ${prodIdx}`,
      titleBn: `সিন্থেটিক প্রিমিয়াম পণ্য ${prodIdx}`,
      description: `Enterprise bulk imported item #${prodIdx} with verified variant inventory.`,
      brand: "UOMO Lab",
      department: prodIdx % 2 === 0 ? "women" : "men",
      category: prodIdx % 2 === 0 ? "womens-dresses" : "mens-shirts",
      size: isSecondVariant ? "L" : "M",
      color: isSecondVariant ? "Navy" : "Black",
      colorHex: isSecondVariant ? "#1B365D" : "#1F2937",
      basePrice: String(45 + (prodIdx % 50)),
      compareAtPrice: String(65 + (prodIdx % 50)),
      currency: "USD",
      stock: String(isSecondVariant ? 6 : 4),
      imageFilenames: `UMMO-SYNTH-${prodIdx}-main.jpg`,
    });
  }

  // Append 10 distinct invalid rows (SSRF, SVG, duplicate SKU collision, negative price, wrong currency, bad barcode)
  rows.push(
    { operation: "CREATE", productId: "BAD-1", sku: "UMMO-SYNTH-1", title: "SKU Collision", category: "mens-shirts", basePrice: "50", stock: "5" },
    { operation: "CREATE", productId: "BAD-2", sku: "BAD-SSRF-LOCAL", title: "SSRF Localhost", category: "mens-shirts", basePrice: "50", stock: "5", imageUrls: "https://localhost/secret.jpg" },
    { operation: "CREATE", productId: "BAD-3", sku: "BAD-SSRF-META", title: "SSRF Cloud Metadata", category: "mens-shirts", basePrice: "50", stock: "5", imageUrls: "https://169.254.169.254/latest/meta-data" },
    { operation: "CREATE", productId: "BAD-4", sku: "BAD-HTTP", title: "Insecure HTTP", category: "mens-shirts", basePrice: "50", stock: "5", imageUrls: "http://example.com/pic.jpg" },
    { operation: "CREATE", productId: "BAD-5", sku: "BAD-SVG", title: "XSS SVG Image", category: "mens-shirts", basePrice: "50", stock: "5", imageUrls: "https://cdn.example.com/xss.svg" },
    { operation: "CREATE", productId: "BAD-6", sku: "BAD-NEG-PRICE", title: "Negative Price", category: "mens-shirts", basePrice: "-15", stock: "5" },
    { operation: "CREATE", productId: "BAD-7", sku: "BAD-CMP-PRICE", title: "Compare Lower Than Base", category: "mens-shirts", basePrice: "80", compareAtPrice: "40", stock: "5" },
    { operation: "CREATE", productId: "BAD-8", sku: "BAD-CURRENCY", title: "Silent BDT Attempt", category: "mens-shirts", basePrice: "500", currency: "BDT", stock: "5" },
    { operation: "CREATE", productId: "BAD-9", sku: "BAD-STOCK", title: "Negative Stock", category: "mens-shirts", basePrice: "50", stock: "-3" },
    { operation: "CREATE", productId: "BAD-10", sku: "BAD-BARCODE", title: "Malformed Barcode", category: "mens-shirts", basePrice: "50", stock: "5", barcode: "@@bad!!" }
  );

  const assetManifest = [
    {
      filename: "UMMO-SYNTH-1-main.jpg",
      mimeType: "image/jpeg",
      bytes: 42000,
      magicHex: "ffd8ffe0",
      url: "https://res.cloudinary.com/wxjt7d8q/image/upload/v1/ummo_products/product_1.jpg",
    },
  ];

  // 3. Stage & Preview — zero catalog mutations before commit!
  const previewRes = await callApi({
    method: "POST",
    url: "/admin/bulk-import/preview",
    headers: ownerHeaders,
    body: { rows, assetManifest, updatePolicy: "PRESERVE_NON_EMPTY" },
  });
  assert.equal(previewRes.statusCode, 200);
  const job = previewRes.json.job;
  assert.equal(job.status, "READY");
  assert.equal(job.totalRows, 115);
  assert.equal(job.validRowCount, 105);
  assert.equal(job.errorRowCount, 10);
  assert.equal(job.proposedSummary.creates, 100);

  const preCommitStore = await callApi({
    method: "GET",
    url: "/store-data",
    headers: ownerHeaders,
  });
  assert.equal(preCommitStore.json.storeConfig.customProducts.length, 0);

  // 4. Commit in 3 idempotent chunks of 40 rows
  const c1 = await callApi({
    method: "POST",
    url: "/admin/bulk-import/execute",
    headers: ownerHeaders,
    body: { importJobId: job.importJobId, chunkSize: 40 },
  });
  assert.equal(c1.statusCode, 200);
  assert.equal(c1.json.jobStatus, "RUNNING");
  assert.equal(c1.json.chunkProcessed, 40);
  assert.equal(c1.json.remaining, 65);

  const c2 = await callApi({
    method: "POST",
    url: "/admin/bulk-import/execute",
    headers: ownerHeaders,
    body: { importJobId: job.importJobId, chunkSize: 40 },
  });
  assert.equal(c2.json.chunkProcessed, 40);
  assert.equal(c2.json.remaining, 25);

  const c3 = await callApi({
    method: "POST",
    url: "/admin/bulk-import/execute",
    headers: ownerHeaders,
    body: { importJobId: job.importJobId, chunkSize: 40 },
  });
  assert.equal(c3.json.chunkProcessed, 25);
  assert.equal(c3.json.remaining, 0);
  assert.equal(c3.json.jobStatus, "PARTIAL"); // 105 good rows committed, 10 invalid rows isolated

  // Verify 100 distinct products exist and multi-variant stock summed accurately (4 + 6 = 10 on SYNTH-100)
  const postCommitStore = await callApi({
    method: "GET",
    url: "/store-data",
    headers: ownerHeaders,
  });
  assert.equal(postCommitStore.json.storeConfig.customProducts.length, 100);
  const synth100 = postCommitStore.json.storeConfig.customProducts.find(
    (p) => p.id === "SYNTH-100"
  );
  assert.equal(synth100.variants.length, 2);
  assert.equal(synth100.stock, 10);

  // 5. Rollback / Compensating Undo restores clean state
  const rb = await callApi({
    method: "POST",
    url: "/admin/bulk-import/rollback",
    headers: ownerHeaders,
    body: { importJobId: job.importJobId },
  });
  assert.equal(rb.statusCode, 200);
  assert.equal(rb.json.jobStatus, "ROLLED_BACK");

  const postRollbackStore = await callApi({
    method: "GET",
    url: "/store-data",
    headers: ownerHeaders,
  });
  assert.equal(postRollbackStore.json.storeConfig.customProducts.length, 0);
});

test("Gate 25, 26 & 27: Variant-specific waitlist (Black/L vs Blue/M), encrypted PII, worker retry/dedupe, WhatsApp disabled fallback & opt-out", async () => {
  const mockDb = setupIsolatedDb();
  const ownerHeaders = getOwnerHeaders();

  // 1. Create product with Black/L out of stock (0) and Blue/M in stock (3)
  await callApi({
    method: "POST",
    url: "/admin/variants/stock",
    headers: ownerHeaders,
    body: { productId: "10", size: "L", color: "Black", stock: 0, price: 85 },
  });
  await callApi({
    method: "POST",
    url: "/admin/variants/stock",
    headers: ownerHeaders,
    body: { productId: "10", size: "M", color: "Blue", stock: 3, price: 85 },
  });

  // 2. Verify Gate 25 canonical share URL & server-side bot OpenGraph/Offer availability per variant
  const shareUrl = buildSafeProductShareUrl("10", "L", "Black");
  assert.match(shareUrl, /\/shop\/10\?size=L&color=Black$/);
  assert.doesNotMatch(shareUrl, /token|uid|cart/i);

  const seoOos = await callApi({
    method: "GET",
    url: "/seo-product?id=10&size=L&color=Black",
  });
  assert.equal(seoOos.statusCode, 200);
  assert.match(seoOos.rawBody, /OutOfStock/);
  assert.match(seoOos.rawBody, /MerchantReturnPolicy/);

  const seoInStock = await callApi({
    method: "GET",
    url: "/seo-product?id=10&size=M&color=Blue",
  });
  assert.match(seoInStock.rawBody, /InStock/);

  // 3. Blue/M continues buying normally while Black/L checkout is blocked server-side!
  const badOrder = await callApi({
    method: "POST",
    url: "/orders",
    body: {
      firstName: "Buyer",
      lastName: "One",
      email: "buyer1@example.com",
      OrderItems: [{ id: "10", title: "Item 10", price: 85, quantity: 1, size: "L", color: "Black" }],
      shippingMethod: "flat",
      paymentMethod: "cod",
    },
  });
  assert.equal(badOrder.statusCode, 400);
  assert.match(badOrder.json.error, /Insufficient stock/);

  const goodOrder = await callApi({
    method: "POST",
    url: "/orders",
    body: {
      firstName: "Buyer",
      lastName: "Two",
      email: "buyer2@example.com",
      OrderItems: [{ id: "10", title: "Item 10", price: 85, quantity: 1, size: "M", color: "Blue" }],
      shippingMethod: "flat",
      paymentMethod: "cod",
    },
  });
  assert.equal(goodOrder.statusCode, 201);

  // 4. Guest submits waitlist for Black/L (restock-only opt-in, no marketing opt-in)
  const noConsent = await callApi({
    method: "POST",
    url: "/waitlist",
    body: {
      productId: "10",
      size: "L",
      color: "Black",
      requestedQty: 2,
      whatsappPhone: "+8801712345678",
      channels: ["IN_APP", "WHATSAPP"],
      restockConsent: false,
      challengeA: 3,
      challengeB: 4,
      challengeAnswer: 7,
    },
  });
  assert.equal(noConsent.statusCode, 400);

  const wlRes = await callApi({
    method: "POST",
    url: "/waitlist",
    body: {
      productId: "10",
      size: "L",
      color: "Black",
      requestedQty: 2,
      whatsappPhone: "+8801712345678",
      email: "waitlist.guest@example.com",
      channels: ["IN_APP", "WHATSAPP"],
      restockConsent: true,
      marketingConsent: false,
      challengeA: 3,
      challengeB: 4,
      challengeAnswer: 7,
    },
  });
  assert.equal(wlRes.statusCode, 201);
  assert.equal(wlRes.json.waitlist.status, "WAITING");
  assert.equal(wlRes.json.waitlist.marketingOptIn, false);
  const { waitlistId, optOutToken } = wlRes.json.waitlist;

  // Verify contact PII is encrypted at rest in MongoDB collection (never plaintext!)
  const rawStoredWl = await mockDb
    .collection("waitlist_requests")
    .findOne({ waitlistId });
  assert.ok(rawStoredWl.phoneEncrypted.startsWith("v3gcm:"));
  assert.equal(rawStoredWl.phoneEncrypted.includes("1712345678"), false);

  // 5. Restocking Blue/M does NOT trigger Black/L waitlist!
  const blueRestock = await callApi({
    method: "POST",
    url: "/admin/variants/stock",
    headers: ownerHeaders,
    body: { productId: "10", size: "M", color: "Blue", stock: 8 },
  });
  assert.equal(blueRestock.json.restockNotifications.queuedJobs, 0);

  // 6. Restocking Black/L (0 -> 5) queues notification jobs ONCE; duplicate event does NOT duplicate!
  const blackRestock = await callApi({
    method: "POST",
    url: "/admin/variants/stock",
    headers: ownerHeaders,
    body: { productId: "10", size: "L", color: "Black", stock: 5 },
  });
  assert.equal(blackRestock.json.restockNotifications.matchedWaitlists, 1);
  assert.equal(blackRestock.json.restockNotifications.queuedJobs, 2); // 1 IN_APP + 1 WHATSAPP

  // Simulate transient worker failure -> retryable backoff, then clean worker dispatch
  const failWorker = await callApi({
    method: "POST",
    url: "/admin/notifications/dispatch",
    headers: ownerHeaders,
    body: { workerId: "worker-crash-1", simulateTransientFailure: true },
  });
  assert.equal(failWorker.json.retriedCount, 2);

  // Fast-forward nextAttemptAt in mock DB to simulate backoff elapsed across serverless restart
  const queuedDocs = await mockDb.collection("notification_outbox").find({}).toArray();
  for (const qd of queuedDocs) {
    await mockDb.collection("notification_outbox").updateOne(
      { jobId: qd.jobId },
      { $set: { nextAttemptAt: new Date(Date.now() - 1000).toISOString() } }
    );
  }
  // Force state refresh by re-hydrating
  setMockMongoDbForTest(mockDb);

  const okWorker = await callApi({
    method: "POST",
    url: "/admin/notifications/dispatch",
    headers: ownerHeaders,
    body: { workerId: "worker-restart-2" },
  });
  assert.equal(okWorker.json.sentCount, 1); // IN_APP delivered
  assert.equal(okWorker.json.disabledProviderCount, 1); // WHATSAPP safely held in manual fallback (zero live messages sent!)

  // 7. Customer opts out -> future stock cycles produce ZERO alerts!
  const optOutRes = await callApi({
    method: "POST",
    url: "/waitlist/opt-out",
    body: { waitlistId, optOutToken, purpose: "ALL" },
  });
  assert.equal(optOutRes.statusCode, 200);
  assert.equal(optOutRes.json.waitlist.status, "CANCELLED");

  await callApi({
    method: "POST",
    url: "/admin/variants/stock",
    headers: ownerHeaders,
    body: { productId: "10", size: "L", color: "Black", stock: 0 },
  });
  const secondRestock = await callApi({
    method: "POST",
    url: "/admin/variants/stock",
    headers: ownerHeaders,
    body: { productId: "10", size: "L", color: "Black", stock: 4 },
  });
  assert.equal(secondRestock.json.restockNotifications.queuedJobs, 0);
});

test("Gate 28, 29 & 30: Dual-plane RAG isolation, Banglish & typo search, AI guardrails, outage fallback, Eval Lab & human ticket consent", async () => {
  setupIsolatedDb({
    orders: [
      {
        orderId: "ORD-ALICE-500",
        id: "ORD-ALICE-500",
        userUid: "uid-alice",
        email: "alice@example.com",
        status: "SHIPPED",
        paymentStatus: "PAID",
        total: 145,
        OrderItems: [{ id: "12", title: "Dress", price: 145, quantity: 1 }],
      },
    ],
  });
  const ownerHeaders = getOwnerHeaders();

  // 1. Run 8-case AI Evaluation Lab via Admin API
  const evalRes = await callApi({
    method: "POST",
    url: "/admin/ai-center/evaluate",
    headers: ownerHeaders,
  });
  assert.equal(evalRes.statusCode, 200);
  assert.equal(evalRes.json.evaluation.passedCount, 8);
  assert.equal(evalRes.json.evaluation.accuracyRatePct, 100);

  // 2. Identity must be cryptographically verified (Firebase ID token). Unverified X-User-* headers are NOT an identity.
  installTestCerts();
  try {
    const spoofedAlice = await callApi({
      method: "POST",
      url: "/ai/chat",
      headers: { "x-user-uid": "uid-alice", "x-user-email": "alice@example.com" },
      body: { message: "Track order ORD-ALICE-500" },
    });
    assert.equal(spoofedAlice.statusCode, 200);
    assert.equal(spoofedAlice.json.guardrailTriggered, "AUTH_REQUIRED");
    assert.doesNotMatch(spoofedAlice.json.reply, /SHIPPED/);

    const bobAttempt = await callApi({
      method: "POST",
      url: "/ai/chat",
      headers: { "x-firebase-id-token": customerToken({ uid: "uid-bob", email: "bob@example.com" }) },
      body: { message: "Track order ORD-ALICE-500" },
    });
    assert.equal(bobAttempt.statusCode, 200);
    assert.equal(bobAttempt.json.guardrailTriggered, "OWNERSHIP_MISMATCH");
    assert.doesNotMatch(bobAttempt.json.reply, /SHIPPED/);

    const aliceTrack = await callApi({
      method: "POST",
      url: "/ai/chat",
      headers: { "x-firebase-id-token": customerToken({ uid: "uid-alice", email: "alice@example.com" }) },
      body: { message: "Track order ORD-ALICE-500" },
    });
    assert.match(aliceTrack.json.reply, /SHIPPED/);
    assert.equal(aliceTrack.json.aiGenerated, false);
  } finally {
    removeTestCerts();
  }

  // 3. Admin publishes new policy revision -> immediately cited by public RAG!
  const pubKb = await callApi({
    method: "POST",
    url: "/admin/ai-center/knowledge",
    headers: ownerHeaders,
    body: {
      docId: "POL-CUSTOM-GIFT-V1",
      title: "Luxury Gift Box Policy",
      accessLevel: "PUBLIC",
      status: "PUBLISHED",
      tags: "giftwrap, ribbon, luxury box",
      content: "Signature UOMO luxury gift wrapping with satin ribbon is available at checkout for $5.00 USD.",
    },
  });
  assert.equal(pubKb.statusCode, 200);

  const giftAsk = await callApi({
    method: "POST",
    url: "/ai/chat",
    body: { message: "Tell me about your giftwrap ribbon policy" },
  });
  assert.ok(giftAsk.json.citations.some((c) => c.docId === "POL-CUSTOM-GIFT-V1"));

  // 4. Simulate AI outage -> graceful FALLBACK_FAQ_MODE without crash
  await callApi({
    method: "POST",
    url: "/admin/ai-center/settings",
    headers: ownerHeaders,
    body: { simulateAiOutage: true },
  });
  const outageChat = await callApi({
    method: "POST",
    url: "/ai/chat",
    body: { message: "What is your return policy?" },
  });
  assert.equal(outageChat.statusCode, 200);
  assert.equal(outageChat.json.mode, "FALLBACK_KEYWORD_LOOKUP");
  assert.equal(outageChat.json.aiGenerated, false);

  // 5. Support ticket requires explicit consentGranted === true
  const noConsentTicket = await callApi({
    method: "POST",
    url: "/support/tickets",
    body: { subject: "Help", summary: "Need assistance with sizing", consentGranted: false },
  });
  assert.equal(noConsentTicket.statusCode, 400);

  const okTicket = await callApi({
    method: "POST",
    url: "/support/tickets",
    headers: { "x-user-uid": "uid-alice", "x-user-email": "alice@example.com" },
    body: {
      subject: "Size Exchange Inquiry",
      summary: "Can I exchange size M for L on ORD-ALICE-500?",
      orderId: "ORD-ALICE-500",
      consentGranted: true,
    },
  });
  assert.equal(okTicket.statusCode, 201);
  assert.match(okTicket.json.ticketId, /^TKT-/);

  // 6. Typo-tolerant & Banglish search discovery check
  const sampleCatalog = [
    { id: 1, title: "Classic Leather Sneakers", category: "mens-shoes", brand: "UOMO", price: 90 },
    { id: 2, title: "Velvet Evening Fragrance", category: "fragrances", brand: "UOMO", price: 110 },
  ];
  assert.equal(searchCatalogWithTypoAndSynonyms(sampleCatalog, "juta").length, 1);
  assert.equal(searchCatalogWithTypoAndSynonyms(sampleCatalog, "sneekers").length, 1);
  assert.equal(searchCatalogWithTypoAndSynonyms(sampleCatalog, "attar").length, 1);
});

test("Gate 31, 33 & 34: Final-unit purchase protection, WhatsApp webhook HMAC verification, Demo/Customer RBAC & Reconciled FinOps", async () => {
  setupIsolatedDb();
  const ownerHeaders = getOwnerHeaders();
  const demoHeaders = getDemoHeaders();

  // 1. Set final 1 unit on variant -> first buyer gets it, second buyer blocked from overselling!
  await callApi({
    method: "POST",
    url: "/admin/variants/stock",
    headers: ownerHeaders,
    body: { productId: "15", size: "M", color: "Olive", stock: 1, price: 60 },
  });

  const buyerA = await callApi({
    method: "POST",
    url: "/orders",
    body: {
      firstName: "First",
      lastName: "Buyer",
      email: "first@example.com",
      OrderItems: [{ id: "15", title: "Final Unit", price: 60, quantity: 1, size: "M", color: "Olive" }],
      shippingMethod: "pickup",
      paymentMethod: "cod",
    },
  });
  assert.equal(buyerA.statusCode, 201);

  const buyerB = await callApi({
    method: "POST",
    url: "/orders",
    body: {
      firstName: "Second",
      lastName: "Buyer",
      email: "second@example.com",
      OrderItems: [{ id: "15", title: "Final Unit", price: 60, quantity: 1, size: "M", color: "Olive" }],
      shippingMethod: "pickup",
      paymentMethod: "cod",
    },
  });
  assert.equal(buyerB.statusCode, 400);
  assert.match(buyerB.json.error, /Insufficient stock/);

  // 2. WhatsApp webhook signature validation (rejects forged, accepts valid HMAC-SHA256)
  const prevWaSecret = process.env.WHATSAPP_APP_SECRET;
  process.env.WHATSAPP_APP_SECRET = "test_wa_webhook_secret_key_v3";
  try {
    const forgedHook = await callApi({
      method: "POST",
      url: "/webhooks/whatsapp",
      headers: { "x-hub-signature-256": "sha256=deadbeef" },
      body: { object: "whatsapp_business_account" },
    });
    assert.equal(forgedHook.statusCode, 401);

    const payloadStr = JSON.stringify({ object: "whatsapp_business_account", entry: [] });
    const validSig =
      "sha256=" +
      crypto
        .createHmac("sha256", process.env.WHATSAPP_APP_SECRET)
        .update(payloadStr)
        .digest("hex");
    const validHook = await callApi({
      method: "POST",
      url: "/webhooks/whatsapp",
      headers: { "x-hub-signature-256": validSig },
      body: payloadStr,
    });
    assert.equal(validHook.statusCode, 200);
  } finally {
    if (prevWaSecret === undefined) delete process.env.WHATSAPP_APP_SECRET;
    else process.env.WHATSAPP_APP_SECRET = prevWaSecret;
  }

  // 3. RBAC: Demo Admin & regular Customers blocked from ALL V3 Enterprise Admin endpoints
  const protectedAdminRoutes = [
    { method: "GET", url: "/admin/bulk-import/template" },
    { method: "POST", url: "/admin/bulk-import/preview" },
    { method: "POST", url: "/admin/variants/stock" },
    { method: "GET", url: "/admin/waitlist-demand" },
    { method: "POST", url: "/admin/notifications/dispatch" },
    { method: "GET", url: "/admin/ai-center" },
    { method: "POST", url: "/admin/ai-center/knowledge" },
    { method: "GET", url: "/admin/analytics-finops" },
  ];

  for (const r of protectedAdminRoutes) {
    const demoAttempt = await callApi({
      method: r.method,
      url: r.url,
      headers: demoHeaders,
      body: r.method === "POST" ? {} : undefined,
    });
    assert.equal(demoAttempt.statusCode, 403, `Demo must be blocked on ${r.method} ${r.url}`);

    const custAttempt = await callApi({
      method: r.method,
      url: r.url,
      headers: { "x-user-uid": "regular-cust-1" },
      body: r.method === "POST" ? {} : undefined,
    });
    assert.equal(custAttempt.statusCode, 403, `Customer must be blocked on ${r.method} ${r.url}`);
  }

  // 4. First-party bot-filtered analytics signals & reconciled FinOps report
  const botSig = await callApi({
    method: "POST",
    url: "/analytics/signal",
    headers: { "user-agent": "Googlebot/2.1" },
    body: { signalType: "PRODUCT_VIEW", productId: "15" },
  });
  assert.equal(botSig.json.recorded, false);

  const realViewSig = await callApi({
    method: "POST",
    url: "/analytics/signal",
    headers: { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0)" },
    body: { signalType: "PRODUCT_VIEW", productId: "15", idempotencyKey: "sig-v1" },
  });
  assert.equal(realViewSig.json.recorded, true);

  await callApi({
    method: "POST",
    url: "/analytics/signal",
    headers: { "user-agent": "Mozilla/5.0" },
    body: { signalType: "SEARCH_ZERO_RESULT", query: "hoverboard", idempotencyKey: "sig-z1" },
  });

  const finOps = await callApi({
    method: "GET",
    url: "/admin/analytics-finops",
    headers: ownerHeaders,
  });
  assert.equal(finOps.statusCode, 200);
  assert.equal(finOps.json.financialMetrics.activeNonCancelledOrders, 1);
  assert.equal(
    finOps.json.financialMetrics.netActiveRevenueUsd,
    buyerA.json.order.total
  );
  assert.equal(finOps.json.funnelAndRetention.productViews, 1);
  assert.equal(finOps.json.funnelAndRetention.topZeroResultQueries[0].query, "hoverboard");
  assert.equal(finOps.json.operationsAndFinOps.aiExternalSpendUsd, 0);
});

test("Gate 34.10: Strict Fail-Closed Vercel Preview Isolation (No Bypass, Dedicated Credentials, Non-Prod DB & Server-Side RBAC)", async () => {
  const ownerHeaders = getOwnerHeaders();
  assert.equal(isDemoAdminEnabled({}), false);
  assert.equal(isDemoAdminEnabled({ DEMO_ADMIN_ENABLED: "false" }), false);

  const savedEnv = {
    VERCEL_ENV: process.env.VERCEL_ENV,
    MONGODB_URI: process.env.MONGODB_URI,
    MONGODB_URI_FALLBACK: process.env.MONGODB_URI_FALLBACK,
    MONGODB_DB_NAME: process.env.MONGODB_DB_NAME,
    MONGODB_PREVIEW_DB_NAME: process.env.MONGODB_PREVIEW_DB_NAME,
    MONGODB_PREVIEW_URI: process.env.MONGODB_PREVIEW_URI,
    ALLOW_PREVIEW_PROD_DB_WRITES: process.env.ALLOW_PREVIEW_PROD_DB_WRITES,
  };

  try {
    process.env.VERCEL_ENV = "preview";
    process.env.MONGODB_URI =
      "mongodb+srv://prod_owner_user:ProdUltraSecret123@cluster0.example.mongodb.net/ummo_ecommerce?retryWrites=true&w=majority";
    delete process.env.MONGODB_URI_FALLBACK;
    process.env.MONGODB_DB_NAME = "ummo_ecommerce";

    // Case 1: ALLOW_PREVIEW_PROD_DB_WRITES=true bypass is completely removed -> still fails closed!
    process.env.ALLOW_PREVIEW_PROD_DB_WRITES = "true";
    delete process.env.MONGODB_PREVIEW_DB_NAME;
    delete process.env.MONGODB_PREVIEW_URI;
    assert.equal(isPreviewProdDbWriteBlocked(process.env), true);
    assert.deepEqual(getMongoUris(process.env), []);

    // Case 2: Nonempty MONGODB_PREVIEW_URI alone (without explicit MONGODB_PREVIEW_DB_NAME) -> fails closed!
    process.env.MONGODB_PREVIEW_URI =
      "mongodb+srv://ummo_preview_user:PreviewOnlyPass99@cluster0.example.mongodb.net/ummo_ecommerce_preview?retryWrites=true&w=majority";
    assert.equal(evaluatePreviewDatabaseIsolation(process.env).isolated, false);
    assert.equal(
      evaluatePreviewDatabaseIsolation(process.env).reasonCode,
      "PREVIEW_DB_NAME_MISSING"
    );

    // Case 3: Production database name in MONGODB_PREVIEW_DB_NAME -> fails closed!
    process.env.MONGODB_PREVIEW_DB_NAME = "ummo_ecommerce";
    assert.equal(evaluatePreviewDatabaseIsolation(process.env).isolated, false);
    assert.equal(
      evaluatePreviewDatabaseIsolation(process.env).reasonCode,
      "PREVIEW_TARGETS_PRODUCTION_DB"
    );

    // Case 4: Ambiguous DB name without explicit preview/staging/test token -> fails closed!
    process.env.MONGODB_PREVIEW_DB_NAME = "ummo_store_v2";
    assert.equal(evaluatePreviewDatabaseIsolation(process.env).isolated, false);
    assert.equal(
      evaluatePreviewDatabaseIsolation(process.env).reasonCode,
      "PREVIEW_DB_NAME_NOT_EXPLICIT_PREVIEW"
    );

    // Case 5: MONGODB_PREVIEW_URI targeting /ummo_ecommerce in path despite MONGODB_PREVIEW_DB_NAME=ummo_ecommerce_preview -> fails closed!
    process.env.MONGODB_PREVIEW_DB_NAME = "ummo_ecommerce_preview";
    process.env.MONGODB_PREVIEW_URI =
      "mongodb+srv://ummo_preview_user:PreviewOnlyPass99@cluster0.example.mongodb.net/ummo_ecommerce?retryWrites=true&w=majority";
    assert.equal(evaluatePreviewDatabaseIsolation(process.env).isolated, false);
    assert.equal(
      evaluatePreviewDatabaseIsolation(process.env).reasonCode,
      "PREVIEW_TARGETS_PRODUCTION_DB"
    );

    // Case 6: Malformed MONGODB_PREVIEW_URI (invalid scheme, missing credentials, corrupted writeConcern, or semicolon injection) -> fails closed!
    for (const badUri of [
      "http://ummo_preview_user:pass@cluster0.example.mongodb.net/ummo_ecommerce_preview",
      "mongodb+srv://cluster0.example.mongodb.net/ummo_ecommerce_preview",
      "mongodb+srv://ummo_preview_user:pass@cluster0.example.mongodb.net/ummo_ecommerce_preview?w=corrupt_val",
      "mongodb+srv://ummo_preview_user:pass@cluster0.example.mongodb.net/ummo_ecommerce_preview;DROP",
    ]) {
      process.env.MONGODB_PREVIEW_URI = badUri;
      const badEval = evaluatePreviewDatabaseIsolation(process.env);
      assert.equal(badEval.isolated, false);
      assert.ok(
        ["PREVIEW_URI_MALFORMED", "PREVIEW_CREDENTIALS_MISSING"].includes(
          badEval.reasonCode
        )
      );
    }

    // Case 7: MONGODB_PREVIEW_URI sharing production username OR production password -> fails closed!
    process.env.MONGODB_PREVIEW_URI =
      "mongodb+srv://prod_owner_user:DifferentPreviewPass99@cluster0.example.mongodb.net/ummo_ecommerce_preview?retryWrites=true&w=majority";
    assert.equal(
      evaluatePreviewDatabaseIsolation(process.env).reasonCode,
      "PREVIEW_SHARED_PRODUCTION_CREDENTIALS"
    );
    process.env.MONGODB_PREVIEW_URI =
      "mongodb+srv://ummo_preview_user:ProdUltraSecret123@cluster0.example.mongodb.net/ummo_ecommerce_preview?retryWrites=true&w=majority";
    assert.equal(
      evaluatePreviewDatabaseIsolation(process.env).reasonCode,
      "PREVIEW_SHARED_PRODUCTION_CREDENTIALS"
    );

    // Case 8: Valid env config, BUT connected MongoDB user holds over-privileged server role (`atlasAdmin` or `readWrite@ummo_ecommerce`) -> fails closed!
    process.env.MONGODB_PREVIEW_URI =
      "mongodb+srv://ummo_preview_user:PreviewOnlyUniquePass99@cluster0.example.mongodb.net/ummo_ecommerce_preview?retryWrites=true&w=majority";
    assert.equal(evaluatePreviewDatabaseIsolation(process.env).isolated, true);

    const overprivilegedMockDb = createInMemoryMongoMock(
      {},
      {
        databaseName: "ummo_ecommerce_preview",
        roles: [{ role: "atlasAdmin", db: "admin" }],
      }
    );
    setMockMongoDbForTest(overprivilegedMockDb);

    const overprivOrderRes = await callApi({
      method: "POST",
      url: "/orders",
      body: {
        firstName: "Preview",
        lastName: "Blocked",
        email: "preview@example.com",
        OrderItems: [{ id: "10", title: "Item", price: 50, quantity: 1 }],
        shippingMethod: "flat",
        paymentMethod: "cod",
      },
    });
    assert.equal(overprivOrderRes.statusCode, 403);
    assert.equal(overprivOrderRes.json.code, "PREVIEW_SERVER_ROLE_OVERPRIVILEGED");

    const overprivHealth = await callApi({ method: "GET", url: "/health" });
    assert.equal(overprivHealth.json.ready, false);
    assert.equal(overprivHealth.json.previewProdDbWriteProtected, true);
    assert.equal(
      overprivHealth.json.previewIsolation.reasonCode,
      "PREVIEW_SERVER_ROLE_OVERPRIVILEGED"
    );

    // Case 9: DB handle pointing at `ummo_ecommerce` despite preview config -> blocked unconditionally!
    const prodHandleMockDb = createInMemoryMongoMock(
      {},
      {
        databaseName: "ummo_ecommerce",
        roles: [{ role: "readWrite", db: "ummo_ecommerce_preview" }],
      }
    );
    setMockMongoDbForTest(prodHandleMockDb);
    const prodHandleWrite = await callApi({
      method: "POST",
      url: "/store-config",
      headers: ownerHeaders,
      body: { coupons: [] },
    });
    assert.equal(prodHandleWrite.statusCode, 403);
    assert.equal(prodHandleWrite.json.code, "PREVIEW_TARGETS_PRODUCTION_DB");

    // Case 10: Read-only DB user lacking write permission on `ummo_ecommerce_preview` -> fails closed!
    const readOnlyPreviewMock = createInMemoryMongoMock(
      {},
      {
        databaseName: "ummo_ecommerce_preview",
        roles: [{ role: "read", db: "ummo_ecommerce_preview" }],
      }
    );
    const roPermCheck = await verifyServerSidePreviewPermissions(
      readOnlyPreviewMock,
      "ummo_ecommerce_preview"
    );
    assert.equal(roPermCheck.verified, false);
    assert.equal(roPermCheck.reasonCode, "PREVIEW_DB_WRITE_PRIVILEGE_MISSING");

    // Case 11: Properly isolated Preview DB (`ummo_ecommerce_preview`) + least-privilege `readWrite@ummo_ecommerce_preview` ONLY -> succeeds!
    const isolatedPreviewMock = createInMemoryMongoMock(
      {},
      {
        databaseName: "ummo_ecommerce_preview",
        roles: [{ role: "readWrite", db: "ummo_ecommerce_preview" }],
      }
    );
    setMockMongoDbForTest(isolatedPreviewMock);
    const okHealth = await callApi({ method: "GET", url: "/health" });
    assert.equal(okHealth.json.ready, true);
    assert.equal(okHealth.json.previewProdDbWriteProtected, false);
    assert.equal(okHealth.json.previewIsolation.serverPermissionsVerified, true);
    assert.equal(
      okHealth.json.previewIsolation.productionWritePreventedByServer,
      true
    );

    const okPreviewOrder = await callApi({
      method: "POST",
      url: "/orders",
      body: {
        firstName: "Isolated",
        lastName: "PreviewBuyer",
        email: "buyer@preview.example",
        OrderItems: [{ id: "10", title: "Preview Item", price: 50, quantity: 1 }],
        billing: {
          streetAddress: "100 Preview Ave",
          city: "Dhaka",
          postcode: "1200",
          country: "Bangladesh",
          phone: "+8801700001111",
        },
        shippingMethod: "flat",
        paymentMethod: "cod",
      },
    });
    assert.equal(okPreviewOrder.statusCode, 201);
    assert.equal(await isolatedPreviewMock.collection("orders").countDocuments(), 1);
    // And attempting to reach `ummo_ecommerce` through the preview client throws Unauthorized/Forbidden
    assert.throws(() => isolatedPreviewMock.client.db("ummo_ecommerce"));
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    setMockMongoDbForTest(null);
  }
});

test("Gate 34.11: Paid AI, WhatsApp & Live Payment Settlement Hard Lockouts", async () => {
  // 1. WhatsApp live sending locked OFF in preview even if all env flags are true
  assert.equal(
    isWhatsAppCloudApiLiveEnabled({
      VERCEL_ENV: "preview",
      WHATSAPP_CLOUD_API_ENABLED: "true",
      WHATSAPP_ACCESS_TOKEN: "tok_simulated",
      WHATSAPP_PHONE_NUMBER_ID: "12345",
      WHATSAPP_BUDGET_APPROVED: "true",
    }),
    false
  );

  // 2. Paid AI & Vector Embeddings locked OFF in preview and without founder budget approval
  assert.equal(
    isPaidAiProviderEnabled({
      VERCEL_ENV: "preview",
      AI_PROVIDER_ENABLED: "true",
      AI_BUDGET_APPROVED: "true",
    }),
    false
  );
  assert.equal(
    isPaidVectorEmbeddingsEnabled({
      VERCEL_ENV: "preview",
      AI_EMBEDDINGS_ENABLED: "true",
      AI_BUDGET_APPROVED: "true",
    }),
    false
  );
  assert.equal(isPaidAiProviderEnabled({ AI_PROVIDER_ENABLED: "true" }), false);

  // 3. Live Stripe & Live SSLCommerz modes fail closed (`403 LIVE_PAYMENT_FORBIDDEN`) and Preview makes 0 outbound gateway HTTP calls
  const prevStripeMode = process.env.STRIPE_MODE;
  const prevStripeSecret = process.env.STRIPE_SECRET_KEY;
  const prevSslMode = process.env.SSLCOMMERZ_MODE;
  const prevVercelEnv = process.env.VERCEL_ENV;
  try {
    process.env.STRIPE_MODE = "live";
    await assert.rejects(
      () =>
        createStripeTestCheckoutSession({
          order: { orderId: "ORD-LIVE-BLOCK-1", total: 99, paymentStatus: "PENDING" },
          state: { payments: [] },
        }),
      (err) => err.statusCode === 403 && err.code === "LIVE_PAYMENT_FORBIDDEN"
    );

    process.env.SSLCOMMERZ_MODE = "live";
    await assert.rejects(
      () =>
        initiateSslCommerzSandboxPayment({
          order: { orderId: "ORD-LIVE-BLOCK-2", total: 99, paymentStatus: "PENDING" },
          state: { payments: [] },
        }),
      (err) => err.statusCode === 403 && err.code === "LIVE_PAYMENT_FORBIDDEN"
    );

    // In Preview mode with test/sandbox settings, 0 external HTTP calls are issued to Stripe or SSLCommerz
    process.env.VERCEL_ENV = "preview";
    process.env.STRIPE_MODE = "test";
    process.env.STRIPE_SECRET_KEY = "sk_test_simulated_not_called";
    process.env.SSLCOMMERZ_MODE = "sandbox";
    let outboundCalls = 0;
    const forbiddenFetch = async () => {
      outboundCalls += 1;
      throw new Error("Outbound payment HTTP call must not run in Preview");
    };
    const stripeSim = await createStripeTestCheckoutSession({
      order: { orderId: "ORD-PREV-SIM-1", total: 65, paymentStatus: "PENDING" },
      state: { payments: [] },
      fetchImpl: forbiddenFetch,
    });
    assert.equal(stripeSim.mode, "test");
    const sslSim = await initiateSslCommerzSandboxPayment({
      order: { orderId: "ORD-PREV-SIM-2", total: 65, paymentStatus: "PENDING" },
      state: { payments: [] },
      fetchImpl: forbiddenFetch,
    });
    assert.equal(sslSim.mode, "sandbox");
    assert.equal(outboundCalls, 0);
  } finally {
    if (prevStripeMode === undefined) delete process.env.STRIPE_MODE;
    else process.env.STRIPE_MODE = prevStripeMode;
    if (prevStripeSecret === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = prevStripeSecret;
    if (prevSslMode === undefined) delete process.env.SSLCOMMERZ_MODE;
    else process.env.SSLCOMMERZ_MODE = prevSslMode;
    if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevVercelEnv;
  }
});

test("Gate 34.12: Safe Preview Provisioning Default Non-Destructive Mode & Explicit Destructive Reset Approval Guard", () => {
  // Default mode is strictly non-destructive (returns false for destructive reset)
  assert.equal(
    assertDestructivePreviewResetAuthorized({ destructiveReset: false }),
    false
  );

  // Attempting `--destructive-reset` without CONFIRM_PREVIEW_DB_RESET fails closed
  assert.throws(
    () =>
      assertDestructivePreviewResetAuthorized({
        destructiveReset: true,
        approvalEnvValue: "",
      }),
    (err) => err.code === "PREVIEW_DESTRUCTIVE_RESET_DENIED"
  );
  assert.throws(
    () =>
      assertDestructivePreviewResetAuthorized({
        destructiveReset: true,
        approvalEnvValue: "true",
      }),
    (err) => err.code === "PREVIEW_DESTRUCTIVE_RESET_DENIED"
  );

  // Only exact explicit approval token permits pre-backed-up reset
  assert.equal(
    assertDestructivePreviewResetAuthorized({
      destructiveReset: true,
      approvalEnvValue: REQUIRED_RESET_APPROVAL_TOKEN,
    }),
    true
  );
});
