import React, { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { RefreshCw } from "lucide-react";
import {
  actOnAiAgentConversation,
  fetchAiAgentConversation,
  fetchAiAgentConversations,
} from "../../../services/api";

const HANDOFF_FILTERS = ["", "AI_ACTIVE", "HUMAN_REQUESTED", "HUMAN_ACTIVE", "PAUSED"];

const inputCls =
  "border border-[#cfd9cf] bg-white px-3 py-2 text-sm text-[#131d18] focus:outline-none focus:border-[#153a2c]";

function Badge({ children, tone = "gray" }) {
  const tones = {
    gray: "bg-[#eef2ec] text-[#38453e]",
    green: "bg-emerald-100 text-emerald-900",
    amber: "bg-amber-100 text-amber-900",
    red: "bg-red-100 text-red-900",
    indigo: "bg-indigo-100 text-indigo-900",
  };
  return <span className={`inline-block text-xs font-bold px-2 py-0.5 rounded-full ${tones[tone]}`}>{children}</span>;
}

const handoffTone = (s) => (s === "HUMAN_ACTIVE" ? "green" : s === "HUMAN_REQUESTED" ? "red" : s === "PAUSED" ? "amber" : "gray");

// Tool summaries can be strings or small objects; never hand a raw object to React.
const fmtVal = (v) => (v !== null && typeof v === "object" ? JSON.stringify(v) : String(v ?? ""));

function ConversationDetail({ id, canAct, onChanged }) {
  const [conv, setConv] = useState(null);
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetchAiAgentConversation(id);
      setConv(res.conversation);
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not load conversation.");
    }
  }, [id]);

  useEffect(() => {
    setConv(null);
    load();
  }, [load]);

  const act = async (action, body = {}) => {
    setBusy(true);
    try {
      await actOnAiAgentConversation(id, action, body);
      if (action === "reply") setReply("");
      toast.success(`Done: ${action.replace("-", " ")}`);
      await load();
      onChanged?.();
    } catch (err) {
      toast.error(err?.response?.data?.error || "Action failed.");
    } finally {
      setBusy(false);
    }
  };

  if (!conv) return <p className="text-sm text-[#525e57] p-4">Loading conversation…</p>;
  const status = conv.handoff;
  return (
    <div className="border border-[#dee5db] bg-white" data-testid="agent-conversation-detail">
      <div className="p-4 border-b border-[#eef2ec] flex flex-wrap items-center gap-2">
        <span className="font-bold text-sm">{conv.customer}</span>
        <Badge tone={handoffTone(status)}>{status}</Badge>
        <Badge>{conv.outcome}</Badge>
        {conv.csat?.rating && <Badge tone="indigo">Rated {conv.csat.rating}/5</Badge>}
        <span className="text-xs text-[#6b776f] ml-auto">{conv.conversationId} · est. ${Number(conv.costUsd || 0).toFixed(4)}</span>
      </div>

      {canAct && (
        <div className="p-3 border-b border-[#eef2ec] flex flex-wrap gap-2">
          {status !== "HUMAN_ACTIVE" && (
            <button type="button" disabled={busy} onClick={() => act("takeover")} className="text-sm font-semibold bg-[#153a2c] text-[#d8fb77] px-3 py-1.5 cursor-pointer">Take over</button>
          )}
          {status === "HUMAN_ACTIVE" && (
            <button type="button" disabled={busy} onClick={() => act("release")} className="text-sm font-semibold border border-[#153a2c] px-3 py-1.5 cursor-pointer">Hand back to AI</button>
          )}
          {status !== "PAUSED" ? (
            <button type="button" disabled={busy} onClick={() => act("pause")} className="text-sm font-semibold border border-[#cfd9cf] px-3 py-1.5 cursor-pointer">Pause AI here</button>
          ) : (
            <button type="button" disabled={busy} onClick={() => act("resume")} className="text-sm font-semibold border border-[#cfd9cf] px-3 py-1.5 cursor-pointer">Resume AI</button>
          )}
          <button type="button" disabled={busy} onClick={() => act("mark-resolved")} className="text-sm font-semibold border border-[#cfd9cf] px-3 py-1.5 cursor-pointer">Mark resolved</button>
        </div>
      )}

      <div className="p-4 space-y-4 max-h-[520px] overflow-y-auto">
        {(conv.transcript || []).map((t, i) => (
          <div key={`${t.at}-${i}`} className="space-y-1.5 text-sm">
            {t.customer && (
              <p><span className="font-bold text-[#153a2c]">Customer:</span> {t.customer}</p>
            )}
            <p>
              <span className="font-bold text-[#17211c]">{t.aiGenerated ? "AI" : "System"}:</span> {t.assistant}
            </p>
            <p className="text-xs text-[#6b776f] flex flex-wrap gap-x-3 gap-y-1">
              <span>{t.mode}</span>
              {t.model && <span>model {t.model}</span>}
              <span>{t.latencyMs} ms</span>
              {t.costUsd > 0 && <span>${Number(t.costUsd).toFixed(5)}</span>}
              {t.flags?.length > 0 && <span className="text-red-700 font-bold">flags: {t.flags.join(", ")}</span>}
            </p>
            {t.toolCalls?.length > 0 && (
              <ul className="text-xs bg-[#f6f8f5] border border-[#e3e9e1] p-2 space-y-0.5">
                {t.toolCalls.map((tc, j) => (
                  <li key={j}>
                    <strong>{tc.name}</strong> [{tc.risk}] {tc.ok ? "ok" : "FAILED"} · {fmtVal(tc.argsSummary)} → {fmtVal(tc.outcome)}
                  </li>
                ))}
              </ul>
            )}
            {t.clientResults?.length > 0 && (
              <p className="text-xs text-[#525e57]">
                Browser result: {t.clientResults.map((r) => `${r.type} ${r.ok ? "✓" : "✗"} ${r.detail}`).join(" · ")}
              </p>
            )}
          </div>
        ))}
        {(conv.staffMessages || []).map((m) => (
          <p key={m.messageId} className="text-sm bg-emerald-50 border border-emerald-200 p-2">
            <strong>{m.staffEmail}:</strong> {m.body}
          </p>
        ))}
      </div>

      {canAct && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (reply.trim()) act("reply", { message: reply });
          }}
          className="p-3 border-t border-[#eef2ec] flex gap-2"
        >
          <input
            className={`${inputCls} flex-1`}
            placeholder="Reply as the UOMO team (this takes over the chat)…"
            value={reply}
            maxLength={1200}
            onChange={(e) => setReply(e.target.value)}
            data-testid="agent-staff-reply-input"
          />
          <button type="submit" disabled={busy || !reply.trim()} className="bg-[#153a2c] text-[#d8fb77] font-bold px-4 text-sm disabled:opacity-50 cursor-pointer" data-testid="agent-staff-reply-send">
            Send
          </button>
        </form>
      )}
    </div>
  );
}

