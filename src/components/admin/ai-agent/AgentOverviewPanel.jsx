import React, { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { RefreshCw } from "lucide-react";
import { fetchAiAgentOverview } from "../../../services/api";

const GATE_TEXT = {
  PAID_AI_DISABLED_BY_DEFAULT: "Paid AI is OFF (default). Enable it in AI Providers & API Keys when you are ready — the customer assistant is using the limited keyword lookup until then.",
  EMERGENCY_DISABLED: "Emergency AI disable is ON. Customers get the limited keyword lookup only.",
  PROVIDER_NOT_ENABLED_OR_NO_ACTIVE_KEY: "The AI provider is not enabled or has no active key.",
  MASTER_KEY_NOT_CONFIGURED: "INTEGRATIONS_MASTER_KEY is not configured on the server, so API keys cannot be decrypted.",
  CREDENTIAL_DECRYPT_FAILED: "Saved API key cannot be decrypted with the current INTEGRATIONS_MASTER_KEY (master key was changed after saving v1). Go to 'AI Providers & API Keys' and paste & save your OpenAI API key once to re-encrypt it with the active master key.",
  ACTIVE_CREDENTIAL_MISSING_OR_REVOKED: "The active API key is missing or revoked.",
  BUDGET_SAFETY_CAP_REACHED: "The daily/monthly spend safety cap was reached. AI is paused until it resets or you raise it.",
  DB_UNAVAILABLE_FOR_VAULT: "The database is unavailable — AI is paused (no writes are made without storage).",
};

const CHANNEL_TEXT = {
  NOT_CONNECTED: "Not connected",
  CREDENTIALS_PRESENT_UNVERIFIED: "Credentials present — NOT verified with the provider",
  NOT_IMPLEMENTED: "Not implemented",
};

function Stat({ label, value, hint }) {
  return (
    <div className="border border-[#dee5db] bg-white p-3.5">
      <p className="text-[13px] text-[#525e57]">{label}</p>
      <p className="text-xl font-bold text-[#131d18] mt-0.5">{value ?? "—"}</p>
      {hint && <p className="text-xs text-[#6b776f] mt-0.5">{hint}</p>}
    </div>
  );
}

export default function AgentOverviewPanel() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await fetchAiAgentOverview());
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not load AI agent overview.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const m = data?.metrics;
  const rt = data?.runtime;
  return (
    <div className="space-y-4" data-testid="agent-overview-panel">
      <div className="flex items-center justify-between">
        <h3 className="text-base font-bold text-[#131d18]">Agent status & quality</h3>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-1.5 text-sm font-semibold border border-[#d6dfd6] px-3 py-1.5 rounded-full hover:border-[#153a2c] cursor-pointer"
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {rt && (
        <div
          role="status"
          data-testid="agent-runtime-banner"
          className={`border p-4 text-sm ${rt.liveAiActive ? "bg-emerald-50 border-emerald-300 text-emerald-950" : "bg-amber-50 border-amber-300 text-amber-950"}`}
        >
          <p className="font-bold">
            {rt.liveAiActive ? "Live AI is ACTIVE for customers." : "Live AI is NOT active."}
          </p>
          {!rt.liveAiActive && <p className="mt-1">{GATE_TEXT[rt.gateReason] || rt.gateReason}</p>}
          <p className="mt-1 text-[13px]">
            Implemented providers: {(rt.implementedProviders || []).map((p) => `${p.providerId} (${p.apiStyle}${p.supportsToolCalling ? ", tool calling" : ""})`).join(", ") || "none"}.
            {" "}Today: {rt.usage?.today?.successfulRequests ?? 0} AI requests · est. ${Number(rt.usage?.today?.estimatedCostUsd || 0).toFixed(4)} · this month est. ${Number(rt.usage?.month?.estimatedCostUsd || 0).toFixed(4)}.
          </p>
        </div>
      )}

      {m && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Stat label="Conversations" value={m.conversations} />
            <Stat label="AI replies" value={m.aiTurns} hint={`${m.fallbackTurns} limited-lookup replies`} />
            <Stat label="Escalation rate" value={`${m.escalationRatePct}%`} hint={`${m.humanActiveConversations} with a human now`} />
            <Stat label="Avg cost / conversation" value={`$${m.avgCostPerConversationUsd}`} hint={`Total est. $${m.totalCostUsd}`} />
            <Stat label="Tool calls" value={m.toolCalls} hint={`${m.toolFailureRatePct}% failed`} />
            <Stat label="Avg AI latency" value={m.avgAiLatencyMs ? `${m.avgAiLatencyMs} ms` : "—"} />
            <Stat label="Avg reply length" value={m.avgReplySentences ? `${m.avgReplySentences} sentences` : "—"} hint={`${m.longReplies} long replies`} />
            <Stat
              label="Customer rating"
              value={m.customerSatisfaction.average ? `${m.customerSatisfaction.average} / 5` : "—"}
              hint={`${m.customerSatisfaction.responses} ratings`}
            />
            <Stat label="Assisted cart adds" value={m.assistedCartAdds} hint="Proposed by the agent" />
            <Stat label="Returns (RMA) created" value={m.rmaRequestsCreated} />
            <Stat label="Support tickets" value={m.ticketsCreated} />
            <Stat label="Feedback captured" value={m.feedbackRecorded} />
            <Stat label="Unsupported price flags" value={m.unsupportedPriceFlags} hint="Replies caught quoting an ungrounded price" />
            <Stat label="Unverified action claims" value={m.unsupportedActionFlags} hint="Claimed an action without a tool result" />
          </div>

          <div className="border border-[#dee5db] bg-white p-4">
            <h4 className="text-sm font-bold text-[#131d18] mb-2">Conversation outcomes</h4>
            {Object.keys(m.outcomes || {}).length === 0 ? (
              <p className="text-sm text-[#525e57]">No conversations yet.</p>
            ) : (
              <ul className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-sm">
                {Object.entries(m.outcomes).map(([k, v]) => (
                  <li key={k} className="flex justify-between border-b border-[#eef2ec] py-1">
                    <span>{k.replace(/_/g, " ")}</span>
                    <strong>{v}</strong>
                  </li>
                ))}
              </ul>
            )}
            <ul className="mt-3 text-[13px] text-[#525e57] list-disc pl-5 space-y-0.5">
              {(m.notes || []).map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </div>
        </>
      )}

      {data?.channels && (
        <div className="border border-[#dee5db] bg-white p-4" data-testid="agent-channels">
          <h4 className="text-sm font-bold text-[#131d18] mb-2">Omnichannel status (honest)</h4>
          <ul className="space-y-1.5 text-sm">
            {data.channels.map((c) => (
              <li key={c.channel} className="flex flex-wrap items-center justify-between gap-2 border-b border-[#eef2ec] pb-1.5">
                <span className="font-semibold">{c.channel}</span>
                <span className="text-[#525e57]">
                  {CHANNEL_TEXT[c.status] || c.status}
                  {c.missingEnv?.length > 0 && ` · missing: ${c.missingEnv.join(", ")}`}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[13px] text-[#525e57]">
            No channel is marked "connected" until a real end-to-end test with Meta succeeds. The website chat is the only live channel.
          </p>
        </div>
      )}
    </div>
  );
}
