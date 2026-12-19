import React, { useCallback, useEffect, useState } from "react";
import toast from "react-hot-toast";
import { fetchAiAgentFeedback, fetchAiAgentFollowUps } from "../../../services/api";

const sentimentCls = {
  POSITIVE: "bg-emerald-100 text-emerald-900",
  NEGATIVE: "bg-red-100 text-red-900",
  NEUTRAL: "bg-[#eef2ec] text-[#38453e]",
  UNSURE: "bg-[#eef2ec] text-[#38453e]",
};

export default function AgentFeedbackPanel() {
  const [feedback, setFeedback] = useState([]);
  const [followUps, setFollowUps] = useState([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [f, u] = await Promise.all([
        fetchAiAgentFeedback().catch(() => ({ feedback: [] })),
        fetchAiAgentFollowUps().catch(() => ({ followUps: [] })),
      ]);
      setFeedback(f.feedback || []);
      setFollowUps(u.followUps || []);
    } catch (err) {
      toast.error(err?.response?.data?.error || "Could not load feedback.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-5" data-testid="agent-feedback-panel">
      <section className="border border-[#dee5db] bg-white p-4">
        <h3 className="text-base font-bold text-[#131d18] mb-1">Customer feedback captured by the AI</h3>
        <p className="text-[13px] text-[#525e57] mb-3">
          Private feedback only — never published as a product review automatically.
        </p>
        {feedback.length === 0 ? (
          <p className="text-sm text-[#525e57]">{loading ? "Loading…" : "No feedback captured yet."}</p>
        ) : (
          <ul className="divide-y divide-[#eef2ec]">
            {feedback.map((f) => (
              <li key={f.feedbackId} className="py-2.5 text-sm space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${sentimentCls[f.sentiment] || sentimentCls.UNSURE}`}>{f.sentiment}</span>
                  <strong>{f.type}</strong>
                  {f.rating && <span>{f.rating}/5</span>}
                  {f.orderId && <span className="text-[#6b776f]">order {f.orderId}</span>}
                  <span className="ml-auto text-xs text-[#6b776f]">{f.createdAt?.slice(0, 16).replace("T", " ")}</span>
                </div>
                <p className="text-[#17211c]">{f.text}</p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="border border-[#dee5db] bg-white p-4">
        <h3 className="text-base font-bold text-[#131d18] mb-1">Scheduled follow-ups</h3>
        <p className="text-[13px] text-[#525e57] mb-3">
          Follow-ups are created only with customer consent and stay <strong>suppressed</strong> while the owner switch is OFF. Reasons are shown so nothing is silently dropped.
        </p>
        {followUps.length === 0 ? (
          <p className="text-sm text-[#525e57]">{loading ? "Loading…" : "No follow-ups scheduled."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-[13px] text-[#525e57] border-b border-[#dee5db]">
                <tr>
                  <th className="py-1.5 pr-3">Type</th>
                  <th className="py-1.5 pr-3">Status</th>
                  <th className="py-1.5 pr-3">Due</th>
                  <th className="py-1.5 pr-3">Customer</th>
                  <th className="py-1.5">Reason</th>
                </tr>
              </thead>
              <tbody>
                {followUps.map((f) => (
                  <tr key={f.followUpId} className="border-b border-[#eef2ec]">
                    <td className="py-1.5 pr-3">{f.kind}</td>
                    <td className="py-1.5 pr-3 font-semibold">{f.status}</td>
                    <td className="py-1.5 pr-3">{String(f.dueAt || "").slice(0, 16).replace("T", " ")}</td>
                    <td className="py-1.5 pr-3">{f.customer}</td>
                    <td className="py-1.5">{f.suppressedReason || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
