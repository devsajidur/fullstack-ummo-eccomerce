import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import {
  Download,
  FileText,
  RefreshCw,
  Save,
  Search,
  Settings,
  Shield,
} from "lucide-react";
import {
  fetchAdminAuditLogsWithServer,
  fetchAdminReportsSummaryWithServer,
  saveStoreConfigPatch,
} from "../../services/api";
import { hasAdminPermissionClient } from "../../services/authSession";

export default function AdminAuditAndStoreSettingsTab({ authUser }) {
  const [report, setReport] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [auditSearch, setAuditSearch] = useState("");

  // Store & Shipping Settings (authoritative USD)
  const [freeShippingMinUsd, setFreeShippingMinUsd] = useState(100);
  const [standardShippingUsd, setStandardShippingUsd] = useState(10);
  const [supportEmail, setSupportEmail] = useState("care@ummo.atelier");
  const [returnWindowDays, setReturnWindowDays] = useState(30);
  const [savingSettings, setSavingSettings] = useState(false);

  const canViewReports = hasAdminPermissionClient("reports.view", authUser);
  const canExportReports = hasAdminPermissionClient("reports.export", authUser);
  const canEditShippingRules = hasAdminPermissionClient(
    "shipping.approve",
    authUser
  );

  const loadData = async () => {
    if (!canViewReports) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [repData, audData] = await Promise.all([
        fetchAdminReportsSummaryWithServer("json"),
        fetchAdminAuditLogsWithServer(),
      ]);
      setReport(repData || null);
      setAuditLogs(
        Array.isArray(audData?.auditLogs) ? audData.auditLogs : []
      );
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not load audit & reports.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    try {
      const saved = localStorage.getItem("ummo_admin_cart_rules");
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.freeShippingThreshold !== undefined) {
          setFreeShippingMinUsd(Number(parsed.freeShippingThreshold));
        }
        if (parsed.standardShippingFee !== undefined) {
          setStandardShippingUsd(Number(parsed.standardShippingFee));
        }
        if (parsed.supportEmail) setSupportEmail(parsed.supportEmail);
        if (parsed.returnWindowDays) {
          setReturnWindowDays(Number(parsed.returnWindowDays));
        }
      }
    } catch {
      // ignore
    }
    loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canViewReports]);

  const handleExportCsv = async () => {
    try {
      const csvText = await fetchAdminReportsSummaryWithServer("csv");
      const blob = new Blob([String(csvText || "")], {
        type: "text/csv;charset=utf-8;",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ummo-v4-orders-report-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Exported Business Order Report CSV!");
    } catch (err) {
      toast.error(err?.response?.data?.error || "CSV export denied or failed.");
    }
  };

  const handleSaveStoreSettings = async (e) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const cartRules = {
        currency: "USD",
        freeShippingThreshold: Math.max(0, Number(freeShippingMinUsd) || 100),
        standardShippingFee: Math.max(0, Number(standardShippingUsd) || 10),
        supportEmail: supportEmail.trim() || "care@ummo.atelier",
        returnWindowDays: Math.max(1, Number(returnWindowDays) || 30),
        updatedAt: new Date().toISOString(),
      };
      try {
        localStorage.setItem("ummo_admin_cart_rules", JSON.stringify(cartRules));
      } catch {
        // ignore
      }
      await saveStoreConfigPatch({ cartRules });
      toast.success("Store & delivery settings saved to MongoDB!");
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not save store settings.");
    } finally {
      setSavingSettings(false);
    }
  };

  const filteredAudits = auditLogs.filter((entry) => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return true;
    return `${entry.action || ""} ${entry.actorEmail || ""} ${entry.summary || ""} ${entry.targetType || ""}`
      .toLowerCase()
      .includes(q);
  });

  return (
    <div
      className="space-y-6 text-xs"
      data-testid="admin-audit-store-settings-tab"
    >
      {/* Reconciled Business Reports & CSV Export */}
      <div className="bg-white border border-[#E5E2DA] p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECEAE3] pb-3">
          <div>
            <h3 className="text-sm font-extrabold text-[#121316] flex items-center gap-2">
              <FileText size={16} className="text-[#142A22]" />
              Reconciled Business Reports (Authoritative USD)
            </h3>
            <p className="text-[11px] text-[#64635E]">
              Live sales, settled payments, and refund accounting directly from
              MongoDB.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadData}
              className="inline-flex items-center gap-1 min-h-[38px] px-3 border border-[#D8D5CC] font-bold cursor-pointer"
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              Refresh
            </button>
            {canExportReports && (
              <button
                type="button"
                onClick={handleExportCsv}
                data-testid="export-business-report-csv-btn"
                className="inline-flex items-center gap-1.5 min-h-[38px] px-4 bg-[#142A22] text-white font-bold cursor-pointer"
              >
                <Download size={13} /> Export CSV
              </button>
            )}
          </div>
        </div>

        {report?.kpis && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="border border-[#E5E2DA] bg-[#FAF9F7] p-3.5">
              <span className="hybrid-mono text-[10px] font-bold uppercase text-[#64635E]">
                Settled Revenue (USD)
              </span>
              <div className="hybrid-mono text-lg font-extrabold text-[#142A22] mt-1">
                ${Number(report.kpis.settledRevenueUsd || 0).toFixed(2)}
              </div>
            </div>
            <div className="border border-[#E5E2DA] bg-[#FAF9F7] p-3.5">
              <span className="hybrid-mono text-[10px] font-bold uppercase text-[#64635E]">
                Gross Order Value
              </span>
              <div className="hybrid-mono text-lg font-extrabold text-[#121316] mt-1">
                ${Number(report.kpis.grossOrderValueUsd || 0).toFixed(2)}
              </div>
            </div>
            <div className="border border-[#E5E2DA] bg-[#FAF9F7] p-3.5">
              <span className="hybrid-mono text-[10px] font-bold uppercase text-[#64635E]">
                Total Refunded
              </span>
              <div className="hybrid-mono text-lg font-extrabold text-purple-800 mt-1">
                ${Number(report.kpis.totalRefundedUsd || 0).toFixed(2)}
              </div>
            </div>
            <div className="border border-[#E5E2DA] bg-[#FAF9F7] p-3.5">
              <span className="hybrid-mono text-[10px] font-bold uppercase text-[#64635E]">
                Open Returns / Paid Orders
              </span>
              <div className="hybrid-mono text-lg font-extrabold text-[#121316] mt-1">
                {report.kpis.openReturnsCount} / {report.kpis.paidOrdersCount}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Store & Delivery Governance Settings */}
      <form
        onSubmit={handleSaveStoreSettings}
        className="bg-white border border-[#E5E2DA] p-4 sm:p-6 space-y-4"
      >
        <div className="border-b border-[#ECEAE3] pb-3">
          <h3 className="text-sm font-extrabold text-[#121316] flex items-center gap-2">
            <Settings size={16} className="text-[#142A22]" />
            Store Currency, Shipping &amp; Policy Settings
          </h3>
          <p className="text-[11px] text-[#64635E]">
            Store currency is locked to authoritative <strong>USD ($)</strong>{" "}
            per payment integrity policy. Requires <code>shipping.approve</code>{" "}
            to modify thresholds.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block font-bold text-[#4A4945] mb-1">
              Free Shipping Threshold ($ USD)
            </label>
            <input
              type="number"
              min="0"
              step="1"
              disabled={!canEditShippingRules}
              value={freeShippingMinUsd}
              onChange={(e) => setFreeShippingMinUsd(e.target.value)}
              className="w-full min-h-[42px] border border-[#D8D5CC] px-3 font-bold"
            />
          </div>
          <div>
            <label className="block font-bold text-[#4A4945] mb-1">
              Standard Shipping Fee ($ USD)
            </label>
            <input
              type="number"
              min="0"
              step="0.5"
              disabled={!canEditShippingRules}
              value={standardShippingUsd}
              onChange={(e) => setStandardShippingUsd(e.target.value)}
              className="w-full min-h-[42px] border border-[#D8D5CC] px-3 font-bold"
            />
          </div>
          <div>
            <label className="block font-bold text-[#4A4945] mb-1">
              Return Window (Days)
            </label>
            <input
              type="number"
              min="1"
              max="90"
              disabled={!canEditShippingRules}
              value={returnWindowDays}
              onChange={(e) => setReturnWindowDays(e.target.value)}
              className="w-full min-h-[42px] border border-[#D8D5CC] px-3 font-bold"
            />
          </div>
          <div>
            <label className="block font-bold text-[#4A4945] mb-1">
              Clientèle Support Email
            </label>
            <input
              type="email"
              disabled={!canEditShippingRules}
              value={supportEmail}
              onChange={(e) => setSupportEmail(e.target.value)}
              className="w-full min-h-[42px] border border-[#D8D5CC] px-3"
            />
          </div>
        </div>

        {canEditShippingRules && (
          <button
            type="submit"
            disabled={savingSettings}
            className="inline-flex items-center gap-2 min-h-[44px] px-6 bg-[#142A22] hover:bg-[#0D0E11] text-white font-extrabold uppercase tracking-wider cursor-pointer"
          >
            <Save size={14} />
            {savingSettings ? "Saving..." : "Save Store Settings"}
          </button>
        )}
      </form>

      {/* Immutable Operational Audit Logs */}
      <div className="bg-white border border-[#E5E2DA] p-4 sm:p-6 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-[#121316] flex items-center gap-2">
            <Shield size={16} className="text-[#142A22]" />
            Immutable System Audit Logs ({filteredAudits.length})
          </h3>
          <div className="relative w-full sm:w-64">
            <Search
              size={13}
              className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400"
            />
            <input
              type="search"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Filter audit actions or emails..."
              className="w-full min-h-[38px] pl-8 pr-3 border border-[#D8D5CC]"
            />
          </div>
        </div>

        <div className="max-h-96 overflow-y-auto divide-y divide-[#ECEAE3]">
          {filteredAudits.map((log) => (
            <div
              key={log.auditId}
              className="py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="hybrid-mono font-bold text-[#142A22]">
                    {log.action}
                  </span>
                  <span className="hybrid-mono text-[10px] px-1.5 py-0.5 bg-[#FAF9F7] border border-[#E5E2DA]">
                    {log.actorEmail} ({log.actorRole})
                  </span>
                </div>
                <p className="text-[#121316] mt-0.5">{log.summary}</p>
              </div>
              <span className="hybrid-mono text-[10px] text-[#64635E] shrink-0">
                {log.occurredAt
                  ? new Date(log.occurredAt).toLocaleString()
                  : ""}
              </span>
            </div>
          ))}
          {filteredAudits.length === 0 && (
            <p className="text-[#64635E] py-4">
              No audit log entries match the current filter.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
