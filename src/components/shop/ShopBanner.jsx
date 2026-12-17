import React, { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { Link } from "react-router";
import { Flame } from "lucide-react";
import AutoSlideStrip from "../layout/common/AutoSlideStrip";
import { setShopOptions } from "../../slices/productSlice";
import { getStoredBanners } from "../../services/api";
import { getAllDepartments } from "../../utils/categoryTaxonomy";

const SHOP_BANNER_TABS = [
  { id: "all", label: "ALL", category: "" },
  { id: "dresses", label: "WOMEN'S DRESSES", category: "womens-dresses" },
  { id: "bags", label: "HANDBAGS", category: "womens-bags" },
  { id: "mens-shirts", label: "MEN'S SHIRTS", category: "mens-shirts" },
  { id: "mens-shoes", label: "FOOTWEAR", category: "mens-shoes" },
  { id: "watches", label: "WATCHES", category: "mens-watches" },
  { id: "fragrances", label: "FRAGRANCES", category: "fragrances" },
  { id: "sunglasses", label: "ACCESSORIES", category: "sunglasses" },
];

const ShopBanner = () => {
  const dispatch = useDispatch();
  const activeCategory = useSelector(
    (state) => state.Products.options.category
  );
  const [shopHeader, setShopHeader] = useState(
    () => getStoredBanners().shopHeader || {}
  );
  const departments = getAllDepartments(false);

  useEffect(() => {
    const handleUpdate = (e) => {
      if (e.detail?.shopHeader) {
        setShopHeader(e.detail.shopHeader);
      } else {
        setShopHeader(getStoredBanners().shopHeader || {});
      }
    };
    window.addEventListener("ummo:banners-updated", handleUpdate);
    return () =>
      window.removeEventListener("ummo:banners-updated", handleUpdate);
  }, []);

  const activeTab =
    SHOP_BANNER_TABS.find((t) => t.category === activeCategory) ||
    SHOP_BANNER_TABS[0];

  function handleSelectCategory(tab) {
    dispatch(setShopOptions({ category: tab.category }));
  }

  return (
    <div>
      <div className="bg-[#0D0E11] text-[#FAF9F7] border-b border-[#24262D] relative overflow-hidden">
        <div className="container mx-auto px-4 sm:px-6 py-7 sm:py-10 flex flex-col items-center justify-center text-center">
          <span className="hybrid-mono text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.2em] text-[#E8C496] mb-2">
            UOMO ATELIER · 194 VERIFIED SKUS
          </span>
          <h1 className="hybrid-serif font-bold text-2xl sm:text-4xl lg:text-[48px] text-[#FAF9F7] tracking-tight leading-tight">
            {activeTab.label === "ALL"
              ? shopHeader.title || "ALL COLLECTIONS"
              : activeTab.label}
          </h1>
          <ul className="flex justify-center flex-wrap gap-x-3 sm:gap-x-5 gap-y-1.5 mt-4 max-w-4xl">
            {SHOP_BANNER_TABS.map((item) => {
              const isSelected = activeCategory === item.category;
              return (
                <li
                  key={item.id}
                  onClick={() => handleSelectCategory(item)}
                  className={`hybrid-mono text-[10px] sm:text-xs tracking-[0.12em] whitespace-nowrap cursor-pointer relative pb-1 transition-colors after:content-[''] after:absolute after:bottom-0 after:left-0 after:h-[1.5px] after:bg-[#E8C496] after:transition-all after:duration-300 ${
                    isSelected
                      ? "text-[#FAF9F7] font-extrabold after:w-full"
                      : "text-[#A7A9B4] hover:text-white after:w-0 hover:after:w-2/3"
                  }`}
                >
                  {item.label}
                </li>
              );
            })}
          </ul>
        </div>
      </div>

      {/* Smooth Auto-Sliding Canonical Department Bar (Zero Scrollbar) */}
      <div className="container mt-4 px-2">
        <AutoSlideStrip
          ariaLabel="Department quick navigation"
          className="flex items-center gap-2 pb-2"
        >
          <Link
            to="/discounts"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#C32929] text-white text-xs font-bold whitespace-nowrap shadow-sm hover:bg-red-700 transition-colors"
          >
            <Flame size={13} />
            <span>Today&apos;s Deals</span>
          </Link>
          {departments.map((dept) => (
            <Link
              key={dept.slug}
              to={`/category/${dept.slug}`}
              className="px-3.5 py-2 rounded-full bg-gray-100 hover:bg-gray-900 hover:text-white text-gray-800 text-xs font-bold whitespace-nowrap transition-colors"
            >
              {dept.name}
            </Link>
          ))}
        </AutoSlideStrip>
      </div>
    </div>
  );
};

export default ShopBanner;
