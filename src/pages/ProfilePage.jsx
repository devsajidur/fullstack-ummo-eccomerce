import React, { useEffect, useState } from "react";
import Container from "../components/layout/common/Container";
import Image from "../components/layout/common/Image";
import { Link, useNavigate, useSearchParams } from "react-router";
import { updateProfile } from "firebase/auth";
import { useDispatch, useSelector } from "react-redux";
import { addToCart, requestOpenCartDrawer } from "../slices/cartSlice";
import { getProductDiscountState } from "../utils/discountTimer";
import { getV5StudioCutout } from "../utils/v5VisualGrammar";
import {
  clearSessionUser,
  getLocalOrders,
  onUserChanged,
  setSessionUser,
  updateLocalOrderStatus,
} from "../services/authSession";
import {
  fetchStoreDataFromMongo,
  fetchUserAddressesFromMongo,
  saveUserAddressesToMongo,
  syncUserToMongo,
  updateOrderStatusInMongo,
} from "../services/api";
import toast, { Toaster } from "react-hot-toast";
import {
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  MapPin,
  Package,
  RefreshCw,
  RotateCcw,
  Settings,
} from "lucide-react";
import ProfileOrdersTab from "../components/profile/ProfileOrdersTab";
import ProfileAddressesTab from "../components/profile/ProfileAddressesTab";
import ProfileSettingsTab from "../components/profile/ProfileSettingsTab";
import ProfileSupportAndPrivacyTab from "../components/profile/ProfileSupportAndPrivacyTab";
import ProfileReturnsAndLockerTab from "../components/profile/ProfileReturnsAndLockerTab";
import { useLocalization } from "../i18n/LocalizationContext";

const currency = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
});

const ALLOWED_TABS = [
  "overview",
  "orders",
  "returns",
  "addresses",
  "support",
  "settings",
];

