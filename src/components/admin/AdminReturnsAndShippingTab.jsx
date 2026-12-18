import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import {
  CheckCircle2,
  DollarSign,
  PackageCheck,
  RefreshCw,
  RotateCcw,
  Truck,
  XCircle,
} from "lucide-react";
import {
  fetchReturnsWithServer,
  processAdminReturnWithServer,
  updateOrderShippingWithServer,
} from "../../services/api";
import { hasAdminPermissionClient } from "../../services/authSession";

export default function AdminReturnsAndShippingTab({
  orders = [],
  authUser,
  onOrdersMutated,
}) {
  const [returnsList, setReturnsList] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState("");

  // Shipping checkpoint form state
  const [shipOrderId, setShipOrderId] = useState("");
  const [carrierName, setCarrierName] = useState("");
  const [trackingNumber, setTrackingNumber] = useState("");
  const [dispatchHub, setDispatchHub] = useState("");
  const [estimatedDelivery, setEstimatedDelivery] = useState("");
  const [checkpointNote, setCheckpointNote] = useState("");
  const [nextOrderStatus, setNextOrderStatus] = useState("SHIPPED");
  const [savingShip, setSavingShip] = useState(false);

  const canUpdateShipping = hasAdminPermissionClient("shipping.update", authUser);
  const canViewReturns = hasAdminPermissionClient("returns.view", authUser);
  const canApproveReturns = hasAdminPermissionClient("returns.approve", authUser);
  const canApproveRefunds = hasAdminPermissionClient("refunds.approve", authUser);

  const activeOrders = orders.filter((o) => o.status !== "CANCELLED");

  const loadReturns = async () => {
    if (!canViewReturns) return;
    setLoading(true);
    try {
      const res = await fetchReturnsWithServer();
      setReturnsList(Array.isArray(res?.returns) ? res.returns : []);
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not load return requests.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadReturns();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canViewReturns]);

  useEffect(() => {
    if (!shipOrderId && activeOrders.length > 0) {
      setShipOrderId(String(activeOrders[0].orderId || activeOrders[0].id));
    }
  }, [activeOrders, shipOrderId]);

  const handleSaveShippingCheckpoint = async (e) => {
    e.preventDefault();
    if (!shipOrderId) {
      toast.error("Select an order to update shipping.");
      return;
    }
    setSavingShip(true);
    try {
      await updateOrderShippingWithServer({
        orderId: shipOrderId,
        status: nextOrderStatus,
        carrierName: carrierName.trim(),
        trackingNumber: trackingNumber.trim(),
        dispatchHub: dispatchHub.trim(),
        estimatedDelivery: estimatedDelivery.trim(),
        checkpointNote: checkpointNote.trim(),
      });
      toast.success(`Updated shipping tracking for Order #${shipOrderId}`);
      setCheckpointNote("");
      if (typeof onOrdersMutated === "function") onOrdersMutated();
    } catch (err) {
      toast.error(err?.response?.data?.error || "Shipping update failed.");
    } finally {
      setSavingShip(false);
    }
  };

  const handleProcessRma = async (rma, payload) => {
    setBusyId(rma.returnId);
    try {
      await processAdminReturnWithServer({
        returnId: rma.returnId,
        ...payload,
      });
      toast.success(`Updated ${rma.returnId}`);
      await loadReturns();
      if (typeof onOrdersMutated === "function") onOrdersMutated();
    } catch (err) {
      toast.error(err?.response?.data?.error || "RMA update failed.");
    } finally {
      setBusyId("");
    }
  };

  return (
    <div className="space-y-6 text-xs" data-testid="admin-returns-shipping-tab">
      {/* Real Shipping & Fulfillment Dispatch */}
      <form
        onSubmit={handleSaveShippingCheckpoint}
        className="bg-white border border-[#E5E2DA] p-4 sm:p-6 space-y-4"
      >
        <div className="flex items-center justify-between border-b border-[#ECEAE3] pb-3">
          <div>
            <h3 className="text-sm font-extrabold text-[#121316] flex items-center gap-2">
              <Truck size={16} className="text-[#142A22]" />
              Shipping &amp; Fulfillment Checkpoints
            </h3>
            <p className="text-[11px] text-[#64635E]">
              Record real carrier tracking numbers and hub checkpoints visible
              in the customer&apos;s order tracker.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label className="block font-bold text-[#4A4945] mb-1">
              Target Order
            </label>
            <select
              value={shipOrderId}
              onChange={(e) => setShipOrderId(e.target.value)}
              disabled={!canUpdateShipping}
              className="w-full min-h-[42px] border border-[#D8D5CC] bg-white px-3 font-semibold"
            >
              {activeOrders.length === 0 && (
                <option value="">No active orders</option>
              )}
              {activeOrders.map((o) => {
                const oid = String(o.orderId || o.id);
                return (
                  <option key={oid} value={oid}>
                    #{oid} — ${Number(o.totalAmount ?? o.total ?? 0).toFixed(2)}{" "}
                    ({o.status})
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="block font-bold text-[#4A4945] mb-1">
              Fulfillment Status
            </label>
            <select
              value={nextOrderStatus}
              onChange={(e) => setNextOrderStatus(e.target.value)}
              disabled={!canUpdateShipping}
              className="w-full min-h-[42px] border border-[#D8D5CC] bg-white px-3 font-bold"
            >
              <option value="PROCESSING">PROCESSING</option>
              <option value="SHIPPED">SHIPPED</option>
              <option value="DELIVERED">DELIVERED</option>
            </select>
          </div>

          <div>
            <label className="block font-bold text-[#4A4945] mb-1">
              Carrier Name (Actual)
            </label>
            <input
              type="text"
              value={carrierName}
              onChange={(e) => setCarrierName(e.target.value)}
              disabled={!canUpdateShipping}
              placeholder="E.g., Pathao Courier / DHL Express"
              className="w-full min-h-[42px] border border-[#D8D5CC] px-3"
            />
          </div>

          <div>
            <label className="block font-bold text-[#4A4945] mb-1">
              Tracking Reference
            </label>
            <input
              type="text"
              value={trackingNumber}
              onChange={(e) => setTrackingNumber(e.target.value)}
              disabled={!canUpdateShipping}
              placeholder="Tracking / AWB Number"
              className="w-full min-h-[42px] border border-[#D8D5CC] px-3"
            />
          </div>

          <div>
            <label className="block font-bold text-[#4A4945] mb-1">
              Dispatch Hub
            </label>
            <input
              type="text"
              value={dispatchHub}
              onChange={(e) => setDispatchHub(e.target.value)}
              disabled={!canUpdateShipping}
              placeholder="E.g., Dhaka Atelier Hub"
              className="w-full min-h-[42px] border border-[#D8D5CC] px-3"
            />
          </div>

          <div>
            <label className="block font-bold text-[#4A4945] mb-1">
              Estimated Arrival
            </label>
            <input
              type="text"
              value={estimatedDelivery}
              onChange={(e) => setEstimatedDelivery(e.target.value)}
              disabled={!canUpdateShipping}
              placeholder="E.g., 2–3 Business Days"
              className="w-full min-h-[42px] border border-[#D8D5CC] px-3"
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <input
            type="text"
            value={checkpointNote}
            onChange={(e) => setCheckpointNote(e.target.value)}
            disabled={!canUpdateShipping}
            placeholder="Checkpoint note (e.g., Quality inspection passed & handed to courier)"
            className="flex-1 min-h-[42px] border border-[#D8D5CC] px-3"
          />
          <button
            type="submit"
            disabled={!canUpdateShipping || savingShip || !shipOrderId}
            className="min-h-[44px] px-6 bg-[#142A22] hover:bg-[#0D0E11] text-white font-extrabold uppercase tracking-wider cursor-pointer disabled:opacity-50"
          >
            {savingShip ? "Recording..." : "Record Dispatch Checkpoint"}
          </button>
        </div>
      </form>

      {/* Returns, RMA & Returned-Item Inventory Reconciliation */}
      <div className="bg-white border border-[#E5E2DA] p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-extrabold text-[#121316] flex items-center gap-2">
              <RotateCcw size={16} className="text-[#142A22]" />
              Returns, Refunds &amp; Inventory Reconciliation ({returnsList.length})
            </h3>
            <p className="text-[11px] text-[#64635E]">
              Returned-item restocking requires <code>returns.approve</code>;
              monetary refund execution requires <code>refunds.approve</code>.
            </p>
          </div>
          <button
            type="button"
            onClick={loadReturns}
            className="inline-flex items-center gap-1 min-h-[38px] px-3 border border-[#D8D5CC] font-bold cursor-pointer"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
        </div>

        {returnsList.length === 0 ? (
          <p className="text-[#64635E] py-4">
            No customer return or refund requests currently in queue.
          </p>
        ) : (
          <div className="space-y-3">
            {returnsList.map((rma) => {
              const isBusy = busyId === rma.returnId;
              return (
                <div
                  key={rma.returnId}
                  className="border border-[#E5E2DA] bg-[#FAF9F7] p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="hybrid-mono font-extrabold text-sm text-[#121316]">
                        {rma.returnId}
                      </span>
                      <span className="hybrid-mono text-[11px] text-[#4A4945]">
                        Order #{rma.orderId}
                      </span>
                      <span className="px-2 py-0.5 text-[10px] font-bold uppercase bg-white border border-[#D8D5CC]">
                        {rma.status}
                      </span>
                      {rma.inventoryReconciled && (
                        <span className="px-2 py-0.5 text-[10px] font-bold bg-emerald-100 text-emerald-900">
                          Stock Reconciled ✓
                        </span>
                      )}
                      {rma.refundExecuted && (
                        <span className="px-2 py-0.5 text-[10px] font-bold bg-purple-100 text-purple-900">
                          Refunded ${Number(rma.refundedAmount || 0).toFixed(2)} USD
                        </span>
                      )}
                    </div>
                    <span className="hybrid-mono font-extrabold text-[#142A22]">
                      Requested: ${Number(rma.requestedRefundAmount || 0).toFixed(2)} USD (
                      {rma.resolutionType})
                    </span>
                  </div>

                  <p className="text-[#121316]">
                    <strong>Reason:</strong> {rma.reason}{" "}
                    {rma.customerNotes ? `— "${rma.customerNotes}"` : ""}
                  </p>

                  <div className="text-[11px] text-[#64635E]">
                    Items:{" "}
                    {(rma.items || [])
                      .map(
                        (it) =>
                          `${it.quantity}× ${it.title}${
                            it.selectedSize || it.selectedColor
                              ? ` (${[it.selectedSize, it.selectedColor].filter(Boolean).join("/")})`
                              : ""
                          }`
                      )
                      .join(", ")}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {rma.status === "REQUESTED" && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          handleProcessRma(rma, { status: "INSPECTING" })
                        }
                        className="min-h-[36px] px-3 border border-[#121316] bg-white font-bold cursor-pointer"
                      >
                        Mark Inspecting
                      </button>
                    )}

                    {canApproveReturns && !rma.inventoryReconciled && rma.status !== "REJECTED" && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          handleProcessRma(rma, {
                            status: "APPROVED",
                            restockItems: true,
                          })
                        }
                        className="inline-flex items-center gap-1 min-h-[36px] px-3 bg-[#142A22] text-white font-bold cursor-pointer"
                      >
                        <PackageCheck size={13} /> Approve &amp; Restock Items
                      </button>
                    )}

                    {canApproveRefunds &&
                      !rma.refundExecuted &&
                      rma.resolutionType === "REFUND" &&
                      rma.status !== "REJECTED" && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            handleProcessRma(rma, {
                              status: "COMPLETED",
                              restockItems: !rma.inventoryReconciled,
                              executeRefund: true,
                              refundAmount: rma.requestedRefundAmount,
                            })
                          }
                          className="inline-flex items-center gap-1 min-h-[36px] px-3 bg-purple-800 hover:bg-purple-900 text-white font-bold cursor-pointer"
                        >
                          <DollarSign size={13} /> Authorize Refund ($
                          {Number(rma.requestedRefundAmount || 0).toFixed(2)})
                        </button>
                      )}

                    {rma.status !== "COMPLETED" && rma.status !== "REJECTED" && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          handleProcessRma(rma, { status: "REJECTED" })
                        }
                        className="inline-flex items-center gap-1 min-h-[36px] px-3 border border-red-300 text-red-700 bg-white font-bold cursor-pointer"
                      >
                        <XCircle size={13} /> Decline
                      </button>
                    )}

                    {rma.status === "APPROVED" && rma.resolutionType !== "REFUND" && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          handleProcessRma(rma, { status: "COMPLETED" })
                        }
                        className="inline-flex items-center gap-1 min-h-[36px] px-3 bg-emerald-700 text-white font-bold cursor-pointer"
                      >
                        <CheckCircle2 size={13} /> Mark Exchange Completed
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
