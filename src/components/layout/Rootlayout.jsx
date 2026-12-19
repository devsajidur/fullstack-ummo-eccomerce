import React, { Suspense, lazy, useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router";
import Header from "./Header";
import Footer from "../Footer";
import ScrollToTop from "./scrolltotop/ScrollToTop";
import MobileBottomNav from "./MobileBottomNav";
import {
  clearComparedProducts,
  getComparedProducts,
  subscribeCompareChanges,
} from "../../utils/smartSearchAndCompare";

const AiShoppingAssistantWidget = lazy(() =>
  import("../ai/AiShoppingAssistantWidget")
);
const ProactiveNudge = lazy(() => import("../ai/ProactiveNudge"));
const ProductCompareDrawer = lazy(() =>
  import("../shop/ProductCompareDrawer")
);

const Rootlayout = () => {
  const location = useLocation();
  const isAdminRoute = (location.pathname || "").startsWith("/admin");
  const [aiOpened, setAiOpened] = useState(false);
  const [compareItems, setCompareItems] = useState(() => getComparedProducts());
  const [compareExpanded, setCompareExpanded] = useState(false);

  useEffect(() => {
    return subscribeCompareChanges((next) => {
      setCompareItems(next);
      if (!next || next.length === 0) {
        setCompareExpanded(false);
      }
    });
  }, []);

  return (
    <main
      className={`overflow-x-hidden w-full min-h-screen ${
        isAdminRoute ? "" : "pb-16 lg:pb-0"
      }`}
    >
      <ScrollToTop />
      {!isAdminRoute && <Header />}
      <Outlet />
      {!isAdminRoute && <Footer />}
      {!isAdminRoute &&
        compareItems.length > 0 &&
        (compareExpanded ? (
          <Suspense fallback={null}>
            <ProductCompareDrawer
              defaultExpanded
              onCloseExternal={() => setCompareExpanded(false)}
            />
          </Suspense>
        ) : (
          <div
            data-testid="compare-floating-pill"
            className="fixed bottom-20 lg:bottom-6 left-4 z-40 flex items-center gap-2 bg-white border border-gray-300 shadow-xl rounded-full pl-3.5 pr-2 py-1.5 text-sm"
          >
            <button
              type="button"
              onClick={() => setCompareExpanded(true)}
              className="inline-flex items-center gap-1.5 font-bold text-gray-900 cursor-pointer"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="18" cy="18" r="3" />
                <circle cx="6" cy="6" r="3" />
                <path d="M13 6h3a2 2 0 0 1 2 2v7" />
                <path d="M11 18H8a2 2 0 0 1-2-2V9" />
              </svg>
              Compare ({compareItems.length})
            </button>
            <button
              type="button"
              aria-label="Clear compared products"
              onClick={() => clearComparedProducts()}
              className="p-1 rounded-full text-gray-400 hover:text-red-600 cursor-pointer"
            >
              <svg
                width="13"
                height="13"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </button>
          </div>
        ))}
      {!isAdminRoute &&
        (aiOpened ? (
          <Suspense fallback={null}>
            <AiShoppingAssistantWidget
              defaultOpen
              onCloseExternal={() => setAiOpened(false)}
            />
          </Suspense>
        ) : (
          <button
            type="button"
            onClick={() => setAiOpened(true)}
            aria-label="Open UOMO AI Shopping Assistant"
            data-testid="ai-assistant-launcher"
            className="fixed bottom-20 lg:bottom-6 right-4 z-40 inline-flex items-center gap-2 bg-gray-900 hover:bg-gray-800 text-white text-sm font-bold px-4 py-3 rounded-full shadow-xl border border-white/15 cursor-pointer"
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="text-amber-300"
              aria-hidden="true"
            >
              <path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z" />
            </svg>
            <span>Ask AI (EN / বাংলা)</span>
          </button>
        ))}
      {!isAdminRoute && !aiOpened && (
        <Suspense fallback={null}>
          <ProactiveNudge onOpenChat={() => setAiOpened(true)} />
        </Suspense>
      )}
      {!isAdminRoute && <MobileBottomNav />}
    </main>
  );
};

export default Rootlayout;
