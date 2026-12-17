import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import {
  BellRing,
  CheckCircle2,
  Copy,
  Download,
  PackagePlus,
  RefreshCw,
  Send,
} from "lucide-react";
import {
  dispatchNotificationOutboxOnServer,
  fetchAdminWaitlistDemandFromServer,
  updateVariantStockOnServer,
} from "../../services/api";

export default function AdminWaitlistDemandTab({ onCatalogMutated }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadDemand = async () => {
    setLoading(true);
    try {
      const res = await fetchAdminWaitlistDemandFromServer();
      setData(res);
    } catch (err) {
      toast.error(err?.response?.data?.error || "Failed to load waitlist demand.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDemand();
  }, []);

  const handleDispatchWorker = async () => {
    setBusy(true);
    try {
      const res = await dispatchNotificationOutboxOnServer({ maxJobs: 25 });
      toast.success(
        `Worker processed ${res.processed} job(s): ${res.sentCount} in-app, ${res.simulatedCount} test-recorded, ${res.disabledProviderCount} safe manual fallback.`
      );
      await loadDemand();
    } catch (err) {
      toast.error(err?.response?.data?.error || "Worker dispatch failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleQuickRestock = async (variantBucket) => {
    const addStock = Math.max(5, Number(variantBucket.requestedUnits || 5));
    setBusy(true);
    try {
      const res = await updateVariantStockOnServer({
        productId: variantBucket.productId,
        size: variantBucket.size || "",
        color: variantBucket.color || "",
        stock: addStock,
      });
      toast.success(
        `Restocked ${variantBucket.productTitle} (${[variantBucket.color, variantBucket.size]
          .filter(Boolean)
          .join(" / ") || "Standard"}) to ${addStock} units — queued ${
          res.restockNotifications?.queuedJobs || 0
        } alert(s)!`
      );
      await loadDemand();
      if (typeof onCatalogMutated === "function") onCatalogMutated();
    } catch (err) {
      toast.error(err?.response?.data?.error || "Variant restock failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleExportDemandCsv = () => {
    if (!data?.topRequestedVariants?.length) {
      toast.error("No waitlist demand records to export.");
      return;
    }
    const header = "productId,productTitle,size,color,waitingRequests,requestedUnits,currentLiveStock,estimatedDemandRevenueUsd";
    const rows = data.topRequestedVariants.map((v) =>
      [
        v.productId,
        `"${String(v.productTitle || "").replace(/"/g, '""')}"`,
        v.size,
        v.color,
        v.waitingRequests,
        v.requestedUnits,
        v.currentLiveStock,
        v.estimatedDemandRevenueUsd,
      ].join(",")
    );
    const blob = new Blob([[header, ...rows].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "ummo-waitlist-demand-summary.csv";
    a.click();
    URL.revokeObjectURL(url);
    toast.success("Exported aggregated waitlist demand CSV (PII-free)!");
  };

  const metrics = data?.metrics || {};

  return (
    <div className="space-y-6" data-testid="admin-waitlist-demand-tab">
      <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider bg-amber-50 text-amber-800 px-2.5 py-0.5 rounded-full">
              <BellRing size={12} /> Stock Recovery &amp; Notification Outbox
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-gray-900 mt-1">
              Variant Waitlist Demand &amp; Event Notifications
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              WhatsApp Cloud API:{" "}
              <strong>
                {metrics.whatsappLiveProviderEnabled
                  ? "Enabled"
                  : "Disabled (Safe On-Site / Test / Manual Copy Fallback Active — $0.00 spend)"}
              </strong>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadDemand}
              className="inline-flex items-center gap-1.5 border border-gray-300 text-gray-700 text-xs font-semibold px-3 py-2 rounded-xl hover:bg-gray-50 cursor-pointer"
            >
              <RefreshCw size={13} /> Refresh
            </button>
            <button
              type="button"
              onClick={handleExportDemandCsv}
              className="inline-flex items-center gap-1.5 border border-gray-300 text-gray-800 text-xs font-semibold px-3 py-2 rounded-xl hover:bg-gray-50 cursor-pointer"
            >
              <Download size={13} /> Export Demand CSV
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleDispatchWorker}
              data-testid="admin-dispatch-outbox-btn"
              className="inline-flex items-center gap-1.5 bg-gray-900 hover:bg-gray-800 disabled:opacity-50 text-white text-xs font-semibold px-4 py-2 rounded-xl cursor-pointer"
            >
              <Send size={13} /> Dispatch Outbox Worker
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200">
            <p className="text-xl font-black text-amber-900">
              {metrics.activeWaitingRequests || 0}
            </p>
            <p className="text-xs text-amber-800">Active Waitlist Requests</p>
          </div>
          <div className="p-3.5 rounded-xl bg-indigo-50 border border-indigo-200">
            <p className="text-xl font-black text-indigo-900">
              {metrics.totalRequestedUnits || 0}
            </p>
            <p className="text-xs text-indigo-800">Requested Variant Units</p>
          </div>
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200">
            <p className="text-xl font-black text-emerald-900">
              {metrics.notifiedCount || 0}
            </p>
            <p className="text-xs text-emerald-800">Alerts Dispatched</p>
          </div>
          <div className="p-3.5 rounded-xl bg-gray-50 border border-gray-200">
            <p className="text-xl font-black text-gray-900">
              {metrics.outboxPending || 0}
            </p>
            <p className="text-xs text-gray-600">Pending Outbox Jobs</p>
          </div>
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-6 shadow-xs">
        <h3 className="text-sm font-bold text-gray-900 mb-3">
          Top Requested Out-of-Stock Variants (Fulfillment Opportunities)
        </h3>
        {loading ? (
          <p className="text-xs text-gray-500">Loading demand analytics...</p>
        ) : !data?.topRequestedVariants?.length ? (
          <p className="text-xs text-gray-500">
            No variant waitlist requests submitted yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 text-gray-600 uppercase text-[10px]">
                <tr>
                  <th className="p-2.5">Product</th>
                  <th className="p-2.5">Variant</th>
                  <th className="p-2.5">Waiting / Units</th>
                  <th className="p-2.5">Live Stock</th>
                  <th className="p-2.5">Est. Value</th>
                  <th className="p-2.5">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {data.topRequestedVariants.map((v) => (
                  <tr key={`${v.productId}-${v.variantKey}`}>
                    <td className="p-2.5 font-semibold text-gray-900">
                      {v.productTitle} (#{v.productId})
                    </td>
                    <td className="p-2.5">
                      {[v.color, v.size].filter(Boolean).join(" / ") || "Standard"}
                    </td>
                    <td className="p-2.5">
                      {v.waitingRequests} req • <strong>{v.requestedUnits} units</strong>
                    </td>
                    <td className="p-2.5">{v.currentLiveStock}</td>
                    <td className="p-2.5 font-semibold">
                      ${Number(v.estimatedDemandRevenueUsd || 0).toFixed(2)}
                    </td>
                    <td className="p-2.5">
                      {v.currentLiveStock <= 0 ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleQuickRestock(v)}
                          className="inline-flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 rounded-lg font-semibold cursor-pointer"
                        >
                          <PackagePlus size={12} /> Restock &amp; Queue Alerts
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                          <CheckCircle2 size={12} /> Sellable
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-6 shadow-xs">
        <h3 className="text-sm font-bold text-gray-900 mb-3">
          Transactional Notification Outbox &amp; Manual Fallback Copy
        </h3>
        {!data?.recentOutboxJobs?.length ? (
          <p className="text-xs text-gray-500">Outbox queue is empty.</p>
        ) : (
          <div className="space-y-2.5 max-h-80 overflow-y-auto">
            {data.recentOutboxJobs.slice(0, 20).map((job) => (
              <div
                key={job.jobId}
                className="border border-gray-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-bold text-gray-900">
                    {job.channel} • {job.templateId} •{" "}
                    <span className="font-mono text-gray-600">{job.contactMasked}</span>
                  </p>
                  <p className="text-gray-500 mt-0.5">
                    Status: <strong className="text-indigo-700">{job.status}</strong> • Attempts:{" "}
                    {job.attemptCount}
                    {job.lastError ? ` • Note: ${job.lastError}` : ""}
                  </p>
                </div>
                {job.manualFallbackText && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(job.manualFallbackText);
                      toast.success("Copied approved notification message for manual send!");
                    }}
                    className="inline-flex items-center gap-1 border border-gray-300 bg-gray-50 hover:bg-gray-100 text-gray-800 px-3 py-1.5 rounded-lg font-semibold shrink-0 cursor-pointer"
                  >
                    <Copy size={12} /> Copy Manual Message
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
