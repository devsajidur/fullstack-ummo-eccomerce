import React, { Suspense, lazy, useEffect, useState } from "react";
import ProductDetails from "../components/shopsingle/ProductDetails";

const RelatedProduct = lazy(() =>
  import("../components/shopsingle/RelatedProduct")
);

const ShopSingle = () => {
  const [showRelated, setShowRelated] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setShowRelated(true), 1400);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div>
      <ProductDetails />
      <section className="min-h-[420px] sm:min-h-[460px]">
        {showRelated && (
          <Suspense fallback={<div className="min-h-[420px] sm:min-h-[460px]" />}>
            <RelatedProduct />
          </Suspense>
        )}
      </section>
    </div>
  );
};

export default ShopSingle;
