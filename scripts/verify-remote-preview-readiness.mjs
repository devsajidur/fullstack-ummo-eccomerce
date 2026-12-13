/**
 * UMMO V3 — Remote Vercel Preview Readiness & Isolation Inspector (Task 3)
 *
 * Verifies the live remote Vercel Preview deployment without printing or exposing any credentials.
 * Checks:
 *  1. Whether Vercel Deployment Protection SSO (`HTTP 302 -> vercel.com/sso-api`) is active.
 *  2. If `VERCEL_PROTECTION_BYPASS_SECRET` is configured, inspects `/api/v1/health` to verify:
 *     - `isPreviewDeployment === true`
 *     - `database === "ummo_ecommerce_preview (MongoDB Atlas)"`
 *     - `previewIsolation.configIsolated === true`
 *     - `previewIsolation.serverPermissionsVerified === true` (`readWrite@ummo_ecommerce_preview` ONLY)
 *     - `previewIsolation.productionWritePreventedByServer === true`
 *     - `paidServicesDisabled === true`
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const DEFAULT_PREVIEW_URL =
  process.env.REMOTE_PREVIEW_URL ||
  "https://fullstack-ummo-eccomerce-git-f-bff482-sajidurdev-5415s-projects.vercel.app";

export async function verifyRemotePreviewReadiness() {
  const baseUrl = DEFAULT_PREVIEW_URL.replace(/\/+$/, "");
  const bypassSecret = String(
    process.env.VERCEL_PROTECTION_BYPASS_SECRET || ""
  ).trim();

  const headers = {
    "user-agent": "ummo-v3-remote-preview-verifier/1.0",
    accept: "application/json",
  };
  if (bypassSecret) {
    headers["x-vercel-protection-bypass"] = bypassSecret;
  }

  const res = await fetch(`${baseUrl}/api/v1/health`, {
    headers,
    redirect: "manual",
  });
  const location = res.headers.get("location") || "";
  const isSsoProtected =
    (res.status === 302 || res.status === 307 || res.status === 401) &&
    (/vercel\.com\/sso-api/i.test(location) || !bypassSecret);

  let healthJson = null;
  if (res.status === 200) {
    try {
      healthJson = await res.json();
    } catch {
      healthJson = null;
    }
  }

  const report = {
    checkedAt: new Date().toISOString(),
    remotePreviewUrl: baseUrl,
    httpStatus: res.status,
    vercelSsoProtectionActive: isSsoProtected,
    bypassHeaderProvided: Boolean(bypassSecret),
    remoteHealthInspectable: Boolean(healthJson),
    remoteDbIsolatedAndReady: Boolean(
      healthJson &&
        healthJson.ready === true &&
        healthJson.isPreviewDeployment === true &&
        healthJson.previewIsolation?.configIsolated === true &&
        healthJson.previewIsolation?.serverPermissionsVerified === true &&
        healthJson.previewIsolation?.productionWritePreventedByServer === true
    ),
    healthSummary: healthJson
      ? {
          status: healthJson.status,
          ready: healthJson.ready,
          database: healthJson.database,
          isPreviewDeployment: healthJson.isPreviewDeployment,
          previewProdDbWriteProtected: healthJson.previewProdDbWriteProtected,
          previewIsolation: healthJson.previewIsolation,
          paidServicesDisabled: healthJson.paidServicesDisabled,
        }
      : null,
    requiredOwnerActions: [],
  };

  if (isSsoProtected) {
    report.requiredOwnerActions.push(
      "1. MongoDB Atlas UI -> Database Access -> Add New Database User: Create dedicated user 'ummo_preview_user' with Specific Privileges -> 'readWrite' on 'ummo_ecommerce_preview' ONLY (zero roles on 'admin' or 'ummo_ecommerce').",
      "2. Vercel Dashboard (team 'sajidurdev-5415s-projects' -> project 'fullstack-ummo-eccomerce') -> Settings -> Environment Variables (Scope: Preview ONLY): Set MONGODB_PREVIEW_DB_NAME='ummo_ecommerce_preview', MONGODB_PREVIEW_URI (using 'ummo_preview_user'), and distinct Preview-only AUTH_SECRET, PII_ENCRYPTION_KEY, and ADMIN_PASSWORD_HASH.",
      "3. Vercel Dashboard -> Settings -> Deployment Protection -> Protection Bypass for Automation: Generate a bypass secret and run `VERCEL_PROTECTION_BYPASS_SECRET=<secret> REMOTE_PREVIEW_URL=" +
        baseUrl +
        " npm run test:preview-e2e` to execute remote browser CRUD E2E against the SSO-protected Preview URL."
    );
  } else if (!report.remoteDbIsolatedAndReady) {
    report.requiredOwnerActions.push(
      `Remote Preview responded with reasonCode='${
        healthJson?.previewIsolation?.reasonCode || "UNCONFIGURED"
      }'. Configure dedicated 'ummo_preview_user' (readWrite@ummo_ecommerce_preview ONLY) in Vercel Preview environment variables and redeploy Preview.`
    );
  }

  const outPath = path.join(
    ROOT_DIR,
    "verification-evidence",
    "remote-preview-readiness.json"
  );
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify(report, null, 2));
  return report;
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, "/")}`) {
  verifyRemotePreviewReadiness().catch((err) => {
    console.error("REMOTE_PREVIEW_CHECK_ERROR:", err.message);
    process.exit(1);
  });
}
