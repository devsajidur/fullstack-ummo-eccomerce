/**
 * UMMO V3 — Isolated Preview Lighthouse CLI Audit (Mobile & Desktop)
 *
 * Serves the production `dist/` bundle + V3 Preview API backed by an isolated
 * `ummo_ecommerce_preview` memory mirror (zero production credentials, zero `ummo_ecommerce` queries)
 * and runs real Lighthouse CLI v13.6.0 across Mobile and Desktop viewports.
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { createInMemoryMongoMock } from "../api/_services/inMemoryMongoMock.js";
import { setMockMongoDbForTest } from "../api/db.js";
import handler from "../api/index.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const DIST_DIR = path.join(ROOT_DIR, "dist");
const RAW_LH_DIR = path.join(ROOT_DIR, "verification-evidence", "lighthouse-raw");
fs.mkdirSync(RAW_LH_DIR, { recursive: true });

const LIGHTHOUSE_CLI =
  "C:\\Users\\User\\AppData\\Local\\npm-cache\\_npx\\0f94ee7615faf582\\node_modules\\lighthouse\\cli\\index.js";

const CHROME_CANDIDATES = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
];
const CHROME_PATH = CHROME_CANDIDATES.find((p) => fs.existsSync(p));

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

const COMPRESSIBLE_EXTS = new Set([".html", ".js", ".css", ".json", ".svg", ".xml"]);

function startPreviewAuditServer(port = 4183) {
  const server = http.createServer(async (req, res) => {
    const acceptEncoding = String(req.headers["accept-encoding"] || "");
    const supportsGzip = /\bgzip\b/i.test(acceptEncoding);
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
    const shouldGzip = supportsGzip && COMPRESSIBLE_EXTS.has(ext);
    const headers = {
      "Content-Type": MIME_MAP[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
      "Vary": "Accept-Encoding",
    };
    if (shouldGzip) {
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

const PAGES = [
  { slug: "home", route: "/" },
  { slug: "shop", route: "/shop" },
  { slug: "product-v3-777", route: "/shop/777" },
];
const MODES = ["mobile", "desktop"];

async function runPreviewLighthouse() {
  // Configure isolated Preview env (zero production secrets)
  delete process.env.MONGODB_URI;
  delete process.env.MONGODB_URI_FALLBACK;
  process.env.VERCEL_ENV = "preview";
  process.env.MONGODB_PREVIEW_DB_NAME = "ummo_ecommerce_preview";
  process.env.MONGODB_PREVIEW_URI =
    "mongodb+srv://ummo_preview_lh:LighthouseSynthPass9@preview.example.mongodb.net/ummo_ecommerce_preview?retryWrites=true&w=majority";
  process.env.AUTH_SECRET = crypto.randomBytes(32).toString("hex");
  process.env.PII_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
  process.env.DEMO_ADMIN_ENABLED = "false";

  const mockPreviewDb = createInMemoryMongoMock(
    {
      store_config: [
        {
          _id: "global",
          customProducts: [
            {
              id: "777",
              sku: "UMMO-PREV-777",
              title: "UOMO Heritage Cashmere Overcoat",
              titleBn: "উমো হেরিটেজ কাশ্মীর ওভারকোট",
              description: "Tailored wool-cashmere overcoat.",
              department: "men",
              category: "men",
              price: 140,
              stock: 6,
              sizes: ["L", "M"],
              colors: [
                { name: "Black", hex: "#111827" },
                { name: "Blue", hex: "#1E3A8A" },
              ],
              variants: [
                { size: "L", color: "Black", stock: 0, price: 140, status: "ACTIVE" },
                { size: "M", color: "Blue", stock: 6, price: 140, status: "ACTIVE" },
              ],
              thumbnail: "/images/category1.webp",
              images: ["/images/category1.webp", "/images/category2.webp"],
            },
          ],
          deletedIds: [],
        },
      ],
    },
    {
      databaseName: "ummo_ecommerce_preview",
      roles: [{ role: "readWrite", db: "ummo_ecommerce_preview" }],
    }
  );
  setMockMongoDbForTest(mockPreviewDb);

  const port = 4183;
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = await startPreviewAuditServer(port);

  const summary = {
    executedAt: new Date().toISOString(),
    environment: "isolated-preview",
    targetDatabase: "ummo_ecommerce_preview",
    results: [],
  };

  try {
    for (const pg of PAGES) {
      for (const mode of MODES) {
        const targetUrl = `${baseUrl}${pg.route}`;
        const outJsonPath = path.join(RAW_LH_DIR, `lh-v3-${pg.slug}-${mode}.json`);
        const args = [
          LIGHTHOUSE_CLI,
          targetUrl,
          `--chrome-path=${CHROME_PATH}`,
          "--chrome-flags=--headless=new --no-sandbox --disable-gpu --incognito --disable-extensions",
          "--only-categories=performance,accessibility,best-practices,seo",
          "--disable-full-page-screenshot",
          "--output=json",
          `--output-path=${outJsonPath}`,
          "--quiet",
        ];
        if (mode === "desktop") {
          args.push("--preset=desktop");
        }

        await new Promise((resolve, reject) => {
          const proc = spawn(process.execPath, args, {
            cwd: ROOT_DIR,
            stdio: "inherit",
            env: { ...process.env, CHROME_PATH },
          });
          proc.on("error", reject);
          proc.on("close", (code) => {
            if (code === 0 || fs.existsSync(outJsonPath)) resolve();
            else reject(new Error(`Lighthouse exited with code ${code}`));
          });
        });

        const raw = JSON.parse(fs.readFileSync(outJsonPath, "utf8"));
        const cats = raw.categories || {};
        const audits = raw.audits || {};
        const entry = {
          page: pg.slug,
          route: pg.route,
          mode,
          scores: {
            performance: Math.round((cats.performance?.score || 0) * 100),
            accessibility: Math.round((cats.accessibility?.score || 0) * 100),
            bestPractices: Math.round((cats["best-practices"]?.score || 0) * 100),
            seo: Math.round((cats.seo?.score || 0) * 100),
          },
          metrics: {
            fcp: audits["first-contentful-paint"]?.displayValue || "",
            lcp: audits["largest-contentful-paint"]?.displayValue || "",
            lcpMs: Math.round(audits["largest-contentful-paint"]?.numericValue || 0),
            tbt: audits["total-blocking-time"]?.displayValue || "",
            tbtMs: Math.round(audits["total-blocking-time"]?.numericValue || 0),
            cls: audits["cumulative-layout-shift"]?.displayValue || "",
            clsNumeric: Number((audits["cumulative-layout-shift"]?.numericValue || 0).toFixed(4)),
            si: audits["speed-index"]?.displayValue || "",
          },
          lcpElement:
            audits["lcp-breakdown-insight"]?.details?.items?.[1]?.snippet ||
            audits["lcp-breakdown-insight"]?.details?.items?.[1]?.nodeLabel ||
            null,
        };
        summary.results.push(entry);
        console.log(
          `  [LH ${mode.toUpperCase()} ${pg.route}] Perf=${entry.scores.performance} | A11y=${entry.scores.accessibility} | BP=${entry.scores.bestPractices} | SEO=${entry.scores.seo} | LCP=${entry.metrics.lcp} | CLS=${entry.metrics.cls}`
        );
      }
    }

    const summaryPath = path.join(
      ROOT_DIR,
      "verification-evidence",
      "lighthouse-v3-preview-summary.json"
    );
    fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2), "utf8");
    console.log(`Saved V3 Preview Lighthouse summary to ${summaryPath}`);
  } finally {
    setMockMongoDbForTest(null);
    await new Promise((r) => server.close(r));
  }
}

runPreviewLighthouse().catch((err) => {
  console.error("Lighthouse Preview Audit Error:", err);
  process.exit(1);
});
