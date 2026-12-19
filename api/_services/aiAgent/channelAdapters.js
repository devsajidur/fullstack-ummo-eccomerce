import crypto from "node:crypto";
import { getAdminTokenSecret, sendJson } from "../../security.js";
import { verifyWhatsAppWebhookSignature } from "../waitlistAndNotificationService.js";
import { newId, nowIso, persistDoc } from "./agentUtils.js";

export const CHANNEL_MESSAGES_COLLECTION = "ai_channel_messages";
export const CHANNEL_IDENTITIES_COLLECTION = "ai_channel_identities";
export const CHANNEL_OUTBOX_COLLECTION = "ai_channel_outbox";
export const CHANNEL_LINK_CODES_COLLECTION = "ai_channel_link_codes";
const MESSAGING_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * IMPORTANT HONESTY NOTE
 * This module implements the omnichannel *framework* (signature verification, event normalization,
 * de-duplication, identity mapping, explicit account linking, outbox with policy gates).
 * It has NOT been exercised against live Meta APIs. Channels report NOT_CONNECTED until the
 * owner provisions credentials AND a real end-to-end webhook delivery has been verified.
 */
export function getChannelStatusSummary(env = process.env) {
  const have = (k) => Boolean(String(env[k] || "").trim());
  const outboundOn = String(env.AI_OUTBOUND_CHANNELS_ENABLED || "").toLowerCase() === "true";
  const chan = (name, required, extra = {}) => {
    const missing = required.filter((k) => !have(k));
    return {
      channel: name,
      status: missing.length === 0 ? "CREDENTIALS_PRESENT_UNVERIFIED" : "NOT_CONNECTED",
      missingEnv: missing,
      outboundSendingEnabled: outboundOn && missing.length === 0,
      verifiedEndToEnd: false,
      ...extra,
    };
  };
  return [
    chan("MESSENGER", ["META_APP_SECRET", "META_VERIFY_TOKEN", "META_PAGE_ACCESS_TOKEN"]),
    chan("INSTAGRAM", ["META_APP_SECRET", "META_VERIFY_TOKEN", "META_PAGE_ACCESS_TOKEN"], { note: "Requires Instagram API access approval from Meta." }),
    chan("WHATSAPP", ["META_APP_SECRET", "META_VERIFY_TOKEN", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID"], { note: "Outbound beyond 24h needs approved templates; marketing needs opt-in." }),
    { channel: "EMAIL", status: "NOT_IMPLEMENTED", missingEnv: [], outboundSendingEnabled: false, verifiedEndToEnd: false },
  ];
}

export function isMessagingWindowOpen(lastInboundAtMs, nowMs = Date.now()) {
  return Number.isFinite(lastInboundAtMs) && nowMs - lastInboundAtMs <= MESSAGING_WINDOW_MS;
}

/** Pure policy gate for any outbound message. */
export function canSendOutbound({ channel, lastInboundAtMs, isApprovedTemplate = false, purpose = "SERVICE_REPLY", marketingOptIn = false, optedOut = false, providerConnected = false, outboundEnabled = false, nowMs = Date.now() }) {
  if (optedOut) return { allowed: false, status: "BLOCKED_CUSTOMER_OPTED_OUT" };
  if (!providerConnected) return { allowed: false, status: "BLOCKED_PROVIDER_NOT_CONNECTED" };
  if (!outboundEnabled) return { allowed: false, status: "BLOCKED_OUTBOUND_DISABLED_BY_OWNER" };
  if (purpose === "MARKETING" && !marketingOptIn) return { allowed: false, status: "BLOCKED_NO_MARKETING_OPT_IN" };
  if (["MESSENGER", "INSTAGRAM", "WHATSAPP"].includes(channel)) {
    if (!isMessagingWindowOpen(lastInboundAtMs, nowMs) && !isApprovedTemplate) {
      return { allowed: false, status: "BLOCKED_OUTSIDE_24H_WINDOW_TEMPLATE_REQUIRED" };
    }
  }
  return { allowed: true, status: "ALLOWED" };
}

/** Normalizes Messenger / Instagram / WhatsApp Cloud webhook payloads into flat inbound events. */
export function normalizeMetaWebhookEvents(payload) {
  const events = [];
  const object = String(payload?.object || "");
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    for (const m of Array.isArray(entry?.messaging) ? entry.messaging : []) {
      if (!m?.message?.mid || m.message.is_echo) continue;
      events.push({
        channel: object === "instagram" ? "INSTAGRAM" : "MESSENGER",
        externalUserId: String(m.sender?.id || ""),
        externalMessageId: String(m.message.mid),
        text: String(m.message.text || ""),
        timestampMs: Number(m.timestamp) || Date.now(),
      });
    }
    for (const ch of Array.isArray(entry?.changes) ? entry.changes : []) {
      for (const msg of Array.isArray(ch?.value?.messages) ? ch.value.messages : []) {
        if (msg?.type !== "text") continue;
        events.push({
          channel: "WHATSAPP",
          externalUserId: String(msg.from || ""),
          externalMessageId: String(msg.id || ""),
          text: String(msg.text?.body || ""),
          timestampMs: (Number(msg.timestamp) || 0) * 1000 || Date.now(),
        });
      }
    }
  }
  return events.filter((e) => e.externalUserId && e.externalMessageId && e.text);
}

export function channelConversationId(channel, externalUserId) {
  const h = crypto.createHmac("sha256", getAdminTokenSecret()).update(`ch:${channel}:${externalUserId}`).digest("hex").slice(0, 20);
  return `CH-${channel.slice(0, 3)}-${h}`;
}

// ---- explicit account linking ---------------------------------------------------------------------
export async function issueChannelLinkCode(db, caller) {
  const code = crypto.randomBytes(5).toString("hex").toUpperCase().slice(0, 8);
  const codeHash = crypto.createHash("sha256").update(code).digest("hex");
  await persistDoc(db, CHANNEL_LINK_CODES_COLLECTION, { codeHash }, { codeHash, uid: String(caller.uid), email: caller.email || "", used: false, expiresAt: new Date(Date.now() + 10 * 60000).toISOString(), createdAt: nowIso() });
  return { code, expiresInMinutes: 10 };
}

export async function redeemChannelLinkCode(db, { code, channel, externalUserId }) {
  const codeHash = crypto.createHash("sha256").update(String(code || "").toUpperCase()).digest("hex");
  const rec = await db.collection(CHANNEL_LINK_CODES_COLLECTION).findOne({ codeHash });
  if (!rec || rec.used || Date.parse(rec.expiresAt) < Date.now()) return { linked: false };
  await persistDoc(db, CHANNEL_LINK_CODES_COLLECTION, { codeHash }, { used: true, usedAt: nowIso() });
  await persistDoc(db, CHANNEL_IDENTITIES_COLLECTION, { channel, externalUserId }, { channel, externalUserId, linkedUid: rec.uid, linkedEmail: rec.email || "", linkedAt: nowIso() });
  return { linked: true, uid: rec.uid };
}

function rawBodyOf(req) {
  if (req.rawBody) return Buffer.isBuffer(req.rawBody) ? req.rawBody.toString("utf8") : String(req.rawBody);
  if (typeof req.body === "string") return req.body;
  return JSON.stringify(req.body || {});
}

export async function queueOutbound({ db, channel, externalUserId, text, purpose = "SERVICE_REPLY", lastInboundAtMs, marketingOptIn = false, optedOut = false, env = process.env, fetchImpl }) {
  const status = getChannelStatusSummary(env).find((c) => c.channel === channel);
  const providerConnected = status?.status === "CREDENTIALS_PRESENT_UNVERIFIED";
  const outboundEnabled = Boolean(status?.outboundSendingEnabled);
  const gate = canSendOutbound({ channel, lastInboundAtMs, purpose, marketingOptIn, optedOut, providerConnected, outboundEnabled });
  const doc = { outboxId: newId("OBX", 3), channel, externalUserId, text: String(text).slice(0, 1800), purpose, status: gate.status, createdAt: nowIso(), attempts: 0 };
  if (gate.allowed) {
    try {
      const doFetch = fetchImpl || globalThis.fetch;
      const url = channel === "WHATSAPP"
        ? `https://graph.facebook.com/v19.0/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`
        : `https://graph.facebook.com/v19.0/me/messages?access_token=${encodeURIComponent(env.META_PAGE_ACCESS_TOKEN)}`;
      const body = channel === "WHATSAPP"
        ? { messaging_product: "whatsapp", to: externalUserId, type: "text", text: { body: doc.text } }
        : { recipient: { id: externalUserId }, messaging_type: "RESPONSE", message: { text: doc.text } };
      const resp = await doFetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...(channel === "WHATSAPP" ? { Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}` } : {}) }, body: JSON.stringify(body) });
      doc.attempts = 1;
      doc.status = resp.ok ? "SENT_UNVERIFIED_DELIVERY" : `FAILED_HTTP_${resp.status}`;
    } catch {
      doc.attempts = 1;
      doc.status = "FAILED_NETWORK";
    }
  }
  if (db) await persistDoc(db, CHANNEL_OUTBOX_COLLECTION, { outboxId: doc.outboxId }, doc);
  return doc;
}

/**
 * Webhook entry. Fails closed: no secret → 503; bad signature → 401. Never reveals which part failed beyond a code.
 */
export async function handleMetaWebhook({ req, res, method, urlObj, deps = null, env = process.env }) {
  if (method === "GET") {
    const expected = String(env.META_VERIFY_TOKEN || "").trim();
    if (urlObj.searchParams.get("hub.mode") === "subscribe" && expected && urlObj.searchParams.get("hub.verify_token") === expected) {
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/plain");
      res.end(String(urlObj.searchParams.get("hub.challenge") || ""));
      return true;
    }
    sendJson(req, res, 403, { error: "Webhook verification failed or channel not configured." });
    return true;
  }
  if (method !== "POST") { sendJson(req, res, 405, { error: "Method not allowed" }); return true; }

  const appSecret = String(env.META_APP_SECRET || "").trim();
  if (!appSecret) { sendJson(req, res, 503, { error: "Channel not configured.", code: "CHANNEL_NOT_CONFIGURED" }); return true; }
  const sig = req.headers?.["x-hub-signature-256"] || req.headers?.["X-Hub-Signature-256"] || "";
  if (!verifyWhatsAppWebhookSignature(rawBodyOf(req), sig, appSecret)) {
    sendJson(req, res, 401, { error: "Invalid webhook signature.", code: "WEBHOOK_SIGNATURE_INVALID" });
    return true;
  }
  let payload = req.body;
  if (typeof payload === "string") {
    try { payload = JSON.parse(payload); } catch { payload = {}; }
  }
  const events = normalizeMetaWebhookEvents(payload || {});
  const processor = deps?.processEvents || defaultProcessEvents;
  const summary = await processor(events, { env });
  sendJson(req, res, 200, { status: "ok", received: events.length, ...summary });
  return true;
}

async function defaultProcessEvents(events, { env }) {
  const { commitDurableMongoWrite, getFullState, saveCloudMirrorState } = await import("../../db.js");
  const { runAgentTurn } = await import("./orchestrator.js");
  let processed = 0;
  let duplicates = 0;
  const { state } = await getFullState();
  await commitDurableMongoWrite(async (db) => {
    for (const ev of events) {
      const seen = await db.collection(CHANNEL_MESSAGES_COLLECTION).findOne({ externalMessageId: ev.externalMessageId });
      if (seen) { duplicates += 1; continue; }
      await persistDoc(db, CHANNEL_MESSAGES_COLLECTION, { externalMessageId: ev.externalMessageId }, { externalMessageId: ev.externalMessageId, channel: ev.channel, receivedAt: nowIso(), lastInboundAtMs: ev.timestampMs });

      const linkMatch = ev.text.trim().match(/^LINK\s+([A-Za-z0-9]{8})$/i);
      if (linkMatch) {
        const r = await redeemChannelLinkCode(db, { code: linkMatch[1], channel: ev.channel, externalUserId: ev.externalUserId });
        await queueOutbound({ db, channel: ev.channel, externalUserId: ev.externalUserId, lastInboundAtMs: ev.timestampMs, env, text: r.linked ? "Your UOMO account is now linked to this chat. I can help with your own orders." : "That link code is invalid or expired. Generate a new one while signed in on the UOMO website." });
        processed += 1;
        continue;
      }
      const identity = await db.collection(CHANNEL_IDENTITIES_COLLECTION).findOne({ channel: ev.channel, externalUserId: ev.externalUserId });
      const caller = identity?.linkedUid
        ? { isAuthenticated: true, identityVerified: true, emailVerified: false, uid: identity.linkedUid, email: identity.linkedEmail || "", isAdmin: false, channelLinked: true }
        : { isAuthenticated: false, uid: "", email: "", isAdmin: false };
      const turn = await runAgentTurn({
        message: ev.text,
        conversationId: channelConversationId(ev.channel, ev.externalUserId),
        newConversationId: channelConversationId(ev.channel, ev.externalUserId),
        channel: ev.channel,
        state,
        db,
        caller,
        env,
      });
      await queueOutbound({ db, channel: ev.channel, externalUserId: ev.externalUserId, text: turn.reply, lastInboundAtMs: ev.timestampMs, env });
      processed += 1;
    }
  });
  await saveCloudMirrorState(state);
  return { processed, duplicates };
}
