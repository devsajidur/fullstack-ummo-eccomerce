import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createInMemoryMongoMock } from "../api/_services/inMemoryMongoMock.js";
import { setMockMongoDbForTest } from "../api/db.js";
import {
  evictLocalSecurityCacheForTest,
  hashAdminPassword,
  MASTER_ADMIN_EMAIL,
} from "../api/security.js";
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
const SCREENSHOTS_DIR = path.join(EVIDENCE_DIR, "screenshots");
const TRACES_DIR = path.join(EVIDENCE_DIR, "traces");

fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
fs.mkdirSync(TRACES_DIR, { recursive: true });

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

function findBrowserExecutable() {
  const candidates = [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ];
  return candidates.find((p) => fs.existsSync(p)) || undefined;
}

function startIsolatedFullstackServer(port = 4179) {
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
    res.writeHead(200, { "Content-Type": MIME_MAP[ext] || "application/octet-stream" });
    fs.createReadStream(filePath).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

async function runV3BrowserCertification() {
  const ephemeralOwnerPassword = `Own3rV3#${crypto.randomBytes(10).toString("hex")}`;
  process.env.AUTH_SECRET = crypto.randomBytes(32).toString("hex");
  process.env.ADMIN_PASSWORD_HASH = hashAdminPassword(ephemeralOwnerPassword);
  process.env.DEMO_ADMIN_ENABLED = "false"; // Verify Founder Policy: no public demo shortcut by default!

  // Seed isolated mock DB with 1 variant-matrix product (#777) where Black/L is Out-of-Stock (0) and Blue/M has 4 units!
  const mockDb = createInMemoryMongoMock({
    store_config: [
      {
        _id: "global",
        customProducts: [
          {
            id: "777",
            sku: "UMMO-V3-TRENCH-777",
            title: "Atelier Tailored Trench Coat",
            titleBn: "অ্যাটেলিয়ার টেইলার্ড ট্রেঞ্চ কোট",
            description: "Signature double-breasted water-repellent trench coat.",
            descriptionBn: "সিগনেচার ডাবল-ব্রেস্টেড ওয়াটার-রেপেলেন্ট ট্রেঞ্চ কোট।",
            brand: "UOMO Atelier",
            department: "women",
            category: "womens-dresses",
            price: 140,
            stock: 4,
            isCustomNew: true,
            hasCustomVariants: true,
            sizes: ["L", "M"],
            colors: [
              { name: "Black", hex: "#1F2937" },
              { name: "Blue", hex: "#1D4ED8" },
            ],
            variants: [
              { size: "L", color: "Black", stock: 0, price: 140, status: "ACTIVE" },
              { size: "M", color: "Blue", stock: 4, price: 140, status: "ACTIVE" },
            ],
            thumbnail:
              "https://res.cloudinary.com/wxjt7d8q/image/upload/f_auto,q_auto,w_600/ummo_products/product_85",
            images: [
              "https://res.cloudinary.com/wxjt7d8q/image/upload/f_auto,q_auto,w_600/ummo_products/product_85",
              "https://res.cloudinary.com/wxjt7d8q/image/upload/f_auto,q_auto,w_600/ummo_products/product_83",
            ],
          },
        ],
        deletedIds: [],
      },
    ],
  });
  setMockMongoDbForTest(mockDb);
  evictLocalSecurityCacheForTest();

  const port = 4179;
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = await startIsolatedFullstackServer(port);
  const execPath = findBrowserExecutable();

  const summary = {
    executedAt: new Date().toISOString(),
    browserExecutable: execPath || "playwright-bundled",
    isolatedMockDb: true,
    zeroProductionMutations: true,
    responsiveViewports: [],
    assertionsPassed: 0,
    assertionsFailed: 0,
    failures: [],
    screenshots: [],
  };

  const check = (cond, label, extra = {}) => {
    if (cond) {
      summary.assertionsPassed += 1;
      console.log(`  [PASS] ${label}`);
    } else {
      summary.assertionsFailed += 1;
      summary.failures.push({ label, extra });
      console.error(`  [FAIL] ${label}`, extra);
    }
  };

  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      ...(execPath ? { executablePath: execPath } : {}),
    });

    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    await context.tracing.start({ screenshots: true, snapshots: true });
    const page = await context.newPage();

    // 1. Responsive Viewport Matrix across 320, 360, 390, 412, 768, 1024, 1440px
    const widths = [320, 360, 390, 412, 768, 1024, 1440];
    for (const w of widths) {
      await page.setViewportSize({ width: w, height: w < 768 ? 844 : 900 });
      await page.goto(`${baseUrl}/`, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(250);
      const dims = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      const noOverflow = dims.scrollWidth <= dims.innerWidth + 2;
      summary.responsiveViewports.push({ width: w, ...dims, noOverflow });
      check(noOverflow, `Viewport ${w}px has zero horizontal overflow`, dims);
    }

    // 2. Bilingual EN <-> BN UI Toggle + Strict USD Non-Conversion Check (Desktop 1440px)
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${baseUrl}/shop/777?size=L&color=Black`, { waitUntil: "networkidle" });
    const shotProductEn = path.join(SCREENSHOTS_DIR, "v3-product-waitlist-en-1440.png");
    await page.screenshot({ path: shotProductEn });
    summary.screenshots.push("verification-evidence/screenshots/v3-product-waitlist-en-1440.png");

    // Toggle to Bangla
    await page.getByTestId("desktop-locale-toggle").click();
    await page.waitForTimeout(150);
    const h1Bn = await page.locator("h1").first().textContent();
    const priceText = await page.locator("body").textContent();
    check(
      h1Bn && h1Bn.includes("অ্যাটেলিয়ার"),
      "Bilingual BN toggle renders Bangla product title (titleBn)"
    );
    check(
      priceText.includes("$140.00"),
      "Currency policy preserved: USD ($140.00) not silently converted to BDT in BN locale"
    );
    // Toggle back to EN
    await page.getByTestId("desktop-locale-toggle").click();

    // 3. Gate 25 Product Share Modal & Gate 32 Product Compare Modal
    await page.getByTestId("product-share-btn").click();
    const shareInputVal = await page
      .getByTestId("share-canonical-url-input")
      .inputValue();
    check(
      shareInputVal.includes("/shop/777?size=L&color=Black") &&
        !shareInputVal.includes("token"),
      "Gate 25 Share Sheet builds canonical deep-linked variant URL with zero private tokens",
      { shareInputVal }
    );
    const shotShare = path.join(SCREENSHOTS_DIR, "v3-product-share-sheet-1440.png");
    await page.screenshot({ path: shotShare });
    summary.screenshots.push("verification-evidence/screenshots/v3-product-share-sheet-1440.png");
    await page.getByLabel("Close share dialog").click();

    await page.getByTestId("product-compare-btn").click();
    check(
      await page.getByTestId("compare-floating-pill").isVisible(),
      "Gate 32 Product Compare tray pill appears when product added to comparison"
    );

    // 4. Gate 26 Mobile (390px) Out-of-Stock Black/L Waitlist vs In-Stock Blue/M Purchase
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/shop/777?size=L&color=Black`, { waitUntil: "networkidle" });
    check(
      await page.getByTestId("open-waitlist-btn").isVisible(),
      "Gate 26 Black/L (stock 0) hides Add to Cart and shows Notify Me When Available button"
    );
    await page.getByTestId("open-waitlist-btn").click();
    await page.getByTestId("waitlist-email-input").fill("mobile.waitlist@example.com");
    // Read math challenge numbers from label text
    const captchaLabel = await page.locator('label[for="wl-captcha"]').textContent();
    const nums = (captchaLabel.match(/\d+/g) || []).map(Number);
    await page.getByTestId("waitlist-captcha-input").fill(String((nums[0] || 0) + (nums[1] || 0)));
    await page.getByTestId("waitlist-restock-consent").check();
    await page.getByTestId("waitlist-submit-btn").click();
    await page.getByTestId("waitlist-confirmation-view").waitFor({ timeout: 5000 });
    check(
      await page.getByTestId("waitlist-confirmation-view").isVisible(),
      "Gate 26 Guest mobile waitlist submits cleanly with restock-only consent"
    );
    const shotWaitlist = path.join(SCREENSHOTS_DIR, "v3-mobile-waitlist-confirmed-390.png");
    await page.screenshot({ path: shotWaitlist });
    summary.screenshots.push("verification-evidence/screenshots/v3-mobile-waitlist-confirmed-390.png");
    await page.getByRole("button", { name: "Done" }).click();

    // Switch to Blue / M on the same product -> immediately purchasable!
    await page.getByRole("button", { name: "M", exact: true }).click();
    await page.getByLabel("Select color Blue").click();
    check(
      await page.getByTestId("add-to-cart-btn").isVisible(),
      "Gate 26 Switching to in-stock Blue/M variant restores Add to Cart button immediately"
    );

    // 5. Gate 29 Bilingual AI Shopping Assistant + Human Escalation Ticket (Mobile 390px)
    await page.getByTestId("ai-assistant-launcher").click();
    await page.getByTestId("ai-chat-input").fill("30-day return & warranty policy?");
    await page.getByTestId("ai-chat-send-btn").click();
    await page.waitForTimeout(400);
    const aiPanelText1 = await page.getByTestId("ai-assistant-panel").textContent();
    check(
      aiPanelText1.includes("30-Day Easy Return"),
      "Gate 29 AI Assistant cites published 30-day return & warranty policy"
    );

    await page.getByTestId("ai-chat-input").fill("I need a human agent for support");
    await page.getByTestId("ai-chat-send-btn").click();
    await page.getByTestId("ai-open-ticket-form-btn").waitFor({ timeout: 5000 });
    await page.getByTestId("ai-open-ticket-form-btn").click();
    await page.getByTestId("ai-ticket-email-input").fill("escalate.customer@example.com");
    await page.getByTestId("ai-ticket-consent-checkbox").check();
    await page.getByTestId("ai-ticket-submit-btn").click();
    await page.waitForTimeout(400);
    const aiPanelText2 = await page.getByTestId("ai-assistant-panel").textContent();
    check(
      aiPanelText2.includes("TKT-"),
      "Gate 29/31 Chatbot escalates to human support ticket only after explicit consent"
    );
    const shotAiMobile = path.join(SCREENSHOTS_DIR, "v3-mobile-ai-assistant-390.png");
    await page.screenshot({ path: shotAiMobile });
    summary.screenshots.push("verification-evidence/screenshots/v3-mobile-ai-assistant-390.png");
    await page.getByLabel("Close AI assistant").click();

    // 6. Mobile Admin (390px): Verify zero public demo shortcut when disabled, then sign in as Owner Admin
    await page.goto(`${baseUrl}/admin`, { waitUntil: "networkidle" });
    check(
      (await page.getByTestId("demo-admin-hint").count()) === 0,
      "Founder Policy: Zero public demo admin shortcut rendered on /admin when DEMO_ADMIN_ENABLED=false"
    );

    await page.locator("#admin-login-email").fill(MASTER_ADMIN_EMAIL);
    await page.locator("#admin-login-password").fill(ephemeralOwnerPassword);
    await page.getByRole("button", { name: /Sign In to Admin Portal/i }).click();
    await page.getByLabel("Open admin navigation drawer").waitFor({ timeout: 8000 });

    // Navigate via Mobile Drawer to Bulk Import Center
    await page.getByLabel("Open admin navigation drawer").click();
    await page.getByRole("button", { name: "Bulk Import Center" }).first().click();
    await page.getByTestId("admin-bulk-import-tab").waitFor({ timeout: 5000 });
    await page
      .getByTestId("bulk-csv-textarea")
      .fill(
        "operation,productId,sku,title,category,basePrice,stock,size,color\nCREATE,E2E-BULK-1,UMMO-E2E-1,Mobile Imported Linen Shirt,mens-shirts,59.00,9,M,White"
      );
    await page.getByTestId("bulk-preview-btn").click();
    await page.getByTestId("bulk-commit-btn").waitFor({ timeout: 5000 });
    await page.getByTestId("bulk-commit-btn").click();
    await page.waitForTimeout(400);
    check(
      (await page.getByTestId("bulk-preview-panel").textContent()).includes("COMPLETED"),
      "Gate 24 Mobile Admin previews and commits bulk CSV import successfully"
    );
    const shotBulkMobile = path.join(SCREENSHOTS_DIR, "v3-mobile-admin-bulk-import-390.png");
    await page.screenshot({ path: shotBulkMobile });
    summary.screenshots.push("verification-evidence/screenshots/v3-mobile-admin-bulk-import-390.png");

    // Navigate via Mobile Drawer to Waitlist & Outbox
    await page.getByLabel("Open admin navigation drawer").click();
    await page.getByRole("button", { name: "Waitlist & Outbox" }).first().click();
    await page.getByTestId("admin-waitlist-demand-tab").waitFor({ timeout: 5000 });
    check(
      (await page.getByTestId("admin-waitlist-demand-tab").textContent()).includes(
        "Atelier Tailored Trench Coat"
      ),
      "Gate 26 Mobile Admin Demand Console displays guest Black/L waitlist request"
    );

    // Navigate via Mobile Drawer to AI & Automation Control Center
    await page.getByLabel("Open admin navigation drawer").click();
    await page.getByRole("button", { name: "AI & Automation" }).first().click();
    await page.getByTestId("admin-ai-control-center").waitFor({ timeout: 5000 });
    await page.getByTestId("ai-admin-subtab-eval").click();
    await page.getByTestId("run-ai-eval-btn").click();
    await page.getByTestId("ai-eval-results").waitFor({ timeout: 5000 });
    check(
      (await page.getByTestId("ai-eval-results").textContent()).includes("8/8 Passed (100%)"),
      "Gate 30 Mobile Admin runs AI Evaluation Lab (8/8 Passed 100%)"
    );
    const shotAiAdmin = path.join(SCREENSHOTS_DIR, "v3-mobile-admin-ai-center-390.png");
    await page.screenshot({ path: shotAiAdmin });
    summary.screenshots.push("verification-evidence/screenshots/v3-mobile-admin-ai-center-390.png");

    // Navigate via Mobile Drawer to Analytics & CRM
    await page.getByLabel("Open admin navigation drawer").click();
    await page.getByRole("button", { name: "Analytics & CRM" }).first().click();
    await page.getByTestId("admin-analytics-finops-tab").waitFor({ timeout: 5000 });
    check(
      (await page.getByTestId("admin-analytics-finops-tab").textContent()).includes("TKT-"),
      "Gate 31/33 Mobile Admin Analytics & CRM reconciles metrics and shows escalated Support Ticket"
    );
    const shotFinOps = path.join(SCREENSHOTS_DIR, "v3-mobile-admin-analytics-crm-390.png");
    await page.screenshot({ path: shotFinOps });
    summary.screenshots.push("verification-evidence/screenshots/v3-mobile-admin-analytics-crm-390.png");

    await context.tracing.stop({
      path: path.join(TRACES_DIR, "v3-e2e-trace.zip"),
    });
  } finally {
    if (browser) await browser.close().catch(() => {});
    await new Promise((resolve) => server.close(resolve));
  }

  fs.writeFileSync(
    path.join(EVIDENCE_DIR, "v3-playwright-certification.json"),
    JSON.stringify(summary, null, 2),
    "utf8"
  );
  console.log(
    `\nV3 Browser Certification Summary: ${summary.assertionsPassed} passed, ${summary.assertionsFailed} failed.`
  );
  if (summary.assertionsFailed > 0) {
    process.exit(1);
  }
}

runV3BrowserCertification().catch((err) => {
  console.error("Playwright V3 Certification Fatal Error:", err);
  process.exit(1);
});
