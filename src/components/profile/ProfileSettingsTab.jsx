import React, { useEffect, useState } from "react";
import { Bell, KeyRound, Save, Shield } from "lucide-react";
import { sendPasswordResetEmail } from "firebase/auth";
import toast from "react-hot-toast";
import {
  fetchCustomerPreferencesWithServer,
  saveCustomerPreferencesWithServer,
} from "../../services/api";
import { useLocalization } from "../../i18n/LocalizationContext";

export default function ProfileSettingsTab({
  profileForm,
  setProfileForm,
  displayName = "",
  setDisplayName,
  phone = "",
  setPhone,
  photoURL = "",
  setPhotoURL,
  bio = "",
  setBio,
  savingProfile = false,
  onSaveProfile,
  onSendPasswordReset,
  userEmail = "",
  userUid = "",
}) {
  const { setLang } = useLocalization();
  const [sendingReset, setSendingReset] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefs, setPrefs] = useState({
    orderUpdatesEmail: true,
    restockAlertsInApp: true,
    promotionalDropsEmail: false,
    preferredLocale: "en",
    specialDeliveryInstructions: "",
  });

  useEffect(() => {
    if (!userUid) return;
    fetchCustomerPreferencesWithServer(userUid)
      .then((res) => {
        if (res?.preferences) {
          setPrefs((prev) => ({ ...prev, ...res.preferences }));
        }
      })
      .catch(() => {});
  }, [userUid]);

  const handleSavePreferences = async (e) => {
    e.preventDefault();
    setSavingPrefs(true);
    try {
      const res = await saveCustomerPreferencesWithServer(prefs);
      if (res?.preferences?.preferredLocale) {
        setLang(res.preferences.preferredLocale);
      }
      toast.success("Notification & delivery preferences saved to MongoDB!");
    } catch (err) {
      toast.error(
        err?.response?.data?.error || "Could not save notification preferences."
      );
    } finally {
      setSavingPrefs(false);
    }
  };

  const currentName = profileForm ? profileForm.username || "" : displayName;
  const currentPhone = profileForm ? profileForm.phone || "" : phone;
  const currentBio = profileForm ? profileForm.bio || "" : bio;
  const currentPhoto = profileForm ? profileForm.photoURL || "" : photoURL;

  const updateName = (val) => {
    if (setProfileForm && profileForm) {
      setProfileForm({ ...profileForm, username: val });
    } else if (setDisplayName) {
      setDisplayName(val);
    }
  };

  const updatePhone = (val) => {
    if (setProfileForm && profileForm) {
      setProfileForm({ ...profileForm, phone: val });
    } else if (setPhone) {
      setPhone(val);
    }
  };

  const updatePhoto = (val) => {
    if (setProfileForm && profileForm) {
      setProfileForm({ ...profileForm, photoURL: val });
    } else if (setPhotoURL) {
      setPhotoURL(val);
    }
  };

  const updateBio = (val) => {
    if (setProfileForm && profileForm) {
      setProfileForm({ ...profileForm, bio: val });
    } else if (setBio) {
      setBio(val);
    }
  };

  const handlePasswordReset = async () => {
    if (onSendPasswordReset) {
      onSendPasswordReset();
      return;
    }
    if (!userEmail) {
      toast.error("No email address associated with this account.");
      return;
    }
    setSendingReset(true);
    try {
      const { auth } = await import("../../../firebase.config");
      await sendPasswordResetEmail(auth, userEmail.trim().toLowerCase());
      toast.success(`Password reset link sent to ${userEmail}`);
    } catch {
      toast.error("Could not send password reset email. Please try again.");
    } finally {
      setSendingReset(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <div className="bg-white border border-gray-200 rounded-xl p-6 shadow-xs">
        <h3 className="text-sm font-bold uppercase tracking-wider text-gray-900 mb-4">
          Personal Profile Details
        </h3>
        <form onSubmit={onSaveProfile} className="space-y-4 text-xs">
          <div>
            <label
              htmlFor="profile-display-name"
              className="block font-semibold text-gray-600 mb-1"
            >
              Display Name
            </label>
            <input
              id="profile-display-name"
              type="text"
              required
              value={currentName}
              onChange={(e) => updateName(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-gray-900"
            />
          </div>
          <div>
            <label
              htmlFor="profile-phone"
              className="block font-semibold text-gray-600 mb-1"
            >
              Phone Number
            </label>
            <input
              id="profile-phone"
              type="tel"
              placeholder="+8801..."
              value={currentPhone}
              onChange={(e) => updatePhone(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-gray-900"
            />
          </div>
          {setPhotoURL && (
            <div>
              <label
                htmlFor="profile-photo-url"
                className="block font-semibold text-gray-600 mb-1"
              >
                Avatar Image URL (Optional)
              </label>
              <input
                id="profile-photo-url"
                type="url"
                placeholder="https://..."
                value={currentPhoto}
                onChange={(e) => updatePhoto(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-gray-900"
              />
            </div>
          )}
          <div>
            <label
              htmlFor="profile-bio"
              className="block font-semibold text-gray-600 mb-1"
            >
              Short Bio / Delivery Preferences
            </label>
            <textarea
              id="profile-bio"
              rows={3}
              value={currentBio}
              onChange={(e) => updateBio(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm outline-none focus:border-gray-900"
            />
          </div>
          <button
            type="submit"
            disabled={savingProfile}
            className="inline-flex items-center gap-1.5 bg-gray-900 text-white font-semibold uppercase tracking-wider px-5 py-2.5 rounded-lg cursor-pointer hover:bg-gray-800 disabled:opacity-60"
          >
            <Save size={14} />
            {savingProfile ? "Saving..." : "Save Profile Settings"}
          </button>
        </form>
      </div>

      <div className="space-y-6">
        <form
          onSubmit={handleSavePreferences}
          data-testid="profile-notification-prefs-form"
          className="bg-white border border-gray-200 rounded-xl p-6 shadow-xs space-y-3.5 text-xs"
        >
          <h3 className="text-sm font-bold uppercase tracking-wider text-gray-900 flex items-center gap-2">
            <Bell size={15} className="text-[#142A22]" />
            Notification &amp; Delivery Instructions
          </h3>

          <label className="flex items-center justify-between p-2.5 border border-gray-200 rounded-lg cursor-pointer">
            <span className="font-semibold text-gray-800">
              Order &amp; Shipment Status Updates
            </span>
            <input
              type="checkbox"
              checked={prefs.orderUpdatesEmail}
              onChange={(e) =>
                setPrefs({ ...prefs, orderUpdatesEmail: e.target.checked })
              }
              className="w-4 h-4 accent-[#142A22]"
            />
          </label>

          <label className="flex items-center justify-between p-2.5 border border-gray-200 rounded-lg cursor-pointer">
            <span className="font-semibold text-gray-800">
              Variant Restock In-App Alerts
            </span>
            <input
              type="checkbox"
              checked={prefs.restockAlertsInApp}
              onChange={(e) =>
                setPrefs({ ...prefs, restockAlertsInApp: e.target.checked })
              }
              className="w-4 h-4 accent-[#142A22]"
            />
          </label>

          <label className="flex items-center justify-between p-2.5 border border-gray-200 rounded-lg cursor-pointer">
            <span className="font-semibold text-gray-800">
              Seasonal Capsule &amp; Discount Drops
            </span>
            <input
              type="checkbox"
              checked={prefs.promotionalDropsEmail}
              onChange={(e) =>
                setPrefs({ ...prefs, promotionalDropsEmail: e.target.checked })
              }
              className="w-4 h-4 accent-[#142A22]"
            />
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-gray-600 mb-1">
                Preferred Interface Language
              </label>
              <select
                value={prefs.preferredLocale}
                onChange={(e) =>
                  setPrefs({ ...prefs, preferredLocale: e.target.value })
                }
                className="w-full min-h-[40px] border border-gray-300 rounded-lg px-3 text-xs font-semibold"
              >
                <option value="en">English ($ USD)</option>
                <option value="bn">বাংলা ($ USD)</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-gray-600 mb-1">
                Default Delivery Note
              </label>
              <input
                type="text"
                value={prefs.specialDeliveryInstructions}
                onChange={(e) =>
                  setPrefs({
                    ...prefs,
                    specialDeliveryInstructions: e.target.value,
                  })
                }
                placeholder="E.g., Leave with concierge / Call on arrival"
                className="w-full min-h-[40px] border border-gray-300 rounded-lg px-3 text-xs"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={savingPrefs}
            data-testid="save-notification-prefs-btn"
            className="inline-flex items-center gap-1.5 bg-[#142A22] hover:bg-[#0D0E11] text-white font-bold uppercase tracking-wider px-5 min-h-[42px] rounded-lg cursor-pointer disabled:opacity-60"
          >
            <Save size={14} />
            {savingPrefs ? "Saving..." : "Save Notification Preferences"}
          </button>
        </form>

        <div className="bg-white border border-gray-200 rounded-xl p-6 shadow-xs flex flex-col justify-between">
          <div>
            <h3 className="text-sm font-bold uppercase tracking-wider text-gray-900 mb-2 flex items-center gap-2">
              <Shield size={15} className="text-[#142A22]" />
              Account Security &amp; Password
            </h3>
            <p className="text-xs text-gray-500 leading-relaxed mb-5">
              Authenticated account: <strong>{userEmail}</strong>. Customer
              records are strictly isolated to your UID. Request a verified
              Firebase password reset link below at any time.
            </p>
          </div>
          <button
            type="button"
            disabled={sendingReset}
            onClick={handlePasswordReset}
            className="inline-flex items-center justify-center gap-2 border border-gray-900 text-gray-900 text-xs font-semibold uppercase tracking-wider px-5 min-h-[44px] rounded-lg hover:bg-gray-50 cursor-pointer disabled:opacity-60"
          >
            <KeyRound size={15} />
            {sendingReset ? "Sending..." : "Send Password Reset Email"}
          </button>
        </div>
      </div>
    </div>
  );
}
