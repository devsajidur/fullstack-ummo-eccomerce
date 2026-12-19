import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import handler from "../../api/index.js";
import { setMockMongoDbForTest } from "../../api/db.js";
import { createInMemoryMongoMock } from "../../api/_services/inMemoryMongoMock.js";
import { evictLocalSecurityCacheForTest } from "../../api/security.js";
import {
  getExpectedFirebaseProjectId,
  setFirebaseCertProviderForTest,
} from "../../api/_services/firebaseIdTokenVerifier.js";
import { encryptIntegrationSecret } from "../../api/_services/integrationVaultCrypto.js";
import { createDefaultGlobalRoutingDoc, createDefaultProviderDoc } from "../../api/_services/integrationCredentialsService.js";
import { setOpenAiFetchForTest } from "../../api/_services/openaiProviderAdapter.js";
import { resetAiAgentRateLimitsForTest } from "../../api/_routes/v6AiAgentRoutes.js";
import { resetIntegrationRateLimitsForTest } from "../../api/_routes/v5AdminIntegrationsRoutes.js";

export const TEST_KID = "v6-agent-kid-1";
const { privateKey: RSA_PRIV, publicKey: RSA_PUB } = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

export function signJwt(claims = {}) {
  const projectId = getExpectedFirebaseProjectId();
  const nowSec = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT", kid: TEST_KID };
  const payload = {
    iss: `https://securetoken.google.com/${projectId}`,
    aud: projectId,
    auth_time: nowSec - 5,
    iat: nowSec - 5,
    exp: nowSec + 3600,
    ...claims,
  };
  const s1 = Buffer.from(JSON.stringify(header)).toString("base64url");
  const s2 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(`${s1}.${s2}`);
  signer.end();
  return `${s1}.${s2}.${signer.sign(RSA_PRIV).toString("base64url")}`;
}

export function customerToken({ uid, email, emailVerified = true, provider = "password" }) {
  return signJwt({ sub: uid, email, email_verified: emailVerified, firebase: { sign_in_provider: provider } });
}
export function ownerGoogleToken() {
  return signJwt({ sub: "uid-owner-sajidur", email: "sajidur.dev@gmail.com", email_verified: true, name: "Owner", firebase: { sign_in_provider: "google.com" } });
}

export async function apiCall({ method = "GET", url, headers = {}, body } = {}) {
  const req = { method, url, headers, body, on() {} };
  const responseHeaders = {};
  const res = {
    statusCode: 200,
    setHeader(k, v) { responseHeaders[k.toLowerCase()] = v; },
    end(payload) {
      this.rawBody = payload;
      try { this.json = JSON.parse(payload); } catch { this.json = null; }
    },
    headers: responseHeaders,
  };
  await handler(req, res);
  return res;
}

const day = 86400000;
export function seedOrders(now = Date.now()) {
  const iso = (ms) => new Date(ms).toISOString();
  return [
    {
      orderId: "ORD-A1", id: "uid-a", userUid: "uid-a", email: "a@example.com", firstName: "Ayesha", lastName: "Rahman",
      status: "DELIVERED", paymentStatus: "PAID", paymentMethod: "stripe", total: 179.99, totalAmount: 179.99, date: iso(now - 12 * day), updatedAt: iso(now - 5 * day),
      OrderItems: [{ id: 181, title: "Marni Red & Black Suit", price: 179.99, quentity: 1, selectedSize: "M", selectedColor: "Black" }],
      shippingTracking: { carrierName: "Pathao", trackingNumber: "PTH-778812", dispatchHub: "Dhaka Hub", timeline: [{ status: "DELIVERED", occurredAt: iso(now - 5 * day), note: "Delivered to customer" }] },
    },
    {
      orderId: "ORD-A2", id: "uid-a", userUid: "uid-a", email: "a@example.com", firstName: "Ayesha", lastName: "Rahman",
      status: "PROCESSING", paymentStatus: "PAID", paymentMethod: "cod", total: 49.99, totalAmount: 49.99, date: iso(now - 1 * day), updatedAt: iso(now - 1 * day),
      OrderItems: [{ id: 173, title: "Top-grain leather saddle handbag", price: 49.99, quentity: 1, selectedSize: "", selectedColor: "Black" }],
    },
    {
      orderId: "ORD-B1", id: "uid-b", userUid: "uid-b", email: "b@example.com", firstName: "Bilal", lastName: "Hossain",
      status: "SHIPPED", paymentStatus: "PAID", paymentMethod: "stripe", total: 88.5, totalAmount: 88.5, date: iso(now - 3 * day), updatedAt: iso(now - 2 * day),
      OrderItems: [{ id: 88, title: "Nike Air Jordan 1", price: 88.5, quentity: 1, selectedSize: "EU 42", selectedColor: "Red" }],
      shippingTracking: { carrierName: "Steadfast", trackingNumber: "STD-PRIVATE-B", timeline: [] },
    },
  ];
}

