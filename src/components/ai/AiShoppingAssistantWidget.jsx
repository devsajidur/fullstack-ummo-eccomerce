import React, { useState } from "react";
import { useNavigate } from "react-router";
import toast from "react-hot-toast";
import {
  Bot,
  LifeBuoy,
  MessageSquareText,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  createSupportTicketOnServer,
  sendAiAssistantChatMessage,
} from "../../services/api";
import { getSessionUser } from "../../services/authSession";

const STARTER_PROMPTS = [
  "What are today's active discounts?",
  "30-day return & warranty policy?",
  "কম দামে জুতা দেখাও",
  "Track my recent order",
];

export default function AiShoppingAssistantWidget({
  defaultOpen = false,
  onCloseExternal = null,
}) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [conversationId, setConversationId] = useState("");
  const [messages, setMessages] = useState([
    {
      role: "assistant",
      text: "Hi! I am the UOMO Bilingual Shopping Assistant (English • বাংলা • Banglish). Ask me about live product stock, verified discounts, sizing, delivery, or returns!",
      citations: [],
      productCards: [],
      uiAction: null,
    },
  ]);

  // Human escalation inline ticket form state
  const [showTicketForm, setShowTicketForm] = useState(false);
  const [ticketSummary, setTicketSummary] = useState("");
  const [ticketEmail, setTicketEmail] = useState(() => getSessionUser()?.email || "");
  const [ticketConsent, setTicketConsent] = useState(false);
  const [submittingTicket, setSubmittingTicket] = useState(false);

  const handleSend = async (customPrompt = null) => {
    const text = String(customPrompt !== null ? customPrompt : input).trim();
    if (!text || sending) return;
    if (customPrompt === null) setInput("");

    setMessages((prev) => [...prev, { role: "user", text }]);
    setSending(true);
    try {
      const res = await sendAiAssistantChatMessage({
        message: text,
        conversationId,
      });
      if (res.conversationId) setConversationId(res.conversationId);
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: res.reply,
          mode: res.mode,
          citations: res.citations || [],
          productCards: res.productCards || [],
          uiAction: res.uiAction || null,
        },
      ]);
      if (res.uiAction?.action === "OFFER_HUMAN_SUPPORT_TICKET") {
        setTicketSummary(res.uiAction.prefillSummary || text);
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text:
            err?.response?.data?.error ||
            "The assistant is temporarily unavailable. You can use Shop search or open a human support ticket below.",
          uiAction: { action: "OFFER_HUMAN_SUPPORT_TICKET", prefillSummary: text },
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleCreateTicket = async (e) => {
    e.preventDefault();
    if (!ticketConsent) {
      toast.error("Please confirm consent to submit your support ticket.");
      return;
    }
    setSubmittingTicket(true);
    try {
      const res = await createSupportTicketOnServer({
        subject: "AI Assistant Escalation Request",
        summary: ticketSummary,
        contactEmail: ticketEmail,
        channelRef: "AI_CHAT_ESCALATION",
        consentGranted: true,
      });
      setMessages((prev) => [
        ...prev,
        {
          role: "assistant",
          text: res.message || `Support Ticket ${res.ticketId} created!`,
        },
      ]);
      setShowTicketForm(false);
      setTicketConsent(false);
      toast.success(`Support Ticket ${res.ticketId} created!`);
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not create support ticket.");
    } finally {
      setSubmittingTicket(false);
    }
  };

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open UOMO AI Shopping Assistant"
          data-testid="ai-assistant-launcher"
          className="fixed bottom-20 lg:bottom-6 right-4 z-40 inline-flex items-center gap-2 bg-gray-900 hover:bg-gray-800 text-white text-xs font-bold px-4 py-3 rounded-full shadow-xl border border-white/15 cursor-pointer"
        >
          <Sparkles size={15} className="text-amber-300" />
          <span>Ask AI (EN / বাংলা)</span>
        </button>
      )}

      {open && (
        <aside
          role="dialog"
          aria-label="UOMO Bilingual AI Shopping Assistant"
          data-testid="ai-assistant-panel"
          className="fixed bottom-0 sm:bottom-6 right-0 sm:right-4 z-50 w-full sm:w-[390px] max-h-[88dvh] sm:max-h-[600px] bg-white sm:rounded-2xl shadow-2xl border border-gray-200 flex flex-col overflow-hidden"
        >
          <div className="bg-gray-900 text-white px-4 py-3 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center">
                <Bot size={17} className="text-amber-300" />
              </div>
              <div>
                <p className="text-xs font-bold leading-tight">
                  UOMO Shopping Assistant
                </p>
                <p className="text-[10px] text-gray-300 flex items-center gap-1">
                  <ShieldCheck size={11} className="text-emerald-400" /> Live Stock &amp; Policy Grounded
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="Close AI assistant"
              onClick={() => {
                setOpen(false);
                if (typeof onCloseExternal === "function") onCloseExternal();
              }}
              className="p-1.5 rounded-lg text-gray-300 hover:bg-white/10 cursor-pointer"
            >
              <X size={17} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-gray-50/70 text-xs">
            <div className="flex flex-wrap gap-1.5">
              {STARTER_PROMPTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => handleSend(p)}
                  className="text-[11px] bg-white hover:bg-gray-100 text-gray-700 border border-gray-200 rounded-full px-2.5 py-1 cursor-pointer"
                >
                  {p}
                </button>
              ))}
            </div>

            {messages.map((m, idx) => (
              <div
                key={idx}
                className={`flex flex-col ${
                  m.role === "user" ? "items-end" : "items-start"
                }`}
              >
                <div
                  className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 whitespace-pre-line leading-relaxed ${
                    m.role === "user"
                      ? "bg-gray-900 text-white"
                      : "bg-white border border-gray-200 text-gray-800 shadow-2xs"
                  }`}
                >
                  {m.text}
                </div>

                {m.citations?.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {m.citations.map((c) => (
                      <button
                        key={c.docId}
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          navigate(c.canonicalUrl || "/faq");
                        }}
                        className="text-[10px] bg-indigo-50 text-indigo-800 border border-indigo-200 rounded px-2 py-0.5 cursor-pointer"
                      >
                        Source: {c.title} (v{c.version})
                      </button>
                    ))}
                  </div>
                )}

                {m.productCards?.length > 0 && (
                  <div className="mt-2 w-full space-y-1.5">
                    {m.productCards.map((prod) => (
                      <div
                        key={prod.productId}
                        onClick={() => {
                          setOpen(false);
                          navigate(`/shop/${prod.productId}`);
                        }}
                        className="flex items-center gap-2.5 bg-white border border-gray-200 hover:border-gray-900 rounded-xl p-2 cursor-pointer"
                      >
                        {prod.thumbnail && (
                          <img
                            src={prod.thumbnail}
                            alt={prod.title}
                            width={44}
                            height={44}
                            loading="lazy"
                            className="w-11 h-11 rounded object-contain bg-gray-50 shrink-0"
                          />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="font-bold text-gray-900 truncate">{prod.title}</p>
                          <p className="text-[11px] text-gray-600">
                            <strong>${Number(prod.effectivePrice).toFixed(2)} USD</strong>
                            {prod.isDiscountActive && (
                              <span className="ml-1.5 text-red-600 font-bold">
                                (-{prod.activeDiscountPercentage}% OFF)
                              </span>
                            )}{" "}
                            • {prod.inStock ? `${prod.stock} in stock` : "Out of Stock"}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {m.uiAction?.action === "OPEN_WAITLIST_MODAL" && (
                  <button
                    type="button"
                    onClick={() => {
                      const q = new URLSearchParams();
                      if (m.uiAction.size) q.set("size", m.uiAction.size);
                      if (m.uiAction.color) q.set("color", m.uiAction.color);
                      setOpen(false);
                      navigate(
                        `/shop/${m.uiAction.productId}${
                          q.toString() ? `?${q.toString()}` : ""
                        }`
                      );
                    }}
                    className="mt-1.5 bg-amber-100 hover:bg-amber-200 text-amber-950 border border-amber-300 font-bold text-[11px] px-3 py-1.5 rounded-lg cursor-pointer"
                  >
                    Open Variant Waitlist Form →
                  </button>
                )}

                {m.uiAction?.action === "OFFER_HUMAN_SUPPORT_TICKET" && !showTicketForm && (
                  <button
                    type="button"
                    onClick={() => setShowTicketForm(true)}
                    data-testid="ai-open-ticket-form-btn"
                    className="mt-1.5 inline-flex items-center gap-1 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-[11px] px-3 py-1.5 rounded-lg cursor-pointer"
                  >
                    <LifeBuoy size={12} /> Escalate to Human Support Ticket
                  </button>
                )}
              </div>
            ))}

            {showTicketForm && (
              <form
                onSubmit={handleCreateTicket}
                data-testid="ai-support-ticket-form"
                className="bg-white border border-indigo-200 rounded-xl p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <p className="font-bold text-indigo-950 flex items-center gap-1">
                    <MessageSquareText size={13} /> Human Support Ticket
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowTicketForm(false)}
                    className="text-gray-400 hover:text-gray-700"
                  >
                    <X size={14} />
                  </button>
                </div>
                <input
                  type="email"
                  required
                  value={ticketEmail}
                  onChange={(e) => setTicketEmail(e.target.value)}
                  placeholder="Your contact email *"
                  data-testid="ai-ticket-email-input"
                  className="w-full border border-gray-300 rounded-lg px-2.5 py-1.5"
                />
                <textarea
                  rows={2}
                  required
                  value={ticketSummary}
                  onChange={(e) => setTicketSummary(e.target.value)}
                  placeholder="Describe your issue or question..."
                  data-testid="ai-ticket-summary-input"
                  className="w-full border border-gray-300 rounded-lg p-2"
                />
                <label className="flex items-start gap-2 cursor-pointer text-[11px] text-gray-700">
                  <input
                    type="checkbox"
                    checked={ticketConsent}
                    onChange={(e) => setTicketConsent(e.target.checked)}
                    data-testid="ai-ticket-consent-checkbox"
                    className="mt-0.5"
                  />
                  <span>
                    I consent to send this conversation summary to UOMO Human Customer Care.
                  </span>
                </label>
                <button
                  type="submit"
                  disabled={submittingTicket}
                  data-testid="ai-ticket-submit-btn"
                  className="w-full bg-indigo-600 text-white font-bold py-2 rounded-lg cursor-pointer"
                >
                  {submittingTicket ? "Creating Ticket..." : "Create Human Support Ticket"}
                </button>
              </form>
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="p-2.5 border-t border-gray-200 bg-white flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask in English, বাংলা, or Banglish..."
              data-testid="ai-chat-input"
              className="flex-1 border border-gray-300 rounded-xl px-3 py-2 text-xs text-gray-900 focus:outline-none focus:border-gray-900"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Send message to AI assistant"
              data-testid="ai-chat-send-btn"
              className="bg-gray-900 hover:bg-gray-800 disabled:opacity-50 text-white p-2.5 rounded-xl cursor-pointer"
            >
              <Send size={14} />
            </button>
          </form>
        </aside>
      )}
    </>
  );
}
