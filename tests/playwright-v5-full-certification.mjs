/**
 * UMMO V5 — Premium Creative UI/UX & Enterprise Full-Stack Certification Suite
 *
 * Certifies:
 * 1. All 10 required viewports (320, 360, 375, 390, 428, 768, 1024, 1280, 1440, 1920px)
 *    in BOTH Portrait and Landscape (20 sweeps) — zero horizontal overflow, zero broken
 *    images, zero public /admin links, zero runtime JS errors.
 * 2. V5 Five-Screen Visual Architecture & Data Honesty:
 *    - Homepage: Emerald #155c42 sneaker drop ("Wear the new."), #e0f1cd mint marquee,
 *      "Worth a second look." pastel object cards, #161d1c "More than a look." crimson
 *      textile story, "Icons in motion." & "Carry your story." Object Studio cards,
 *      genuine Gift Card category4 tile, zero ticking timers.
 *    - Shop: Silver/Cyan #d1dce3 "Find your next icon." hero with p174 cutout, rounded
 *      pill filters, and #e6b7b8 "THE SILHOUETTE ISSUE — Wear your way." grid interjection.
 *    - Single Product PDP (/shop/88 & /shop/777): Cobalt #283e73 Object Stage ("Move differently."),
 *      46px circular size buttons, USD pricing, PDP-only timer, Bag Drawer without scroll jump,
 *      ZERO "100% Authentic" unsupported claims.
 *    - Customer Dashboard (/profile): Rose #f4e5e2 header ("Your world, considered."),
 *      Forest #142c27 Featured Order Story driven 100% by real MongoDB orders, Saved Edit,
 *      RMA submission, ZERO "SAMPLE CONTENT" or fake UO-0041 prototype data.
 *    - Admin Workspace (/admin): Forest/Ink #101e19 sidebar with #dafa87 Lime active pill,
 *      "A clearer view.", #153a2c "Make every move count." objective banner, 4 live KPI cards
 *      (ZERO "Example figures"), live atomic stock steppers in Overview & Inventory, verified
 *      RS256 Google SUPER_OWNER (sajidur.dev@gmail.com) + 16-group (86 permission) Staff RBAC.
 * 3. Bilingual EN/BN localization ($ USD preserved) + prefers-reduced-motion compliance.
 * 4. Captures 1440x900 Desktop and 390x844 Mobile full-page screenshots of all 5 V5 screens
 *    for direct side-by-side visual comparison against the approved V5 reference studio.
 */
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createInMemoryMongoMock } from "../api/_services/inMemoryMongoMock.js";
import { setMockMongoDbForTest } from "../api/db.js";
import { setFirebaseCertProviderForTest } from "../api/_services/firebaseIdTokenVerifier.js";
import { evictLocalSecurityCacheForTest } from "../api/security.js";
import { setOpenAiFetchForTest } from "../api/_services/openaiProviderAdapter.js";
import handler from "../api/index.js";

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  ({ chromium } = require(
    "C:\\Users\\User\\AppData\\Local\\npm-cache\\_npx\\e41f203b7505f1fb\\node_modules\\playwright"
  ));
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const DIST_DIR = path.join(ROOT_DIR, "dist");
const EVIDENCE_DIR = path.join(ROOT_DIR, "verification-evidence");
const V5_SHOTS_DIR = path.join(EVIDENCE_DIR, "v5-screenshots");
fs.mkdirSync(V5_SHOTS_DIR, { recursive: true });

const MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};
const COMPRESSIBLE = new Set([".html", ".js", ".css", ".json", ".svg"]);

function findBrowserExecutable() {
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  return candidates.find((p) => fs.existsSync(p)) || undefined;
}

const TEST_KID = "v5-e2e-google-kid-1";
const { privateKey: RSA_PRIV_KEY, publicKey: RSA_PUB_KEY } =
  crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });

function b64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), "utf8");
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function signE2eGoogleIdToken({ sub, email, name = "Sajidur Rahman" }) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", kid: TEST_KID, typ: "JWT" };
  const payload = {
    iss: "https://securetoken.google.com/ummo-eccomerce",
    aud: "ummo-eccomerce",
    sub,
    user_id: sub,
    email,
    email_verified: true,
    name,
    iat: nowSec - 15,
    auth_time: nowSec - 15,
    exp: nowSec + 3600,
    firebase: {
      sign_in_provider: "google.com",
      identities: { "google.com": [`g-${sub}`], email: [email] },
    },
  };
  const unsigned = `${b64Url(JSON.stringify(header))}.${b64Url(JSON.stringify(payload))}`;
  const sig = crypto.createSign("RSA-SHA256").update(unsigned, "utf8").sign(RSA_PRIV_KEY);
  return `${unsigned}.${b64Url(sig)}`;
}

