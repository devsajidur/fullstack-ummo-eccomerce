import React, { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { fetchAiAgentConfig, saveAiAgentConfig } from "../../../services/api";

const MODELS = ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4.1-nano", "gpt-4o"];
const PROFILE_HELP = {
  FAST: "Short FAQ-style questions (cheap and quick).",
  ADVANCED: "Shopping advice, comparisons and longer reasoning.",
  TRANSACTIONAL: "Orders, returns, cancellations and other actions that call business tools.",
};
const TRIGGER_LABELS = {
  compareViews: "Customer compares several products",
  soldOutView: "Customer views a sold-out variant",
  savedCart: "Returning customer with a saved bag",
  revisitProduct: "Customer revisits the same product",
  sizeHesitation: "Customer hesitates on size",
};

const inputCls =
  "w-full border border-[#cfd9cf] bg-white px-3 py-2 text-sm text-[#131d18] disabled:bg-[#f3f6f2] disabled:text-[#6b776f] focus:outline-none focus:border-[#153a2c]";

function Field({ label, hint, children }) {
  return (
    <label className="block text-sm">
      <span className="font-semibold text-[#17211c]">{label}</span>
      {children}
      {hint && <span className="block text-xs text-[#6b776f] mt-0.5">{hint}</span>}
    </label>
  );
}

function Toggle({ checked, onChange, disabled, label, hint, testId }) {
  return (
    <label className="flex items-start gap-3 text-sm cursor-pointer">
      <input
        type="checkbox"
        checked={Boolean(checked)}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        data-testid={testId}
        className="mt-1 w-4 h-4"
      />
      <span>
        <span className="font-semibold text-[#17211c]">{label}</span>
        {hint && <span className="block text-xs text-[#6b776f]">{hint}</span>}
      </span>
    </label>
  );
}

function Section({ title, children }) {
  return (
    <section className="border border-[#dee5db] bg-white p-4 space-y-3">
      <h4 className="text-sm font-bold uppercase tracking-wide text-[#153a2c]">{title}</h4>
      {children}
    </section>
  );
}

export default function AgentConfigPanel({ canEdit }) {
  const [cfg, setCfg] = useState(null);
  const [tools, setTools] = useState([]);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetchAiAgentConfig();
      setCfg(res.config);
      setTools(res.tools || []);
      setDirty(false);
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not load agent configuration.");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const set = (path, value) => {
    setCfg((prev) => {
      const next = JSON.parse(JSON.stringify(prev));
      let ref = next;
      for (let i = 0; i < path.length - 1; i += 1) ref = ref[path[i]];
      ref[path[path.length - 1]] = value;
      return next;
    });
    setDirty(true);
  };

  const toggleTool = (name, enabled) => {
    const disabled = new Set(cfg.tools.disabled || []);
    if (enabled) disabled.delete(name);
    else disabled.add(name);
    set(["tools", "disabled"], [...disabled]);
    setTools((prev) => prev.map((t) => (t.name === name ? { ...t, enabled } : t)));
  };

  const save = async () => {
    setSaving(true);
    try {
      const res = await saveAiAgentConfig(cfg, cfg.configRevision);
      setCfg(res.config);
      setDirty(false);
      toast.success(`Agent configuration saved (revision ${res.config.configRevision}).`);
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not save configuration.");
      if (err?.status === 409) load();
    } finally {
      setSaving(false);
    }
  };

  if (!cfg) return <p className="text-sm text-[#525e57]">Loading configuration…</p>;
  const ro = !canEdit;

  return (
    <div className="space-y-4" data-testid="agent-config-panel">
      {ro && (
        <p className="text-sm bg-[#f3f6f2] border border-[#d6dfd6] px-3 py-2">
          Read-only. Only the SUPER_OWNER can change the agent configuration.
        </p>
      )}

      <Section title="Emergency control">
        <Toggle
          checked={cfg.safety.pauseAllAiReplies}
          disabled={ro}
          onChange={(v) => set(["safety", "pauseAllAiReplies"], v)}
          label="Pause ALL AI replies (kill switch)"
          hint="Customers see a limited automated lookup and can still reach a human. Takes effect on the next message."
          testId="cfg-pause-all"
        />
        <Field label="Reason (internal)">
          <input className={inputCls} disabled={ro} value={cfg.safety.pauseReason} onChange={(e) => set(["safety", "pauseReason"], e.target.value)} maxLength={200} />
        </Field>
      </Section>

      <Section title="Persona & tone">
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Assistant name">
            <input className={inputCls} disabled={ro} value={cfg.persona.assistantName} onChange={(e) => set(["persona", "assistantName"], e.target.value)} maxLength={40} />
          </Field>
          <Field label="Tone">
            <input className={inputCls} disabled={ro} value={cfg.persona.tone} onChange={(e) => set(["persona", "tone"], e.target.value)} maxLength={120} />
          </Field>
          <Field label="Default max sentences" hint="1–6. Longer only when the customer asks.">
            <input type="number" min={1} max={6} className={inputCls} disabled={ro} value={cfg.persona.maxSentencesDefault} onChange={(e) => set(["persona", "maxSentencesDefault"], Number(e.target.value))} />
          </Field>
          <Field label="AI disclosure line">
            <input className={inputCls} disabled={ro} value={cfg.persona.disclosureLine} onChange={(e) => set(["persona", "disclosureLine"], e.target.value)} maxLength={200} />
          </Field>
        </div>
        <Field label="Extra brand guidelines" hint="Style guidance only. It cannot override safety rules, prices, or policies.">
          <textarea rows={3} className={inputCls} disabled={ro} value={cfg.persona.customGuidelines} onChange={(e) => set(["persona", "customGuidelines"], e.target.value)} maxLength={1500} />
        </Field>
      </Section>

      <Section title="Model routing">
        <p className="text-[13px] text-[#525e57]">
          "Provider default" uses the model chosen in AI Providers &amp; API Keys. Only models supported by the implemented adapter can be selected.
        </p>
        <div className="grid md:grid-cols-3 gap-3">
          {Object.keys(cfg.modelProfiles).map((name) => (
            <div key={name} className="border border-[#eef2ec] p-3 space-y-2">
              <p className="font-bold text-sm">{name}</p>
              <p className="text-xs text-[#6b776f]">{PROFILE_HELP[name]}</p>
              <select
                className={inputCls}
                disabled={ro}
                value={cfg.modelProfiles[name].model || ""}
                onChange={(e) => set(["modelProfiles", name, "model"], e.target.value || null)}
                aria-label={`${name} model`}
              >
                <option value="">Provider default</option>
                {MODELS.map((m) => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
              <Field label="Max output tokens">
                <input type="number" min={80} max={600} className={inputCls} disabled={ro} value={cfg.modelProfiles[name].maxOutputTokens} onChange={(e) => set(["modelProfiles", name, "maxOutputTokens"], Number(e.target.value))} />
              </Field>
            </div>
          ))}
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Use FAST model when message is ≤ N characters">
            <input type="number" min={0} max={200} className={inputCls} disabled={ro} value={cfg.routing.fastMaxChars} onChange={(e) => set(["routing", "fastMaxChars"], Number(e.target.value))} />
          </Field>
          <Field label="Max tool steps per reply" hint="1–8 (bounds cost and loops).">
            <input type="number" min={1} max={8} className={inputCls} disabled={ro} value={cfg.routing.maxToolSteps} onChange={(e) => set(["routing", "maxToolSteps"], Number(e.target.value))} />
          </Field>
        </div>
      </Section>

      <Section title="Proactive on-site help">
        <Toggle checked={cfg.proactive.enabled} disabled={ro} onChange={(v) => set(["proactive", "enabled"], v)} label="Allow gentle proactive suggestions" hint="Never shown on checkout (always enforced). Customers can dismiss or mute them." />
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Max per session">
            <input type="number" min={0} max={5} className={inputCls} disabled={ro} value={cfg.proactive.maxPerSession} onChange={(e) => set(["proactive", "maxPerSession"], Number(e.target.value))} />
          </Field>
          <Field label="Cool-down (minutes)">
            <input type="number" min={5} max={1440} className={inputCls} disabled={ro} value={cfg.proactive.cooldownMinutes} onChange={(e) => set(["proactive", "cooldownMinutes"], Number(e.target.value))} />
          </Field>
        </div>
        <div className="grid sm:grid-cols-2 gap-2">
          {Object.entries(TRIGGER_LABELS).map(([k, label]) => (
            <Toggle key={k} checked={cfg.proactive.triggers[k]} disabled={ro} onChange={(v) => set(["proactive", "triggers", k], v)} label={label} />
          ))}
        </div>
      </Section>

      <Section title="Follow-ups (consent-based)">
        <Toggle checked={cfg.followUps.enabled} disabled={ro} onChange={(v) => set(["followUps", "enabled"], v)} label="Enable automated follow-ups" hint="OFF by default. Only for customers who consented; opt-out and frequency caps always apply. Delivered in-app only (no external channel is connected)." testId="cfg-followups-enabled" />
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Max marketing follow-ups per 7 days">
            <input type="number" min={0} max={3} className={inputCls} disabled={ro} value={cfg.followUps.maxMarketingPer7Days} onChange={(e) => set(["followUps", "maxMarketingPer7Days"], Number(e.target.value))} />
          </Field>
          <Field label="Cart reminder delay (minutes)">
            <input type="number" min={15} max={2880} className={inputCls} disabled={ro} value={cfg.followUps.cartReminderDelayMinutes} onChange={(e) => set(["followUps", "cartReminderDelayMinutes"], Number(e.target.value))} />
          </Field>
        </div>
      </Section>

      <Section title="Memory & privacy">
        <Toggle checked={cfg.memory.preferenceMemoryEnabled} disabled={ro} onChange={(v) => set(["memory", "preferenceMemoryEnabled"], v)} label="Allow remembering preferences (with customer consent)" />
        <Field label="Conversation retention (days)" hint="7–730. Customers can also export or delete their data.">
          <input type="number" min={7} max={730} className={inputCls} disabled={ro} value={cfg.memory.retentionDays} onChange={(e) => set(["memory", "retentionDays"], Number(e.target.value))} />
        </Field>
      </Section>

      <Section title="Tools the agent may use">
        <p className="text-[13px] text-[#525e57]">
          Always enforced regardless of settings: returns, cancellations and restock requests need customer confirmation; refunds are explained but never executed by the AI; the AI cannot invent discounts.
        </p>
        <div className="grid md:grid-cols-2 gap-2">
          {tools.map((t) => (
            <Toggle
              key={t.name}
              checked={t.enabled}
              disabled={ro}
              onChange={(v) => toggleTool(t.name, v)}
              label={`${t.name} · ${t.risk}${t.auth ? " · sign-in required" : ""}`}
              hint={t.description}
            />
          ))}
        </div>
      </Section>

      {canEdit && (
        <div className="sticky bottom-3 flex items-center gap-3 bg-white border border-[#cfd9cf] p-3">
          <button
            type="button"
            onClick={save}
            disabled={!dirty || saving}
            data-testid="cfg-save-btn"
            className="bg-[#153a2c] text-[#d8fb77] font-bold px-5 py-2.5 text-sm disabled:opacity-50 cursor-pointer"
          >
            {saving ? "Saving…" : "Save configuration"}
          </button>
          {dirty && <span className="text-sm text-amber-800">Unsaved changes</span>}
          <span className="ml-auto text-xs text-[#6b776f]">
            Revision {cfg.configRevision}
            {cfg.updatedBy ? ` · by ${cfg.updatedBy}` : ""}
          </span>
        </div>
      )}
    </div>
  );
}
