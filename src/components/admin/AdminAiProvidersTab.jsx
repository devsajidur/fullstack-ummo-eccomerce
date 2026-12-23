import React, { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  PlugZap,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import {
  activateAdminProviderCredentialVersion,
  exportAdminEncryptedVaultBackup,
  fetchAdminIntegrationsSnapshot,
  reverifyAdminFreshIdentity,
  revokeAdminProviderCredentialVersion,
  saveAdminProviderCredential,
  testAdminProviderConnection,
  triggerAdminEmergencyAiDisable,
  updateAdminGlobalAiRouting,
  updateAdminProviderSettingsAndBudgets,
} from "../../services/api";
import {
  hasAdminPermissionClient,
  obtainFreshGoogleIdTokenForReauth,
} from "../../services/authSession";
import { useLocalization } from "../../i18n/LocalizationContext";

const usdFmt = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});

export default function AdminAiProvidersTab({ authUser }) {
  const { lang } = useLocalization();
  const isBn = lang === "bn";

  const [snapshot, setSnapshot] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState("");
  const [lastTestBanner, setLastTestBanner] = useState(null);

  // Add / Replace API Key Form State (never holds decrypted server keys)
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [keyLabel, setKeyLabel] = useState("");
  const [activationMode, setActivationMode] = useState("VALIDATE_AND_ACTIVATE");
  const [revokePrevious, setRevokePrevious] = useState(false);

  // Model & Budget Form State
  const [selectedModel, setSelectedModel] = useState("gpt-4o-mini");
  const [maxOutputTokens, setMaxOutputTokens] = useState(360);
  const [dailyBudgetUsd, setDailyBudgetUsd] = useState("1.00");
  const [monthlyBudgetUsd, setMonthlyBudgetUsd] = useState("5.00");
  const [safetyMarginPct, setSafetyMarginPct] = useState("15");

  // Fresh Re-Authentication Modal State
  const [showReauthModal, setShowReauthModal] = useState(false);
  const [reauthPassword, setReauthPassword] = useState("");

  const isSuperOwner =
    Boolean(authUser?.isSuperOwner) || authUser?.adminRole === "SUPER_OWNER";
  const canManageCreds = hasAdminPermissionClient(
    "integrations.credentials",
    authUser
  );
  const canTestConn = hasAdminPermissionClient("integrations.test", authUser);
  const canManageBudgets = hasAdminPermissionClient(
    "integrations.budgets",
    authUser
  );
  const canActivatePaid = hasAdminPermissionClient(
    "integrations.activate_paid",
    authUser
  );

  const syncFormFromOpenAi = useCallback((data) => {
    const openAi = (data?.providers || []).find(
      (p) => p.providerId === "openai"
    );
    if (openAi) {
      setSelectedModel(openAi.selectedModel || "gpt-4o-mini");
      setMaxOutputTokens(Number(openAi.maxOutputTokens || 360));
      setDailyBudgetUsd(
        Number(openAi.budgets?.dailyBudgetUsd ?? 1.0).toFixed(2)
      );
      setMonthlyBudgetUsd(
        Number(openAi.budgets?.monthlyBudgetUsd ?? 5.0).toFixed(2)
      );
      setSafetyMarginPct(String(openAi.budgets?.safetyMarginPct ?? 15));
    }
  }, []);

  const loadIntegrations = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAdminIntegrationsSnapshot();
      setSnapshot(data);
      syncFormFromOpenAi(data);
    } catch (err) {
      toast.error(
        err?.response?.data?.error ||
          "Could not load AI Providers & Integration Vault."
      );
    } finally {
      setLoading(false);
    }
  }, [syncFormFromOpenAi]);

  useEffect(() => {
    loadIntegrations();
  }, [loadIntegrations]);

  const handleApiError = (err, fallbackMsg) => {
    const code = err?.response?.data?.code;
    const msg = err?.response?.data?.error || err?.message || fallbackMsg;
    if (code === "FRESH_AUTH_REQUIRED") {
      setShowReauthModal(true);
      toast.error(
        isBn
          ? "সংবেদনশীল পরিবর্তনের জন্য পুনরায় পরিচয় যাচাই আবশ্যক।"
          : "Fresh identity verification is required before modifying credentials or budgets."
      );
      return;
    }
    toast.error(msg);
  };

  const openAiProvider = (snapshot?.providers || []).find(
    (p) => p.providerId === "openai"
  );
  const futureProviders = (snapshot?.providers || []).filter(
    (p) => p.providerId !== "openai"
  );
  const routing = snapshot?.routing || {};
  const masterKeyStatus = snapshot?.masterKeyStatus || {};
  const freshAuthStatus = snapshot?.freshAuthStatus || {};

  const handleSaveOrReplaceKey = async (e) => {
    e.preventDefault();
    if (!apiKeyInput.trim()) {
      toast.error(
        isBn ? "অনুগ্রহ করে একটি বৈধ API কী লিখুন।" : "Please enter an OpenAI API key."
      );
      return;
    }
    setBusyAction("save-key");
    try {
      await saveAdminProviderCredential("openai", {
        apiKey: apiKeyInput.trim(),
        label: keyLabel.trim(),
        activationMode,
        revokePrevious,
        expectedRevision: openAiProvider?.configRevision ?? null,
      });
      // Immediately clear plaintext input from component memory
      setApiKeyInput("");
      setKeyLabel("");
      setShowKeyInput(false);
      toast.success(
        activationMode === "STAGE_ONLY"
          ? "API key encrypted (AES-256-GCM) and staged safely without replacing active key."
          : "API key encrypted (AES-256-GCM) and activated in MongoDB — zero redeploy required!"
      );
      await loadIntegrations();
    } catch (err) {
      handleApiError(err, "Failed to save API key.");
      await loadIntegrations();
    } finally {
      setBusyAction("");
    }
  };

  const handleTestConnection = async (
    version = null,
    activateOnSuccess = false
  ) => {
    setBusyAction(`test-${version || "default"}`);
    try {
      const res = await testAdminProviderConnection("openai", {
        ...(version ? { version } : {}),
        activateOnSuccess,
        expectedRevision: openAiProvider?.configRevision ?? null,
      });
      setLastTestBanner(res.testResult);
      if (res.testResult?.ok) {
        toast.success(res.testResult.message);
      } else {
        toast.error(res.testResult?.message || "Connection test failed.");
      }
      await loadIntegrations();
    } catch (err) {
      handleApiError(err, "Connection test failed.");
    } finally {
      setBusyAction("");
    }
  };

  const handleActivateVersion = async (version) => {
    setBusyAction(`activate-${version}`);
    try {
      await activateAdminProviderCredentialVersion("openai", {
        version,
        expectedRevision: openAiProvider?.configRevision ?? null,
      });
      toast.success(`Credential v${version} is now ACTIVE across all instances.`);
      await loadIntegrations();
    } catch (err) {
      handleApiError(err, "Could not activate credential version.");
    } finally {
      setBusyAction("");
    }
  };

  const handleRevokeVersion = async (version) => {
    setBusyAction(`revoke-${version}`);
    try {
      await revokeAdminProviderCredentialVersion("openai", {
        version,
        expectedRevision: openAiProvider?.configRevision ?? null,
      });
      toast.success(
        `Credential v${version} revoked and ciphertext erased from MongoDB.`
      );
      await loadIntegrations();
    } catch (err) {
      handleApiError(err, "Could not revoke credential version.");
    } finally {
      setBusyAction("");
    }
  };

  const handleSaveModelAndBudgets = async (e) => {
    e.preventDefault();
    setBusyAction("save-budgets");
    try {
      await updateAdminProviderSettingsAndBudgets("openai", {
        selectedModel,
        maxOutputTokens: Number(maxOutputTokens),
        dailyBudgetUsd: Number(dailyBudgetUsd),
        monthlyBudgetUsd: Number(monthlyBudgetUsd),
        safetyMarginPct: Number(safetyMarginPct),
        expectedRevision: openAiProvider?.configRevision ?? null,
      });
      toast.success(
        "OpenAI model, daily/monthly spend caps, and safety margin updated dynamically!"
      );
      await loadIntegrations();
    } catch (err) {
      handleApiError(err, "Could not update provider settings.");
    } finally {
      setBusyAction("");
    }
  };

  const handleToggleProviderEnabled = async (nextEnabled) => {
    setBusyAction("toggle-provider");
    try {
      await updateAdminProviderSettingsAndBudgets("openai", {
        enabled: nextEnabled,
        expectedRevision: openAiProvider?.configRevision ?? null,
      });
      toast.success(
        nextEnabled
          ? "OpenAI provider enabled."
          : "OpenAI provider disabled immediately."
      );
      await loadIntegrations();
    } catch (err) {
      handleApiError(err, "Could not toggle provider state.");
    } finally {
      setBusyAction("");
    }
  };

  const handleUpdateGlobalRouting = async (patch) => {
    setBusyAction("global-routing");
    try {
      await updateAdminGlobalAiRouting(patch);
      toast.success("Updated global AI routing & governance.");
      await loadIntegrations();
    } catch (err) {
      handleApiError(err, "Could not update global AI routing.");
    } finally {
      setBusyAction("");
    }
  };

  const handleOneClickGoLive = async () => {
    setBusyAction("go-live");
    try {
      await updateAdminProviderSettingsAndBudgets("openai", {
        enabled: true,
        expectedRevision: openAiProvider?.configRevision ?? null,
      });
      await updateAdminGlobalAiRouting({
        defaultProviderId: "openai",
        paidAiEnabled: true,
        emergencyDisabled: false,
      });
      toast.success(
        isBn
          ? "লাইভ OpenAI এজেন্ট এখন গ্রাহকদের জন্য চালু হয়েছে!"
          : "Live OpenAI Sales & Care Agent is now ACTIVE for customers!"
      );
      await loadIntegrations();
    } catch (err) {
      handleApiError(err, "Could not activate live OpenAI agent.");
    } finally {
      setBusyAction("");
    }
  };

  const handleEmergencyDisable = async () => {
    setBusyAction("emergency-disable");
    try {
      await triggerAdminEmergencyAiDisable(
        "Emergency kill-switch activated by administrator"
      );
      toast.success(
        "EMERGENCY DISABLE ENGAGED: All external billable AI requests halted immediately!"
      );
      await loadIntegrations();
    } catch (err) {
      toast.error(
        err?.response?.data?.error || "Emergency disable request failed."
      );
    } finally {
      setBusyAction("");
    }
  };

  const handleExportEncryptedBackup = async () => {
    setBusyAction("export-backup");
    try {
      const res = await exportAdminEncryptedVaultBackup();
      const blob = new Blob([JSON.stringify(res, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ummo-encrypted-vault-backup-${new Date()
        .toISOString()
        .slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(
        "Downloaded HMAC-signed ciphertext recovery snapshot (zero plaintext keys)."
      );
      await loadIntegrations();
    } catch (err) {
      handleApiError(err, "Could not export encrypted backup.");
    } finally {
      setBusyAction("");
    }
  };

  const handleGoogleReauth = async () => {
    setBusyAction("reauth-google");
    try {
      const freshIdToken = await obtainFreshGoogleIdTokenForReauth();
      await reverifyAdminFreshIdentity({ idToken: freshIdToken });
      setShowReauthModal(false);
      toast.success("Fresh Google identity verified for 10 minutes.");
      await loadIntegrations();
    } catch (err) {
      toast.error(
        err?.response?.data?.error ||
          err?.message ||
          "Google re-verification failed."
      );
    } finally {
      setBusyAction("");
    }
  };

  const handlePasswordReauth = async (e) => {
    e.preventDefault();
    if (!reauthPassword) return;
    setBusyAction("reauth-pass");
    try {
      await reverifyAdminFreshIdentity({ password: reauthPassword });
      setReauthPassword("");
      setShowReauthModal(false);
      toast.success("Fresh owner credential verified for 10 minutes.");
      await loadIntegrations();
    } catch (err) {
      toast.error(
        err?.response?.data?.error || "Owner password verification failed."
      );
    } finally {
      setBusyAction("");
    }
  };

  if (loading && !snapshot) {
    return (
      <div className="bg-white border border-[#dee5db] p-6 text-sm text-[#525e57]">
        {isBn
          ? "এনক্রিপ্টেড এআই প্রোভাইডার ভল্ট লোড হচ্ছে..."
          : "Loading encrypted AI Providers & Integration Vault..."}
      </div>
    );
  }

  const decryptFailed =
    openAiProvider?.activeCredential &&
    openAiProvider?.activeCredentialDecryptable === false;
  const paidLive = Boolean(
    routing.paidAiEnabled &&
      !routing.emergencyDisabled &&
      openAiProvider?.enabled &&
      openAiProvider?.activeCredential &&
      !decryptFailed
  );

  return (
    <div className="space-y-5" data-testid="admin-ai-providers-tab">
      {/* 1. V5 Dark Forest Governance & Emergency Kill-Switch Header (#153a2c) */}
      <section className="bg-[#153a2c] text-[#f4f7f2] p-5 sm:p-7 relative overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-2.5 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span
                data-testid="paid-ai-status-badge"
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold uppercase tracking-[0.1em] ${
                  routing.emergencyDisabled
                    ? "bg-[#f0475a] text-white"
                    : paidLive
                      ? "bg-[#d8fb77] text-[#11251c]"
                      : "bg-white/15 text-[#e2f0e6]"
                }`}
              >
                <Lock size={13} />
                {routing.emergencyDisabled
                  ? isBn
                    ? "জরুরি বন্ধ (EMERGENCY DISABLED)"
                    : "EMERGENCY DISABLED"
                  : paidLive
                    ? isBn
                      ? "পেইড এআই সক্রিয় (LIVE OPENAI)"
                      : "PAID AI AUTHORIZED & ACTIVE"
                    : isBn
                      ? "পেইড এআই নিষ্ক্রিয় (ডিফল্ট নিরাপদ মোড)"
                      : "PAID AI DISABLED BY DEFAULT ($0.00 SPEND)"}
              </span>

              <span
                data-testid="master-key-status-badge"
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-[0.08em] ${
                  masterKeyStatus.configured
                    ? "bg-[#101e19] text-[#d8fb77]"
                    : "bg-amber-300 text-[#11251c]"
                }`}
              >
                <ShieldCheck size={13} />
                {masterKeyStatus.configured
                  ? `AES-256-GCM · ${masterKeyStatus.activeKeyVersion}`
                  : "INTEGRATIONS_MASTER_KEY MISSING"}
              </span>

              <button
                type="button"
                onClick={() => setShowReauthModal(true)}
                data-testid="fresh-auth-status-btn"
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-[0.08em] cursor-pointer ${
                  freshAuthStatus.fresh
                    ? "bg-white/12 text-[#b5d9a8] hover:bg-white/20"
                    : "bg-amber-400 text-[#11251c]"
                }`}
              >
                <KeyRound size={13} />
                {freshAuthStatus.fresh
                  ? isBn
                    ? "ফ্রেশ অথ যাচাইকৃত"
                    : "Fresh Auth Verified"
                  : isBn
                    ? "পুনরায় যাচাই করুন"
                    : "Re-Verify Identity"}
              </button>
            </div>

            <h2 className="v5-serif text-[28px] sm:text-[34px] font-normal leading-[1.06] text-white">
              {isBn
                ? "এআই প্রোভাইডার ও এনক্রিপ্টেড এপিআই কী ভল্ট।"
                : "AI Providers & Encrypted API Keys."}
            </h2>
            <p className="text-sm text-white/80 leading-relaxed">
              {isBn
                ? "কোনো Vercel রিডিপ্লয় ছাড়াই ডাটাবেজে AES-256-GCM এনক্রিপশনে API কী সংরক্ষণ, পরিবর্তন, টেস্ট এবং বাজেট নিয়ন্ত্রণ করুন।"
                : "Rotate API keys, switch models, test live connectivity, and enforce conservative USD budgets directly in MongoDB (AES-256-GCM) — zero Vercel redeployment required."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={loadIntegrations}
              disabled={Boolean(busyAction)}
              className="min-h-[42px] px-4 rounded-full border border-white/25 hover:bg-white/10 text-white text-xs sm:text-[13px] font-bold uppercase tracking-[0.08em] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw
                size={14}
                className={loading ? "animate-spin" : ""}
              />
              <span>{isBn ? "রিফ্রেশ" : "Sync"}</span>
            </button>

            {canActivatePaid && (
              <button
                type="button"
                disabled={busyAction === "emergency-disable"}
                onClick={handleEmergencyDisable}
                data-testid="emergency-disable-ai-btn"
                className="min-h-[42px] px-4 rounded-full bg-[#f0475a] hover:bg-red-600 text-white text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.08em] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <AlertOctagon size={15} />
                <span>
                  {isBn ? "জরুরি এআই বন্ধ করুন" : "Emergency Kill-Switch"}
                </span>
              </button>
            )}
          </div>
        </div>

        {!masterKeyStatus.configured && (
          <div
            role="alert"
            className="mt-4 p-4 bg-amber-50 text-amber-950 border border-amber-300 text-sm leading-relaxed"
          >
            <strong>One-Time Server Secret Required:</strong> Provision{" "}
            <code className="font-mono font-bold">INTEGRATIONS_MASTER_KEY</code>{" "}
            (32+ byte random secret) once in Vercel environment settings. Master
            encryption keys are strictly separated from MongoDB so database
            backups alone can never decrypt API keys.
          </div>
        )}

        {decryptFailed && (
          <div
            role="alert"
            data-testid="decrypt-mismatch-alert"
            className="mt-4 p-4 bg-red-50 text-red-950 border border-red-300 text-sm leading-relaxed"
          >
            <strong>
              {isBn
                ? "মাস্টার এনক্রিপশন কী পরিবর্তিত হয়েছে — আবার একবার OpenAI কী সেভ করুন:"
                : "Master Key Mismatch Detected (CREDENTIAL_DECRYPT_FAILED):"}
            </strong>{" "}
            {isBn
              ? `আপনার সংরক্ষিত কী v${openAiProvider.activeCredential.version} এনক্রিপ্ট করার পর সার্ভারের INTEGRATIONS_MASTER_KEY পরিবর্তিত হয়েছে, তাই সার্ভার আগের কী ডিক্রিপ্ট করতে পারছে না। নিচে 'Replace / Rotate OpenAI API Key' ঘরে আপনার OpenAI API কী একবার পেস্ট করে 'Encrypt & Save Credential' চাপুন—সাথে সাথে নতুন মাস্টার কী দিয়ে v${
                  Number(openAiProvider.activeCredential.version) + 1
                } চালু হয়ে যাবে!`
              : `Saved key v${openAiProvider.activeCredential.version} was encrypted with an older INTEGRATIONS_MASTER_KEY that no longer matches this server's current INTEGRATIONS_MASTER_KEY. Paste your OpenAI API key once into 'Replace / Rotate OpenAI API Key' below and click 'Encrypt & Save Credential (Zero Redeploy)' — it will re-encrypt with the active master key and go live immediately!`}
          </div>
        )}

        {masterKeyStatus.configured &&
          openAiProvider?.activeCredential &&
          !decryptFailed &&
          !paidLive &&
          canActivatePaid && (
            <div
              role="status"
              data-testid="one-click-go-live-banner"
              className="mt-4 p-4 bg-amber-50 text-amber-950 border border-amber-300 text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div>
                <strong>
                  {isBn
                    ? "অ্যাক্টিভ কী সংরক্ষিত আছে, কিন্তু লাইভ এআই বন্ধ করা আছে:"
                    : "Active API key is stored, while Live AI inference is currently paused/disabled:"}
                </strong>{" "}
                {isBn
                  ? "গ্রাহক চ্যাটে আসল OpenAI এজেন্ট চালু করতে পাশের বাটনে ক্লিক করুন।"
                  : "Click once to enable both the OpenAI provider and live customer agent replies under your configured spend caps."}
              </div>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                data-testid="one-click-go-live-btn"
                onClick={handleOneClickGoLive}
                className="min-h-[40px] px-4 rounded-full bg-[#153a2c] text-[#d8fb77] text-xs font-extrabold uppercase tracking-[0.08em] shrink-0 cursor-pointer"
              >
                {busyAction === "go-live"
                  ? "Activating..."
                  : isBn
                    ? "লাইভ এআই চালু করুন"
                    : "Enable Live OpenAI Agent Now"}
              </button>
            </div>
          )}
      </section>

      {/* 2. 4-Card Budget vs. Credit Distinction Strip (Section 6) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div
          className="bg-white border border-[#dee5db] p-4 sm:p-5"
          data-testid="provider-balance-card"
        >
          <span className="block text-xs font-bold uppercase tracking-[0.11em] text-[#5c6860]">
            {isBn ? "প্রোভাইডার প্রিপেইড ব্যালেন্স" : "Provider Prepaid Balance"}
          </span>
          <p className="text-sm font-bold text-[#131d18] mt-3 leading-snug">
            {openAiProvider?.providerBalance?.display ||
              "Provider balance unavailable — view provider billing."}
          </p>
          {openAiProvider?.providerBalance?.billingUrl && (
            <a
              href={openAiProvider.providerBalance.billingUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2.5 inline-flex items-center gap-1 text-xs sm:text-[13px] font-bold text-[#153a2c] underline"
            >
              <span>OpenAI Billing Console</span>
              <ExternalLink size={12} />
            </a>
          )}
        </div>

        <div className="bg-white border border-[#dee5db] p-4 sm:p-5">
          <span className="block text-xs font-bold uppercase tracking-[0.11em] text-[#5c6860]">
            {isBn ? "অ্যাপের আনুমানিক খরচ (USD)" : "App Estimated Usage"}
          </span>
          <span className="block v5-serif text-[30px] sm:text-[34px] leading-none text-[#131d18] mt-2.5">
            {usdFmt.format(
              openAiProvider?.usage?.month?.estimatedCostUsd || 0
            )}
          </span>
          <span className="block text-xs sm:text-[13px] text-[#5e6a63] mt-2">
            Today:{" "}
            {usdFmt.format(openAiProvider?.usage?.today?.estimatedCostUsd || 0)}{" "}
            · {openAiProvider?.usage?.month?.totalTokens || 0} tokens (month)
          </span>
        </div>

        <div className="bg-white border border-[#dee5db] p-4 sm:p-5">
          <span className="block text-xs font-bold uppercase tracking-[0.11em] text-[#5c6860]">
            {isBn ? "দৈনিক ও মাসিক বাজেট সীমা" : "App Daily / Monthly Caps"}
          </span>
          <span className="block v5-serif text-[28px] sm:text-[32px] leading-none text-[#131d18] mt-2.5">
            ${Number(openAiProvider?.budgets?.dailyBudgetUsd ?? 1).toFixed(2)} / $
            {Number(openAiProvider?.budgets?.monthlyBudgetUsd ?? 5).toFixed(2)}
          </span>
          <span className="block text-xs sm:text-[13px] text-[#5e6a63] mt-2">
            {openAiProvider?.budgets?.safetyMarginPct ?? 15}% safety margin · Not
            a prepaid credit balance
          </span>
        </div>

        <div className="bg-white border border-[#dee5db] p-4 sm:p-5">
          <span className="block text-xs font-bold uppercase tracking-[0.11em] text-[#5c6860]">
            {isBn ? "রিকোয়েস্ট, ফলব্যাক ও এরর" : "Requests, Fallbacks & Errors"}
          </span>
          <span className="block v5-serif text-[30px] sm:text-[34px] leading-none text-[#131d18] mt-2.5">
            {openAiProvider?.usage?.month?.successfulRequests || 0}
          </span>
          <span className="block text-xs sm:text-[13px] text-[#5e6a63] mt-2">
            {openAiProvider?.usage?.month?.fallbackRequests || 0} safe fallbacks
            · {openAiProvider?.usage?.month?.failedRequests || 0} errors
          </span>
        </div>
      </div>

      {/* Explicit Financial Truth Notice */}
      <div className="bg-[#f9fbf8] border border-[#d6e0d5] px-4 py-3.5 text-sm text-[#324339] flex items-start gap-2.5">
        <AlertTriangle size={17} className="text-[#153a2c] shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong>Budget vs. Provider Billing Distinction:</strong> A{" "}
          <strong>$5.00 application budget cap</strong> limits UMMO&apos;s
          conservative request admission and is{" "}
          <strong>not a $5.00 prepaid credit balance</strong>. Actual settled
          charges depend on your OpenAI organization billing plan; conservative
          admission reserves worst-case tokens with a{" "}
          {openAiProvider?.budgets?.safetyMarginPct ?? 15}% safety margin and
          falls back to grounded store tools automatically.
        </p>
      </div>

      {/* 3. Main Two-Column OpenAI Vault & Routing Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.15fr_0.85fr] gap-4">
        {/* Left: OpenAI Encrypted Credential Manager */}
        <section className="bg-white border border-[#dee5db] p-5 sm:p-6 space-y-5 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#edf1eb] pb-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-extrabold uppercase tracking-[0.1em] px-2.5 py-0.5 rounded-full bg-[#e2ece3] text-[#153a2c]">
                  IMPLEMENTED ADAPTER
                </span>
                <span className="text-xs font-mono text-[#5e6a63]">
                  rev #{openAiProvider?.configRevision || 1}
                </span>
              </div>
              <h3 className="v5-serif text-[24px] sm:text-[27px] text-[#131d18] mt-1.5">
                OpenAI Platform API
              </h3>
              <p className="text-sm text-[#525e57] mt-0.5">
                {openAiProvider?.description}
              </p>
            </div>

            {canActivatePaid && (
              <button
                type="button"
                disabled={Boolean(busyAction)}
                data-testid="toggle-openai-provider-btn"
                onClick={() =>
                  handleToggleProviderEnabled(!openAiProvider?.enabled)
                }
                className={`min-h-[42px] px-4 rounded-full text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.08em] cursor-pointer transition-colors ${
                  openAiProvider?.enabled
                    ? "bg-[#153a2c] text-[#d8fb77]"
                    : "border border-[#cfd9cf] bg-[#f3f6f2] text-[#17211c] hover:border-[#153a2c]"
                }`}
              >
                {openAiProvider?.enabled
                  ? isBn
                    ? "প্রোভাইডার চালু (Enabled)"
                    : "Provider Enabled"
                  : isBn
                    ? "প্রোভাইডার বন্ধ (Disabled)"
                    : "Provider Disabled"}
              </button>
            )}
          </div>

          {/* Active & Staged Masked Credential Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div
              className="border border-[#dee5db] bg-[#f9fbf8] p-4 space-y-1.5"
              data-testid="active-credential-card"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-[0.1em] text-[#153a2c]">
                  Active Credential
                </span>
                {openAiProvider?.activeCredential ? (
                  <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-[#e1f1e6] text-[#14532d]">
                    v{openAiProvider.activeCredential.version} ·{" "}
                    {openAiProvider.activeCredential.validationStatus}
                  </span>
                ) : (
                  <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-gray-200 text-gray-700">
                    NONE
                  </span>
                )}
              </div>

              {openAiProvider?.activeCredential ? (
                <>
                  <p className="font-mono text-sm sm:text-[15px] font-bold text-[#131d18]">
                    {openAiProvider.activeCredential.maskedHint}
                  </p>
                  <p className="text-xs text-[#5e6a63]">
                    {openAiProvider.activeCredential.cipherAlg.toUpperCase()} ·{" "}
                    {openAiProvider.activeCredential.keyVersion} ·{" "}
                    {openAiProvider.activeCredential.fingerprint}
                  </p>
                  {canTestConn && (
                    <button
                      type="button"
                      disabled={Boolean(busyAction)}
                      data-testid="test-openai-connection-btn"
                      onClick={() =>
                        handleTestConnection(
                          openAiProvider.activeCredential.version,
                          false
                        )
                      }
                      className="mt-2 min-h-[38px] px-3.5 rounded-[7px] border border-[#153a2c] text-[#153a2c] hover:bg-[#153a2c] hover:text-white text-xs sm:text-[13px] font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <PlugZap size={14} />
                      <span>
                        {busyAction.startsWith("test-")
                          ? "Testing..."
                          : isBn
                            ? "কানেকশন টেস্ট করুন"
                            : "Test Connection"}
                      </span>
                    </button>
                  )}
                </>
              ) : (
                <p className="text-xs sm:text-[13px] text-[#5e6a63]">
                  No active API key configured. Storefront assistant runs in
                  free deterministic grounded mode.
                </p>
              )}
            </div>

            <div
              className="border border-[#dee5db] bg-[#f9fbf8] p-4 space-y-1.5"
              data-testid="staged-credential-card"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-extrabold uppercase tracking-[0.1em] text-[#525e57]">
                  Staged Replacement
                </span>
                {openAiProvider?.stagedCredential && (
                  <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900">
                    v{openAiProvider.stagedCredential.version} · STAGED
                  </span>
                )}
              </div>

              {openAiProvider?.stagedCredential ? (
                <>
                  <p className="font-mono text-sm sm:text-[15px] font-bold text-[#131d18]">
                    {openAiProvider.stagedCredential.maskedHint}
                  </p>
                  <p className="text-xs text-[#5e6a63]">
                    Status: {openAiProvider.stagedCredential.validationStatus}
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {canTestConn && (
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        data-testid="test-and-activate-staged-btn"
                        onClick={() =>
                          handleTestConnection(
                            openAiProvider.stagedCredential.version,
                            true
                          )
                        }
                        className="min-h-[36px] px-3.5 rounded-[7px] bg-[#153a2c] text-[#d8fb77] text-xs font-bold cursor-pointer"
                      >
                        Validate &amp; Activate
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-xs sm:text-[13px] text-[#5e6a63]">
                  No pending staged credential. You can stage a new key safely
                  without interrupting active traffic.
                </p>
              )}
            </div>
          </div>

          {lastTestBanner && (
            <div
              data-testid="connection-test-result"
              className={`p-3.5 border text-sm flex items-start gap-2.5 ${
                lastTestBanner.ok
                  ? "bg-[#eef7f0] border-[#b7dcc0] text-[#14452b]"
                  : "bg-red-50 border-red-200 text-red-900"
              }`}
            >
              {lastTestBanner.ok ? (
                <CheckCircle2 size={17} className="shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert size={17} className="shrink-0 mt-0.5" />
              )}
              <div>
                <p className="font-bold">
                  {lastTestBanner.ok
                    ? "Connection Verified"
                    : `Connection Failed (${lastTestBanner.errorCode || "ERROR"})`}
                </p>
                <p className="mt-0.5">{lastTestBanner.message}</p>
              </div>
            </div>
          )}

          {/* Save New / Replace API Key Form */}
          {canManageCreds ? (
            <form
              onSubmit={handleSaveOrReplaceKey}
              className="border-t border-[#edf1eb] pt-4 space-y-3 text-sm"
            >
              <h4 className="text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.1em] text-[#131d18]">
                {openAiProvider?.activeCredential
                  ? isBn
                    ? "বিদ্যমান API কী পরিবর্তন / রোটেট করুন (পুরানো কী কখনোই দেখানো হয় না)"
                    : "Replace / Rotate OpenAI API Key (Previous key is never exposed)"
                  : isBn
                    ? "নতুন OpenAI API কী সংরক্ষণ করুন"
                    : "Save Encrypted OpenAI API Key"}
              </h4>

              <div className="grid grid-cols-1 sm:grid-cols-[1fr_200px] gap-2.5">
                <div className="relative">
                  <input
                    type={showKeyInput ? "text" : "password"}
                    autoComplete="off"
                    spellCheck={false}
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder="sk-proj-••••••••••••••••••••••••"
                    aria-label="New OpenAI API Key"
                    data-testid="openai-api-key-input"
                    className="w-full min-h-[44px] border border-[#cfd9cf] bg-white pl-3 pr-10 font-mono text-sm text-[#131d18] focus:outline-none focus:border-[#153a2c]"
                  />
                  <button
                    type="button"
                    aria-label={
                      showKeyInput ? "Hide typed key" : "Show typed key"
                    }
                    onClick={() => setShowKeyInput((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#5e6a63] hover:text-[#131d18] p-1 cursor-pointer"
                  >
                    {showKeyInput ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>

                <input
                  type="text"
                  maxLength={80}
                  value={keyLabel}
                  onChange={(e) => setKeyLabel(e.target.value)}
                  placeholder={isBn ? "লেবেল (ঐচ্ছিক)" : "Key label (optional)"}
                  aria-label="Credential version label"
                  className="min-h-[44px] border border-[#cfd9cf] bg-white px-3 text-sm text-[#131d18] focus:outline-none focus:border-[#153a2c]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 items-center">
                <select
                  value={activationMode}
                  onChange={(e) => setActivationMode(e.target.value)}
                  aria-label="Credential activation mode"
                  data-testid="openai-activation-mode-select"
                  className="min-h-[44px] border border-[#cfd9cf] bg-white px-3 text-sm font-semibold text-[#131d18]"
                >
                  <option value="VALIDATE_AND_ACTIVATE">
                    Validate with OpenAI &amp; Activate Atomically (Safe Default)
                  </option>
                  <option value="STAGE_ONLY">
                    Encrypt &amp; Stage Only (Test manually before activating)
                  </option>
                  <option value="ACTIVATE_IMMEDIATELY">
                    Encrypt &amp; Activate Without Live Probe
                  </option>
                </select>

                <label className="flex items-center gap-2 text-sm text-[#4e5b53] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={revokePrevious}
                    onChange={(e) => setRevokePrevious(e.target.checked)}
                    className="w-4 h-4 accent-[#153a2c]"
                  />
                  <span>Revoke &amp; erase previous version on activation</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={busyAction === "save-key"}
                data-testid="save-openai-key-btn"
                className="min-h-[44px] px-5 rounded-full bg-[#153a2c] hover:bg-[#101e19] text-[#d8fb77] text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.09em] cursor-pointer transition-colors disabled:opacity-60"
              >
                {busyAction === "save-key"
                  ? "Encrypting & Saving..."
                  : isBn
                    ? "এনক্রিপ্ট ও সংরক্ষণ করুন (রিডিপ্লয় ছাড়াই)"
                    : "Encrypt & Save Credential (Zero Redeploy)"}
              </button>
            </form>
          ) : (
            <p className="text-sm text-[#5e6a63] italic">
              Only SUPER_OWNER (or staff explicitly granted
              integrations.credentials) can add or rotate API keys.
            </p>
          )}

          {/* Credential Version History & Rollback/Revocation */}
          {(openAiProvider?.versions || []).length > 0 && (
            <div className="border-t border-[#edf1eb] pt-4 space-y-2.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.1em] text-[#131d18]">
                  Versioned Vault History ({openAiProvider.versions.length})
                </h4>
                {isSuperOwner && (
                  <button
                    type="button"
                    onClick={handleExportEncryptedBackup}
                    disabled={Boolean(busyAction)}
                    className="inline-flex items-center gap-1 text-xs sm:text-[13px] font-bold text-[#153a2c] hover:underline cursor-pointer"
                  >
                    <Download size={13} />
                    <span>Encrypted Backup JSON</span>
                  </button>
                )}
              </div>

              <div className="space-y-2 max-h-56 overflow-y-auto">
                {openAiProvider.versions.map((ver) => (
                  <div
                    key={ver.credentialId}
                    className="border border-[#dee5db] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-[#fcfdfb]"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-[#131d18]">
                          v{ver.version} · {ver.maskedHint}
                        </span>
                        <span
                          className={`text-xs font-extrabold px-2 py-0.5 rounded-full ${
                            ver.status === "ACTIVE"
                              ? "bg-[#e1f1e6] text-[#14532d]"
                              : ver.status === "STAGED"
                                ? "bg-amber-100 text-amber-900"
                                : ver.status === "REVOKED"
                                  ? "bg-red-100 text-red-800"
                                  : "bg-gray-200 text-gray-800"
                          }`}
                        >
                          {ver.status}
                        </span>
                        {ver.label && (
                          <span className="text-xs text-[#5e6a63]">
                            ({ver.label})
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#5e6a63] mt-0.5">
                        Validation: {ver.validationStatus} · Key:{" "}
                        {ver.keyVersion || "erased"} · Created by{" "}
                        {ver.createdBy}
                      </p>
                    </div>

                    {canManageCreds && ver.status !== "REVOKED" && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {ver.status !== "ACTIVE" && (
                          <button
                            type="button"
                            disabled={Boolean(busyAction)}
                            data-testid={`activate-version-${ver.version}`}
                            onClick={() => handleActivateVersion(ver.version)}
                            className="min-h-[36px] px-3 rounded-[6px] border border-[#153a2c] text-[#153a2c] hover:bg-[#153a2c] hover:text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <RotateCcw size={12} />
                            <span>Activate</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          data-testid={`revoke-version-${ver.version}`}
                          onClick={() => handleRevokeVersion(ver.version)}
                          className="min-h-[36px] px-3 rounded-[6px] border border-red-300 text-red-700 hover:bg-red-600 hover:text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 size={12} />
                          <span>Revoke</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Right: Global Paid-AI Authorization, Model Selection, Fallback & Spend Caps */}
        <section className="bg-white border border-[#dee5db] p-5 sm:p-6 space-y-5 text-sm">
          <div>
            <span className="text-xs font-bold uppercase tracking-[0.11em] text-[#5c6860]">
              Routing, Models &amp; Spend Guardrails
            </span>
            <h3 className="v5-serif text-[24px] sm:text-[27px] text-[#131d18] mt-1">
              Runtime Governance.
            </h3>
          </div>

          {/* Global Paid AI & Fallback Toggles */}
          <div className="space-y-3 border-b border-[#edf1eb] pb-4">
            <div className="flex items-center justify-between gap-3 p-3.5 border border-[#dee5db] bg-[#f9fbf8]">
              <div>
                <p className="font-bold text-[#131d18]">
                  {isBn
                    ? "পেইড এক্সটার্নাল এআই অনুমোদন"
                    : "Authorize Paid External AI Inference"}
                </p>
                <p className="text-xs text-[#5e6a63] mt-0.5">
                  Disabled by default. Requires SUPER_OWNER authorization +
                  enabled provider + budget room.
                </p>
              </div>
              <button
                type="button"
                disabled={!canActivatePaid || Boolean(busyAction)}
                data-testid="toggle-paid-ai-global-btn"
                onClick={() =>
                  handleUpdateGlobalRouting({
                    paidAiEnabled: !routing.paidAiEnabled,
                    emergencyDisabled: false,
                  })
                }
                className={`min-h-[38px] px-4 rounded-full text-xs font-extrabold uppercase tracking-[0.08em] shrink-0 cursor-pointer ${
                  routing.paidAiEnabled && !routing.emergencyDisabled
                    ? "bg-[#153a2c] text-[#d8fb77]"
                    : "bg-gray-200 text-[#17211c]"
                }`}
              >
                {routing.paidAiEnabled && !routing.emergencyDisabled
                  ? "ENABLED"
                  : "DISABLED"}
              </button>
            </div>

            <div>
              <label
                htmlFor="default-ai-provider-select"
                className="block font-bold text-[#131d18] mb-1"
              >
                Default Active AI Provider
              </label>
              <select
                id="default-ai-provider-select"
                disabled={!canActivatePaid || Boolean(busyAction)}
                value={routing.defaultProviderId || "openai"}
                onChange={(e) =>
                  handleUpdateGlobalRouting({
                    defaultProviderId: e.target.value,
                  })
                }
                className="w-full min-h-[44px] border border-[#cfd9cf] bg-white px-3 text-sm font-semibold text-[#131d18]"
              >
                <option value="openai">OpenAI Platform API (Implemented)</option>
                <option value="gemini" disabled>
                  Google Gemini API (Planned — Not Yet Implemented)
                </option>
                <option value="anthropic" disabled>
                  Anthropic Claude API (Planned — Not Yet Implemented)
                </option>
              </select>
            </div>

            <div>
              <label
                htmlFor="ai-fallback-mode-select"
                className="block font-bold text-[#131d18] mb-1"
              >
                Safe Outage &amp; Budget-Cap Fallback Policy
              </label>
              <select
                id="ai-fallback-mode-select"
                disabled={!canActivatePaid || Boolean(busyAction)}
                value={routing.fallbackMode || "GROUNDED_CATALOG_AND_FAQ"}
                onChange={(e) =>
                  handleUpdateGlobalRouting({ fallbackMode: e.target.value })
                }
                className="w-full min-h-[44px] border border-[#cfd9cf] bg-white px-3 text-sm font-semibold text-[#131d18]"
              >
                <option value="GROUNDED_CATALOG_AND_FAQ">
                  Grounded Live Catalog &amp; Published FAQ Mode ($0.00 cost)
                </option>
                <option value="STRICT_TICKET_ESCALATION">
                  Grounded Answer + Prompt Human Support Ticket Escalation
                </option>
              </select>
            </div>
          </div>

          {/* Model & Daily/Monthly Spend Cap Form */}
          <form onSubmit={handleSaveModelAndBudgets} className="space-y-3">
            <div>
              <label
                htmlFor="openai-model-select"
                className="block font-bold text-[#131d18] mb-1"
              >
                OpenAI Model Selection
              </label>
              <select
                id="openai-model-select"
                data-testid="openai-model-select"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                disabled={!canActivatePaid}
                className="w-full min-h-[44px] border border-[#cfd9cf] bg-white px-3 text-sm font-semibold text-[#131d18]"
              >
                {(openAiProvider?.supportedModels || []).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label} (${m.inputUsdPer1M}/1M in · ${m.outputUsdPer1M}/1M
                    out)
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="daily-budget-usd"
                  className="block font-bold text-[#131d18] mb-1"
                >
                  Daily Spend Cap ($ USD)
                </label>
                <input
                  id="daily-budget-usd"
                  type="number"
                  step="0.01"
                  min="0"
                  max="10000"
                  data-testid="daily-budget-input"
                  disabled={!canManageBudgets}
                  value={dailyBudgetUsd}
                  onChange={(e) => setDailyBudgetUsd(e.target.value)}
                  className="w-full min-h-[44px] border border-[#cfd9cf] bg-white px-3 font-mono text-sm text-[#131d18]"
                />
              </div>

              <div>
                <label
                  htmlFor="monthly-budget-usd"
                  className="block font-bold text-[#131d18] mb-1"
                >
                  Monthly Spend Cap ($ USD)
                </label>
                <input
                  id="monthly-budget-usd"
                  type="number"
                  step="0.01"
                  min="0"
                  max="100000"
                  data-testid="monthly-budget-input"
                  disabled={!canManageBudgets}
                  value={monthlyBudgetUsd}
                  onChange={(e) => setMonthlyBudgetUsd(e.target.value)}
                  className="w-full min-h-[44px] border border-[#cfd9cf] bg-white px-3 font-mono text-sm text-[#131d18]"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="safety-margin-pct"
                  className="block font-bold text-[#131d18] mb-1"
                >
                  Safety Margin (0–50%)
                </label>
                <input
                  id="safety-margin-pct"
                  type="number"
                  min="0"
                  max="50"
                  disabled={!canManageBudgets}
                  value={safetyMarginPct}
                  onChange={(e) => setSafetyMarginPct(e.target.value)}
                  className="w-full min-h-[44px] border border-[#cfd9cf] bg-white px-3 font-mono text-sm text-[#131d18]"
                />
              </div>

              <div>
                <label
                  htmlFor="max-output-tokens"
                  className="block font-bold text-[#131d18] mb-1"
                >
                  Max Output Tokens
                </label>
                <input
                  id="max-output-tokens"
                  type="number"
                  min="80"
                  max="600"
                  disabled={!canActivatePaid}
                  value={maxOutputTokens}
                  onChange={(e) => setMaxOutputTokens(e.target.value)}
                  className="w-full min-h-[44px] border border-[#cfd9cf] bg-white px-3 font-mono text-sm text-[#131d18]"
                />
              </div>
            </div>

            {(canManageBudgets || canActivatePaid) && (
              <button
                type="submit"
                disabled={busyAction === "save-budgets"}
                data-testid="save-openai-budgets-btn"
                className="w-full min-h-[44px] rounded-full bg-[#d8fb77] hover:bg-[#c9ee62] text-[#11251c] text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.09em] cursor-pointer transition-colors"
              >
                {busyAction === "save-budgets"
                  ? "Saving Configuration..."
                  : isBn
                    ? "মডেল ও বাজেট সীমা সংরক্ষণ করুন"
                    : "Save Model & Spend Caps"}
              </button>
            )}
          </form>
        </section>
      </div>

      {/* 4. Extensible Future Integrations Hub Architecture (Section 7 — Honest Status, Zero Fake Connect Buttons) */}
      <section className="bg-white border border-[#dee5db] p-5 sm:p-6 space-y-4">
        <div>
          <span className="text-xs font-bold uppercase tracking-[0.11em] text-[#5c6860]">
            Extensible Multi-Category Vault Architecture
          </span>
          <h3 className="v5-serif text-[24px] sm:text-[26px] text-[#131d18] mt-0.5">
            Future Integrations Hub Roadmap.
          </h3>
          <p className="text-sm text-[#525e57] mt-0.5">
            Isolated encrypted credential slots reserved for future adapters.
            Unimplemented services cannot accept active keys or simulate fake
            connections.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-sm">
          {futureProviders.map((prov) => (
            <div
              key={prov.providerId}
              className="border border-[#dee5db] bg-[#fafbf9] p-4 flex flex-col justify-between gap-2.5"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold uppercase tracking-[0.08em] px-2.5 py-0.5 rounded-full bg-[#e8ede8] text-[#355346]">
                    {prov.statusLabel}
                  </span>
                  {prov.requiresSeparateFinancialApproval && (
                    <span className="text-xs font-bold text-[#ae3646]">
                      Dual-Control
                    </span>
                  )}
                </div>
                <p className="font-bold text-[#131d18] text-[15px] mt-2">
                  {prov.name}
                </p>
                <p className="text-xs sm:text-[13px] text-[#525e57] mt-1 leading-relaxed">
                  {prov.description}
                </p>
              </div>
              <span className="text-xs font-mono text-[#5e6a63]">
                Vault Namespace: provider:{prov.providerId} · Not Active
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* 5. Recent Provider Errors & Immutable Integration Activity Log */}
      <div className="grid grid-cols-1 lg:grid-cols-[1fr_1.35fr] gap-4 text-sm">
        <section className="bg-white border border-[#dee5db] p-5 sm:p-6 space-y-3">
          <h3 className="v5-serif text-[22px] text-[#131d18]">
            Recent Provider Errors &amp; Fallbacks
          </h3>
          {(openAiProvider?.recentErrors || []).length === 0 ? (
            <p className="text-[#5e6a63] py-4 leading-relaxed">
              Zero provider errors recorded. Failed requests automatically
              sanitize diagnostics and fall back to grounded catalog/FAQ tools.
            </p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {openAiProvider.recentErrors.map((err, idx) => (
                <div
                  key={`${err.occurredAt}-${idx}`}
                  className="border border-red-200 bg-red-50/50 p-3 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-bold text-red-900">
                      {err.code} (HTTP {err.httpStatus})
                    </span>
                    <span className="text-xs text-[#5e6a63]">
                      {String(err.occurredAt || "").slice(0, 19).replace("T", " ")}
                    </span>
                  </div>
                  <p className="text-[#131d18]">{err.message}</p>
                  {err.fallbackUsed && (
                    <span className="inline-block text-xs font-bold text-[#153a2c]">
                      ✓ Safe grounded fallback served to customer
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section
          className="bg-white border border-[#dee5db] p-5 sm:p-6 space-y-3"
          data-testid="integration-audit-log-panel"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="v5-serif text-[22px] text-[#131d18]">
              Immutable Integration Activity Log ({snapshot?.auditLogs?.length || 0})
            </h3>
            <Activity size={16} className="text-[#355346]" />
          </div>

          {(snapshot?.auditLogs || []).length === 0 ? (
            <p className="text-[#5e6a63] py-4">
              No credential or routing mutations recorded yet.
            </p>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {snapshot.auditLogs.map((log) => (
                <div
                  key={log.auditId}
                  className="border border-[#e5ece3] bg-[#fafbf9] p-3 space-y-1"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono text-xs sm:text-[13px] font-bold text-[#131d18]">
                      {log.action}
                      {log.credentialVersion ? ` (v${log.credentialVersion})` : ""}
                    </span>
                    <span
                      className={`text-xs font-extrabold px-2.5 py-0.5 rounded-full ${
                        log.outcome === "SUCCESS"
                          ? "bg-[#e1f1e6] text-[#14532d]"
                          : "bg-red-100 text-red-800"
                      }`}
                    >
                      {log.outcome}
                    </span>
                  </div>
                  <p className="text-[#324339]">{log.summary}</p>
                  <p className="text-xs text-[#5e6a63]">
                    Actor: {log.actorEmail} ({log.actorRole}) ·{" "}
                    {String(log.occurredAt || "").slice(0, 19).replace("T", " ")} UTC
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Fresh Identity Re-Verification Modal */}
      {showReauthModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Fresh administrator identity verification"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
        >
          <div className="bg-[#fffefa] border border-[#dee5db] max-w-md w-full p-6 space-y-4 shadow-2xl text-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase tracking-[0.1em] px-2.5 py-1 rounded-full bg-[#153a2c] text-[#d8fb77]">
                Step-Up Security Check
              </span>
              <button
                type="button"
                onClick={() => setShowReauthModal(false)}
                className="text-sm font-bold text-[#5e6a63] hover:text-[#131d18] cursor-pointer"
              >
                Close ✕
              </button>
            </div>

            <h3 className="v5-serif text-2xl text-[#131d18]">
              Confirm your identity.
            </h3>
            <p className="text-[#525e57] leading-relaxed">
              Modifying encrypted API credentials, spend caps, or paid AI
              activation requires a fresh authentication proof within the last
              15 minutes.
            </p>

            <button
              type="button"
              onClick={handleGoogleReauth}
              disabled={Boolean(busyAction)}
              className="w-full min-h-[44px] rounded-full bg-[#153a2c] hover:bg-[#101e19] text-[#d8fb77] text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.09em] cursor-pointer"
            >
              {busyAction === "reauth-google"
                ? "Verifying Google Token..."
                : "Re-Verify with Google Identity"}
            </button>

            {isSuperOwner && (
              <form
                onSubmit={handlePasswordReauth}
                className="pt-3 border-t border-[#e5ece3] space-y-2.5"
              >
                <label
                  htmlFor="reauth-owner-pass"
                  className="block font-bold text-[#131d18]"
                >
                  Or Transitional Owner Password
                </label>
                <input
                  id="reauth-owner-pass"
                  type="password"
                  value={reauthPassword}
                  onChange={(e) => setReauthPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full min-h-[44px] border border-[#cfd9cf] px-3 text-sm"
                />
                <button
                  type="submit"
                  disabled={Boolean(busyAction)}
                  className="w-full min-h-[44px] rounded-full border border-[#153a2c] text-[#153a2c] text-xs sm:text-[13px] font-extrabold uppercase tracking-[0.09em] hover:bg-[#f3f6f2] cursor-pointer"
                >
                  Verify Owner Password
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
