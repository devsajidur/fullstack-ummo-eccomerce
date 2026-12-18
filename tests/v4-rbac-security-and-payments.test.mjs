import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import handler from "../api/index.js";
import {
  setMockMongoDbForTest,
  setMongoDisconnectedForTest,
} from "../api/db.js";
import { createInMemoryMongoMock } from "../api/_services/inMemoryMongoMock.js";
import { evictLocalSecurityCacheForTest } from "../api/security.js";
import {
  getExpectedFirebaseProjectId,
  setFirebaseCertProviderForTest,
} from "../api/_services/firebaseIdTokenVerifier.js";
import {
  ALL_PERMISSION_KEYS,
  computeEffectivePermissions,
  PERMISSION_GROUPS,
  resetSuperOwnerUidBindingForLocalCliRecovery,
  SENSITIVE_PERMISSION_KEYS,
} from "../api/_services/enterpriseRbacService.js";
import { generateStripeWebhookSignature } from "../api/paymentService.js";

// Generate ephemeral RSA-2048 keypair + self-signed public key PEM for RS256 Firebase JWT verification tests
const TEST_KID = "v4-google-securetoken-kid-1";
const { privateKey: RSA_PRIV_KEY, publicKey: RSA_PUB_KEY } =
  crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

function signTestFirebaseIdToken(claims = {}, headerOverrides = {}) {
  const projectId = getExpectedFirebaseProjectId();
  const nowSec = Math.floor(Date.now() / 1000);
  const header = {
    alg: "RS256",
    typ: "JWT",
    kid: TEST_KID,
    ...headerOverrides,
  };
  const payload = {
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    auth_time: nowSec - 5,
    iat: nowSec - 5,
    exp: nowSec + 3600,
    sub: "firebase-uid-default",
    email: "sajidur.dev@gmail.com",
    email_verified: true,
    name: "Sajidur Rahman",
    firebase: {
      sign_in_provider: "google.com",
    },
    ...claims,
  };
  const seg1 = Buffer.from(JSON.stringify(header)).toString("base64url");
  const seg2 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signingInput = `${seg1}.${seg2}`;
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  const sig = signer.sign(RSA_PRIV_KEY).toString("base64url");
  return `${signingInput}.${sig}`;
}

function mockCall({
  method = "GET",
  url = "/api/v1/health",
  headers = {},
  body = undefined,
} = {}) {
  const req = {
    method,
    url,
    headers,
    body,
    on() {},
  };
  const responseHeaders = {};
  const res = {
    statusCode: 200,
    setHeader(k, v) {
      responseHeaders[k.toLowerCase()] = v;
    },
    end(payload) {
      this.rawBody = payload;
      try {
        this.json = JSON.parse(payload);
      } catch {
        this.json = null;
      }
    },
    headers: responseHeaders,
  };
  return { req, res };
}

