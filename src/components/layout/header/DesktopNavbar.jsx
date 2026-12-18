import React from "react";
import { Link, NavLink } from "react-router";
import { Heart, Search, User as UserIcon } from "lucide-react";
import Image from "../common/Image";
import { getProductDiscountState } from "../../../utils/discountTimer";
import { useLocalization } from "../../../i18n/LocalizationContext";

export default function DesktopNavbar({
  t,
  user,
  wishCount,
  totalCartItems,
  searchOpen,
  setSearchOpen,
  searchValue,
  setSearchValue,
  searchData,
  setSearchData,
  onSearchInput,
  onSearchSubmit,
  onOpenCart,
  navigate,
}) {
  const { lang, toggleLang } = useLocalization();
  const formattedBagCount = String(totalCartItems).padStart(2, "0");

  return (
    <div className="hidden lg:grid grid-cols-[1fr_auto_1fr] items-center h-[72px] px-6 xl:px-12">
      {/* Left Editorial Navigation */}
      <nav aria-label="Main desktop navigation">
        <ul className="flex items-center gap-4 xl:gap-6">
          <li>
            <NavLink
              to="/shop"
              className={({ isActive }) =>
                `text-[13px] xl:text-sm font-extrabold uppercase tracking-[0.08em] py-1.5 transition-colors ${
                  isActive
                    ? "text-[#113d30] border-b-2 border-[#113d30]"
                    : "text-[#171a19] hover:text-[#155c42]"
                }`
              }
            >
              {t("nav.shop", "Shop All")}
            </NavLink>
          </li>
          <li>
            <NavLink
              to="/shop?category=mens-shoes"
              className="text-[13px] xl:text-sm font-extrabold uppercase tracking-[0.08em] py-1.5 text-[#171a19] hover:text-[#155c42] transition-colors"
            >
              {t("nav.footwear", "Footwear")}
            </NavLink>
          </li>
          <li>
            <NavLink
              to="/category/women"
              className={({ isActive }) =>
                `text-[13px] xl:text-sm font-extrabold uppercase tracking-[0.08em] py-1.5 transition-colors ${
                  isActive
                    ? "text-[#113d30] border-b-2 border-[#113d30]"
                    : "text-[#171a19] hover:text-[#155c42]"
                }`
              }
            >
              {t("dept.women", "Women")}
            </NavLink>
          </li>
          <li>
            <NavLink
              to="/category/men"
              className={({ isActive }) =>
                `text-[13px] xl:text-sm font-extrabold uppercase tracking-[0.08em] py-1.5 transition-colors ${
                  isActive
                    ? "text-[#113d30] border-b-2 border-[#113d30]"
                    : "text-[#171a19] hover:text-[#155c42]"
                }`
              }
            >
              {t("dept.men", "Men")}
            </NavLink>
          </li>
          <li>
            <NavLink
              to="/category/kids"
              className={({ isActive }) =>
                `text-[13px] xl:text-sm font-extrabold uppercase tracking-[0.08em] py-1.5 transition-colors ${
                  isActive
                    ? "text-[#113d30] border-b-2 border-[#113d30]"
                    : "text-[#171a19] hover:text-[#155c42]"
                }`
              }
            >
              {t("dept.kids", "Kids")}
            </NavLink>
          </li>
          <li>
            <NavLink
              to="/discounts"
              className={({ isActive }) =>
                `text-xs xl:text-[13px] font-extrabold uppercase tracking-[0.08em] px-3.5 py-1.5 rounded-full transition-colors ${
                  isActive
                    ? "bg-[#155c42] text-white"
                    : "bg-[#e0f1cd] text-[#113d30] hover:bg-[#d2ebc0]"
                }`
              }
            >
              {t("nav.allDiscounts", "The Edit / Deals")}
            </NavLink>
          </li>
        </ul>
      </nav>

      {/* Center Wordmark */}
      <Link
        to="/"
        aria-label="UOMO Storefront Home"
        className="v5-wordmark text-[28px] xl:text-[30px] text-[#171a19] select-none px-4"
      >
        UOM<span className="text-[#d72e3d]">O</span>
      </Link>

      {/* Right Utility & Pill Bag Action */}
      <div className="flex items-center justify-end gap-2.5">
        <button
          type="button"
          onClick={toggleLang}
          aria-label="Toggle language between English and Bangla"
          data-testid="desktop-locale-toggle"
          className="text-xs font-extrabold px-3.5 py-1.5 rounded-full border border-[#d9dbd4] hover:border-[#113d30] text-[#171a19] cursor-pointer transition-colors"
        >
          {lang === "bn" ? "EN" : "বাংলা"}
        </button>

        <div className="relative">
          <button
            type="button"
            aria-label="Toggle product search"
            onClick={() => setSearchOpen((prev) => !prev)}
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[#e6e5e0] transition-colors cursor-pointer text-[#171a19]"
          >
            <Search size={19} strokeWidth={1.75} />
          </button>

          {searchOpen && (
            <div className="absolute right-0 top-12 z-50 w-96 bg-[#fffefa] border border-[#e1e0d8] rounded-2xl shadow-2xl p-4">
              <form onSubmit={onSearchSubmit} className="relative">
                <input
                  value={searchValue}
                  onChange={onSearchInput}
                  className="w-full py-2.5 pl-3.5 pr-10 border-b border-[#a6b6ae] bg-transparent text-sm outline-none focus:border-[#113d30]"
                  type="text"
                  placeholder={t(
                    "nav.searchPlaceholder",
                    "Try sneakers, leather, watch..."
                  )}
                  autoFocus
                />
                <button
                  type="submit"
                  aria-label="Submit search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#5c635d] hover:text-[#171a19]"
                >
                  <Search size={17} />
                </button>
              </form>

              {searchData.length > 0 && (
                <div className="mt-3 max-h-72 overflow-y-auto divide-y divide-[#ecebe5]">
                  {searchData.map((item) => {
                    const ds = getProductDiscountState(item);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setSearchOpen(false);
                          setSearchValue("");
                          setSearchData([]);
                          navigate(`/shop/${item.id}`);
                        }}
                        className="w-full flex items-center gap-3 py-2.5 px-2 hover:bg-[#f5f3ee] text-left rounded-lg transition-colors cursor-pointer"
                      >
                        <img
                          src={item.thumbnail}
                          alt={item.title}
                          className="w-11 h-11 rounded object-contain bg-[#e6ece6] p-1 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-bold text-[#171a19] truncate">
                            {item.title}
                          </p>
                          <div className="flex items-center gap-2 mt-0.5">
                            <span className="text-sm font-extrabold text-[#113d30]">
                              ${ds.effectivePrice.toFixed(2)}
                            </span>
                            {ds.isDiscountActive && (
                              <span className="text-xs text-[#7c827a] line-through">
                                ${ds.regularPrice.toFixed(2)}
                              </span>
                            )}
                          </div>
                        </div>
                        <span aria-hidden="true" className="text-xs text-[#5c635d]">
                          ↗
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          aria-label={`View Wishlist (${wishCount})`}
          onClick={() => navigate("/wishlist")}
          className="relative w-9 h-9 rounded-full flex items-center justify-center hover:bg-[#e6e5e0] transition-colors cursor-pointer text-[#171a19]"
        >
          <Heart size={19} strokeWidth={1.75} />
          {wishCount > 0 && (
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-0.5 bg-[#155c42] h-4 min-w-[16px] px-1 rounded-full text-[9px] font-extrabold text-white flex items-center justify-center"
            >
              {wishCount}
            </span>
          )}
        </button>

        {user ? (
          <button
            type="button"
            aria-label="Open My Account"
            onClick={() => navigate("/profile")}
            className="w-9 h-9 rounded-full overflow-hidden border border-[#d7dbd6] cursor-pointer hover:ring-2 hover:ring-[#113d30] transition-all"
          >
            <Image
              className="w-full h-full object-cover"
              src={user?.photoURL}
              alt={user?.displayName || "Account"}
            />
          </button>
        ) : (
          <button
            type="button"
            aria-label="Sign in to account"
            onClick={() => navigate("/login")}
            className="w-9 h-9 rounded-full flex items-center justify-center hover:bg-[#e6e5e0] transition-colors cursor-pointer text-[#171a19]"
          >
            <UserIcon size={19} strokeWidth={1.75} />
          </button>
        )}

        <button
          type="button"
          aria-label={`Open Shopping Bag (${totalCartItems})`}
          onClick={onOpenCart}
          className="ml-1 bg-[#113d30] hover:bg-[#082d25] text-white rounded-full px-4 py-2.5 text-xs font-extrabold uppercase tracking-[0.1em] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
        >
          <span>{t("nav.bag", "BAG")}</span>
          <span data-testid="desktop-header-cart-count">{formattedBagCount}</span>
        </button>
      </div>
    </div>
  );
}
