import crypto from "node:crypto";
import { getAdminTokenSecret } from "../../security.js";

/**
 * Server-issued, HMAC-signed confirmation tokens for high-impact agent actions.
 *
 * Guarantees:
 *  - The LLM cannot fabricate a token (HMAC over server secret).
 *  - A token is bound to conversation, customer identity and tool.
 *  - A token can only be redeemed in a LATER customer turn than the one that
 *    issued it — so a real customer message (the confirmation) must exist in between.
 *  - Single-use, 15-minute expiry.
 *  - The action payload the customer saw is stored server-side (session.prepared)
 *    and executed verbatim — the model cannot alter it after confirmation.
 */
const TOKEN_TTL_MS = 15 * 60 * 1000;

function sign(payloadB64) {
  return crypto
    .createHmac("sha256", getAdminTokenSecret())
    .update(`ai-confirm.${payloadB64}`)
    .digest("base64url");
}

export function issueConfirmationToken({
  conversationId,
  uid,
  toolName,
  turnIndex,
  nowMs = Date.now(),
}) {
  const tid = crypto.randomBytes(9).toString("base64url");
  const payload = {
    tid,
    c: String(conversationId),
    u: String(uid || ""),
    t: String(toolName),
    i: Number(turnIndex),
    e: nowMs + TOKEN_TTL_MS,
  };
  const b64 = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return { token: `${b64}.${sign(b64)}`, tid, expiresAt: payload.e };
}

export function verifyConfirmationToken(
  token,
  { conversationId, uid, toolName, currentTurnIndex, nowMs = Date.now(), consumed = [] }
) {
  const parts = String(token || "").split(".");
  if (parts.length !== 2) return { ok: false, reason: "TOKEN_MALFORMED" };
  const [b64, sig] = parts;
  const expected = sign(b64);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: "TOKEN_SIGNATURE_INVALID" };
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "TOKEN_MALFORMED" };
  }
  if (payload.c !== String(conversationId)) return { ok: false, reason: "TOKEN_CONVERSATION_MISMATCH" };
  if (payload.u !== String(uid || "")) return { ok: false, reason: "TOKEN_IDENTITY_MISMATCH" };
  if (payload.t !== String(toolName)) return { ok: false, reason: "TOKEN_TOOL_MISMATCH" };
  if (nowMs > payload.e) return { ok: false, reason: "TOKEN_EXPIRED" };
  if (consumed.includes(payload.tid)) return { ok: false, reason: "TOKEN_ALREADY_USED" };
  if (!(Number(currentTurnIndex) > Number(payload.i))) {
    return { ok: false, reason: "CUSTOMER_CONFIRMATION_TURN_REQUIRED" };
  }
  return { ok: true, tid: payload.tid };
}