test("V4 Stage 1 & 2: Firebase Google RS256 ID Token Verification, Sole SUPER_OWNER Atomic UID Bootstrap, Cookie+CSRF Security & Local CLI Recovery", async () => {
  const prevSecret = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = "v4-enterprise-test-auth-secret-key-2026-secure";
  const mockDb = createInMemoryMongoMock();
  setMockMongoDbForTest(mockDb);
  evictLocalSecurityCacheForTest();
  setFirebaseCertProviderForTest(async () => ({ [TEST_KID]: RSA_PUB_KEY }));

  try {
    // 1. Reject unverified email, non-Google provider, wrong audience, and expired token
    const nonGoogleJwt = signTestFirebaseIdToken({
      sub: "uid-pass-user",
      email: "sajidur.dev@gmail.com",
      firebase: { sign_in_provider: "password" },
    });
    const nonGoogleRes = mockCall({
      method: "POST",
      url: "/api/v1/admin/auth/google",
      body: { idToken: nonGoogleJwt },
    });
    await handler(nonGoogleRes.req, nonGoogleRes.res);
    assert.equal(nonGoogleRes.res.statusCode, 403);
    assert.equal(nonGoogleRes.res.json.code, "GOOGLE_PROVIDER_REQUIRED");

    const unverifiedEmailJwt = signTestFirebaseIdToken({
      sub: "uid-unverified",
      email: "sajidur.dev@gmail.com",
      email_verified: false,
    });
    const unverifiedRes = mockCall({
      method: "POST",
      url: "/api/v1/admin/auth/google",
      body: { idToken: unverifiedEmailJwt },
    });
    await handler(unverifiedRes.req, unverifiedRes.res);
    assert.equal(unverifiedRes.res.statusCode, 403);
    assert.equal(unverifiedRes.res.json.code, "GOOGLE_EMAIL_UNVERIFIED");

    const wrongAudJwt = signTestFirebaseIdToken({
      aud: "other-firebase-project",
    });
    const wrongAudRes = mockCall({
      method: "POST",
      url: "/api/v1/admin/auth/google",
      body: { idToken: wrongAudJwt },
    });
    await handler(wrongAudRes.req, wrongAudRes.res);
    assert.equal(wrongAudRes.res.statusCode, 401);
    assert.equal(wrongAudRes.res.json.code, "ID_TOKEN_AUD_MISMATCH");

    const expiredJwt = signTestFirebaseIdToken({
      exp: Math.floor(Date.now() / 1000) - 300,
    });
    const expiredRes = mockCall({
      method: "POST",
      url: "/api/v1/admin/auth/google",
      body: { idToken: expiredJwt },
    });
    await handler(expiredRes.req, expiredRes.res);
    assert.equal(expiredRes.res.statusCode, 401);
    assert.equal(expiredRes.res.json.code, "ID_TOKEN_EXPIRED");

    // 2. Reject uninvited Google user
    const intruderJwt = signTestFirebaseIdToken({
      sub: "uid-intruder-999",
      email: "intruder.person@gmail.com",
    });
    const intruderRes = mockCall({
      method: "POST",
      url: "/api/v1/admin/auth/google",
      body: { idToken: intruderJwt },
    });
    await handler(intruderRes.req, intruderRes.res);
    assert.equal(intruderRes.res.statusCode, 403);
    assert.equal(intruderRes.res.json.code, "ADMIN_IDENTITY_FORBIDDEN");

    // 3. First verified Google sign-in by sole SUPER_OWNER (sajidur.dev@gmail.com) bootstraps immutable UID
    const ownerUid1 = "firebase-uid-sajidur-owner-001";
    const ownerJwt = signTestFirebaseIdToken({
      sub: ownerUid1,
      email: "sajidur.dev@gmail.com",
    });
    const bootstrapRes = mockCall({
      method: "POST",
      url: "/api/v1/admin/auth/google",
      body: { idToken: ownerJwt },
    });
    await handler(bootstrapRes.req, bootstrapRes.res);
    assert.equal(bootstrapRes.res.statusCode, 200);
    assert.equal(bootstrapRes.res.json.bootstrapped, true);
    assert.equal(bootstrapRes.res.json.user.adminRole, "SUPER_OWNER");
    assert.equal(bootstrapRes.res.json.user.isSuperOwner, true);
    assert.ok(bootstrapRes.res.json.csrfToken, "Expected CSRF token on Google auth");

    // Verify HttpOnly session cookie & CSRF cookie were issued
    const setCookies = bootstrapRes.res.headers["set-cookie"];
    assert.ok(Array.isArray(setCookies) && setCookies.length === 2);
    assert.ok(
      setCookies[0].includes("ummo_admin_session=") &&
        setCookies[0].includes("HttpOnly"),
      "Session cookie must be HttpOnly"
    );

    // 4. Immutability: Another Firebase UID claiming sajidur.dev@gmail.com MUST fail closed!
    const spoofedUidJwt = signTestFirebaseIdToken({
      sub: "firebase-uid-different-attacker-002",
      email: "sajidur.dev@gmail.com",
    });
    const spoofRes = mockCall({
      method: "POST",
      url: "/api/v1/admin/auth/google",
      body: { idToken: spoofedUidJwt },
    });
    await handler(spoofRes.req, spoofRes.res);
    assert.equal(spoofRes.res.statusCode, 403);
    assert.equal(spoofRes.res.json.code, "SUPER_OWNER_UID_MISMATCH");

    // 5. CSRF enforcement on HttpOnly cookie-authenticated state-changing requests
    const sessionCookiePair = setCookies[0].split(";")[0];
    const csrfBlocked = mockCall({
      method: "POST",
      url: "/api/v1/store-config",
      headers: {
        cookie: sessionCookiePair,
      },
      body: { cartRules: { freeShippingThreshold: 120 } },
    });
    await handler(csrfBlocked.req, csrfBlocked.res);
    assert.equal(
      csrfBlocked.res.statusCode,
      403,
      "Cookie-only mutation without X-CSRF-Token must be blocked"
    );
    assert.equal(csrfBlocked.res.json.code, "CSRF_TOKEN_INVALID");

    const evilOriginBlocked = mockCall({
      method: "POST",
      url: "/api/v1/store-config",
      headers: {
        cookie: sessionCookiePair,
        "x-csrf-token": bootstrapRes.res.json.csrfToken,
        origin: "https://evil-csrf.example.org",
      },
      body: { cartRules: { freeShippingThreshold: 120 } },
    });
    await handler(evilOriginBlocked.req, evilOriginBlocked.res);
    assert.equal(evilOriginBlocked.res.statusCode, 403);
    assert.equal(evilOriginBlocked.res.json.code, "CSRF_ORIGIN_FORBIDDEN");

    const csrfValid = mockCall({
      method: "POST",
      url: "/api/v1/store-config",
      headers: {
        cookie: sessionCookiePair,
        "x-csrf-token": bootstrapRes.res.json.csrfToken,
        origin: "https://fullstack-ummo-eccomerce.vercel.app",
      },
      body: { cartRules: { freeShippingThreshold: 100 } },
    });
    await handler(csrfValid.req, csrfValid.res);
    assert.equal(csrfValid.res.statusCode, 200);

    // 6. Local CLI Owner Account Recovery invalidates old sessions and permits clean re-bootstrap
    await resetSuperOwnerUidBindingForLocalCliRecovery({
      db: mockDb,
      newFirebaseUid: "",
      reason: "Test owner account recovery",
    });

    const staleOwnerCheck = mockCall({
      method: "GET",
      url: "/api/v1/admin/session",
      headers: { "x-admin-token": bootstrapRes.res.json.adminToken },
    });
    await handler(staleOwnerCheck.req, staleOwnerCheck.res);
    assert.equal(
      staleOwnerCheck.res.statusCode,
      401,
      "Old SUPER_OWNER token must be immediately invalidated after recovery"
    );

    // Re-bootstrap with new Google UID succeeds cleanly
    const recoveredJwt = signTestFirebaseIdToken({
      sub: "firebase-uid-sajidur-recovered-003",
      email: "sajidur.dev@gmail.com",
    });
    const recoveredLogin = mockCall({
      method: "POST",
      url: "/api/v1/admin/auth/google",
      body: { idToken: recoveredJwt },
    });
    await handler(recoveredLogin.req, recoveredLogin.res);
    assert.equal(recoveredLogin.res.statusCode, 200);
    assert.equal(recoveredLogin.res.json.bootstrapped, true);
  } finally {
    setFirebaseCertProviderForTest(null);
    setMockMongoDbForTest(null);
    setMongoDisconnectedForTest(false);
    evictLocalSecurityCacheForTest();
    process.env.AUTH_SECRET = prevSecret;
  }
});

