import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { ArrowRight, Flame } from "lucide-react";
import Container from "../common/Container";
import AutoSlideStrip from "../common/AutoSlideStrip";
import Product from "../common/Product";
import {
  getInitialCatalogSnapshot,
  initStoreConfigSync,
} from "../../../services/api";
import { getProductDiscountState } from "../../../utils/discountTimer";
import { matchesDepartmentFilter } from "../../../utils/categoryTaxonomy";
import { useLocalization } from "../../../i18n/LocalizationContext";

const BestDealsSection = () => {
  const { t } = useLocalization();
  const [products, setProducts] = useState(() => getInitialCatalogSnapshot());
  const [activeDept, setActiveDept] = useState("all");

  useEffect(() => {
    let active = true;
    const unsub = initStoreConfigSync((updated) => {
      if (active && Array.isArray(updated)) {
        setProducts(updated);
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const topDeals = useMemo(() => {
    return products
      .filter((p) => p && p.isVisible !== false && p.status !== "draft")
      .map((p) => ({
        product: p,
        ds: getProductDiscountState(p),
      }))
      .filter(({ product, ds }) => {
        if (!ds.isDiscountActive) return false;
        if (activeDept !== "all") {
          return matchesDepartmentFilter(product, activeDept);
        }
        return true;
      })
      .sort(
        (a, b) =>
          b.ds.discountPercentage - a.ds.discountPercentage ||
          b.ds.savingsAmount - a.ds.savingsAmount
      )
      .slice(0, 8);
  }, [products, activeDept]);

  if (topDeals.length === 0 && activeDept === "all") {
    return null;
  }

  const filterTabs = [
    { slug: "all", label: t("discounts.allDepartments", "All Deals") },
    { slug: "women", label: t("dept.women", "Women") },
    { slug: "men", label: t("dept.men", "Men") },
    { slug: "kids", label: t("dept.kids", "Kids") },
    { slug: "beauty", label: t("dept.beauty", "Beauty") },
  ];

  return (
    <section
      className="py-12 sm:py-16 px-3.5 sm:px-6 lg:px-12 bg-[#f7f7f3] border-t border-[#e8e7e1]"
      data-testid="best-deals-section"
    >
      <Container>
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
          <div>
            <span className="v5-micro text-[#155c42] flex items-center gap-1.5 mb-2">
              <Flame size={13} />
              05 — CONSIDERED MARKDOWNS
            </span>
            <h2 className="v5-display text-[36px] sm:text-[46px] text-[#171a19]">
              {t("discounts.bestDealsTitle", "Selected")}{" "}
              <em className="italic">savings.</em>
            </h2>
            <p className="text-sm text-[#575d58] mt-1.5">
              {t(
                "discounts.bestDealsSubtitle",
                "Verified markdowns across our archive — transparent USD pricing and live stock."
              )}
            </p>
          </div>

          <Link
            to="/discounts"
            className="inline-flex items-center justify-center gap-2 px-5 min-h-[44px] rounded-full bg-[#17291f] hover:bg-[#155c42] text-white text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.08em] transition-colors self-start md:self-auto"
          >
            <span>{t("discounts.viewAll", "View All Discounts")}</span>
            <ArrowRight size={15} />
          </Link>
        </div>

        {/* Smooth Auto-Sliding Department Filter Pills (Zero Scrollbar) */}
        <AutoSlideStrip
          ariaLabel="Best deals department filters"
          className="flex items-center gap-2 pb-3 mb-5"
        >
          {filterTabs.map((tab) => (
            <button
              key={tab.slug}
              type="button"
              onClick={() => setActiveDept(tab.slug)}
              className={`px-4 py-2.5 rounded-full text-xs sm:text-[13px] font-bold whitespace-nowrap transition-colors cursor-pointer ${
                activeDept === tab.slug
                  ? "bg-[#17291f] text-white"
                  : "bg-white border border-[#deded7] text-[#353a38] hover:border-[#17291f]"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </AutoSlideStrip>

        {/* Deals Product Grid (Clean cards, no countdown timers per Gate 6) */}
        <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-4 gap-3 sm:gap-5">
          {topDeals.map(({ product }) => (
            <Product
              key={product.id}
              item={product}
              id={product.id}
              productImage={product.thumbnail}
              productCatagory={product.category}
              productTitle={product.title}
              productPrice={product.price}
              discountBadge={product.discountPercentage}
            />
          ))}
        </div>
      </Container>
    </section>
  );
};

export default BestDealsSection;
