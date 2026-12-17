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
    <div className="min-h-screen flex items-center justify-center px-4 py-10 bg-[#0D0E11]">
      <Toaster position="top-right" />
      <div className="max-w-md w-full bg-white border border-red-300 p-6 sm:p-8 shadow-2xl text-center">
        <div className="w-12 h-12 bg-red-50 text-[#C8231E] flex items-center justify-center mx-auto mb-4 border border-red-200">
          <ShieldAlert size={22} />
        </div>
        <span className="hybrid-mono inline-block text-[10px] font-extrabold uppercase tracking-[0.18em] bg-red-100 text-red-900 px-3 py-1 mb-2">
          HTTP 403 • ADMIN IDENTITY FORBIDDEN
        </span>
        <h1 className="hybrid-serif text-lg sm:text-xl font-bold text-[#121316]">
          Authorized Staff Identity Required
        </h1>
        <p className="text-xs sm:text-sm text-[#4A4945] mt-2 leading-relaxed">
          Signed in as{" "}
          <strong className="text-[#121316]">{authUser.email}</strong> (Role:{" "}
          <span className="hybrid-mono font-bold">
            {authUser.role || "CUSTOMER"}
          </span>
          ). Only the pinned <strong>SUPER_OWNER</strong> or Google accounts
          with an active UMMO Staff RBAC grant can access Commerce OS.
        </p>

        <div className="mt-6 space-y-2.5">
          <button
            type="button"
            onClick={onSignOut}
            className="w-full min-h-[46px] bg-[#142A22] hover:bg-[#0D0E11] text-white text-xs font-extrabold uppercase tracking-[0.12em] cursor-pointer transition-colors"
          >
            Sign Out &amp; Switch Google Account
          </button>
          <button
            type="button"
            onClick={onReturnStore}
            className="w-full min-h-[44px] border border-[#D8D5CC] text-[#121316] text-xs font-bold uppercase tracking-[0.12em] hover:bg-[#FAF9F7] cursor-pointer transition-colors"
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
    <div className="min-h-[100dvh] flex items-center justify-center px-3.5 py-6 sm:py-10 bg-[#0D0E11]">
      <Toaster position="top-right" />
      <div className="max-w-md w-full bg-white border border-[#24262D] p-5 sm:p-8 shadow-2xl">
        <div className="flex items-center justify-between mb-5">
          <div className="flex items-center gap-2">
            <span className="hybrid-serif text-lg font-bold tracking-tight text-[#121316]">
              UOMO<span className="text-[#C8231E]">.</span>
            </span>
            <span className="hybrid-mono text-[10px] font-extrabold uppercase tracking-[0.16em] px-2 py-0.5 bg-[#142A22] text-white">
              Commerce OS · V4
            </span>
          </div>
          <span className="hybrid-mono text-[10px] font-bold text-[#142A22] inline-flex items-center gap-1">
            <ShieldCheck size={13} /> Fail-Closed RBAC
          </span>
        </div>

        <h1 className="hybrid-serif text-xl sm:text-2xl font-bold text-[#121316]">
          Administrator Sign In
        </h1>
        <p className="text-xs text-[#64635E] mt-1.5 mb-5 leading-relaxed">
          Restricted enterprise operating system. Authenticate with your
          verified Google identity (pinned <strong>SUPER_OWNER</strong> or
          invited Gmail staff with active RBAC permissions).
        </p>

        {loginError && (
          <div
            role="alert"
            data-testid="admin-login-error"
            className="mb-4 p-3 bg-red-50 border border-red-200 text-xs text-red-800 font-medium break-words"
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
          className="w-full min-h-[48px] px-4 bg-[#0D0E11] hover:bg-[#142A22] text-white text-xs font-extrabold uppercase tracking-[0.12em] flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-60"
        >
          <FcGoogle className="text-lg shrink-0 bg-white rounded-full p-0.5" />
          <span>
            {googleSubmitting
              ? "Verifying Google Token..."
              : "Continue with Verified Google Identity"}
          </span>
        </button>

        {/* Transitional Owner Password Verification (Retained until Preview Google Owner Login is verified) */}
        {authConfig.legacyPasswordEnabled !== false && (
          <div className="mt-5 pt-4 border-t border-[#ECEAE3]">
            <button
              type="button"
              onClick={() => setShowLegacyFallback((v) => !v)}
              data-testid="toggle-legacy-owner-login"
              className="w-full flex items-center justify-between text-[11px] font-bold text-[#4A4945] hover:text-[#121316] py-1 cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5">
                <KeyRound size={13} />
                Transitional Owner Password Verification
              </span>
              <ChevronDown
                size={15}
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
                    className="block text-xs font-bold text-[#4A4945] mb-1"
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
                    className="w-full min-h-[44px] border border-[#D8D5CC] px-3 text-sm text-[#121316] focus:outline-none focus:border-[#121316]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="admin-login-password"
                    className="block text-xs font-bold text-[#4A4945] mb-1"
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
                      className="w-full min-h-[44px] border border-[#D8D5CC] pl-3 pr-10 text-sm text-[#121316] focus:outline-none focus:border-[#121316]"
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
                  className="w-full min-h-[44px] bg-[#142A22] hover:bg-[#0D0E11] text-white text-xs font-extrabold uppercase tracking-[0.12em] disabled:opacity-60 cursor-pointer transition-colors"
                >
                  {loginSubmitting
                    ? "Verifying Credentials..."
                    : "Sign In to Admin Portal"}
                </button>
              </form>
            )}
          </div>
        )}

        {demoConfig?.enabled && (
          <div
            className="mt-5 border border-amber-200 bg-amber-50 p-4 text-xs"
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

        <div className="mt-5 pt-3.5 border-t border-[#ECEAE3] text-center">
          <button
            type="button"
            onClick={onReturnStore}
            className="text-xs font-bold text-[#64635E] hover:text-[#121316] cursor-pointer"
          >
            ← Return to Storefront
          </button>
        </div>
      </div>
    </div>
  );
}
