import React, { Suspense, lazy, useEffect, useMemo, useState } from "react";
import {
  BellRing,
  Gift,
  GitCompare,
  Heart,
  RotateCcw,
  Share2,
  ShieldCheck,
  Truck,
  Zap,
} from "lucide-react";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate, useParams, useSearchParams } from "react-router";
import toast, { Toaster } from "react-hot-toast";
import ProductImageGallery from "./details/ProductImageGallery";
import ProductVariantPicker from "./details/ProductVariantPicker";

const Reviews = lazy(() => import("./Reviews"));
const AdditionalInformation = lazy(() => import("./AdditionalInformation"));
const SizeGuideModal = lazy(() => import("./details/SizeGuideModal"));
const ProductShareSheet = lazy(() => import("./details/ProductShareSheet"));
const VariantWaitlistModal = lazy(() => import("./details/VariantWaitlistModal"));
import {
  addToCart,
  requestOpenCartDrawer,
  sanitizeClientProductMessage,
} from "../../slices/cartSlice";
import { addWishList } from "../../slices/wishListSlice";
import { Allitem } from "../../slices/AllProductSlice";
import { productDetail } from "../../slices/ProductDetailsSlice";
import {
  applyRemoteStoreConfig,
  emitFirstPartyAnalyticsSignal,
  fetchCatalogProducts,
  fetchStoreDataFromMongo,
  getInitialCatalogSnapshot,
  invalidateCatalogCache,
} from "../../services/api";
import {
  getProductDiscountState,
  pad2,
  useNowTick,
} from "../../utils/discountTimer";
import {
  getProductFreeGiftConfig,
  recordRecentlyViewedProduct,
} from "../../utils/cartPromotions";
import { classifyProductTaxonomy } from "../../utils/categoryTaxonomy";
import {
  resolveProductVariants,
  resolveSelectedVariantState,
} from "../../utils/productVariants";
import { buildProductSeoConfig, usePageSeo } from "../../utils/seo";
import { toggleProductInCompare } from "../../utils/smartSearchAndCompare";
import { useLocalization } from "../../i18n/LocalizationContext";

