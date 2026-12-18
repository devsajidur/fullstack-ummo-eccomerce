import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Minus,
  Package,
  Plus,
  RefreshCw,
  Search,
} from "lucide-react";
import toast from "react-hot-toast";
import Image from "../layout/common/Image";
import { classifyProductTaxonomy } from "../../utils/categoryTaxonomy";
import {
  adjustInventoryStepperWithServer,
  fetchInventoryMovementsWithServer,
} from "../../services/api";

export default function AdminInventoryTab({
  products = [],
  onUpdateProduct,
}) {
  const [filterMode, setFilterMode] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [customStockEdits, setCustomStockEdits] = useState({});
  const [reasonNote, setReasonNote] = useState("Mobile Admin Stepper");
  const [busyProductId, setBusyProductId] = useState("");
  const [movements, setMovements] = useState([]);
  const [loadingMovements, setLoadingMovements] = useState(false);

  const loadMovements = async () => {
    setLoadingMovements(true);
    try {
      const res = await fetchInventoryMovementsWithServer();
      setMovements(Array.isArray(res?.movements) ? res.movements : []);
    } catch {
      // ignore if offline
    } finally {
      setLoadingMovements(false);
    }
  };

  useEffect(() => {
    loadMovements();
  }, []);

  const stats = useMemo(() => {
    let inStock = 0;
    let lowStock = 0;
    let outOfStock = 0;
    let hiddenOrDraft = 0;
    products.forEach((p) => {
      const st = Number(p.stock ?? 0);
      if (p.isVisible === false || p.status === "draft") {
        hiddenOrDraft += 1;
      }
      if (st <= 0) {
        outOfStock += 1;
      } else if (st < 10) {
        lowStock += 1;
      } else {
        inStock += 1;
      }
    });
    return {
      total: products.length,
      inStock,
      lowStock,
      outOfStock,
      hiddenOrDraft,
    };
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      const st = Number(p.stock ?? 0);
      if (filterMode === "low" && (st <= 0 || st >= 10)) return false;
      if (filterMode === "out" && st > 0) return false;
      if (filterMode === "in" && st < 10) return false;
      if (
        filterMode === "hidden" &&
        p.isVisible !== false &&
        p.status !== "draft"
      ) {
        return false;
      }
      if (q) {
        const text = `${p.title || ""} ${p.sku || ""} ${
          p.category || ""
        }`.toLowerCase();
        if (!text.includes(q)) return false;
      }
      return true;
    });
  }, [products, filterMode, searchQuery]);

  const runAtomicStockMutation = async (product, { delta, targetStock }) => {
    const pid = String(product.id);
    if (busyProductId === pid) return;
    setBusyProductId(pid);
    const idempotencyKey = `inv-${pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    try {
      const res = await adjustInventoryStepperWithServer(
        {
          productId: pid,
          ...(delta !== undefined ? { delta: Number(delta) } : {}),
          ...(targetStock !== undefined
            ? { targetStock: Math.max(0, Math.round(Number(targetStock) || 0)) }
            : {}),
          reason: reasonNote,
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
      if (res?.movement) {
        setMovements((prev) => [res.movement, ...prev].slice(0, 100));
      }
      setCustomStockEdits((prev) => {
        const next = { ...prev };
        delete next[product.id];
        return next;
      });
      toast.success(
        `Atomic stock update: "${product.title}" → ${resolvedNewStock} units`
      );
    } catch (err) {
      toast.error(
        err?.response?.data?.error ||
          "Authorized server inventory update failed."
      );
    } finally {
      setBusyProductId("");
    }
  };

  const handleToggleVisibility = (product) => {
    const currentlyVisible =
      product.isVisible !== false && product.status !== "draft";
    const nextVisible = !currentlyVisible;
    if (typeof onUpdateProduct === "function") {
      onUpdateProduct({
        ...product,
        isVisible: nextVisible,
        status: nextVisible ? "active" : "draft",
      });
    }
    toast.success(
      nextVisible
        ? `"${product.title}" is now visible on the storefront`
        : `"${product.title}" moved to Draft / Hidden`
    );
  };

  return (
    <div className="space-y-6" data-testid="admin-inventory-tab">
      {/* Compact Stock Summary Filter Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
        {[
          {
            id: "all",
            label: "Total SKUs",
            count: stats.total,
            color: "border-l-[#121316] text-[#121316]",
          },
          {
            id: "in",
            label: "Healthy (10+)",
            count: stats.inStock,
            color: "border-l-[#142A22] text-[#142A22]",
          },
          {
            id: "low",
            label: "Low (<10)",
            count: stats.lowStock,
            color: "border-l-amber-500 text-amber-800",
          },
          {
            id: "out",
            label: "Sold Out (0)",
            count: stats.outOfStock,
            color: "border-l-[#C8231E] text-[#C8231E]",
          },
          {
            id: "hidden",
            label: "Draft / Hidden",
            count: stats.hiddenOrDraft,
            color: "border-l-slate-500 text-slate-700",
          },
        ].map((card) => (
          <button
            key={card.id}
            type="button"
            onClick={() => setFilterMode(card.id)}
            className={`text-left bg-white border border-[#E5E2DA] border-l-4 ${
              card.color
            } p-3 transition-all cursor-pointer ${
              filterMode === card.id ? "ring-2 ring-[#142A22]" : ""
            }`}
          >
            <span className="hybrid-mono text-[10px] font-bold uppercase tracking-wider text-[#64635E] block">
              {card.label}
            </span>
            <span className="hybrid-mono text-xl font-extrabold mt-0.5 block">
              {card.count}
            </span>
          </button>
        ))}
      </div>

      {/* Atomic Mobile-First SKU Steppers */}
      <div className="bg-white border border-[#E5E2DA] p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div className="relative flex-1 min-w-[200px] max-w-md">
            <Search
              size={15}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search SKU, product title, or category..."
              className="w-full min-h-[42px] pl-9 pr-3 border border-[#D8D5CC] text-xs outline-none focus:border-[#121316]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Stock adjustment reason"
              value={reasonNote}
              onChange={(e) => setReasonNote(e.target.value)}
              className="min-h-[42px] px-3 border border-[#D8D5CC] bg-[#FAF9F7] text-xs font-semibold"
            >
              <option value="Mobile Admin Stepper">Reason: Stepper Adjust</option>
              <option value="Warehouse Restock Intake">Reason: Restock Intake</option>
              <option value="Physical Cycle Count">Reason: Cycle Count</option>
              <option value="Quality Hold / Write-Off">Reason: Quality Hold</option>
            </select>
            <span className="hybrid-mono text-xs font-semibold text-[#64635E]">
              {filteredProducts.length} SKUs
            </span>
          </div>
        </div>

        <div className="divide-y divide-[#ECEAE3] max-h-[540px] overflow-y-auto">
          {filteredProducts.slice(0, 80).map((product) => {
            const stock = Number(product.stock ?? 0);
            const isVisible =
              product.isVisible !== false && product.status !== "draft";
            const tax = classifyProductTaxonomy(product);
            const editVal =
              customStockEdits[product.id] !== undefined
                ? customStockEdits[product.id]
                : stock;
            const isBusy = busyProductId === String(product.id);

            return (
              <div
                key={product.id}
                data-testid={`inventory-row-${product.id}`}
                className="py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Image
                    item={product}
                    src={product.thumbnail}
                    alt={product.title}
                    width={48}
                    height={48}
                    className="w-12 h-12 object-contain plinth-stone border border-[#E5E2DA] p-1 shrink-0 mix-blend-multiply"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-xs sm:text-sm font-bold text-[#121316] truncate">
                        {product.title}
                      </p>
                      <span className="hybrid-mono text-[10px] bg-[#FAF9F7] border border-[#E5E2DA] text-[#4A4945] px-1.5 py-0.5">
                        {product.sku || `SKU-${product.id}`}
                      </span>
                      {stock <= 0 ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-red-100 text-red-800 px-2 py-0.5">
                          <Archive size={10} /> Sold Out
                        </span>
                      ) : stock < 10 ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-amber-100 text-amber-900 px-2 py-0.5">
                          <AlertTriangle size={10} /> Low ({stock})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-[#E6F1EC] text-[#142A22] px-2 py-0.5">
                          <CheckCircle2 size={10} /> {stock} Units
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#64635E] mt-0.5">
                      {tax.departmentName} → {tax.subcategory} • $
                      {Number(product.price || 0).toFixed(2)} USD
                    </p>
                  </div>
                </div>

                {/* One-Thumb Atomic Mobile Stock Steppers (40px+ Touch Targets) */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <div className="inline-flex items-center border border-[#D8D5CC] bg-[#FAF9F7]">
                    <button
                      type="button"
                      disabled={isBusy || stock <= 0}
                      aria-label={`Decrease stock for ${product.title}`}
                      data-testid={`stepper-dec-${product.id}`}
                      onClick={() => runAtomicStockMutation(product, { delta: -1 })}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center bg-white hover:bg-gray-100 text-[#121316] font-extrabold disabled:opacity-40 cursor-pointer"
                    >
                      <Minus size={14} />
                    </button>
                    <span
                      data-testid={`stepper-count-${product.id}`}
                      className="hybrid-mono min-w-[44px] text-center text-xs font-extrabold text-[#121316] px-1"
                    >
                      {stock}
                    </span>
                    <button
                      type="button"
                      disabled={isBusy}
                      aria-label={`Increase stock for ${product.title}`}
                      data-testid={`stepper-inc-${product.id}`}
                      onClick={() => runAtomicStockMutation(product, { delta: 1 })}
                      className="min-w-[40px] min-h-[40px] flex items-center justify-center bg-[#142A22] hover:bg-[#0D0E11] text-white font-extrabold disabled:opacity-40 cursor-pointer"
                    >
                      <Plus size={14} />
                    </button>
                  </div>

                  <div className="flex items-center border border-[#D8D5CC] bg-white">
                    <input
                      type="number"
                      min="0"
                      aria-label={`Target stock quantity for ${product.title}`}
                      value={editVal}
                      onChange={(e) =>
                        setCustomStockEdits((prev) => ({
                          ...prev,
                          [product.id]: e.target.value,
                        }))
                      }
                      className="w-16 min-h-[40px] px-2 text-xs font-bold text-center outline-none"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() =>
                        runAtomicStockMutation(product, { targetStock: editVal })
                      }
                      className="min-h-[40px] px-3 bg-[#121316] text-white text-[11px] font-bold uppercase cursor-pointer disabled:opacity-50"
                    >
                      Set
                    </button>
                  </div>

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => runAtomicStockMutation(product, { delta: 10 })}
                    className="min-h-[40px] px-2.5 border border-[#D8D5CC] bg-white hover:bg-[#FAF9F7] text-xs font-bold text-[#142A22] inline-flex items-center gap-0.5 cursor-pointer"
                  >
                    +10
                  </button>

                  <button
                    type="button"
                    onClick={() => handleToggleVisibility(product)}
                    className={`min-h-[40px] px-3 text-xs font-bold inline-flex items-center gap-1 cursor-pointer border ${
                      isVisible
                        ? "bg-[#E6F1EC] text-[#142A22] border-[#142A22]/25"
                        : "bg-gray-100 text-gray-700 border-gray-300"
                    }`}
                  >
                    {isVisible ? <Eye size={13} /> : <EyeOff size={13} />}
                    <span>{isVisible ? "Active" : "Draft"}</span>
                  </button>
                </div>
              </div>
            );
          })}

          {filteredProducts.length === 0 && (
            <div className="py-12 text-center text-gray-500 text-xs">
              <Package size={32} className="mx-auto text-gray-300 mb-2" />
              No inventory items match the selected filter.
            </div>
          )}
        </div>
      </div>

      {/* Real Atomic Inventory Movement Audit History */}
      <div className="bg-white border border-[#E5E2DA] p-4 sm:p-6 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-[#121316] flex items-center gap-2">
            <Clock size={15} className="text-[#142A22]" />
            Atomic Stock Movement &amp; Audit History ({movements.length})
          </h3>
          <button
            type="button"
            onClick={loadMovements}
            className="inline-flex items-center gap-1 text-xs font-bold text-[#142A22] cursor-pointer"
          >
            <RefreshCw
              size={13}
              className={loadingMovements ? "animate-spin" : ""}
            />
            Refresh Ledger
          </button>
        </div>

        {movements.length === 0 ? (
          <p className="text-xs text-[#64635E]">
            Use any stock stepper above to record an atomic, idempotent stock
            movement in MongoDB.
          </p>
        ) : (
          <div className="max-h-64 overflow-y-auto divide-y divide-[#ECEAE3] text-xs">
            {movements.slice(0, 30).map((mov) => (
              <div
                key={mov.movementId}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2"
              >
                <div>
                  <span className="font-bold text-[#121316]">
                    {mov.productTitle}
                  </span>{" "}
                  <span className="hybrid-mono text-[11px] text-[#64635E]">
                    ({mov.variantKey || "parent"})
                  </span>{" "}
                  <span
                    className={`hybrid-mono font-extrabold px-1.5 py-0.5 text-[11px] ${
                      Number(mov.delta) >= 0
                        ? "bg-[#E6F1EC] text-[#142A22]"
                        : "bg-red-50 text-red-700"
                    }`}
                  >
                    {mov.previousStock} → {mov.newStock} (
                    {Number(mov.delta) >= 0 ? `+${mov.delta}` : mov.delta})
                  </span>
                  <span className="text-[11px] text-[#64635E] ml-2">
                    • {mov.reason} • {mov.actorEmail}
                  </span>
                </div>
                <span className="hybrid-mono text-[10px] text-[#64635E]">
                  {mov.occurredAt
                    ? new Date(mov.occurredAt).toLocaleString()
                    : ""}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
