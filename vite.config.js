import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import apiHandler from "./api/index.js";

const BOT_UA_RE =
  /facebookexternalhit|Facebot|WhatsApp|Twitterbot|TelegramBot|LinkedInBot|Discordbot|Slackbot|Pinterest/i;

function handleSeoOrApiMiddleware(req, res, next) {
  const url = req.url || "";
  if (url.startsWith("/api/")) {
    return apiHandler(req, res);
  }
  if (url === "/sitemap.xml" || url.startsWith("/sitemap.xml?")) {
    req.url = "/api/v1/sitemap.xml";
    return apiHandler(req, res);
  }
  const ua = String(req.headers?.["user-agent"] || "");
  const shopMatch = url.match(/^\/shop\/([^/?#]+)/);
  if (shopMatch && BOT_UA_RE.test(ua)) {
    req.url = `/api/v1/seo-product?id=${encodeURIComponent(shopMatch[1])}`;
    return apiHandler(req, res);
  }
  return next();
}

function localMongoCloudinaryApiPlugin() {
  return {
    name: "local-mongo-cloudinary-api",
    configureServer(server) {
      server.middlewares.use(handleSeoOrApiMiddleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(handleSeoOrApiMiddleware);
    },
  };
}

export default defineConfig({
  envPrefix: ["VITE_", "NEXT_PUBLIC_"],
  plugins: [react(), tailwindcss(), localMongoCloudinaryApiPlugin()],
  build: {
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        codeSplitting: {
          minSize: 20000,
          groups: [
            {
              name: "vendor-firebase",
              test: /[\\/]node_modules[\\/](@?firebase)[\\/]|firebase\.config\.js/,
              priority: 30,
            },
            {
              name: "vendor-react",
              test: /[\\/]node_modules[\\/](react|react-dom|react-router|scheduler|@reduxjs|redux|react-redux|immer|use-sync-external-store)[\\/]/,
              priority: 25,
            },
            {
              name: "catalog-seed",
              test: /[\\/]src[\\/]services[\\/](catalogSeed\.js|seed[\\/])/,
              priority: 20,
            },
            {
              name: "app-shared",
              minShareCount: 2,
              priority: 5,
            },
          ],
        },
      },
    },
  },
});
