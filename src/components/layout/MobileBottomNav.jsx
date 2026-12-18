import React, { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useSelector } from "react-redux";
import { Grid, Heart, Home, ShoppingBag, User } from "lucide-react";
import { onUserChanged } from "../../services/authSession";
import { requestOpenCartDrawer } from "../../slices/cartSlice";
import { useLocalization } from "../../i18n/LocalizationContext";

const MobileBottomNav = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useLocalization();

  const cartItems = useSelector(
    (state) => state.cart.products || state.cart.cart || []
  );
  const wishItems = useSelector((state) => state.wishList.wishProduct || []);
  const [user, setUser] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    const unsub = onUserChanged((u) => setUser(u || null));
    return () => unsub();
  }, []);

  useEffect(() => {
    const handleDrawerToggle = (e) => {
      setDrawerOpen(Boolean(e?.detail?.open));
    };
    window.addEventListener("ummo:mobile-drawer-toggle", handleDrawerToggle);
    return () =>
      window.removeEventListener(
        "ummo:mobile-drawer-toggle",
        handleDrawerToggle
      );
  }, []);

  const pathname = location.pathname || "/";
  if (pathname.startsWith("/admin") || drawerOpen) {
    return null;
  }

  const totalCartQty = cartItems.reduce(
    (sum, item) => sum + Math.max(1, Number(item.quantity || item.qun || 1)),
    0
  );
  const totalWishQty = wishItems.length;

  const isHome = pathname === "/";
  const isShop =
    pathname.startsWith("/shop") ||
    pathname.startsWith("/category") ||
    pathname.startsWith("/discounts") ||
    pathname.startsWith("/featured");
  const isWishlist =
    pathname.startsWith("/wishlist") || pathname.startsWith("/wish");
  const isCart =
    pathname.startsWith("/cart") || pathname.startsWith("/billing");
  const isAccount =
    pathname.startsWith("/profile") ||
    pathname.startsWith("/dashboard") ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/register");

  const tabs = [
    {
      id: "home",
      label: t("nav.bottom.home", "Home"),
      icon: Home,
      active: isHome,
      badge: 0,
      onClick: () => {
        window.scrollTo({ top: 0, behavior: "smooth" });
        navigate("/");
      },
    },
    {
      id: "explore",
      label: t("nav.bottom.explore", "Explore"),
      icon: Grid,
      active: isShop,
      badge: 0,
      onClick: () => {
        window.scrollTo({ top: 0, behavior: "smooth" });
        navigate("/shop");
      },
    },
    {
      id: "saved",
      label: t("nav.bottom.wishlist", "Saved"),
      icon: Heart,
      active: isWishlist,
      badge: totalWishQty,
      onClick: () => {
        window.scrollTo({ top: 0, behavior: "smooth" });
        navigate("/wishlist");
      },
    },
    {
      id: "bag",
      label: t("nav.bottom.bag", "Bag"),
      icon: ShoppingBag,
      active: isCart,
      badge: totalCartQty,
      onClick: () => {
        requestOpenCartDrawer({ title: "", quantity: 0 });
      },
    },
    {
      id: "you",
      label: t("nav.bottom.you", "You"),
      icon: User,
      active: isAccount,
      badge: 0,
      onClick: () => {
        window.scrollTo({ top: 0, behavior: "smooth" });
        navigate(user ? "/profile" : "/login");
      },
    },
  ];

  return (
    <nav
      aria-label="Mobile store navigation"
      className="lg:hidden fixed bottom-0 inset-x-0 z-35 bg-[#fbfbf8]/95 backdrop-blur-md border-t border-[#dfdfd8] shadow-[0_-6px_18px_rgba(21,42,36,0.06)] safe-area-bottom"
    >
      <ul className="grid grid-cols-5 items-center h-[62px]">
        {tabs.map((tab) => {
          const IconComponent = tab.icon;
          return (
            <li key={tab.id} className="h-full">
              <button
                type="button"
                onClick={tab.onClick}
                aria-current={tab.active ? "page" : undefined}
                className={`w-full h-full min-h-[44px] flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer relative ${
                  tab.active
                    ? "text-[#0e4834] font-extrabold"
                    : "text-[#637069] hover:text-[#171a19] font-semibold"
                }`}
              >
                <span className="relative">
                  <IconComponent
                    size={19}
                    strokeWidth={tab.active ? 2.2 : 1.7}
                  />
                  {tab.badge > 0 && (
                    <span
                      aria-label={`${tab.badge} items`}
                      className="absolute -top-1.5 -right-2.5 bg-[#113d30] text-white text-[9px] font-extrabold min-w-[15px] h-[15px] px-1 rounded-full flex items-center justify-center leading-none"
                    >
                      {tab.badge > 99 ? "99+" : tab.badge}
                    </span>
                  )}
                </span>
                <span className="text-[11px] sm:text-xs leading-none tracking-tight truncate max-w-[66px]">
                  {tab.label}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};

export default MobileBottomNav;
