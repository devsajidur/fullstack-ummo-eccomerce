import React, { Suspense, lazy, useEffect, useState } from "react";
import ShopBanner from "../components/shop/ShopBanner";
import ShopAllProducts from "../components/shop/ShopAllProducts";
import ShopResponsive from "../components/shop/ShopResponsive";
import { usePageSeo } from "../utils/seo";

const ShopFilter = lazy(() => import("../components/shop/ShopFilter"));

const ShopPage = () => {
  const [currentPage, setCurrentPage] = useState(1);
  const [isDesktop, setIsDesktop] = useState(() => {
    if (typeof window === "undefined" || !window.matchMedia) return true;
    return window.matchMedia("(min-width: 1024px)").matches;
  });

  usePageSeo({
    title: "Shop All Collections & Departments",
    description:
      "Browse all 194+ curated UOMO products across Fashion, Footwear, Fragrances, Beauty, Electronics, Home & Living, and Daily Essentials.",
    canonicalPath: "/shop",
  });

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
        {isDesktop ? (
          <div className="container flex justify-between gap-2 mt-9 xl:gap-15">
            <Suspense fallback={<div className="w-64 shrink-0" />}>
              <ShopFilter
                currentPage={currentPage}
                setCurrentPage={setCurrentPage}
              />
            </Suspense>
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
      </div>
    </div>
  );
};

export default ShopPage;
