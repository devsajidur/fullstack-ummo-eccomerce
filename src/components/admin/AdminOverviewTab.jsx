import React, { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import Image from "../layout/common/Image";
import {
  adjustInventoryStepperWithServer,
  fetchReturnsWithServer,
  getStoredDiscountCampaigns,
} from "../../services/api";
import { hasAdminPermissionClient } from "../../services/authSession";
import { getV5StudioCutout } from "../../utils/v5VisualGrammar";

const ORDER_STATUSES = [
  "PENDING",
  "PROCESSING",
  "SHIPPED",
  "DELIVERED",
  "CANCELLED",
];

const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

export default function AdminOverviewTab({
  authUser,
  metrics,
  campaignsOverride,
  orders = [],
  products = [],
  coupons = [],
  onNavigateTab,
  onUpdateOrderStatus,
  onUpdateProduct,
}) {
  const [returnRequests, setReturnRequests] = useState([]);
  const [busyProductId, setBusyProductId] = useState("");

  const canAdjustInventory = hasAdminPermissionClient(
    "inventory.update",
    authUser
  );
  const canViewReturns = hasAdminPermissionClient("returns.view", authUser);

  useEffect(() => {
    if (!canViewReturns || authUser?.isDemo) return undefined;
    let active = true;
    fetchReturnsWithServer()
      .then((res) => {
        if (active && Array.isArray(res?.returns)) {
          setReturnRequests(res.returns);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [canViewReturns, authUser?.isDemo]);

  const storedCampaigns = useMemo(() => getStoredDiscountCampaigns(), []);
  const campaigns = campaignsOverride ?? storedCampaigns;
  const activeCampaignsCount = campaigns.filter(
    (c) => c.active !== false
  ).length;

  const todayStats = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    let todaysOrders = 0;
    let todaysRevenue = 0;
    let awaitingFulfillment = 0;
    let unpaidOrders = 0;

    orders.forEach((o) => {
      const dateStr = o.date ? new Date(o.date).toISOString().slice(0, 10) : "";
      const isCancelled = o.status === "CANCELLED";
      const amt = Number(o.total ?? o.totalAmount ?? 0);
      if (dateStr === todayStr) {
        todaysOrders += 1;
        if (!isCancelled) todaysRevenue += amt;
      }
      if (o.status === "PENDING" || o.status === "PROCESSING") {
        awaitingFulfillment += 1;
      }
      if (!isCancelled && o.paymentStatus !== "PAID") {
        unpaidOrders += 1;
      }
    });

    return {
      todaysOrders,
      todaysRevenue,
      awaitingFulfillment,
      unpaidOrders,
    };
  }, [orders]);

  const pendingReturns = useMemo(
    () =>
      returnRequests.filter(
        (r) =>
          r.status === "REQUESTED" ||
          r.status === "APPROVED" ||
          r.status === "PENDING"
      ),
    [returnRequests]
  );

  const inventoryGlanceItems = useMemo(() => {
    if (!products.length) return [];
    const preferredIds = ["88", "173", "94", "174", "777"];
    const picked = [];
    const seen = new Set();

    // First include low-stock products requiring immediate attention
    products.forEach((p) => {
      const st = Number(p.stock ?? 0);
      if (picked.length < 2 && st >= 0 && st < 12 && !seen.has(String(p.id))) {
        picked.push(p);
        seen.add(String(p.id));
      }
    });

    // Fill up to 4 rows with flagship studio SKUs from the live catalog
    preferredIds.forEach((pid) => {
      if (picked.length >= 4 || seen.has(pid)) return;
      const found = products.find((p) => String(p.id) === pid);
      if (found) {
        picked.push(found);
        seen.add(pid);
      }
    });

    products.forEach((p) => {
      if (picked.length >= 4 || seen.has(String(p.id))) return;
      picked.push(p);
      seen.add(String(p.id));
    });

    return picked.slice(0, 4);
  }, [products]);

  const attentionQueue = useMemo(() => {
    const queue = [];

    orders
      .filter((o) => o.status === "PENDING" || o.status === "PROCESSING")
      .slice(0, 2)
      .forEach((o) => {
        const shortId = String(o.orderId || o.id).slice(-8);
        const amt = currency.format(Number(o.total ?? o.totalAmount ?? 0));
        queue.push({
          key: `ord-${o.orderId || o.id}`,
          title: `Order #${shortId}`,
          sub: `${o.status || "PENDING"} · ${amt}`,
          targetTab: "orders",
        });
      });

    pendingReturns.slice(0, 2).forEach((rma) => {
      const rmaCode = rma.returnId || rma.rmaId || rma.id || "";
      queue.push({
        key: `rma-${rmaCode}`,
        title: rmaCode ? `Return #${rmaCode}` : "Return request",
        sub: `Order #${String(rma.orderId || "").slice(-8)} · ${rma.status || "REQUESTED"}`,
        targetTab: "returns-shipping",
      });
    });

    const lowAndOut =
      Number(metrics.lowStockProducts || 0) +
      Number(metrics.outOfStockProducts || 0);
    if (lowAndOut > 0) {
      queue.push({
        key: "stock-threshold",
        title: `${lowAndOut} SKUs low or out of stock`,
        sub: `${metrics.lowStockProducts || 0} low · ${metrics.outOfStockProducts || 0} out of stock`,
        targetTab: "inventory",
      });
    }

    queue.push({
      key: "campaigns-coupons",
      title: `${activeCampaignsCount} active markdown campaigns`,
      sub: `${coupons.length} promo coupons configured`,
      targetTab: "discounts",
    });

    if (authUser?.isSuperOwner || authUser?.adminRole === "SUPER_OWNER") {
      queue.push({
        key: "rbac-governance",
        title: "Staff & Google RBAC governance",
        sub: "17 groups · 91 server-enforced permissions",
        targetTab: "staff-rbac",
      });
    }

    return queue.slice(0, 4);
  }, [
    orders,
    pendingReturns,
    metrics.lowStockProducts,
    metrics.outOfStockProducts,
    activeCampaignsCount,
    coupons.length,
    authUser?.isSuperOwner,
    authUser?.adminRole,
  ]);

  const handleQuickStepper = async (product, delta) => {
    const pid = String(product.id);
    if (!canAdjustInventory || authUser?.isDemo || busyProductId === pid) {
      return;
    }
    setBusyProductId(pid);
    const idempotencyKey = `ovw-${pid}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;

    try {
      const res = await adjustInventoryStepperWithServer(
        {
          productId: pid,
          delta,
          reason: "Overview quick stepper",
          idempotencyKey,
        },
        idempotencyKey
      );
      const resolvedNewStock = Number(res?.newStock ?? product.stock ?? 0);
      if (typeof onUpdateProduct === "function") {
        onUpdateProduct({
          ...product,
          ...(res?.product || {}),
          stock: resolvedNewStock,
        });
      }
      toast.success(`"${product.title}" stock → ${resolvedNewStock}`);
    } catch (err) {
      toast.error(
        err?.response?.data?.error || "Authorized stock adjustment failed."
      );
    } finally {
      setBusyProductId("");
    }
  };

  const lowAndOutTotal =
    Number(metrics.lowStockProducts || 0) +
    Number(metrics.outOfStockProducts || 0);
  const pendingActionTotal =
    todayStats.awaitingFulfillment + pendingReturns.length;

  return (
    <div className="space-y-5">
      {/* V5 Dark Forest Objective Banner (#153a2c + #d8fb77 Lime CTA) */}
      <section className="relative overflow-hidden bg-[#153a2c] text-[#f4f7f2] p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
        <span
          aria-hidden="true"
          className="pointer-events-none select-none absolute right-2 -bottom-14 v5-serif italic text-[175px] sm:text-[210px] leading-none text-white/[0.04]"
        >
          U
        </span>

        <div className="relative z-10 max-w-[490px]">
          <span className="block text-xs font-bold uppercase tracking-[0.13em] text-[#b5d9a8]">
            Today&apos;s Objective
          </span>
          <h2 className="v5-serif text-[30px] sm:text-[36px] font-normal leading-[1.06] tracking-[-0.02em] text-white mt-2">
            Make every move count.
          </h2>
          <p className="text-sm sm:text-[15px] text-white/80 mt-2 leading-relaxed">
            See what needs attention, act quickly and keep the details under
            control.
          </p>
        </div>

        <button
          type="button"
          onClick={() => onNavigateTab("orders")}
          className="relative z-10 self-start sm:self-center inline-flex items-center gap-2 rounded-full bg-[#d8fb77] hover:bg-[#e5ff9c] text-[#11251c] px-5 py-3 text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.09em] transition-colors cursor-pointer shrink-0"
        >
          <span>Review Orders</span>
          <span aria-hidden="true">↗</span>
        </button>
      </section>

      {/* V5 4-Column Measured-Serif KPI Strip (100% Live Store Metrics) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <KpiCard
          title="Orders to review"
          value={String(todayStats.awaitingFulfillment).padStart(2, "0")}
          sub={`${metrics.totalOrders || 0} total · ${currency.format(
            metrics.totalRevenue || 0
          )}`}
          onClick={() => onNavigateTab("orders")}
        />
        <KpiCard
          title="Items low on stock"
          value={String(lowAndOutTotal).padStart(2, "0")}
          sub={`${metrics.totalProducts || 0} active catalog SKUs`}
          onClick={() => onNavigateTab("inventory")}
        />
        <KpiCard
          title="Pending requests"
          value={String(pendingActionTotal).padStart(2, "0")}
          sub={`${pendingReturns.length} RMA · ${todayStats.unpaidOrders} unpaid`}
          onClick={() => onNavigateTab("returns-shipping")}
        />
        <KpiCard
          title="Permission controls"
          value="91"
          sub="17 RBAC groups · Fail-closed"
          onClick={() =>
            onNavigateTab(
              authUser?.isSuperOwner || authUser?.adminRole === "SUPER_OWNER"
                ? "staff-rbac"
                : "orders"
            )
          }
        />
      </div>

      {/* V5 Split Operational Workspace: "Inventory at a glance" + "Needs attention." */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.4fr_1fr] gap-4">
        {/* Left Panel: Inventory at a glance */}
        <section className="bg-white border border-[#dee5db] p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3 mb-3">
            <h2 className="v5-serif text-[24px] sm:text-[27px] font-normal tracking-[-0.02em] text-[#131d18]">
              Inventory at a glance
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab("inventory")}
              className="border border-[#d1dbd2] hover:border-[#17291f] bg-white px-3.5 py-1.5 rounded-[7px] text-xs font-bold uppercase tracking-[0.06em] text-[#17291f] transition-colors cursor-pointer shrink-0"
            >
              View All ↗
            </button>
          </div>

          <div className="divide-y divide-[#edf1eb]">
            {inventoryGlanceItems.map((product) => {
              const cutoutSrc = getV5StudioCutout(product);
              const stockVal = Math.max(0, Number(product.stock ?? 0));
              const isBusy = busyProductId === String(product.id);
              const stockLabel =
                stockVal <= 0
                  ? "Out of stock"
                  : stockVal < 10
                    ? "Low stock"
                    : "Live stock";

              return (
                <div
                  key={product.id}
                  className="py-3.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-[54px] h-[54px] rounded-[8px] bg-[#dcebe0] p-1.5 flex items-center justify-center shrink-0 overflow-hidden">
                      <Image
                        item={product}
                        src={cutoutSrc || product.thumbnail}
                        alt={product.title}
                        width={48}
                        height={48}
                        className={`w-full h-full object-contain ${
                          cutoutSrc ? "" : "mix-blend-multiply"
                        }`}
                      />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm sm:text-[15px] font-bold text-[#131d18] truncate">
                        {product.title}
                      </p>
                      <p className="text-xs sm:text-[13px] text-[#5e6a63] mt-0.5 truncate">
                        SKU #{product.id} · {stockLabel}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={!canAdjustInventory || isBusy || stockVal <= 0}
                      aria-label={`Decrease stock for ${product.title}`}
                      onClick={() => handleQuickStepper(product, -1)}
                      className="w-[34px] h-[34px] rounded-[7px] border border-[#d1dbd2] bg-white hover:bg-[#f3f6f2] text-[#131d18] text-base font-bold flex items-center justify-center disabled:opacity-40 cursor-pointer"
                    >
                      −
                    </button>
                    <span className="min-w-[28px] text-center text-sm font-extrabold text-[#131d18]">
                      {stockVal}
                    </span>
                    <button
                      type="button"
                      disabled={!canAdjustInventory || isBusy}
                      aria-label={`Increase stock for ${product.title}`}
                      onClick={() => handleQuickStepper(product, 1)}
                      className="w-[34px] h-[34px] rounded-[7px] border border-[#d1dbd2] bg-white hover:bg-[#f3f6f2] text-[#131d18] text-base font-bold flex items-center justify-center disabled:opacity-40 cursor-pointer"
                    >
                      +
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right Panel: Needs attention. */}
        <section className="bg-white border border-[#dee5db] p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3 mb-3">
            <h2 className="v5-serif text-[24px] sm:text-[27px] font-normal tracking-[-0.02em] text-[#131d18]">
              Needs attention.
            </h2>
            <button
              type="button"
              onClick={() => onNavigateTab("orders")}
              className="border border-[#d1dbd2] hover:border-[#17291f] bg-white px-3.5 py-1.5 rounded-[7px] text-xs font-bold uppercase tracking-[0.06em] text-[#17291f] transition-colors cursor-pointer shrink-0"
            >
              See Queue ↗
            </button>
          </div>

          <div className="divide-y divide-[#edf1eb]">
            {attentionQueue.map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => onNavigateTab(item.targetTab)}
                className="w-full py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#f8faf7] transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-sm sm:text-[15px] font-bold text-[#131d18] truncate">
                    {item.title}
                  </p>
                  <p className="text-xs sm:text-[13px] text-[#5e6a63] mt-0.5 truncate">
                    {item.sub}
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className="text-sm font-bold text-[#355346] shrink-0"
                >
                  ↗
                </span>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Live Customer Orders Ledger — Mobile Cards (<768px) & Table (>=768px) */}
      <section className="bg-white border border-[#dee5db] p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <span className="block text-xs font-bold uppercase tracking-[0.12em] text-[#525e57]">
              Live Order Ledger
            </span>
            <h2 className="v5-serif text-[22px] sm:text-[26px] text-[#131d18] mt-0.5">
              Recent customer orders.
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab("orders")}
            className="border border-[#d1dbd2] hover:border-[#17291f] bg-white px-3.5 py-1.5 rounded-[7px] text-xs font-bold uppercase tracking-[0.06em] text-[#17291f] cursor-pointer"
          >
            View All ({orders.length}) ↗
          </button>
        </div>

        {orders.length === 0 ? (
          <p className="text-sm text-[#5e6a63] py-6 text-center">
            No orders recorded yet. Verified storefront orders appear here in
            real time.
          </p>
        ) : (
          <>
            {/* Mobile Order Cards (< 768px) */}
            <div className="md:hidden space-y-3">
              {orders.slice(0, 5).map((order) => {
                const items = Array.isArray(order.OrderItems)
                  ? order.OrderItems
                  : Object.values(order.OrderItems || {});
                const paymentStatus =
                  order.paymentStatus ||
                  (order.paymentMethod === "sslcommerz" ||
                  order.paymentMethod === "stripe"
                    ? "INITIATED"
                    : "PENDING");

                return (
                  <div
                    key={`mob-${order.userUid || "guest"}-${order.orderId || order.id}`}
                    className="border border-[#dee5db] p-3.5 bg-[#f9fbf8] space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-bold text-[#131d18]">
                        #{String(order.orderId || order.id).slice(-8)}
                      </span>
                      <span
                        className={`text-xs font-bold uppercase px-2.5 py-0.5 rounded-full ${
                          paymentStatus === "PAID"
                            ? "bg-[#e1f1e6] text-[#14532d]"
                            : "bg-amber-100 text-amber-900"
                        }`}
                      >
                        {paymentStatus}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-sm">
                      <div className="min-w-0">
                        <p className="font-semibold text-[#131d18] truncate">
                          {order.username || order.customerName || "Customer"}
                        </p>
                        <p className="text-xs text-[#5e6a63] truncate">
                          {order.email}
                        </p>
                      </div>
                      <span className="text-sm sm:text-base font-extrabold text-[#131d18] shrink-0">
                        {currency.format(
                          Number(order.total ?? order.totalAmount ?? 0)
                        )}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#e5ece3]">
                      <div className="flex items-center gap-1.5">
                        {items.slice(0, 3).map((it, idx) => (
                          <Image
                            key={idx}
                            item={it}
                            src={
                              it.productImageSnapshot ||
                              it.thumbnail ||
                              it.image
                            }
                            alt={it.productNameSnapshot || it.title || "Item"}
                            width={32}
                            height={32}
                            className="w-8 h-8 object-contain rounded-[6px] border border-[#dee5db] bg-white shrink-0"
                          />
                        ))}
                      </div>
                      <select
                        aria-label={`Order status for ${order.orderId || order.id}`}
                        value={order.status || "PENDING"}
                        onChange={(e) =>
                          onUpdateOrderStatus(order, e.target.value)
                        }
                        className="h-9 border border-[#cfd9cf] rounded-[7px] px-2.5 text-xs sm:text-sm font-bold bg-white text-[#131d18] cursor-pointer"
                      >
                        {ORDER_STATUSES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table (>= 768px) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#e5ece3] text-xs font-bold uppercase tracking-[0.1em] text-[#5e6a63]">
                    <th className="py-3 pr-4">Order</th>
                    <th className="py-3 pr-4">Customer</th>
                    <th className="py-3 pr-4">Objects</th>
                    <th className="py-3 pr-4">Date</th>
                    <th className="py-3 pr-4">Total</th>
                    <th className="py-3 pr-4">Payment</th>
                    <th className="py-3 text-right">Fulfillment</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf1eb]">
                  {orders.slice(0, 6).map((order) => {
                    const items = Array.isArray(order.OrderItems)
                      ? order.OrderItems
                      : Object.values(order.OrderItems || {});
                    const paymentStatus =
                      order.paymentStatus ||
                      (order.paymentMethod === "sslcommerz" ||
                      order.paymentMethod === "stripe"
                        ? "INITIATED"
                        : "PENDING");

                    return (
                      <tr
                        key={`${order.userUid || "guest"}-${
                          order.orderId || order.id
                        }`}
                      >
                        <td className="py-3.5 pr-4 font-mono text-sm font-bold text-[#131d18]">
                          #{String(order.orderId || order.id).slice(-8)}
                        </td>
                        <td className="py-3.5 pr-4">
                          <p className="font-semibold text-[#131d18] text-sm">
                            {order.username || "Customer"}
                          </p>
                          <p className="text-xs text-[#5e6a63]">
                            {order.email}
                          </p>
                        </td>
                        <td className="py-3.5 pr-4">
                          <div className="flex items-center gap-1.5">
                            {items.slice(0, 3).map((it, idx) => (
                              <Image
                                key={idx}
                                item={it}
                                src={
                                  it.productImageSnapshot ||
                                  it.thumbnail ||
                                  it.image
                                }
                                alt={
                                  it.productNameSnapshot || it.title || "Item"
                                }
                                width={34}
                                height={34}
                                className="w-8 h-8 object-contain rounded-[6px] border border-[#dee5db] bg-[#f4f7f3] shrink-0"
                              />
                            ))}
                            {items.length > 3 && (
                              <span className="text-xs font-semibold text-[#5e6a63]">
                                +{items.length - 3}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3.5 pr-4 text-sm text-[#5e6a63]">
                          {order.date
                            ? new Date(order.date).toLocaleDateString()
                            : "N/A"}
                        </td>
                        <td className="py-3.5 pr-4 text-sm font-bold text-[#131d18]">
                          {currency.format(
                            Number(order.total ?? order.totalAmount ?? 0)
                          )}
                        </td>
                        <td className="py-3.5 pr-4">
                          <span
                            className={`text-xs font-bold uppercase px-2.5 py-0.5 rounded-full ${
                              paymentStatus === "PAID"
                                ? "bg-[#e1f1e6] text-[#14532d]"
                                : "bg-amber-100 text-amber-900"
                            }`}
                          >
                            {paymentStatus}
                          </span>
                        </td>
                        <td className="py-3.5 text-right">
                          <select
                            aria-label={`Order status for ${
                              order.orderId || order.id
                            }`}
                            value={order.status || "PENDING"}
                            onChange={(e) =>
                              onUpdateOrderStatus(order, e.target.value)
                            }
                            className="border border-[#cfd9cf] rounded-[7px] px-3 py-1.5 text-xs sm:text-sm font-bold bg-white text-[#131d18] cursor-pointer"
                          >
                            {ORDER_STATUSES.map((st) => (
                              <option key={st} value={st}>
                                {st}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

function KpiCard({ title, value, sub, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="text-left bg-white border border-[#dee5db] hover:border-[#153a2c] p-4 sm:p-5 transition-colors cursor-pointer"
    >
      <span className="block text-xs font-bold uppercase tracking-[0.11em] text-[#5c6860]">
        {title}
      </span>
      <span className="block v5-serif text-[34px] sm:text-[38px] leading-none text-[#131d18] mt-3">
        {value}
      </span>
      <span className="block text-xs sm:text-[13px] text-[#5e6a63] mt-2 truncate">
        {sub}
      </span>
    </button>
  );
}
