import React, { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { deleteMyAiMemory, exportMyAiMemory, optOutOfAiFollowUps } from "../../services/api";
import { getSessionUser } from "../../services/authSession";

/**
 * Customer-facing controls over what the assistant remembers (view / delete / stop automated follow-ups).
 * Guests have no stored AI memory, so the panel explains that instead of faking controls.
 */
export default function AiPrivacyPanel({ onClose, lang, onDeleted }) {
  const signedIn = Boolean(getSessionUser()?.uid);
  const bn = lang === "bn";
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    exportMyAiMemory()
      .then((d) => live && setData(d))
      .catch(() => live && setError(bn ? "ডেটা লোড করা যায়নি।" : "Could not load your AI data."));
    return () => {
      live = false;
    };
  }, [signedIn, bn]);

  const run = async (fn, okMsg) => {
    setBusy(true);
    try {
      await fn();
      toast.success(okMsg);
      setData(await exportMyAiMemory().catch(() => null));
    } catch (err) {
      toast.error(err?.response?.data?.error || (bn ? "ব্যর্থ হয়েছে।" : "Action failed."));
    } finally {
      setBusy(false);
    }
  };

  const prefs = Object.entries(data?.memory?.preferences || {});
  return (
    <div data-testid="ai-privacy-panel" className="bg-white border border-gray-200 rounded-xl p-3.5 space-y-3 text-sm">
      <div className="flex items-center justify-between">
        <p className="font-bold text-gray-900">{bn ? "আপনার AI ডেটা" : "Your AI data"}</p>
        <button type="button" onClick={onClose} className="text-[13px] text-gray-500 hover:text-gray-900 cursor-pointer">
          {bn ? "বন্ধ" : "Close"}
        </button>
      </div>
      {!signedIn ? (
        <p className="text-gray-700">
          {bn
            ? "সাইন ইন না করলে সহকারী আপনার সম্পর্কে কিছু মনে রাখে না। এই চ্যাট শুধু এই ব্রাউজার সেশনে থাকে।"
            : "While signed out, the assistant does not remember anything about you. This chat stays only in this browser session."}
        </p>
      ) : (
        <>
          {error && <p className="text-red-700">{error}</p>}
          {data && (
            <>
              <p className="text-gray-700">
                {bn ? "সংরক্ষিত পছন্দ" : "Saved preferences"}: <strong>{prefs.length}</strong> ·{" "}
                {bn ? "কথোপকথন" : "Conversations"}: <strong>{data.conversations?.length || 0}</strong>
              </p>
              {prefs.length > 0 && (
                <ul className="list-disc pl-5 text-gray-700 space-y-0.5">
                  {prefs.slice(0, 8).map(([k, v]) => (
                    <li key={k}>
                      {k}: {typeof v === "object" ? JSON.stringify(v) : String(v)}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <div className="flex flex-col gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => deleteMyAiMemory(), bn ? "সংরক্ষিত পছন্দ মুছে ফেলা হয়েছে।" : "Saved preferences deleted.")}
              className="border border-gray-300 hover:border-gray-900 rounded-lg px-3 py-2 font-semibold text-gray-900 disabled:opacity-50 cursor-pointer"
            >
              {bn ? "সংরক্ষিত পছন্দ মুছুন" : "Delete what the assistant remembers"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await deleteMyAiMemory({ includeConversations: true });
                  onDeleted?.();
                }, bn ? "সব AI কথোপকথন মুছে ফেলা হয়েছে।" : "All AI conversations deleted.")
              }
              className="border border-red-300 text-red-800 hover:bg-red-50 rounded-lg px-3 py-2 font-semibold disabled:opacity-50 cursor-pointer"
            >
              {bn ? "সব AI কথোপকথন মুছুন" : "Delete all my AI conversations"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => optOutOfAiFollowUps(), bn ? "মার্কেটিং ফলো-আপ বন্ধ করা হয়েছে।" : "Marketing follow-ups turned off.")}
              className="border border-gray-300 hover:border-gray-900 rounded-lg px-3 py-2 font-semibold text-gray-900 disabled:opacity-50 cursor-pointer"
            >
              {bn ? "স্বয়ংক্রিয় মার্কেটিং ফলো-আপ বন্ধ করুন" : "Stop automated marketing follow-ups"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
