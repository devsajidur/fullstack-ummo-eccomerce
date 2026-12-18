import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Menu, Search, User as UserIcon } from "lucide-react";
import { useDispatch, useSelector } from "react-redux";
import Container from "./common/Container";
import DesktopNavbar from "./header/DesktopNavbar";

const MobileNavDrawer = lazy(() => import("./header/MobileNavDrawer"));
const SlideOverCartDrawer = lazy(() => import("./header/SlideOverCartDrawer"));
import { clearSessionUser, onUserChanged } from "../../services/authSession";
import {
  emitFirstPartyAnalyticsSignal,
  fetchCatalogProducts,
  getInitialCatalogSnapshot,
  initStoreConfigSync,
} from "../../services/api";
import { searchCatalogWithTypoAndSynonyms } from "../../utils/smartSearchAndCompare";
import {
  CART_DRAWER_OPEN_EVENT,
  RemoveItem,
} from "../../slices/cartSlice";
import { resolveCartItemPricing } from "../../utils/cartPromotions";
import { useLocalization } from "../../i18n/LocalizationContext";

const Header = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const location = useLocation();
  const { t, lang, toggleLang } = useLocalization();

  const [user, setUser] = useState(null);
  const [open, setOpen] = useState(false);
  const [addCart, setAddCart] = useState(false);
  const [cartAnnouncement, setCartAnnouncement] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [expandedDept, setExpandedDept] = useState("");
  const [products, setProducts] = useState([]);
  const [searchValue, setSearchValue] = useState("");
  const [searchData, setSearchData] = useState([]);
  const lastTriggerRef = useRef(null);

  useEffect(() => {
    if (products.length > 0) return undefined;
    if (open || addCart || searchOpen) {
      setProducts(getInitialCatalogSnapshot());
      return undefined;
    }
    if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(
        () => setProducts((prev) => (prev.length > 0 ? prev : getInitialCatalogSnapshot())),
        { timeout: 1400 }
      );
      return () => window.cancelIdleCallback?.(id);
    }
    const timer = setTimeout(
      () => setProducts((prev) => (prev.length > 0 ? prev : getInitialCatalogSnapshot())),
      900
    );
    return () => clearTimeout(timer);
  }, [open, addCart, searchOpen, products.length]);

  const data = useSelector(
    (state) => state.cart.products || state.cart.cart || []
  );
  const reduxCatalog = useSelector((state) => state.AllProduct.Products);
  const wishProduct = useSelector((state) => state.wishList.wishProduct || []);

  const effectiveCatalog =
    Array.isArray(reduxCatalog) && reduxCatalog.length > 0
      ? reduxCatalog
      : products;

  const totalCartItems = data.reduce(
    (sum, item) => sum + Math.max(1, Number(item.quantity || item.qun || 1)),
    0
  );

  const openCartDrawerWithFocusSave = useCallback(() => {
    if (
      typeof document !== "undefined" &&
      document.activeElement instanceof HTMLElement
    ) {
      lastTriggerRef.current = document.activeElement;
    }
    setAddCart(true);
  }, []);

  const closeCartDrawerAndRestoreFocus = useCallback(() => {
    setAddCart(false);
    const prevEl = lastTriggerRef.current;
    if (
      prevEl &&
      typeof prevEl.focus === "function" &&
      typeof document !== "undefined" &&
      document.contains(prevEl)
    ) {
      requestAnimationFrame(() => {
        try {
          prevEl.focus({ preventScroll: true });
        } catch {
          // ignore
        }
      });
    }
  }, []);

  useEffect(() => {
    setOpen(false);
    setAddCart(false);
    setSearchOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    const handleOpenCartEvent = (e) => {
      if (
        typeof document !== "undefined" &&
        document.activeElement instanceof HTMLElement
      ) {
        lastTriggerRef.current = document.activeElement;
      }
      const detail = e?.detail || {};
      if (detail.title) {
        const qty = Number(detail.quantity || 0);
        const variant = [detail.size, detail.color].filter(Boolean).join(", ");
        setCartAnnouncement(
          qty > 0
            ? `Added ${qty} ${detail.title}${variant ? ` (${variant})` : ""} to shopping bag.`
            : `Shopping bag opened for ${detail.title}.`
        );
      }
      setAddCart(true);
    };

    window.addEventListener(CART_DRAWER_OPEN_EVENT, handleOpenCartEvent);
    return () => {
      window.removeEventListener(CART_DRAWER_OPEN_EVENT, handleOpenCartEvent);
    };
  }, []);

  useEffect(() => {
    const anyDrawerOpen = Boolean(open || addCart);
    if (typeof document !== "undefined") {
      document.body.style.overflow = anyDrawerOpen ? "hidden" : "";
      document.body.style.overscrollBehavior = anyDrawerOpen ? "contain" : "";
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("ummo:mobile-drawer-toggle", {
          detail: { open: anyDrawerOpen },
        })
      );
    }
    return () => {
      if (typeof document !== "undefined") {
        document.body.style.overflow = "";
        document.body.style.overscrollBehavior = "";
      }
    };
  }, [open, addCart]);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        setSearchOpen(false);
        if (addCart) {
          closeCartDrawerAndRestoreFocus();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [addCart, closeCartDrawerAndRestoreFocus]);

  useEffect(() => {
    let active = true;
    let unsubSync = () => {};
    const timer = setTimeout(() => {
      if (!active) return;
      fetchCatalogProducts(200).then((items) => {
        if (active) setProducts(items);
      });
      unsubSync = initStoreConfigSync((updatedCatalog) => {
        if (active && Array.isArray(updatedCatalog)) {
          setProducts(updatedCatalog);
        }
      });
    }, 2500);
    return () => {
      active = false;
      clearTimeout(timer);
      unsubSync();
    };
  }, []);

  useEffect(() => {
    const unsubscribe = onUserChanged((u) => {
      setUser(u || null);
    });
    return () => unsubscribe();
  }, []);

  const handleSearchInput = (e) => {
    const val = e.target.value;
    setSearchValue(val);
    if (!val.trim()) {
      setSearchData([]);
      return;
    }
    const visibleItems = effectiveCatalog.filter(
      (item) => item.isVisible !== false && item.status !== "draft"
    );
    const filterData = searchCatalogWithTypoAndSynonyms(visibleItems, val).slice(
      0,
      8
    );
    setSearchData(filterData);
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    const q = searchValue.trim();
    if (!q) return;
    const visibleItems = effectiveCatalog.filter(
      (item) => item.isVisible !== false && item.status !== "draft"
    );
    const hits = searchCatalogWithTypoAndSynonyms(visibleItems, q);
    if (hits.length === 0) {
      emitFirstPartyAnalyticsSignal({
        signalType: "SEARCH_ZERO_RESULT",
        query: q,
      });
    }
    setOpen(false);
    setSearchOpen(false);
    navigate(`/shop?q=${encodeURIComponent(q)}`);
  };

  const handleDeleteCartItem = (item) => {
    dispatch(RemoveItem(typeof item === "object" ? item : { id: item }));
  };

  const handleSignOut = async () => {
    await clearSessionUser();
    setOpen(false);
    navigate("/");
  };

  const subtotalAmount = Number(
    data
      .reduce((total, current) => {
        const pricing = resolveCartItemPricing(current, effectiveCatalog);
        const qty = Math.max(1, Number(current.quantity || current.qun || 1));
        return total + pricing.unitPrice * qty;
      }, 0)
      .toFixed(2)
  );

  const primaryDepartments = [
    {
      slug: "men",
      label: t("nav.mensFashion", "Men's Fashion"),
      path: "/category/men",
      subcategories: ["Clothing", "Shoes", "Accessories", "Watches"],
    },
    {
      slug: "women",
      label: t("nav.womensFashion", "Women's Fashion"),
      path: "/category/women",
      subcategories: ["Clothing", "Shoes", "Bags", "Accessories", "Beauty"],
    },
    {
      slug: "kids",
      label: t("nav.kidsCollection", "Kids' Collection"),
      path: "/category/kids",
      subcategories: ["Boys", "Girls", "Clothing"],
    },
  ];

  const secondaryDepartments = [
    {
      slug: "beauty",
      label: t("nav.beauty", "Beauty & Care"),
      path: "/category/beauty",
    },
    {
      slug: "fragrances",
      label: t("nav.fragrances", "Fragrances"),
      path: "/category/fragrances",
    },
    {
      slug: "electronics",
      label: t("nav.electronics", "Electronics & Gadgets"),
      path: "/category/electronics",
    },
    {
      slug: "home-living",
      label: t("nav.homeLiving", "Home & Living"),
      path: "/category/home-living",
    },
    {
      slug: "sports",
      label: t("nav.sports", "Sports & Outdoors"),
      path: "/category/sports",
    },
    {
      slug: "groceries",
      label: t("nav.groceries", "Groceries & Essentials"),
      path: "/category/groceries",
    },
  ];

  return (
    <>
      <div className="bg-[#163d34] text-[#e8f6dc] min-h-[28px] px-3 py-1.5 flex items-center justify-center text-[9px] sm:text-[10px] font-extrabold uppercase tracking-[0.18em] text-center">
        <span>
          {t(
            "header.v5DropBar",
            "UOMO CURATED / DROP NO. 08  ◇  THE NEW OBJECT EDIT · FREE DELIVERY $100+ USD"
          )}
        </span>
      </div>

      <header className="border-b border-[#ecebe5] sticky top-0 z-40 bg-[#fffefa]/95 backdrop-blur-md">
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="sr-only"
        >
          {cartAnnouncement}
        </div>

        <Container>
          <DesktopNavbar
            t={t}
            user={user}
            wishCount={wishProduct.length}
            totalCartItems={totalCartItems}
            searchOpen={searchOpen}
            setSearchOpen={setSearchOpen}
            searchValue={searchValue}
            setSearchValue={setSearchValue}
            searchData={searchData}
            setSearchData={setSearchData}
            onSearchInput={handleSearchInput}
            onSearchSubmit={handleSearchSubmit}
            onOpenCart={openCartDrawerWithFocusSave}
            navigate={navigate}
          />

          {/* Mobile & Tablet Header (< 1024px) */}
          <div className="flex lg:hidden items-center justify-between px-3.5 h-[56px]">
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Open navigation menu"
                aria-expanded={open}
                onClick={() => setOpen(true)}
                className="min-w-[40px] min-h-[40px] -ml-1.5 flex items-center justify-center rounded-full text-[#171a19] hover:bg-[#e6e5e0] transition-colors cursor-pointer"
              >
                <Menu size={21} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                onClick={toggleLang}
                aria-label="Toggle language between English and Bangla"
                data-testid="mobile-header-locale-toggle"
                className="min-h-[30px] px-2 rounded-full border border-[#d9dbd4] bg-[#fffefa] text-[10px] font-extrabold text-[#113d30] cursor-pointer"
              >
                {lang === "bn" ? "EN" : "বাংলা"}
              </button>
            </div>

            <Link
              to="/"
              aria-label="UOMO Storefront Home"
              className="v5-wordmark text-[23px] text-[#171a19] shrink-0 select-none"
            >
              UOM<span className="text-[#d72e3d]">O</span>
            </Link>

            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Search catalog"
                onClick={() => setOpen(true)}
                className="w-9 h-9 rounded-full flex items-center justify-center text-[#171a19] hover:bg-[#e6e5e0] cursor-pointer"
              >
                <Search size={18} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                aria-label="Account"
                onClick={() => navigate(user ? "/profile" : "/login")}
                className="hidden xs:flex w-9 h-9 rounded-full items-center justify-center text-[#171a19] hover:bg-[#e6e5e0] cursor-pointer"
              >
                <UserIcon size={18} strokeWidth={1.75} />
              </button>
              <button
                type="button"
                aria-label={`Open Shopping Bag (${totalCartItems})`}
                onClick={openCartDrawerWithFocusSave}
                className="bg-[#113d30] hover:bg-[#082d25] text-white rounded-full px-3 py-2 text-[9.5px] font-extrabold uppercase tracking-[0.1em] inline-flex items-center gap-1 cursor-pointer"
              >
                <span>BAG</span>
                <span data-testid="mobile-header-cart-count">
                  {String(totalCartItems).padStart(2, "0")}
                </span>
              </button>
            </div>
          </div>
        </Container>
      </header>

      {open && (
        <Suspense fallback={null}>
          <MobileNavDrawer
            t={t}
            user={user}
            wishCount={wishProduct.length}
            totalCartItems={totalCartItems}
            expandedDept={expandedDept}
            setExpandedDept={setExpandedDept}
            primaryDepartments={primaryDepartments}
            secondaryDepartments={secondaryDepartments}
            searchValue={searchValue}
            setSearchValue={setSearchValue}
            searchData={searchData}
            setSearchData={setSearchData}
            onSearchInput={handleSearchInput}
            onSearchSubmit={handleSearchSubmit}
            onClose={() => setOpen(false)}
            onSignOut={handleSignOut}
            navigate={navigate}
          />
        </Suspense>
      )}

      {addCart && (
        <Suspense fallback={null}>
          <SlideOverCartDrawer
            t={t}
            items={data}
            catalogProducts={effectiveCatalog}
            totalCartItems={totalCartItems}
            subtotalAmount={subtotalAmount}
            announcement={cartAnnouncement}
            onDeleteItem={handleDeleteCartItem}
            onClose={closeCartDrawerAndRestoreFocus}
            navigate={navigate}
          />
        </Suspense>
      )}
    </>
  );
};

export default Header;
