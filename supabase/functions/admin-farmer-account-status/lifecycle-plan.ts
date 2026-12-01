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
 * Pending Auth operations are always completed first before
 * starting an opposite account-status transition.
 *
 * This function only plans operations. It does not access
 * Supabase or modify any account.
 */
export function planFarmerAccountStatus(
  snapshot: AccountLifecycleSnapshot,
  desiredActive: boolean,
): LifecycleAction[] {
  const { is_active, auth_access_state } = snapshot;

  // Consistent active account.
  if (is_active === true && auth_access_state === "active") {
    return desiredActive ? [] : [
      "set_inactive",
      "ban_auth",
      "finalize_banned",
    ];
  }

  // Consistent inactive account.
  if (is_active === false && auth_access_state === "banned") {
    return desiredActive
      ? [
        "set_active",
        "unban_auth",
        "finalize_active",
      ]
      : [];
  }

  // Previous deactivation was interrupted.
  if (is_active === false && auth_access_state === "pending_ban") {
    const completeBan: LifecycleAction[] = [
      "ban_auth",
      "finalize_banned",
    ];

    return desiredActive
      ? [
        ...completeBan,
        "set_active",
        "unban_auth",
        "finalize_active",
      ]
      : completeBan;
  }

  // Previous reactivation was interrupted.
  if (is_active === true && auth_access_state === "pending_unban") {
    const completeUnban: LifecycleAction[] = [
      "unban_auth",
      "finalize_active",
    ];

    return desiredActive ? completeUnban : [
      ...completeUnban,
      "set_inactive",
      "ban_auth",
      "finalize_banned",
    ];
  }

  // Any unknown or inconsistent state must fail closed.
  throw new Error(
    `INCONSISTENT_ACCOUNT_STATE: is_active=${is_active}, auth_access_state=${auth_access_state}`,
  );
}
