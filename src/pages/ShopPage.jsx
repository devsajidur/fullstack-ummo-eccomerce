import React, { Suspense, lazy, useEffect, useState } from "react";
import ShopBanner from "../components/shop/ShopBanner";
import { usePageSeo } from "../utils/seo";

const ShopFilter = lazy(() => import("../components/shop/ShopFilter"));
const ShopAllProducts = lazy(() =>
  import("../components/shop/ShopAllProducts")
);
const ShopResponsive = lazy(() => import("../components/shop/ShopResponsive"));

const ShopPage = () => {
  const [currentPage, setCurrentPage] = useState(1);
  const [showCatalogGrid, setShowCatalogGrid] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() => {
    if (typeof window === "undefined" || !window.matchMedia) return true;
    return window.matchMedia("(min-width: 1024px)").matches;
  });

  usePageSeo({
    title: "Shop All Collections & Departments",
    description:
      "Browse all 194+ authentic UOMO products across Fashion, Footwear, Fragrances, Beauty, Electronics, Home & Living, and Daily Essentials.",
    canonicalPath: "/shop",
  });

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => setShowCatalogGrid(true));
    return () => window.cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const mq = window.matchMedia("(min-width: 1024px)");
    const handler = (e) => setIsDesktop(e.matches);
    if (mq.addEventListener) {
      mq.addEventListener("change", handler);
      return () => mq.removeEventListener("change", handler);
    }
    mq.addListener(handler);
    return () => mq.removeListener(handler);
  }, []);

  return (
    <div className="mb-25.25 overflow-x-hidden px-2">
      <ShopBanner />
      <div className="min-h-[1420px]">
        {showCatalogGrid && (
          <Suspense fallback={<div className="min-h-[1420px]" />}>
            {isDesktop ? (
              <div className="container flex justify-between gap-2 mt-9 xl:gap-15">
                <ShopFilter
                  currentPage={currentPage}
                  setCurrentPage={setCurrentPage}
                />
                <ShopAllProducts
                  currentPage={currentPage}
                  setCurrentPage={setCurrentPage}
                />
              </div>
            ) : (
              <div>
                <ShopResponsive />
              </div>
            )}
          </Suspense>
        )}
      </div>
    </div>
  );
};

export default ShopPage;
