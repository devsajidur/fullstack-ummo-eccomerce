import React, { useState } from "react";
import { Play, ZoomIn, ZoomOut } from "lucide-react";
import Image from "../../layout/common/Image";

export default function ProductImageGallery({
  galleryImages,
  activeImage,
  activeImageIdx,
  setActiveImageIdx,
  productTitle,
  imageAlt = "",
  videoUrl = "",
  discountState,
}) {
  const [zoomed, setZoomed] = useState(false);
  const [showVideo, setShowVideo] = useState(false);
  const resolvedAlt = imageAlt || productTitle || "UOMO Product";

  return (
    <div className="flex flex-col-reverse gap-3 sm:flex-row">
      {(galleryImages.length > 1 || videoUrl) && (
        <div className="flex sm:flex-col gap-2.5 overflow-x-auto sm:overflow-visible no-scrollbar">
          {galleryImages.slice(0, 6).map((imgUrl, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => {
                setShowVideo(false);
                setActiveImageIdx(idx);
              }}
              aria-label={`View ${resolvedAlt} image ${idx + 1}`}
              className={`w-16 h-16 sm:w-20 sm:h-20 border plinth-stone p-1.5 shrink-0 cursor-pointer transition-all ${
                !showVideo && activeImageIdx === idx
                  ? "border-[#142A22] ring-1 ring-[#142A22]"
                  : "border-[#E5E2DA] opacity-75 hover:opacity-100"
              }`}
            >
              <Image
                src={imgUrl}
                alt={`${resolvedAlt} view ${idx + 1}`}
                className="w-full h-full object-contain mix-blend-multiply"
                width={80}
                height={80}
                loading="lazy"
                fetchPriority="low"
              />
            </button>
          ))}
          {videoUrl && (
            <button
              type="button"
              onClick={() => setShowVideo(true)}
              aria-label="Play product video"
              className={`w-16 h-16 sm:w-20 sm:h-20 border-2 rounded-sm bg-gray-900 text-white flex flex-col items-center justify-center shrink-0 cursor-pointer text-[10px] font-bold ${
                showVideo ? "border-primary" : "border-transparent opacity-80"
              }`}
            >
              <Play size={16} />
              <span className="mt-1">VIDEO</span>
            </button>
          )}
        </div>
      )}

      <div className="relative flex-1 plinth-stone border border-[#E5E2DA] overflow-hidden">
        {showVideo && videoUrl ? (
          <video
            src={videoUrl}
            controls
            playsInline
            className="aspect-square w-full object-contain bg-black"
          />
        ) : (
          <div
            onClick={() => setZoomed((z) => !z)}
            className={`cursor-zoom-in overflow-hidden ${zoomed ? "cursor-zoom-out" : ""}`}
          >
            <Image
              className={`aspect-square w-full object-contain p-4 sm:p-6 mix-blend-multiply transition-transform duration-300 ${
                zoomed ? "scale-150" : "scale-100"
              }`}
              src={activeImage}
              alt={resolvedAlt}
              loading="eager"
              fetchPriority="high"
              width={420}
              height={420}
            />
          </div>
        )}

        {discountState?.isDiscountActive && (
          <span className="hybrid-mono absolute top-3 left-3 bg-[#C8231E] text-white text-xs font-extrabold px-3 py-1 shadow-xs">
            -{discountState.discountPercentage ?? discountState.discountPercent}% OFF
          </span>
        )}

        {!showVideo && (
          <button
            type="button"
            aria-label={zoomed ? "Zoom out product image" : "Zoom in product image"}
            onClick={() => setZoomed((z) => !z)}
            className="absolute bottom-3 right-3 bg-white/90 hover:bg-white text-gray-800 p-2 rounded-full shadow-xs cursor-pointer"
          >
            {zoomed ? <ZoomOut size={16} /> : <ZoomIn size={16} />}
          </button>
        )}
      </div>
    </div>
  );
}
