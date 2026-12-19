/**
 * UMMO V6 — AI agent browser verification (focused).
 *
 * Runs the REAL built storefront + admin (dist/) against the REAL API handler with an isolated in-memory
 * MongoDB mirror. The LLM is a SCRIPTED TEST DOUBLE: this proves the browser <-> server contract, client-action
 * execution/reporting, human takeover, fallbacks and the admin command center — NOT model conversation quality.
 *
 * Usage: npm run build && node tests/playwright-v6-ai-agent-ui.mjs
 */
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createWorld, ownerGoogleToken } from "./helpers/v6AgentHarness.mjs";
import handler from "../api/index.js";

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  ({ chromium } = require("C:\\Users\\User\\AppData\\Local\\npm-cache\\_npx\\e41f203b7505f1fb\\node_modules\\playwright"));
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const SHOTS = path.join(ROOT, "verification-evidence", "v6-screenshots");
fs.mkdirSync(SHOTS, { recursive: true });
const MIME = { ".html": "text/html; charset=utf-8", ".js": "application/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2" };

function startServer(port) {
  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url || "/", `http://127.0.0.1:${port}`);
    if (u.pathname.startsWith("/api/") || u.pathname === "/sitemap.xml") return handler(req, res);
    let fp = path.join(DIST, decodeURIComponent(u.pathname));
    if (!fp.startsWith(DIST)) { res.writeHead(403); return res.end(); }
    if (!fs.existsSync(fp) || fs.statSync(fp).isDirectory()) fp = path.join(DIST, "index.html");
    res.writeHead(200, { "Content-Type": MIME[path.extname(fp).toLowerCase()] || "application/octet-stream" });
    fs.createReadStream(fp).pipe(res);
  });
  return new Promise((resolve, reject) => { server.on("error", reject); server.listen(port, "127.0.0.1", () => resolve(server)); });
}

function findBrowser() {
  return [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ].find((p) => fs.existsSync(p));
}

const results = { executedAt: new Date().toISOString(), llm: "SCRIPTED TEST DOUBLE (not a real model)", passed: 0, failed: 0, checks: [] };
const check = (cond, label, extra) => {
  results.checks.push({ label, pass: Boolean(cond), ...(cond ? {} : { extra }) });
  if (cond) { results.passed += 1; console.log(`  [PASS] ${label}`); } else { results.failed += 1; console.error(`  [FAIL] ${label}`, extra ?? ""); }
};