const ProfilePage = () => {
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { t } = useLocalization();

  const wishProduct = useSelector((state) => state.wishList.wishProduct || []);
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [activeTab, setActiveTab] = useState(
    () => searchParams.get("tab") || "overview"
  );
  const [orders, setOrders] = useState([]);
  const [syncing, setSyncing] = useState(false);
  const [rmaOrderId, setRmaOrderId] = useState("");

  // Account Settings State
  const [displayName, setDisplayName] = useState("");
  const [phone, setPhone] = useState("");
  const [bio, setBio] = useState("");
  const [photoURL, setPhotoURL] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  // Address Book State
  const [addresses, setAddresses] = useState([]);
  const [newAddress, setNewAddress] = useState({
    label: "Home",
    street: "",
    city: "",
    country: "Bangladesh",
    postcode: "",
  });

  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (tabParam && ALLOWED_TABS.includes(tabParam)) {
      setActiveTab(tabParam);
    }
  }, [searchParams]);

  const handleTabChange = (nextTab) => {
    setActiveTab(nextTab);
    setSearchParams({ tab: nextTab });
  };

  const handleOpenReturnForOrder = (orderId) => {
    setRmaOrderId(String(orderId || ""));
    setActiveTab("returns");
    setSearchParams({ tab: "returns" });
  };

  useEffect(() => {
    const unsubscribe = onUserChanged((u) => {
      setUser(u || null);
      if (u) {
        setDisplayName(u.displayName || u.username || "");
        setPhotoURL(u.photoURL || "");
      }
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  const loadCustomerOrdersAndProfile = async (currentUser) => {
    if (!currentUser) return;
    setSyncing(true);
    const uid = currentUser.uid;
    const emailLower = (currentUser.email || "").toLowerCase();

    const localList = getLocalOrders().filter(
      (o) =>
        o.userUid === uid ||
        o.id === uid ||
        (emailLower && (o.email || "").toLowerCase() === emailLower)
    );

    try {
      const [cloudData, cloudAddr] = await Promise.all([
        fetchStoreDataFromMongo({ userUid: uid }),
        fetchUserAddressesFromMongo(uid),
      ]);

      const remoteOrders = (cloudData?.orders || []).filter(
        (o) =>
          o.userUid === uid ||
          o.id === uid ||
          (emailLower && (o.email || "").toLowerCase() === emailLower)
      );

      const orderMap = new Map();
      [...remoteOrders, ...localList].forEach((ord) => {
        const key = ord.orderId || `${ord.email}-${ord.total}-${ord.date}`;
        if (!orderMap.has(key)) {
          orderMap.set(key, ord);
        }
      });

      const mergedOrders = Array.from(orderMap.values()).sort(
        (a, b) => new Date(b.date || 0) - new Date(a.date || 0)
      );
      setOrders(mergedOrders);

      const savedLocalAddr = JSON.parse(
        localStorage.getItem(`ummo_addresses_${uid}`) || "[]"
      );
      setAddresses(cloudAddr.length > 0 ? cloudAddr : savedLocalAddr);

      const dbProfile = (cloudData?.users || []).find((u) => u.uid === uid);
      if (dbProfile) {
        if (dbProfile.phone) setPhone(dbProfile.phone);
        if (dbProfile.bio) setBio(dbProfile.bio);
        if (dbProfile.username) setDisplayName(dbProfile.username);
        if (dbProfile.profile_picture) setPhotoURL(dbProfile.profile_picture);
      }
    } catch {
      setOrders(localList);
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    if (user) {
      loadCustomerOrdersAndProfile(user);
    }
  }, [user]);

  const handleLogout = async () => {
    await clearSessionUser();
    toast.success("Signed out successfully");
    navigate("/login");
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    if (!user) return;
    setSavingProfile(true);
    try {
      const { auth } = await import("../../firebase.config");
      if (auth?.currentUser) {
        await updateProfile(auth.currentUser, {
          displayName: displayName.trim() || "Uomo Customer",
          photoURL: photoURL.trim() || user.photoURL,
        });
      }

      const updatedUser = setSessionUser({
        ...user,
        displayName: displayName.trim() || "Uomo Customer",
        username: displayName.trim() || "Uomo Customer",
        photoURL: photoURL.trim() || user.photoURL,
      });
      setUser(updatedUser);

      await syncUserToMongo({
        uid: user.uid,
        username: displayName.trim() || "Uomo Customer",
        email: user.email,
        phone: phone.trim(),
        bio: bio.trim(),
        profile_picture: photoURL.trim() || user.photoURL,
      });

      toast.success("Account settings saved!");
    } catch {
      toast.error("Could not update profile settings.");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAddAddress = async (e) => {
    e.preventDefault();
    if (!newAddress.street.trim() || !newAddress.city.trim()) {
      toast.error("Please enter street and city");
      return;
    }
    const updated = [
      ...addresses,
      {
        id: `ADDR-${Date.now()}`,
        ...newAddress,
      },
    ];
    setAddresses(updated);
    localStorage.setItem(
      `ummo_addresses_${user.uid}`,
      JSON.stringify(updated)
    );
    await saveUserAddressesToMongo(user.uid, updated);
    setNewAddress({
      label: "Home",
      street: "",
      city: "",
      country: "Bangladesh",
      postcode: "",
    });
    toast.success("Shipping address saved!");
  };

  const handleRemoveAddress = async (id) => {
    const updated = addresses.filter((a) => a.id !== id);
    setAddresses(updated);
    localStorage.setItem(
      `ummo_addresses_${user.uid}`,
      JSON.stringify(updated)
    );
    await saveUserAddressesToMongo(user.uid, updated);
    toast.success("Address removed");
  };

  const handleCancelCustomerOrder = async (orderId) => {
    updateLocalOrderStatus(orderId, "CANCELLED");
    setOrders((prev) =>
      prev.map((o) =>
        (o.orderId || o.id) === orderId ? { ...o, status: "CANCELLED" } : o
      )
    );
    try {
      await updateOrderStatusInMongo(orderId, "CANCELLED");
    } catch {
      // local state already updated
    }
    toast.success(`Order ${orderId} has been cancelled.`);
  };

  if (!authReady) {
    return (
      <Container>
        <div className="py-24 text-center text-gray-500 text-sm">
          Loading your customer profile...
        </div>
      </Container>
    );
  }

  if (!user) {
    return (
      <Container>
        <div className="py-16 px-4 text-center max-w-md mx-auto">
          <h2 className="hybrid-serif text-xl sm:text-2xl font-bold text-[#121316] mb-2">
            {t("auth.signInTitle", "Sign In Required")}
          </h2>
          <p className="text-xs sm:text-sm text-[#64635E] mb-6">
            Please sign in to view your orders, track deliveries, request returns,
            and manage your Personal Shopping Locker.
          </p>
          <div className="flex justify-center gap-3">
            <Link
              to="/login"
              className="bg-[#142A22] text-white px-6 min-h-[44px] flex items-center text-xs font-bold uppercase tracking-wider"
            >
              Sign In
            </Link>
            <Link
              to="/register"
              className="border border-[#121316] text-[#121316] px-6 min-h-[44px] flex items-center text-xs font-bold uppercase tracking-wider bg-white"
            >
              Register
            </Link>
          </div>
        </div>
      </Container>
    );
  }

  const totalSpent = orders
    .filter((o) => o.status !== "CANCELLED")
    .reduce((sum, o) => sum + Number(o.total ?? o.totalAmount ?? 0), 0);

  const activeDeliveries = orders.filter(
    (o) => o.status !== "CANCELLED" && o.status !== "DELIVERED"
  );

  const featuredOrder = activeDeliveries[0] || orders[0] || null;
  const featuredItem = Array.isArray(featuredOrder?.OrderItems)
    ? featuredOrder.OrderItems[0]
    : null;
  const featuredItemImg = featuredItem
    ? getV5StudioCutout(featuredItem, featuredItem.id || featuredItem.productId) ||
      featuredItem.thumbnail ||
      featuredItem.productImageSnapshot ||
      featuredItem.image
    : "/images/v5/p173.webp";

  const handleMoveSavedToBag = (item) => {
    const ds = getProductDiscountState(item);
    dispatch(
      addToCart({
        ...item,
        id: item.id,
        title: item.title,
        price: ds.effectivePrice,
        originalPrice: ds.regularPrice,
        discountPercent: ds.discountPercentage,
        discountPercentage: ds.discountPercentage,
        effectivePrice: ds.effectivePrice,
        image: item.thumbnail || item.image,
        thumbnail: item.thumbnail || item.image,
        quantity: 1,
        qun: 1,
      })
    );
    requestOpenCartDrawer({ title: item.title, quantity: 1 });
  };

  const navTabs = [
    {
      id: "overview",
      label: t("profile.overview", "Overview"),
      icon: LayoutDashboard,
    },
    {
      id: "orders",
      label: `${t("profile.orders", "Orders & Tracking")} (${orders.length})`,
      icon: Package,
    },
    {
      id: "returns",
      label: `${t("profile.returns", "Returns & Refunds")} (${wishProduct.length})`,
      icon: RotateCcw,
    },
    {
      id: "addresses",
      label: `${t("profile.addresses", "Delivery Addresses")} (${addresses.length})`,
      icon: MapPin,
    },
    {
      id: "support",
      label: t("profile.support", "Support & Privacy"),
      icon: LifeBuoy,
    },
    {
      id: "settings",
      label: t("profile.settings", "Security & Alerts"),
      icon: Settings,
    },
  ];

  const orderHeadline =
    featuredOrder?.status === "DELIVERED"
      ? "Delivered with care."
      : featuredOrder?.status === "SHIPPED"
        ? "On its way to you."
        : featuredOrder?.status === "PROCESSING"
          ? "Preparing your edit."
          : "Order confirmed.";

  return (
    <section className="bg-[#fafaf8] min-h-[82vh] pb-16">
      <Toaster />

      {/* V5 Rose Editorial Personal Header */}
      <div
        data-testid="v5-profile-rose-header"
        className="relative overflow-hidden bg-[#f4e5e2] px-5 sm:px-9 lg:px-14 pt-10 pb-8 sm:pt-14 sm:pb-10 border-b border-[#e8d5d1]"
      >
        <div
          aria-hidden="true"
          className="v5-serif italic text-[68px] sm:text-[120px] lg:text-[156px] leading-none text-[#d3b6b1]/35 absolute -right-3 top-3 select-none pointer-events-none"
        >
          YOUR EDIT
        </div>

        <div className="max-w-[1440px] mx-auto relative z-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div>
            <span className="v5-micro text-[#93544d]">
              YOUR PRIVATE UOMO SPACE &nbsp;/&nbsp;{" "}
              {(displayName || user.displayName || user.email || "CLIENT").toUpperCase()}
            </span>
            <h1 className="v5-display text-[52px] sm:text-[74px] lg:text-[94px] text-[#171a19] mt-4">
              Your world,
              <br />
              <em className="italic text-[#ae4a58]">considered.</em>
            </h1>
            <p className="text-sm sm:text-[15px] text-[#6d4e4c] max-w-[450px] mt-3 leading-relaxed">
              A personal place for pieces you love, verified orders in motion,
              delivery tracking, and seamless returns.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="px-4 py-2 rounded-full bg-white/75 border border-[#dfc8c3] text-xs sm:text-[13px] font-bold text-[#171a19]">
              {orders.length} Orders · {currency.format(totalSpent)} USD
            </div>
            <button
              type="button"
              onClick={() => loadCustomerOrdersAndProfile(user)}
              className="inline-flex items-center gap-1.5 text-xs sm:text-[13px] font-extrabold uppercase tracking-wider rounded-full border border-[#93544d]/40 bg-white/80 hover:bg-white text-[#171a19] px-4 min-h-[42px] cursor-pointer transition-colors"
            >
              <RefreshCw size={14} className={syncing ? "animate-spin" : ""} />
              Sync
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 text-xs sm:text-[13px] font-extrabold uppercase tracking-wider rounded-full bg-[#171a19] hover:bg-[#ae4a58] text-white px-4 min-h-[42px] cursor-pointer transition-colors"
            >
              <LogOut size={14} />
              {t("profile.logout", "Sign Out")}
            </button>
          </div>
        </div>
      </div>

      {/* V5 Account Body: 255px Sidebar on Desktop / Pill Rail on Mobile */}
      <div className="max-w-[1440px] mx-auto px-3.5 sm:px-8 lg:px-14 pt-7 sm:pt-10 grid grid-cols-1 lg:grid-cols-[255px_1fr] gap-6 lg:gap-10">
        <nav
          aria-label="Customer account sections"
          className="flex lg:flex-col gap-1.5 overflow-x-auto no-scrollbar pb-2 lg:pb-0 lg:border-r lg:border-[#e5e3de] lg:pr-5"
        >
          {navTabs.map((tab) => {
            const IconComponent = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleTabChange(tab.id)}
                className={`shrink-0 inline-flex items-center gap-2.5 px-4 py-3 rounded-full lg:rounded-[6px] text-left text-xs sm:text-sm font-extrabold transition-colors cursor-pointer ${
                  isActive
                    ? "bg-[#173b30] text-white"
                    : "bg-[#eeefe9] lg:bg-transparent text-[#525a54] hover:text-[#171a19] hover:bg-[#eeefe9]"
                }`}
              >
                <IconComponent size={16} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="min-w-0">
          {activeTab === "overview" && (
            <div className="space-y-9">
              {/* Featured Real Order Journey Card */}
              <div>
                <div className="v5-micro text-[#6f756f] mb-3">
                  FEATURED ORDER JOURNEY · AUTHORITATIVE ACCOUNT DATA
                </div>

                {featuredOrder ? (
                  <div
                    data-testid="v5-featured-order-story"
                    className="bg-[#142c27] text-white grid grid-cols-1 sm:grid-cols-[1fr_210px] min-h-[270px] rounded-[4px] overflow-hidden"
                  >
                    <div className="p-6 sm:p-9 flex flex-col justify-between">
                      <div>
                        <span className="v5-micro text-[#b3d6bc]">
                          ORDER / {featuredOrder.orderId || featuredOrder.id} ·{" "}
                          {currency.format(
                            Number(
                              featuredOrder.totalAmount ??
                                featuredOrder.total ??
                                0
                            )
                          )}{" "}
                          USD
                        </span>
                        <h2 className="v5-display text-[38px] sm:text-[52px] text-white mt-3">
                          {orderHeadline}
                        </h2>
                        <p className="text-sm text-[#c2dcd0] mt-2 max-w-md leading-relaxed">
                          {featuredOrder.shippingTracking?.trackingNumber
                            ? `${featuredOrder.shippingTracking.carrierName || "Carrier"} · Tracking #${featuredOrder.shippingTracking.trackingNumber}${
                                featuredOrder.shippingTracking.dispatchHub
                                  ? ` (${featuredOrder.shippingTracking.dispatchHub})`
                                  : ""
                              }`
                            : `Status: ${featuredOrder.status} · Payment: ${featuredOrder.paymentStatus || "PENDING"}`}
                        </p>
                      </div>

                      <div>
                        {/* Real Order Stepper */}
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#e1f0e5] mt-5">
                          <strong className="text-white">Placed</strong>
                          <span className="w-6 sm:w-10 h-[2px] bg-[#9bc7bd]" />
                          <strong
                            className={
                              ["PROCESSING", "SHIPPED", "DELIVERED"].includes(
                                featuredOrder.status
                              )
                                ? "text-white"
                                : "opacity-50"
                            }
                          >
                            Packed
                          </strong>
                          <span className="w-6 sm:w-10 h-[2px] bg-[#9bc7bd]" />
                          <strong
                            className={
                              ["SHIPPED", "DELIVERED"].includes(
                                featuredOrder.status
                              )
                                ? "text-[#d8fb77]"
                                : "opacity-50"
                            }
                          >
                            Transit
                          </strong>
                          <span className="w-6 sm:w-10 h-[2px] bg-[#9bc7bd]" />
                          <strong
                            className={
                              featuredOrder.status === "DELIVERED"
                                ? "text-[#d8fb77]"
                                : "opacity-50"
                            }
                          >
                            Delivered
                          </strong>
                        </div>

                        <div className="mt-5 flex flex-wrap gap-2.5">
                          <button
                            type="button"
                            onClick={() => handleTabChange("orders")}
                            className="px-4 py-2.5 rounded-full bg-[#d8fb77] text-[#0b3326] text-xs font-extrabold uppercase tracking-[0.09em] cursor-pointer"
                          >
                            Inspect Full Order ↗
                          </button>
                          <button
                            type="button"
                            onClick={() => handleTabChange("returns")}
                            className="px-4 py-2.5 rounded-full border border-white/25 text-white text-xs font-extrabold uppercase tracking-[0.09em] hover:bg-white/10 cursor-pointer"
                          >
                            Request Return / Refund
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="bg-[#a8ccc5] min-h-[180px] flex items-center justify-center p-5">
                      <Image
                        src={featuredItemImg}
                        alt={featuredItem?.title || "Ordered object"}
                        width={180}
                        height={180}
                        className="w-[85%] h-[85%] object-contain drop-shadow-[0_14px_16px_rgba(12,41,48,0.28)]"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="bg-[#142c27] text-white p-7 sm:p-10 rounded-[4px] flex flex-col sm:flex-row sm:items-center justify-between gap-5">
                    <div>
                      <span className="v5-micro text-[#b3d6bc]">
                        NO ACTIVE ORDERS YET
                      </span>
                      <h2 className="v5-display text-[36px] sm:text-[46px] text-white mt-2">
                        Begin your edit.
                      </h2>
                      <p className="text-sm text-[#c2dcd0] mt-2 max-w-md leading-relaxed">
                        Once you place an order, real fulfillment stages and
                        verified carrier tracking appear here automatically.
                      </p>
                    </div>
                    <Link
                      to="/shop"
                      className="shrink-0 px-6 py-3.5 rounded-full bg-[#d8fb77] text-[#0b3326] text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.09em]"
                    >
                      Explore Collection ↗
                    </Link>
                  </div>
                )}
              </div>

              {/* "The pieces you kept." — Real Saved Edit */}
              <div>
                <div className="flex items-end justify-between gap-3 mb-4">
                  <h3 className="v5-serif text-[30px] sm:text-[36px] text-[#171a19] leading-none">
                    The pieces you kept.
                  </h3>
                  <span className="v5-micro text-[#6f756f]">
                    YOUR SAVED EDIT ({wishProduct.length})
                  </span>
                </div>

                {wishProduct.length === 0 ? (
                  <div className="border border-dashed border-[#b8c9bc] bg-[#fffefa] p-8 text-center">
                    <p className="text-sm text-[#4e5f56] mb-4">
                      You have not saved any objects yet. Tap the heart icon on
                      any product card to keep it in your private edit.
                    </p>
                    <Link
                      to="/shop"
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#171a19] text-white text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.09em]"
                    >
                      Discover Objects ↗
                    </Link>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3.5">
                    {wishProduct.slice(0, 6).map((item) => {
                      const ds = getProductDiscountState(item);
                      const cutout = getV5StudioCutout(item, item.id);
                      return (
                        <div
                          key={item.id}
                          className="border border-[#e0e2da] bg-white p-2.5 flex flex-col justify-between"
                        >
                          <Link
                            to={`/shop/${item.id}`}
                            className="bg-[#e5f0ef] h-36 sm:h-44 flex items-center justify-center p-3"
                          >
                            <Image
                              src={cutout || item.thumbnail || item.image}
                              alt={item.title}
                              width={150}
                              height={150}
                              className={`max-h-[86%] object-contain ${
                                cutout ? "drop-shadow-md" : "mix-blend-multiply"
                              }`}
                            />
                          </Link>
                          <div className="pt-2.5 px-1">
                            <Link
                              to={`/shop/${item.id}`}
                              className="text-sm font-bold text-[#171a19] hover:text-[#155c42] block truncate"
                            >
                              {item.title}
                            </Link>
                            <span className="hybrid-mono text-sm font-extrabold text-[#171a19] block mt-0.5">
                              ${ds.effectivePrice.toFixed(2)}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleMoveSavedToBag(item)}
                              className="w-full mt-2.5 py-2.5 border border-[#d1dbd6] bg-[#e9eee8] hover:bg-[#173b30] hover:text-white text-xs font-extrabold uppercase tracking-[0.08em] transition-colors cursor-pointer"
                            >
                              + ADD TO BAG
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "orders" && (
            <ProfileOrdersTab
              orders={orders}
              onCancelOrder={handleCancelCustomerOrder}
              onRequestReturn={handleOpenReturnForOrder}
            />
          )}

          {activeTab === "returns" && (
            <ProfileReturnsAndLockerTab
              orders={orders}
              wishItems={wishProduct}
              initialOrderId={rmaOrderId}
            />
          )}

          {activeTab === "addresses" && (
            <ProfileAddressesTab
              addresses={addresses}
              newAddress={newAddress}
              setNewAddress={setNewAddress}
              onAddAddress={handleAddAddress}
              onRemoveAddress={handleRemoveAddress}
            />
          )}

          {activeTab === "support" && (
            <ProfileSupportAndPrivacyTab user={user} />
          )}

          {activeTab === "settings" && (
            <ProfileSettingsTab
              userUid={user.uid}
              userEmail={user.email}
              displayName={displayName}
              setDisplayName={setDisplayName}
              phone={phone}
              setPhone={setPhone}
              photoURL={photoURL}
              setPhotoURL={setPhotoURL}
              bio={bio}
              setBio={setBio}
              savingProfile={savingProfile}
              onSaveProfile={handleSaveProfile}
            />
          )}
        </div>
      </div>
    </section>
  );
};

export default ProfilePage;
