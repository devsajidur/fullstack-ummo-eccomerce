import React, { useState } from "react";
import toast from "react-hot-toast";
import { Check, Copy, ExternalLink, Share2, X } from "lucide-react";
import { buildSafeProductShareUrl } from "../../../utils/smartSearchAndCompare";
import { emitFirstPartyAnalyticsSignal } from "../../../services/api";

export default function ProductShareSheet({
  product,
  selectedSize = "",
  selectedColor = "",
  onClose,
}) {
  const [includeVariant, setIncludeVariant] = useState(
    Boolean(selectedSize || selectedColor)
  );
  const [copied, setCopied] = useState(false);

  if (!product?.id) return null;

  const shareUrl = buildSafeProductShareUrl(
    product.id,
    includeVariant ? selectedSize : "",
    includeVariant ? selectedColor : ""
  );
  const variantLabel =
    includeVariant && (selectedColor || selectedSize)
      ? ` (${[selectedColor, selectedSize].filter(Boolean).join(" / ")})`
      : "";
  const shareText = `Check out ${product.title}${variantLabel} at UOMO`;

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      emitFirstPartyAnalyticsSignal({
        signalType: "PRODUCT_SHARE",
        productId: String(product.id),
        channel: "copy_link",
      });
      toast.success("Canonical product link copied!");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Unable to copy automatically. Select the URL below.");
    }
  };

  const handleNativeShare = async () => {
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: `${product.title} | UOMO`,
          text: shareText,
          url: shareUrl,
        });
        emitFirstPartyAnalyticsSignal({
          signalType: "PRODUCT_SHARE",
          productId: String(product.id),
          channel: "web_share_api",
        });
      } catch {
        // user dismissed native sheet
      }
    } else {
      handleCopyLink();
    }
  };

  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(
    `${shareText}: ${shareUrl}`
  )}`;
  const facebookHref = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(
    shareUrl
  )}`;
  const messengerHref = `fb-messenger://share/?link=${encodeURIComponent(shareUrl)}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Share this product"
      data-testid="product-share-modal"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-3"
    >
      <div className="bg-white w-full max-w-md rounded-2xl p-5 shadow-2xl border border-gray-200">
        <div className="flex items-center justify-between pb-3 border-b border-gray-100">
          <div className="flex items-center gap-2">
            <Share2 size={18} className="text-gray-900" />
            <h3 className="text-base font-bold text-gray-900">Share Product</h3>
          </div>
          <button
            type="button"
            aria-label="Close share dialog"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mt-3 flex items-center gap-3 bg-gray-50 p-2.5 rounded-xl border border-gray-100">
          {product.thumbnail && (
            <img
              src={product.thumbnail}
              alt={product.title}
              width={48}
              height={48}
              className="w-12 h-12 rounded-lg object-contain bg-white border border-gray-200 shrink-0"
            />
          )}
          <div className="min-w-0">
            <p className="text-xs font-bold text-gray-900 truncate">{product.title}</p>
            <p className="text-[11px] text-gray-500">
              Permanent canonical link • Zero private account data
            </p>
          </div>
        </div>

        {(selectedSize || selectedColor) && (
          <label className="mt-3 flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
            <input
              type="checkbox"
              checked={includeVariant}
              onChange={(e) => setIncludeVariant(e.target.checked)}
              className="rounded border-gray-300"
            />
            <span>
              Include selected variant (
              <strong>{[selectedColor, selectedSize].filter(Boolean).join(" / ")}</strong>) in link
            </span>
          </label>
        )}

        <div className="mt-3 flex items-center gap-2">
          <input
            type="text"
            readOnly
            value={shareUrl}
            aria-label="Shareable canonical product URL"
            data-testid="share-canonical-url-input"
            className="flex-1 bg-gray-50 border border-gray-300 rounded-xl px-3 py-2 text-xs font-mono text-gray-800"
          />
          <button
            type="button"
            onClick={handleCopyLink}
            data-testid="share-copy-link-btn"
            className="inline-flex items-center gap-1.5 bg-gray-900 hover:bg-gray-800 text-white text-xs font-semibold px-3.5 py-2.5 rounded-xl cursor-pointer shrink-0"
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? "Copied" : "Copy Link"}
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs font-semibold">
          {typeof navigator !== "undefined" && typeof navigator.share === "function" && (
            <button
              type="button"
              onClick={handleNativeShare}
              className="col-span-2 flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white py-2.5 rounded-xl cursor-pointer"
            >
              <Share2 size={14} /> Share via Device Menu
            </button>
          )}
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="share-whatsapp-link"
            onClick={() =>
              emitFirstPartyAnalyticsSignal({
                signalType: "PRODUCT_SHARE",
                productId: String(product.id),
                channel: "whatsapp",
              })
            }
            className="flex items-center justify-center gap-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 py-2.5 rounded-xl"
          >
            WhatsApp <ExternalLink size={12} />
          </a>
          <a
            href={facebookHref}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="share-facebook-link"
            onClick={() =>
              emitFirstPartyAnalyticsSignal({
                signalType: "PRODUCT_SHARE",
                productId: String(product.id),
                channel: "facebook",
              })
            }
            className="flex items-center justify-center gap-1.5 bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 py-2.5 rounded-xl"
          >
            Facebook <ExternalLink size={12} />
          </a>
          <a
            href={messengerHref}
            data-testid="share-messenger-link"
            className="col-span-2 flex items-center justify-center gap-1.5 bg-gray-100 hover:bg-gray-200 text-gray-800 py-2 rounded-xl"
          >
            Share on Messenger App
          </a>
        </div>
      </div>
    </div>
  );
}
