import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { GitCompare, Trash2, X } from "lucide-react";
import {
  clearComparedProducts,
  getComparedProducts,
  subscribeCompareChanges,
  toggleProductInCompare,
} from "../../utils/smartSearchAndCompare";

export default function ProductCompareDrawer({
  defaultExpanded = false,
  onCloseExternal,
}) {
  const navigate = useNavigate();
  const [items, setItems] = useState(() => getComparedProducts());
  const [expanded, setExpanded] = useState(Boolean(defaultExpanded));

  const closeModal = () => {
    setExpanded(false);
    if (typeof onCloseExternal === "function") {
      onCloseExternal();
    }
  };

  useEffect(() => {
    return subscribeCompareChanges((next) => {
      setItems(next);
      if (next.length === 0) closeModal();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!items || items.length === 0) return null;

  return (
    <>
      {!expanded && (
        <div
          data-testid="compare-floating-pill"
          className="fixed bottom-20 lg:bottom-6 left-4 z-40 flex items-center gap-2 bg-white border border-gray-300 shadow-xl rounded-full pl-3.5 pr-2 py-1.5 text-sm"
        >
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="inline-flex items-center gap-1.5 font-bold text-gray-900 cursor-pointer"
          >
            <GitCompare size={14} />
            Compare ({items.length})
          </button>
          <button
            type="button"
            aria-label="Clear compared products"
            onClick={() => clearComparedProducts()}
            className="p-1 rounded-full text-gray-400 hover:text-red-600 cursor-pointer"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {expanded && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Product Comparison Matrix"
          data-testid="compare-modal"
          className="fixed inset-0 z-50 bg-black/55 flex items-end sm:items-center justify-center p-3"
        >
          <div className="bg-white w-full max-w-4xl rounded-2xl p-5 shadow-2xl border border-gray-200 max-h-[88dvh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <h3 className="text-base font-bold text-gray-900 flex items-center gap-2">
                <GitCompare size={17} /> Side-by-Side Product Comparison ({items.length}/4)
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => clearComparedProducts()}
                  className="inline-flex items-center gap-1 text-sm text-red-600 font-semibold hover:underline cursor-pointer"
                >
                  <Trash2 size={13} /> Clear All
                </button>
                <button
                  type="button"
                  aria-label="Close comparison modal"
                  onClick={closeModal}
                  className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm border-collapse">
                <thead>
                  <tr className="border-b border-gray-200">
                    <th className="p-2.5 text-gray-500 w-32">Attribute</th>
                    {items.map((p) => (
                      <th key={p.id} className="p-2.5 min-w-[160px] align-top">
                        <div className="flex flex-col gap-2">
                          {p.thumbnail && (
                            <img
                              src={p.thumbnail}
                              alt={p.title}
                              width={72}
                              height={72}
                              className="w-18 h-18 object-contain bg-gray-50 rounded-lg border border-gray-100"
                            />
                          )}
                          <span className="font-bold text-gray-900 line-clamp-2">
                            {p.title}
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                closeModal();
                                navigate(`/shop/${p.id}`);
                              }}
                              className="bg-gray-900 text-white px-2.5 py-1 rounded font-semibold cursor-pointer"
                            >
                              View
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleProductInCompare(p)}
                              className="text-gray-400 hover:text-red-600 cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  <tr>
                    <td className="p-2.5 font-semibold text-gray-600">Price (USD)</td>
                    {items.map((p) => {
                      const pct = Number(p.discountPercentage || 0);
                      const eff =
                        pct > 0
                          ? (Number(p.price) * (1 - pct / 100)).toFixed(2)
                          : Number(p.price).toFixed(2);
                      return (
                        <td key={p.id} className="p-2.5 font-bold text-gray-900">
                          ${eff} USD {pct > 0 ? `(-${pct}%)` : ""}
                        </td>
                      );
                    })}
                  </tr>
                  <tr>
                    <td className="p-2.5 font-semibold text-gray-600">Availability</td>
                    {items.map((p) => (
                      <td key={p.id} className="p-2.5">
                        {Number(p.stock) > 0 ? (
                          <span className="text-emerald-700 font-semibold">
                            In Stock ({p.stock})
                          </span>
                        ) : (
                          <span className="text-red-600 font-semibold">Out of Stock</span>
                        )}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="p-2.5 font-semibold text-gray-600">Brand / Category</td>
                    {items.map((p) => (
                      <td key={p.id} className="p-2.5">
                        {p.brand} • {p.category}
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="p-2.5 font-semibold text-gray-600">Rating</td>
                    {items.map((p) => (
                      <td key={p.id} className="p-2.5">
                        ★ {Number(p.rating || 4.5).toFixed(1)} / 5.0
                      </td>
                    ))}
                  </tr>
                  <tr>
                    <td className="p-2.5 font-semibold text-gray-600">Warranty</td>
                    {items.map((p) => (
                      <td key={p.id} className="p-2.5 text-gray-600">
                        {p.warrantyInfo}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
