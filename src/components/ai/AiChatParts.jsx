import React from "react";
import { Bot, LifeBuoy, ShieldCheck, UserRound } from "lucide-react";
import { requestOpenCartDrawer } from "../../slices/cartSlice";

export const AI_COPY = {
  en: {
    title: "UOMO Assistant",
    sub: "AI assistant · live catalog & policies",
    disclosure: "You're chatting with UOMO's AI assistant. A human can take over any time.",
    placeholder: "Ask in English, বাংলা or Banglish…",
    starters: [
      "Help me find a gift",
      "Where is my order?",
      "Return or refund help",
      "কম দামে জুতা দেখাও",
    ],
    send: "Send message to AI assistant",
    close: "Close AI assistant",
    newChat: "New chat",
    typing: "Thinking…",
    humanBadge: "UOMO team (human)",
    automated: "Automated follow-up",
    waitingHuman: "A human agent has been asked to help. You can keep typing here.",
    humanJoined: "A UOMO team member has joined this chat.",
    paused: "AI replies are paused — a team member will reply.",
    rateAsk: "Was this chat helpful?",
    rated: "Thanks for the feedback!",
    escalate: "Escalate to Human Support Ticket",
    privacy: "My AI data",
    stockOut: "Out of stock",
    inStock: "in stock",
    off: "OFF",
    usd: "USD",
    source: "Source",
    viewBag: "View bag",
  },
  bn: {
    title: "UOMO অ্যাসিস্ট্যান্ট",
    sub: "AI সহকারী · লাইভ ক্যাটালগ ও নীতিমালা",
    disclosure: "আপনি UOMO-এর AI অ্যাসিস্ট্যান্টের সাথে কথা বলছেন। যেকোনো সময় মানুষ এজেন্ট নিতে পারবেন।",
    placeholder: "English, বাংলা বা Banglish-এ লিখুন…",
    starters: [
      "গিফট খুঁজতে সাহায্য করুন",
      "আমার অর্ডার কোথায়?",
      "রিটার্ন বা রিফান্ড সাহায্য",
      "কম দামে জুতা দেখাও",
    ],
    send: "AI অ্যাসিস্ট্যান্টকে মেসেজ পাঠান",
    close: "AI অ্যাসিস্ট্যান্ট বন্ধ করুন",
    newChat: "নতুন চ্যাট",
    typing: "ভাবছি…",
    humanBadge: "UOMO টিম (মানুষ)",
    automated: "স্বয়ংক্রিয় ফলো-আপ",
    waitingHuman: "একজন মানুষ এজেন্টকে অনুরোধ করা হয়েছে। আপনি এখানে লিখতে থাকতে পারেন।",
    humanJoined: "UOMO টিমের একজন সদস্য চ্যাটে যোগ দিয়েছেন।",
    paused: "AI উত্তর সাময়িক বন্ধ — টিমের একজন উত্তর দেবেন।",
    rateAsk: "এই চ্যাট কি সহায়ক ছিল?",
    rated: "মতামতের জন্য ধন্যবাদ!",
    escalate: "মানুষ সাপোর্ট টিকিট খুলুন",
    privacy: "আমার AI ডেটা",
    stockOut: "স্টক শেষ",
    inStock: "টি স্টকে",
    off: "ছাড়",
    usd: "USD",
    source: "সূত্র",
    viewBag: "ব্যাগ দেখুন",
  },
};

export function ProductMiniCard({ prod, copy, onOpen }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(prod.productId)}
      data-testid="ai-product-card"
      className="w-full text-left flex items-center gap-3 bg-white border border-gray-200 hover:border-gray-900 rounded-xl p-2.5 cursor-pointer"
    >
      {prod.thumbnail && (
        <img
          src={prod.thumbnail}
          alt={prod.title}
          width={52}
          height={52}
          loading="lazy"
          className="w-[52px] h-[52px] rounded object-contain bg-gray-50 shrink-0"
        />
      )}
      <span className="min-w-0 flex-1">
        <span className="block font-bold text-gray-900 text-sm truncate">{prod.title}</span>
        <span className="block text-[13px] text-gray-600">
          <strong>${Number(prod.effectivePrice).toFixed(2)} {copy.usd}</strong>
          {prod.isDiscountActive && (
            <span className="ml-1.5 text-red-600 font-bold">
              (-{prod.activeDiscountPercentage}% {copy.off})
            </span>
          )}{" "}
          • {prod.inStock ? `${prod.stock} ${copy.inStock}` : copy.stockOut}
        </span>
      </span>
    </button>
  );
}

