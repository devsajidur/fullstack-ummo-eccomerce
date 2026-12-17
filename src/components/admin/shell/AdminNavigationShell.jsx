import React from "react";
import { Toaster } from "react-hot-toast";
import {
  Archive,
  BarChart3,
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

export const ADMIN_MODULES = [
  { id: "overview", label: "Business Pulse", icon: LayoutDashboard },
  { id: "orders", label: "Orders", icon: ShoppingCart, perm: "orders.view" },
  {
    id: "returns-shipping",
    label: "Shipping & Returns",
    icon: RotateCcw,
    anyPerm: ["shipping.view", "returns.view"],
  },
  { id: "products", label: "Products & Variants", icon: Package, perm: "products.view" },
  {
    id: "bulk-import",
    label: "Bulk CSV Import",
    icon: FileSpreadsheet,
    perm: "products.view",
    noDemo: true,
  },
  { id: "categories", label: "Categories", icon: FolderTree, perm: "categories.view" },
  { id: "inventory", label: "Inventory & Ledger", icon: Archive, perm: "inventory.view" },
  {
    id: "waitlist",
    label: "Restock Waitlist",
    icon: BellRing,
    perm: "inventory.view",
    noDemo: true,
  },
  { id: "discounts", label: "Discounts", icon: Flame, perm: "discounts.view" },
  { id: "coupons", label: "Coupons", icon: Tag, perm: "coupons.view" },
  {
    id: "featured",
    label: "Featured Capsules",
    icon: Sparkles,
    anyPerm: ["marketing.view", "content.view"],
  },
  { id: "banners", label: "Banners & Content", icon: ImageIcon, perm: "content.view" },
  { id: "customers", label: "Customers & CRM", icon: Users, perm: "customers.view" },
  {
    id: "payments",
    label: "Payments & Refunds",
    icon: CreditCard,
    anyPerm: ["payments.view", "refunds.view"],
  },
  {
    id: "analytics-crm",
    label: "Analytics & FinOps",
    icon: BarChart3,
    perm: "analytics.view",
    noDemo: true,
  },
  {
    id: "audit-reports",
    label: "Reports, Audit & Settings",
    icon: FileText,
    anyPerm: ["reports.view", "shipping.view"],
    noDemo: true,
  },
  {
    id: "ai-center",
    label: "AI Knowledge & Eval",
    icon: Bot,
    perm: "marketing.view",
    noDemo: true,
  },
  {
    id: "staff-rbac",
    label: "Staff & Google RBAC",
    icon: UserCheck,
    superOwnerOnly: true,
    noDemo: true,
  },
  {
    id: "security",
    label: "Owner Security",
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
  const visibleModules = ADMIN_MODULES.filter((m) =>
    isModulePermittedForUser(m, authUser)
  );
  const activeModuleObj =
    visibleModules.find((m) => m.id === activeTab) ||
    visibleModules[0] ||
    ADMIN_MODULES[0];

  const roleBadgeText = authUser?.isDemo
    ? "DEMO READ-ONLY"
    : authUser?.adminRole || (authUser?.isSuperOwner ? "SUPER_OWNER" : "STAFF");

  const mobileDockSlots = [
    { id: "overview", label: "Pulse", icon: LayoutDashboard },
    { id: "orders", label: "Orders", icon: ShoppingCart, badge: metrics?.pendingOrders || 0 },
    { id: "products", label: "Catalog", icon: Package },
    { id: "inventory", label: "Stock", icon: Archive },
  ].filter((slot) =>
    visibleModules.some((vm) => vm.id === slot.id)
  );

  return (
    <div className="min-h-screen bg-[#FAF9F7] flex flex-col pb-16 lg:pb-0">
      <Toaster position="top-right" />

      {/* Top Mobile-First Obsidian Command Header */}
      <header className="sticky top-0 z-30 h-14 sm:h-16 bg-[#0D0E11] text-[#FAF9F7] border-b border-[#24262D] px-3 sm:px-6 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            aria-label="Open admin navigation drawer"
            onClick={() => setMobileDrawerOpen(true)}
            className="lg:hidden min-w-[40px] min-h-[40px] -ml-1 flex items-center justify-center border border-white/15 text-white hover:bg-white/10 cursor-pointer"
          >
            <Menu size={19} />
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="hybrid-serif text-base sm:text-lg font-bold tracking-tight text-white">
                UOMO<span className="text-[#C8231E]">.</span>
              </span>
              <span className="hybrid-mono inline-flex items-center gap-1 text-[9px] sm:text-[10px] font-extrabold uppercase tracking-wider bg-[#142A22] text-[#8CE6BE] border border-[#254D3E] px-2 py-0.5 truncate">
                <ShieldCheck size={11} /> {roleBadgeText}
              </span>
            </div>
            <p className="text-[11px] text-[#A7A9B4] truncate">
              {activeModuleObj.label}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onNavigateStorefront}
            className="inline-flex items-center gap-1.5 border border-white/20 text-white text-xs font-semibold min-h-[38px] px-3 hover:bg-white/10 cursor-pointer"
          >
            <span className="hidden sm:inline">Storefront</span>
            <ExternalLink size={13} />
          </button>

          <button
            type="button"
            onClick={onSignOut}
            className="hidden sm:inline-flex items-center gap-1.5 bg-[#C8231E] text-white text-xs font-bold min-h-[38px] px-3 hover:bg-red-700 cursor-pointer"
          >
            <LogOut size={13} />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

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
            className="relative z-10 w-[86vw] max-w-[310px] h-[100dvh] bg-[#0D0E11] text-[#FAF9F7] shadow-2xl flex flex-col justify-between overflow-hidden"
          >
            <div className="p-4 border-b border-[#24262D] flex items-center justify-between">
              <div className="min-w-0">
                <p className="text-sm font-bold text-white">
                  UMMO Commerce OS
                </p>
                <p className="text-[11px] text-[#A7A9B4] truncate max-w-[210px]">
                  {authUser.email}
                </p>
                <span className="hybrid-mono inline-block mt-1 text-[10px] font-bold text-[#8CE6BE]">
                  Role: {roleBadgeText}
                </span>
              </div>
              <button
                type="button"
                aria-label="Close admin navigation drawer"
                onClick={() => setMobileDrawerOpen(false)}
                className="min-w-[40px] min-h-[40px] flex items-center justify-center text-gray-400 hover:text-white cursor-pointer"
              >
                <X size={19} />
              </button>
            </div>

            <nav className="p-2.5 space-y-1 flex-1 overflow-y-auto">
              {visibleModules.map((mod) => {
                const Icon = mod.icon;
                const active = activeTab === mod.id;
                return (
                  <button
                    key={mod.id}
                    type="button"
                    onClick={() => onSelectModule(mod.id)}
                    className={`w-full flex items-center justify-between px-3.5 min-h-[44px] text-xs font-bold transition-all cursor-pointer ${
                      active
                        ? "bg-[#142A22] text-white border-l-2 border-[#8CE6BE]"
                        : "text-[#B8B9C2] hover:bg-white/5 hover:text-white"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon size={16} />
                      {mod.label}
                    </span>
                    {mod.id === "orders" && metrics.pendingOrders > 0 && (
                      <span className="hybrid-mono text-[10px] font-extrabold px-2 py-0.5 bg-[#E8C496] text-[#0D0E11]">
                        {metrics.pendingOrders}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="p-3 border-t border-[#24262D] space-y-2 safe-area-bottom">
              <button
                type="button"
                onClick={() => {
                  setMobileDrawerOpen(false);
                  onNavigateStorefront();
                }}
                className="w-full min-h-[42px] flex items-center justify-center gap-2 border border-white/20 text-white text-xs font-bold hover:bg-white/10 cursor-pointer"
              >
                <ExternalLink size={14} />
                View Storefront
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="w-full min-h-[42px] flex items-center justify-center gap-2 bg-[#C8231E] text-white text-xs font-bold hover:bg-red-700 cursor-pointer"
              >
                <LogOut size={14} />
                Sign Out Admin
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area + Desktop Obsidian Sidebar */}
      <div className="flex-1 flex container mx-auto max-w-7xl w-full px-3 sm:px-6 py-4 sm:py-6 gap-6">
        <aside className="hidden lg:flex flex-col w-60 shrink-0">
          <div className="bg-[#0D0E11] text-[#FAF9F7] border border-[#24262D] p-3 sticky top-20 space-y-0.5">
            <div className="px-3 py-2.5 border-b border-[#24262D] mb-1.5">
              <p className="hybrid-mono text-[10px] font-bold uppercase tracking-[0.16em] text-[#E8C496]">
                Commerce OS · V4
              </p>
              <p className="text-xs font-semibold text-white truncate mt-0.5">
                {authUser.email}
              </p>
            </div>

            {visibleModules.map((mod) => {
              const Icon = mod.icon;
              const active = activeTab === mod.id;
              return (
                <button
                  key={mod.id}
                  type="button"
                  data-testid={`admin-nav-${mod.id}`}
                  onClick={() => onSelectModule(mod.id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                    active
                      ? "bg-[#142A22] text-white border-l-2 border-[#8CE6BE]"
                      : "text-[#A7A9B4] hover:bg-white/5 hover:text-white"
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon size={15} className="shrink-0" />
                    <span className="truncate">{mod.label}</span>
                  </span>
                  {mod.id === "orders" && metrics.pendingOrders > 0 && (
                    <span className="hybrid-mono text-[10px] font-extrabold px-1.5 py-0.5 bg-[#E8C496] text-[#0D0E11]">
                      {metrics.pendingOrders}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </aside>

        <main className="flex-1 min-w-0">{children}</main>
      </div>

      {/* Concept 03 5-Slot Mobile Bottom Command Dock (One-Thumb Android Ergonomics) */}
      <nav
        aria-label="Mobile admin command dock"
        data-testid="admin-mobile-command-dock"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0D0E11] text-[#FAF9F7] border-t border-[#24262D] safe-area-bottom"
      >
        <div
          className="grid items-center max-w-lg mx-auto"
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
                onClick={() => onSelectModule(slot.id)}
                className={`relative flex flex-col items-center justify-center min-h-[56px] py-1.5 px-1 cursor-pointer ${
                  active ? "text-white font-extrabold" : "text-[#8E929F]"
                }`}
              >
                {active && (
                  <span className="absolute top-0 left-1/2 -translate-x-1/2 w-7 h-0.5 bg-[#8CE6BE]" />
                )}
                <div className="relative">
                  <Icon size={18} />
                  {slot.badge > 0 && (
                    <span className="hybrid-mono absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] px-1 rounded-full bg-[#C8231E] text-white text-[9px] font-bold flex items-center justify-center">
                      {slot.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10px] mt-1 truncate max-w-full">
                  {slot.label}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileDrawerOpen(true)}
            className={`relative flex flex-col items-center justify-center min-h-[56px] py-1.5 px-1 cursor-pointer ${
              mobileDrawerOpen ? "text-white font-extrabold" : "text-[#8E929F]"
            }`}
          >
            <Menu size={18} />
            <span className="text-[10px] mt-1">All ({visibleModules.length})</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
