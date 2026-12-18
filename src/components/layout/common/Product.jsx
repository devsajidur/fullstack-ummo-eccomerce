import React, { useState } from "react";
import Image from "./Image";
import { FaCheck, FaHeart, FaRegHeart } from "react-icons/fa6";
import { useDispatch, useSelector } from "react-redux";
import { addToCart, requestOpenCartDrawer } from "../../../slices/cartSlice";
import {
  addWishList,
  deleteWishEndevisual,
} from "../../../slices/wishListSlice";
import { useNavigate } from "react-router";
import toast from "react-hot-toast";
import { getProductDiscountState } from "../../../utils/discountTimer";
import { classifyProductTaxonomy } from "../../../utils/categoryTaxonomy";
import { resolveProductVariants } from "../../../utils/productVariants";
import { useLocalization } from "../../../i18n/LocalizationContext";
import {
  getV5EditorialTag,
  getV5ObjectBackdrop,
  getV5StudioCutout,
} from "../../../utils/v5VisualGrammar";

const Product = ({
  item,
  productImage,
  badgeText,
  discountBadge,
  productCatagory,
  productTitle,
  productPrice,
  id,
  priority = false,
  prioritizeFirstRow = false,
}) => {
  const isPriority = Boolean(priority || prioritizeFirstRow);
  const resolvedId = id ?? item?.id;
  const studioCutout = getV5StudioCutout(item, resolvedId);
  const fallbackCatalogImage =
    productImage ||
    item?.thumbnail ||
    item?.image ||
    (Array.isArray(item?.images) ? item.images[0] : "");
  const displayImage = studioCutout || fallbackCatalogImage;

  const navigate = useNavigate();
  const dispatch = useDispatch();
  const { t, lang } = useLocalization();
  const [justAdded, setJustAdded] = useState(false);

  const rawTitle = productTitle || item?.title || "Product";
  const resolvedTitle =
    lang === "bn" && item?.titleBn ? item.titleBn : rawTitle;
  const resolvedCategory = productCatagory || item?.category || "";

  const wishProduct = useSelector((state) => state.wishList.wishProduct || []);
  const isWishlisted = wishProduct.some(
    (w) => String(w.id) === String(resolvedId)
  );
  const stockCount = item?.stock !== undefined ? Number(item.stock) : 99;
  const isOutOfStock = stockCount <= 0;

  // Authoritative USD pricing & campaign expiry check (no ticking countdowns on listing cards)
  const discountState = getProductDiscountState({
    ...item,
    price: item?.price ?? productPrice,
    discountPercentage: item?.discountPercentage ?? discountBadge,
  });
  const effectivePrice = discountState.effectivePrice;
  const regularPrice = discountState.regularPrice;
  const activeDiscountPct = discountState.discountPercentage;

  const taxonomy = classifyProductTaxonomy(
    item || {
      id: resolvedId,
      title: rawTitle,
      category: resolvedCategory,
    }
  );
  const backdropColor = getV5ObjectBackdrop(item, resolvedId);
  const microTag =
    badgeText || getV5EditorialTag(item, discountState, isOutOfStock);

  const handleAddToCart = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (isOutOfStock) {
      toast.error(
        t("product.outOfStock", "Sorry, this item is currently out of stock.")
      );
      return;
    }
    const variants = resolveProductVariants(
      item || {
        id: resolvedId,
        title: rawTitle,
        category: resolvedCategory,
      }
    );
    const defaultSize = variants.sizes[0] || "";
    const defaultColor = variants.colors[0]?.name || "";

    dispatch(
      addToCart({
        ...item,
        id: resolvedId,
        title: rawTitle,
        price: effectivePrice,
        originalPrice: regularPrice,
        discountPercent: activeDiscountPct,
        discountPercentage: activeDiscountPct,
        effectivePrice,
        image: fallbackCatalogImage || displayImage,
        thumbnail: fallbackCatalogImage || displayImage,
        category: resolvedCategory,
        quantity: 1,
        qun: 1,
        stock: stockCount,
        size: defaultSize,
        color: defaultColor,
      })
    );
    setJustAdded(true);
    requestOpenCartDrawer({
      title: rawTitle,
      quantity: 1,
      size: defaultSize,
      color: defaultColor,
    });
    setTimeout(() => setJustAdded(false), 1400);
  };

  const handleWishlist = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (isWishlisted) {
      dispatch(deleteWishEndevisual(resolvedId));
      return;
    }
    dispatch(
      addWishList({
        ...item,
        id: resolvedId,
        title: rawTitle,
        price: effectivePrice,
        originalPrice: regularPrice,
        discountPercentage: activeDiscountPct,
        thumbnail: fallbackCatalogImage || displayImage,
        category: resolvedCategory,
      })
    );
  };

  const handleNavigateDetail = () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    navigate(`/shop/${resolvedId}`);
  };

  return (
    <article
      data-testid={`product-card-${resolvedId}`}
      onClick={handleNavigateDetail}
      className="relative group flex flex-col min-w-0 cursor-pointer"
    >
      {/* V5 Curated Pastel Object Stage */}
      <div
        style={{ backgroundColor: backdropColor }}
        className="relative overflow-hidden rounded-[4px] aspect-[0.88] min-h-[175px] sm:min-h-[245px] flex items-center justify-center p-4 sm:p-5"
      >
        <span
          className={`absolute left-3 top-3 z-10 text-[10.5px] sm:text-xs font-extrabold uppercase tracking-[0.09em] px-2.5 py-0.5 rounded-full ${
            isOutOfStock
              ? "bg-[#171a19] text-white"
              : discountState.isDiscountActive && activeDiscountPct > 0
                ? "bg-[#155c42] text-[#e4fa9c]"
                : "text-[#171a19]/90 bg-white/60 backdrop-blur-[2px]"
          }`}
        >
          {microTag}
        </span>

        {/* Wishlist Save Button */}
        <button
          type="button"
          aria-label={
            isWishlisted
              ? `Remove ${rawTitle} from saved pieces`
              : `Save ${rawTitle}`
          }
          onClick={handleWishlist}
          className="absolute right-2.5 top-2.5 z-10 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white/75 hover:bg-white flex items-center justify-center text-[#171a19] transition-colors cursor-pointer"
        >
          {isWishlisted ? (
            <FaHeart className="text-[#ae4a58] text-xs sm:text-sm" />
          ) : (
            <FaRegHeart className="text-xs sm:text-sm" />
          )}
        </button>

        <Image
          item={item}
          productId={resolvedId}
          src={displayImage}
          alt={resolvedTitle}
          width={280}
          height={320}
          loading={isPriority ? "eager" : "lazy"}
          fetchPriority={isPriority ? "high" : "auto"}
          className={`w-[86%] h-[84%] object-contain transition-transform duration-300 group-hover:scale-[1.07] group-hover:-rotate-3 ${
            studioCutout
              ? "drop-shadow-[0_20px_14px_rgba(0,0,0,0.16)]"
              : "mix-blend-multiply"
          }`}
        />

        {/* V5 Circular Tactile '+' Quick-Add Trigger */}
        <button
          type="button"
          onClick={handleAddToCart}
          disabled={isOutOfStock}
          aria-label={
            isOutOfStock
              ? `${rawTitle} is out of stock`
              : `Add ${rawTitle} to bag`
          }
          className={`absolute right-2.5 bottom-2.5 sm:right-3 sm:bottom-3 z-10 w-10 h-10 sm:w-11 sm:h-11 rounded-full flex items-center justify-center shadow-[0_6px_18px_rgba(0,0,0,0.14)] transition-transform active:scale-95 cursor-pointer ${
            isOutOfStock
              ? "bg-gray-400 text-white cursor-not-allowed opacity-70"
              : justAdded
                ? "bg-[#155c42] text-[#e4fa9c]"
                : "bg-[#17291f] hover:bg-[#155c42] text-white"
          }`}
        >
          {justAdded ? (
            <FaCheck className="text-xs" />
          ) : (
            <span className="text-[22px] leading-none font-normal -mt-0.5">
              +
            </span>
          )}
        </button>
      </div>

      {/* V5 Editorial Metadata Row (Real Backend Title, Category & Authoritative USD Price) */}
      <div className="flex items-start justify-between gap-2.5 pt-3 pb-1 px-0.5">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm sm:text-[15px] font-bold text-[#171a19] leading-snug line-clamp-1 group-hover:text-[#155c42] transition-colors">
            {resolvedTitle}
          </h3>
          <p className="text-[11.5px] sm:text-xs font-bold uppercase tracking-[0.09em] text-[#4d5650] mt-0.5 truncate">
            {taxonomy?.subcategoryLabel || resolvedCategory || "Curated Object"}
          </p>
        </div>

        <div className="text-right shrink-0">
          <div className="hybrid-mono text-sm sm:text-[15px] font-black text-[#171a19] whitespace-nowrap">
            ${effectivePrice.toFixed(2)}
          </div>
          {discountState.isDiscountActive && regularPrice > effectivePrice && (
            <div className="flex items-center justify-end gap-1.5 mt-0.5">
              <span className="hybrid-mono text-xs text-[#525852] line-through">
                ${regularPrice.toFixed(2)}
              </span>
              <span className="text-[11.5px] sm:text-xs font-extrabold text-[#155c42]">
                Save {Math.round(activeDiscountPct)}%
              </span>
            </div>
          )}
        </div>
      </div>
    </article>
  );
};

export default Product;
