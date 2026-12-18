import React, { useEffect, useState } from "react";
import { FcGoogle } from "react-icons/fc";
import { Toaster } from "react-hot-toast";
import {
  ChevronDown,
  Eye,
  EyeOff,
  KeyRound,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { apiClient, fetchAdminAuthConfig } from "../../../services/api";

export function AdminForbiddenGate({ authUser, onReturnStore, onSignOut }) {
  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-10 bg-[#101e19]">
      <Toaster position="top-right" />
      <div className="max-w-md w-full bg-[#fffefa] border border-[#dee5db] p-6 sm:p-8 shadow-2xl text-center">
        <div className="w-12 h-12 rounded-full bg-red-50 text-[#ae3646] flex items-center justify-center mx-auto mb-4 border border-red-200">
          <ShieldAlert size={22} />
        </div>
        <span className="inline-block text-xs font-extrabold uppercase tracking-[0.12em] bg-red-100 text-red-900 px-3 py-1 rounded-full mb-2.5">
          HTTP 403 · Admin Identity Forbidden
        </span>
        <h1 className="v5-serif text-2xl sm:text-[28px] font-normal text-[#131d18]">
          Authorized staff identity required.
        </h1>
        <p className="text-sm text-[#525e57] mt-2 leading-relaxed">
          Signed in as{" "}
          <strong className="text-[#131d18]">{authUser.email}</strong> (Role:{" "}
          <span className="font-mono font-bold">
            {authUser.role || "CUSTOMER"}
          </span>
          ). Only the pinned <strong>SUPER_OWNER</strong> or Google accounts
          with an active UOMO Studio RBAC grant can access Store Operations.
        </p>

        <div className="mt-6 space-y-2.5">
          <button
            type="button"
            onClick={onSignOut}
            className="w-full min-h-[46px] rounded-full bg-[#153a2c] hover:bg-[#101e19] text-[#d8fb77] text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.1em] cursor-pointer transition-colors"
          >
            Sign Out &amp; Switch Google Account
          </button>
          <button
            type="button"
            onClick={onReturnStore}
            className="w-full min-h-[44px] rounded-full border border-[#d1dbd2] text-[#131d18] text-xs sm:text-[13px] font-bold uppercase tracking-[0.1em] hover:bg-[#f3f6f2] cursor-pointer transition-colors"
          >
            Return to Storefront
          </button>
        </div>
      </div>
    </div>
  );
}

export function AdminLoginPortal({
  adminEmail,
  setAdminEmail,
  adminPass,
  setAdminPass,
  showPassword,
  setShowPassword,
  loginSubmitting,
  googleSubmitting = false,
  loginError,
  onGoogleSignIn,
  onSubmit,
  onDemoLogin,
  onReturnStore,
}) {
  const [authConfig, setAuthConfig] = useState({
    googleAuthEnabled: true,
    legacyPasswordEnabled: true,
    demoAdminEnabled: false,
  });
  const [demoConfig, setDemoConfig] = useState(null);
  const [showLegacyFallback, setShowLegacyFallback] = useState(false);

  useEffect(() => {
    let active = true;
    fetchAdminAuthConfig()
      .then((cfg) => {
        if (active && cfg) setAuthConfig((prev) => ({ ...prev, ...cfg }));
      })
      .catch(() => {});
    apiClient
      .get("/admin/demo-config")
      .then(({ data }) => {
        if (active) setDemoConfig(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const anyBusy = Boolean(loginSubmitting || googleSubmitting);

  return (
    <div className="min-h-[100dvh] flex items-center justify-center px-3.5 py-6 sm:py-10 bg-[#101e19]">
      <Toaster position="top-right" />
      <div className="max-w-md w-full bg-[#fffefa] border border-white/15 p-6 sm:p-9 shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-6">
          <div className="flex items-center gap-2">
            <span className="font-black text-2xl tracking-[-0.04em] text-[#131d18]">
              U<span className="text-[#f0475a]">O</span>MO
            </span>
            <span className="text-xs font-extrabold uppercase tracking-[0.11em] px-2.5 py-0.5 rounded-full bg-[#153a2c] text-[#d8fb77]">
              Studio Operations
            </span>
          </div>
          <span className="text-xs font-bold uppercase tracking-[0.08em] text-[#153a2c] inline-flex items-center gap-1">
            <ShieldCheck size={14} /> Fail-Closed RBAC
          </span>
        </div>

        <span className="block text-xs font-bold uppercase tracking-[0.12em] text-[#525e57] mb-1.5">
          Store Operations Access
        </span>
        <h1 className="v5-serif text-[32px] sm:text-[36px] font-normal leading-[1.06] tracking-[-0.025em] text-[#131d18]">
          A clearer view.
        </h1>
        <p className="text-sm text-[#525e57] mt-2 mb-6 leading-relaxed">
          Authenticate with your verified Google identity (pinned{" "}
          <strong className="text-[#131d18]">SUPER_OWNER</strong> or invited
          Google staff with active RBAC permissions).
        </p>

        {loginError && (
          <div
            role="alert"
            data-testid="admin-login-error"
            className="mb-4 p-3.5 bg-red-50 border border-red-200 text-sm text-red-800 font-medium break-words"
          >
            {loginError}
          </div>
        )}

        {/* Primary Verified Google Identity Button */}
        <button
          type="button"
          disabled={anyBusy}
          onClick={onGoogleSignIn}
          data-testid="admin-google-signin-btn"
          className="w-full min-h-[48px] px-5 rounded-full bg-[#153a2c] hover:bg-[#101e19] text-white text-xs sm:text-[13.5px] font-extrabold uppercase tracking-[0.08em] flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-60"
        >
          <FcGoogle className="text-lg shrink-0 bg-white rounded-full p-0.5" />
          <span>
            {googleSubmitting
              ? "Verifying Google Token..."
              : "Continue with Verified Google Identity"}
          </span>
        </button>

        {/* Transitional Owner Password Verification */}
        {authConfig.legacyPasswordEnabled !== false && (
          <div className="mt-5 pt-4 border-t border-[#e5ece3]">
            <button
              type="button"
              onClick={() => setShowLegacyFallback((v) => !v)}
              data-testid="toggle-legacy-owner-login"
              className="w-full flex items-center justify-between text-xs sm:text-[13px] font-bold text-[#4e5b53] hover:text-[#131d18] py-1 cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <KeyRound size={14} />
                Transitional Owner Password Verification
              </span>
              <ChevronDown
                size={16}
                className={`transition-transform ${
                  showLegacyFallback ? "rotate-180" : ""
                }`}
              />
            </button>

            {showLegacyFallback && (
              <form onSubmit={onSubmit} className="mt-3 space-y-3 text-left">
                <div>
                  <label
                    htmlFor="admin-login-email"
                    className="block text-[13px] font-bold text-[#4e5b53] mb-1"
                  >
                    Administrator Email
                  </label>
                  <input
                    id="admin-login-email"
                    type="email"
                    required
                    autoComplete="username"
                    placeholder="owner@domain.com"
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    className="w-full min-h-[44px] border border-[#cfd9cf] bg-white px-3 text-sm text-[#131d18] focus:outline-none focus:border-[#153a2c]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="admin-login-password"
                    className="block text-[13px] font-bold text-[#4e5b53] mb-1"
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="admin-login-password"
                      type={showPassword ? "text" : "password"}
                      required
                      autoComplete="current-password"
                      placeholder="••••••••••••"
                      value={adminPass}
                      onChange={(e) => setAdminPass(e.target.value)}
                      className="w-full min-h-[44px] border border-[#cfd9cf] bg-white pl-3 pr-10 text-sm text-[#131d18] focus:outline-none focus:border-[#153a2c]"
                    />
                    <button
                      type="button"
                      aria-label={
                        showPassword ? "Hide password" : "Show password"
                      }
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-500 hover:text-gray-900 cursor-pointer p-1"
                    >
                      {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={anyBusy}
                  className="w-full min-h-[44px] rounded-full bg-[#d8fb77] hover:bg-[#c8ef60] text-[#11251c] text-[13px] font-extrabold uppercase tracking-[0.1em] disabled:opacity-60 cursor-pointer transition-colors"
                >
                  {loginSubmitting
                    ? "Verifying Credentials..."
                    : "Sign In to Operations"}
                </button>
              </form>
            )}
          </div>
        )}

        {demoConfig?.enabled && (
          <div
            className="mt-5 border border-amber-200 bg-amber-50 p-4 text-sm"
            data-testid="demo-admin-hint"
          >
            <button
              type="button"
              disabled={anyBusy}
              onClick={onDemoLogin}
              className="w-full min-h-[42px] bg-amber-900 text-white font-bold disabled:opacity-60 cursor-pointer"
            >
              Explore Demo Admin
            </button>
            <p className="mt-2 font-bold">Demo Mode — Read Only</p>
          </div>
        )}

        <div className="mt-5 pt-3.5 border-t border-[#e5ece3] text-center">
          <button
            type="button"
            onClick={onReturnStore}
            className="text-sm font-bold text-[#525e57] hover:text-[#131d18] cursor-pointer"
          >
            ← Return to Storefront
          </button>
        </div>
      </div>
    </div>
  );
}
