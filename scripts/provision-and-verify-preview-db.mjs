/**
 * UMMO V3 — Isolated `ummo_ecommerce_preview` Provisioning & Live Atlas Index/Security Verifier
 *
 * STRICT SAFETY CONTRACT:
 * 1. NEVER writes, indexes, or migrates production `ummo_ecommerce`.
 * 2. Captures read-only pre/post collection counts of `ummo_ecommerce` and asserts 0 changes.
 * 3. Populates ONLY `ummo_ecommerce_preview` with 100% synthetic fixtures (no prod credentials,
 *    no prod owner password hash, no customer PII, no prod orders).
 * 4. Verifies on live MongoDB Atlas 8.0:
 *    - All 16 V3 collection index groups created & active
 *    - Unique SKU constraints (`E11000` on `products.sku` and `product_variants.sku`)
 *    - AES-256-GCM encrypted customer contacts (`v3gcm:...`, 0 plaintext in stored BSON)
 *    - Notification outbox idempotency deduplication (`E11000` on `idempotencyKey`)
 *    - Isolated backup & restore drill on `ummo_ecommerce_preview`
 *    - `verifyServerSidePreviewPermissions()` fail-closed rejection of `atlasAdmin` role
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { MongoClient } from "mongodb";
import { loadServerEnv } from "../api/_services/envLoader.js";
import {
  normalizeMongoUri,
  PRODUCTION_DB_NAME,
  verifyServerSidePreviewPermissions,
} from "../api/db.js";
import { hashAdminPassword } from "../api/_services/adminPasswordCrypto.js";
import {
  buildCanonicalVariantId,
  buildCanonicalVariantKey,
  CURRENCY_POLICY,
  decryptContactField,
  encryptContactField,
  hashContactIdentifier,
  maskContactDisplay,
  V3_COLLECTION_INDEX_SPECS,
  V3_SCHEMA_VERSION,
} from "../api/_services/v3DomainModel.js";
import { DEFAULT_SEEDED_KNOWLEDGE_DOCS } from "../api/_services/ragAndAiToolsService.js";

loadServerEnv();

export const TARGET_PREVIEW_DB = "ummo_ecommerce_preview";

async function snapshotProductionMetadataReadOnly(client) {
  const prodDb = client.db(PRODUCTION_DB_NAME);
  const cols = (await prodDb.listCollections().toArray())
    .map((c) => c.name)
    .sort();
  const counts = {};
  for (const colName of [
    "orders",
    "payments",
    "users",
    "store_config",
    "addresses",
    "reviews",
    "messages",
    "subscribers",
  ]) {
    counts[colName] = cols.includes(colName)
      ? await prodDb.collection(colName).countDocuments()
      : 0;
  }
  return { collections: cols, counts };
}

export async function provisionAndVerifyPreviewDatabase() {
  const rawUri =
    process.env.MONGODB_URI ||
    process.env.MONGODB_URI_FALLBACK ||
    process.env.MONGO_URI ||
    "";
  const uri = normalizeMongoUri(rawUri);
  if (!uri) {
    throw new Error("No MongoDB Atlas URI found in local environment.");
  }

  // Use a dedicated ephemeral PII key strictly for preview synthetic encryption verification
  const prevPiiKey = process.env.PII_ENCRYPTION_KEY;
  process.env.PII_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");

  const client = new MongoClient(uri, {
    maxPoolSize: 5,
    serverSelectionTimeoutMS: 10000,
    w: "majority",
  });

  try {
    await client.connect();

    // 1. Read-only pre-flight snapshot of production `ummo_ecommerce`
    const prodBefore = await snapshotProductionMetadataReadOnly(client);

    // 2. Bind strictly to `ummo_ecommerce_preview`
    const previewDb = client.db(TARGET_PREVIEW_DB);
    assert.equal(previewDb.databaseName, TARGET_PREVIEW_DB);
    assert.notEqual(
      previewDb.databaseName.toLowerCase(),
      PRODUCTION_DB_NAME.toLowerCase()
    );

    // 3. Verify `verifyServerSidePreviewPermissions` rejects over-privileged `atlasAdmin` user fail-closed!
    const overprivCheck = await verifyServerSidePreviewPermissions(
      previewDb,
      TARGET_PREVIEW_DB
    );
    assert.equal(overprivCheck.verified, false);
    assert.equal(
      overprivCheck.reasonCode,
      "PREVIEW_SERVER_ROLE_OVERPRIVILEGED"
    );

    // 4. Reset ONLY `ummo_ecommerce_preview` collections before clean synthetic seeding
    const existingPreviewCols = await previewDb.listCollections().toArray();
    for (const c of existingPreviewCols) {
      await previewDb.collection(c.name).deleteMany({});
    }

    // 5. Create and verify all 16 V3 collection index groups on live Atlas `ummo_ecommerce_preview`
    const createdIndexSummary = {};
    let totalCustomIndexes = 0;
    for (const [colName, specs] of Object.entries(V3_COLLECTION_INDEX_SPECS)) {
      const col = previewDb.collection(colName);
      for (const spec of specs) {
        await col.createIndex(spec.key, {
          name: spec.name,
          unique: Boolean(spec.unique),
          sparse: Boolean(spec.sparse),
        });
      }
      const liveIdxs = await col.indexes();
      const liveNames = liveIdxs.map((i) => i.name);
      for (const spec of specs) {
        assert.ok(
          liveNames.includes(spec.name),
          `Missing index ${spec.name} on ${TARGET_PREVIEW_DB}.${colName}`
        );
      }
      createdIndexSummary[colName] = specs.map((s) => s.name);
      totalCustomIndexes += specs.length;
    }

    // 6. Seed 100% synthetic preview data into `ummo_ecommerce_preview`
    const nowIso = new Date().toISOString();
    const ephemeralPreviewAdminPass = `PrevQa!${crypto.randomBytes(8).toString("hex")}9A`;
    const ephemeralPreviewHash = hashAdminPassword(ephemeralPreviewAdminPass);

    const syntheticProduct777 = {
      id: 777,
      productId: "777",
      sku: "UMMO-PREV-777",
      slug: "uomo-heritage-cashmere-overcoat-777",
      title: "UOMO Heritage Cashmere Overcoat (Preview Synthetic)",
      titleBn: "উমো হেরিটেজ কাশ্মীর ওভারকোট (প্রিভিউ সিন্থেটিক)",
      description:
        "Synthetic preview catalog item for isolated V3 QA. Double-breasted tailored wool-cashmere overcoat.",
      descriptionBn:
        "আইসোলেটেড প্রিভিউ টেস্টের জন্য সিন্থেটিক পণ্য। প্রিমিয়াম উল-কাশ্মীর ওভারকোট।",
      category: "men",
      department: "men",
      subcategory: "jackets-coats",
      brand: "UOMO Atelier",
      price: 140,
      basePrice: 140,
      currency: CURRENCY_POLICY.authoritativeCurrency,
      stock: 6,
      status: "ACTIVE",
      thumbnail:
        "https://res.cloudinary.com/wxjt7d8q/image/upload/f_auto,q_auto,w_600/ummo_products/product_12",
      image:
        "https://res.cloudinary.com/wxjt7d8q/image/upload/f_auto,q_auto,w_600/ummo_products/product_12",
      images: [
        "https://res.cloudinary.com/wxjt7d8q/image/upload/f_auto,q_auto,w_600/ummo_products/product_12",
      ],
      sizes: ["L", "M"],
      colors: [
        { name: "Black", hex: "#111827" },
        { name: "Blue", hex: "#1E3A8A" },
      ],
      variants: [
        {
          variantId: buildCanonicalVariantId("777", "L", "Black"),
          variantKey: buildCanonicalVariantKey("L", "Black"),
          sku: "UMMO-PREV-777-L-BLACK",
          size: "L",
          color: "Black",
          colorHex: "#111827",
          price: 140,
          stock: 0,
          status: "ACTIVE",
        },
        {
          variantId: buildCanonicalVariantId("777", "M", "Blue"),
          variantKey: buildCanonicalVariantKey("M", "Blue"),
          sku: "UMMO-PREV-777-M-BLUE",
          size: "M",
          color: "Blue",
          colorHex: "#1E3A8A",
          price: 140,
          stock: 6,
          status: "ACTIVE",
        },
      ],
      variantStockMap: {
        [buildCanonicalVariantKey("L", "Black")]: 0,
        [buildCanonicalVariantKey("M", "Blue")]: 6,
      },
      schemaVersion: V3_SCHEMA_VERSION,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await previewDb.collection("store_config").insertMany([
      {
        _id: "security_guard",
        syntheticPreviewOnly: true,
        ownerAuth: {
          uid: "admin-ummo-preview-synthetic",
          email: "preview.owner@ummo-preview.test",
          passwordHash: ephemeralPreviewHash,
          passwordUpdatedAt: nowIso,
          sessionInvalidBeforeMs: Date.now() - 1000,
        },
        revokedJtis: {},
        loginAttempts: {},
        updatedAt: nowIso,
      },
      {
        _id: "global",
        syntheticPreviewOnly: true,
        customProducts: [syntheticProduct777],
        deletedIds: [],
        coupons: [
          {
            code: "PREVIEW10",
            discountType: "percentage",
            discountValue: 10,
            minOrderAmount: 50,
            maxDiscountAmount: 30,
            active: true,
            usageLimit: 100,
            usedCount: 0,
          },
        ],
        discountCampaigns: [],
        updatedAt: nowIso,
      },
    ]);

    await previewDb.collection("products").insertOne({
      productId: "777",
      sku: "UMMO-PREV-777",
      slug: syntheticProduct777.slug,
      title: syntheticProduct777.title,
      department: "men",
      category: "men",
      basePrice: 140,
      currency: "USD",
      stock: 6,
      status: "ACTIVE",
      schemaVersion: V3_SCHEMA_VERSION,
      createdAt: nowIso,
    });

    await previewDb.collection("product_variants").insertMany(
      syntheticProduct777.variants.map((v) => ({
        ...v,
        productId: "777",
        currency: "USD",
        schemaVersion: V3_SCHEMA_VERSION,
      }))
    );

    await previewDb
      .collection("knowledge_documents")
      .insertMany(DEFAULT_SEEDED_KNOWLEDGE_DOCS.map((d) => ({ ...d, updatedAt: nowIso })));

    // 7. Verify Unique SKU Constraints (`E11000`) on BOTH `products.sku` and `product_variants.sku`
    let duplicateProductSkuBlocked = false;
    try {
      await previewDb.collection("products").insertOne({
        productId: "999-COLLISION",
        sku: "UMMO-PREV-777",
        title: "Duplicate Parent SKU Probe",
        status: "ACTIVE",
      });
    } catch (err) {
      duplicateProductSkuBlocked = err?.code === 11000;
    }
    assert.equal(
      duplicateProductSkuBlocked,
      true,
      "Atlas unique index idx_products_sku_unique must reject duplicate parent SKU with E11000"
    );

    let duplicateVariantSkuBlocked = false;
    try {
      await previewDb.collection("product_variants").insertOne({
        variantId: "999::S::Red",
        productId: "999",
        variantKey: "size:s|color:red",
        sku: "UMMO-PREV-777-L-BLACK",
        stock: 2,
      });
    } catch (err) {
      duplicateVariantSkuBlocked = err?.code === 11000;
    }
    assert.equal(
      duplicateVariantSkuBlocked,
      true,
      "Atlas unique index idx_variants_sku_unique must reject duplicate variant SKU with E11000"
    );

    // 8. Verify AES-256-GCM Customer Contact Encryption at Rest in `ummo_ecommerce_preview.waitlist_requests`
    const rawSyntheticEmail = "synth.waiter@preview.example";
    const rawSyntheticPhone = "+8801700009999";
    const waitlistDoc = {
      waitlistId: "WL-PREV-VERIFY-1",
      productId: "777",
      variantKey: buildCanonicalVariantKey("L", "Black"),
      status: "SUBSCRIBED",
      subjectHash: hashContactIdentifier(rawSyntheticEmail),
      encryptedEmail: encryptContactField(rawSyntheticEmail),
      encryptedWhatsapp: encryptContactField(rawSyntheticPhone),
      maskedEmail: maskContactDisplay(rawSyntheticEmail),
      maskedWhatsapp: maskContactDisplay(rawSyntheticPhone),
      idempotencyKey: "wl-prev-idem-1",
      createdAt: nowIso,
      expiresAt: new Date(Date.now() + 90 * 86400 * 1000).toISOString(),
    };
    await previewDb.collection("waitlist_requests").insertOne(waitlistDoc);

    const storedWaitlistBson = await previewDb
      .collection("waitlist_requests")
      .findOne({ waitlistId: "WL-PREV-VERIFY-1" });
    const serializedStored = JSON.stringify(storedWaitlistBson);
    assert.equal(serializedStored.includes(rawSyntheticEmail), false);
    assert.equal(serializedStored.includes("01700009999"), false);
    assert.ok(storedWaitlistBson.encryptedEmail.startsWith("v3gcm:"));
    assert.ok(storedWaitlistBson.encryptedWhatsapp.startsWith("v3gcm:"));
    assert.equal(
      decryptContactField(storedWaitlistBson.encryptedEmail),
      rawSyntheticEmail
    );
    assert.equal(
      decryptContactField(storedWaitlistBson.encryptedWhatsapp),
      rawSyntheticPhone
    );

    // Clean up temporary waitlist verification doc so preview starts clean
    await previewDb
      .collection("waitlist_requests")
      .deleteOne({ waitlistId: "WL-PREV-VERIFY-1" });

    // 9. Verify Notification Outbox Deduplication (`E11000` on `idempotencyKey`)
    await previewDb.collection("notification_outbox").insertOne({
      jobId: "JOB-PREV-1",
      idempotencyKey: "outbox-idem-777-cycle-1",
      channel: "EMAIL",
      status: "PENDING",
      nextAttemptAt: nowIso,
      createdAt: nowIso,
    });
    let duplicateOutboxBlocked = false;
    try {
      await previewDb.collection("notification_outbox").insertOne({
        jobId: "JOB-PREV-2",
        idempotencyKey: "outbox-idem-777-cycle-1",
        channel: "EMAIL",
        status: "PENDING",
        nextAttemptAt: nowIso,
        createdAt: nowIso,
      });
    } catch (err) {
      duplicateOutboxBlocked = err?.code === 11000;
    }
    assert.equal(duplicateOutboxBlocked, true);
    const outboxCount = await previewDb
      .collection("notification_outbox")
      .countDocuments({ idempotencyKey: "outbox-idem-777-cycle-1" });
    assert.equal(outboxCount, 1);
    await previewDb.collection("notification_outbox").deleteMany({});

    // 10. Verify Isolated Backup & Restore Procedure on `ummo_ecommerce_preview`
    const backupProducts = await previewDb.collection("products").find({}).toArray();
    const backupVariants = await previewDb
      .collection("product_variants")
      .find({})
      .toArray();
    assert.equal(backupProducts.length, 1);
    assert.equal(backupVariants.length, 2);

    // Simulate loss inside `ummo_ecommerce_preview` ONLY
    await previewDb.collection("products").deleteMany({});
    await previewDb.collection("product_variants").deleteMany({});
    assert.equal(await previewDb.collection("products").countDocuments(), 0);

    // Restore from backup snapshot
    await previewDb.collection("products").insertMany(backupProducts);
    await previewDb.collection("product_variants").insertMany(backupVariants);
    assert.equal(await previewDb.collection("products").countDocuments(), 1);
    assert.equal(
      await previewDb.collection("product_variants").countDocuments(),
      2
    );

    // 11. Read-only post-flight check of production `ummo_ecommerce` -> 0 mutations!
    const prodAfter = await snapshotProductionMetadataReadOnly(client);
    assert.deepEqual(
      prodAfter,
      prodBefore,
      "CRITICAL: Production ummo_ecommerce metadata must be 100% identical before and after preview provisioning!"
    );

    const report = {
      status: "PASS",
      previewDatabase: TARGET_PREVIEW_DB,
      productionDatabaseUntouched: true,
      productionCountsBeforeAndAfter: prodAfter.counts,
      v3CollectionsIndexedInPreview: Object.keys(createdIndexSummary).length,
      totalCustomIndexesVerifiedOnAtlas: totalCustomIndexes,
      uniqueParentSkuConstraintVerified: duplicateProductSkuBlocked,
      uniqueVariantSkuConstraintVerified: duplicateVariantSkuBlocked,
      aes256GcmPiiEncryptionAtRestVerified: true,
      outboxIdempotencyDedupeVerifiedOnAtlas: duplicateOutboxBlocked,
      isolatedPreviewRestoreDrillPassed: true,
      overprivilegedAtlasAdminRejectedInPreviewMode:
        overprivCheck.reasonCode === "PREVIEW_SERVER_ROLE_OVERPRIVILEGED",
    };
    console.log(JSON.stringify(report, null, 2));
    return report;
  } finally {
    if (prevPiiKey === undefined) delete process.env.PII_ENCRYPTION_KEY;
    else process.env.PII_ENCRYPTION_KEY = prevPiiKey;
    await client.close().catch(() => {});
  }
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  provisionAndVerifyPreviewDatabase().catch((err) => {
    console.error("PREVIEW_PROVISION_ERROR:", err.message);
    process.exit(1);
  });
}
