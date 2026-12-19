import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useDispatch, useStore } from "react-redux";
import {
  rateAiConversation,
  reportAiClientActionResults,
  sendAiAssistantChatMessage,
  syncAiConversation,
} from "../../services/api";
import { buildAiClientContext, runClientActions } from "./aiClientActions";

const CONVERSATION_KEY = "ummo_ai_conversation_id";
const MESSAGES_KEY = "ummo_ai_messages_v1";
const MAX_STORED_MESSAGES = 40;

function readStore(key) {
  try {
    return typeof sessionStorage !== "undefined" ? sessionStorage.getItem(key) : null;
  } catch {
    return null;
  }
}
function writeStore(key, value) {
  try {
    if (typeof sessionStorage === "undefined") return;
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch {
    // storage unavailable — chat still works for this page view
  }
}

function loadStoredMessages() {
  try {
    const raw = readStore(MESSAGES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

let localIdCounter = 0;
const nextId = () => `m${Date.now().toString(36)}${(localIdCounter += 1)}`;

/**
 * All conversation logic for the storefront AI assistant: sending turns, executing server-validated browser
 * actions (and reporting their real outcome), polling for human/automated messages, and customer rating.
 */
export function useAiAgentChat({ open }) {
  const navigate = useNavigate();
  const location = useLocation();
  const dispatch = useDispatch();
  const store = useStore();

  const [conversationId, setConversationId] = useState(() => readStore(CONVERSATION_KEY) || "");
  const [messages, setMessages] = useState(loadStoredMessages);
  const [sending, setSending] = useState(false);
  const [handoff, setHandoff] = useState({ status: "AI_ACTIVE" });
  const [rated, setRated] = useState(false);
  const staffIndexRef = useRef(0);
  const conversationRef = useRef(conversationId);

  useEffect(() => {
    writeStore(MESSAGES_KEY, JSON.stringify(messages.slice(-MAX_STORED_MESSAGES)));
  }, [messages]);

  const adoptConversation = useCallback((id) => {
    if (!id) return;
    conversationRef.current = id;
    setConversationId(id);
    writeStore(CONVERSATION_KEY, id);
  }, []);

  const pushMessage = useCallback((m) => {
    setMessages((prev) => [...prev, { id: nextId(), ...m }]);
  }, []);

  const clientContext = useCallback(
    () => buildAiClientContext(location.pathname, store.getState()),
    [location.pathname, store]
  );

  const send = useCallback(
    async (rawText) => {
      const text = String(rawText || "").trim();
      if (!text || sending) return;
      pushMessage({ role: "user", text });
      setSending(true);
      try {
        const res = await sendAiAssistantChatMessage({
          message: text,
          conversationId: conversationRef.current,
          clientContext: clientContext(),
        });
        adoptConversation(res.conversationId);
        if (res.handoff) setHandoff(res.handoff);
        pushMessage({
          role: "assistant",
          text: res.reply || "",
          mode: res.mode,
          aiGenerated: Boolean(res.aiGenerated),
          notice: res.notice || "",
          productCards: (res.productCards || []).slice(0, 3),
          uiAction: res.uiAction || null,
          prefillSummary: res.uiAction?.prefillSummary || text,
        });
        if (Array.isArray(res.clientActions) && res.clientActions.length > 0) {
          const results = runClientActions(res.clientActions, {
            dispatch,
            getState: store.getState,
            navigate,
          });
          const failed = results.filter((r) => !r.ok);
          if (failed.length > 0) {
            pushMessage({
              role: "system",
              text: failed.map((f) => f.detail).join(" "),
              tone: "warn",
            });
          }
          // Keep the chat in front: confirm what the browser REALLY did and let the customer open the bag on demand.
          const bagChanged = results.filter(
            (r) => r.ok && ["ADD_TO_CART", "SET_CART_QUANTITY", "REMOVE_FROM_CART", "APPLY_COUPON"].includes(r.type)
          );
          if (bagChanged.length > 0) {
            pushMessage({
              role: "system",
              text: bagChanged.map((r) => r.detail).join(" · "),
              tone: "ok",
              action: "VIEW_BAG",
            });
          }
          reportAiClientActionResults(res.conversationId, results).catch(() => {});
        }
      } catch (err) {
        pushMessage({
          role: "assistant",
          text:
            err?.response?.data?.error ||
            "The assistant is temporarily unavailable. You can browse the shop or open a human support ticket.",
          aiGenerated: false,
          uiAction: { action: "OFFER_HUMAN_SUPPORT_TICKET", prefillSummary: text },
          prefillSummary: text,
        });
      } finally {
        setSending(false);
      }
    },
    [adoptConversation, clientContext, dispatch, navigate, pushMessage, sending, store]
  );

  // Poll for human replies and consented automated follow-ups. Fast while a human is involved, slow otherwise.
  const pollSync = useCallback(async () => {
    if (!conversationRef.current) return;
    try {
      const res = await syncAiConversation({
        conversationId: conversationRef.current,
        afterStaffIndex: staffIndexRef.current,
        clientContext: clientContext(),
      });
      if (res.handoff) setHandoff(res.handoff);
      if (typeof res.staffMessageCount === "number") staffIndexRef.current = res.staffMessageCount;
      (res.staffMessages || []).forEach((m) =>
        pushMessage({ role: "staff", text: m.body, from: m.from || "UOMO team (human)", at: m.at })
      );
      (res.followUps || []).forEach((f) =>
        pushMessage({ role: "assistant", text: f.text, automated: true, aiGenerated: false })
      );
    } catch {
      // transient network error — next tick retries
    }
  }, [clientContext, pushMessage]);

  useEffect(() => {
    if (!open || !conversationId) return undefined;
    pollSync();
    const humanInvolved = ["HUMAN_REQUESTED", "HUMAN_ACTIVE", "PAUSED"].includes(handoff.status);
    const interval = setInterval(
      () => {
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        pollSync();
      },
      humanInvolved ? 8000 : 45000
    );
    return () => clearInterval(interval);
  }, [open, conversationId, handoff.status, pollSync]);

  const rate = useCallback(
    async (rating, comment = "") => {
      if (!conversationRef.current) return false;
      try {
        await rateAiConversation(conversationRef.current, rating, comment);
        setRated(true);
        return true;
      } catch {
        return false;
      }
    },
    []
  );

  const resetConversation = useCallback(() => {
    conversationRef.current = "";
    setConversationId("");
    setMessages([]);
    setHandoff({ status: "AI_ACTIVE" });
    setRated(false);
    staffIndexRef.current = 0;
    writeStore(CONVERSATION_KEY, null);
    writeStore(MESSAGES_KEY, null);
  }, []);

  return { messages, sending, conversationId, handoff, rated, send, rate, pushMessage, resetConversation };
}