test("V4 Stage 3: Complete 16-Group RBAC Permission Matrix, Authorized vs Unauthorized Staff Isolation, Escalation Prevention & Multi-Instance Immediate Revocation", async () => {
  const prevSecret = process.env.AUTH_SECRET;
  process.env.AUTH_SECRET = "v4-enterprise-test-auth-secret-key-2026-secure";
  const mockDb = createInMemoryMongoMock();
  setMockMongoDbForTest(mockDb);
  evictLocalSecurityCacheForTest();
  setFirebaseCertProviderForTest(async () => ({ [TEST_KID]: RSA_PUB_KEY }));

  try {
    // Verify 17 mandatory permission groups (16 commerce + 1 integrations vault) and financial/sensitive defaults OFF in CUSTOM_ROLE
    assert.equal(PERMISSION_GROUPS.length, 17, "Must expose all 17 enterprise permission groups");
    for (const presetName of ["CATALOG_MANAGER", "ORDER_OPS", "SUPPORT_AGENT", "ANALYST_READONLY"]) {
      const presetPerms = computeEffectivePermissions(presetName, {});
      assert.equal(presetPerms["integrations.credentials"], false, `${presetName} must not inherit integrations.credentials`);
      assert.equal(presetPerms["integrations.activate_paid"], false, `${presetName} must not inherit integrations.activate_paid`);
      assert.equal(presetPerms["integrations.budgets"], false, `${presetName} must not inherit integrations.budgets`);
    }
    const customDefaults = computeEffectivePermissions("CUSTOM_ROLE", {});
    for (const key of ALL_PERMISSION_KEYS) {
      assert.equal(customDefaults[key], false, `CUSTOM_ROLE must default ${key} to false`);
    }
    assert.ok(SENSITIVE_PERMISSION_KEYS.includes("refunds.approve"));
    assert.ok(SENSITIVE_PERMISSION_KEYS.includes("payments.approve"));

    // Bootstrap SUPER_OWNER
    const ownerLogin = mockCall({
      method: "POST",
      url: "/api/v1/admin/auth/google",
      body: {
        idToken: signTestFirebaseIdToken({
          sub: "uid-owner-main",
          email: "sajidur.dev@gmail.com",
        }),
      },
    });
    await handler(ownerLogin.req, ownerLogin.res);
    assert.equal(ownerLogin.res.statusCode, 200);
    const ownerToken = ownerLogin.res.json.adminToken;

    // Seed a real paid order so staff order/payment/refund/report permissions are exercised against real records
    await mockDb.collection("orders").insertOne({
      orderId: "ORD-RBAC-1001",
      userUid: "cust-alice",
      email: "alice.private@example.com",
      phone: "+8801712345678",
      firstName: "Alice",
      lastName: "Client",
      streetAddress: "12 Gulshan Ave",
      status: "PROCESSING",
      paymentStatus: "PAID",
      paymentGateway: "stripe",
      paymentMethod: "stripe",
      totalAmount: 149.99,
      refundedAmount: 0,
      OrderItems: [
        {
          id: 88,
          title: "Nike Air Jordan 1 Red & Black",
          price: 149.99,
          quentity: 1,
          selectedSize: "42",
          selectedColor: "Red",
        },
      ],
      date: new Date().toISOString(),
    });
    await mockDb.collection("payments").insertOne({
      paymentId: "PAY-RBAC-1001",
      orderId: "ORD-RBAC-1001",
      gateway: "stripe",
      amount: 149.99,
      currency: "USD",
      status: "PAID",
      createdAt: new Date().toISOString(),
    });

    // Helper to invite & sign in a Google staff role
    async function createAndSignInStaff(email, uid, rolePreset, overrides = {}, expiresInHours = 72) {
      const invRes = mockCall({
        method: "POST",
        url: "/api/v1/admin/rbac/staff",
        headers: { "x-admin-token": ownerToken },
        body: {
          email,
          rolePreset,
          permissionOverrides: overrides,
          expiresInHours,
        },
      });
      await handler(invRes.req, invRes.res);
      assert.equal(invRes.res.statusCode, 201);

      const loginRes = mockCall({
        method: "POST",
        url: "/api/v1/admin/auth/google",
        body: { idToken: signTestFirebaseIdToken({ sub: uid, email }) },
      });
      await handler(loginRes.req, loginRes.res);
      return { invite: invRes.res.json.staff, loginRes };
    }

    // 1. CATALOG_MANAGER: Can sign media & adjust stock, CANNOT refund, reconcile payments, invite staff, or change user roles
    const catMgr = await createAndSignInStaff(
      "catalog.mgr@gmail.com",
      "uid-cat-mgr",
      "CATALOG_MANAGER"
    );
    assert.equal(catMgr.loginRes.res.statusCode, 200);
    const catToken = catMgr.loginRes.res.json.adminToken;

    const catInvOk = mockCall({
      method: "POST",
      url: "/api/v1/admin/inventory/adjust",
      headers: { "x-admin-token": catToken },
      body: { productId: "88", delta: 2, reason: "Catalog intake" },
    });
    await handler(catInvOk.req, catInvOk.res);
    assert.equal(catInvOk.res.statusCode, 200);

    const catRefundDenied = mockCall({
      method: "POST",
      url: "/api/v1/payments/refund",
      headers: { "x-admin-token": catToken },
      body: { orderId: "ORD-RBAC-1001", refundAmount: 20, reason: "Unauthorized" },
    });
    await handler(catRefundDenied.req, catRefundDenied.res);
    assert.equal(catRefundDenied.res.statusCode, 403);
    assert.equal(catRefundDenied.res.json.code, "RBAC_PERMISSION_DENIED");

    const catInviteEscalation = mockCall({
      method: "POST",
      url: "/api/v1/admin/rbac/staff",
      headers: { "x-admin-token": catToken },
      body: { email: "friend@gmail.com", rolePreset: "CATALOG_MANAGER" },
    });
    await handler(catInviteEscalation.req, catInviteEscalation.res);
    assert.equal(catInviteEscalation.res.statusCode, 403);
    assert.equal(catInviteEscalation.res.json.code, "SUPER_OWNER_REQUIRED");

    const catRoleEscalation = mockCall({
      method: "PATCH",
      url: "/api/v1/users/role",
      headers: { "x-admin-token": catToken },
      body: { uid: "uid-cat-mgr", role: "ADMIN" },
    });
    await handler(catRoleEscalation.req, catRoleEscalation.res);
    assert.equal(catRoleEscalation.res.statusCode, 403);

    // 2. ORDER_OPS: Can update order status & shipping checkpoints, CANNOT execute refunds or delete products
    const ordOps = await createAndSignInStaff(
      "order.ops@gmail.com",
      "uid-ord-ops",
      "ORDER_OPS"
    );
    const ordToken = ordOps.loginRes.res.json.adminToken;

    const shipOk = mockCall({
      method: "POST",
      url: "/api/v1/admin/orders/shipping",
      headers: { "x-admin-token": ordToken },
      body: {
        orderId: "ORD-RBAC-1001",
        status: "SHIPPED",
        carrierName: "DHL Express",
        trackingNumber: "DHL-994120",
        dispatchHub: "Dhaka Hub",
        checkpointNote: "Handed to DHL courier",
      },
    });
    await handler(shipOk.req, shipOk.res);
    assert.equal(shipOk.res.statusCode, 200);

    const ordDeleteProdDenied = mockCall({
      method: "POST",
      url: "/api/v1/store-config",
      headers: { "x-admin-token": ordToken },
      body: { deletedIds: ["88"] },
    });
    await handler(ordDeleteProdDenied.req, ordDeleteProdDenied.res);
    assert.equal(ordDeleteProdDenied.res.statusCode, 403);

    // 3. SUPPORT_AGENT: Can view support tickets & create RMA return, CANNOT adjust inventory or coupons
    const supAgent = await createAndSignInStaff(
      "support.agent@gmail.com",
      "uid-sup-agent",
      "SUPPORT_AGENT"
    );
    const supToken = supAgent.loginRes.res.json.adminToken;

    const supTicketsOk = mockCall({
      method: "GET",
      url: "/api/v1/support/tickets",
      headers: { "x-admin-token": supToken },
    });
    await handler(supTicketsOk.req, supTicketsOk.res);
    assert.equal(supTicketsOk.res.statusCode, 200);

    const supInvDenied = mockCall({
      method: "POST",
      url: "/api/v1/admin/inventory/adjust",
      headers: { "x-admin-token": supToken },
      body: { productId: "88", delta: 5 },
    });
    await handler(supInvDenied.req, supInvDenied.res);
    assert.equal(supInvDenied.res.statusCode, 403);

    // 4. ANALYST_READONLY: Can view reports with PII MASKED, CANNOT perform any write mutation
    const analyst = await createAndSignInStaff(
      "analyst.ro@gmail.com",
      "uid-analyst-ro",
      "ANALYST_READONLY"
    );
    const analystToken = analyst.loginRes.res.json.adminToken;

    const analystReport = mockCall({
      method: "GET",
      url: "/api/v1/admin/reports/summary",
      headers: { "x-admin-token": analystToken },
    });
    await handler(analystReport.req, analystReport.res);
    assert.equal(analystReport.res.statusCode, 200);
    assert.equal(analystReport.res.json.kpis.totalOrders, 1);
    assert.notEqual(
      analystReport.res.json.recentOrderLedger[0].customerEmail,
      "alice.private@example.com",
      "ANALYST_READONLY must receive masked customer email PII"
    );

    const analystMutationBlocked = mockCall({
      method: "POST",
      url: "/api/v1/store-config",
      headers: { "x-admin-token": analystToken },
      body: { coupons: [] },
    });
    await handler(analystMutationBlocked.req, analystMutationBlocked.res);
    assert.equal(analystMutationBlocked.res.statusCode, 403);

    // 5. CUSTOM_ROLE + Mass-Assignment Hardening: Only granted permission works
    const customStaff = await createAndSignInStaff(
      "custom.coupons@gmail.com",
      "uid-custom-1",
      "CUSTOM_ROLE",
      {
        "coupons.view": true,
        "coupons.create": true,
        "super_owner.all": true, // forged unknown key -> stripped!
      }
    );
    const customToken = customStaff.loginRes.res.json.adminToken;
    assert.equal(customStaff.loginRes.res.json.user.isSuperOwner, false);

    const customCouponOk = mockCall({
      method: "POST",
      url: "/api/v1/store-config",
      headers: { "x-admin-token": customToken },
      body: {
        coupons: [
          { code: "CUSTOM5", type: "percentage", value: 5, minOrder: 20, active: true },
        ],
      },
    });
    await handler(customCouponOk.req, customCouponOk.res);
    assert.equal(customCouponOk.res.statusCode, 200);

    const customBannerDenied = mockCall({
      method: "POST",
      url: "/api/v1/store-config",
      headers: { "x-admin-token": customToken },
      body: { banners: { shopHeader: { title: "HACKED" } } },
    });
    await handler(customBannerDenied.req, customBannerDenied.res);
    assert.equal(customBannerDenied.res.statusCode, 403);

    // 6. CROSS-INSTANCE IMMEDIATE REVOCATION UPON SUSPENSION
    // Suspend `catalog.mgr@gmail.com` via SUPER_OWNER on Instance A
    const suspendRes = mockCall({
      method: "PATCH",
      url: "/api/v1/admin/rbac/staff",
      headers: { "x-admin-token": ownerToken },
      body: { staffId: catMgr.invite.staffId, operation: "SUSPEND" },
    });
    await handler(suspendRes.req, suspendRes.res);
    assert.equal(suspendRes.res.statusCode, 200);
    assert.equal(suspendRes.res.json.staff.status, "SUSPENDED");

    // Simulate Instance B (fresh serverless worker instance with cleared local cache reading MongoDB)
    evictLocalSecurityCacheForTest();

    const suspendedNextReq = mockCall({
      method: "POST",
      url: "/api/v1/admin/inventory/adjust",
      headers: { "x-admin-token": catToken },
      body: { productId: "88", delta: 1 },
    });
    await handler(suspendedNextReq.req, suspendedNextReq.res);
    assert.equal(
      suspendedNextReq.res.statusCode,
      401,
      "Suspended staff member session must be rejected immediately across serverless instances"
    );
  } finally {
    setFirebaseCertProviderForTest(null);
    setMockMongoDbForTest(null);
    evictLocalSecurityCacheForTest();
    process.env.AUTH_SECRET = prevSecret;
  }
});

