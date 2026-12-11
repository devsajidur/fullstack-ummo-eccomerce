import {
  CLOUDINARY_CLOUD_NAME,
  DB_NAME,
  getCloudinaryApiKey,
  getCloudinarySecret,
  getEffectiveDbName,
  getFullState,
  getLastMongoDiagnostic,
  getLastWriteDiagnostic,
  getMongoDb,
  getMongoUriDiagnostic,
  inspectMongoWritePermissions,
  isMongoConfigured,
  isPreviewProdDbWriteBlocked,
  isVercelPreviewDeployment,
} from "../db.js";
import {
  getOwnerAuthSecuritySummary,
  isAuthSecretConfigured,
  sendJson,
  syncSecurityGuardFromDb,
} from "../security.js";
import {
  buildDynamicSitemapXml,
  buildProductBotSeoHtml,
} from "../_services/seoService.js";

export async function handleSeoAndHealthRoutes({
  req,
  res,
  method,
  path,
  urlObj,
}) {
  const seoMode = urlObj.searchParams.get("__seo") || "";

  if (path === "/sitemap.xml" || seoMode === "sitemap") {
    if (method !== "GET" && method !== "HEAD") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const xml = buildDynamicSitemapXml(state);
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=300, s-maxage=300");
    res.end(method === "HEAD" ? "" : xml);
    return true;
  }

  if (path === "/seo-product" || seoMode === "product") {
    if (method !== "GET" && method !== "HEAD") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const { state } = await getFullState();
    const productId = urlObj.searchParams.get("id") || "";
    const rendered = buildProductBotSeoHtml(productId, state, undefined, {
      size: urlObj.searchParams.get("size") || "",
      color: urlObj.searchParams.get("color") || "",
    });
    res.statusCode = rendered.statusCode;
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=180, s-maxage=180");
    res.end(method === "HEAD" ? "" : rendered.html);
    return true;
  }

  if (path === "/health") {
    if (method !== "GET") {
      sendJson(req, res, 405, { error: "Method not allowed" });
      return true;
    }
    const db = await getMongoDb({ forceRetry: true });
    let writePermissions = null;
    if (db) {
      await syncSecurityGuardFromDb(db);
      writePermissions = await inspectMongoWritePermissions(db, [
        "orders",
        "store_config",
        "payments",
      ]);
    }
    const rawWc = db?.client?.options?.writeConcern?.w;
    const safeWriteConcern =
      rawWc === "majority" || typeof rawWc === "number"
        ? rawWc
        : rawWc === undefined
          ? null
          : "NON_STANDARD";
    const ownerSummary = getOwnerAuthSecuritySummary();
    sendJson(req, res, 200, {
      status: db ? "ok" : "degraded",
      ready: Boolean(db),
      mongodbConnected: Boolean(db),
      mongodbUriConfigured: isMongoConfigured(),
      mongoDiagnostic: db ? null : getLastMongoDiagnostic(),
      uriDiagnostic: getMongoUriDiagnostic(),
      effectiveWriteConcern: safeWriteConcern,
      writePermissions,
      lastWriteDiagnostic: getLastWriteDiagnostic(),
      authSecretConfigured: isAuthSecretConfigured(),
      ownerPasswordConfiguredInDb: Boolean(
        ownerSummary.passwordConfiguredInDb
      ),
      ownerPasswordConfiguredInEnv: Boolean(
        ownerSummary.passwordConfiguredInEnv
      ),
      cloudinarySigningConfigured: Boolean(
        getCloudinaryApiKey() && getCloudinarySecret()
      ),
      database: `${getEffectiveDbName()} (MongoDB Atlas)`,
      vercelEnv: String(process.env.VERCEL_ENV || "local"),
      isPreviewDeployment: isVercelPreviewDeployment(),
      previewProdDbWriteProtected: isPreviewProdDbWriteBlocked(),
      paidServicesDisabled: true,
      cloudinaryCloudName: CLOUDINARY_CLOUD_NAME,
      firebaseAuthProject: "ummo-eccomerce",
    });
    return true;
  }

  return false;
}
