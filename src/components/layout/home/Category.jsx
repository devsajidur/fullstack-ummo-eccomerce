import React from "react";
import { Link } from "react-router";
import { useLocalization } from "../../../i18n/LocalizationContext";

const Category = () => {
  const { t } = useLocalization();

  return (
    <section className="py-12 sm:py-16 lg:py-20 px-3.5 sm:px-6 lg:px-12 bg-[#fffefa]">
      <div className="max-w-[1440px] mx-auto space-y-6">
        {/* V5 03 / THE OBJECT STUDIO & 04 / PIECES TO KEEP Dual Feature */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 lg:gap-5">
          {/* 03 / Tech Objects */}
          <Link
            to="/shop?category=mobile-accessories"
            className="relative min-h-[280px] sm:min-h-[330px] p-7 sm:p-10 rounded-[4px] bg-[#dee9e0] overflow-hidden group flex flex-col justify-between"
          >
            <div className="relative z-10">
              <span className="v5-micro text-[#171a19]">
                03 / THE OBJECT STUDIO
              </span>
              <h3 className="v5-display text-[44px] sm:text-[56px] text-[#171a19] max-w-[230px] mt-4">
                Icons in
                <br />
                motion.
              </h3>
            </div>

            <div className="relative z-10">
              <span className="inline-flex items-center gap-3 px-5 py-3 rounded-full border border-[#171a19] group-hover:bg-[#171a19] group-hover:text-white text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.08em] transition-colors">
                <span>{t("home.v5TechObjects", "Tech objects")}</span>
                <span aria-hidden="true">↗</span>
              </span>
            </div>

            <img
              src="/images/v5/p101.webp"
              alt="Apple AirPods Max Silver studio object"
              width={260}
              height={260}
              loading="lazy"
              className="absolute -right-3 -bottom-6 w-[54%] max-w-[260px] h-[82%] object-contain drop-shadow-[0_22px_15px_rgba(0,0,0,0.14)] group-hover:scale-105 transition-transform duration-300 pointer-events-none"
            />
          </Link>

          {/* 04 / Leather Goods */}
          <Link
            to="/shop?category=womens-bags"
            className="relative min-h-[280px] sm:min-h-[330px] p-7 sm:p-10 rounded-[4px] bg-[#ded5cf] overflow-hidden group flex flex-col justify-between"
          >
            <div className="relative z-10">
              <span className="v5-micro text-[#171a19]">
                04 / PIECES TO KEEP
              </span>
              <h3 className="v5-display text-[44px] sm:text-[56px] text-[#171a19] max-w-[240px] mt-4">
                Carry
                <br />
                your story.
              </h3>
            </div>

            <div className="relative z-10">
              <span className="inline-flex items-center gap-3 px-5 py-3 rounded-full border border-[#171a19] group-hover:bg-[#171a19] group-hover:text-white text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.08em] transition-colors">
                <span>{t("home.v5LeatherGoods", "Leather goods")}</span>
                <span aria-hidden="true">↗</span>
              </span>
            </div>

            <img
              src="/images/v5/p173.webp"
              alt="Top-grain leather saddle handbag"
              width={260}
              height={260}
              loading="lazy"
              className="absolute -right-3 -bottom-5 w-[56%] max-w-[270px] h-[82%] object-contain drop-shadow-[0_22px_15px_rgba(0,0,0,0.15)] group-hover:scale-105 transition-transform duration-300 pointer-events-none"
            />
          </Link>
        </div>

        {/* Department & Genuine E-Gift Card Discovery Row */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4 pt-2">
          {[
            {
              id: "women",
              kicker: "DEPARTMENT 01",
              title: t("dept.women", "Women"),
              path: "/category/women",
              image: "/images/category1.webp",
              bg: "#f4e5e2",
            },
            {
              id: "men",
              kicker: "DEPARTMENT 02",
              title: t("dept.men", "Men"),
              path: "/category/men",
              image: "/images/category2.webp",
              bg: "#d1dce3",
            },
            {
              id: "kids",
              kicker: "DEPARTMENT 03",
              title: t("dept.kids", "Kids"),
              path: "/category/kids",
              image: "/images/category3.webp",
              bg: "#e2e6d8",
            },
            {
              id: "giftcards",
              kicker: "DIGITAL VOUCHER",
              title: t("dept.giftCards", "E-Gift Cards"),
              path: "/discounts",
              image: "/images/category4.webp",
              bg: "#e0f1cd",
            },
          ].map((dept) => (
            <Link
              key={dept.id}
              to={dept.path}
              style={{ backgroundColor: dept.bg }}
              className="relative h-44 sm:h-52 rounded-[4px] overflow-hidden p-4 sm:p-5 flex flex-col justify-between group"
            >
              <img
                src={dept.image}
                alt={`${dept.title} collection`}
                width={280}
                height={208}
                loading="lazy"
                className="absolute inset-0 w-full h-full object-cover object-right opacity-90 group-hover:scale-105 transition-transform duration-500"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-[#fffefa]/90 via-[#fffefa]/55 to-transparent pointer-events-none" />
              <span className="relative z-10 v5-micro text-[#155c42]">
                {dept.kicker}
              </span>
              <div className="relative z-10">
                <h4 className="v5-serif text-[22px] sm:text-[26px] text-[#171a19]">
                  {dept.title}
                </h4>
                <span className="inline-flex items-center gap-1 text-xs font-extrabold uppercase tracking-[0.1em] text-[#113d30] mt-1">
                  <span>{t("home.shopNow", "Explore")}</span>
                  <span aria-hidden="true">↗</span>
                </span>
              </div>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
};

export default Category;