async function run() {
  const world = await createWorld({ paidAi: true });
  const { llm, mockDb } = world;
  llm.plan = ({ stepIndex, outputs, lastUserText }) => {
    const t = lastUserText.toLowerCase();
    if (t.includes("cart")) {
      if (stepIndex === 0) return { call: "addProductToCart", args: { productId: "181", size: "M", color: "Black", quantity: 2 } };
      return { text: "ঠিক আছে — ২টা Marni Suit (M, Black) ব্যাগে যোগ করছি।" };
    }
    if (t.includes("suggest")) {
      if (stepIndex === 0) return { call: "searchProducts", args: { query: "handbag", maxPriceUsd: 200, limit: 3 } };
      if (stepIndex === 1) return { call: "presentProducts", args: { productIds: (outputs[0].results || []).slice(0, 2).map((r) => r.productId) } };
      return { text: "আপনার বাজেটের মধ্যে এই দুটো স্টকে আছে। কোনটা পছন্দ?" };
    }
    if (t.includes("human") || t.includes("manush")) {
      if (stepIndex === 0) return { call: "requestHumanHandoff", args: { reason: "Customer asked for a person", contactEmail: "guest.person@example.com", urgency: "NORMAL" } };
      return { text: `আপনার জন্য টিকিট ${outputs[0].ticketId} খোলা হয়েছে। একজন মানুষ যুক্ত হলে এখানেই উত্তর পাবেন।` };
    }
    return { text: "অবশ্যই — কী খুঁজছেন?" };
  };

  const port = 4196;
  const base = `http://127.0.0.1:${port}`;
  const server = await startServer(port);
  const browser = await chromium.launch({ headless: true, ...(findBrowser() ? { executablePath: findBrowser() } : {}) });
  try {
    // -------------------------------------------------------------------------------------------------
    console.log("\n=== A. Storefront widget (guest, mobile 390x844) ===");
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await page.goto(`${base}/shop/181`, { waitUntil: "networkidle" });
    await page.getByTestId("ai-assistant-launcher").click();
    const panel = page.getByTestId("ai-assistant-panel");
    await panel.waitFor();
    check(/AI assistant/i.test(await panel.innerText()), "Panel discloses that this is an AI assistant");

    // 1) add to cart via natural-language request -> server validates -> browser executes -> real result reported
    await page.getByTestId("ai-chat-input").fill("ei suit ta cart e dao, M size black 2ta");
    await page.getByTestId("ai-chat-send-btn").click();
    await page.getByText("ব্যাগে যোগ করছি").waitFor({ timeout: 10000 });
    await page.waitForTimeout(500);
    const cart = await page.evaluate(() => JSON.parse(localStorage.getItem("carts") || "[]"));
    const line = cart.find((l) => String(l.id) === "181");
    check(line && line.size === "M" && line.color === "Black" && line.quantity === 2, "Browser actually added 2 × Marni Suit (M, Black) to the bag", cart);
    check(line && Number(line.price) !== 1 && Number(line.price) > 0, "Bag line carries the server-authoritative price", line);
    const convDocs = await mockDb.collection("ai_conversations").find({}).toArray();
    const lastTurn = convDocs[0]?.messages?.at(-1);
    check((lastTurn?.clientResults || []).some((r) => r.type === "ADD_TO_CART" && r.ok === true), "Real browser outcome (ADD_TO_CART ok) was reported back and stored", lastTurn?.clientResults);

    check((await page.getByTestId("shopping-bag-drawer").count()) === 0, "Bag drawer does NOT cover the chat after an agent add-to-cart");
    check(await page.getByTestId("ai-action-confirmed").isVisible(), "Chat shows the browser-confirmed result inline");

    // 2) product suggestions -> max 3 cards, clickable
    await page.getByTestId("ai-chat-input").fill("suggest a handbag under 200 dollars");
    await page.getByTestId("ai-chat-send-btn").click();
    await page.getByTestId("ai-product-card").first().waitFor({ timeout: 10000 });
    const cardCount = await page.getByTestId("ai-product-card").count();
    check(cardCount >= 1 && cardCount <= 3, `Shows 1–3 grounded product cards (got ${cardCount})`);

    // 3) CSAT appears after a real exchange and is stored
    await page.getByTestId("ai-csat").waitFor({ timeout: 5000 });
    await page.getByRole("button", { name: "5 / 5" }).click();
    await page.getByText("Thanks for the feedback!").waitFor({ timeout: 5000 });
    const rated = (await mockDb.collection("ai_conversations").find({}).toArray())[0];
    check(rated?.csat?.rating === 5, "Customer rating saved on the conversation", rated?.csat);

    // 4) privacy panel is honest for guests
    await page.getByTestId("ai-privacy-btn").click();
    check(/does not remember anything/i.test(await page.getByTestId("ai-privacy-panel").innerText()), "Privacy panel tells guests nothing is remembered");
    await page.getByTestId("ai-privacy-btn").click();

    // 5) human handoff creates a real ticket and the widget shows the waiting state
    await page.getByTestId("ai-chat-input").fill("amar ekjon human er sathe kotha bolte hobe");
    await page.getByTestId("ai-chat-send-btn").click();
    await page.getByText(/TKT-/).first().waitFor({ timeout: 10000 });
    const tickets = await mockDb.collection("support_tickets").find({}).toArray();
    check(tickets.some((t) => t.category === "HUMAN_HANDOFF"), "Handoff created a real HUMAN_HANDOFF support ticket in MongoDB", tickets.map((t) => t.category));
    check(await page.getByText("A human agent has been asked to help").isVisible({ timeout: 5000 }), "Widget shows 'human requested' state");
    await page.screenshot({ path: path.join(SHOTS, "v6-widget-mobile-handoff.png") });

    // -------------------------------------------------------------------------------------------------
    console.log("\n=== B. Admin AI Command Center (owner, desktop 1440x900) ===");
    const actx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const admin = await actx.newPage();
    globalThis.__v6pages = { admin, customer: page };
    admin.on("response", (r) => {
      if (r.url().includes("/ai-agent/") && r.status() >= 400) console.error(`  [api ${r.status()}] ${r.request().method()} ${r.url().replace(base, "")}`);
    });
    await admin.goto(`${base}/admin`, { waitUntil: "networkidle" });
    const login = await admin.evaluate(async (idToken) => {
      const r = await fetch("/api/v1/admin/auth/google", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ idToken }) });
      const d = await r.json();
      if (r.ok && d.user) {
        localStorage.setItem("ummo_active_user", JSON.stringify(d.user));
        if (d.adminToken) { sessionStorage.setItem("ummo_admin_session_token", d.adminToken); localStorage.setItem("ummo_admin_session_token", d.adminToken); }
      }
      return { status: r.status, owner: d.user?.isSuperOwner };
    }, ownerGoogleToken());
    check(login.status === 200 && login.owner === true, "Owner signs in with verified Google token", login);
    await admin.reload({ waitUntil: "networkidle" });
    await admin.getByTestId("admin-nav-ai-center").click();
    await admin.getByTestId("ai-admin-subtab-agent").click();
    await admin.getByTestId("agent-runtime-banner").waitFor({ timeout: 8000 });
    check(/Live AI is ACTIVE/.test(await admin.getByTestId("agent-runtime-banner").innerText()), "Overview shows live-AI status from the real runtime gate");
    check(/NOT connected|Not connected/i.test(await admin.getByTestId("agent-channels").innerText()), "Channels are honestly reported as not connected");

    await admin.getByTestId("agent-section-conversations").click();
    await admin.getByTestId("agent-conversations-panel").waitFor();
    const row = admin.locator("ul li button", { hasText: "HUMAN_REQUESTED" }).first();
    await row.waitFor({ timeout: 8000 });
    await row.click();
    await admin.getByTestId("agent-conversation-detail").waitFor();
    check(/requestHumanHandoff/.test(await admin.getByTestId("agent-conversation-detail").innerText()), "Transcript shows the tool call the agent made");
    await admin.getByRole("button", { name: "Take over" }).click();
    await admin.getByText("Done: takeover").waitFor({ timeout: 5000 });
    await admin.getByTestId("agent-staff-reply-input").fill("Hi, I'm Rafi from UOMO support — I'm checking now.");
    await admin.getByTestId("agent-staff-reply-send").click();
    await admin.getByText("Done: reply").waitFor({ timeout: 5000 });
    await admin.screenshot({ path: path.join(SHOTS, "v6-admin-conversations-desktop.png") });

    // The customer's open widget polls and must receive the human message without a page reload.
    await page.getByText("Hi, I'm Rafi from UOMO support").waitFor({ timeout: 20000 });
    check(await page.getByText("Hi, I'm Rafi from UOMO support").isVisible(), "Customer widget received the human agent's reply live (polling, no reload)");
    check(await page.getByTestId("ai-human-joined").isVisible(), "Widget shows 'human has joined' banner");
    await page.getByTestId("ai-chat-input").fill("are you there?");
    await page.getByTestId("ai-chat-send-btn").click();
    await page.getByText(/team member|টিমের|human/i).first().waitFor({ timeout: 8000 });
    const reqsBefore = llm.requests.length;
    await page.waitForTimeout(400);
    check(llm.requests.length === reqsBefore, "AI stays silent (no LLM call) while a human is active");

    // config panel
    await admin.getByTestId("agent-section-config").click();
    await admin.getByTestId("agent-config-panel").waitFor();
    check(await admin.getByTestId("cfg-save-btn").isVisible(), "Owner sees the configuration editor with Save");
    check(!(await admin.getByTestId("cfg-followups-enabled").isChecked()), "Automated follow-ups are OFF by default");
    await admin.getByTestId("cfg-pause-all").check();
    await admin.getByTestId("cfg-save-btn").click();
    await admin.getByText(/Agent configuration saved/).waitFor({ timeout: 5000 });
    const savedCfg = await mockDb.collection("ai_agent_config").findOne({ _id: "agent_config" });
    check(savedCfg?.safety?.pauseAllAiReplies === true, "Kill switch persisted in MongoDB");

    // kill switch effect for a NEW customer conversation
    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p2 = await ctx2.newPage();
    await p2.goto(`${base}/`, { waitUntil: "networkidle" });
    await p2.getByTestId("ai-assistant-launcher").click();
    const llmBefore = llm.requests.length;
    await p2.getByTestId("ai-chat-input").fill("hello");
    await p2.getByTestId("ai-chat-send-btn").click();
    await p2.getByTestId("ai-fallback-notice").waitFor({ timeout: 8000 });
    check(llm.requests.length === llmBefore, "Kill switch: zero provider calls and an honest 'limited lookup' notice");

    check(pageErrors.length === 0, "No uncaught JS errors on the storefront", pageErrors);

    await ctx2.close();
    await actx.close();
    await ctx.close();
  } catch (err) {
    results.failed += 1;
    results.checks.push({ label: "Unexpected abort", pass: false, extra: String(err?.message || err).slice(0, 400) });
    console.error("  [ABORT]", err?.message || err);
    await Promise.allSettled(Object.entries(globalThis.__v6pages || {}).map(([n, p]) => p.screenshot({ path: path.join(SHOTS, `abort-${n}.png`) })));
  } finally {
    await browser.close();
    server.close();
    world.teardown();
    fs.writeFileSync(path.join(ROOT, "verification-evidence", "v6-ai-agent-ui-results.json"), JSON.stringify(results, null, 2));
    console.log(`\nV6 UI checks: ${results.passed} passed, ${results.failed} failed`);
    process.exit(results.failed === 0 ? 0 : 1);
  }
}

run().catch((e) => { console.error(e); process.exit(1); });