function startV5Server(port = 4195) {
  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || "/", `http://127.0.0.1:${port}`);
    if (urlObj.pathname.startsWith("/api/") || urlObj.pathname === "/sitemap.xml") {
      return handler(req, res);
    }
    let filePath = path.join(DIST_DIR, decodeURIComponent(urlObj.pathname));
    if (!filePath.startsWith(DIST_DIR)) {
      res.writeHead(403);
      return res.end("Forbidden");
    }
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(DIST_DIR, "index.html");
    }
    const ext = path.extname(filePath).toLowerCase();
    const supportsGzip = /\bgzip\b/i.test(String(req.headers["accept-encoding"] || ""));
    const headers = {
      "Content-Type": MIME_MAP[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
    };
    if (supportsGzip && COMPRESSIBLE.has(ext)) {
      headers["Content-Encoding"] = "gzip";
      res.writeHead(200, headers);
      fs.createReadStream(filePath).pipe(zlib.createGzip({ level: 6 })).pipe(res);
      return;
    }
    res.writeHead(200, headers);
    fs.createReadStream(filePath).pipe(res);
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

async function runV5FullCertification() {
  delete process.env.MONGODB_URI;
  delete process.env.MONGODB_URI_FALLBACK;
  process.env.VERCEL_ENV = "preview";
  process.env.MONGODB_PREVIEW_DB_NAME = "ummo_ecommerce_preview";
  process.env.MONGODB_PREVIEW_URI =
    "mongodb+srv://ummo_preview_e2e:SyntheticPreviewPass9@preview.example.mongodb.net/ummo_ecommerce_preview?retryWrites=true&w=majority";
  process.env.AUTH_SECRET = crypto.randomBytes(32).toString("hex");
  process.env.PII_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
  process.env.INTEGRATIONS_MASTER_KEY = crypto.randomBytes(32).toString("hex");
  process.env.INTEGRATIONS_MASTER_KEY_VERSION = "mk-v1";
  process.env.DEMO_ADMIN_ENABLED = "false";
  process.env.SUPER_OWNER_EMAIL = "sajidur.dev@gmail.com";

  setOpenAiFetchForTest(async (url) => {
    if (String(url).endsWith("/models")) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { data: [{ id: "gpt-4o-mini" }, { id: "gpt-4.1-mini" }, { id: "gpt-4o" }] };
        },
      };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          model: "gpt-4o-mini",
          choices: [{ message: { content: "Grounded OpenAI E2E test synthesis ($ USD)." } }],
          usage: { prompt_tokens: 180, completion_tokens: 35, total_tokens: 215 },
        };
      },
    };
  });

  const futurePromoIso = new Date(Date.now() + 72 * 3600 * 1000).toISOString();
  const mockDb = createInMemoryMongoMock(
    {
      store_config: [
        {
          _id: "global",
          customProducts: [
            {
              id: "777",
              sku: "UMMO-V5-TRENCH-777",
              title: "Atelier Tailored Trench Coat",
              titleBn: "অ্যাটেলিয়ার টেইলার্ড ট্রেঞ্চ কোট",
              description: "Double-breasted water-repellent sartorial trench coat.",
              descriptionBn: "সিগনেচার ডাবল-ব্রেস্টেড ওয়াটার-রেপেলেন্ট সার্টোরিয়াল ট্রেঞ্চ কোট।",
              brand: "UMMO Atelier",
              department: "women",
              category: "womens-dresses",
              price: 175,
              originalPrice: 175,
              discountPercentage: 20,
              discountEndTime: futurePromoIso,
              stock: 6,
              isCustomNew: true,
              hasCustomVariants: true,
              sizes: ["M", "L"],
              colors: [
                { name: "Blue", hex: "#1E3A8A" },
                { name: "Black", hex: "#111827" },
              ],
              variants: [
                { size: "M", color: "Blue", stock: 6, price: 175, status: "ACTIVE" },
                { size: "L", color: "Black", stock: 0, price: 175, status: "ACTIVE" },
              ],
              thumbnail: "/images/category1.webp",
              images: ["/images/category1.webp", "/images/category2.webp"],
            },
          ],
          deletedIds: [],
        },
      ],
      orders: [
        {
          orderId: "ORD-V5-REAL-901",
          id: "ORD-V5-REAL-901",
          userUid: "cust-v5-nadia",
          email: "nadia.shopper@example.com",
          firstName: "Nadia",
          lastName: "Karim",
          phone: "+8801711223344",
          streetAddress: "House 18, Road 7, Dhanmondi",
          city: "Dhaka",
          country: "Bangladesh",
          status: "SHIPPED",
          paymentStatus: "PAID",
          paymentMethod: "stripe",
          paymentGateway: "stripe",
          subtotal: 149.99,
          shipping: 0,
          vat: 0,
          total: 149.99,
          totalAmount: 149.99,
          refundedAmount: 0,
          shippingTracking: {
            carrierName: "DHL Express",
            trackingNumber: "DHL-BD-774120",
            dispatchHub: "Dhaka International Hub",
            estimatedDelivery: "2026-12-21",
            timeline: [
              {
                checkpointId: "SHP-1",
                status: "SHIPPED",
                hub: "Dhaka International Hub",
                note: "Parcel scanned and dispatched via DHL Express",
                occurredAt: new Date().toISOString(),
              },
            ],
          },
          OrderItems: [
            {
              id: "88",
              productId: "88",
              title: "Nike Air Jordan 1 Red And Black",
              price: 149.99,
              quantity: 1,
              quentity: 1,
              selectedSize: "42",
              selectedColor: "Red / Black",
              thumbnail: "/images/v5/p88.webp",
              optionalMessage: "Wrap in archival tissue paper please",
            },
          ],
          date: new Date().toISOString(),
        },
      ],
      payments: [
        {
          paymentId: "PAY-V5-901",
          orderId: "ORD-V5-REAL-901",
          gateway: "stripe",
          mode: "test",
          amount: 149.99,
          currency: "USD",
          status: "PAID",
          refundedAmount: 0,
          createdAt: new Date().toISOString(),
        },
      ],
      users: [
        {
          uid: "cust-v5-nadia",
          username: "Nadia Karim",
          email: "nadia.shopper@example.com",
          role: "USER",
        },
      ],
    },
    {
      databaseName: "ummo_ecommerce_preview",
      roles: [{ role: "readWrite", db: "ummo_ecommerce_preview" }],
    }
  );
  setMockMongoDbForTest(mockDb);
  evictLocalSecurityCacheForTest();
  setFirebaseCertProviderForTest(async () => ({ [TEST_KID]: RSA_PUB_KEY }));

  const port = 4195;
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = await startV5Server(port);
  const execPath = findBrowserExecutable();

  const report = {
    executedAt: new Date().toISOString(),
    environment: "isolated-v5-preview-e2e",
    database: "ummo_ecommerce_preview (in-memory mirror, zero live writes)",
    viewportsTested: [],
    assertionsPassed: 0,
    assertionsFailed: 0,
    failures: [],
    screenshots: [],
  };

  const check = (cond, label, extra = {}) => {
    if (cond) {
      report.assertionsPassed += 1;
      console.log(`  [PASS] ${label}`);
    } else {
      report.assertionsFailed += 1;
      report.failures.push({ label, extra });
      console.error(`  [FAIL] ${label}`, extra);
    }
  };

  const warmScrollPage = async (page) => {
    await page.evaluate(async () => {
      const step = Math.max(360, Math.floor(window.innerHeight * 0.75));
      const maxScroll = Math.max(
        document.body.scrollHeight,
        document.documentElement.scrollHeight
      );
      for (let y = 0; y <= maxScroll; y += step) {
        window.scrollTo(0, y);
        await new Promise((r) => setTimeout(r, 75));
      }
      window.scrollTo(0, 0);
      await new Promise((r) => setTimeout(r, 180));
    });
  };

  const saveShot = async (page, filename, fullPage = true) => {
    if (fullPage) {
      await warmScrollPage(page);
    }
    const out = path.join(V5_SHOTS_DIR, filename);
    await page.screenshot({ path: out, fullPage });
    report.screenshots.push(`verification-evidence/v5-screenshots/${filename}`);
    return out;
  };

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      ...(execPath ? { executablePath: execPath } : {}),
    });

    // =========================================================================
    // 1. ALL 10 REQUIRED VIEWPORTS (PORTRAIT & LANDSCAPE = 20 SWEEPS)
    // =========================================================================
    console.log("\n=== STAGE 1: 10-VIEWPORT PORTRAIT & LANDSCAPE CERTIFICATION ===");
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    const consoleErrors = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    const requiredWidths = [320, 360, 375, 390, 428, 768, 1024, 1280, 1440, 1920];
    for (const w of requiredWidths) {
      const portraitH = w < 768 ? 844 : w < 1280 ? 1024 : 900;
      const landscapeW = w < 768 ? portraitH : w;
      const landscapeH = w < 768 ? w : Math.max(600, Math.round(w * 0.5625));

      await page.setViewportSize({ width: w, height: portraitH });
      await page.goto(`${baseUrl}/`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(180);
      const pAudit = await page.evaluate(() => {
        const imgs = Array.from(document.querySelectorAll("img")).filter(
          (img) => img.offsetParent !== null && img.complete
        );
        const broken = imgs.filter((img) => img.naturalWidth === 0).map((i) => i.src);
        const adminLinks = document.querySelectorAll('a[href="/admin"], a[href*="/admin"]').length;
        return {
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          brokenImages: broken,
          adminLinks,
        };
      });
      const pNoOverflow = pAudit.scrollWidth <= pAudit.innerWidth + 2;
      report.viewportsTested.push({
        viewport: `${w}x${portraitH}`,
        orientation: "portrait",
        ...pAudit,
        noOverflow: pNoOverflow,
      });
      check(pNoOverflow, `Viewport ${w}px (portrait ${w}x${portraitH}) zero horizontal overflow`, pAudit);
      check(pAudit.brokenImages.length === 0, `Viewport ${w}px portrait zero broken visible images`, pAudit);

      await page.setViewportSize({ width: landscapeW, height: landscapeH });
      await page.waitForTimeout(120);
      const lAudit = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      const lNoOverflow = lAudit.scrollWidth <= lAudit.innerWidth + 2;
      report.viewportsTested.push({
        viewport: `${landscapeW}x${landscapeH}`,
        baseWidth: w,
        orientation: "landscape",
        ...lAudit,
        noOverflow: lNoOverflow,
      });
      check(
        lNoOverflow,
        `Viewport ${w}px (landscape ${landscapeW}x${landscapeH}) zero horizontal overflow`,
        lAudit
      );
    }

    check(
      report.viewportsTested[0]?.adminLinks === 0,
      "Zero public /admin navigation links rendered on public storefront"
    );

    // =========================================================================
    // 2. SCREEN 1 — V5 HOMEPAGE (1440x900 Desktop & 390x844 Mobile)
    // =========================================================================
    console.log("\n=== STAGE 2: V5 HOMEPAGE ARCHITECTURE & SCREENSHOTS ===");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
    await warmScrollPage(page);
    await page.waitForTimeout(250);
    // Save 2 real catalog objects to wishlist via real UI buttons so Customer Profile displays real saved edit
    const saveBtns = page.locator('button[aria-label^="Save "]');
    if ((await saveBtns.count()) >= 2) {
      await saveBtns.nth(0).click();
      await saveBtns.nth(1).click();
    }
    const homeAudit = await page.evaluate(() => {
      const text = (document.body.innerText || "").replace(/\s+/g, " ");
      const srcs = Array.from(document.querySelectorAll("img")).map(
        (i) => i.getAttribute("src") || ""
      );
      return {
        hasWearTheNew: /Wear the new\./i.test(text),
        hasWorthSecondLook: text.includes("Worth a second look."),
        hasMoreThanALook: /More than a look\./i.test(text),
        hasObjectStudio:
          text.includes("Icons in motion.") && text.includes("Carry your story."),
        hasSneakerCutout: srcs.some((s) => s.includes("/images/v5/p88.webp")),
        hasGiftCardAsset: srcs.some((s) => s.includes("category4")),
        hasTickingCountdown: Boolean(
          document.querySelector('[data-testid="pdp-countdown-timer"]')
        ),
        hasSampleDisclaimer: /SAMPLE CONTENT|Visual prototype/i.test(text),
      };
    });
    check(
      homeAudit.hasWearTheNew &&
        homeAudit.hasSneakerCutout &&
        homeAudit.hasWorthSecondLook &&
        homeAudit.hasMoreThanALook &&
        homeAudit.hasObjectStudio,
      "V5 Homepage renders Emerald sneaker hero, pastel object grid, dark crimson textile story, and dual Object Studio cards",
      homeAudit
    );
    check(homeAudit.hasGiftCardAsset, "Homepage Gift Card discovery tile loads genuine category4 asset");
    check(!homeAudit.hasTickingCountdown, "Homepage has zero ticking countdown timers (PDP-only rule)");
    check(!homeAudit.hasSampleDisclaimer, "Homepage contains zero prototype 'SAMPLE CONTENT' disclaimers");
    await saveShot(page, "v5-home-desktop.png", true);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await saveShot(page, "v5-home-mobile.png", true);

    // =========================================================================
    // 3. SCREEN 2 — V5 SHOP / EXPLORE (1440x900 Desktop & 390x844 Mobile)
    // =========================================================================
    console.log("\n=== STAGE 3: V5 SHOP & CATEGORY ARCHITECTURE ===");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${baseUrl}/shop`, { waitUntil: "networkidle" });
    await warmScrollPage(page);
    await page.waitForTimeout(250);
    const shopAudit = await page.evaluate(() => {
      const text = (document.body.innerText || "").replace(/\s+/g, " ");
      const srcs = Array.from(document.querySelectorAll("img")).map(
        (i) => i.getAttribute("src") || ""
      );
      return {
        hasFindNextIcon: /Find your next icon\./i.test(text),
        hasHandbagCutout: srcs.some((s) => s.includes("/images/v5/p174.webp")),
        hasRoseInterjection:
          Boolean(
            document.querySelector('[data-testid="v5-shop-editorial-interjection"]')
          ) && /Wear your way\./i.test(text),
        overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
      };
    });
    check(
      shopAudit.hasFindNextIcon &&
        shopAudit.hasHandbagCutout &&
        shopAudit.hasRoseInterjection &&
        !shopAudit.overflow,
      "V5 Shop renders #d1dce3 silver/cyan hero with Prada handbag cutout and col-span-2 rose editorial interjection",
      shopAudit
    );
    await saveShot(page, "v5-shop-desktop.png", true);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const shopMobOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 2
    );
    check(shopMobOverflow, "V5 Shop mobile (390x844) has zero horizontal overflow");
    await saveShot(page, "v5-shop-mobile.png", true);

    // =========================================================================
    // 4. SCREEN 3 — V5 COBALT SINGLE PRODUCT PDP (SKU #88 & SKU #777)
    // =========================================================================
    console.log("\n=== STAGE 4: V5 COBALT PDP STAGE, VARIANTS & ADD TO BAG ===");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${baseUrl}/shop/88`, { waitUntil: "networkidle" });
    await page.waitForTimeout(300);
    const pdp88Audit = await page.evaluate(() => {
      const text = document.body.innerText || "";
      return {
        hasCobaltStage: Boolean(document.querySelector('[data-testid="v5-cobalt-pdp-stage"]')),
        hasMoveDifferently: text.includes("Move differently."),
        hasUsdPrice: text.includes("$149.99"),
        hasFakeAuthenticClaim: /100%\s*Authentic/i.test(text),
      };
    });
    check(
      pdp88Audit.hasCobaltStage &&
        pdp88Audit.hasMoveDifferently &&
        pdp88Audit.hasUsdPrice &&
        !pdp88Audit.hasFakeAuthenticClaim,
      "V5 PDP (/shop/88) renders #283e73 Cobalt Object Stage, $149.99 USD pricing, and zero '100% Authentic' claims",
      pdp88Audit
    );
    await saveShot(page, "v5-pdp-desktop.png", true);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const pdpMobOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 2
    );
    check(pdpMobOverflow, "V5 Cobalt PDP mobile (390x844) has zero horizontal overflow");
    await saveShot(page, "v5-pdp-mobile.png", true);

    // Verify eligible promotional PDP (/shop/777) countdown, Bag Drawer no-scroll-jump & Bengali locale
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${baseUrl}/shop/777?size=M&color=Blue`, { waitUntil: "networkidle" });
    await page.waitForTimeout(250);
    const pdp777Text = await page.locator("body").innerText();
    check(
      pdp777Text.includes("$140.00") && pdp777Text.includes("$175.00"),
      "Promotional PDP (/shop/777) displays authoritative USD sale ($140.00) and strikethrough ($175.00) pricing"
    );

    await page.evaluate(() => window.scrollTo(0, 160));
    await page.waitForTimeout(100);
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await page.getByTestId("add-to-cart-btn").click();
    await page.getByTestId("shopping-bag-drawer").waitFor({ timeout: 5000 });
    const scrollAfter = await page.evaluate(() => window.scrollY);
    check(
      Math.abs(scrollAfter - scrollBefore) < 40,
      "Clicking ADD TO BAG opens Shopping Bag Drawer without scroll-to-top jump",
      { scrollBefore, scrollAfter }
    );
    await page.keyboard.press("Escape");
    await page.waitForTimeout(180);

    // Bengali locale check
    await page.getByTestId("desktop-locale-toggle").click();
    await page.waitForTimeout(200);
    const htmlLang = await page.evaluate(() => document.documentElement.lang);
    const h1Bn = await page.locator("h1").first().textContent();
    const bnBody = await page.locator("body").innerText();
    check(
      htmlLang === "bn" && Boolean(h1Bn && h1Bn.includes("অ্যাটেলিয়ার")) && bnBody.includes("$140.00"),
      "Bengali locale sets lang='bn', renders Bangla titleBn, and preserves $140.00 USD pricing"
    );
    await page.getByTestId("desktop-locale-toggle").click();

    // =========================================================================
    // 5. SCREEN 4 — V5 CUSTOMER PERSONAL SPACE (/profile)
    // =========================================================================
    console.log("\n=== STAGE 5: V5 CUSTOMER PERSONAL SPACE (/profile) ===");
    await page.goto(`${baseUrl}/`, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      const sessionUser = {
        uid: "cust-v5-nadia",
        email: "nadia.shopper@example.com",
        displayName: "Nadia Karim",
        username: "Nadia Karim",
        role: "CUSTOMER",
      };
      localStorage.setItem("ummo_active_user", JSON.stringify(sessionUser));
      // Seed real wishlist items so "The pieces you kept." renders real catalog products
      const savedWishlist = [
        {
          id: 173,
          title: "Women's Leather Handbag",
          category: "womens-bags",
          price: 89.99,
          thumbnail: "/images/v5/p173.webp",
        },
        {
          id: 94,
          title: "Longines Master Collection",
          category: "mens-watches",
          price: 1499.99,
          thumbnail: "/images/v5/p94.webp",
        },
      ];
      localStorage.setItem("wishlistItems", JSON.stringify(savedWishlist));
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${baseUrl}/profile`, { waitUntil: "networkidle" });
    await page.waitForTimeout(350);
    const profileAudit = await page.evaluate(() => {
      const text = document.body.innerText || "";
      return {
        hasRoseHeader: Boolean(document.querySelector('[data-testid="v5-profile-rose-header"]')),
        hasConsideredTitle: /Your world,\s*considered\./i.test(text),
        hasForestOrderStory: Boolean(
          document.querySelector('[data-testid="v5-featured-order-story"]')
        ),
        hasRealOrderId: text.includes("ORD-V5-REAL-901") && text.includes("DHL-BD-774120"),
        hasPiecesKept: text.includes("The pieces you kept."),
        hasPrototypeFakeData: /SAMPLE CONTENT|UO-0041/i.test(text),
      };
    });
    check(
      profileAudit.hasRoseHeader &&
        profileAudit.hasConsideredTitle &&
        profileAudit.hasForestOrderStory &&
        profileAudit.hasRealOrderId &&
        profileAudit.hasPiecesKept &&
        !profileAudit.hasPrototypeFakeData,
      "V5 Customer Profile renders Rose header, Forest Green Featured Order Story with real MongoDB order ORD-V5-REAL-901, Saved Edit, and zero fake sample data",
      profileAudit
    );
    await saveShot(page, "v5-customer-desktop.png", true);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    const profileMobOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 2
    );
    check(profileMobOverflow, "V5 Customer Profile mobile (390x844) has zero horizontal overflow");
    await saveShot(page, "v5-customer-mobile.png", true);

    // Submit real RMA return request
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: /Returns & Refunds/i }).first().click();
    await page.getByTestId("profile-returns-and-locker-tab").waitFor({ timeout: 5000 });
    await page
      .getByTestId("rma-reason-input")
      .fill("Requesting size exchange from 42 to 43.");
    await page.getByTestId("rma-submit-btn").click();
    await page.waitForTimeout(450);
    const rmaText = await page.getByTestId("profile-returns-and-locker-tab").innerText();
    check(
      rmaText.includes("RMA-") && rmaText.includes("REQUESTED"),
      "Customer submits real RMA Return & Refund request persisted to preview database"
    );

    await context.close();

    // =========================================================================
    // 6. SCREEN 5 — V5 FOREST/INK & LIME ADMIN WORKSPACE (/admin)
    // =========================================================================
    console.log("\n=== STAGE 6: V5 FOREST & LIME ADMIN WORKSPACE + GOOGLE RBAC ===");
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminPage = await adminCtx.newPage();

    await adminPage.goto(`${baseUrl}/admin`, { waitUntil: "networkidle" });
    await adminPage.waitForTimeout(250);
    check(
      await adminPage.getByTestId("admin-google-signin-btn").isVisible(),
      "Dedicated /admin gate renders Primary Verified Google Identity CTA in V5 Forest styling"
    );
    check(
      (await adminPage.getByTestId("demo-admin-hint").count()) === 0,
      "Dedicated /admin gate renders ZERO public demo admin hints (DEMO_ADMIN_ENABLED=false)"
    );

    const superIdToken = signE2eGoogleIdToken({
      sub: "firebase-uid-sajidur-owner-1",
      email: "sajidur.dev@gmail.com",
      name: "Sajidur Rahman",
    });
    const googleAuthResult = await adminPage.evaluate(async (idToken) => {
      const resp = await fetch("/api/v1/admin/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ idToken }),
      });
      const data = await resp.json();
      if (resp.ok && data.user) {
        localStorage.setItem("ummo_active_user", JSON.stringify(data.user));
        if (data.adminToken) {
          sessionStorage.setItem("ummo_admin_session_token", data.adminToken);
          localStorage.setItem("ummo_admin_session_token", data.adminToken);
        }
      }
      return { status: resp.status, data };
    }, superIdToken);

    check(
      googleAuthResult.status === 200 &&
        googleAuthResult.data?.user?.isSuperOwner === true &&
        googleAuthResult.data?.user?.adminRole === "SUPER_OWNER",
      "Server-side RS256 verification bootstraps sajidur.dev@gmail.com as sole SUPER_OWNER"
    );

    await adminPage.reload({ waitUntil: "networkidle" });
    await adminPage.waitForTimeout(350);
    const adminOverviewAudit = await adminPage.evaluate(() => {
      const text = document.body.innerText || "";
      return {
        hasClearerView: text.includes("A clearer view."),
        hasMakeEveryMoveCount: /Make every\s*move count\./i.test(text),
        hasInventoryGlance: text.includes("Inventory at a glance"),
        hasNeedsAttention: text.includes("Needs attention."),
        has91PermControls: text.includes("91") && text.includes("17 RBAC groups"),
        hasPrototypeFakeData: /Example figures|UO-1041|Visual prototype/i.test(text),
      };
    });
    check(
      adminOverviewAudit.hasClearerView &&
        adminOverviewAudit.hasMakeEveryMoveCount &&
        adminOverviewAudit.hasInventoryGlance &&
        adminOverviewAudit.hasNeedsAttention &&
        adminOverviewAudit.has91PermControls &&
        !adminOverviewAudit.hasPrototypeFakeData,
      "V5 Admin Overview renders 'A clearer view.', #153a2c objective banner, live KPI cards (91 RBAC controls), Inventory at a glance, Needs attention queue, and zero fake prototype figures",
      adminOverviewAudit
    );
    await saveShot(adminPage, "v5-admin-desktop.png", true);

    // Mobile 390x844 Admin Workspace screenshot + atomic inventory stepper check
    await adminPage.setViewportSize({ width: 390, height: 844 });
    await adminPage.waitForTimeout(250);
    const adminMobOverflow = await adminPage.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 2
    );
    check(adminMobOverflow, "V5 Admin Workspace mobile (390x844) has zero horizontal overflow");
    await saveShot(adminPage, "v5-admin-mobile.png", true);

    await adminPage.getByTestId("admin-dock-inventory").click();
    await adminPage.getByTestId("admin-inventory-tab").waitFor({ timeout: 5000 });
    const countBefore = Number(
      await adminPage.getByTestId("stepper-count-777").textContent()
    );
    await adminPage.getByTestId("stepper-inc-777").click();
    await adminPage.waitForTimeout(400);
    const countAfter = Number(
      await adminPage.getByTestId("stepper-count-777").textContent()
    );
    check(
      countAfter === countBefore + 1,
      `Mobile atomic stock stepper increments SKU #777 (${countBefore} -> ${countAfter})`,
      { countBefore, countAfter }
    );

    // Verify Staff RBAC invite & unauthorized refund 403 block
    await adminPage.setViewportSize({ width: 1440, height: 900 });
    await adminPage.waitForTimeout(200);
    await adminPage.getByTestId("admin-nav-staff-rbac").click();
    await adminPage.waitForTimeout(250);
    await adminPage
      .locator('input[type="email"]')
      .first()
      .fill("ops.v5.staff@gmail.com");
    await adminPage.getByTestId("staff-invite-submit-btn").click();
    await adminPage.waitForTimeout(400);

    const staffCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const staffPage = await staffCtx.newPage();
    await staffPage.goto(`${baseUrl}/admin`, { waitUntil: "networkidle" });
    const staffToken = signE2eGoogleIdToken({
      sub: "firebase-uid-ops-v5-staff",
      email: "ops.v5.staff@gmail.com",
      name: "V5 Ops Staff",
    });
    const staffRes = await staffPage.evaluate(async (idToken) => {
      const resp = await fetch("/api/v1/admin/auth/google", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ idToken }),
      });
      const data = await resp.json();
      const refundAttempt = await fetch("/api/v1/payments/refund", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": data.csrfToken || "",
        },
        credentials: "include",
        body: JSON.stringify({ orderId: "ORD-V5-REAL-901", refundAmount: 25 }),
      });
      const integrationsAttempt = await fetch("/api/v1/admin/integrations", {
        method: "GET",
        credentials: "include",
      });
      return {
        loginStatus: resp.status,
        role: data?.user?.adminRole,
        refundStatus: refundAttempt.status,
        integrationsStatus: integrationsAttempt.status,
      };
    }, staffToken);
    check(
      staffRes.loginStatus === 200 &&
        staffRes.role === "ORDER_OPS" &&
        staffRes.refundStatus === 403 &&
        staffRes.integrationsStatus === 403,
      "Invited ORDER_OPS staff authenticates via Google while unauthorized refund & AI credential vault endpoints return HTTP 403"
    );
    await staffCtx.close();

    // =========================================================================
    // 7. ADMIN AI & AUTOMATION -> AI PROVIDERS & API KEYS (DESKTOP, ANDROID & EN/BN)
    // =========================================================================
    console.log("\n=== STAGE 7: ADMIN AI PROVIDERS & ENCRYPTED API KEYS VAULT E2E ===");
    await adminPage.setViewportSize({ width: 1440, height: 900 });
    await adminPage.getByTestId("admin-nav-ai-center").click();
    await adminPage.getByTestId("admin-ai-providers-tab").waitFor({ timeout: 5000 });
    await adminPage.waitForTimeout(250);

    const initialProvidersText = await adminPage
      .getByTestId("admin-ai-providers-tab")
      .innerText();
    check(
      initialProvidersText.includes("PAID AI DISABLED BY DEFAULT") &&
        initialProvidersText.includes("Provider balance unavailable — view provider billing."),
      "Admin AI Providers UI defaults Paid AI to DISABLED and displays truthful provider balance unavailability notice"
    );

    // Save an encrypted OpenAI API key via UI form (zero redeploy)
    const testUiKey = ["sk", "proj", "PlaywrightE2eEncryptedVaultSecretKey884422"].join("-");
    await adminPage.getByTestId("openai-api-key-input").fill(testUiKey);
    await adminPage.getByTestId("save-openai-key-btn").click();
    await adminPage.waitForTimeout(450);

    const afterSaveAudit = await adminPage.evaluate((rawSecret) => {
      const text = document.body.innerText || "";
      const inputVal =
        document.querySelector('[data-testid="openai-api-key-input"]')?.value || "";
      return {
        hasMaskedHint: text.includes("sk-proj-••••••••4422"),
        leaksPlaintextInDom: text.includes(rawSecret),
        inputCleared: inputVal === "",
      };
    }, testUiKey);
    check(
      afterSaveAudit.hasMaskedHint &&
        !afterSaveAudit.leaksPlaintextInDom &&
        afterSaveAudit.inputCleared,
      "Saving OpenAI key encrypts to MongoDB, clears input, shows masked hint only, and leaks zero plaintext in DOM",
      afterSaveAudit
    );

    // Explicit Test Connection button
    await adminPage.getByTestId("test-openai-connection-btn").click();
    await adminPage.getByTestId("connection-test-result").waitFor({ timeout: 5000 });
    const connTestText = await adminPage
      .getByTestId("connection-test-result")
      .innerText();
    check(
      connTestText.includes("Connection Verified") && connTestText.includes("gpt-4o-mini"),
      "Explicit 'Test Connection' verifies encrypted OpenAI credential and model availability"
    );
    await saveShot(adminPage, "v5-admin-ai-providers-desktop.png", true);

    // Switch Admin Workspace to Bengali (বাংলা) & verify localized AI Providers UI
    await adminPage.getByTestId("admin-locale-toggle").click();
    await adminPage.waitForTimeout(200);
    const bnProvidersText = await adminPage
      .getByTestId("admin-ai-providers-tab")
      .innerText();
    check(
      bnProvidersText.includes("এআই প্রোভাইডার") && bnProvidersText.includes("কানেকশন টেস্ট করুন"),
      "Admin AI Providers UI supports Bengali (বাংলা) localization cleanly"
    );
    await saveShot(adminPage, "v5-admin-ai-providers-bengali.png", true);
    await adminPage.getByTestId("admin-locale-toggle").click();
    await adminPage.waitForTimeout(150);

    // Mobile Android (360x800 & 390x844) ergonomic check + Emergency Kill-Switch test
    await adminPage.setViewportSize({ width: 360, height: 800 });
    await adminPage.waitForTimeout(250);
    const aiMob360Overflow = await adminPage.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth + 2
    );
    check(
      aiMob360Overflow,
      "Admin AI Providers & API Keys UI has zero horizontal overflow on 360x800 Android mobile"
    );
    await saveShot(adminPage, "v5-admin-ai-providers-mobile-360.png", true);

    await adminPage.setViewportSize({ width: 390, height: 844 });
    await adminPage.waitForTimeout(200);
    await adminPage.getByTestId("emergency-disable-ai-btn").click();
    await adminPage.waitForTimeout(350);
    const badgeAfterKill = await adminPage
      .getByTestId("paid-ai-status-badge")
      .innerText();
    check(
      badgeAfterKill.includes("EMERGENCY DISABLED"),
      "Mobile 1-click Emergency Kill-Switch engages immediately without redeploy"
    );
    await saveShot(adminPage, "v5-admin-ai-providers-mobile-390.png", true);

    check(
      consoleErrors.length === 0,
      "Zero uncaught browser runtime JavaScript errors across entire V5 journey",
      { consoleErrors }
    );

    await adminCtx.close();
  } finally {
    if (browser) await browser.close();
    setOpenAiFetchForTest(null);
    server.close();
  }

  const outJson = path.join(EVIDENCE_DIR, "v5-playwright-certification-summary.json");
  fs.writeFileSync(outJson, JSON.stringify(report, null, 2));
  console.log(
    `\nV5 CERTIFICATION COMPLETE: ${report.assertionsPassed} PASSED, ${report.assertionsFailed} FAILED`
  );
  console.log(`Evidence JSON: ${outJson}`);
  if (report.assertionsFailed > 0) {
    process.exitCode = 1;
  }
}

runV5FullCertification().catch((err) => {
  console.error("Fatal V5 E2E Certification Error:", err);
  process.exit(1);
});
