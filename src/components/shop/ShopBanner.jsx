import React, { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { Link, useSearchParams } from "react-router";
import { setShopOptions } from "../../slices/productSlice";
import { getStoredBanners } from "../../services/api";
import { getAllDepartments } from "../../utils/categoryTaxonomy";
import { useLocalization } from "../../i18n/LocalizationContext";

const V5_SHOP_CHIPS = [
  { id: "all", label: "All", category: "" },
  { id: "sneakers", label: "Sneakers", category: "mens-shoes" },
  { id: "fashion", label: "Fashion", category: "womens-dresses" },
  { id: "leather", label: "Leather goods", category: "womens-bags" },
  { id: "timepieces", label: "Timepieces", category: "mens-watches" },
  { id: "technology", label: "Technology", category: "mobile-accessories" },
  { id: "fragrance", label: "Fragrance", category: "fragrances" },
  { id: "mens-shirts", label: "Shirting", category: "mens-shirts" },
];

const ShopBanner = () => {
  const dispatch = useDispatch();
  const [, setSearchParams] = useSearchParams();
  const { t, lang } = useLocalization();
  const activeCategory = useSelector(
    (state) => state.Products.options.category
  );
  const filteredList = useSelector((state) => state.Products.filter) || [];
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

  function handleSelectChip(chip) {
    dispatch(setShopOptions({ category: chip.category }));
    if (chip.category) {
      setSearchParams({ category: chip.category });
    } else {
      setSearchParams({});
    }
  }

  const countDisplay = String(filteredList.length || 194).padStart(2, "0");

  return (
    <div className="bg-[#fffefa]">
      {/* V5 Cool Silver/Cyan Object Discovery Hero */}
      <section className="relative overflow-hidden bg-[#d1dce3] text-[#171a19] min-h-[340px] sm:min-h-[380px]">
        <div className="max-w-[1600px] mx-auto grid grid-cols-1 lg:grid-cols-[54%_46%] min-h-[340px] sm:min-h-[380px]">
          <div className="relative z-10 px-5 sm:px-9 lg:pl-16 xl:pl-20 py-9 sm:py-12 lg:py-14 flex flex-col justify-between">
            <span className="v5-micro text-[#2c4043]">
              THE COLLECTED EDIT / 001—{countDisplay}
            </span>

            <div className="my-4 sm:my-6">
              {shopHeader?.isCustomEdited && shopHeader?.title ? (
                <h1 className="v5-display text-[48px] sm:text-[72px] lg:text-[96px] text-[#171a19]">
                  {shopHeader.title}
                </h1>
              ) : lang === "bn" ? (
                <h1 className="v5-display text-[42px] sm:text-[62px] lg:text-[82px] text-[#171a19]">
                  খুঁজে নিন <em className="italic text-[#315d58]">পরবর্তী আইকন।</em>
                </h1>
              ) : (
                <h1 className="v5-display text-[56px] xs:text-[64px] sm:text-[84px] lg:text-[108px] leading-[0.82] tracking-[-0.09em] text-[#171a19]">
                  Find your
                  <br />
                  <em className="italic text-[#315d58]">next icon.</em>
                </h1>
              )}
            </div>

            <p className="text-xs sm:text-[13px] text-[#354a4d] max-w-[320px] leading-relaxed">
              {t(
                "shop.v5Subtitle",
                "Objects that refuse to blend in. Explore curated silhouettes, considered details, and verified pieces."
              )}
            </p>
          </div>

          <div className="relative min-h-[190px] sm:min-h-[230px] lg:min-h-full flex items-center justify-end pr-4 sm:pr-10">
            <Link
              to="/shop/174"
              aria-label="Explore Prada Saffiano Luxe Handbag"
              className="w-[68%] sm:w-[60%] lg:w-[82%] max-w-[430px] h-[200px] sm:h-[260px] lg:h-[95%] flex items-center justify-center"
            >
              <img
                src="/images/v5/p174.webp"
                alt="Prada Saffiano Luxe Handbag featured object"
                width={420}
                height={360}
                loading="eager"
                fetchPriority="high"
                className="w-full h-full object-contain -rotate-[14deg] drop-shadow-[0_27px_21px_rgba(12,25,29,0.28)] hover:scale-105 transition-transform duration-300"
              />
            </Link>
          </div>
        </div>
      </section>

      {/* V5 Tactile Filter Zone & Department Pills */}
      <div className="max-w-[1440px] mx-auto px-3.5 sm:px-6 lg:px-10 pt-7 pb-2 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
        <span className="v5-micro text-[#171a19] shrink-0">
          {countDisplay} SELECTED OBJECTS
        </span>

        <div
          aria-label="Product category filters"
          className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1"
        >
          {V5_SHOP_CHIPS.map((chip) => {
            const isSelected = activeCategory === chip.category;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => handleSelectChip(chip)}
                className={`shrink-0 px-4 py-2.5 rounded-full text-[10.5px] sm:text-[11px] font-extrabold transition-colors cursor-pointer border ${
                  isSelected
                    ? "bg-[#172a23] text-white border-[#172a23]"
                    : "bg-[#f0eee9] text-[#40443c] border-[#e3e1dd] hover:border-[#172a23]"
                }`}
              >
                {chip.label}
              </button>
            );
          })}

          <Link
            to="/discounts"
            className="shrink-0 px-4 py-2.5 rounded-full text-[10.5px] sm:text-[11px] font-extrabold bg-[#e0f1cd] text-[#113d30] border border-[#b0c7ab] hover:bg-[#155c42] hover:text-white transition-colors"
          >
            Today&apos;s Deals ↗
          </Link>

          {departments.slice(0, 3).map((dept) => (
            <Link
              key={dept.slug}
              to={`/category/${dept.slug}`}
              className="shrink-0 px-4 py-2.5 rounded-full text-[10.5px] sm:text-[11px] font-extrabold bg-[#fffefa] text-[#171a19] border border-[#d7dbd6] hover:border-[#171a19] transition-colors"
            >
              {dept.name}
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
};

export default ShopBanner;
