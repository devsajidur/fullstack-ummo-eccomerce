import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import toast from "react-hot-toast";
import { LifeBuoy, MessageSquareText, Send, X } from "lucide-react";
import { createSupportTicketOnServer } from "../../services/api";
import { getSessionUser } from "../../services/authSession";
import { useLocalization } from "../../i18n/LocalizationContext";
import { useAiAgentChat } from "./useAiAgentChat";
import { AI_COPY, AssistantHeader, MessageBubble } from "./AiChatParts";
import AiPrivacyPanel from "./AiPrivacyPanel";

/**
 * Storefront AI assistant. Conversation logic lives in `useAiAgentChat`; the server decides everything that
 * matters (tools, prices, stock, confirmations). This component only renders and relays customer input.
 */
export default function AiShoppingAssistantWidget({
  defaultOpen = false,
  onCloseExternal = null,
}) {
  const navigate = useNavigate();
  const { lang } = useLocalization();
  const copy = AI_COPY[lang === "bn" ? "bn" : "en"];
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const [input, setInput] = useState("");
  const [showPrivacy, setShowPrivacy] = useState(false);
  const scrollRef = useRef(null);

  const chat = useAiAgentChat({ open });
  const { messages, sending, handoff, rated, send, rate, pushMessage, resetConversation } = chat;

  // Human escalation inline ticket form
  const [showTicketForm, setShowTicketForm] = useState(false);
  const [ticketSummary, setTicketSummary] = useState("");
  const [ticketEmail, setTicketEmail] = useState(() => getSessionUser()?.email || "");
  const [ticketConsent, setTicketConsent] = useState(false);
  const [submittingTicket, setSubmittingTicket] = useState(false);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending, showTicketForm, showPrivacy]);

  const closePanel = () => {
    setOpen(false);
    if (typeof onCloseExternal === "function") onCloseExternal();
  };

  const submit = (text) => {
    const t = String(text ?? input).trim();
    if (!t) return;
    setInput("");
    send(t);
  };

  const openProduct = (id) => {
    closePanel();
    navigate(`/shop/${encodeURIComponent(id)}`);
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
      pushMessage({
        role: "assistant",
        text: res.message || `Support Ticket ${res.ticketId} created!`,
        aiGenerated: false,
      });
      setShowTicketForm(false);
      setTicketConsent(false);
      toast.success(`Support Ticket ${res.ticketId} created!`);
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not create support ticket.");
    } finally {
      setSubmittingTicket(false);
    }
  };

  const hasConversation = messages.some((m) => m.role === "user");
  const lastAssistantIdx = (() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) if (messages[i].role === "assistant") return i;
    return -1;
  })();
  const humanStatus = handoff?.status;

  return (
    <>
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open UOMO AI Shopping Assistant"
          data-testid="ai-assistant-launcher"
          className="fixed bottom-20 lg:bottom-6 right-4 z-40 inline-flex items-center gap-2 bg-gray-900 hover:bg-gray-800 text-white text-sm font-bold px-4 py-3 rounded-full shadow-xl border border-white/15 cursor-pointer"
        >
          <span>Ask AI (EN / বাংলা)</span>
        </button>
      )}

      {open && (
        <aside
          role="dialog"
          aria-label="UOMO AI Shopping Assistant"
          data-testid="ai-assistant-panel"
          className="fixed bottom-0 sm:bottom-6 right-0 sm:right-4 z-50 w-full sm:w-[400px] max-h-[88dvh] sm:max-h-[640px] bg-white sm:rounded-2xl shadow-2xl border border-gray-200 flex flex-col overflow-hidden"
        >
          <AssistantHeader
            copy={copy}
            onClose={closePanel}
            onNewChat={resetConversation}
            onPrivacy={() => setShowPrivacy((v) => !v)}
          />

          <div ref={scrollRef} className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-gray-50/70 text-sm">
            <p className="text-[13px] text-gray-600 bg-white border border-gray-200 rounded-lg px-3 py-2">
              {copy.disclosure}
            </p>

            {showPrivacy && (
              <AiPrivacyPanel
                lang={lang}
                onClose={() => setShowPrivacy(false)}
                onDeleted={() => {
                  resetConversation();
                  setShowPrivacy(false);
                }}
              />
            )}

            {humanStatus === "HUMAN_REQUESTED" && (
              <p role="status" className="text-[13px] text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-lg px-3 py-2">
                {copy.waitingHuman}
              </p>
            )}
            {humanStatus === "HUMAN_ACTIVE" && (
              <p role="status" data-testid="ai-human-joined" className="text-[13px] text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                {copy.humanJoined}
              </p>
            )}
            {humanStatus === "PAUSED" && (
              <p role="status" className="text-[13px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                {copy.paused}
              </p>
            )}

            {!hasConversation && (
              <div className="flex flex-wrap gap-2">
                {copy.starters.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => submit(p)}
                    className="text-[13px] bg-white hover:bg-gray-100 text-gray-800 border border-gray-300 rounded-full px-3 py-1.5 cursor-pointer"
                  >
                    {p}
                  </button>
                ))}
              </div>
            )}

            {messages.map((m, idx) => (
              <MessageBubble
                key={m.id || idx}
                m={m}
                copy={copy}
                ticketFormOpen={showTicketForm}
                isLastAssistant={idx === lastAssistantIdx}
                onOpenProduct={openProduct}
                onCite={(url) => {
                  closePanel();
                  navigate(url);
                }}
                onEscalate={(summary) => {
                  setTicketSummary(summary);
                  setShowTicketForm(true);
                }}
              />
            ))}

            {sending && (
              <p aria-live="polite" className="text-[13px] text-gray-500 italic">
                {copy.typing}
              </p>
            )}

            {hasConversation && !sending && lastAssistantIdx >= 0 && !rated && messages.length >= 4 && (
              <div className="flex items-center gap-1.5 text-[13px] text-gray-600" data-testid="ai-csat">
                <span>{copy.rateAsk}</span>
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    aria-label={`${n} / 5`}
                    onClick={() => rate(n)}
                    className="w-8 h-8 rounded-full border border-gray-300 hover:border-gray-900 font-bold text-gray-800 cursor-pointer"
                  >
                    {n}
                  </button>
                ))}
              </div>
            )}
            {rated && <p className="text-[13px] text-emerald-800">{copy.rated}</p>}

            {showTicketForm && (
              <form
                onSubmit={handleCreateTicket}
                data-testid="ai-support-ticket-form"
                className="bg-white border border-indigo-200 rounded-xl p-3 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <p className="font-bold text-indigo-950 flex items-center gap-1">
                    <MessageSquareText size={14} /> Human Support Ticket
                  </p>
                  <button
                    type="button"
                    aria-label="Close ticket form"
                    onClick={() => setShowTicketForm(false)}
                    className="text-gray-400 hover:text-gray-700 cursor-pointer"
                  >
                    <X size={15} />
                  </button>
                </div>
                <input
                  type="email"
                  required
                  value={ticketEmail}
                  onChange={(e) => setTicketEmail(e.target.value)}
                  placeholder="Your contact email *"
                  data-testid="ai-ticket-email-input"
                  className="w-full border border-gray-300 rounded-lg px-2.5 py-2 text-sm"
                />
                <textarea
                  rows={2}
                  required
                  value={ticketSummary}
                  onChange={(e) => setTicketSummary(e.target.value)}
                  placeholder="Describe your issue or question..."
                  data-testid="ai-ticket-summary-input"
                  className="w-full border border-gray-300 rounded-lg p-2 text-sm"
                />
                <label className="flex items-start gap-2 cursor-pointer text-[13px] text-gray-700">
                  <input
                    type="checkbox"
                    checked={ticketConsent}
                    onChange={(e) => setTicketConsent(e.target.checked)}
                    data-testid="ai-ticket-consent-checkbox"
                    className="mt-0.5"
                  />
                  <span>I consent to send this conversation summary to UOMO Human Customer Care.</span>
                </label>
                <button
                  type="submit"
                  disabled={submittingTicket}
                  data-testid="ai-ticket-submit-btn"
                  className="w-full bg-indigo-600 text-white font-bold py-2 rounded-lg cursor-pointer disabled:opacity-60"
                >
                  {submittingTicket ? "Creating Ticket..." : "Create Human Support Ticket"}
                </button>
              </form>
            )}
          </div>

          {!showTicketForm && hasConversation && (
            <div className="px-3 pt-2 bg-white border-t border-gray-100">
              <button
                type="button"
                onClick={() => {
                  setTicketSummary(messages.filter((m) => m.role === "user").slice(-1)[0]?.text || "");
                  setShowTicketForm(true);
                }}
                className="inline-flex items-center gap-1 text-[13px] text-indigo-800 hover:underline cursor-pointer"
              >
                <LifeBuoy size={13} /> {copy.escalate}
              </button>
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
            className="p-2.5 bg-white flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder={copy.placeholder}
              maxLength={1200}
              data-testid="ai-chat-input"
              className="flex-1 border border-gray-300 rounded-xl px-3 py-2.5 text-[15px] text-gray-900 focus:outline-none focus:border-gray-900"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label={copy.send}
              data-testid="ai-chat-send-btn"
              className="bg-gray-900 hover:bg-gray-800 disabled:opacity-50 text-white p-3 rounded-xl cursor-pointer"
            >
              <Send size={15} />
            </button>
          </form>
        </aside>
      )}
    </>
  );
}
