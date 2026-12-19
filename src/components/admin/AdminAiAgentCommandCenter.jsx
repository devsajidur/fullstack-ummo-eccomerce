import React, { useState } from "react";
import { hasAdminPermissionClient } from "../../services/authSession";
import AgentOverviewPanel from "./ai-agent/AgentOverviewPanel";
import AgentConfigPanel from "./ai-agent/AgentConfigPanel";
import AgentConversationsPanel from "./ai-agent/AgentConversationsPanel";
import AgentFeedbackPanel from "./ai-agent/AgentFeedbackPanel";

const SECTIONS = [
  { id: "overview", label: "Overview & quality" },
  { id: "conversations", label: "Conversations" },
  { id: "feedback", label: "Feedback & follow-ups" },
  { id: "config", label: "Configuration" },
];

/**
 * Admin AI Command Center for the autonomous customer agent. Every endpoint it calls enforces RBAC on the
 * server; the checks below only decide which controls to show.
 */
export default function AdminAiAgentCommandCenter({ authUser }) {
  const isOwner = Boolean(authUser?.isSuperOwner) || authUser?.adminRole === "SUPER_OWNER";
  const canViewConversations = hasAdminPermissionClient("customers.view", authUser);
  const canAct = hasAdminPermissionClient("customers.update", authUser);
  const [section, setSection] = useState("overview");
  const visible = SECTIONS.filter((s) => (s.id === "conversations" || s.id === "feedback" ? canViewConversations : true));

  return (
    <div className="space-y-4" data-testid="agent-command-center">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="AI agent sections">
        {visible.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={section === s.id}
            onClick={() => setSection(s.id)}
            data-testid={`agent-section-${s.id}`}
            className={`px-3.5 py-1.5 text-sm font-semibold border cursor-pointer ${
              section === s.id ? "bg-[#153a2c] text-[#d8fb77] border-[#153a2c]" : "bg-white text-[#17211c] border-[#cfd9cf] hover:border-[#153a2c]"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>
      {section === "overview" && <AgentOverviewPanel />}
      {section === "conversations" && canViewConversations && <AgentConversationsPanel canAct={canAct} />}
      {section === "feedback" && canViewConversations && <AgentFeedbackPanel />}
      {section === "config" && <AgentConfigPanel canEdit={isOwner} />}
    </div>
  );
}
