import React, { useEffect, useState } from "react";
import { Link } from "react-router";
import { useSelector } from "react-redux";
import { getStoredBanners } from "../../../services/api";
import { useLocalization } from "../../../i18n/LocalizationContext";

const Banner = () => {
  const { t, lang } = useLocalization();
  const catalogProducts = useSelector((state) => state.AllProduct.Products) || [];
  const [slides, setSlides] = useState(
    () => getStoredBanners().heroSlides || []
  );

  useEffect(() => {
    const handleUpdate = (e) => {
      if (e.detail?.heroSlides) {
        setSlides(e.detail.heroSlides);
      } else {
        setSlides(getStoredBanners().heroSlides || []);
      }
    };
    window.addEventListener("ummo:banners-updated", handleUpdate);
    return () =>
      window.removeEventListener("ummo:banners-updated", handleUpdate);
  }, []);

  // Resolve real backend product #88 (Nike Air Jordan 1 Red & Black) for authentic link & alt text
  const featuredSneaker =
    catalogProducts.find((p) => String(p.id) === "88") || null;
  const firstSlide = slides[0] || {};
  const hasCustomAdminHero =
    Boolean(firstSlide.title) &&
    !String(firstSlide.title).includes("SUMMER SALE") &&
    !String(firstSlide.title).includes("New Season") &&
    firstSlide.isCustomEdited === true;

  const ctaLink = hasCustomAdminHero
    ? firstSlide.ctaLink || "/shop"
    : "/shop?category=mens-shoes";

  return (
    <>
      <section
        data-testid="hero-banner-slider"
        className="relative overflow-hidden bg-[#155c42] text-white"
      >
        <div className="max-w-[1600px] mx-auto grid grid-cols-1 lg:grid-cols-[49%_51%] min-h-[590px] sm:min-h-[630px] lg:min-h-[640px]">
          {/* Left Editorial Typography Stage */}
          <div className="relative z-10 flex flex-col justify-between px-5 sm:px-9 lg:pl-16 xl:pl-20 lg:pr-6 pt-7 pb-4 lg:py-16">
            <div className="v5-micro text-[#e1f1cb] flex items-center gap-3">
              <span className="w-7 h-[1px] bg-[#c3eec6] inline-block shrink-0" />
              <span>
                {t("hero.v5Issue", "UOMO · CURATED OBJECTS 2026")}
              </span>
            </div>

            <div className="my-7 sm:my-10 lg:my-12">
              {hasCustomAdminHero ? (
                <h1 className="v5-display text-[52px] sm:text-[78px] lg:text-[104px] text-white">
                  {firstSlide.title}
                </h1>
              ) : lang === "bn" ? (
                <h1 className="v5-display text-[46px] sm:text-[68px] lg:text-[88px] text-white">
                  নতুনের <em className="italic text-[#d6f47e]">ছোঁয়া।</em>
                </h1>
              ) : (
                <h1 className="v5-display text-[64px] xs:text-[74px] sm:text-[98px] lg:text-[122px] xl:text-[144px] leading-[0.8] tracking-[-0.09em] text-white">
                  Wear
                  <br />
                  the <em className="italic text-[#d6f47e]">new.</em>
                </h1>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between lg:justify-start gap-4 sm:gap-7">
              <p className="text-[13px] sm:text-sm text-[#e3f2e8] max-w-[215px] sm:max-w-[275px] leading-relaxed m-0">
                {hasCustomAdminHero && firstSlide.subtitle
                  ? firstSlide.subtitle
                  : t(
                      "hero.v5Subtitle",
                      "Not another collection. A new point of view across footwear, couture, and timeless objects."
                    )}
              </p>

              <Link
                to={ctaLink}
                className="bg-[#e4fa9c] hover:bg-[#d8fb77] text-[#0b412d] rounded-full px-5 sm:px-7 py-3.5 sm:py-4 text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.1em] whitespace-nowrap inline-flex items-center gap-2 transition-colors"
              >
                <span>
                  {hasCustomAdminHero && firstSlide.ctaText
                    ? firstSlide.ctaText
                    : t("hero.v5DiscoverCta", "Discover the drop")}
                </span>
                <span aria-hidden="true">↗</span>
              </Link>
            </div>
          </div>

          {/* Right Orbit & Oversized Sneaker Cutout Composition */}
          <div className="relative flex-1 min-h-[300px] sm:min-h-[360px] lg:min-h-full flex items-center justify-center overflow-hidden isolate">
            {/* Orbit Circle */}
            <div
              aria-hidden="true"
              className="absolute w-[70%] sm:w-[64%] aspect-square rounded-full border border-[#ebf8bd]/45 -rotate-[17deg] scale-110 lg:scale-125 pointer-events-none"
            />

            {/* Studio Marker */}
            <span
              aria-hidden="true"
              className="absolute bottom-3 right-4 lg:bottom-auto lg:top-11 lg:right-10 text-[10.5px] lg:text-xs tracking-[0.15em] uppercase text-[#d5ecd6] z-20"
            >
              STUDIO / 008
            </span>

            {/* Italic Orbit Watermark */}
            <span
              aria-hidden="true"
              className="v5-serif italic text-[96px] sm:text-[136px] lg:text-[160px] leading-none text-[#e5f5d6]/15 absolute left-[7%] lg:left-[12%] bottom-[6%] select-none pointer-events-none"
            >
              NO. 08
            </span>

            {/* Real Catalog SKU #88 Cutout Link */}
            <Link
              to={featuredSneaker ? `/shop/${featuredSneaker.id}` : "/shop/88"}
              aria-label={
                featuredSneaker?.title || "Explore Nike Air Jordan 1 Red & Black"
              }
              className="relative z-10 w-[86%] sm:w-[78%] lg:w-[88%] max-w-[660px] h-[250px] sm:h-[320px] lg:h-[76%] flex items-center justify-center group"
            >
              <img
                src="/images/v5/p88.webp"
                alt={
                  featuredSneaker?.title ||
                  "Nike Air Jordan 1 Red & Black featured object"
                }
                width={620}
                height={460}
                loading="eager"
                fetchPriority="high"
                decoding="sync"
                className="w-full h-full object-contain -rotate-[15deg] scale-[1.03] group-hover:scale-[1.07] transition-transform duration-500 drop-shadow-[0_32px_26px_rgba(0,20,9,0.34)]"
              />
            </Link>

            {/* Circular Stamp */}
            <div
              aria-hidden="true"
              className="absolute right-[5%] sm:right-[7%] bottom-[13%] lg:bottom-[11%] z-20 w-[76px] h-[76px] lg:w-[104px] lg:h-[104px] rounded-full border border-[#e4f5c1] flex items-center justify-center text-center rotate-[13deg] text-[8px] lg:text-[9.5px] font-extrabold tracking-[0.13em] leading-tight text-white pointer-events-none"
            >
              SELECTED
              <br />
              OBJECTS
              <br />
              UMMO 26
            </div>
          </div>
        </div>
      </section>

      {/* V5 4-Column Mint Editorial Marquee Bar */}
      <div
        aria-label="Editorial highlights"
        className="grid grid-cols-2 lg:grid-cols-4 bg-[#e0f1cd] border-b border-[#b0c7ab]"
      >
        {[
          { num: "01 /", text: t("home.marquee1", "Objects, not ordinary") },
          { num: "02 /", text: t("home.marquee2", "Designed to discover") },
          { num: "03 /", text: t("home.marquee3", "The next edit") },
          { num: "04 /", text: t("home.marquee4", "Original point of view") },
        ].map((cell, idx) => (
          <div
            key={cell.num}
            className={`${
              idx >= 2 ? "hidden lg:flex" : "flex"
            } items-center justify-center px-3 py-3.5 lg:py-4 border-r last:border-r-0 border-[#bdcbb4] text-[11px] sm:text-xs lg:text-[13px] font-extrabold uppercase tracking-[0.09em] text-[#28533e] text-center`}
          >
            <span className="text-[#5d7860] text-[11px] mr-2">{cell.num}</span>
            <span>{cell.text}</span>
          </div>
        ))}
      </div>
    </>
  );
};

export default Banner;
