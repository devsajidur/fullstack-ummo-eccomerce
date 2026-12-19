import React, { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { useStore } from "react-redux";
import { syncAiConversation } from "../../services/api";
import { useLocalization } from "../../i18n/LocalizationContext";
import { buildAiClientContext } from "./aiClientActions";

/**
 * Gentle, rule-based on-site nudge. Honest by design:
 *  - it is NOT an AI message (static template, no claims about stock/prices/discounts);
 *  - the owner's Admin config decides if it may run, which triggers are on, per-session cap and cool-down;
 *  - never on checkout, never when the customer muted it, dismissed state persists.
 */
const STATE_KEY = "ummo_ai_nudge_v1";
const VIEWS_KEY = "ummo_ai_views_v1";
const MUTE_KEY = "ummo_ai_nudge_mute_until";
const DWELL_MS = 20000;

const COPY = {
  en: {
    revisitProduct: "Still deciding on this one? I can compare it with similar options or check sizes for you.",
    compareViews: "Looking at a few options? I can compare them side by side.",
    savedCart: "Your bag is saved. Want help with sizing, delivery or a coupon before you check out?",
    open: "Chat with assistant",
    later: "Not now",
    mute: "Don't show suggestions",
    label: "Suggestion",
  },
  bn: {
    revisitProduct: "এটা নিয়ে এখনো ভাবছেন? আমি একই ধরনের অপশনের সাথে তুলনা বা সাইজ দেখে দিতে পারি।",
    compareViews: "কয়েকটা অপশন দেখছেন? আমি পাশাপাশি তুলনা করে দিতে পারি।",
    savedCart: "আপনার ব্যাগ সেভ করা আছে। চেকআউটের আগে সাইজ, ডেলিভারি বা কুপন নিয়ে সাহায্য লাগবে?",
    open: "অ্যাসিস্ট্যান্টের সাথে চ্যাট",
    later: "এখন না",
    mute: "সাজেশন দেখাবেন না",
    label: "সাজেশন",
  },
};

function readJson(key, fallback) {
  try {
    const raw = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(key) : null;
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}
function writeJson(key, value) {
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}
function mutedNow() {
  try {
    const until = Number(localStorage.getItem(MUTE_KEY) || 0);
    return until > Date.now();
  } catch {
    return false;
  }
}

export default function ProactiveNudge({ onOpenChat }) {
  const location = useLocation();
  const store = useStore();
  const { lang } = useLocalization();
  const copy = COPY[lang === "bn" ? "bn" : "en"];
  const [nudge, setNudge] = useState(null);
  const runId = useRef(0);

  // Record product views for this browser session (used only to decide whether to offer help).
  useEffect(() => {
    const m = location.pathname.match(/^\/shop\/([^/?#]+)/);
    if (!m) return;
    const views = readJson(VIEWS_KEY, []);
    views.push({ id: decodeURIComponent(m[1]), ts: Date.now() });
    writeJson(VIEWS_KEY, views.slice(-30));
  }, [location.pathname]);

  useEffect(() => {
    setNudge(null);
    const path = location.pathname;
    if (path.startsWith("/admin") || path.startsWith("/billing") || path.startsWith("/login")) return undefined;
    if (mutedNow()) return undefined;

    const myRun = (runId.current += 1);
    const timer = setTimeout(async () => {
      if (myRun !== runId.current || document.visibilityState === "hidden") return;
      const views = readJson(VIEWS_KEY, []);
      const current = path.match(/^\/shop\/([^/?#]+)/)?.[1];
      const ctx = buildAiClientContext(path, store.getState());
      const candidates = [];
      if (current && views.filter((v) => v.id === decodeURIComponent(current)).length >= 2) candidates.push("revisitProduct");
      if (new Set(views.map((v) => v.id)).size >= 3) candidates.push("compareViews");
      if (ctx.cartLines.length > 0) candidates.push("savedCart");
      if (candidates.length === 0) return;

      const state = readJson(STATE_KEY, { shown: 0, lastShownAt: 0 });
      try {
        const res = await syncAiConversation({ conversationId: "", clientContext: ctx });
        const cfg = res?.proactive;
        if (!cfg?.enabled || myRun !== runId.current) return;
        if (state.shown >= Number(cfg.maxPerSession || 0)) return;
        if (Date.now() - state.lastShownAt < Number(cfg.cooldownMinutes || 30) * 60000) return;
        const trigger = candidates.find((t) => cfg.triggers?.[t]);
        if (!trigger) return;
        writeJson(STATE_KEY, { shown: state.shown + 1, lastShownAt: Date.now() });
        setNudge({ trigger });
      } catch {
        // config unavailable → show nothing (fail closed)
      }
    }, DWELL_MS);
    return () => clearTimeout(timer);
  }, [location.pathname, store]);

  if (!nudge) return null;
  const dismiss = () => setNudge(null);
  const mute = () => {
    try {
      localStorage.setItem(MUTE_KEY, String(Date.now() + 30 * 86400000));
    } catch {
      // ignore
    }
    setNudge(null);
  };
  return (
    <div
      role="complementary"
      aria-label={copy.label}
      data-testid="ai-proactive-nudge"
      className="fixed bottom-36 lg:bottom-24 right-4 z-40 w-[min(320px,calc(100vw-2rem))] bg-white border border-gray-200 shadow-xl rounded-2xl p-3.5"
    >
      <p className="text-[11px] font-bold uppercase tracking-wide text-gray-500">{copy.label}</p>
      <p className="mt-1 text-sm text-gray-900 leading-snug">{copy[nudge.trigger]}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => { dismiss(); onOpenChat(); }} className="bg-gray-900 text-white text-[13px] font-bold px-3 py-1.5 rounded-full cursor-pointer">
          {copy.open}
        </button>
        <button type="button" onClick={dismiss} className="border border-gray-300 text-[13px] font-semibold text-gray-800 px-3 py-1.5 rounded-full cursor-pointer">
          {copy.later}
        </button>
      </div>
      <button type="button" onClick={mute} className="mt-2 text-xs text-gray-500 underline cursor-pointer">
        {copy.mute}
      </button>
    </div>
  );
}
