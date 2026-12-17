import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import {
  BarChart3,
  LifeBuoy,
  RefreshCw,
  Send,
  ShieldCheck,
  TrendingUp,
} from "lucide-react";
import {
  fetchAdminAnalyticsAndFinOps,
  fetchSupportTicketsFromServer,
  updateSupportTicketOnServer,
} from "../../services/api";

export default function AdminAnalyticsFinOpsTab() {
  const [report, setReport] = useState(null);
  const [tickets, setTickets] = useState([]);
  const [replyTextByTicket, setReplyTextByTicket] = useState({});
  const [busy, setBusy] = useState(false);

  const loadAll = async () => {
    try {
      const [rep, tks] = await Promise.all([
        fetchAdminAnalyticsAndFinOps(),
        fetchSupportTicketsFromServer(),
      ]);
      setReport(rep);
      setTickets(tks);
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not load analytics & CRM.");
    }
  };

  useEffect(() => {
    loadAll();
  }, []);

  const handleReplyTicket = async (ticketId, nextStatus = "IN_PROGRESS") => {
    const reply = (replyTextByTicket[ticketId] || "").trim();
    setBusy(true);
    try {
      await updateSupportTicketOnServer({
        ticketId,
        replyMessage: reply,
        status: nextStatus,
      });
      setReplyTextByTicket((prev) => ({ ...prev, [ticketId]: "" }));
      toast.success(`Updated Ticket ${ticketId} -> ${nextStatus}`);
      await loadAll();
    } catch (err) {
      toast.error(err?.response?.data?.error || "Ticket update failed.");
    } finally {
      setBusy(false);
    }
  };

  const fin = report?.financialMetrics || {};
  const fun = report?.funnelAndRetention || {};
  const ops = report?.operationsAndFinOps || {};

  return (
    <div className="space-y-6" data-testid="admin-analytics-finops-tab">
      <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider bg-emerald-50 text-emerald-800 px-2.5 py-0.5 rounded-full">
              <BarChart3 size={12} /> Reconciled Analytics, CRM &amp; FinOps (V3)
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-gray-900 mt-1">
              Authoritative Revenue, Funnel, Support CRM &amp; Cost Governance
            </h2>
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 border border-gray-300 text-gray-700 text-xs font-semibold px-3.5 py-2 rounded-xl hover:bg-gray-50 cursor-pointer self-start"
          >
            <RefreshCw size={13} /> Refresh Metrics
          </button>
        </div>

        <div className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl bg-gray-900 text-white">
            <p className="text-xl font-black">
              ${Number(fin.netActiveRevenueUsd || 0).toFixed(2)}
            </p>
            <p className="text-[11px] text-gray-300">
              Net Active Order Revenue (USD)
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
            <p className="text-xl font-black text-emerald-900">
              ${Number(fin.verifiedPaidRevenueUsd || 0).toFixed(2)}
            </p>
            <p className="text-[11px] text-emerald-800">
              Verified Paid Revenue (USD)
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200">
            <p className="text-xl font-black text-indigo-900">
              ${Number(fin.averageOrderValueUsd || 0).toFixed(2)}
            </p>
            <p className="text-[11px] text-indigo-800">
              Average Order Value (AOV)
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200">
            <p className="text-xl font-black text-amber-900">
              {fun.repeatRetentionRatePct || 0}%
            </p>
            <p className="text-[11px] text-amber-800">
              Repeat Customer Retention ({fun.repeatCustomers || 0}/
              {fun.distinctOrderingCustomers || 0})
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div className="p-4 rounded-xl border border-gray-200 bg-gray-50/70 space-y-1.5">
            <h3 className="font-bold text-gray-900 flex items-center gap-1.5">
              <TrendingUp size={14} /> First-Party Conversion Funnel (Bot-Filtered, PII-Free)
            </h3>
            <p>
              Product Views: <strong>{fun.productViews || 0}</strong> → Add to Cart:{" "}
              <strong>{fun.addToCartSignals || 0}</strong> ({fun.addToCartRatePct || 0}%) →
              Checkout Starts: <strong>{fun.checkoutStartSignals || 0}</strong> → Active Orders:{" "}
              <strong>{fun.completedActiveOrders || 0}</strong>
            </p>
            <p className="text-[11px] text-gray-500">
              Gross Margin Policy:{" "}
              {fin.grossMargin?.hasVerifiedCostData
                ? `$${fin.grossMargin.grossMarginUsd} USD verified`
                : fin.grossMargin?.note || "Withheld when costPrice is not recorded."}
            </p>
            {fun.topZeroResultQueries?.length > 0 && (
              <p className="text-[11px] text-amber-800 pt-1">
                Zero-Result Searches:{" "}
                {fun.topZeroResultQueries
                  .map((z) => `"${z.query}" (${z.count})`)
                  .join(", ")}
              </p>
            )}
          </div>

          <div className="p-4 rounded-xl border border-gray-200 bg-gray-50/70 space-y-1.5">
            <h3 className="font-bold text-gray-900 flex items-center gap-1.5">
              <ShieldCheck size={14} /> FinOps &amp; Infrastructure Tier Governance
            </h3>
            <p>
              External Paid AI Spend: <strong>${Number(ops.aiExternalSpendUsd || 0).toFixed(2)} USD</strong>{" "}
              (Cap: ${Number(ops.aiMonthlyBudgetCapUsd || 5).toFixed(2)}/mo)
            </p>
            <p>
              WhatsApp Cloud API:{" "}
              <strong>{ops.whatsappLiveEnabled ? "Live" : "Disabled ($0.00 spend)"}</strong> •
              Outbox Pending: <strong>{ops.notificationQueuePending || 0}</strong> • Dead Letters:{" "}
              <strong>{ops.notificationDeadLetters || 0}</strong>
            </p>
            <p className="text-[11px] text-gray-500">
              {ops.tierGovernance?.mongodbAtlas}
            </p>
          </div>
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-6 shadow-xs space-y-3">
        <h3 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
          <LifeBuoy size={15} /> Unified Customer Support &amp; RMA Tickets ({tickets.length})
        </h3>
        {tickets.length === 0 ? (
          <p className="text-xs text-gray-500">No support or RMA tickets submitted yet.</p>
        ) : (
          <div className="space-y-3">
            {tickets.slice(0, 20).map((t) => (
              <div
                key={t.ticketId}
                className="border border-gray-200 rounded-xl p-3.5 space-y-2 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-gray-900">{t.ticketId}</span> •{" "}
                    <span className="font-semibold">{t.subject}</span>
                    <span className="ml-2 px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-800">
                      {t.status}
                    </span>
                  </div>
                  <span className="text-[11px] text-gray-500">
                    {t.channelRef} • {t.contactEmail || t.userUid}
                  </span>
                </div>
                <p className="text-gray-700 bg-gray-50 p-2.5 rounded-lg">{t.summary}</p>
                {t.messages?.length > 1 && (
                  <div className="pl-3 border-l-2 border-indigo-200 space-y-1">
                    {t.messages.slice(1).map((m) => (
                      <p key={m.messageId} className="text-[11px] text-gray-600">
                        <strong>{m.senderName}:</strong> {m.body}
                      </p>
                    ))}
                  </div>
                )}
                <div className="flex flex-col sm:flex-row gap-2 pt-1">
                  <input
                    type="text"
                    placeholder="Write support reply..."
                    value={replyTextByTicket[t.ticketId] || ""}
                    onChange={(e) =>
                      setReplyTextByTicket((prev) => ({
                        ...prev,
                        [t.ticketId]: e.target.value,
                      }))
                    }
                    className="flex-1 border border-gray-300 rounded-lg px-3 py-1.5"
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleReplyTicket(t.ticketId, "IN_PROGRESS")}
                      className="inline-flex items-center gap-1 bg-gray-900 text-white px-3 py-1.5 rounded-lg font-semibold cursor-pointer"
                    >
                      <Send size={11} /> Reply
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleReplyTicket(t.ticketId, "RESOLVED")}
                      className="border border-emerald-300 bg-emerald-50 text-emerald-900 px-3 py-1.5 rounded-lg font-semibold cursor-pointer"
                    >
                      Mark Resolved
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
