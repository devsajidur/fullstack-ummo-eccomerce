import React, { useMemo, useState } from "react";
import toast from "react-hot-toast";
import { BellRing, CheckCircle2, ShieldCheck, X } from "lucide-react";
import {
  optOutWaitlistOnServer,
  submitVariantWaitlistToServer,
} from "../../../services/api";
import { getSessionUser } from "../../../services/authSession";

export default function VariantWaitlistModal({
  product,
  selectedSize = "",
  selectedColor = "",
  onClose,
}) {
  const sessionUser = useMemo(() => getSessionUser(), []);
  const challenge = useMemo(() => {
    const a = 3 + (Number(String(product?.id || 1).replace(/\D/g, "").slice(-1)) || 2);
    const b = 4;
    return { a, b };
  }, [product?.id]);

  const [requestedQty, setRequestedQty] = useState(1);
  const [whatsappPhone, setWhatsappPhone] = useState(sessionUser?.phone || "");
  const [email, setEmail] = useState(sessionUser?.email || "");
  const [preferredLanguage, setPreferredLanguage] = useState("en");
  const [channels, setChannels] = useState(["IN_APP", "EMAIL"]);
  const [restockConsent, setRestockConsent] = useState(false);
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [challengeAnswer, setChallengeAnswer] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submittedRecord, setSubmittedRecord] = useState(null);
  const [disclaimerText, setDisclaimerText] = useState("");

  if (!product?.id) return null;

  const toggleChannel = (ch) => {
    setChannels((prev) =>
      prev.includes(ch)
        ? prev.length > 1
          ? prev.filter((item) => item !== ch)
          : prev
        : [...prev, ch]
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!restockConsent) {
      toast.error("Please check the restock alert consent box to continue.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await submitVariantWaitlistToServer({
        productId: String(product.id),
        size: selectedSize,
        color: selectedColor,
        requestedQty: Number(requestedQty || 1),
        whatsappPhone: whatsappPhone.trim(),
        email: email.trim(),
        preferredLanguage,
        channels,
        restockConsent,
        marketingConsent,
        challengeA: challenge.a,
        challengeB: challenge.b,
        challengeAnswer: Number(challengeAnswer),
      });
      setSubmittedRecord(res.waitlist);
      setDisclaimerText(res.disclaimer || "");
      toast.success("Restock alert subscription saved!");
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not submit waitlist request.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleWithdrawNow = async () => {
    if (!submittedRecord?.waitlistId) return;
    setSubmitting(true);
    try {
      const res = await optOutWaitlistOnServer({
        waitlistId: submittedRecord.waitlistId,
        optOutToken: submittedRecord.optOutToken,
        purpose: "ALL",
      });
      setSubmittedRecord(res.waitlist);
      toast.success("You have opted out of future restock alerts for this variant.");
    } catch (err) {
      toast.error(err?.response?.data?.error || "Opt-out failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const variantBadge = [selectedColor, selectedSize].filter(Boolean).join(" / ") || "Standard";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Notify me when variant is available"
      data-testid="variant-waitlist-modal"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 p-3 overflow-y-auto"
    >
      <div className="bg-white w-full max-w-lg rounded-2xl p-5 sm:p-6 shadow-2xl border border-gray-200 my-auto max-h-[92dvh] overflow-y-auto">
        <div className="flex items-center justify-between pb-3 border-b border-gray-100">
          <div className="flex items-center gap-2">
            <BellRing size={18} className="text-amber-600" />
            <h3 className="text-base font-bold text-gray-900">
              Notify Me When Available
            </h3>
          </div>
          <button
            type="button"
            aria-label="Close waitlist modal"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mt-3 flex items-center gap-3 p-3 rounded-xl bg-amber-50/70 border border-amber-200">
          {product.thumbnail && (
            <img
              src={product.thumbnail}
              alt={product.title}
              width={52}
              height={52}
              className="w-13 h-13 rounded-lg object-contain bg-white border border-amber-100 shrink-0"
            />
          )}
          <div className="min-w-0">
            <p className="text-xs font-bold text-gray-900 truncate">{product.title}</p>
            <p className="text-xs text-amber-900 font-semibold mt-0.5">
              Variant: <span data-testid="waitlist-variant-label">{variantBadge}</span> • Out of Stock
            </p>
          </div>
        </div>

        {submittedRecord ? (
          <div className="mt-4 space-y-3" data-testid="waitlist-confirmation-view">
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 space-y-1.5">
              <p className="font-bold text-sm flex items-center gap-1.5 text-emerald-900">
                <CheckCircle2 size={16} /> Status: {submittedRecord.status}
              </p>
              <p>
                Request ID: <strong className="font-mono">{submittedRecord.waitlistId}</strong>
              </p>
              <p>
                Variant: <strong>{variantBadge}</strong> × {submittedRecord.requestedQty} unit(s)
              </p>
              <p>Contact: {submittedRecord.contactMasked}</p>
              <p className="text-[11px] text-emerald-800 pt-1 border-t border-emerald-200/70">
                {disclaimerText}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {submittedRecord.status !== "CANCELLED" && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleWithdrawNow}
                  data-testid="waitlist-opt-out-btn"
                  className="text-xs font-semibold text-red-600 hover:underline cursor-pointer"
                >
                  Withdraw Consent &amp; Opt Out
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="ml-auto bg-gray-900 text-white text-xs font-bold uppercase tracking-wider px-5 py-2.5 rounded-xl cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 space-y-3.5 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="wl-qty" className="block font-semibold text-gray-700 mb-1">
                  Requested Quantity (1–10)
                </label>
                <input
                  id="wl-qty"
                  type="number"
                  min={1}
                  max={10}
                  value={requestedQty}
                  onChange={(e) =>
                    setRequestedQty(Math.min(10, Math.max(1, Number(e.target.value) || 1)))
                  }
                  data-testid="waitlist-qty-input"
                  className="w-full border border-gray-300 rounded-xl px-3 py-2 text-gray-900"
                />
              </div>

              <div>
                <label htmlFor="wl-lang" className="block font-semibold text-gray-700 mb-1">
                  Alert Language
                </label>
                <select
                  id="wl-lang"
                  value={preferredLanguage}
                  onChange={(e) => setPreferredLanguage(e.target.value)}
                  className="w-full border border-gray-300 rounded-xl px-3 py-2 text-gray-900"
                >
                  <option value="en">English</option>
                  <option value="bn">বাংলা (Bangla)</option>
                </select>
              </div>
            </div>

            <div>
              <span className="block font-semibold text-gray-700 mb-1.5">
                Preferred Notification Channels
              </span>
              <div className="flex flex-wrap gap-2">
                {[
                  { id: "IN_APP", label: "On-Site Alert" },
                  { id: "EMAIL", label: "Email" },
                  { id: "WHATSAPP", label: "WhatsApp" },
                ].map((ch) => {
                  const active = channels.includes(ch.id);
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => toggleChannel(ch.id)}
                      data-testid={`waitlist-channel-${ch.id}`}
                      className={`px-3 py-1.5 rounded-full border font-semibold cursor-pointer ${
                        active
                          ? "bg-gray-900 text-white border-gray-900"
                          : "bg-gray-50 text-gray-700 border-gray-300"
                      }`}
                    >
                      {ch.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="wl-email" className="block font-semibold text-gray-700 mb-1">
                  Email Address {channels.includes("EMAIL") ? "*" : "(Optional)"}
                </label>
                <input
                  id="wl-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  data-testid="waitlist-email-input"
                  className="w-full border border-gray-300 rounded-xl px-3 py-2 text-gray-900"
                />
              </div>

              <div>
                <label htmlFor="wl-phone" className="block font-semibold text-gray-700 mb-1">
                  WhatsApp (+Country Code) {channels.includes("WHATSAPP") ? "*" : "(Optional)"}
                </label>
                <input
                  id="wl-phone"
                  type="tel"
                  value={whatsappPhone}
                  onChange={(e) => setWhatsappPhone(e.target.value)}
                  placeholder="+8801712345678"
                  data-testid="waitlist-phone-input"
                  className="w-full border border-gray-300 rounded-xl px-3 py-2 text-gray-900"
                />
              </div>
            </div>

            {!sessionUser?.uid && (
              <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 flex items-center justify-between gap-3">
                <label htmlFor="wl-captcha" className="font-semibold text-gray-700">
                  Anti-Spam Check: What is {challenge.a} + {challenge.b}? *
                </label>
                <input
                  id="wl-captcha"
                  type="number"
                  required
                  value={challengeAnswer}
                  onChange={(e) => setChallengeAnswer(e.target.value)}
                  data-testid="waitlist-captcha-input"
                  className="w-20 border border-gray-300 bg-white rounded-lg px-2.5 py-1.5 text-center font-bold"
                />
              </div>
            )}

            <div className="space-y-2 pt-1">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={restockConsent}
                  onChange={(e) => setRestockConsent(e.target.checked)}
                  data-testid="waitlist-restock-consent"
                  className="mt-0.5 rounded border-gray-300"
                />
                <span className="text-gray-800 leading-relaxed">
                  <strong>Required Restock Alert Opt-In:</strong> Send me a transactional back-in-stock alert for{" "}
                  <strong>{variantBadge}</strong>. I understand this is <strong>not</strong> a reservation, preorder, or guaranteed price.
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={marketingConsent}
                  onChange={(e) => setMarketingConsent(e.target.checked)}
                  data-testid="waitlist-marketing-consent"
                  className="mt-0.5 rounded border-gray-300"
                />
                <span className="text-gray-600 leading-relaxed">
                  <strong>Optional Promotional Opt-In:</strong> Also send me occasional UOMO seasonal deals and new arrival alerts (unsubscribe anytime).
                </span>
              </label>
            </div>

            <p className="text-[11px] text-gray-500 flex items-center gap-1.5">
              <ShieldCheck size={14} className="text-emerald-600 shrink-0" />
              Contact data is encrypted at rest and retained for up to 90 days. You can opt out anytime from your profile or alert token.
            </p>

            <button
              type="submit"
              disabled={submitting}
              data-testid="waitlist-submit-btn"
              className="w-full bg-gray-900 hover:bg-gray-800 disabled:opacity-50 text-white text-xs font-bold uppercase tracking-wider py-3 rounded-xl cursor-pointer"
            >
              {submitting ? "Submitting Request..." : "Notify Me When Back In Stock"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
