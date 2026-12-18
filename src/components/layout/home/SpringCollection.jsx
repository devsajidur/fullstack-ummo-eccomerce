import React, { useEffect, useState } from "react";
import { Link } from "react-router";
import Image from "../common/Image";
import { getStoredFeaturedCollection } from "../../../services/api";
import { useLocalization } from "../../../i18n/LocalizationContext";

const DEFAULT_EDITORIAL_TEXTILE = "/images/v5/crimsonWeave.webp";

const SpringCollection = () => {
  const { t, lang, formatDate } = useLocalization();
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
  const selectedCount = Array.isArray(featured?.productIds)
    ? featured.productIds.length
    : 0;

  // Countdown timers are strictly restricted to eligible single-product pages (PDP).
  const validThroughDate =
    featured?.countdownDate && Number.isFinite(Date.parse(featured.countdownDate))
      ? formatDate(featured.countdownDate)
      : "";

  const storyImage =
    featured?.image && !String(featured.image).includes("SpringCollection.png")
      ? DEFAULT_EDITORIAL_TEXTILE
      : DEFAULT_EDITORIAL_TEXTILE;

  return (
    <section
      data-testid="featured-collection-section"
      className="bg-[#161d1c] text-white overflow-hidden"
    >
      <div className="max-w-[1600px] mx-auto grid grid-cols-1 lg:grid-cols-[52%_48%] min-h-[480px] lg:min-h-[560px]">
        {/* Left Full-Bleed Photographic Textile Story */}
        <div className="relative h-[300px] sm:h-[380px] lg:h-auto bg-[#c9d0c6] overflow-hidden">
          <Image
            src={storyImage}
            alt="UMMO editorial textile and silhouette photograph"
            width={760}
            height={560}
            loading="lazy"
            className="w-full h-full object-cover object-[center_24%] contrast-[1.06] saturate-[0.86]"
          />
          <div
            aria-hidden="true"
            style={{ writingMode: "vertical-rl" }}
            className="v5-micro absolute left-5 top-6 text-white/90 tracking-[0.28em] drop-shadow"
          >
            THE MATERIAL ISSUE — 2026
          </div>
        </div>

        {/* Right Editorial Collection Copy */}
        <div className="p-7 sm:p-11 lg:px-16 lg:py-16 flex flex-col justify-between gap-6">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="v5-micro text-[#cfe5be]">
              {featured.tag || "02 — AN EDITORIAL COLLECTION"}
            </span>
            {discountPct > 0 && (
              <span className="px-3 py-0.5 rounded-full bg-[#d8fb77] text-[#0b3326] text-xs font-extrabold uppercase tracking-wider">
                -{discountPct}% {t("product.off", "OFF")}
              </span>
            )}
          </div>

          <div>
            {lang === "bn" ? (
              <h2 className="v5-display text-[44px] sm:text-[64px] lg:text-[82px] text-white">
                পোশাকের চেয়েও <em className="italic text-[#c9ef9d]">বেশি কিছু।</em>
              </h2>
            ) : (
              <h2 className="v5-display text-[56px] sm:text-[74px] lg:text-[98px] text-white leading-[0.88]">
                More
                <br />
                than <em className="italic text-[#c9ef9d]">a look.</em>
              </h2>
            )}

            <p className="text-sm sm:text-[15px] text-[#ced6cf] max-w-[390px] mt-5 leading-relaxed">
              {featured.description ||
                "Feel the textures. Find the silhouette. Curated seasonal editions crafted to move beyond the expected."}
            </p>

            {(validThroughDate || selectedCount > 0) && (
              <p className="hybrid-mono text-xs sm:text-[13px] text-[#cfe5be] mt-4">
                {selectedCount > 0 && (
                  <span>
                    {selectedCount} {t("home.curatedStyles", "Curated Pieces")}
                  </span>
                )}
                {selectedCount > 0 && validThroughDate && " · "}
                {validThroughDate && (
                  <span>
                    {t("home.campaignValidUntil", "Valid Through")}:{" "}
                    <strong>{validThroughDate}</strong>
                  </span>
                )}
              </p>
            )}
          </div>

          <div>
            <Link
              to="/featured"
              data-testid="featured-shop-now-btn"
              className="inline-flex items-center justify-between gap-4 px-6 py-3.5 rounded-full border border-[#a5bbb1] hover:border-[#d8fb77] hover:bg-[#d8fb77] hover:text-[#0b3326] text-white text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.09em] transition-colors"
            >
              <span>{t("home.v5ExploreEdit", "Explore the edit")}</span>
              <span aria-hidden="true">↗</span>
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
};

export default SpringCollection;
