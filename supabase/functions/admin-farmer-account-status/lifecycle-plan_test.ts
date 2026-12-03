
export type AuthAccessState =
  | "active"
  | "banned"
  | "pending_ban"
  | "pending_unban";

export interface AccountLifecycleSnapshot {
  is_active: boolean;
  auth_access_state: AuthAccessState;
}

export type LifecycleAction =
  | "set_inactive"
  | "ban_auth"
  | "finalize_banned"
  | "set_active"
  | "unban_auth"
  | "finalize_active";

/**
 * Plans the operations required to transition a Farmer account.
 *
 * A pending Auth operation may only be retried in its original
 * direction. Reversing the requested status while an Auth
 * operation is pending is rejected.
 *
 * This function only plans operations. It does not access
 * Supabase or modify any account.
 */
export function planFarmerAccountStatus(
  snapshot: AccountLifecycleSnapshot,
  desiredActive: boolean,
): LifecycleAction[] {
  const { is_active, auth_access_state } = snapshot;

  if (
    is_active === true &&
    auth_access_state === "active"
  ) {
    return desiredActive
      ? []
      : [
        "set_inactive",
        "ban_auth",
        "finalize_banned",
      ];
  }

  if (
    is_active === false &&
    auth_access_state === "banned"
  ) {
    return desiredActive
      ? [
        "set_active",
        "unban_auth",
        "finalize_active",
      ]
      : [];
  }

  if (
    is_active === false &&
    auth_access_state === "pending_ban"
  ) {
    if (desiredActive) {
      throw new Error(
        "LIFECYCLE_OPERATION_IN_PROGRESS: deactivation must finish before reactivation.",
      );
    }

    return [
      "ban_auth",
      "finalize_banned",
    ];
  }

  if (
    is_active === true &&
    auth_access_state === "pending_unban"
  ) {
    if (!desiredActive) {
      throw new Error(
        "LIFECYCLE_OPERATION_IN_PROGRESS: reactivation must finish before deactivation.",
      );
    }

    return [
      "unban_auth",
      "finalize_active",
    ];
  }

  throw new Error(
    `INCONSISTENT_ACCOUNT_STATE: is_active=${is_active}, auth_access_state=${auth_access_state}`,
  );
}
