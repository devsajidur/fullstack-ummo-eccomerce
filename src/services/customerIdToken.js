/**
 * Returns a freshly-valid Firebase ID token for the signed-in storefront customer, or "".
 *
 * The AI agent backend only treats a caller as a verified customer when it can verify this token
 * server-side. Unverified identity headers are ignored for private data (orders, returns, memory).
 * Firebase is only loaded when a stored Firebase session exists, so guests never download it.
 */
function hasStoredFirebaseSession() {
  try {
    if (typeof localStorage === "undefined") return false;
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith("firebase:authUser:")) return true;
    }
  } catch {
    // storage blocked
  }
  return false;
}

export async function getCustomerFirebaseIdToken() {
  if (!hasStoredFirebaseSession()) return "";
  try {
    const { auth } = await import("../../firebase.config");
    if (typeof auth.authStateReady === "function") {
      await Promise.race([
        auth.authStateReady(),
        new Promise((resolve) => setTimeout(resolve, 2500)),
      ]);
    }
    const user = auth.currentUser;
    if (!user) return "";
    return (await user.getIdToken()) || "";
  } catch {
    return "";
  }
}
