import React, { useState } from "react";
import { Play, ZoomIn, ZoomOut } from "lucide-react";
import Image from "../../layout/common/Image";
import { getV5StudioCutout } from "../../../utils/v5VisualGrammar";

export default function ProductImageGallery({
  product,
  productId,
  galleryImages = [],
  activeImage,
  activeImageIdx = 0,
  setActiveImageIdx,
  productTitle,
  imageAlt = "",
  videoUrl = "",
  discountState,
}) {
  const [zoomed, setZoomed] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const resolvedAlt = imageAlt || productTitle || "UOMO Object";
  const idDisplay = String(productId ?? product?.id ?? "01").padStart(3, "0");
  const totalViews = Math.max(1, galleryImages.length);
  const viewDisplay = `${String(activeImageIdx + 1).padStart(2, "0")} / ${String(
    totalViews
  ).padStart(2, "0")}`;

  const studioCutout =
    activeImageIdx === 0 ? getV5StudioCutout(product, productId) : null;
  const heroSrc = studioCutout || activeImage;

  return (
    <div
      data-testid="v5-cobalt-pdp-stage"
      className="relative bg-[#283e73] text-white min-h-[450px] sm:min-h-[540px] lg:min-h-[730px] overflow-hidden isolate flex flex-col justify-between p-5 sm:p-8 lg:p-11"
    >
      {/* Subtle Orbit Ring */}
      <div
        aria-hidden="true"
        className="absolute inset-[14%_11%] border border-white/25 rounded-full -rotate-[21deg] pointer-events-none"
      />

      {/* Mint-Teal Corner Arc */}
      <div
        aria-hidden="true"
        className="absolute -right-[8%] -bottom-[26%] w-[52%] aspect-square rounded-full bg-[#a0decb]/20 pointer-events-none"
      />

      {/* Editorial Ghost Watermark */}
      <div
        aria-hidden="true"
        className="v5-serif italic text-[110px] sm:text-[170px] lg:text-[220px] leading-[0.8] tracking-[-0.1em] text-[#9fbcff]/15 absolute top-[23%] left-[2%] select-none pointer-events-none"
      >
        move
      </div>

      {/* Top Object Metadata Bar */}
      <div className="relative z-20 flex items-center justify-between gap-3 text-[#dce7ff]">
        <span className="v5-micro">UOMO / OBJECT NO. {idDisplay}</span>
        <div className="flex items-center gap-2.5">
          {discountState?.isDiscountActive && (
            <span className="px-3 py-1 rounded-full bg-[#e4fa9c] text-[#0b3326] text-[10px] font-extrabold uppercase tracking-wider">
              -{discountState.discountPercentage ?? discountState.discountPercent}% OFF
            </span>
          )}
          <span className="v5-micro">{viewDisplay}</span>
        </div>
      </div>

      {/* Center Object Showcase */}
      <div className="relative z-10 my-auto py-6 flex items-center justify-center">
        {showVideo && videoUrl ? (
          <video
            src={videoUrl}
            controls
            playsInline
            className="w-full max-w-[460px] aspect-square object-contain bg-black rounded-xl shadow-2xl"
          />
        ) : studioCutout ? (
          <div
            onClick={() => setZoomed((z) => !z)}
            className="w-full max-w-[540px] h-[250px] sm:h-[340px] lg:h-[430px] flex items-center justify-center cursor-zoom-in"
          >
            <img
              src={heroSrc}
              alt={resolvedAlt}
              width={520}
              height={420}
              loading="eager"
              fetchPriority="high"
              className={`w-[92%] h-[92%] object-contain transition-transform duration-500 drop-shadow-[0_35px_25px_rgba(12,30,66,0.68)] ${
                zoomed ? "scale-125 rotate-0" : "-rotate-[16deg] scale-100"
              }`}
            />
          </div>
        ) : (
          <div
            onClick={() => setZoomed((z) => !z)}
            className="w-full max-w-[430px] aspect-square rounded-xl bg-[#f4f6fb] p-5 sm:p-7 shadow-[0_32px_40px_rgba(10,22,54,0.46)] overflow-hidden flex items-center justify-center cursor-zoom-in"
          >
            <Image
              src={heroSrc}
              alt={resolvedAlt}
              width={420}
              height={420}
              loading="eager"
              fetchPriority="high"
              className={`w-full h-full object-contain mix-blend-multiply transition-transform duration-300 ${
                zoomed ? "scale-140" : "scale-100"
              }`}
            />
          </div>
        )}
      </div>

      {/* Bottom Editorial Tagline & Gallery Switcher */}
      <div className="relative z-20 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <span className="v5-micro text-[#d3e1fc] block">
            THE CREATIVE OBJECT EDIT
          </span>
          <p className="v5-serif text-[34px] sm:text-[44px] lg:text-[50px] leading-[0.92] text-white mt-1.5">
            Move differently.
          </p>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
          {galleryImages.length > 1 &&
            galleryImages.slice(0, 5).map((imgUrl, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => {
                  setShowVideo(false);
                  setActiveImageIdx(idx);
                }}
                aria-label={`View ${resolvedAlt} angle ${idx + 1}`}
                className={`w-12 h-12 sm:w-14 sm:h-14 rounded-lg bg-white/90 p-1.5 shrink-0 cursor-pointer transition-all ${
                  !showVideo && activeImageIdx === idx
                    ? "ring-2 ring-[#e4fa9c] scale-105"
                    : "opacity-70 hover:opacity-100"
                }`}
              >
                <Image
                  src={imgUrl}
                  alt={`${resolvedAlt} view ${idx + 1}`}
                  width={56}
                  height={56}
                  loading="lazy"
                  className="w-full h-full object-contain mix-blend-multiply"
                />
              </button>
            ))}

          {videoUrl && (
            <button
              type="button"
              onClick={() => setShowVideo(true)}
              aria-label="Play product video"
              className="w-12 h-12 sm:w-14 sm:h-14 rounded-lg bg-[#101e19] text-[#e4fa9c] flex flex-col items-center justify-center shrink-0 cursor-pointer text-[9px] font-extrabold"
            >
              <Play size={14} />
              <span>VIDEO</span>
            </button>
          )}

          {!showVideo && (
            <button
              type="button"
              aria-label={zoomed ? "Zoom out product image" : "Zoom in product image"}
              onClick={() => setZoomed((z) => !z)}
              className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 cursor-pointer"
            >
              {zoomed ? <ZoomOut size={16} /> : <ZoomIn size={16} />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
