import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Play,
  RotateCcw,
  Upload,
  XCircle,
} from "lucide-react";
import {
  cancelBulkImportJobOnServer,
  executeBulkImportChunkOnServer,
  exportBulkCatalogCsv,
  fetchBulkImportJobs,
  fetchBulkImportTemplate,
  previewBulkImportPayload,
  rollbackBulkImportJobOnServer,
} from "../../services/api";

export default function AdminBulkImportTab({ onCatalogMutated }) {
  const [csvText, setCsvText] = useState("");
  const [updatePolicy, setUpdatePolicy] = useState("PRESERVE_NON_EMPTY");
  const [chunkSize, setChunkSize] = useState(50);
  const [busy, setBusy] = useState(false);
  const [previewJob, setPreviewJob] = useState(null);
  const [execProgress, setExecProgress] = useState(null);
  const [historyJobs, setHistoryJobs] = useState([]);

  const loadHistory = async () => {
    try {
      const list = await fetchBulkImportJobs();
      setHistoryJobs(list);
    } catch {
      // ignore initial history error
    }
  };

  useEffect(() => {
    loadHistory();
  }, []);

  const downloadTextFile = (filename, content) => {
    const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadTemplate = async () => {
    try {
      const res = await fetchBulkImportTemplate();
      if (res?.csvTemplate) {
        setCsvText((prev) => prev || res.csvTemplate);
        downloadTextFile("ummo-bulk-catalog-v3-template.csv", res.csvTemplate);
        toast.success("Downloaded V3 Bulk Import CSV template!");
      }
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not download template.");
    }
  };

  const handleExportCatalog = async () => {
    try {
      const res = await exportBulkCatalogCsv();
      if (res?.csv) {
        downloadTextFile("ummo-live-catalog-export-v3.csv", res.csv);
        toast.success("Exported live catalog & variants CSV!");
      }
    } catch (err) {
      toast.error(err?.response?.data?.error || "Catalog export failed.");
    }
  };

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error("CSV file exceeds 2MB safety limit.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setCsvText(String(reader.result || ""));
      setPreviewJob(null);
      setExecProgress(null);
      toast.success(`Loaded "${file.name}" (${Math.round(file.size / 1024)} KB)`);
    };
    reader.readAsText(file, "utf-8");
  };

  const handlePreview = async () => {
    if (!csvText.trim()) {
      toast.error("Please upload or paste CSV rows first.");
      return;
    }
    setBusy(true);
    setExecProgress(null);
    try {
      const res = await previewBulkImportPayload({
        csvText,
        updatePolicy,
      });
      setPreviewJob(res.job);
      loadHistory();
      toast.success(
        `Preview staged: ${res.job.validRowCount} valid row(s), ${res.job.errorRowCount} error(s).`
      );
    } catch (err) {
      toast.error(err?.response?.data?.error || "Validation failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleExecuteChunks = async (jobId) => {
    if (!jobId) return;
    setBusy(true);
    try {
      let remaining = 1;
      let latest = null;
      while (remaining > 0) {
        latest = await executeBulkImportChunkOnServer({
          importJobId: jobId,
          chunkSize: Number(chunkSize || 50),
        });
        setExecProgress(latest);
        remaining = Number(latest.remaining || 0);
        if (latest.jobStatus === "CANCELED" || latest.jobStatus === "FAILED") {
          break;
        }
      }
      toast.success(`Import batch ${jobId} committed (${latest?.jobStatus})!`);
      setPreviewJob((prev) =>
        prev && prev.importJobId === jobId ? { ...prev, status: latest?.jobStatus } : prev
      );
      await loadHistory();
      if (typeof onCatalogMutated === "function") {
        onCatalogMutated();
      }
    } catch (err) {
      toast.error(err?.response?.data?.error || "Chunk execution failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleCancelJob = async (jobId) => {
    setBusy(true);
    try {
      await cancelBulkImportJobOnServer(jobId);
      toast.success(`Canceled job ${jobId}`);
      await loadHistory();
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not cancel job.");
    } finally {
      setBusy(false);
    }
  };

  const handleRollbackJob = async (jobId) => {
    setBusy(true);
    try {
      await rollbackBulkImportJobOnServer(jobId);
      toast.success(`Rolled back batch ${jobId} and restored prior catalog state!`);
      await loadHistory();
      if (typeof onCatalogMutated === "function") {
        onCatalogMutated();
      }
    } catch (err) {
      toast.error(err?.response?.data?.error || "Rollback failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="admin-bulk-import-tab">
      <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-6 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider bg-indigo-50 text-indigo-700 px-2.5 py-0.5 rounded-full">
              <FileSpreadsheet size={12} /> Enterprise Bulk Product Center (V3)
            </span>
            <h2 className="text-lg sm:text-xl font-bold text-gray-900 mt-1">
              Bulk Products, Variants &amp; Multi-Image Import
            </h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Validate SKUs, variants, SSRF-safe media URLs, and category mappings in a staging preview before committing in idempotent serverless chunks.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadTemplate}
              data-testid="bulk-download-template-btn"
              className="inline-flex items-center gap-1.5 border border-gray-300 bg-white hover:bg-gray-50 text-gray-800 text-xs font-semibold px-3.5 py-2.5 rounded-xl cursor-pointer"
            >
              <Download size={14} /> Template CSV
            </button>
            <button
              type="button"
              onClick={handleExportCatalog}
              data-testid="bulk-export-catalog-btn"
              className="inline-flex items-center gap-1.5 bg-gray-900 hover:bg-gray-800 text-white text-xs font-semibold px-3.5 py-2.5 rounded-xl cursor-pointer"
            >
              <Download size={14} /> Export Catalog
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="flex flex-col justify-center border-2 border-dashed border-gray-300 rounded-xl p-3.5 hover:border-gray-900 cursor-pointer bg-gray-50/60">
            <span className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
              <Upload size={14} /> Upload Spreadsheet (.CSV)
            </span>
            <span className="text-[11px] text-gray-500 mt-0.5">
              UTF-8 EN/BN supported • Max 2MB / 2,000 rows
            </span>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleFileUpload}
              data-testid="bulk-csv-file-input"
              className="mt-2 text-xs"
            />
          </label>

          <div className="border border-gray-200 rounded-xl p-3.5 bg-white">
            <label
              htmlFor="bulk-update-policy"
              className="block text-xs font-bold text-gray-800 mb-1"
            >
              Update Field Policy
            </label>
            <select
              id="bulk-update-policy"
              value={updatePolicy}
              onChange={(e) => setUpdatePolicy(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-2.5 py-2 text-xs text-gray-900"
            >
              <option value="PRESERVE_NON_EMPTY">
                Safe Default — Preserve non-empty existing fields/prices
              </option>
              <option value="OVERWRITE_EXPLICIT">
                Explicit Overwrite — Replace existing fields &amp; prices
              </option>
            </select>
          </div>

          <div className="border border-gray-200 rounded-xl p-3.5 bg-white">
            <label
              htmlFor="bulk-chunk-size"
              className="block text-xs font-bold text-gray-800 mb-1"
            >
              Serverless Chunk Size (Rows/Request)
            </label>
            <select
              id="bulk-chunk-size"
              value={chunkSize}
              onChange={(e) => setChunkSize(Number(e.target.value))}
              className="w-full border border-gray-300 rounded-lg px-2.5 py-2 text-xs text-gray-900"
            >
              <option value={25}>25 rows per chunk</option>
              <option value={50}>50 rows per chunk (Recommended)</option>
              <option value={100}>100 rows per chunk (Max)</option>
            </select>
          </div>
        </div>

        <div className="mt-4">
          <label
            htmlFor="bulk-csv-textarea"
            className="block text-xs font-semibold text-gray-700 mb-1"
          >
            CSV Payload Editor / Inspector
          </label>
          <textarea
            id="bulk-csv-textarea"
            rows={5}
            value={csvText}
            onChange={(e) => setCsvText(e.target.value)}
            data-testid="bulk-csv-textarea"
            placeholder="Paste CSV with headers (sku,title,category,basePrice,stock,size,color,imageUrls...) or click 'Template CSV' above..."
            className="w-full border border-gray-300 rounded-xl p-3 font-mono text-xs text-gray-900 focus:outline-none focus:border-gray-900"
          />
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={busy || !csvText.trim()}
            onClick={handlePreview}
            data-testid="bulk-preview-btn"
            className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-xs font-bold uppercase tracking-wider px-5 py-3 rounded-xl cursor-pointer"
          >
            <FileSpreadsheet size={15} />
            {busy ? "Validating..." : "1. Validate & Preview Before Commit"}
          </button>
          {csvText && (
            <button
              type="button"
              onClick={() => {
                setCsvText("");
                setPreviewJob(null);
                setExecProgress(null);
              }}
              className="text-xs font-semibold text-gray-500 hover:text-gray-800 cursor-pointer"
            >
              Clear Staged Input
            </button>
          )}
        </div>
      </div>

      {previewJob && (
        <div
          className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-6 shadow-xs space-y-4"
          data-testid="bulk-preview-panel"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-4">
            <div>
              <p className="text-xs font-mono text-gray-500">
                Job ID: <strong>{previewJob.importJobId}</strong> • State:{" "}
                <span className="font-bold text-indigo-700">{previewJob.status}</span>
              </p>
              <h3 className="text-base font-bold text-gray-900 mt-0.5">
                Pre-Commit Validation Report
              </h3>
            </div>

            {previewJob.validRowCount > 0 &&
              previewJob.status !== "COMPLETED" &&
              previewJob.status !== "PARTIAL" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleExecuteChunks(previewJob.importJobId)}
                  data-testid="bulk-commit-btn"
                  className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold uppercase tracking-wider px-5 py-3 rounded-xl cursor-pointer"
                >
                  <Play size={14} />
                  2. Confirm &amp; Commit {previewJob.validRowCount} Valid Row(s)
                </button>
              )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center">
            <div className="p-3 rounded-xl bg-gray-50 border border-gray-200">
              <p className="text-lg font-black text-gray-900">{previewJob.totalRows}</p>
              <p className="text-[11px] text-gray-500">Total Rows</p>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
              <p className="text-lg font-black text-emerald-800">
                {previewJob.proposedSummary?.creates || 0}
              </p>
              <p className="text-[11px] text-emerald-700">Proposed Creates</p>
            </div>
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200">
              <p className="text-lg font-black text-blue-800">
                {previewJob.proposedSummary?.updates || 0}
              </p>
              <p className="text-[11px] text-blue-700">Proposed Updates</p>
            </div>
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
              <p className="text-lg font-black text-amber-800">
                {previewJob.proposedSummary?.categoryReviewCount || 0}
              </p>
              <p className="text-[11px] text-amber-700">Category Review</p>
            </div>
            <div className="p-3 rounded-xl bg-red-50 border border-red-200">
              <p className="text-lg font-black text-red-700">
                {previewJob.errorRowCount || 0}
              </p>
              <p className="text-[11px] text-red-700">Blocked Error Rows</p>
            </div>
          </div>

          {execProgress && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 size={15} /> Committed {execProgress.processedOperations} row(s) •
                Status: <strong>{execProgress.jobStatus}</strong>
              </span>
              <span>Remaining: {execProgress.remaining}</span>
            </div>
          )}

          {previewJob.rowErrors?.length > 0 && (
            <div className="border border-red-200 rounded-xl p-3.5 bg-red-50/50">
              <h4 className="text-xs font-bold text-red-800 flex items-center gap-1.5 mb-2">
                <AlertTriangle size={14} /> Per-Row Validation Errors (Skipped Safely)
              </h4>
              <div className="max-h-44 overflow-y-auto space-y-1.5 text-xs">
                {previewJob.rowErrors.map((errItem) => (
                  <div
                    key={errItem.rowNumber}
                    className="bg-white border border-red-100 rounded-lg px-3 py-2 text-red-900"
                  >
                    <strong>Row #{errItem.rowNumber}</strong> ({errItem.sku}):{" "}
                    {errItem.errors.join(" • ")}
                  </div>
                ))}
              </div>
            </div>
          )}

          {previewJob.diffPreview?.length > 0 && (
            <div className="overflow-x-auto border border-gray-200 rounded-xl">
              <table className="w-full text-left text-xs">
                <thead className="bg-gray-50 text-gray-600 uppercase text-[10px]">
                  <tr>
                    <th className="p-2.5">Action</th>
                    <th className="p-2.5">Product ID / SKU</th>
                    <th className="p-2.5">Title</th>
                    <th className="p-2.5">Price (USD)</th>
                    <th className="p-2.5">Variant Rows</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {previewJob.diffPreview.slice(0, 20).map((d) => (
                    <tr key={d.productId}>
                      <td className="p-2.5 font-bold">{d.action}</td>
                      <td className="p-2.5 font-mono">
                        {d.productId} ({d.sku})
                      </td>
                      <td className="p-2.5">{d.afterTitle || d.beforeTitle || "—"}</td>
                      <td className="p-2.5">
                        {d.beforePrice ? `$${Number(d.beforePrice).toFixed(2)} → ` : ""}$
                        {Number(d.afterPrice || 0).toFixed(2)}
                      </td>
                      <td className="p-2.5">{d.variantRows}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-6 shadow-xs">
        <h3 className="text-sm font-bold text-gray-900 mb-3">
          Recent Import Jobs &amp; Safe Undo / Rollback
        </h3>
        {historyJobs.length === 0 ? (
          <p className="text-xs text-gray-500">No bulk import batches recorded yet.</p>
        ) : (
          <div className="space-y-2.5">
            {historyJobs.slice(0, 10).map((job) => (
              <div
                key={job.importJobId}
                className="border border-gray-200 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div>
                  <p className="font-bold text-gray-900">
                    {job.importJobId}{" "}
                    <span className="ml-1.5 px-2 py-0.5 rounded-full text-[10px] bg-gray-100 text-gray-800">
                      {job.status}
                    </span>
                  </p>
                  <p className="text-gray-500 mt-0.5">
                    Processed {job.processedOperations}/{job.validRowCount} valid rows ({job.errorRowCount}{" "}
                    errors) • Policy: {job.updatePolicy}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {["READY", "RUNNING"].includes(job.status) && (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleExecuteChunks(job.importJobId)}
                        className="inline-flex items-center gap-1 bg-emerald-600 text-white px-3 py-1.5 rounded-lg font-semibold cursor-pointer"
                      >
                        <Play size={12} /> Resume
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleCancelJob(job.importJobId)}
                        className="inline-flex items-center gap-1 border border-red-200 text-red-600 px-3 py-1.5 rounded-lg font-semibold cursor-pointer"
                      >
                        <XCircle size={12} /> Cancel
                      </button>
                    </>
                  )}
                  {["COMPLETED", "PARTIAL"].includes(job.status) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRollbackJob(job.importJobId)}
                      data-testid={`rollback-job-${job.importJobId}`}
                      className="inline-flex items-center gap-1 border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 px-3 py-1.5 rounded-lg font-semibold cursor-pointer"
                    >
                      <RotateCcw size={12} /> Undo / Rollback Batch
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