/**
 * Scripted Responses-API test double. IMPORTANT: this exercises the real orchestrator, tool registry,
 * authorization, confirmation protocol, persistence and fallbacks — but it is NOT an LLM, so it
 * proves nothing about conversational intelligence. See the report for that limitation.
 */
export function createFakeLlm() {
  const llm = {
    requests: [],
    plan: null,
    failWith: null, // {status, message}
    authHeaders: [],
  };
  llm.fetch = async (url, opts = {}) => {
    llm.authHeaders.push(opts.headers?.Authorization || "");
    if (String(url).endsWith("/models")) {
      return { ok: true, status: 200, async json() { return { data: [{ id: "gpt-4.1-mini" }, { id: "gpt-4.1-nano" }] }; } };
    }
    const body = JSON.parse(opts.body || "{}");
    llm.requests.push({ url, body, auth: opts.headers?.Authorization || "" });
    if (llm.failWith) {
      return { ok: false, status: llm.failWith.status, async json() { return { error: { code: "server_error", message: llm.failWith.message } }; } };
    }
    const input = Array.isArray(body.input) ? body.input : [];
    const isRealUser = (i) => i?.role === "user" && typeof i.content === "string" && !i.content.startsWith("[automatic check") && !i.content.startsWith("[Note from");
    let lastUserIdx = -1;
    input.forEach((i, idx) => { if (isRealUser(i)) lastUserIdx = idx; });
    const lastUserText = lastUserIdx >= 0 ? input[lastUserIdx].content : "";
    const turnNumber = input.filter(isRealUser).length;
    const after = input.slice(lastUserIdx + 1);
    const outputs = after.filter((i) => i.type === "function_call_output").map((i) => { try { return JSON.parse(i.output); } catch { return {}; } });
    const correction = after.some((i) => i.role === "user" && String(i.content).startsWith("[automatic check"));
    const step = llm.plan({ turnNumber, stepIndex: outputs.length, outputs, lastUserText, body, instructions: body.instructions || "", correction, requestCount: llm.requests.length });
    let output;
    if (step.call) {
      output = [{ type: "function_call", id: `fc_${llm.requests.length}`, call_id: `call_${llm.requests.length}`, name: step.call, arguments: JSON.stringify(step.args || {}) }];
    } else {
      output = [{ type: "message", role: "assistant", content: [{ type: "output_text", text: step.text }] }];
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { id: `resp_${llm.requests.length}`, model: body.model, status: "completed", output, usage: { input_tokens: 1400 + (input.length * 40), output_tokens: 40, total_tokens: 1440 + input.length * 40 } };
      },
    };
  };
  return llm;
}

export function tokenFromInstructions(instructions, toolName) {
  const m = String(instructions).match(/PENDING CONFIRMATIONS[^\n]*?: (\[[^\n]*\])/);
  if (!m) return null;
  try {
    const arr = JSON.parse(m[1]);
    return arr.find((x) => x.callTool === toolName)?.confirmationToken || null;
  } catch {
    return null;
  }
}

