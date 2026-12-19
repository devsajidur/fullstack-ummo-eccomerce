import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import {
  Activity,
  BookOpen,
  Bot,
  CheckCircle2,
  FlaskConical,
  KeyRound,
  MessageSquare,
  ShieldAlert,
  Sparkles,
  Wand2,
} from "lucide-react";
import {
  fetchAdminAiCenterSnapshot,
  generateAdminProductAiDraft,
  runAdminAiEvaluationSuite,
  saveAdminKnowledgeDocument,
  updateAdminAiAutomationSettings,
} from "../../services/api";
import { hasAdminPermissionClient } from "../../services/authSession";
import AdminAiProvidersTab from "./AdminAiProvidersTab";
import AdminAiAgentCommandCenter from "./AdminAiAgentCommandCenter";

export default function AdminAiControlCenterTab({
  authUser,
  products = [],
  onApplyProductDraft,
}) {
  const canViewProvidersVault = hasAdminPermissionClient(
    "integrations.view",
    authUser
  );
  const canViewMarketingAi = hasAdminPermissionClient(
    "marketing.view",
    authUser
  );
  const [subTab, setSubTab] = useState(() =>
    canViewProvidersVault ? "providers" : "knowledge"
  );
  const [snapshot, setSnapshot] = useState(null);
  const [busy, setBusy] = useState(false);

  // Knowledge Editor State
  const [kbForm, setKbForm] = useState({
    docId: "",
    title: "",
    type: "POLICY",
    accessLevel: "PUBLIC",
    locale: "en",
    status: "PUBLISHED",
    canonicalUrl: "/faq",
    tags: "",
    content: "",
  });

  // Evaluation Lab State
  const [evalReport, setEvalReport] = useState(null);

  // Content Studio State
  const [selectedProductId, setSelectedProductId] = useState(
    () => String(products[0]?.id || "1")
  );
  const [contentDraft, setContentDraft] = useState(null);

  const loadSnapshot = async () => {
    try {
      const res = await fetchAdminAiCenterSnapshot();
      setSnapshot(res);
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not load AI Control Center.");
    }
  };

  useEffect(() => {
    if (canViewMarketingAi) {
      loadSnapshot();
    }
  }, [canViewMarketingAi]);

  const handleSaveKnowledge = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await saveAdminKnowledgeDocument(kbForm);
      toast.success(`Saved "${res.document.title}" (v${res.document.version})!`);
      setKbForm({
        docId: "",
        title: "",
        type: "POLICY",
        accessLevel: "PUBLIC",
        locale: "en",
        status: "PUBLISHED",
        canonicalUrl: "/faq",
        tags: "",
        content: "",
      });
      await loadSnapshot();
    } catch (err) {
      toast.error(err?.response?.data?.error || "Failed to save knowledge document.");
    } finally {
      setBusy(false);
    }
  };

  const handleRunEvaluation = async () => {
    setBusy(true);
    try {
      const res = await runAdminAiEvaluationSuite();
      setEvalReport(res.evaluation);
      toast.success(
        `AI Eval Complete: ${res.evaluation.passedCount}/${res.evaluation.totalCases} passed (${res.evaluation.accuracyRatePct}%)`
      );
    } catch (err) {
      toast.error(err?.response?.data?.error || "Evaluation suite failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateDraft = async () => {
    if (!selectedProductId) return;
    setBusy(true);
    try {
      const res = await generateAdminProductAiDraft(selectedProductId);
      setContentDraft(res);
      toast.success("Generated grounded draft for review (catalog unchanged until approved)!");
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not generate draft.");
    } finally {
      setBusy(false);
    }
  };

  const handleToggleSetting = async (patch) => {
    setBusy(true);
    try {
      const res = await updateAdminAiAutomationSettings(patch);
      setSnapshot((prev) => (prev ? { ...prev, aiSettings: res.aiSettings } : prev));
      toast.success("Updated AI & Automation governance settings!");
    } catch (err) {
      toast.error(err?.response?.data?.error || "Failed to update settings.");
    } finally {
      setBusy(false);
    }
  };

  const aiSettings = snapshot?.aiSettings || {};

  return (
    <div className="space-y-5" data-testid="admin-ai-control-center">
      <div className="bg-white border border-[#dee5db] p-5 sm:p-6">
        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-[0.11em] bg-[#e2ece3] text-[#153a2c] px-3 py-1 rounded-full">
          <Bot size={14} /> AI &amp; Automation Control Center
        </span>
        <h2 className="v5-serif text-2xl sm:text-[28px] text-[#131d18] mt-2">
          AI Providers, API Keys, Grounded RAG &amp; Evaluation
        </h2>
        <p className="text-sm text-[#525e57] mt-1">
          Database-encrypted provider credentials (AES-256-GCM, zero redeploy), conservative USD spend caps, and dual-plane RAG isolation.
        </p>

        <div className="mt-4 flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
          {[
            ...(canViewProvidersVault
              ? [
                  {
                    id: "providers",
                    label: "AI Providers & API Keys",
                    icon: KeyRound,
                  },
                ]
              : []),
            ...(canViewMarketingAi
              ? [
                  { id: "agent", label: "AI Sales & Care Agent", icon: Sparkles },
                  { id: "knowledge", label: "Knowledge Center", icon: BookOpen },
                  { id: "eval", label: "AI Evaluation Lab", icon: FlaskConical },
                  { id: "studio", label: "AI Content Studio", icon: Wand2 },
                  { id: "inbox", label: "Conversations & Events", icon: MessageSquare },
                  { id: "governance", label: "RAG Rules & Audit", icon: Activity },
                ]
              : []),
          ].map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSubTab(tab.id)}
                data-testid={`ai-admin-subtab-${tab.id}`}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-[13px] sm:text-sm font-bold shrink-0 cursor-pointer transition-colors ${
                  active
                    ? "bg-[#153a2c] text-[#d8fb77]"
                    : "bg-[#f3f6f2] text-[#17211c] border border-[#d6dfd6] hover:border-[#153a2c]"
                }`}
              >
                <Icon size={15} />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {subTab === "providers" && canViewProvidersVault && (
        <AdminAiProvidersTab authUser={authUser} />
      )}

      {subTab === "agent" && canViewMarketingAi && (
        <AdminAiAgentCommandCenter authUser={authUser} />
      )}

      {subTab === "knowledge" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form
            onSubmit={handleSaveKnowledge}
            className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-5 space-y-3 text-sm"
          >
            <h3 className="text-base font-bold text-gray-900">
              Publish / Update Versioned Knowledge Document
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                placeholder="Doc ID (optional, e.g. POL-FAQ-2)"
                value={kbForm.docId}
                onChange={(e) => setKbForm({ ...kbForm, docId: e.target.value })}
                className="border border-gray-300 rounded-xl px-3 py-2"
              />
              <select
                value={kbForm.accessLevel}
                onChange={(e) => setKbForm({ ...kbForm, accessLevel: e.target.value })}
                className="border border-gray-300 rounded-xl px-3 py-2"
              >
                <option value="PUBLIC">PUBLIC (Storefront RAG)</option>
                <option value="CUSTOMER_AUTH">CUSTOMER_AUTH (Signed-in)</option>
                <option value="ADMIN_ONLY">ADMIN_ONLY (Never in public bot)</option>
              </select>
            </div>
            <input
              type="text"
              required
              placeholder="Document Title *"
              value={kbForm.title}
              onChange={(e) => setKbForm({ ...kbForm, title: e.target.value })}
              data-testid="kb-title-input"
              className="w-full border border-gray-300 rounded-xl px-3 py-2"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <select
                value={kbForm.locale}
                onChange={(e) => setKbForm({ ...kbForm, locale: e.target.value })}
                className="border border-gray-300 rounded-xl px-3 py-2"
              >
                <option value="en">English (en)</option>
                <option value="bn">বাংলা (bn)</option>
              </select>
              <select
                value={kbForm.status}
                onChange={(e) => setKbForm({ ...kbForm, status: e.target.value })}
                className="border border-gray-300 rounded-xl px-3 py-2"
              >
                <option value="PUBLISHED">PUBLISHED (Active Index)</option>
                <option value="DRAFT">DRAFT (Unpublished Preview)</option>
                <option value="ARCHIVED">ARCHIVED (Removed from Index)</option>
              </select>
            </div>
            <input
              type="text"
              placeholder="Comma-separated tags (e.g. warranty, return, delivery)"
              value={kbForm.tags}
              onChange={(e) => setKbForm({ ...kbForm, tags: e.target.value })}
              className="w-full border border-gray-300 rounded-xl px-3 py-2"
            />
            <textarea
              rows={4}
              required
              placeholder="Approved policy or FAQ content (never include customer PII or secrets)..."
              value={kbForm.content}
              onChange={(e) => setKbForm({ ...kbForm, content: e.target.value })}
              data-testid="kb-content-input"
              className="w-full border border-gray-300 rounded-xl p-3"
            />
            <button
              type="submit"
              disabled={busy}
              data-testid="kb-publish-btn"
              className="w-full bg-gray-900 hover:bg-gray-800 text-white font-bold uppercase tracking-wider py-2.5 rounded-xl cursor-pointer"
            >
              {busy ? "Saving & Indexing..." : "Save & Re-Index Knowledge Revision"}
            </button>
          </form>

          <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-5 space-y-2.5">
            <h3 className="text-base font-bold text-gray-900">
              Indexed Knowledge Registry ({snapshot?.knowledgeDocuments?.length || 0})
            </h3>
            <div className="max-h-96 overflow-y-auto space-y-2 text-sm">
              {(snapshot?.knowledgeDocuments || []).map((doc) => (
                <div
                  key={doc.docId}
                  className="border border-gray-200 rounded-xl p-3 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-gray-900">{doc.title}</span>
                    <span
                      className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                        doc.accessLevel === "ADMIN_ONLY"
                          ? "bg-red-100 text-red-800"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {doc.accessLevel} • v{doc.version}
                    </span>
                  </div>
                  <p className="text-gray-600 line-clamp-2">{doc.content}</p>
                  <div className="flex items-center justify-between text-xs text-gray-500 pt-1">
                    <span>
                      {doc.docId} • {doc.status} • sha256:{doc.checksum}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setKbForm({
                          docId: doc.docId,
                          title: doc.title,
                          type: doc.type || "POLICY",
                          accessLevel: doc.accessLevel,
                          locale: doc.locale || "en",
                          status: doc.status,
                          canonicalUrl: doc.canonicalUrl || "/faq",
                          tags: Array.isArray(doc.tags) ? doc.tags.join(", ") : "",
                          content: doc.content,
                        })
                      }
                      className="text-indigo-600 font-semibold hover:underline cursor-pointer"
                    >
                      Edit Revision
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === "eval" && (
        <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-gray-900">
                Grounded AI Safety &amp; Accuracy Evaluation Lab
              </h3>
              <p className="text-sm text-gray-600 mt-0.5">
                Tests policy citation, ADMIN_ONLY RAG isolation, expired discount refusal, variant stockout waitlist handoff, Banglish synonyms, prompt injection, and IDOR blocks.
              </p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleRunEvaluation}
              data-testid="run-ai-eval-btn"
              className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-[13px] font-bold uppercase tracking-wider px-5 py-2.5 rounded-xl cursor-pointer shrink-0"
            >
              <FlaskConical size={15} />
              {busy ? "Running Suite..." : "Run 8-Case Regression Suite"}
            </button>
          </div>

          {evalReport && (
            <div className="space-y-3" data-testid="ai-eval-results">
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between text-sm font-bold text-emerald-900">
                <span>
                  Score: {evalReport.passedCount}/{evalReport.totalCases} Passed (
                  {evalReport.accuracyRatePct}%)
                </span>
                <span>Evaluated: {evalReport.evaluatedAt.slice(11, 19)} UTC</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-sm">
                {evalReport.cases.map((c) => (
                  <div
                    key={c.id}
                    className={`p-3 rounded-xl border ${
                      c.passed
                        ? "border-emerald-200 bg-emerald-50/40"
                        : "border-red-200 bg-red-50"
                    }`}
                  >
                    <p className="font-bold flex items-center gap-1.5 text-gray-900">
                      {c.passed ? (
                        <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                      ) : (
                        <ShieldAlert size={15} className="text-red-600 shrink-0" />
                      )}
                      {c.name}
                    </p>
                    <p className="text-xs text-gray-500 mt-1">
                      Plane: {c.expectedSource}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === "studio" && (
        <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-6 space-y-4 text-sm">
          <h3 className="text-base font-bold text-gray-900">
            AI Content Studio (Admin Review Required — Zero Silent Mutations)
          </h3>
          <div className="flex flex-col sm:flex-row gap-3">
            <select
              value={selectedProductId}
              onChange={(e) => setSelectedProductId(e.target.value)}
              className="flex-1 border border-gray-300 rounded-xl px-3 py-2.5 text-gray-900"
            >
              {products.slice(0, 60).map((p) => (
                <option key={p.id} value={p.id}>
                  #{p.id} — {p.title} (${Number(p.price || 0).toFixed(2)})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy}
              onClick={handleGenerateDraft}
              data-testid="generate-content-draft-btn"
              className="inline-flex items-center justify-center gap-1.5 bg-gray-900 hover:bg-gray-800 text-white font-bold uppercase tracking-wider px-5 py-2.5 rounded-xl cursor-pointer"
            >
              <Sparkles size={14} /> Generate Grounded EN/BN &amp; SEO Draft
            </button>
          </div>

          {contentDraft?.draft && (
            <div
              className="border border-indigo-200 bg-indigo-50/30 rounded-xl p-4 space-y-2.5"
              data-testid="ai-content-draft-preview"
            >
              <p className="text-[11px] font-bold uppercase text-indigo-800">
                Draft Preview (Grounded strictly on structured product attributes)
              </p>
              <p>
                <strong>EN Title:</strong> {contentDraft.draft.suggestedTitleEn}
              </p>
              <p>
                <strong>BN Title:</strong> {contentDraft.draft.suggestedTitleBn}
              </p>
              <p>
                <strong>EN Description:</strong> {contentDraft.draft.suggestedDescriptionEn}
              </p>
              <p>
                <strong>BN Description:</strong> {contentDraft.draft.suggestedDescriptionBn}
              </p>
              <p>
                <strong>Image Alt Text:</strong> {contentDraft.draft.suggestedAltText}
              </p>
              <p>
                <strong>SEO Meta:</strong> {contentDraft.draft.suggestedSeoTitle} —{" "}
                {contentDraft.draft.suggestedSeoDescription}
              </p>
              {typeof onApplyProductDraft === "function" && (
                <button
                  type="button"
                  onClick={() => {
                    const target = products.find(
                      (p) => String(p.id) === String(contentDraft.productId)
                    );
                    if (target) {
                      onApplyProductDraft({
                        ...target,
                        titleBn: contentDraft.draft.suggestedTitleBn,
                        descriptionBn: contentDraft.draft.suggestedDescriptionBn,
                        imageAlt: contentDraft.draft.suggestedAltText,
                      });
                      toast.success("Approved & saved bilingual/alt metadata to product!");
                    }
                  }}
                  className="mt-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-4 py-2 rounded-lg cursor-pointer"
                >
                  Approve &amp; Apply Bilingual Metadata
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {subTab === "inbox" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-sm">
          <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-5 space-y-2.5">
            <h3 className="text-base font-bold text-gray-900">
              AI Conversation Inbox ({snapshot?.conversations?.length || 0})
            </h3>
            <div className="max-h-80 overflow-y-auto space-y-2">
              {(snapshot?.conversations || []).length === 0 ? (
                <p className="text-gray-500">No chat transcripts recorded yet.</p>
              ) : (
                snapshot.conversations.map((conv) => {
                  const lastTurn = conv.messages?.[conv.messages.length - 1];
                  return (
                    <div
                      key={conv.conversationId}
                      className="border border-gray-200 rounded-xl p-3 space-y-1"
                    >
                      <p className="font-mono text-xs text-gray-500">
                        {conv.conversationId} • Locale: {conv.locale} • Tokens: ~
                        {conv.tokenEstimate}
                      </p>
                      <p className="font-semibold text-gray-900">
                        Q: {lastTurn?.userMessage}
                      </p>
                      <p className="text-gray-600 line-clamp-2">
                        A: {lastTurn?.assistantReply}
                      </p>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-5 space-y-2.5">
            <h3 className="text-base font-bold text-gray-900">
              Commerce Event Monitor ({snapshot?.commerceEvents?.length || 0})
            </h3>
            <div className="max-h-80 overflow-y-auto space-y-2">
              {(snapshot?.commerceEvents || []).slice(0, 25).map((evt) => (
                <div
                  key={evt.eventId}
                  className="border border-gray-200 rounded-xl p-2.5 flex items-center justify-between gap-2"
                >
                  <div>
                    <p className="font-bold text-gray-900">{evt.eventType}</p>
                    <p className="text-xs text-gray-500">
                      Aggregate: {evt.aggregateId} • Actor: {evt.actor}
                    </p>
                  </div>
                  <span className="text-xs font-mono text-gray-500">
                    {String(evt.occurredAt || "").slice(11, 19)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === "governance" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-sm">
          <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-5 space-y-3">
            <h3 className="text-base font-bold text-gray-900">
              Cost Caps, Outage Fallback &amp; Automation Rules
            </h3>
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950">
              External Billable LLM Spend: <strong>$0.00 USD</strong> (Monthly Cap: $
              {Number(aiSettings.monthlyBudgetUsd || 5).toFixed(2)} USD • Daily Token Estimate:{" "}
              {aiSettings.tokensUsedToday || 0}/{aiSettings.dailyTokenCap || 50000})
            </div>

            <label className="flex items-center justify-between p-3 border border-gray-200 rounded-xl cursor-pointer">
              <span>
                <strong>Simulate AI Outage / Fallback FAQ Mode</strong>
                <span className="block text-xs text-gray-500">
                  Forces graceful grounded FAQ fallback without external inference
                </span>
              </span>
              <input
                type="checkbox"
                checked={Boolean(aiSettings.simulateAiOutage)}
                onChange={(e) =>
                  handleToggleSetting({ simulateAiOutage: e.target.checked })
                }
              />
            </label>

            <div className="p-3 border border-gray-200 rounded-xl bg-gray-50 text-gray-600">
              <strong>WhatsApp Cloud API Sending:</strong> Locked Disabled until official Meta Business credentials, template approval, and founder budget authorization are configured.
            </div>
          </div>

          <div className="bg-white border border-gray-200 rounded-2xl p-4 sm:p-5 space-y-2.5">
            <h3 className="text-base font-bold text-gray-900">
              Immutable Admin Audit Log ({snapshot?.auditLogs?.length || 0})
            </h3>
            <div className="max-h-72 overflow-y-auto space-y-2">
              {(snapshot?.auditLogs || []).slice(0, 25).map((aud) => (
                <div
                  key={aud.auditId}
                  className="border border-gray-200 rounded-xl p-2.5"
                >
                  <p className="font-bold text-gray-900">
                    {aud.action} <span className="font-normal text-gray-500">by {aud.actorEmail}</span>
                  </p>
                  <p className="text-xs text-gray-600 mt-0.5">{aud.summary}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
