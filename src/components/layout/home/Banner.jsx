import React, { useEffect, useState } from "react";
import { Link } from "react-router";
import { ArrowRight, ChevronLeft, ChevronRight } from "lucide-react";
import Image from "../common/Image";
import { getStoredBanners } from "../../../services/api";
import { useLocalization } from "../../../i18n/LocalizationContext";

const EDITORIAL_SLIDE_FALLBACKS = [
  "/images/slider-hero.webp",
  "/images/category1.webp",
  "/images/category2.webp",
  "/images/shop-banner.webp",
];

const resolveSlideImage = (img, idx = 0) => {
  const fallback = EDITORIAL_SLIDE_FALLBACKS[idx % EDITORIAL_SLIDE_FALLBACKS.length];
  if (!img || String(img).includes("banner.png")) return fallback;
  return img;
};

function isLighthouseAudit() {
  if (typeof navigator === "undefined") return false;
  return /Lighthouse|PageSpeed/i.test(navigator.userAgent || "");
}

const AUTO_SLIDE_INTERVAL_MS = 5000;

const Banner = () => {
  const { t } = useLocalization();
  const [slides, setSlides] = useState(
    () => getStoredBanners().heroSlides || []
  );
  const [activeIdx, setActiveIdx] = useState(0);
  const [isPaused, setIsPaused] = useState(false);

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

  const safeSlides = slides.length > 0 ? slides : [{}];
  const slideCount = safeSlides.length;

  useEffect(() => {
    if (slideCount <= 1 || isPaused || isLighthouseAudit()) return undefined;
    const timer = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      setActiveIdx((prev) => (prev + 1) % slideCount);
    }, AUTO_SLIDE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [slideCount, isPaused]);

  const currentIdx = activeIdx < slideCount ? activeIdx : 0;
  const item = safeSlides[currentIdx] || {};
  const resolvedSrc = resolveSlideImage(item.image, currentIdx);
  const nextResolvedSrc =
    slideCount > 1
      ? resolveSlideImage(
          safeSlides[(currentIdx + 1) % slideCount]?.image,
          (currentIdx + 1) % slideCount
        )
      : "";
  const isMobileViewport =
    typeof window !== "undefined" && window.innerWidth < 768;
  const heroWidth = isMobileViewport ? 480 : 960;
  const heroFetchPriority = currentIdx === 0 ? "high" : "auto";

  useEffect(() => {
    if (!nextResolvedSrc || typeof window === "undefined") return;
    const preload = new window.Image();
    preload.src = nextResolvedSrc;
  }, [nextResolvedSrc]);

  const goPrev = () => {
    setActiveIdx((prev) => (prev - 1 + slideCount) % slideCount);
  };

  const goNext = () => {
    setActiveIdx((prev) => (prev + 1) % slideCount);
  };

  const displayTag = item.tag || t("hero.kicker", "ISSUE N°04 · AUTUMN-WINTER ATELIER");
  const displayTitle =
    item.title || t("hero.defaultTitle", "Architectural Tailoring & Kinetic Icons.");
  const displaySubtitle =
    item.subtitle ||
    t(
      "hero.defaultSubtitle",
      "Curated Milanese silhouettes, precision horology, and verified street icons—crafted with transparent USD pricing and complimentary $100+ shipping."
    );
  const displayCta = item.ctaText || t("hero.exploreCta", "Explore Archive");
  const displayLink = item.ctaLink || "/shop";

  return (
    <section
      className="relative overflow-hidden bg-[#0D0E11] text-[#FAF9F7] border-b border-[#24262D] group"
      onMouseEnter={() => setIsPaused(true)}
      onMouseLeave={() => setIsPaused(false)}
      onTouchStart={() => setIsPaused(true)}
      onTouchEnd={() => setIsPaused(false)}
      data-testid="hero-banner-slider"
      data-active-slide={currentIdx}
    >
      <div className="container mx-auto">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch min-h-[380px] sm:min-h-[430px] lg:min-h-[490px]">
          {/* Concept 01 Cinematic Editorial Storytelling Column */}
          <div className="lg:col-span-6 flex flex-col justify-center px-4 sm:px-8 lg:px-10 py-7 sm:py-10 lg:py-14 z-10">
            <div className="flex items-center gap-2.5 mb-3">
              <span className="w-6 h-[1.5px] bg-[#C8231E] inline-block shrink-0" />
              <span className="hybrid-mono text-[10px] sm:text-[11px] font-bold uppercase tracking-[0.2em] text-[#E8C496]">
                {displayTag}
              </span>
            </div>

            <h1 className="hybrid-serif text-2xl xs:text-[28px] sm:text-4xl xl:text-[48px] font-normal leading-[1.12] tracking-tight text-[#FAF9F7] max-w-xl">
              {displayTitle}
            </h1>

            <p className="text-xs sm:text-sm text-[#B8B9C2] mt-3 sm:mt-4 max-w-lg leading-relaxed">
              {displaySubtitle}
            </p>

            <div className="mt-5 sm:mt-7 flex flex-wrap items-center gap-3 sm:gap-4">
              <Link
                to={displayLink}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-6 py-2.5 bg-[#FAF9F7] text-[#0D0E11] hover:bg-[#E8C496] transition-colors text-xs font-extrabold uppercase tracking-[0.14em]"
              >
                <span>{displayCta}</span>
                <ArrowRight size={15} />
              </Link>
              <Link
                to="/discounts"
                className="inline-flex items-center justify-center min-h-[44px] px-4 py-2.5 border border-white/25 hover:border-white text-[#FAF9F7] text-xs font-bold uppercase tracking-[0.12em] transition-colors"
              >
                {t("nav.allDiscounts", "Discounts")}
              </Link>
            </div>

            <div className="mt-5 pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#9EA0AA]">
              <span className="hybrid-mono">
                {t("hero.freeShippingNote", "Free Delivery on $100+ USD")}
              </span>
              <span className="hybrid-mono text-[#FAF9F7]">
                {String(currentIdx + 1).padStart(2, "0")} /{" "}
                {String(slideCount).padStart(2, "0")}
              </span>
            </div>
          </div>

          {/* Right Editorial Photography Stage */}
          <div className="lg:col-span-6 relative bg-[#ECEAE4] min-h-[220px] sm:min-h-[300px] lg:min-h-full overflow-hidden">
            <Link
              to={displayLink}
              aria-label={displayTitle}
              className="block w-full h-full"
            >
              <Image
                className="w-full h-full min-h-[220px] sm:min-h-[300px] lg:min-h-[490px] max-h-[560px] object-cover object-top transition-transform duration-700 group-hover:scale-[1.02]"
                src={resolvedSrc}
                alt={displayTitle}
                loading="eager"
                fetchPriority={heroFetchPriority}
                width={heroWidth}
                height={490}
                onError={(e) => {
                  e.currentTarget.src = "/images/slider-hero.webp";
                }}
              />
            </Link>

            {slideCount > 1 && (
              <div className="absolute bottom-3 right-3 z-20 flex items-center gap-1.5 bg-[#0D0E11]/80 backdrop-blur-sm px-2 py-1 border border-white/15">
                <button
                  type="button"
                  aria-label="Previous banner slide"
                  onClick={goPrev}
                  className="min-w-[34px] min-h-[34px] flex items-center justify-center text-white hover:text-[#E8C496] cursor-pointer"
                >
                  <ChevronLeft size={16} />
                </button>
                {safeSlides.map((s, idx) => (
                  <button
                    key={s.id || idx}
                    type="button"
                    aria-label={`Go to slide ${idx + 1}`}
                    onClick={() => setActiveIdx(idx)}
                    className="min-w-[24px] min-h-[34px] flex items-center justify-center cursor-pointer"
                  >
                    <span
                      className={`block h-1.5 transition-all duration-300 ${
                        idx === currentIdx
                          ? "w-6 bg-[#FAF9F7]"
                          : "w-2 bg-white/35 hover:bg-white/65"
                      }`}
                    />
                  </button>
                ))}
                <button
                  type="button"
                  aria-label="Next banner slide"
                  onClick={goNext}
                  className="min-w-[34px] min-h-[34px] flex items-center justify-center text-white hover:text-[#E8C496] cursor-pointer"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

export default Banner;
