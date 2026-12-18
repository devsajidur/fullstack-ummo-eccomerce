import React from "react";
import { Check, Ruler } from "lucide-react";

function isLightHex(hex) {
  const clean = String(hex || "").replace("#", "");
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 205;
}

export default function ProductVariantPicker({
  variantInfo,
  selectedSize,
  setSelectedSize,
  selectedColor,
  setSelectedColor,
  onOpenSizeGuide,
}) {
  return (
    <div className="mt-5 pt-5 border-t border-[#e5e4dd]">
      {variantInfo.sizes.length > 0 && (
        <div data-testid="product-size-selector">
          <div className="flex items-center justify-between mb-3">
            <span className="v5-micro text-[#171a19]">
              SELECT YOUR {variantInfo.sizeLabel}{" "}
              <strong className="text-[#155c42] ml-2">{selectedSize}</strong>
            </span>
            {variantInfo.showSizeGuide && (
              <button
                type="button"
                onClick={onOpenSizeGuide}
                className="inline-flex items-center gap-1 text-[11px] font-bold text-[#171a19] underline hover:text-[#155c42] cursor-pointer"
              >
                <Ruler size={13} />
                Size Guide
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {variantInfo.sizes.map((sz) => {
              const active = selectedSize === sz;
              const isCompact = String(sz).length <= 4;
              return (
                <button
                  key={sz}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedSize(sz)}
                  className={`${
                    isCompact ? "w-[46px] h-[46px]" : "min-w-[46px] h-[46px] px-4"
                  } rounded-full text-xs font-extrabold border cursor-pointer transition-colors ${
                    active
                      ? "border-[#17291f] bg-[#17291f] text-white"
                      : "border-[#d7dbd6] bg-transparent text-[#171a19] hover:border-[#17291f]"
                  }`}
                >
                  {sz}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {variantInfo.colors.length > 0 && (
        <div className="mt-5" data-testid="product-color-selector">
          <span className="v5-micro text-[#171a19] block mb-2.5">
            {variantInfo.colorLabel}{" "}
            <strong className="text-[#155c42] ml-2">{selectedColor}</strong>
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {variantInfo.colors.map((col) => {
              const active = selectedColor === col.name;
              const light = isLightHex(col.hex);
              return (
                <button
                  key={col.name}
                  type="button"
                  aria-pressed={active}
                  aria-label={`Select ${variantInfo.colorLabel.toLowerCase()} ${col.name}`}
                  onClick={() => setSelectedColor(col.name)}
                  className={`inline-flex items-center gap-2 pl-2 pr-4 min-h-[44px] rounded-full border text-xs font-bold cursor-pointer transition-colors ${
                    active
                      ? "border-[#17291f] bg-[#17291f] text-white"
                      : "border-[#d7dbd6] bg-[#fffefa] text-[#171a19] hover:border-[#17291f]"
                  }`}
                >
                  <span
                    style={{ backgroundColor: col.hex }}
                    className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 ${
                      light
                        ? "border border-gray-300"
                        : "border border-black/15"
                    }`}
                  >
                    {active && (
                      <Check
                        size={11}
                        className={light ? "text-gray-900" : "text-white"}
                      />
                    )}
                  </span>
                  <span>{col.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
