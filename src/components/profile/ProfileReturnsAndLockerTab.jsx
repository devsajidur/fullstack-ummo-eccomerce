import React, { useEffect, useState } from "react";
import { Link } from "react-router";
import { useDispatch } from "react-redux";
import {
  Heart,
  RefreshCcw,
  RotateCcw,
  ShoppingBag,
  Trash2,
} from "lucide-react";
import toast from "react-hot-toast";
import Image from "../layout/common/Image";
import { addToCart, requestOpenCartDrawer } from "../../slices/cartSlice";
import { deleteWishEndevisual } from "../../slices/wishListSlice";
import {
  fetchReturnsWithServer,
  submitReturnRequestWithServer,
} from "../../services/api";
import { getProductDiscountState } from "../../utils/discountTimer";
import { useLocalization } from "../../i18n/LocalizationContext";

export default function ProfileReturnsAndLockerTab({
  orders = [],
  wishItems = [],
  initialOrderId = "",
}) {
  const { t } = useLocalization();
  const dispatch = useDispatch();
  const [returnsList, setReturnsList] = useState([]);
  const [loadingReturns, setLoadingReturns] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState(initialOrderId || "");
  const [resolutionType, setResolutionType] = useState("REFUND");
  const [reason, setReason] = useState("");
  const [customerNotes, setCustomerNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const eligibleOrders = orders.filter((o) => o.status !== "CANCELLED");

  const loadReturns = async () => {
    setLoadingReturns(true);
    try {
      const res = await fetchReturnsWithServer();
      setReturnsList(Array.isArray(res?.returns) ? res.returns : []);
    } catch {
      // ignore offline
    } finally {
      setLoadingReturns(false);
    }
  };

  useEffect(() => {
    loadReturns();
  }, []);

  useEffect(() => {
    if (initialOrderId) {
      setSelectedOrderId(initialOrderId);
    } else if (!selectedOrderId && eligibleOrders.length > 0) {
      setSelectedOrderId(
        String(eligibleOrders[0].orderId || eligibleOrders[0].id || "")
      );
    }
  }, [initialOrderId, eligibleOrders, selectedOrderId]);

  const handleSubmitReturn = async (e) => {
    e.preventDefault();
    if (!selectedOrderId) {
      toast.error("Please select an order to request a return or refund.");
      return;
    }
    if (reason.trim().length < 5) {
      toast.error("Please describe the return or refund reason.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await submitReturnRequestWithServer({
        orderId: selectedOrderId,
        resolutionType,
        reason: reason.trim(),
        customerNotes: customerNotes.trim(),
      });
      toast.success(
        `Return request ${res?.returnRequest?.returnId || ""} submitted!`
      );
      setReason("");
      setCustomerNotes("");
      await loadReturns();
    } catch (err) {
      toast.error(
        err?.response?.data?.error || "Could not submit return request."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleMoveWishToBag = (item) => {
    const ds = getProductDiscountState(item);
    dispatch(
      addToCart({
        ...item,
        id: item.id,
        title: item.title,
        price: ds.effectivePrice,
        originalPrice: ds.regularPrice,
        discountPercent: ds.discountPercentage,
        discountPercentage: ds.discountPercentage,
        effectivePrice: ds.effectivePrice,
        image: item.thumbnail || item.image,
        thumbnail: item.thumbnail || item.image,
        quantity: 1,
        qun: 1,
      })
    );
    requestOpenCartDrawer({ title: item.title, quantity: 1 });
  };

  return (
    <div
      className="space-y-6 text-xs"
      data-testid="profile-returns-and-locker-tab"
    >
      {/* Saved Shopping Locker (Wishlist) */}
      <div className="bg-white border border-[#E5E2DA] p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-bold text-[#121316] flex items-center gap-2">
            <Heart size={16} className="text-[#C8231E]" />
            <span>
              {t("profile.wishlist", "Saved Locker")} ({wishItems.length})
            </span>
          </h3>
          <Link
            to="/shop"
            className="hybrid-mono text-[11px] font-bold uppercase tracking-wider text-[#142A22] underline"
          >
            Browse Archive
          </Link>
        </div>

        {wishItems.length === 0 ? (
          <p className="text-[#64635E] py-2">
            No saved pieces in your locker yet. Tap the heart icon on any product
            to save it here.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {wishItems.map((item) => {
              const ds = getProductDiscountState(item);
              return (
                <div
                  key={item.id}
                  className="border border-[#E5E2DA] p-3 flex items-center gap-3 bg-[#FAF9F7]"
                >
                  <Link
                    to={`/shop/${item.id}`}
                    className="w-16 h-16 plinth-stone border border-[#E5E2DA] flex items-center justify-center shrink-0 p-1.5"
                  >
                    <Image
                      item={item}
                      src={item.thumbnail || item.image}
                      alt={item.title}
                      width={64}
                      height={64}
                      className="w-full h-full object-contain mix-blend-multiply"
                    />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <Link
                      to={`/shop/${item.id}`}
                      className="font-bold text-[#121316] hover:underline block truncate"
                    >
                      {item.title}
                    </Link>
                    <div className="hybrid-mono mt-0.5 flex items-baseline gap-1.5">
                      <span className="font-extrabold text-[#121316]">
                        ${ds.effectivePrice.toFixed(2)}
                      </span>
                      {ds.isDiscountActive && (
                        <span className="text-[11px] text-[#75746E] line-through">
                          ${ds.regularPrice.toFixed(2)}
                        </span>
                      )}
                    </div>
                    <div className="mt-2 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleMoveWishToBag(item)}
                        className="inline-flex items-center gap-1 px-2.5 min-h-[32px] bg-[#142A22] hover:bg-[#0D0E11] text-white text-[11px] font-bold cursor-pointer"
                      >
                        <ShoppingBag size={12} /> + Bag
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${item.title} from saved locker`}
                        onClick={() => dispatch(deleteWishEndevisual(item))}
                        className="min-w-[32px] min-h-[32px] border border-[#D8D5CC] bg-white flex items-center justify-center text-[#64635E] hover:text-[#C8231E] cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Returns & Refunds (RMA) Portal */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <form
          onSubmit={handleSubmitReturn}
          className="bg-white border border-[#E5E2DA] p-5 space-y-3.5"
        >
          <h3 className="text-sm font-bold text-[#121316] flex items-center gap-2">
            <RotateCcw size={16} className="text-[#142A22]" />
            <span>{t("profile.requestReturn", "Request Return / Refund (RMA)")}</span>
          </h3>

          {eligibleOrders.length === 0 ? (
            <p className="text-[#64635E]">
              Place an order first to request a return, size exchange, or refund.
            </p>
          ) : (
            <>
              <div>
                <label className="block font-bold text-[#4A4945] mb-1">
                  Select Order
                </label>
                <select
                  value={selectedOrderId}
                  onChange={(e) => setSelectedOrderId(e.target.value)}
                  data-testid="rma-order-select"
                  className="w-full min-h-[42px] border border-[#D8D5CC] bg-white px-3 text-xs font-semibold"
                >
                  {eligibleOrders.map((o) => {
                    const oid = String(o.orderId || o.id);
                    return (
                      <option key={oid} value={oid}>
                        #{oid} — $
                        {Number(o.totalAmount ?? o.total ?? 0).toFixed(2)} USD (
                        {o.status || "PENDING"})
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label className="block font-bold text-[#4A4945] mb-1">
                  Preferred Resolution
                </label>
                <select
                  value={resolutionType}
                  onChange={(e) => setResolutionType(e.target.value)}
                  className="w-full min-h-[42px] border border-[#D8D5CC] bg-white px-3 text-xs font-semibold"
                >
                  <option value="REFUND">Monetary Refund (Original Payment)</option>
                  <option value="EXCHANGE">Size / Variant Exchange</option>
                  <option value="STORE_CREDIT">Atelier Store Credit</option>
                </select>
              </div>

              <div>
                <label className="block font-bold text-[#4A4945] mb-1">
                  Return Reason *
                </label>
                <input
                  type="text"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  data-testid="rma-reason-input"
                  placeholder="E.g., Size fit too snug, damaged outer box..."
                  className="w-full min-h-[42px] border border-[#D8D5CC] px-3 text-xs"
                />
              </div>

              <div>
                <label className="block font-bold text-[#4A4945] mb-1">
                  Additional Details (Optional)
                </label>
                <textarea
                  rows={2}
                  value={customerNotes}
                  onChange={(e) => setCustomerNotes(e.target.value)}
                  placeholder="Condition notes or preferred replacement size..."
                  className="w-full border border-[#D8D5CC] p-2.5 text-xs"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                data-testid="rma-submit-btn"
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 bg-[#142A22] hover:bg-[#0D0E11] text-white font-extrabold uppercase tracking-[0.12em] cursor-pointer disabled:opacity-60"
              >
                <RotateCcw size={14} />
                {submitting ? "Submitting..." : "Submit Return / Refund Request"}
              </button>
            </>
          )}
        </form>

        <div className="bg-white border border-[#E5E2DA] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-[#121316]">
              My Return &amp; Refund History ({returnsList.length})
            </h3>
            <button
              type="button"
              onClick={loadReturns}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#142A22] cursor-pointer"
            >
              <RefreshCcw size={12} className={loadingReturns ? "animate-spin" : ""} />
              Refresh
            </button>
          </div>

          {returnsList.length === 0 ? (
            <p className="text-[#64635E]">
              You have no submitted return or refund requests.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-80 overflow-y-auto">
              {returnsList.map((rma) => (
                <div
                  key={rma.returnId}
                  className="border border-[#E5E2DA] bg-[#FAF9F7] p-3.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="hybrid-mono font-extrabold text-[#121316]">
                      {rma.returnId}
                    </span>
                    <span
                      className={`hybrid-mono px-2 py-0.5 text-[10px] font-extrabold uppercase ${
                        rma.status === "COMPLETED" || rma.status === "APPROVED"
                          ? "bg-emerald-100 text-emerald-900"
                          : rma.status === "REJECTED"
                            ? "bg-red-100 text-red-800"
                            : "bg-amber-100 text-amber-900"
                      }`}
                    >
                      {rma.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#4A4945]">
                    Order <strong>#{rma.orderId}</strong> • {rma.resolutionType} •{" "}
                    <span className="hybrid-mono font-bold">
                      ${Number(rma.refundedAmount ?? rma.requestedRefundAmount ?? 0).toFixed(2)} USD
                    </span>
                  </div>
                  <p className="text-[#121316] font-medium">{rma.reason}</p>
                  {rma.adminNotes && (
                    <p className="text-[11px] text-[#142A22] bg-[#E6F1EC] px-2.5 py-1.5">
                      <strong>Atelier Care Note:</strong> {rma.adminNotes}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
