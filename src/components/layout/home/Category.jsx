import React from "react";
import categorydata from "../../../api/categorydata.json";
import Image from "../common/Image";
import { useNavigate } from "react-router";
import { useLocalization } from "../../../i18n/LocalizationContext";

const Category = () => {
  const navigate = useNavigate();
  const { t } = useLocalization();
  const isMobileViewport =
    typeof window !== "undefined" && window.innerWidth < 768;

  function handleNavigateDepartment(id) {
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (Number(id) === 1) {
      navigate("/category/women");
    } else if (Number(id) === 2) {
      navigate("/category/men");
    } else if (Number(id) === 3) {
      navigate("/category/kids");
    } else {
      navigate("/discounts");
    }
  }

  function resolveTileLabel(item) {
    const num = Number(item.id);
    if (num === 1) return t("dept.women", "WOMEN");
    if (num === 2) return t("dept.men", "MEN");
    if (num === 3) return t("dept.kids", "KIDS");
    return t("dept.giftCards", "E-GIFT CARDS");
  }

  return (
    <section className="xl:mt-14 lg:mt-10 mt-5 px-3 xl:px-0 mb-4">
      <div className="container">
        <div className="flex flex-col md:grid md:grid-cols-4 gap-3.5 md:gap-4 lg:gap-6">
          {categorydata.map((item) => (
            <div
              key={item.id}
              onClick={() => handleNavigateDepartment(item.id)}
              className={`h-64 sm:h-72 md:h-auto w-full relative border border-[#E5E2DA] bg-[#F2F0EA] overflow-hidden cursor-pointer group ${
                item.id == 1
                  ? "md:col-span-2 md:row-span-2 md:min-h-[440px]"
                  : item.id == 2
                    ? "md:col-span-2 md:min-h-[212px]"
                    : "md:min-h-[212px]"
              }`}
            >
              <Image
                className={`h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03] ${
                  item.id == 4 ? "object-right" : "object-[80%]"
                }`}
                src={item.image}
                alt={`${item.name} collection`}
                width={
                  isMobileViewport ? (item.id == 1 ? 360 : 300) : 520
                }
                height={320}
                loading={item.id == 1 ? "eager" : "lazy"}
                fetchPriority={item.id == 1 ? "high" : "low"}
              />
              <div className="absolute inset-0 bg-gradient-to-r from-[#FAF9F7]/90 via-[#FAF9F7]/45 to-transparent pointer-events-none" />
              <div className="absolute bottom-5 left-5 sm:bottom-8 sm:left-8 md:bottom-4 md:left-4 lg:left-6 lg:bottom-6 pr-3 max-w-[68%]">
                <span className="hybrid-mono uppercase text-[10px] font-bold tracking-[0.18em] text-[#142A22]">
                  {t("home.hotList", "Curated Edit")}
                </span>
                <h2 className="hybrid-serif text-[20px] sm:text-[24px] md:text-[18px] lg:text-[22px] xl:text-[26px] text-[#121316] leading-tight mt-0.5">
                  <span className="font-bold">{resolveTileLabel(item)}</span>{" "}
                  {Number(item.id) !== 4 && (
                    <span className="font-normal">
                      {t("home.collection", "Collection")}
                    </span>
                  )}
                </h2>
                {item.id == 4 && (
                  <p className="text-xs leading-relaxed text-[#4A4945] max-w-[210px] mt-1 mb-2">
                    {t(
                      "home.giftCardDesc",
                      "Instant digital & physical Atelier gift vouchers in USD."
                    )}
                  </p>
                )}
                <div className="flex items-center gap-2 mt-2">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleNavigateDepartment(item.id);
                    }}
                    className='uppercase text-[#121316] font-extrabold text-[11px] tracking-[0.14em] cursor-pointer leading-6 after:content-[""] after:w-8 group-hover:after:w-14 after:duration-300 after:h-[1.5px] after:bg-[#142A22] after:absolute after:bottom-0 relative after:left-0'
                  >
                    {item.id == 4
                      ? t("home.discoverDeals", "DISCOVER OFFERS")
                      : t("home.shopNow", "SHOP NOW")}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};

export default Category;