export default function AgentConversationsPanel({ canAct }) {
  const [items, setItems] = useState([]);
  const [handoff, setHandoff] = useState("");
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchAiAgentConversations({ handoff, q });
      setItems(res.conversations || []);
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not load conversations.");
    } finally {
      setLoading(false);
    }
  }, [handoff, q]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-3" data-testid="agent-conversations-panel">
      <div className="flex flex-wrap gap-2 items-center">
        <select className={inputCls} value={handoff} onChange={(e) => setHandoff(e.target.value)} aria-label="Handoff filter">
          {HANDOFF_FILTERS.map((f) => (
            <option key={f} value={f}>{f || "All handoff states"}</option>
          ))}
        </select>
        <input className={`${inputCls} flex-1 min-w-[180px]`} placeholder="Search last message…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button type="button" onClick={load} className="inline-flex items-center gap-1.5 text-sm font-semibold border border-[#d6dfd6] px-3 py-2 hover:border-[#153a2c] cursor-pointer">
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      <div className="grid lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4 items-start">
        <ul className="border border-[#dee5db] bg-white divide-y divide-[#eef2ec] max-h-[640px] overflow-y-auto">
          {items.length === 0 && <li className="p-4 text-sm text-[#525e57]">{loading ? "Loading…" : "No conversations match."}</li>}
          {items.map((c) => (
            <li key={c.conversationId}>
              <button
                type="button"
                onClick={() => setSelected(c.conversationId)}
                className={`w-full text-left p-3 cursor-pointer hover:bg-[#f6f8f5] ${selected === c.conversationId ? "bg-[#eef4ec]" : ""}`}
              >
                <span className="flex items-center gap-2 flex-wrap">
                  <strong className="text-sm">{c.customer}</strong>
                  <Badge tone={handoffTone(c.handoff)}>{c.handoff}</Badge>
                  {c.flags > 0 && <Badge tone="red">{c.flags} flag(s)</Badge>}
                </span>
                <span className="block text-sm text-[#38453e] mt-1 truncate">{c.lastCustomerMessage || "—"}</span>
                <span className="block text-xs text-[#6b776f] mt-0.5">
                  {c.channel} · {c.turns} turns · {c.outcome}{c.csat ? ` · ${c.csat}/5` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
        {selected ? (
          <ConversationDetail key={selected} id={selected} canAct={canAct} onChanged={load} />
        ) : (
          <p className="border border-dashed border-[#cfd9cf] p-6 text-sm text-[#525e57]">Select a conversation to see the full transcript, tool calls and browser results.</p>
        )}
      </div>
    </div>
  );
}
