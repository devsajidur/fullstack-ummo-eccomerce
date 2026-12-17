import React, { useEffect, useState } from "react";
import Image from "../common/Image";
import { Link } from "react-router";
import { ArrowRight } from "lucide-react";
import { getStoredFeaturedCollection } from "../../../services/api";
import { getCloudinaryBannerUrl } from "../../../services/cloudinary";
import { useLocalization } from "../../../i18n/LocalizationContext";

const SpringImage = getCloudinaryBannerUrl("springImage", 700);

const SpringCollection = () => {
  const { t, formatDate } = useLocalization();
  const [featured, setFeatured] = useState(() => getStoredFeaturedCollection());

  useEffect(() => {
    const syncFeatured = () => {
      setFeatured(getStoredFeaturedCollection());
    };
    window.addEventListener("ummo:featured-collection-updated", syncFeatured);
    window.addEventListener("ummo:banners-updated", syncFeatured);
    return () => {
      window.removeEventListener(
        "ummo:featured-collection-updated",
        syncFeatured
      );
      window.removeEventListener("ummo:banners-updated", syncFeatured);
    };
  }, []);

  if (featured?.enabled === false) {
    return null;
  }

  const discountPct = Math.max(0, Number(featured?.discountPercentage || 0));
  const rawCta = String(featured?.ctaText || "").trim();
  const ctaLabel =
    !rawCta || rawCta.toUpperCase() === "NOW"
      ? t("home.shopNow", "SHOP NOW")
      : rawCta;
  const selectedCount = Array.isArray(featured?.productIds)
    ? featured.productIds.length
    : 0;

  // Countdown timers are restricted strictly to eligible single-product pages (PDP).
  // Here on the editorial capsule plate, display the authoritative campaign validity date if configured.
  const validThroughDate =
    featured?.countdownDate && Number.isFinite(Date.parse(featured.countdownDate))
      ? formatDate(featured.countdownDate)
      : "";

  return (
    <section
      data-testid="featured-collection-section"
      className="py-8 md:py-12 mt-8 px-3 sm:px-4 overflow-x-hidden"
    >
      <div className="container mx-auto">
        <div className="bg-[#142A22] text-[#FAF9F7] border border-[#224236] grid grid-cols-1 md:grid-cols-12 items-center overflow-hidden">
          <div className="md:col-span-7 p-6 sm:p-9 lg:p-12">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="hybrid-mono text-[10px] sm:text-xs font-bold tracking-[0.18em] text-[#E8C496] uppercase flex items-center gap-2">
                <span className="w-6 h-[1.5px] bg-[#E8C496] inline-block" />
                {featured.tag || "SPECIAL EDITORIAL CAPSULE"}
              </span>
              {discountPct > 0 && (
                <span className="inline-flex items-center px-2.5 py-0.5 text-[11px] font-extrabold uppercase tracking-wider bg-[#C8231E] text-white">
                  -{discountPct}% {t("product.off", "OFF")}
                </span>
              )}
            </div>

            <h2 className="hybrid-serif text-2xl sm:text-4xl lg:text-5xl leading-tight text-[#FAF9F7] mt-3">
              <span className="font-bold">
                {featured.titleBold || "Spring"}
              </span>{" "}
              <span className="italic font-normal">
                {featured.titleRegular || "Collection"}
              </span>
            </h2>

            <p className="text-xs sm:text-sm text-[#C7D7D0] mt-3 max-w-lg leading-relaxed">
              {featured.description ||
                "Explore curated seasonal essentials with verified markdowns across Women, Men, and Lifestyle collections."}
            </p>

            {validThroughDate && (
              <p className="hybrid-mono text-[11px] text-[#E8C496] mt-3">
                {t("home.campaignValidUntil", "Offer Valid Through")}:{" "}
                <strong>{validThroughDate}</strong>
              </p>
            )}

            <div className="mt-6 flex flex-wrap items-center gap-4">
              <Link
                to="/featured"
                data-testid="featured-shop-now-btn"
                className="inline-flex items-center justify-center gap-2 min-h-[44px] bg-[#FAF9F7] text-[#142A22] hover:bg-[#E8C496] hover:text-[#0D0E11] transition-colors uppercase font-extrabold text-xs tracking-[0.14em] px-6 py-3"
              >
                <span>{ctaLabel}</span>
                <ArrowRight size={15} />
              </Link>
              {selectedCount > 0 && (
                <span className="hybrid-mono text-xs text-[#C7D7D0]">
                  {selectedCount} {t("home.curatedStyles", "Curated Pieces")}
                </span>
              )}
            </div>
          </div>

          <div className="md:col-span-5 h-full flex items-center justify-center bg-[#0F201A] p-5 sm:p-8">
            <Image
              className="w-full max-w-[300px] sm:max-w-[340px] aspect-square object-cover border border-white/15"
              src={featured.image || SpringImage}
              alt={`${featured.titleBold || "Spring"} ${
                featured.titleRegular || "Collection"
              }`}
              width={340}
              height={340}
              loading="lazy"
            />
          </div>
        </div>
      </div>
    </section>
  );
};

export default SpringCollection;
