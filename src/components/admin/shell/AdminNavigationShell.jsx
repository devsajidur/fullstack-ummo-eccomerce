import React from "react";
import { Toaster } from "react-hot-toast";
import {
  Archive,
  BarChart3,
  Bell,
  BellRing,
  Bot,
  CreditCard,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Flame,
  FolderTree,
  Image as ImageIcon,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  RotateCcw,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Tag,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { hasAdminPermissionClient } from "../../../services/authSession";
import { useLocalization } from "../../../i18n/LocalizationContext";

export const ADMIN_MODULES = [
  { id: "overview", label: "Overview", group: "workspace", icon: LayoutDashboard },
  { id: "orders", label: "Orders", group: "workspace", icon: ShoppingCart, perm: "orders.view" },
  { id: "inventory", label: "Inventory", group: "workspace", icon: Archive, perm: "inventory.view" },
  { id: "products", label: "Products & Variants", group: "workspace", icon: Package, perm: "products.view" },
  { id: "customers", label: "Customers & CRM", group: "workspace", icon: Users, perm: "customers.view" },
  {
    id: "returns-shipping",
    label: "Shipping & Returns",
    group: "workspace",
    icon: RotateCcw,
    anyPerm: ["shipping.view", "returns.view"],
  },
  {
    id: "payments",
    label: "Payments & Refunds",
    group: "workspace",
    icon: CreditCard,
    anyPerm: ["payments.view", "refunds.view"],
  },
  {
    id: "staff-rbac",
    label: "Staff & Google RBAC",
    group: "management",
    icon: UserCheck,
    superOwnerOnly: true,
    noDemo: true,
  },
  {
    id: "audit-reports",
    label: "Reports, Audit & Settings",
    group: "management",
    icon: FileText,
    anyPerm: ["reports.view", "shipping.view"],
    noDemo: true,
  },
  { id: "categories", label: "Categories", group: "management", icon: FolderTree, perm: "categories.view" },
  { id: "discounts", label: "Discounts", group: "management", icon: Flame, perm: "discounts.view" },
  { id: "coupons", label: "Coupons", group: "management", icon: Tag, perm: "coupons.view" },
  {
    id: "featured",
    label: "Featured Capsules",
    group: "management",
    icon: Sparkles,
    anyPerm: ["marketing.view", "content.view"],
  },
  { id: "banners", label: "Banners & Content", group: "management", icon: ImageIcon, perm: "content.view" },
  {
    id: "bulk-import",
    label: "Bulk CSV Import",
    group: "management",
    icon: FileSpreadsheet,
    perm: "products.view",
    noDemo: true,
  },
  {
    id: "waitlist",
    label: "Restock Waitlist",
    group: "management",
    icon: BellRing,
    perm: "inventory.view",
    noDemo: true,
  },
  {
    id: "analytics-crm",
    label: "Analytics & FinOps",
    group: "management",
    icon: BarChart3,
    perm: "analytics.view",
    noDemo: true,
  },
  {
    id: "ai-center",
    label: "AI & Automation",
    group: "management",
    icon: Bot,
    anyPerm: ["marketing.view", "integrations.view"],
    noDemo: true,
  },
  {
    id: "security",
    label: "Owner Security",
    group: "management",
    icon: ShieldCheck,
    superOwnerOnly: true,
    noDemo: true,
  },
];

function isModulePermittedForUser(mod, authUser) {
  if (!authUser) return false;
  if (authUser.isDemo) return !mod.noDemo && !mod.superOwnerOnly;
  const isSuper =
    Boolean(authUser.isSuperOwner) || authUser.adminRole === "SUPER_OWNER";
  if (isSuper) return true;
  if (mod.superOwnerOnly) return false;
  if (mod.perm) return hasAdminPermissionClient(mod.perm, authUser);
  if (Array.isArray(mod.anyPerm)) {
    return mod.anyPerm.some((p) => hasAdminPermissionClient(p, authUser));
  }
  return true;
}

export default function AdminNavigationShell({
  authUser,
  activeTab,
  metrics,
  mobileDrawerOpen,
  setMobileDrawerOpen,
  onSelectModule,
  onNavigateStorefront,
  onSignOut,
  children,
}) {
  const { lang, toggleLang } = useLocalization();
  const visibleModules = ADMIN_MODULES.filter((m) =>
    isModulePermittedForUser(m, authUser)
  );
  const workspaceModules = visibleModules.filter((m) => m.group === "workspace");
  const managementModules = visibleModules.filter((m) => m.group !== "workspace");

  const activeModuleObj =
    visibleModules.find((m) => m.id === activeTab) ||
    visibleModules[0] ||
    ADMIN_MODULES[0];

  const roleBadgeText = authUser?.isDemo
    ? "DEMO READ-ONLY"
    : authUser?.adminRole || (authUser?.isSuperOwner ? "SUPER_OWNER" : "STAFF");

  const mobileDockSlots = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    {
      id: "orders",
      label: "Orders",
      icon: ShoppingCart,
      badge: metrics?.pendingOrders || 0,
    },
    { id: "inventory", label: "Inventory", icon: Archive },
    { id: "customers", label: "Customers", icon: Users },
  ].filter((slot) => visibleModules.some((vm) => vm.id === slot.id));

  return (
    <div className="admin-workspace min-h-screen bg-[#f3f6f2] text-[#17211c] text-sm grid grid-cols-1 lg:grid-cols-[268px_minmax(0,1fr)] pb-20 lg:pb-0">
      <Toaster position="top-right" />

      {/* Desktop Left Forest/Ink Sidebar (#101e19 + #dafa87 Lime Active Pill) */}
      <aside
        aria-label="Desktop Admin Workspace Navigation"
        className="hidden lg:block bg-[#101e19] text-[#ebf1eb] min-h-full"
      >
        <div className="flex flex-col justify-between px-4 py-6 sticky top-0 h-screen overflow-y-auto">
        <div>
          <div className="px-3 mb-7 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onSelectModule("overview")}
              className="text-left font-black text-[24px] tracking-[-0.04em] text-white cursor-pointer"
            >
              U<span className="text-[#f0475a]">O</span>MO
              <span className="ml-1.5 text-xs font-semibold uppercase tracking-[0.12em] text-white/70">
                STUDIO
              </span>
            </button>
          </div>

          <p className="text-xs font-semibold uppercase tracking-[0.13em] text-white/50 px-3 mb-2">
            Workspace
          </p>
          <div className="space-y-1">
            {workspaceModules.map((mod) => {
              const Icon = mod.icon;
              const active = activeTab === mod.id;
              return (
                <button
                  key={mod.id}
                  type="button"
                  data-testid={`admin-nav-${mod.id}`}
                  onClick={() => onSelectModule(mod.id)}
                  className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-[9px] text-sm transition-colors cursor-pointer ${
                    active
                      ? "bg-[#dafa87] text-[#122a1f] font-bold"
                      : "text-[#d4dfd8] font-medium hover:bg-white/[0.07] hover:text-white"
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon size={17} className="shrink-0" />
                    <span className="truncate">{mod.label}</span>
                  </span>
                  {mod.id === "orders" && metrics?.pendingOrders > 0 && (
                    <span
                      className={`text-xs font-extrabold px-2 py-0.5 rounded-full ${
                        active
                          ? "bg-[#122a1f] text-[#dafa87]"
                          : "bg-white/15 text-[#dafa87]"
                      }`}
                    >
                      {metrics.pendingOrders}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {managementModules.length > 0 && (
            <>
              <p className="text-xs font-semibold uppercase tracking-[0.13em] text-white/50 px-3 mt-6 mb-2">
                Management
              </p>
              <div className="space-y-1">
                {managementModules.map((mod) => {
                  const Icon = mod.icon;
                  const active = activeTab === mod.id;
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      data-testid={`admin-nav-${mod.id}`}
                      onClick={() => onSelectModule(mod.id)}
                      className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-[9px] text-sm transition-colors cursor-pointer ${
                        active
                          ? "bg-[#dafa87] text-[#122a1f] font-bold"
                          : "text-[#d4dfd8] font-medium hover:bg-white/[0.07] hover:text-white"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 truncate">
                        <Icon size={16} className="shrink-0" />
                        <span className="truncate">{mod.label}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="mt-6 pt-4 border-t border-white/10 px-2.5 space-y-3">
          <div>
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-[0.1em] text-[#dafa87]">
              <ShieldCheck size={14} /> {roleBadgeText}
            </span>
            <p className="text-[13px] text-white/70 truncate mt-0.5">
              {authUser?.email}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onNavigateStorefront}
              className="min-h-[38px] rounded-[7px] border border-white/20 text-[13px] font-semibold text-white/90 hover:bg-white/10 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <span>Store</span>
              <ExternalLink size={13} />
            </button>
            <button
              type="button"
              onClick={onSignOut}
              className="min-h-[38px] rounded-[7px] bg-white/12 hover:bg-[#f0475a] text-[13px] font-semibold text-white flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
            >
              <LogOut size={13} />
              <span>Sign out</span>
            </button>
          </div>
        </div>
        </div>
      </aside>

      {/* Mobile Full Module Drawer */}
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            aria-hidden="true"
            onClick={() => setMobileDrawerOpen(false)}
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
          />
          <aside
            aria-label="Mobile Admin Navigation"
            className="relative z-10 w-[86vw] max-w-[310px] h-[100dvh] bg-[#101e19] text-[#ebf1eb] shadow-2xl flex flex-col justify-between overflow-hidden"
          >
            <div className="p-4 border-b border-white/10 flex items-center justify-between">
              <div className="min-w-0">
                <p className="font-black text-[20px] tracking-[-0.04em] text-white">
                  U<span className="text-[#f0475a]">O</span>MO{" "}
                  <span className="text-xs font-semibold uppercase tracking-[0.12em] text-white/70">
                    STUDIO
                  </span>
                </p>
                <p className="text-xs text-white/70 truncate max-w-[220px] mt-0.5">
                  {authUser?.email}
                </p>
                <span className="inline-block mt-1 text-xs font-bold uppercase tracking-[0.1em] text-[#dafa87]">
                  {roleBadgeText}
                </span>
              </div>
              <button
                type="button"
                aria-label="Close admin navigation drawer"
                onClick={() => setMobileDrawerOpen(false)}
                className="min-w-[42px] min-h-[42px] flex items-center justify-center text-white/70 hover:text-white cursor-pointer"
              >
                <X size={20} />
              </button>
            </div>

            <nav className="p-3 space-y-1 flex-1 overflow-y-auto">
              {visibleModules.map((mod) => {
                const Icon = mod.icon;
                const active = activeTab === mod.id;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => onSelectModule(mod.id)}
                    className={`w-full flex items-center justify-between px-3.5 min-h-[44px] rounded-[9px] text-sm transition-colors cursor-pointer ${
                      active
                        ? "bg-[#dafa87] text-[#122a1f] font-bold"
                        : "text-[#d4dfd8] font-medium hover:bg-white/5 hover:text-white"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon size={17} />
                      {mod.label}
                    </span>
                    {mod.id === "orders" && metrics?.pendingOrders > 0 && (
                      <span
                        className={`text-xs font-extrabold px-2 py-0.5 rounded-full ${
                          active
                            ? "bg-[#122a1f] text-[#dafa87]"
                            : "bg-white/15 text-[#dafa87]"
                        }`}
                      >
                        {metrics.pendingOrders}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="p-3 border-t border-white/10 space-y-2 safe-area-bottom">
              <button
                type="button"
                onClick={() => {
                  setMobileDrawerOpen(false);
                  onNavigateStorefront();
                }}
                className="w-full min-h-[44px] rounded-[8px] flex items-center justify-center gap-2 border border-white/20 text-white text-sm font-bold hover:bg-white/10 cursor-pointer"
              >
                <ExternalLink size={15} />
                View Storefront
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="w-full min-h-[44px] rounded-[8px] flex items-center justify-center gap-2 bg-[#f0475a] text-white text-sm font-bold hover:bg-red-600 cursor-pointer"
              >
                <LogOut size={15} />
                Sign Out Admin
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Operational Workspace Canvas (#f3f6f2) */}
      <main className="min-w-0 px-4 sm:px-7 lg:px-10 py-5 sm:py-8 lg:py-9 max-w-[1380px] w-full">
        {/* Top Editorial Eyebrow & Action Bar */}
        <div className="flex items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              aria-label="Open admin navigation drawer"
              onClick={() => setMobileDrawerOpen(true)}
              className="lg:hidden min-w-[40px] min-h-[40px] -ml-1 rounded-[8px] border border-[#d1dbd2] bg-white text-[#17211c] flex items-center justify-center hover:bg-[#e8efe8] cursor-pointer"
            >
              <Menu size={18} />
            </button>
            <span className="text-xs font-bold uppercase tracking-[0.11em] text-[#355346] truncate">
              Store Operations / {activeModuleObj.label}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleLang}
              data-testid="admin-locale-toggle"
              aria-label="Toggle admin workspace language between English and Bangla"
              className="min-h-[36px] px-3 rounded-full border border-[#d1dbd2] bg-white hover:bg-[#e8efe8] text-xs font-extrabold text-[#17211c] cursor-pointer"
            >
              {lang === "bn" ? "EN" : "বাংলা"}
            </button>
            <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#e2ece3] text-[#173a2c] text-xs font-bold uppercase tracking-[0.08em]">
              <ShieldCheck size={13} /> {roleBadgeText}
            </span>
            <button
              type="button"
              onClick={onNavigateStorefront}
              aria-label="Open storefront"
              className="lg:hidden min-h-[36px] px-3 rounded-[8px] border border-[#d1dbd2] bg-white text-xs font-bold text-[#17211c] inline-flex items-center gap-1 cursor-pointer"
            >
              <span>Store</span>
              <ExternalLink size={13} />
            </button>
            <button
              type="button"
              aria-label="Review pending orders"
              onClick={() => onSelectModule("orders")}
              className="relative min-w-[40px] min-h-[40px] rounded-full border border-[#d1dbd2] bg-white text-[#17211c] flex items-center justify-center hover:bg-[#e8efe8] cursor-pointer"
            >
              <Bell size={17} />
              {metrics?.pendingOrders > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#153a2c] text-[#d8fb77] text-[10px] font-extrabold flex items-center justify-center">
                  {metrics.pendingOrders}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* V5 Editorial Workspace Heading */}
        {activeTab === "overview" ? (
          <div className="mb-6">
            <h1 className="v5-serif text-[38px] sm:text-[50px] lg:text-[56px] font-normal leading-[0.98] tracking-[-0.03em] text-[#131d18]">
              A clearer view.
            </h1>
            <p className="text-sm sm:text-base text-[#525e57] mt-2 max-w-[580px] leading-relaxed">
              An operations workspace with creative clarity, not another crowded
              SaaS dashboard.
            </p>
          </div>
        ) : (
          <div className="mb-5">
            <h1 className="v5-serif text-[32px] sm:text-[40px] font-normal leading-[1.04] tracking-[-0.025em] text-[#131d18]">
              {activeModuleObj.label}.
            </h1>
            <p className="text-sm text-[#525e57] mt-1.5">
              Live database operations · Authenticated as {authUser?.email}
            </p>
          </div>
        )}

        {children}
      </main>

      {/* V5 5-Slot Mobile Bottom Forest Dock (#13271f + #d4fd85 Active Lime) */}
      <nav
        aria-label="Mobile admin command dock"
        data-testid="admin-mobile-command-dock"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#13271f] text-[#b9cac1] border-t border-white/10 safe-area-bottom"
      >
        <div
          className="grid items-center h-[65px] max-w-lg mx-auto px-1"
          style={{
            gridTemplateColumns: `repeat(${mobileDockSlots.length + 1}, minmax(0, 1fr))`,
          }}
        >
          {mobileDockSlots.map((slot) => {
            const Icon = slot.icon;
            const active = activeTab === slot.id && !mobileDrawerOpen;
            return (
              <button
                key={slot.id}
                type="button"
                data-testid={`admin-dock-${slot.id}`}
                onClick={() => onSelectModule(slot.id)}
                className={`relative flex flex-col items-center justify-center min-h-[56px] py-1 px-1 cursor-pointer transition-colors ${
                  active ? "text-[#d4fd85] font-semibold" : "text-[#b9cac1]"
                }`}
              >
                <div className="relative">
                  <Icon size={18} />
                  {slot.badge > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[15px] h-[15px] px-1 rounded-full bg-[#d4fd85] text-[#101e19] text-[9px] font-extrabold flex items-center justify-center">
                      {slot.badge}
                    </span>
                  )}
                </div>
                <span className="text-[11px] sm:text-xs mt-1 truncate max-w-full">
                  {slot.label}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            data-testid="admin-dock-more"
            onClick={() => setMobileDrawerOpen(true)}
            className={`relative flex flex-col items-center justify-center min-h-[56px] py-1 px-1 cursor-pointer transition-colors ${
              mobileDrawerOpen ? "text-[#d4fd85] font-semibold" : "text-[#b9cac1]"
            }`}
          >
            <Menu size={18} />
            <span className="text-[11px] sm:text-xs mt-1">More</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