export default function ProductDetails() {
  const detailsProduct = useSelector(
    (state) => state.clickProductDetails.Details
  );
  const catalogProducts = useSelector((state) => state.AllProduct.Products);
  const cartItems = useSelector((state) => state.cart.products);
  const { id: routeParamId } = useParams();
  const [searchParams] = useSearchParams();
  const productIdParam = searchParams.get("id") || routeParamId;
  const dispatch = useDispatch();
  const navigate = useNavigate();

  const targetId = productIdParam || detailsProduct?.id || 1;
  const prefetchedCustomMatch = useMemo(() => {
    if (typeof window === "undefined") return null;
    const list =
      window.__UMMO_PREFETCHED_STORE_DATA_VALUE__?.storeConfig
        ?.customProducts;
    if (!Array.isArray(list)) return null;
    return list.find((p) => String(p?.id) === String(targetId)) || null;
  }, [targetId]);
  const validDetailsProduct =
    detailsProduct?.id &&
    (!productIdParam || String(detailsProduct.id) === String(productIdParam))
      ? detailsProduct
      : null;
  const directReduxMatch =
    catalogProducts && catalogProducts.length > 0
      ? catalogProducts.find((p) => String(p.id) === String(targetId))
      : null;
  const fallbackCatalog =
    directReduxMatch || validDetailsProduct || prefetchedCustomMatch
      ? catalogProducts || []
      : catalogProducts && catalogProducts.length > 0
        ? catalogProducts
        : getInitialCatalogSnapshot();
  const liveProduct =
    directReduxMatch ||
    validDetailsProduct ||
    prefetchedCustomMatch ||
    fallbackCatalog.find((p) => String(p.id) === String(targetId)) ||
    (!productIdParam ? fallbackCatalog[0] : null);

  const variantInfo = useMemo(
    () => resolveProductVariants(liveProduct),
    [liveProduct]
  );
  const { lang } = useLocalization();
  const deepLinkedSize = searchParams.get("size") || "";
  const deepLinkedColor = searchParams.get("color") || "";

  const [activeTab, setActiveTab] = useState("description");
  const [selectedSize, setSelectedSize] = useState(() => {
    if (
      deepLinkedSize &&
      variantInfo.sizes.some(
        (s) => s.toLowerCase() === deepLinkedSize.toLowerCase()
      )
    ) {
      return (
        variantInfo.sizes.find(
          (s) => s.toLowerCase() === deepLinkedSize.toLowerCase()
        ) || ""
      );
    }
    return variantInfo.sizes[0] || "";
  });
  const [selectedColor, setSelectedColor] = useState(() => {
    if (
      deepLinkedColor &&
      variantInfo.colors.some(
        (c) => c.name.toLowerCase() === deepLinkedColor.toLowerCase()
      )
    ) {
      return (
        variantInfo.colors.find(
          (c) => c.name.toLowerCase() === deepLinkedColor.toLowerCase()
        )?.name || ""
      );
    }
    return variantInfo.colors[0]?.name || "";
  });
  const [quantity, setQuantity] = useState(1);
  const [optionalMessage, setOptionalMessage] = useState("");
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [showSizeGuide, setShowSizeGuide] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showWaitlistModal, setShowWaitlistModal] = useState(false);

  const freeGiftConfig = getProductFreeGiftConfig(liveProduct, catalogProducts);

  const sizesKey = variantInfo.sizes.join("|");
  const colorsKey = variantInfo.colors.map((c) => c.name).join("|");

  useEffect(() => {
    setSelectedSize((prev) => {
      if (
        deepLinkedSize &&
        variantInfo.sizes.some(
          (s) => s.toLowerCase() === deepLinkedSize.toLowerCase()
        )
      ) {
        return (
          variantInfo.sizes.find(
            (s) => s.toLowerCase() === deepLinkedSize.toLowerCase()
          ) || ""
        );
      }
      return variantInfo.sizes.includes(prev) ? prev : variantInfo.sizes[0] || "";
    });
  }, [liveProduct?.id, sizesKey, variantInfo.sizes, deepLinkedSize]);

  useEffect(() => {
    setSelectedColor((prev) => {
      if (
        deepLinkedColor &&
        variantInfo.colors.some(
          (c) => c.name.toLowerCase() === deepLinkedColor.toLowerCase()
        )
      ) {
        return (
          variantInfo.colors.find(
            (c) => c.name.toLowerCase() === deepLinkedColor.toLowerCase()
          )?.name || ""
        );
      }
      return variantInfo.colors.some((c) => c.name === prev)
        ? prev
        : variantInfo.colors[0]?.name || "";
    });
  }, [liveProduct?.id, colorsKey, variantInfo.colors, deepLinkedColor]);

  useEffect(() => {
    if (!liveProduct?.id) return undefined;
    const timer = setTimeout(() => {
      recordRecentlyViewedProduct(liveProduct);
      emitFirstPartyAnalyticsSignal({
        signalType: "PRODUCT_VIEW",
        productId: String(liveProduct.id),
      });
    }, 1500);
    return () => clearTimeout(timer);
  }, [liveProduct?.id, liveProduct]);

  useEffect(() => {
    setActiveImageIdx(0);
    setQuantity(1);
    setOptionalMessage("");
  }, [targetId]);

  useEffect(() => {
    let active = true;
    const needsRemoteLookup =
      productIdParam && String(liveProduct?.id) !== String(productIdParam);

    if (needsRemoteLookup) {
      let deferTimer = null;
      const inflightPrefetch =
        typeof window !== "undefined" &&
        window.__UMMO_PREFETCHED_STORE_DATA__ &&
        typeof window.__UMMO_PREFETCHED_STORE_DATA__.then === "function"
          ? window.__UMMO_PREFETCHED_STORE_DATA__
          : null;
      (inflightPrefetch || fetchStoreDataFromMongo())
        .then((remote) => {
          if (!active) return;
          if (remote?.storeConfig) {
            applyRemoteStoreConfig(remote.storeConfig);
            invalidateCatalogCache();
          }
          const fastCustom = Array.isArray(remote?.storeConfig?.customProducts)
            ? remote.storeConfig.customProducts.find(
                (p) => String(p?.id) === String(productIdParam)
              )
            : null;
          if (fastCustom) {
            dispatch(productDetail(fastCustom));
            deferTimer = setTimeout(() => {
              if (!active) return;
              dispatch(Allitem(getInitialCatalogSnapshot()));
            }, 4800);
            return;
          }
          const freshList = getInitialCatalogSnapshot();
          dispatch(Allitem(freshList));
          const matched = freshList.find(
            (p) => String(p.id) === String(productIdParam)
          );
          if (matched) {
            dispatch(productDetail(matched));
          }
        })
        .catch(() => {});
      return () => {
        active = false;
        if (deferTimer) clearTimeout(deferTimer);
      };
    }

    const timer = setTimeout(() => {
      fetchCatalogProducts(200).then((products) => {
        if (!active || !products?.length) return;
        const matched = productIdParam
          ? products.find((p) => String(p.id) === String(productIdParam))
          : products[0];
        if (
          matched &&
          (!detailsProduct?.id ||
            String(detailsProduct.id) !== String(matched.id)) &&
          String(liveProduct?.id) !== String(matched.id)
        ) {
          dispatch(productDetail(matched));
        }
      });
    }, 4800);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [detailsProduct?.id, liveProduct?.id, productIdParam, dispatch]);

  const selectedVariantState = useMemo(
    () =>
      resolveSelectedVariantState(liveProduct, selectedSize, selectedColor),
    [liveProduct, selectedSize, selectedColor]
  );

  const hasTimer = Boolean(
    liveProduct?.discountEndTime && liveProduct.discountEndTime !== "none"
  );
  const pricedProductForVariant = useMemo(
    () =>
      selectedVariantState.priceOverride
        ? { ...liveProduct, price: selectedVariantState.priceOverride }
        : liveProduct,
    [liveProduct, selectedVariantState.priceOverride]
  );
  const discountState = useMemo(
    () => getProductDiscountState(pricedProductForVariant),
    [pricedProductForVariant]
  );
  const stockCount = selectedVariantState.stock;
  const taxonomy = useMemo(
    () => classifyProductTaxonomy(liveProduct),
    [liveProduct]
  );

  usePageSeo(
    buildProductSeoConfig(
      { ...pricedProductForVariant, stock: stockCount },
      discountState,
      taxonomy
    )
  );

  const galleryImages =
    Array.isArray(liveProduct?.images) && liveProduct.images.length > 0
      ? liveProduct.images
      : [liveProduct?.thumbnail].filter(Boolean);
  const activeImage =
    galleryImages[activeImageIdx] || liveProduct?.thumbnail || "";

  function handleAddToCart(redirectToCheckout = false, customQty = null) {
    if (!liveProduct?.id) return;
    if (stockCount <= 0) {
      toast.error("Sorry, this product is currently out of stock.");
      return;
    }
    const requestedQty = Math.max(
      1,
      Number(customQty !== null ? customQty : quantity) || 1
    );
    const cleanedMessage = sanitizeClientProductMessage(optionalMessage).trim();
    const chosenSize = variantInfo.sizes.length > 0 ? selectedSize : "";
    const chosenColor = variantInfo.colors.length > 0 ? selectedColor : "";

    const existingLineQty = (cartItems || [])
      .filter(
        (ci) =>
          String(ci.id) === String(liveProduct.id) &&
          String(ci.size || "") === String(chosenSize) &&
          String(ci.color || "") === String(chosenColor) &&
          String(ci.optionalMessage || "").trim() === cleanedMessage
      )
      .reduce((sum, ci) => sum + Math.max(1, Number(ci.quantity || 1)), 0);

    if (existingLineQty >= stockCount) {
      toast.error(
        `Maximum available stock (${stockCount}) reached in your shopping bag.`
      );
      if (!redirectToCheckout) {
        requestOpenCartDrawer({
          title: liveProduct.title,
          quantity: 0,
          size: chosenSize,
          color: chosenColor,
        });
      }
      return;
    }

    const finalQty = Math.min(
      requestedQty,
      Math.max(1, stockCount - existingLineQty)
    );
    const latestDiscount = getProductDiscountState(liveProduct);

    dispatch(
      addToCart({
        id: liveProduct.id,
        productId: liveProduct.id,
        title: liveProduct.title,
        productNameSnapshot: liveProduct.title,
        price: latestDiscount.effectivePrice,
        unitPriceSnapshot: latestDiscount.effectivePrice,
        originalPrice: latestDiscount.originalPrice,
        discountPercent: latestDiscount.discountPercent,
        discountPercentage: liveProduct.discountPercentage,
        discountEndTime: liveProduct.discountEndTime || null,
        freeGift: liveProduct.freeGift || null,
        image: liveProduct.thumbnail,
        thumbnail: liveProduct.thumbnail,
        productImageSnapshot: liveProduct.thumbnail,
        quantity: finalQty,
        stock: stockCount,
        size: chosenSize,
        color: chosenColor,
        optionalMessage: cleanedMessage,
      })
    );
    emitFirstPartyAnalyticsSignal({
      signalType: "ADD_TO_CART",
      productId: String(liveProduct.id),
    });
    setOptionalMessage("");
    const variantSuffix = [chosenSize, chosenColor].filter(Boolean).join(" / ");
    if (redirectToCheckout) {
      navigate("/billing");
      return;
    }

    if (freeGiftConfig && finalQty + existingLineQty >= freeGiftConfig.minBuyQty) {
      const earnedGifts =
        Math.floor((finalQty + existingLineQty) / freeGiftConfig.minBuyQty) *
        freeGiftConfig.giftQty;
      toast.success(
        `Added ${finalQty} × ${liveProduct.title}${variantSuffix ? ` (${variantSuffix})` : ""} + 🎁 ${earnedGifts}x FREE "${freeGiftConfig.giftName}"!`
      );
    }
    requestOpenCartDrawer({
      title: liveProduct.title,
      quantity: finalQty,
      size: chosenSize,
      color: chosenColor,
      optionalMessage: cleanedMessage,
    });
  }

  function handleWishList() {
    if (!liveProduct?.id) return;
    dispatch(addWishList(liveProduct));
    toast.success("Added to your wishlist!");
  }

  function handleShare() {
    setShowShareModal(true);
  }

  function handleCompare() {
    if (!liveProduct?.id) return;
    const res = toggleProductInCompare(liveProduct);
    emitFirstPartyAnalyticsSignal({
      signalType: "PRODUCT_COMPARE",
      productId: String(liveProduct.id),
    });
    toast.success(
      res.added
        ? `Added "${liveProduct.title}" to comparison tray (${res.list.length}/4)`
        : `Removed "${liveProduct.title}" from comparison`
    );
  }

  if (!liveProduct?.id) {
    return (
      <div
        aria-busy="true"
        className="min-h-[1820px] lg:min-h-[1240px] bg-white font-jost text-primary px-3"
      >
        <div className="mx-auto container px-4 py-8 sm:px-4 md:px-0 lg:py-12">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-2 lg:gap-20">
            <div className="aspect-square w-full bg-[#EDECE9] rounded-sm" />
            <div className="space-y-5 py-2">
              <div className="h-5 w-48 bg-gray-100 rounded" />
              <div className="h-9 w-4/5 bg-gray-100 rounded" />
              <div className="h-8 w-32 bg-gray-100 rounded" />
              <div className="h-24 w-full bg-gray-50 rounded" />
              <div className="h-16 w-64 bg-gray-100 rounded" />
              <div className="h-14 w-full bg-gray-100 rounded" />
              <p className="text-xs text-gray-500 pt-2">
                Loading product details...
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[1520px] lg:min-h-[1180px] bg-[#fffefa] font-jost text-[#171a19]">
      <Toaster position="top-center" />
      <div className="max-w-[1600px] mx-auto">
        <div className="grid grid-cols-1 lg:grid-cols-[58%_42%] border-b border-[#ecebe5]">
          <ProductImageGallery
            product={liveProduct}
            productId={liveProduct.id}
            galleryImages={galleryImages}
            activeImage={activeImage}
            activeImageIdx={activeImageIdx}
            setActiveImageIdx={setActiveImageIdx}
            productTitle={liveProduct.title}
            imageAlt={liveProduct.imageAlt || liveProduct.title}
            videoUrl={liveProduct.videoUrl || ""}
            discountState={discountState}
          />

          <div className="px-5 sm:px-9 lg:px-12 xl:px-14 py-8 sm:py-11 lg:py-14 flex flex-col justify-center bg-[#fffefa]">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs font-extrabold uppercase tracking-[0.11em] text-[#555e58]">
              <div className="flex flex-wrap items-center gap-1">
                <span
                  className="cursor-pointer hover:text-[#171a19]"
                  onClick={() => navigate("/")}
                >
                  HOME
                </span>
                <span className="mx-0.5">/</span>
                <span
                  className="cursor-pointer hover:text-[#171a19]"
                  onClick={() => navigate("/shop")}
                >
                  THE EDIT
                </span>
                <span className="mx-0.5">/</span>
                <span
                  className="cursor-pointer text-[#171a19] hover:underline"
                  onClick={() => navigate(`/category/${taxonomy.department}`)}
                >
                  {taxonomy.departmentName}
                </span>
              </div>
              <span
                className={`px-3 py-1 rounded-full text-xs font-extrabold ${
                  stockCount > 0
                    ? "bg-[#e0f1cd] text-[#113d30]"
                    : "bg-red-50 text-red-800"
                }`}
              >
                {stockCount > 0
                  ? `In Stock (${stockCount} available)`
                  : "Out of Stock"}
              </span>
            </div>

            <div className="flex flex-col">
              <h1 className="v5-display text-[40px] sm:text-[54px] xl:text-[66px] text-[#171a19]">
                {lang === "bn" && liveProduct.titleBn
                  ? liveProduct.titleBn
                  : liveProduct.title}
              </h1>

              <p className="mt-4 text-sm sm:text-[15px] leading-relaxed text-[#4f5853] max-w-[470px]">
                {lang === "bn" && liveProduct.descriptionBn
                  ? liveProduct.descriptionBn
                  : liveProduct.description}
              </p>

              <div className="mt-5 flex flex-wrap items-baseline gap-3">
                <span className="hybrid-mono text-[26px] sm:text-[30px] font-black text-[#171a19]">
                  ${discountState.effectivePrice.toFixed(2)}
                </span>
                {discountState.isDiscountActive && (
                  <>
                    <span className="hybrid-mono text-base sm:text-lg text-[#525852] line-through font-medium">
                      ${discountState.regularPrice.toFixed(2)}
                    </span>
                    <span className="text-xs font-extrabold uppercase tracking-wider bg-[#e0f1cd] text-[#113d30] px-3 py-1 rounded-full">
                      Save ${discountState.savingsAmount.toFixed(2)} (-
                      {discountState.discountPercentage}% OFF)
                    </span>
                  </>
                )}
              </div>

              {hasTimer && discountState.hasActiveTimer && (
                <SingleProductCountdownBanner
                  pricedProduct={pricedProductForVariant}
                />
              )}

              {stockCount > 0 && stockCount <= 15 && (
                <div className="mt-4">
                  <p className="text-xs font-medium text-amber-800 mb-1">
                    Hurry! Only <strong>{stockCount}</strong> items left in
                    stock.
                  </p>
                  <div className="w-full h-1.5 bg-gray-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-amber-500 rounded-full transition-all"
                      style={{
                        width: `${Math.min(100, Math.max(15, (stockCount / 20) * 100))}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              <ProductVariantPicker
                variantInfo={variantInfo}
                selectedSize={selectedSize}
                setSelectedSize={setSelectedSize}
                selectedColor={selectedColor}
                setSelectedColor={setSelectedColor}
                onOpenSizeGuide={() => setShowSizeGuide(true)}
              />

              <div className="mt-5 p-3.5 rounded-lg border border-gray-200 bg-gray-50/70">
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="product-optional-message"
                    className="text-xs sm:text-[13px] font-semibold uppercase tracking-wider text-primary"
                  >
                    Message for this product (optional)
                  </label>
                  <span
                    className={`text-xs font-mono ${
                      optionalMessage.length >= 480
                        ? "text-[#D6001C] font-bold"
                        : "text-gray-600"
                    }`}
                  >
                    {optionalMessage.length}/500
                  </span>
                </div>
                <input
                  id="product-optional-message"
                  type="text"
                  maxLength={500}
                  value={optionalMessage}
                  onChange={(e) =>
                    setOptionalMessage(
                      sanitizeClientProductMessage(e.target.value)
                    )
                  }
                  placeholder="e.g. Please wrap this product as a gift / pack separately..."
                  className="w-full border border-gray-300 bg-white rounded px-3 py-2.5 text-sm text-primary outline-none focus:border-primary"
                />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[
                    "Please wrap this product as a gift.",
                    "Please pack this item separately.",
                    "Please check the selected color carefully.",
                    "This item is for a birthday.",
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setOptionalMessage(preset)}
                      className="text-xs bg-white hover:bg-gray-100 text-gray-700 border border-gray-200 rounded px-2.5 py-1 cursor-pointer transition-colors"
                    >
                      + {preset}
                    </button>
                  ))}
                </div>
              </div>

              {stockCount <= 0 ? (
                <div
                  className="mt-6 p-4 rounded-xl border border-amber-300 bg-amber-50/80 space-y-3"
                  data-testid="variant-out-of-stock-box"
                >
                  <p className="text-xs font-semibold text-amber-950">
                    The selected variant{" "}
                    <strong>
                      {[selectedColor, selectedSize].filter(Boolean).join(" / ") ||
                        "Standard"}
                    </strong>{" "}
                    is currently sold out. Select another available size/color above or request an automatic restock alert below.
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowWaitlistModal(true)}
                    data-testid="open-waitlist-btn"
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 bg-gray-900 hover:bg-gray-800 text-white text-xs font-bold uppercase tracking-wider px-6 py-3.5 rounded-xl cursor-pointer"
                  >
                    <BellRing size={15} />
                    Notify Me When Available
                  </button>
                </div>
              ) : (
                <div className="mt-6 space-y-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex items-center border border-[#d7dbd6] rounded-full h-[52px] px-3.5 gap-3 bg-[#fffefa]">
                      <button
                        type="button"
                        aria-label="Decrease quantity"
                        onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                        className="text-lg font-bold cursor-pointer px-1"
                      >
                        −
                      </button>
                      <span className="text-sm font-extrabold w-5 text-center">
                        {quantity}
                      </span>
                      <button
                        type="button"
                        aria-label="Increase quantity"
                        onClick={() =>
                          setQuantity((q) =>
                            Math.min(Math.max(1, stockCount), q + 1)
                          )
                        }
                        className="text-lg font-bold cursor-pointer px-1"
                      >
                        +
                      </button>
                    </div>

                    <button
                      type="button"
                      data-testid="add-to-cart-btn"
                      onClick={() => handleAddToCart(false)}
                      className="flex-1 cursor-pointer bg-[#143c32] hover:bg-[#082d25] text-white rounded-full h-[52px] px-6 text-xs sm:text-[13.5px] font-extrabold uppercase tracking-[0.1em] inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <span>
                        ADD TO BAG — $
                        {(discountState.effectivePrice * quantity).toFixed(2)}
                      </span>
                      <span aria-hidden="true">↗</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleWishList}
                      aria-label="Save product to wishlist"
                      className="w-[52px] h-[52px] rounded-full border border-[#bdc7c0] bg-white hover:border-[#17291f] flex items-center justify-center text-[#171a19] shrink-0 cursor-pointer transition-colors"
                    >
                      <Heart size={19} strokeWidth={1.75} />
                    </button>
                  </div>

                  <button
                    type="button"
                    data-testid="buy-now-btn"
                    onClick={() => handleAddToCart(true)}
                    className="w-full cursor-pointer border border-[#17291f] rounded-full h-[46px] px-6 text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.1em] text-[#17291f] hover:bg-[#17291f] hover:text-white transition-colors"
                  >
                    Buy Now · Instant Checkout
                  </button>
                </div>
              )}

              {freeGiftConfig && stockCount > 0 && (
                <div className="mt-4 p-3.5 rounded-lg border border-emerald-300 bg-emerald-50/70 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 text-xs text-emerald-950">
                    {freeGiftConfig.giftImage ? (
                      <img
                        src={freeGiftConfig.giftImage}
                        alt={freeGiftConfig.giftName}
                        className="w-11 h-11 rounded object-contain bg-white border border-emerald-200 p-0.5 shrink-0"
                      />
                    ) : (
                      <Gift size={20} className="text-emerald-700 shrink-0" />
                    )}
                    <div>
                      <p className="font-bold uppercase tracking-wide text-emerald-900">
                        🎁 Free Gift With This Product!
                      </p>
                      <p className="text-[11px] text-emerald-800">
                        Buy{" "}
                        <strong>
                          {freeGiftConfig.minBuyQty} unit
                          {freeGiftConfig.minBuyQty > 1 ? "s" : ""}
                        </strong>{" "}
                        of this product &amp; get{" "}
                        <strong>
                          {freeGiftConfig.giftQty}x {freeGiftConfig.giftName}
                        </strong>{" "}
                        for{" "}
                        <strong className="text-emerald-700">
                          $0.00 (FREE)
                        </strong>
                        !
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      handleAddToCart(false, freeGiftConfig.minBuyQty)
                    }
                    className="bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold uppercase tracking-wider px-4 py-2 rounded cursor-pointer transition-colors"
                  >
                    + Buy {freeGiftConfig.minBuyQty} &amp; Get Free Gift
                  </button>
                </div>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-6 font-medium leading-6 text-[13px] text-primary">
                <button
                  type="button"
                  onClick={handleWishList}
                  className="flex items-center gap-2 transition-colors hover:text-gray cursor-pointer"
                >
                  <Heart size={15} strokeWidth={1.75} />
                  ADD TO WISHLIST
                </button>
                <button
                  type="button"
                  onClick={handleShare}
                  data-testid="product-share-btn"
                  className="flex items-center gap-2 transition-colors hover:text-gray cursor-pointer"
                >
                  <Share2 size={15} strokeWidth={1.75} />
                  SHARE
                </button>
                <button
                  type="button"
                  onClick={handleCompare}
                  data-testid="product-compare-btn"
                  className="flex items-center gap-2 transition-colors hover:text-gray cursor-pointer"
                >
                  <GitCompare size={15} />
                  COMPARE
                </button>
              </div>

              <div className="mt-6 grid grid-cols-3 gap-2 pt-5 border-t border-[#e8e7df] text-xs font-semibold text-[#4f5853]">
                <div className="flex items-center gap-1.5">
                  <Truck size={15} className="text-[#143c32] shrink-0" />
                  <span>Free $100+ Delivery</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <RotateCcw size={15} className="text-[#143c32] shrink-0" />
                  <span>30-Day Easy Returns</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <ShieldCheck size={15} className="text-[#143c32] shrink-0" />
                  <span>Verified USD Checkout</span>
                </div>
              </div>

              <div className="mt-5 space-y-1.5 border-t border-gray/15 pt-4 text-[13px] sm:text-sm text-gray">
                <p>
                  SKU:{" "}
                  <span className="text-primary">
                    {selectedVariantState.sku ||
                      liveProduct.sku ||
                      `UMMO-${liveProduct.id}`}
                  </span>
                </p>
                <p>
                  CATEGORIES:{" "}
                  <span className="text-primary">{liveProduct.category}</span>
                </p>
                <p>
                  WARRANTY &amp; RETURNS:{" "}
                  <span className="text-primary">
                    {liveProduct.warrantyInfo ||
                      "30-Day Returns & Manufacturer Warranty"} •{" "}
                    {liveProduct.returnEligible === false
                      ? "Final Sale"
                      : "30-Day Easy Returns"}
                  </span>
                </p>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-14 border-b border-gray/15 sm:mt-20 px-4">
          <div className="flex flex-wrap justify-center gap-6 text-center text-[13px] sm:text-sm font-semibold tracking-wide sm:gap-12">
            {[
              { id: "description", label: "DESCRIPTION" },
              { id: "additional", label: "SPECIFICATIONS & CARE" },
              { id: "faqs", label: "DELIVERY, WARRANTY & FAQS" },
              {
                id: "reviews",
                label: `REVIEWS (${liveProduct.reviews?.length || 0})`,
              },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`relative pb-4 cursor-pointer transition-colors ${
                  activeTab === tab.id
                    ? "text-primary"
                    : "text-gray hover:text-primary"
                }`}
              >
                {tab.label}
                {activeTab === tab.id && (
                  <span className="absolute bottom-0 left-0 h-px w-full bg-primary" />
                )}
              </button>
            ))}
          </div>
        </div>

        {activeTab === "description" && (
          <div className="mx-auto mt-10 max-w-3xl sm:mt-14">
            <h2 className="text-base font-medium">Product Overview</h2>
            <p className="mt-4 text-sm leading-relaxed text-gray">
              {liveProduct.description}
            </p>
          </div>
        )}

        {activeTab === "additional" && (
          <div className="mx-auto mt-10 max-w-3xl text-gray sm:mt-14 min-h-[180px]">
            <Suspense fallback={<div className="min-h-[180px]" />}>
              <AdditionalInformation product={liveProduct} />
            </Suspense>
          </div>
        )}

        {activeTab === "faqs" && (
          <div className="mx-auto mt-10 max-w-3xl space-y-4 text-xs sm:text-sm text-gray-700 sm:mt-14">
            <div className="p-4 rounded-xl border border-gray-200 bg-gray-50">
              <h3 className="font-bold text-gray-900 mb-1">
                Shipping Zones &amp; Estimated Delivery Window
              </h3>
              <p>
                Standard Flat-Rate Delivery ($8.00 USD) arrives in 2–4 business days. Express Delivery ($15.00 USD) arrives in 1–2 business days. Eligible orders of $100.00 USD or more qualify for Free Standard Shipping.
              </p>
            </div>
            <div className="p-4 rounded-xl border border-gray-200 bg-gray-50">
              <h3 className="font-bold text-gray-900 mb-1">
                Care Instructions &amp; Warranty Policy
              </h3>
              <p>
                {liveProduct.careInstructions ||
                  "Follow garment/product care label instructions; store away from direct moisture and heat."}{" "}
                Covered by {liveProduct.warrantyInfo || "30-Day Returns & Manufacturer Warranty"} and 30-day unworn return eligibility.
              </p>
            </div>
          </div>
        )}

        {activeTab === "reviews" && (
          <div className="mx-auto mt-10 max-w-3xl text-sm text-gray sm:mt-14 min-h-[240px]">
            <Suspense fallback={<div className="min-h-[240px]" />}>
              <Reviews />
            </Suspense>
          </div>
        )}
      </div>

      {showSizeGuide && (
        <Suspense fallback={null}>
          <SizeGuideModal
            selectedSize={selectedSize}
            onClose={() => setShowSizeGuide(false)}
          />
        </Suspense>
      )}

      {showShareModal && (
        <Suspense fallback={null}>
          <ProductShareSheet
            product={liveProduct}
            selectedSize={selectedSize}
            selectedColor={selectedColor}
            onClose={() => setShowShareModal(false)}
          />
        </Suspense>
      )}

      {showWaitlistModal && (
        <Suspense fallback={null}>
          <VariantWaitlistModal
            product={liveProduct}
            selectedSize={selectedSize}
            selectedColor={selectedColor}
            onClose={() => setShowWaitlistModal(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

function SingleProductCountdownBanner({ pricedProduct }) {
  const now = useNowTick(true);
  const liveTick = getProductDiscountState(pricedProduct, now);
  if (!liveTick.hasActiveTimer) return null;

  return (
    <div
      className="mt-4 p-3.5 sm:p-4 rounded-xl bg-gradient-to-r from-[#fff5f5] to-[#fffbeb] border border-red-200"
      data-testid="single-product-countdown"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#B00017]">
          <Zap size={15} className="fill-[#B00017] shrink-0" />
          <span>Limited-Time Offer</span>
        </div>
        <div className="flex items-center gap-1.5 font-mono flex-wrap">
          <TimerBox value={pad2(liveTick.days)} label="Days" />
          <span className="font-bold text-[#B00017]">:</span>
          <TimerBox value={pad2(liveTick.hours)} label="Hours" />
          <span className="font-bold text-[#B00017]">:</span>
          <TimerBox value={pad2(liveTick.minutes)} label="Minutes" />
          <span className="font-bold text-[#B00017]">:</span>
          <TimerBox value={pad2(liveTick.seconds)} label="Seconds" />
        </div>
      </div>
    </div>
  );
}

function TimerBox({ value, label }) {
  return (
    <div className="bg-gray-900 text-white rounded px-2 py-1 text-center min-w-[44px]">
      <span className="block text-sm font-bold leading-tight">
        {value}
      </span>
      <span className="block text-[10.5px] text-gray-300 uppercase">{label}</span>
    </div>
  );
}
