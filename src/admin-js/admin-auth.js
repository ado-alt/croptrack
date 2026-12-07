import { getAdminProfile } from "./admin-data.js";

let adminProfilePromise;

export async function requireAdminProfile({ activeOnly = false } = {}) {
  if (!adminProfilePromise) {
    adminProfilePromise = getAdminProfile().catch((error) => {
      adminProfilePromise = null;
      throw error;
    });
  }

  const profile = await adminProfilePromise;

  if (!profile) {
    window.location.replace("./login.html");
    return null;
  }

  if (
    profile.role !== "admin" ||
    (activeOnly && profile.is_active === false)
  ) {
    window.location.replace(
      profile.role === "farmer" ? "./dashboard.html" : "./login.html"
    );
    return null;
  }

  return profile;
}

export function redirectOnAdminSignOut(supabase) {
  return supabase.auth.onAuthStateChange((event) => {
    if (event === "SIGNED_OUT") {
      window.location.replace("./login.html");
    }
  });
}
