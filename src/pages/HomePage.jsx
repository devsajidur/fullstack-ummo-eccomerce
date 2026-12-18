import React, { Suspense, lazy } from "react";
import Banner from "../components/layout/home/Banner";
import TrendyProducts from "../components/layout/home/TrendyProducts";
import { usePageSeo } from "../utils/seo";

const SpringCollection = lazy(() =>
  import("../components/layout/home/SpringCollection")
);
const Category = lazy(() => import("../components/layout/home/Category"));
const BestDealsSection = lazy(() =>
  import("../components/layout/home/BestDealsSection")
);

const HomePage = () => {
  usePageSeo({
    title: "UOMO — Curated Objects & International Fashion Storefront",
    description:
      "Shop curated footwear drops, couture silhouettes, leather goods, precision timepieces, and lifestyle objects with transparent USD pricing and fast delivery.",
    canonicalPath: "/",
  });

  return (
    <>
      <Banner />
      <TrendyProducts />
      <Suspense fallback={null}>
        <SpringCollection />
        <Category />
        <BestDealsSection />
      </Suspense>
    </>
  );
};

export default HomePage;