export async function createWorld({ paidAi = true, budgets = { dailyBudgetUsd: 5, monthlyBudgetUsd: 20, safetyMarginPct: 15 }, apiKey = ["sk", "proj", "ScriptedAgentKeyAAAA1111BBBB2222"].join("-"), agentConfig = null, extraOrders = [] } = {}) {
  process.env.AUTH_SECRET = process.env.AUTH_SECRET || crypto.randomBytes(32).toString("hex");
  process.env.INTEGRATIONS_MASTER_KEY = process.env.INTEGRATIONS_MASTER_KEY || crypto.randomBytes(32).toString("hex");
  process.env.INTEGRATIONS_MASTER_KEY_VERSION = "mk-v1";
  const mockDb = createInMemoryMongoMock();
  setMockMongoDbForTest(mockDb);
  evictLocalSecurityCacheForTest();
  resetAiAgentRateLimitsForTest();
  resetIntegrationRateLimitsForTest();
  setFirebaseCertProviderForTest(async () => ({ [TEST_KID]: RSA_PUB }));

  for (const o of [...seedOrders(), ...extraOrders]) await mockDb.collection("orders").insertOne(o);
  for (const u of [
    { uid: "uid-a", email: "a@example.com", username: "Ayesha", role: "CUSTOMER", createdAt: "2026-01-02T00:00:00Z" },
    { uid: "uid-b", email: "b@example.com", username: "Bilal", role: "CUSTOMER", createdAt: "2026-02-02T00:00:00Z" },
  ]) await mockDb.collection("users").insertOne(u);

  if (paidAi) {
    const routing = { ...createDefaultGlobalRoutingDoc(), paidAiEnabled: true };
    await mockDb.collection("integration_credentials").insertOne(routing);
    const base = createDefaultProviderDoc("openai");
    const binding = { providerId: "openai", category: "AI_PROVIDERS", credentialId: "CRED-T-V1", version: 1 };
    const envelope = encryptIntegrationSecret(apiKey, binding, process.env);
    await mockDb.collection("integration_credentials").insertOne({
      ...base,
      enabled: true,
      selectedModel: "gpt-4.1-mini",
      budgets,
      activeVersion: 1,
      versions: [{ version: 1, credentialId: "CRED-T-V1", status: "ACTIVE", encryptedEnvelope: envelope, keyVersion: envelope.keyVersion, maskedHint: "sk-p…2222", fingerprint: "t", label: "test", createdAt: new Date().toISOString(), createdBy: "test", validationStatus: "VALID", activatedAt: new Date().toISOString() }],
    });
  }
  if (agentConfig) await mockDb.collection("ai_agent_config").insertOne({ _id: "agent_config", ...agentConfig });

  const llm = createFakeLlm();
  setOpenAiFetchForTest(llm.fetch);
  return {
    mockDb,
    llm,
    apiKey,
    teardown() {
      setOpenAiFetchForTest(null);
      setFirebaseCertProviderForTest(null);
      setMockMongoDbForTest(null);
      evictLocalSecurityCacheForTest();
    },
  };
}

export function chatClient({ token = null, spoofHeaders = {} } = {}) {
  let conversationId = "";
  return {
    get conversationId() { return conversationId; },
    set conversationId(v) { conversationId = v; },
    async say(message, { clientContext = {}, locale = "" } = {}) {
      const headers = { ...spoofHeaders };
      if (token) headers["x-firebase-id-token"] = token;
      const res = await apiCall({ method: "POST", url: "/api/v1/ai/chat", headers, body: { message, conversationId, locale, clientContext } });
      if (res.json?.conversationId) conversationId = res.json.conversationId;
      return res;
    },
    async sync(clientContext = {}) {
      const headers = { ...spoofHeaders };
      if (token) headers["x-firebase-id-token"] = token;
      return apiCall({ method: "POST", url: "/api/v1/ai/chat/sync", headers, body: { conversationId, clientContext } });
    },
    async clientResult(results) {
      const headers = { ...spoofHeaders };
      if (token) headers["x-firebase-id-token"] = token;
      return apiCall({ method: "POST", url: "/api/v1/ai/chat/client-result", headers, body: { conversationId, results } });
    },
  };
}

// ---- evidence recorder -----------------------------------------------------------------------------------
export const evidence = [];
export function recordScenario(id, title, verdict, turns, notes = []) {
  evidence.push({ id, title, verdict, notes, turns });
}
export function turnEvidence(customer, res) {
  return {
    customer,
    mode: res.json?.mode,
    aiGenerated: res.json?.aiGenerated,
    assistant: res.json?.reply,
    notice: res.json?.notice || null,
    toolCalls: (res.json?.toolCalls || []).map((t) => ({ name: t.name, ok: t.ok, outcome: t.outcome })),
    clientActions: (res.json?.clientActions || []).map((a) => a.type),
    productCards: (res.json?.productCards || []).map((p) => `${p.title} $${p.effectivePrice}`),
    handoff: res.json?.handoff?.status,
  };
}
export function writeEvidenceFiles(rootDir) {
  const dir = path.join(rootDir, "verification-evidence");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "v6-ai-agent-scenarios.json"), JSON.stringify({ generatedAt: new Date().toISOString(), disclaimer: "Scripted LLM test double. Verifies backend orchestration, authorization, persistence and honesty — NOT conversational quality of a real model.", scenarios: evidence }, null, 2));
}

export function installTestCerts() {
  setFirebaseCertProviderForTest(async () => ({ [TEST_KID]: RSA_PUB }));
}
export function removeTestCerts() {
  setFirebaseCertProviderForTest(null);
}
