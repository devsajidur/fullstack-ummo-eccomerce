import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import {
  BellRing,
  Download,
  LifeBuoy,
  Send,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  createSupportTicketOnServer,
  exportMyAccountPrivacyData,
  fetchMyNotificationsFromServer,
  fetchMyWaitlistFromServer,
  fetchSupportTicketsFromServer,
  optOutWaitlistOnServer,
} from "../../services/api";

export default function ProfileSupportAndPrivacyTab({ user }) {
  const [tickets, setTickets] = useState([]);
  const [waitlists, setWaitlists] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [subject, setSubject] = useState("");
  const [summary, setSummary] = useState("");
  const [orderId, setOrderId] = useState("");
  const [consentGranted, setConsentGranted] = useState(false);
  const [analyticsOptOut, setAnalyticsOptOut] = useState(() => {
    try {
      return localStorage.getItem("ummo_analytics_opt_out") === "true";
    } catch {
      return false;
    }
  });
  const [busy, setBusy] = useState(false);

  const loadCustomerLifecycle = async () => {
    if (!user?.uid) return;
    try {
      const [tks, wls, ntfs] = await Promise.all([
        fetchSupportTicketsFromServer(),
        fetchMyWaitlistFromServer(),
        fetchMyNotificationsFromServer(),
      ]);
      setTickets(tks);
      setWaitlists(wls);
      setNotifications(ntfs);
    } catch {
      // ignore offline load errors
    }
  };

  useEffect(() => {
    loadCustomerLifecycle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.uid]);

  const handleSubmitTicket = async (e) => {
    e.preventDefault();
    if (!consentGranted) {
      toast.error("Please check the consent box to submit your support request.");
      return;
    }
    setBusy(true);
    try {
      const res = await createSupportTicketOnServer({
        subject,
        summary,
        orderId,
        contactEmail: user?.email || "",
        channelRef: orderId ? "CUSTOMER_RMA_OR_ORDER" : "CUSTOMER_PORTAL",
        consentGranted: true,
      });
      toast.success(`Support Ticket ${res.ticketId} created!`);
      setSubject("");
      setSummary("");
      setOrderId("");
      setConsentGranted(false);
      await loadCustomerLifecycle();
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not submit ticket.");
    } finally {
      setBusy(false);
    }
  };

  const handleOptOutWaitlist = async (wl) => {
    setBusy(true);
    try {
      await optOutWaitlistOnServer({
        waitlistId: wl.waitlistId,
        optOutToken: wl.optOutToken,
        purpose: "ALL",
      });
      toast.success("Withdrew restock alert subscription.");
      await loadCustomerLifecycle();
    } catch (err) {
      toast.error(err?.response?.data?.error || "Opt-out failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleExportPrivacyData = async () => {
    try {
      const data = await exportMyAccountPrivacyData();
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json;charset=utf-8;",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ummo-my-account-data-${user?.uid || "export"}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success("Downloaded your personal account data JSON!");
    } catch (err) {
      toast.error(err?.response?.data?.error || "Export failed.");
    }
  };

  const handleToggleAnalyticsOptOut = (checked) => {
    setAnalyticsOptOut(checked);
    try {
      localStorage.setItem("ummo_analytics_opt_out", checked ? "true" : "false");
    } catch {
      // ignore storage errors
    }
    toast.success(
      checked
        ? "Opted out of first-party analytics signals."
        : "First-party anonymous analytics enabled."
    );
  };

  return (
    <div className="space-y-6 text-xs" data-testid="profile-support-privacy-tab">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form
          onSubmit={handleSubmitTicket}
          className="bg-white border border-gray-200 rounded-2xl p-5 space-y-3"
        >
          <h3 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
            <LifeBuoy size={16} /> Open Support / Return (RMA) Ticket
          </h3>
          <input
            type="text"
            required
            placeholder="Subject (e.g. Size Exchange Request / Delivery Question) *"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            data-testid="profile-ticket-subject"
            className="w-full border border-gray-300 rounded-xl px-3 py-2"
          />
          <input
            type="text"
            placeholder="Related Order ID (optional, e.g. ORD-...)"
            value={orderId}
            onChange={(e) => setOrderId(e.target.value)}
            className="w-full border border-gray-300 rounded-xl px-3 py-2"
          />
          <textarea
            rows={3}
            required
            placeholder="Describe how our team can help..."
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            data-testid="profile-ticket-summary"
            className="w-full border border-gray-300 rounded-xl p-3"
          />
          <label className="flex items-start gap-2 cursor-pointer text-gray-700">
            <input
              type="checkbox"
              checked={consentGranted}
              onChange={(e) => setConsentGranted(e.target.checked)}
              data-testid="profile-ticket-consent"
              className="mt-0.5"
            />
            <span>
              I consent to create this support ticket for my verified UOMO account.
            </span>
          </label>
          <button
            type="submit"
            disabled={busy}
            data-testid="profile-ticket-submit-btn"
            className="inline-flex items-center gap-1.5 bg-gray-900 hover:bg-gray-800 text-white font-bold uppercase tracking-wider px-5 py-2.5 rounded-xl cursor-pointer"
          >
            <Send size={13} /> Submit Support Ticket
          </button>
        </form>

        <div className="bg-white border border-gray-200 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-gray-900">
            My Support Tickets ({tickets.length})
          </h3>
          {tickets.length === 0 ? (
            <p className="text-gray-500">You have not opened any support tickets yet.</p>
          ) : (
            <div className="max-h-64 overflow-y-auto space-y-2.5">
              {tickets.map((t) => (
                <div key={t.ticketId} className="border border-gray-200 rounded-xl p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-bold text-gray-900">{t.ticketId}</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-800">
                      {t.status}
                    </span>
                  </div>
                  <p className="font-semibold text-gray-800">{t.subject}</p>
                  <p className="text-gray-600">{t.summary}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="bg-white border border-gray-200 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
            <BellRing size={15} /> My Restock Waitlists &amp; On-Site Alerts
          </h3>
          {notifications.length > 0 && (
            <div className="space-y-1.5">
              <p className="font-bold text-emerald-800">Recent Alerts:</p>
              {notifications.slice(0, 5).map((n) => (
                <div
                  key={n.deliveryId}
                  className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950"
                >
                  {n.messagePreview}
                </div>
              ))}
            </div>
          )}
          {waitlists.length === 0 ? (
            <p className="text-gray-500">No variant restock requests under your account.</p>
          ) : (
            <div className="space-y-2">
              {waitlists.map((w) => (
                <div
                  key={w.waitlistId}
                  className="border border-gray-200 rounded-xl p-3 flex items-center justify-between gap-2"
                >
                  <div>
                    <p className="font-bold text-gray-900">
                      {w.productTitleSnapshot} (
                      {[w.color, w.size].filter(Boolean).join(" / ") || "Standard"})
                    </p>
                    <p className="text-[11px] text-gray-500">
                      Status: <strong>{w.status}</strong> • Qty: {w.requestedQty}
                    </p>
                  </div>
                  {w.status !== "CANCELLED" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleOptOutWaitlist(w)}
                      className="inline-flex items-center gap-1 text-red-600 font-semibold hover:underline cursor-pointer"
                    >
                      <XCircle size={13} /> Opt Out
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white border border-gray-200 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
            <ShieldCheck size={15} /> Communications &amp; Data Privacy Controls
          </h3>
          <label className="flex items-center justify-between p-3 border border-gray-200 rounded-xl cursor-pointer">
            <span>
              <strong>Opt Out of Anonymous First-Party Analytics</strong>
              <span className="block text-[11px] text-gray-500">
                Disables product-view and funnel event telemetry in this browser
              </span>
            </span>
            <input
              type="checkbox"
              checked={analyticsOptOut}
              onChange={(e) => handleToggleAnalyticsOptOut(e.target.checked)}
            />
          </label>

          <button
            type="button"
            onClick={handleExportPrivacyData}
            data-testid="profile-export-data-btn"
            className="inline-flex items-center gap-1.5 border border-gray-300 hover:bg-gray-50 text-gray-900 font-semibold px-4 py-2.5 rounded-xl cursor-pointer"
          >
            <Download size={14} /> Download My Account Data (JSON)
          </button>
        </div>
      </div>
    </div>
  );
}
