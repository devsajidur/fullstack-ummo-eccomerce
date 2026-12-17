import React, { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Edit3,
  KeyRound,
  RefreshCw,
  Search,
  ShieldCheck,
  UserPlus,
  X,
} from "lucide-react";
import {
  fetchAdminRbacStaff,
  inviteAdminStaffMember,
  mutateAdminStaffMember,
} from "../../services/api";

function buildPresetCheckboxState(rolePreset, rolePresets, overrides = {}) {
  const preset = rolePresets?.[rolePreset] || { permissions: [] };
  const baseSet = new Set(preset.permissions || []);
  const map = {};
  for (const k of baseSet) map[k] = true;
  if (overrides && typeof overrides === "object") {
    for (const [k, v] of Object.entries(overrides)) {
      if (typeof v === "boolean") map[k] = v;
    }
  }
  return map;
}

export default function AdminStaffRbacTab() {
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [superOwner, setSuperOwner] = useState(null);
  const [staffList, setStaffList] = useState([]);
  const [authAuditTrail, setAuthAuditTrail] = useState([]);
  const [permissionGroups, setPermissionGroups] = useState([]);
  const [rolePresets, setRolePresets] = useState({});

  // Invite Form State
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteName, setInviteName] = useState("");
  const [invitePreset, setInvitePreset] = useState("ORDER_OPS");
  const [inviteExpiryHours, setInviteExpiryHours] = useState(72);
  const [inviteNotes, setInviteNotes] = useState("");
  const [inviteOverrides, setInviteOverrides] = useState({});
  const [permSearch, setPermSearch] = useState("");

  // Edit Drawer State
  const [editingStaff, setEditingStaff] = useState(null);
  const [editPreset, setEditPreset] = useState("ORDER_OPS");
  const [editOverrides, setEditOverrides] = useState({});
  const [editPermSearch, setEditPermSearch] = useState("");
  const [expandedHistoryId, setExpandedHistoryId] = useState("");

  const loadRbacData = async () => {
    setLoading(true);
    try {
      const data = await fetchAdminRbacStaff();
      setSuperOwner(data.superOwner || null);
      setStaffList(Array.isArray(data.staff) ? data.staff : []);
      setAuthAuditTrail(
        Array.isArray(data.authAuditTrail) ? data.authAuditTrail : []
      );
      setPermissionGroups(
        Array.isArray(data.permissionGroups) ? data.permissionGroups : []
      );
      setRolePresets(data.rolePresets || {});
    } catch (err) {
      toast.error(
        err?.response?.data?.error ||
          "Could not load Staff RBAC configuration (SUPER_OWNER required)."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRbacData();
  }, []);

  const inviteEffectiveMap = useMemo(
    () => buildPresetCheckboxState(invitePreset, rolePresets, inviteOverrides),
    [invitePreset, rolePresets, inviteOverrides]
  );

  const editEffectiveMap = useMemo(
    () => buildPresetCheckboxState(editPreset, rolePresets, editOverrides),
    [editPreset, rolePresets, editOverrides]
  );

  const filterPermissionGroups = (query) => {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return permissionGroups;
    return permissionGroups
      .map((grp) => ({
        ...grp,
        actions: grp.actions.filter(
          (a) =>
            a.key.toLowerCase().includes(q) ||
            a.label.toLowerCase().includes(q) ||
            grp.label.toLowerCase().includes(q)
        ),
      }))
      .filter((grp) => grp.actions.length > 0);
  };

  const handleToggleInvitePerm = (permKey, currentVal) => {
    setInviteOverrides((prev) => ({ ...prev, [permKey]: !currentVal }));
  };

  const handleToggleEditPerm = (permKey, currentVal) => {
    setEditOverrides((prev) => ({ ...prev, [permKey]: !currentVal }));
  };

  const handleInviteSubmit = async (e) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setSubmitting(true);
    try {
      await inviteAdminStaffMember({
        email: inviteEmail.trim().toLowerCase(),
        displayName: inviteName.trim(),
        rolePreset: invitePreset,
        permissionOverrides: inviteOverrides,
        expiresInHours: Number(inviteExpiryHours) || 72,
        notes: inviteNotes.trim(),
      });
      toast.success(`Google Staff invitation created for ${inviteEmail.trim()}`);
      setInviteEmail("");
      setInviteName("");
      setInviteNotes("");
      setInviteOverrides({});
      await loadRbacData();
    } catch (err) {
      toast.error(
        err?.response?.data?.error || "Could not create staff invitation."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenEditStaff = (staff) => {
    setEditingStaff(staff);
    setEditPreset(staff.rolePreset || "CUSTOM_ROLE");
    setEditOverrides(staff.permissionOverrides || {});
    setEditPermSearch("");
  };

  const handleSaveStaffEdit = async () => {
    if (!editingStaff) return;
    setSubmitting(true);
    try {
      await mutateAdminStaffMember({
        staffId: editingStaff.staffId,
        operation: "UPDATE_PERMISSIONS",
        rolePreset: editPreset,
        permissionOverrides: editOverrides,
      });
      toast.success(
        `Updated permissions for ${editingStaff.email} (active sessions refreshed).`
      );
      setEditingStaff(null);
      await loadRbacData();
    } catch (err) {
      toast.error(err?.response?.data?.error || "Permission update failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleLifecycleAction = async (staff, operation, label) => {
    setSubmitting(true);
    try {
      await mutateAdminStaffMember({
        staffId: staff.staffId,
        operation,
      });
      toast.success(`${label}: ${staff.email}`);
      await loadRbacData();
    } catch (err) {
      toast.error(err?.response?.data?.error || "Action failed.");
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white border border-[#E5E2DA] p-8 text-center text-xs text-gray-500">
        Loading Enterprise Google Identity &amp; Staff RBAC Matrix...
      </div>
    );
  }

  return (
    <div className="space-y-6 text-xs" data-testid="admin-staff-rbac-tab">
      {/* Pinned SUPER_OWNER Status Banner */}
      <div className="bg-[#0D0E11] text-[#FAF9F7] border border-[#24262D] p-4 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="hybrid-mono text-[10px] font-bold uppercase tracking-[0.18em] px-2.5 py-0.5 bg-[#142A22] text-[#8CE6BE] border border-[#244B3D]">
              SOLE INITIAL SUPER_OWNER
            </span>
            <span className="hybrid-mono text-[10px] font-bold uppercase px-2 py-0.5 bg-white/10 text-[#E8C496]">
              DEMO_ADMIN_ENABLED: FALSE
            </span>
          </div>
          <h2 className="hybrid-serif text-lg sm:text-xl font-bold mt-2">
            {superOwner?.email || "sajidur.dev@gmail.com"}
          </h2>
          <p className="text-[11px] text-[#A7A9B4] mt-1">
            UID Lock:{" "}
            <strong className="text-white">
              {superOwner?.uidBound
                ? `BOUND & IMMUTABLE (${superOwner.boundUidPreview})`
                : "Awaiting First Verified Google Sign-In Bootstrap"}
            </strong>{" "}
            • Session Version: v{superOwner?.sessionVersion || 1}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadRbacData}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 border border-white/20 bg-white/10 hover:bg-white/20 text-white font-bold cursor-pointer"
          >
            <RefreshCw size={13} /> Refresh RBAC
          </button>
        </div>
      </div>

      {/* Invite Google Staff + Granular 16-Group Permission Matrix */}
      <form
        onSubmit={handleInviteSubmit}
        data-testid="staff-invite-form"
        className="bg-white border border-[#E5E2DA] p-4 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ECEAE3] pb-3">
          <div>
            <h3 className="text-sm font-extrabold text-[#121316] flex items-center gap-2">
              <UserPlus size={16} className="text-[#142A22]" />
              Invite Staff by Verified Google Email
            </h3>
            <p className="text-[11px] text-[#64635E] mt-0.5">
              Financial, refund, payment reconciliation, and PII export
              permissions are disabled by default.
            </p>
          </div>
          <span className="hybrid-mono text-[11px] font-bold text-[#142A22]">
            {Object.values(inviteEffectiveMap).filter(Boolean).length}{" "}
            Permissions Enabled
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="block font-bold text-[#4A4945] mb-1">
              Google Email *
            </label>
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              data-testid="staff-invite-email"
              placeholder="staff.member@gmail.com"
              className="w-full min-h-[42px] border border-[#D8D5CC] px-3 text-xs"
            />
          </div>
          <div>
            <label className="block font-bold text-[#4A4945] mb-1">
              Staff Name
            </label>
            <input
              type="text"
              value={inviteName}
              onChange={(e) => setInviteName(e.target.value)}
              placeholder="Operations Lead"
              className="w-full min-h-[42px] border border-[#D8D5CC] px-3 text-xs"
            />
          </div>
          <div>
            <label className="block font-bold text-[#4A4945] mb-1">
              Role Preset
            </label>
            <select
              value={invitePreset}
              onChange={(e) => {
                setInvitePreset(e.target.value);
                setInviteOverrides({});
              }}
              data-testid="staff-invite-preset"
              className="w-full min-h-[42px] border border-[#D8D5CC] bg-white px-3 text-xs font-bold"
            >
              {Object.values(rolePresets).map((rp) => (
                <option key={rp.id} value={rp.id}>
                  {rp.label} ({rp.id})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-bold text-[#4A4945] mb-1">
              Invitation Expiry
            </label>
            <select
              value={inviteExpiryHours}
              onChange={(e) => setInviteExpiryHours(Number(e.target.value))}
              className="w-full min-h-[42px] border border-[#D8D5CC] bg-white px-3 text-xs font-semibold"
            >
              <option value={24}>24 Hours</option>
              <option value={72}>72 Hours (Default)</option>
              <option value={168}>7 Days</option>
              <option value={336}>14 Days</option>
              <option value={720}>30 Days</option>
            </select>
          </div>
        </div>

        {/* Permission Search & 16-Group Checkboxes */}
        <div className="border border-[#E5E2DA] bg-[#FAF9F7] p-3.5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="font-bold text-[#121316]">
              Granular Permission Matrix (16 Enterprise Groups)
            </span>
            <div className="relative w-full sm:w-64">
              <Search
                size={13}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400"
              />
              <input
                type="search"
                value={permSearch}
                onChange={(e) => setPermSearch(e.target.value)}
                data-testid="staff-permission-search"
                placeholder="Search permissions (e.g. refund, stock)..."
                className="w-full min-h-[36px] pl-8 pr-3 bg-white border border-[#D8D5CC] text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-72 overflow-y-auto pr-1">
            {filterPermissionGroups(permSearch).map((grp) => (
              <div
                key={grp.group}
                className="bg-white border border-[#E5E2DA] p-3 space-y-2"
              >
                <div>
                  <div className="font-extrabold text-[#121316] uppercase tracking-wider text-[11px]">
                    {grp.label}
                  </div>
                  <p className="text-[10px] text-[#64635E]">{grp.description}</p>
                </div>
                <div className="space-y-1.5">
                  {grp.actions.map((act) => {
                    const checked = Boolean(inviteEffectiveMap[act.key]);
                    return (
                      <label
                        key={act.key}
                        className="flex items-center justify-between gap-2 py-1 px-1.5 hover:bg-[#FAF9F7] cursor-pointer"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              handleToggleInvitePerm(act.key, checked)
                            }
                            data-testid={`perm-checkbox-${act.key}`}
                            className="w-4 h-4 accent-[#142A22] shrink-0"
                          />
                          <span className="truncate text-[#121316]">
                            {act.label}
                          </span>
                        </span>
                        {act.sensitive && (
                          <span className="hybrid-mono text-[9px] font-bold uppercase px-1.5 py-0.5 bg-amber-50 text-amber-900 border border-amber-200 shrink-0">
                            Sensitive
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <input
            type="text"
            value={inviteNotes}
            onChange={(e) => setInviteNotes(e.target.value)}
            placeholder="Optional audit note (e.g. Dhaka Warehouse Shift Lead)"
            className="flex-1 min-h-[42px] border border-[#D8D5CC] px-3 text-xs"
          />
          <button
            type="submit"
            disabled={submitting}
            data-testid="staff-invite-submit-btn"
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-6 bg-[#142A22] hover:bg-[#0D0E11] text-white font-extrabold uppercase tracking-[0.12em] cursor-pointer disabled:opacity-60"
          >
            <UserPlus size={14} />
            {submitting ? "Issuing..." : "Issue Google Staff Invite"}
          </button>
        </div>
      </form>

      {/* Staff Roster & Immediate Revocation Controls */}
      <div className="bg-white border border-[#E5E2DA] p-4 sm:p-6 space-y-4">
        <h3 className="text-sm font-extrabold text-[#121316] flex items-center gap-2">
          <ShieldCheck size={16} className="text-[#142A22]" />
          Staff Authority Roster ({staffList.length})
        </h3>

        {staffList.length === 0 ? (
          <p className="text-[#64635E] py-3">
            No staff members have been invited yet. Only{" "}
            <strong>{superOwner?.email || "sajidur.dev@gmail.com"}</strong> holds
            administrative access.
          </p>
        ) : (
          <div className="space-y-3">
            {staffList.map((st) => {
              const effStatus = st.effectiveStatus || st.status;
              const enabledCount = st.effectivePermissions
                ? Object.values(st.effectivePermissions).filter(Boolean).length
                : 0;
              return (
                <div
                  key={st.staffId}
                  data-testid={`staff-row-${st.email}`}
                  className="border border-[#E5E2DA] bg-[#FAF9F7] p-3.5 sm:p-4 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-extrabold text-sm text-[#121316]">
                          {st.displayName || st.email}
                        </span>
                        <span className="hybrid-mono text-[11px] text-[#4A4945]">
                          {st.email}
                        </span>
                        <span
                          className={`hybrid-mono text-[10px] font-extrabold uppercase px-2 py-0.5 ${
                            effStatus === "ACTIVE"
                              ? "bg-emerald-100 text-emerald-900"
                              : effStatus === "PENDING"
                                ? "bg-blue-100 text-blue-900"
                                : effStatus === "SUSPENDED"
                                  ? "bg-amber-100 text-amber-900"
                                  : "bg-red-100 text-red-800"
                          }`}
                        >
                          {effStatus}
                        </span>
                        <span className="hybrid-mono text-[10px] font-bold px-2 py-0.5 bg-white border border-[#D8D5CC] text-[#121316]">
                          {st.rolePreset} · {enabledCount} Perms
                        </span>
                      </div>
                      <div className="text-[11px] text-[#64635E] mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                        <span>
                          Invited:{" "}
                          {st.invitedAt
                            ? new Date(st.invitedAt).toLocaleDateString()
                            : "—"}
                        </span>
                        <span>
                          Expires:{" "}
                          {st.expiresAt
                            ? new Date(st.expiresAt).toLocaleString()
                            : "—"}
                        </span>
                        <span>
                          Last Login:{" "}
                          {st.lastLoginAt
                            ? new Date(st.lastLoginAt).toLocaleString()
                            : "Never"}
                        </span>
                        <span className="hybrid-mono">
                          Session v{st.sessionVersion || 1}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {st.status !== "REVOKED" && (
                        <button
                          type="button"
                          onClick={() => handleOpenEditStaff(st)}
                          className="inline-flex items-center gap-1 min-h-[36px] px-3 bg-white border border-[#121316] text-[#121316] font-bold hover:bg-gray-100 cursor-pointer"
                        >
                          <Edit3 size={12} /> Edit Perms
                        </button>
                      )}
                      {st.status === "ACTIVE" && (
                        <button
                          type="button"
                          onClick={() =>
                            handleLifecycleAction(
                              st,
                              "SUSPEND",
                              "Staff suspended & sessions revoked"
                            )
                          }
                          data-testid={`suspend-staff-${st.email}`}
                          className="inline-flex items-center gap-1 min-h-[36px] px-3 bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer"
                        >
                          <Ban size={12} /> Suspend
                        </button>
                      )}
                      {st.status === "SUSPENDED" && (
                        <button
                          type="button"
                          onClick={() =>
                            handleLifecycleAction(
                              st,
                              "REACTIVATE",
                              "Staff reactivated"
                            )
                          }
                          className="inline-flex items-center gap-1 min-h-[36px] px-3 bg-[#142A22] text-white font-bold cursor-pointer"
                        >
                          <CheckCircle2 size={12} /> Reactivate
                        </button>
                      )}
                      {st.status === "ACTIVE" && (
                        <button
                          type="button"
                          onClick={() =>
                            handleLifecycleAction(
                              st,
                              "REVOKE_SESSIONS",
                              "Active sessions revoked"
                            )
                          }
                          className="inline-flex items-center gap-1 min-h-[36px] px-2.5 border border-[#D8D5CC] bg-white text-[#4A4945] font-bold cursor-pointer"
                        >
                          <KeyRound size={12} /> Drop Sessions
                        </button>
                      )}
                      {st.status === "PENDING" && (
                        <button
                          type="button"
                          onClick={() =>
                            handleLifecycleAction(
                              st,
                              "CANCEL_INVITE",
                              "Invitation cancelled"
                            )
                          }
                          className="inline-flex items-center gap-1 min-h-[36px] px-3 bg-red-600 text-white font-bold cursor-pointer"
                        >
                          <X size={12} /> Cancel Invite
                        </button>
                      )}
                      {st.status !== "REVOKED" && st.status !== "PENDING" && (
                        <button
                          type="button"
                          onClick={() =>
                            handleLifecycleAction(
                              st,
                              "REVOKE",
                              "Staff authority permanently revoked"
                            )
                          }
                          className="inline-flex items-center gap-1 min-h-[36px] px-3 border border-red-300 bg-red-50 text-red-700 font-bold cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedHistoryId(
                            expandedHistoryId === st.staffId ? "" : st.staffId
                          )
                        }
                        className="inline-flex items-center gap-1 min-h-[36px] px-2.5 border border-[#D8D5CC] bg-white text-[#121316] font-semibold cursor-pointer"
                      >
                        <Clock size={12} /> Activity (
                        {Array.isArray(st.activityHistory)
                          ? st.activityHistory.length
                          : 0}
                        )
                      </button>
                    </div>
                  </div>

                  {expandedHistoryId === st.staffId && (
                    <div className="border-t border-[#E5E2DA] pt-2.5 space-y-1.5 max-h-44 overflow-y-auto">
                      {(st.activityHistory || []).length === 0 ? (
                        <p className="text-[#64635E]">No recorded actions yet.</p>
                      ) : (
                        st.activityHistory.map((act) => (
                          <div
                            key={act.activityId}
                            className="flex flex-wrap items-center justify-between gap-2 text-[11px] bg-white px-2.5 py-1.5 border border-[#ECEAE3]"
                          >
                            <span>
                              <strong>{act.action}</strong>: {act.summary}
                            </span>
                            <span className="hybrid-mono text-[10px] text-gray-500">
                              {act.occurredAt
                                ? new Date(act.occurredAt).toLocaleString()
                                : ""}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Authentication Audit Log Strip */}
      <div className="bg-white border border-[#E5E2DA] p-4 sm:p-6 space-y-3">
        <h3 className="text-sm font-extrabold text-[#121316] flex items-center gap-2">
          <AlertTriangle size={15} className="text-amber-600" />
          Google Authentication &amp; RBAC Security Trail ({authAuditTrail.length})
        </h3>
        <div className="max-h-52 overflow-y-auto divide-y divide-[#ECEAE3]">
          {authAuditTrail.slice(0, 25).map((ev) => (
            <div
              key={ev.eventId}
              className="py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
            >
              <div>
                <span className="hybrid-mono font-bold text-[#142A22]">
                  {ev.event}
                </span>{" "}
                — Actor: <strong>{ev.actorEmail}</strong>
                {ev.targetEmail ? ` → Target: ${ev.targetEmail}` : ""}
              </div>
              <span className="hybrid-mono text-[10px] text-[#64635E]">
                {ev.occurredAt ? new Date(ev.occurredAt).toLocaleString() : ""}
              </span>
            </div>
          ))}
          {authAuditTrail.length === 0 && (
            <p className="text-[#64635E] py-2">
              No Google authentication audit entries recorded yet.
            </p>
          )}
        </div>
      </div>

      {/* Mobile-Safe Edit Staff Permissions Modal / Bottom Sheet */}
      {editingStaff && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Edit permissions for ${editingStaff.email}`}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4"
        >
          <div className="bg-white w-full sm:max-w-3xl max-h-[90dvh] flex flex-col border border-[#121316] shadow-2xl overflow-hidden">
            <div className="px-4 py-3.5 bg-[#0D0E11] text-white flex items-center justify-between">
              <div>
                <div className="font-bold text-sm">
                  Edit Staff Authority — {editingStaff.email}
                </div>
                <div className="text-[11px] text-gray-400">
                  Saving immediately increments sessionVersion and refreshes
                  permissions across all serverless instances.
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                className="min-w-[38px] min-h-[38px] flex items-center justify-center text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-4 flex-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold mb-1">Role Preset</label>
                  <select
                    value={editPreset}
                    onChange={(e) => {
                      setEditPreset(e.target.value);
                      setEditOverrides({});
                    }}
                    className="w-full min-h-[42px] border border-[#D8D5CC] px-3 font-bold"
                  >
                    {Object.values(rolePresets).map((rp) => (
                      <option key={rp.id} value={rp.id}>
                        {rp.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold mb-1">
                    Filter Checkboxes
                  </label>
                  <input
                    type="search"
                    value={editPermSearch}
                    onChange={(e) => setEditPermSearch(e.target.value)}
                    placeholder="Filter permission groups..."
                    className="w-full min-h-[42px] border border-[#D8D5CC] px-3"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {filterPermissionGroups(editPermSearch).map((grp) => (
                  <div
                    key={grp.group}
                    className="border border-[#E5E2DA] p-3 space-y-1.5"
                  >
                    <div className="font-extrabold uppercase text-[11px] text-[#142A22]">
                      {grp.label}
                    </div>
                    {grp.actions.map((act) => {
                      const checked = Boolean(editEffectiveMap[act.key]);
                      return (
                        <label
                          key={act.key}
                          className="flex items-center justify-between gap-2 py-1 cursor-pointer"
                        >
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                handleToggleEditPerm(act.key, checked)
                              }
                              className="w-4 h-4 accent-[#142A22]"
                            />
                            <span>{act.label}</span>
                          </span>
                          {act.sensitive && (
                            <span className="text-[9px] font-bold text-amber-800 bg-amber-50 px-1.5 py-0.5 border border-amber-200">
                              Sensitive
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>

            <div className="p-4 border-t border-[#E5E2DA] bg-[#FAF9F7] flex items-center justify-end gap-2 safe-area-bottom">
              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                className="min-h-[42px] px-4 border border-[#D8D5CC] bg-white font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleSaveStaffEdit}
                className="min-h-[42px] px-5 bg-[#142A22] text-white font-extrabold uppercase tracking-wider cursor-pointer"
              >
                {submitting ? "Saving..." : "Save Permissions"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
