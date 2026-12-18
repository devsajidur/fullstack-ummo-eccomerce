import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import Product from "../common/Product";
import { useDispatch, useSelector } from "react-redux";
import { Allitem } from "../../../slices/AllProductSlice";
import {
  fetchCatalogProducts,
  getInitialCatalogSnapshot,
} from "../../../services/api";
import { useLocalization } from "../../../i18n/LocalizationContext";

// Priority V5 showcase IDs — resolved strictly from authoritative catalog records
const CURATED_SHOWCASE_IDS = [
  "88",
  "174",
  "94",
  "181",
  "91",
  "173",
  "101",
  "98",
  "177",
  "90",
  "7",
  "85",
];

const V5_FILTER_TABS = [
  { id: "curated", label: "Curated Edit" },
  { id: "sneakers", label: "Sneakers" },
  { id: "fashion", label: "Fashion" },
  { id: "leather", label: "Leather & Bags" },
  { id: "timepieces", label: "Timepieces" },
];

const TrendyProducts = () => {
  const { t, lang } = useLocalization();
  const [activeFilter, setActiveFilter] = useState("curated");
  const reduxProducts = useSelector((state) => state.AllProduct.Products);
  const [localProducts, setLocalProducts] = useState(() =>
    getInitialCatalogSnapshot()
  );
  const [expanded, setExpanded] = useState(false);
  const dispatch = useDispatch();

  useEffect(() => {
    if (reduxProducts?.length >= 8) return;
    fetchCatalogProducts(200)
      .then((list) => {
        setLocalProducts(list);
        dispatch(Allitem(list));
      })
      .catch(() => {});
  }, [dispatch, reduxProducts?.length]);

  const products = useMemo(() => {
    const raw = reduxProducts?.length ? reduxProducts : localProducts;
    return (raw || []).filter((p) => p && p.isVisible !== false);
  }, [reduxProducts, localProducts]);

  const displayedProducts = useMemo(() => {
    if (activeFilter === "curated") {
      const byId = new Map(products.map((p) => [String(p.id), p]));
      const ordered = CURATED_SHOWCASE_IDS.map((id) => byId.get(id)).filter(
        Boolean
      );
      const rest = products.filter(
        (p) => !CURATED_SHOWCASE_IDS.includes(String(p.id))
      );
      const combined = [...ordered, ...rest];
      return combined.slice(0, expanded ? 12 : 8);
    }

    const filtered = products.filter((item) => {
      const cat = String(item.category || "").toLowerCase();
      if (activeFilter === "sneakers") return cat.includes("shoe");
      if (activeFilter === "fashion")
        return (
          cat.includes("dress") ||
          cat.includes("shirt") ||
          cat.includes("top")
        );
      if (activeFilter === "leather") return cat.includes("bag");
      if (activeFilter === "timepieces") return cat.includes("watch");
      return true;
    });
    return filtered.slice(0, expanded ? 12 : 8);
  }, [products, activeFilter, expanded]);

  return (
    <section className="py-12 sm:py-16 lg:py-20 bg-[#faf9f5] px-3.5 sm:px-6 lg:px-12 overflow-x-hidden">
      <div className="max-w-[1440px] mx-auto">
        {/* V5 Editorial Section Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6 sm:mb-8">
          <div>
            <span className="v5-micro text-[#171a19]">
              {t("home.v5NewForms", "01 — THE NEW FORMS")}
            </span>
            {lang === "bn" ? (
              <h2 className="v5-display text-[38px] sm:text-[52px] lg:text-[64px] text-[#171a19] mt-2">
                নজরকাড়া <em className="italic text-[#155c42]">সংগ্রহ।</em>
              </h2>
            ) : (
              <h2 className="v5-display text-[42px] sm:text-[56px] lg:text-[68px] text-[#171a19] mt-1.5">
                Worth a second <em className="italic">look.</em>
              </h2>
            )}
          </div>
          <p className="hidden sm:block text-sm text-[#545c56] max-w-[340px] leading-relaxed">
            {t(
              "home.v5FormsDesc",
              "A catalogue of character. Every piece has its own story, verified pricing, and space to shine."
            )}
          </p>
        </div>

        {/* Tactile Filter Chips */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-2 mb-6">
          {V5_FILTER_TABS.map((tab) => {
            const isActive = activeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveFilter(tab.id);
                  setExpanded(false);
                }}
                className={`shrink-0 px-4 py-2.5 rounded-full text-xs sm:text-[13px] font-extrabold tracking-wide transition-colors cursor-pointer border ${
                  isActive
                    ? "bg-[#172a23] text-white border-[#172a23]"
                    : "bg-[#f0eee9] text-[#40443c] border-[#e3e1dd] hover:border-[#172a23]"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* 2-Col Mobile / 4-Col Desktop V5 Object Grid */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 lg:gap-5">
          {displayedProducts.map((item, idx) => (
            <Product item={item} key={item.id} priority={idx < 4} />
          ))}
        </div>

        <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="px-5 py-3 rounded-full border border-[#171a19] text-[#171a19] hover:bg-[#171a19] hover:text-white text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.08em] transition-colors cursor-pointer"
          >
            {expanded ? "Show fewer objects" : "Load more objects"}
          </button>
          <Link
            to="/shop"
            className="px-6 py-3 rounded-full bg-[#17291f] hover:bg-[#155c42] text-white text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.08em] inline-flex items-center gap-2 transition-colors"
          >
            <span>{t("home.exploreFullArchive", "Explore all 194+ objects")}</span>
            <span aria-hidden="true">↗</span>
          </Link>
        </div>
      </div>
    </section>
  );
};

export default TrendyProducts;
