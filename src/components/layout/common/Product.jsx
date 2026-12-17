import React, { useState } from "react";
import Image from "./Image";
import Flex from "./Flex";
import { FaHeart, FaRegHeart, FaStar, FaCheck, FaPlus } from "react-icons/fa6";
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

function resolvePlinthClass(category = "", department = "") {
  const c = `${category} ${department}`.toLowerCase();
  if (c.includes("shoe") || c.includes("sport") || c.includes("motorcycle")) {
    return "plinth-mint";
  }
  if (
    c.includes("watch") ||
    c.includes("laptop") ||
    c.includes("smartphone") ||
    c.includes("tablet") ||
    c.includes("mobile") ||
    c.includes("electronic")
  ) {
    return "plinth-ice";
  }
  return "plinth-stone";
}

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
  const resolvedImage =
    productImage ||
    item?.thumbnail ||
    item?.image ||
    (Array.isArray(item?.images) ? item.images[0] : "");
  const resolvedTitle = productTitle || item?.title || "Product";
  const resolvedCategory = productCatagory || item?.category || "";
  const navigate = useNavigate();
  const dispatch = useDispatch();
  const { t } = useLocalization();
  const [justAdded, setJustAdded] = useState(false);

  const wishProduct = useSelector((state) => state.wishList.wishProduct || []);
  const isWishlisted = wishProduct.some(
    (w) => String(w.id) === String(resolvedId)
  );
  const stockCount = item?.stock !== undefined ? Number(item.stock) : 99;
  const isOutOfStock = stockCount <= 0;

  // Authoritative USD pricing & campaign expiry check (no countdown timers on listing cards)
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
      title: resolvedTitle,
      category: resolvedCategory,
    }
  );
  const plinthClass = resolvePlinthClass(resolvedCategory, taxonomy?.department);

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
        title: resolvedTitle,
        category: resolvedCategory,
      }
    );
    const defaultSize = variants.sizes[0] || "";
    const defaultColor = variants.colors[0]?.name || "";

    dispatch(
      addToCart({
        ...item,
        id: resolvedId,
        title: resolvedTitle,
        price: effectivePrice,
        originalPrice: regularPrice,
        discountPercent: activeDiscountPct,
        discountPercentage: activeDiscountPct,
        effectivePrice,
        image: resolvedImage,
        thumbnail: resolvedImage,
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
      title: resolvedTitle,
      quantity: 1,
      size: defaultSize,
      color: defaultColor,
    });
    setTimeout(() => setJustAdded(false), 1400);
  };

  const handleWishlist = (e) => {
    e.stopPropagation();
    const payload = {
      ...item,
      id: resolvedId,
      title: resolvedTitle,
      price: regularPrice,
      discountPercentage: activeDiscountPct,
      effectivePrice,
      thumbnail: resolvedImage,
      category: resolvedCategory,
      quantity: 1,
      qun: 1,
    };
    if (isWishlisted) {
      dispatch(deleteWishEndevisual(payload));
    } else {
      dispatch(addWishList(payload));
    }
    toast.success(
      isWishlisted
        ? `Removed "${resolvedTitle}" from Wishlist`
        : `Saved "${resolvedTitle}" to Wishlist`
    );
  };

  const handleNavigateDetail = () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    navigate(`/shop/${resolvedId}`);
  };

  const ratingValue = Math.max(
    1,
    Math.min(5, Math.round(Number(item?.rating || 4.5)))
  );

  return (
    <article
      data-testid={`product-card-${resolvedId}`}
      className="relative group flex flex-col h-full bg-white border border-[#E5E2DA] hover:border-[#142A22]/50 overflow-hidden transition-all duration-200 hover:shadow-[0_10px_28px_rgba(18,19,22,0.06)]"
    >
      <div
        onClick={handleNavigateDetail}
        className={`cursor-pointer relative overflow-hidden ${plinthClass} aspect-[4/5] flex items-center justify-center`}
      >
        <Image
          item={item}
          productId={resolvedId}
          src={resolvedImage}
          alt={resolvedTitle}
          width={280}
          height={340}
          loading={isPriority ? "eager" : "lazy"}
          fetchPriority={isPriority ? "high" : "auto"}
          className="w-full h-full object-contain p-3.5 mix-blend-multiply transition-transform duration-300 group-hover:scale-105"
        />

        {/* Wishlist Heart Quick Button (Accessible 36px+ touch area) */}
        <button
          type="button"
          aria-label={
            isWishlisted ? "Remove from wishlist" : "Add to wishlist"
          }
          onClick={handleWishlist}
          className="absolute top-2.5 right-2.5 z-10 w-9 h-9 rounded-full bg-white/95 border border-[#E5E2DA] shadow-2xs flex items-center justify-center text-[#121316] hover:text-[#C8231E] transition-colors cursor-pointer"
        >
          {isWishlisted ? (
            <FaHeart className="text-[#C8231E] text-sm" />
          ) : (
            <FaRegHeart className="text-sm" />
          )}
        </button>

        {/* Desktop Hover Add-to-Bag Bar */}
        <button
          type="button"
          onClick={handleAddToCart}
          disabled={isOutOfStock}
          className={`hidden lg:flex w-[calc(100%-16px)] min-h-[38px] py-2 font-bold text-xs uppercase tracking-[0.12em] cursor-pointer absolute bottom-2 left-2 right-2 duration-200 items-center justify-center gap-1.5 shadow-sm ${
            isOutOfStock
              ? "bg-gray-300 text-gray-600 cursor-not-allowed opacity-100"
              : justAdded
                ? "bg-[#142A22] text-white opacity-100"
                : "bg-[#121316]/95 hover:bg-[#142A22] text-white opacity-0 group-hover:opacity-100"
          }`}
        >
          {isOutOfStock ? (
            t("product.outOfStock", "OUT OF STOCK")
          ) : justAdded ? (
            <>
              <FaCheck /> {t("product.addedToCart", "ADDED")}
            </>
          ) : (
            t("product.addToCart", "ADD TO BAG")
          )}
        </button>

        {/* Top-Left Status / Percentage Savings Badge (No Countdown Timers on Cards!) */}
        <div className="flex flex-col gap-1 absolute top-2.5 left-2.5 z-10 pointer-events-none">
          {isOutOfStock ? (
            <span className="py-1 px-2 bg-[#0D0E11] font-bold text-[10px] uppercase tracking-wider text-white">
              {t("product.soldOut", "SOLD OUT")}
            </span>
          ) : (
            <>
              {badgeText && (
                <span className="py-0.5 px-2 bg-[#0D0E11] font-bold text-[10px] uppercase tracking-wider text-white">
                  {badgeText}
                </span>
              )}
              {discountState.isDiscountActive && (
                <span
                  data-testid="product-discount-pct-badge"
                  className="hybrid-mono py-1 px-2 bg-[#C8231E] font-extrabold text-[11px] text-white shadow-2xs"
                >
                  -{activeDiscountPct}% {t("product.off", "OFF")}
                </span>
              )}
            </>
          )}
        </div>
      </div>

      {/* Product Card Details + Concept 03 Tactile '+' Quick-Add */}
      <div
        onClick={handleNavigateDetail}
        className="flex flex-col flex-1 justify-between pt-2.5 pb-2.5 px-2.5 sm:px-3 cursor-pointer"
      >
        <div>
          <Flex className="justify-between items-center gap-1">
            <span className="hybrid-mono text-[10px] text-[#64635E] font-semibold uppercase tracking-[0.12em] truncate">
              {taxonomy?.departmentName || resolvedCategory}
            </span>
            <div
              role="img"
              className="flex items-center gap-0.5 text-[#C28A1E] text-[10px] shrink-0"
              aria-label={`Rated ${ratingValue} out of 5 stars`}
            >
              {Array.from({ length: ratingValue }).map((_, idx) => (
                <FaStar key={idx} />
              ))}
            </div>
          </Flex>

          <h2 className="text-xs sm:text-sm font-bold text-[#121316] line-clamp-1 mt-1 group-hover:text-[#142A22] transition-colors">
            {resolvedTitle}
          </h2>
        </div>

        <div className="mt-2.5 pt-2 border-t border-[#ECEAE3] flex items-center justify-between gap-1.5">
          <div className="min-w-0">
            {discountState.isDiscountActive ? (
              <div className="flex flex-col">
                <div className="flex items-baseline gap-1.5 flex-wrap">
                  <span
                    className="hybrid-mono text-sm sm:text-[15px] font-extrabold text-[#C8231E]"
                    data-testid="product-effective-price"
                  >
                    ${effectivePrice.toFixed(2)}
                  </span>
                  <span
                    className="hybrid-mono text-[11px] font-medium text-[#75746E] line-through"
                    data-testid="product-regular-price"
                  >
                    ${regularPrice.toFixed(2)}
                  </span>
                </div>
                <span className="hybrid-mono text-[10px] font-bold text-[#142A22]">
                  {t("product.youSave", "Save")} {activeDiscountPct}% ($
                  {discountState.savingsAmount.toFixed(2)})
                </span>
              </div>
            ) : (
              <span
                className="hybrid-mono text-sm sm:text-[15px] font-extrabold text-[#121316]"
                data-testid="product-regular-price"
              >
                ${regularPrice.toFixed(2)}
              </span>
            )}
          </div>

          {/* Concept 03 One-Thumb Mobile '+' Quick-Add Trigger */}
          <button
            type="button"
            onClick={handleAddToCart}
            disabled={isOutOfStock}
            aria-label={
              isOutOfStock
                ? `${resolvedTitle} out of stock`
                : `Quick add ${resolvedTitle} to shopping bag`
            }
            data-testid={`mobile-quick-add-${resolvedId}`}
            className={`lg:hidden w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              isOutOfStock
                ? "bg-gray-200 text-gray-400 cursor-not-allowed"
                : justAdded
                  ? "bg-emerald-700 text-white"
                  : "bg-[#142A22] hover:bg-[#0D0E11] text-white"
            }`}
          >
            {justAdded ? <FaCheck className="text-xs" /> : <FaPlus className="text-xs" />}
          </button>
        </div>
      </div>
    </article>
  );
};

export default Product;