export function MessageBubble({ m, copy, onOpenProduct, onEscalate, ticketFormOpen, onCite, isLastAssistant = true }) {
  if (m.role === "system") {
    const ok = m.tone === "ok";
    return (
      <div
        role="status"
        data-testid={ok ? "ai-action-confirmed" : "ai-action-warning"}
        className={`text-[13px] rounded-lg px-3 py-2 border flex flex-wrap items-center gap-2 ${
          ok ? "text-emerald-900 bg-emerald-50 border-emerald-200" : "text-amber-900 bg-amber-50 border-amber-200"
        }`}
      >
        <span>
          {ok ? "✓ " : ""}
          {m.text}
        </span>
        {m.action === "VIEW_BAG" && (
          <button
            type="button"
            onClick={() => requestOpenCartDrawer({ title: "", quantity: 0 })}
            data-testid="ai-view-bag-btn"
            className="font-bold underline cursor-pointer"
          >
            {copy.viewBag}
          </button>
        )}
      </div>
    );
  }
  const isUser = m.role === "user";
  const isStaff = m.role === "staff";
  return (
    <div className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}>
      {isStaff && (
        <span className="mb-1 inline-flex items-center gap-1 text-xs font-bold text-emerald-800">
          <UserRound size={12} /> {copy.humanBadge}
        </span>
      )}
      {m.automated && (
        <span className="mb-1 text-xs font-bold text-indigo-800">{copy.automated}</span>
      )}
      {m.notice && (
        <p
          role="note"
          data-testid="ai-fallback-notice"
          className="mb-1.5 max-w-[92%] text-[13px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5"
        >
          {m.notice}
        </p>
      )}
      {m.text && (
        <div
          className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 whitespace-pre-line leading-relaxed text-sm ${
            isUser
              ? "bg-gray-900 text-white"
              : isStaff
                ? "bg-emerald-50 border border-emerald-200 text-gray-900"
                : "bg-white border border-gray-200 text-gray-800"
          }`}
        >
          {m.text}
        </div>
      )}

      {m.citations?.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {m.citations.map((c) => (
            <button
              key={c.docId}
              type="button"
              onClick={() => onCite(c.canonicalUrl || "/faq")}
              className="text-xs bg-indigo-50 text-indigo-800 border border-indigo-200 rounded px-2 py-0.5 cursor-pointer"
            >
              {copy.source}: {c.title}
            </button>
          ))}
        </div>
      )}

      {m.productCards?.length > 0 && (
        <div className="mt-2 w-full space-y-1.5">
          {m.productCards.map((prod) => (
            <ProductMiniCard key={prod.productId} prod={prod} copy={copy} onOpen={onOpenProduct} />
          ))}
        </div>
      )}

      {m.uiAction?.action === "OFFER_HUMAN_SUPPORT_TICKET" && !ticketFormOpen && isLastAssistant && (
        <button
          type="button"
          onClick={() => onEscalate(m.prefillSummary || "")}
          data-testid="ai-open-ticket-form-btn"
          className="mt-1.5 inline-flex items-center gap-1 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-[13px] px-3 py-1.5 rounded-lg cursor-pointer"
        >
          <LifeBuoy size={13} /> {copy.escalate}
        </button>
      )}
    </div>
  );
}

export function AssistantHeader({ copy, onClose, onNewChat, onPrivacy }) {
  return (
    <div className="bg-gray-900 text-white px-4 py-3 flex items-center justify-between">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-9 h-9 rounded-full bg-white/10 flex items-center justify-center shrink-0">
          <Bot size={18} className="text-amber-300" />
        </div>
        <div className="min-w-0">
          <p className="text-[15px] font-bold leading-tight truncate">{copy.title}</p>
          <p className="text-xs text-gray-300 flex items-center gap-1">
            <ShieldCheck size={12} className="text-emerald-400 shrink-0" />
            <span className="truncate">{copy.sub}</span>
          </p>
        </div>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={onPrivacy}
          data-testid="ai-privacy-btn"
          className="text-xs px-2 py-1.5 rounded-lg text-gray-200 hover:bg-white/10 cursor-pointer"
        >
          {copy.privacy}
        </button>
        <button
          type="button"
          onClick={onNewChat}
          className="text-xs px-2 py-1.5 rounded-lg text-gray-200 hover:bg-white/10 cursor-pointer"
        >
          {copy.newChat}
        </button>
        <button
          type="button"
          aria-label={copy.close}
          onClick={onClose}
          className="p-2 rounded-lg text-gray-300 hover:bg-white/10 cursor-pointer"
        >
          <span aria-hidden="true" className="text-lg leading-none">×</span>
        </button>
      </div>
    </div>
  );
}