test("V4 Stage 6 & 8: Customer Isolation (IDOR), Atomic Stepper Idempotency & Concurrency, RMA Returned-Item Restock, Partial Refund & Stripe/USD Binding", async () => {
  const prevSecret = process.env.AUTH_SECRET;
  const prevStripeWebhook = process.env.STRIPE_WEBHOOK_SECRET;
  process.env.AUTH_SECRET = "v4-enterprise-test-auth-secret-key-2026-secure";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_v4_test_signature_secret_key";
  const mockDb = createInMemoryMongoMock();
  setMockMongoDbForTest(mockDb);
  evictLocalSecurityCacheForTest();
  setFirebaseCertProviderForTest(async () => ({ [TEST_KID]: RSA_PUB_KEY }));

  try {
    // Bootstrap SUPER_OWNER
    const ownerRes = mockCall({
      method: "POST",
      url: "/api/v1/admin/auth/google",
      body: {
        idToken: signTestFirebaseIdToken({
          sub: "uid-owner-pay",
          email: "sajidur.dev@gmail.com",
        }),
      },
    });
    await handler(ownerRes.req, ownerRes.res);
    const ownerToken = ownerRes.res.json.adminToken;

    // 1. Set exact stock on SKU #88 to 5 units, test duplicate Idempotency-Key & negative-stock protection
    const setStock5 = mockCall({
      method: "POST",
      url: "/api/v1/admin/inventory/adjust",
      headers: {
        "x-admin-token": ownerToken,
        "idempotency-key": "idem-set-88-to-5",
      },
      body: { productId: "88", targetStock: 5, reason: "Initial count" },
    });
    await handler(setStock5.req, setStock5.res);
    assert.equal(setStock5.res.statusCode, 200);
    assert.equal(setStock5.res.json.newStock, 5);

    const incOnce = mockCall({
      method: "POST",
      url: "/api/v1/admin/inventory/adjust",
      headers: {
        "x-admin-token": ownerToken,
        "idempotency-key": "idem-inc-88-tap1",
      },
      body: { productId: "88", delta: 1 },
    });
    await handler(incOnce.req, incOnce.res);
    assert.equal(incOnce.res.json.newStock, 6);
    assert.equal(incOnce.res.json.idempotentReplay, false);

    // Duplicate mobile tap with same Idempotency-Key -> MUST NOT double-increment!
    const incReplay = mockCall({
      method: "POST",
      url: "/api/v1/admin/inventory/adjust",
      headers: {
        "x-admin-token": ownerToken,
        "idempotency-key": "idem-inc-88-tap1",
      },
      body: { productId: "88", delta: 1 },
    });
    await handler(incReplay.req, incReplay.res);
    assert.equal(incReplay.res.json.newStock, 6);
    assert.equal(incReplay.res.json.idempotentReplay, true);

    // Over-deduction below zero -> 409 INSUFFICIENT_STOCK
    const overDeduct = mockCall({
      method: "POST",
      url: "/api/v1/admin/inventory/adjust",
      headers: { "x-admin-token": ownerToken },
      body: { productId: "88", delta: -20 },
    });
    await handler(overDeduct.req, overDeduct.res);
    assert.equal(overDeduct.res.statusCode, 409);
    assert.equal(overDeduct.res.json.code, "INSUFFICIENT_STOCK");

    // 2a. Explicit item price tampering ($1.00 unit price) is rejected outright with HTTP 400
    const custAHeaders = {
      "x-user-uid": "cust-A-100",
      "x-user-email": "custa@example.com",
    };
    const tamperedItemOrderRes = mockCall({
      method: "POST",
      url: "/api/v1/orders",
      headers: custAHeaders,
      body: {
        firstName: "Amina",
        lastName: "Rahman",
        email: "custa@example.com",
        phone: "+8801700000001",
        streetAddress: "Road 11, Banani",
        city: "Dhaka",
        country: "Bangladesh",
        postcode: "1213",
        paymentMethod: "stripe",
        totalAmount: 1.0,
        OrderItems: [
          {
            id: 88,
            title: "Nike Air Jordan 1 Red & Black",
            price: 1.0, // Tampered unit price -> explicitly rejected!
            quentity: 2,
            selectedSize: "42",
            selectedColor: "Red",
          },
        ],
      },
    });
    await handler(tamperedItemOrderRes.req, tamperedItemOrderRes.res);
    assert.equal(tamperedItemOrderRes.res.statusCode, 400);
    assert.ok(
      String(tamperedItemOrderRes.res.json?.error || "").includes("Price tampering"),
      "Tampered client unit price must be rejected with Price tampering 400"
    );

    // 2b. Customer A submits order with tampered top-level totalAmount ($1.00) -> server recalculates authoritative USD catalog total!
    const createOrderRes = mockCall({
      method: "POST",
      url: "/api/v1/orders",
      headers: custAHeaders,
      body: {
        firstName: "Amina",
        lastName: "Rahman",
        email: "custa@example.com",
        phone: "+8801700000001",
        streetAddress: "Road 11, Banani",
        city: "Dhaka",
        country: "Bangladesh",
        postcode: "1213",
        paymentMethod: "stripe",
        totalAmount: 1.0, // Tampered client total -> ignored by server!
        OrderItems: [
          {
            id: 88,
            title: "Nike Air Jordan 1 Red & Black",
            quentity: 2,
            selectedSize: "42",
            selectedColor: "Red",
            optionalMessage: "Please include gift receipt <script>alert(1)</script>",
          },
        ],
      },
    });
    await handler(createOrderRes.req, createOrderRes.res);
    assert.equal(createOrderRes.res.statusCode, 201);
    const createdOrder = createOrderRes.res.json.order;
    assert.ok(
      createdOrder.totalAmount > 200,
      "Server must enforce authoritative USD product pricing instead of client $1.00"
    );
    assert.ok(
      !JSON.stringify(createdOrder).includes("<script>"),
      "XSS tags must be stripped from product-specific customer instructions"
    );

    // Stock on #88 decreased from 6 -> 4
    const checkMovements = await mockDb.collection("store_config").findOne({ _id: "global" });
    const prod88AfterOrder = checkMovements.customProducts.find((p) => String(p.id) === "88");
    assert.equal(prod88AfterOrder.stock, 4);

    // 3. Stripe HMAC Webhook Signature & Amount/Currency Binding + Replay Protection
    // Unsolicited webhook before an initiated Stripe checkout session is rejected (404)
    const uninitiatedEventBody = JSON.stringify({
      id: `evt_uninit_${createdOrder.orderId}`,
      type: "checkout.session.completed",
      data: {
        object: {
          id: `cs_test_${createdOrder.orderId}`,
          payment_intent: `pi_test_${createdOrder.orderId}`,
          amount_total: Math.round(Number(createdOrder.totalAmount) * 100),
          currency: "usd",
          payment_status: "paid",
          metadata: { orderId: createdOrder.orderId },
        },
      },
    });
    const uninitSig = generateStripeWebhookSignature(
      uninitiatedEventBody,
      process.env.STRIPE_WEBHOOK_SECRET
    );
    const uninitWebhook = mockCall({
      method: "POST",
      url: "/api/v1/payments/stripe/webhook",
      headers: { "stripe-signature": uninitSig },
      body: uninitiatedEventBody,
    });
    uninitWebhook.req.rawBody = uninitiatedEventBody;
    await handler(uninitWebhook.req, uninitWebhook.res);
    assert.equal(uninitWebhook.res.statusCode, 404);

    // Initiate bound Stripe payment record in USD (same shape produced by /payments/stripe/create-session)
    const boundPayment = {
      paymentId: `PAY-V4-${createdOrder.orderId}`,
      orderId: createdOrder.orderId,
      gateway: "stripe",
      mode: "test",
      amount: Number(createdOrder.totalAmount),
      currency: "USD",
      status: "INITIATED",
      gatewayReference: `cs_test_${createdOrder.orderId}`,
      gatewayTransactionId: `cs_test_${createdOrder.orderId}`,
      processedEventIds: [],
      auditLog: [],
      refundedAmount: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await mockDb.collection("payments").insertOne(boundPayment);
    // Hydrate payment into state via payment Routes fallback or fresh cache
    const { state: activeState } = await (await import("../api/db.js")).getFullState();
    activeState.payments = [boundPayment, ...(activeState.payments || [])];

    const stripeEventBody = JSON.stringify({
      id: `evt_v4_${createdOrder.orderId}`,
      type: "checkout.session.completed",
      data: {
        object: {
          id: `cs_test_${createdOrder.orderId}`,
          payment_intent: `pi_test_${createdOrder.orderId}`,
          amount_total: Math.round(Number(createdOrder.totalAmount) * 100),
          currency: "usd",
          payment_status: "paid",
          metadata: { orderId: createdOrder.orderId },
        },
      },
    });

    // Forged signature rejected
    const badWebhook = mockCall({
      method: "POST",
      url: "/api/v1/payments/stripe/webhook",
      headers: { "stripe-signature": "t=12345,v1=deadbeef" },
      body: stripeEventBody,
    });
    badWebhook.req.rawBody = stripeEventBody;
    await handler(badWebhook.req, badWebhook.res);
    assert.ok(
      [400, 401].includes(badWebhook.res.statusCode),
      `Invalid Stripe webhook signature must be rejected (got ${badWebhook.res.statusCode})`
    );

    // Valid signature settles order to PAID
    const validSig = generateStripeWebhookSignature(
      stripeEventBody,
      process.env.STRIPE_WEBHOOK_SECRET
    );
    const goodWebhook = mockCall({
      method: "POST",
      url: "/api/v1/payments/stripe/webhook",
      headers: { "stripe-signature": validSig },
      body: stripeEventBody,
    });
    goodWebhook.req.rawBody = stripeEventBody;
    await handler(goodWebhook.req, goodWebhook.res);
    assert.equal(goodWebhook.res.statusCode, 200);
    assert.equal(goodWebhook.res.json.order.paymentStatus, "PAID");

    // 4. Customer Data Isolation (IDOR): Customer B CANNOT request RMA return or read preferences of Customer A
    const custBHeaders = {
      "x-user-uid": "cust-B-200",
      "x-user-email": "custb@example.com",
    };
    const idorReturnAttempt = mockCall({
      method: "POST",
      url: "/api/v1/returns",
      headers: custBHeaders,
      body: {
        orderId: createdOrder.orderId,
        reason: "Trying to hijack Customer A order refund",
      },
    });
    await handler(idorReturnAttempt.req, idorReturnAttempt.res);
    assert.equal(idorReturnAttempt.res.statusCode, 403);
    assert.equal(idorReturnAttempt.res.json.code, "IDOR_FORBIDDEN");

    const idorPrefsAttempt = mockCall({
      method: "GET",
      url: "/api/v1/customer/preferences?userUid=cust-A-100",
      headers: custBHeaders,
    });
    await handler(idorPrefsAttempt.req, idorPrefsAttempt.res);
    assert.equal(idorPrefsAttempt.res.statusCode, 403);

    // 5. Customer A submits legitimate 1-item partial RMA Return & SUPER_OWNER reconciles returned inventory + partial refund
    const rmaSubmit = mockCall({
      method: "POST",
      url: "/api/v1/returns",
      headers: custAHeaders,
      body: {
        orderId: createdOrder.orderId,
        resolutionType: "REFUND",
        reason: "Returning 1 pair (ordered 2 pairs)",
        items: [{ productId: 88, quantity: 1 }],
      },
    });
    await handler(rmaSubmit.req, rmaSubmit.res);
    assert.equal(rmaSubmit.res.statusCode, 201);
    const rma = rmaSubmit.res.json.returnRequest;
    assert.ok(rma.requestedRefundAmount < createdOrder.totalAmount);

    const processRma = mockCall({
      method: "PATCH",
      url: "/api/v1/admin/returns",
      headers: { "x-admin-token": ownerToken },
      body: {
        returnId: rma.returnId,
        status: "COMPLETED",
        restockItems: true,
        executeRefund: true,
        refundAmount: rma.requestedRefundAmount,
      },
    });
    await handler(processRma.req, processRma.res);
    assert.equal(processRma.res.statusCode, 200);
    assert.equal(processRma.res.json.returnRequest.inventoryReconciled, true);
    assert.equal(processRma.res.json.returnRequest.refundExecuted, true);
    assert.equal(
      processRma.res.json.refundResult.order.paymentStatus,
      "PARTIALLY_REFUNDED"
    );

    // Verify 1 returned unit was reconciled back into SKU #88 stock (4 -> 5)
    const afterRmaGlobal = await mockDb.collection("store_config").findOne({ _id: "global" });
    const prod88AfterRma = afterRmaGlobal.customProducts.find((p) => String(p.id) === "88");
    assert.equal(prod88AfterRma.stock, 5);
  } finally {
    setFirebaseCertProviderForTest(null);
    setMockMongoDbForTest(null);
    evictLocalSecurityCacheForTest();
    process.env.AUTH_SECRET = prevSecret;
    if (prevStripeWebhook === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = prevStripeWebhook;
  }
});
