
import {
  type AccountLifecycleSnapshot,
  type AuthAccessState,
  planFarmerAccountStatus,
} from "./lifecycle-plan.ts";

import {
  executeLifecycleActions,
  type LifecycleExecutionResult,
  type LifecycleHandlers,
} from "./lifecycle-executor.ts";

export type FinalAuthAccessState = "active" | "banned";

export interface AccountStatusRpcResult {
  ok: boolean;
  code: string;
  is_active: boolean;
  auth_access_state: AuthAccessState;
}

export interface FinalizeAuthStateRpcResult {
  ok: boolean;
  code: string;
  auth_access_state: AuthAccessState;
}

export interface LifecycleDependencies {
  getAccountSnapshot: () => Promise<AccountLifecycleSnapshot>;

  setAccountStatus: (
    active: boolean,
  ) => Promise<AccountStatusRpcResult>;

  updateAuthBan: (
    banned: boolean,
  ) => Promise<void>;

  finalizeAuthState: (
    expectedActive: boolean,
    newState: FinalAuthAccessState,
  ) => Promise<FinalizeAuthStateRpcResult>;
}

/**
 * Runs the Farmer account lifecycle using injected database
 * and Auth operations.
 *
 * The latest account snapshot is loaded before planning actions.
 * Each database operation is checked before continuing.
 * A failed Auth or database operation stops the sequence.
 * Pending database states remain available for retry.
 */
export async function runFarmerLifecycle(
  snapshot: AccountLifecycleSnapshot,
  desiredActive: boolean,
  dependencies: LifecycleDependencies,
): Promise<LifecycleExecutionResult> {
  const latestSnapshot = await dependencies.getAccountSnapshot();

  const actions = planFarmerAccountStatus(
    latestSnapshot,
    desiredActive,
  );

  const setStatus = async (
    active: boolean,
  ): Promise<void> => {
    const expectedState: AuthAccessState = active
      ? "pending_unban"
      : "pending_ban";

    const result = await dependencies.setAccountStatus(active);

    if (
      !result.ok ||
      result.is_active !== active ||
      result.auth_access_state !== expectedState
    ) {
      throw new Error(
        `ACCOUNT_STATUS_UPDATE_FAILED: ${result.code}`,
      );
    }
  };

  const finalizeState = async (
    expectedActive: boolean,
    newState: FinalAuthAccessState,
  ): Promise<void> => {
    const result = await dependencies.finalizeAuthState(
      expectedActive,
      newState,
    );

    if (
      !result.ok ||
      result.auth_access_state !== newState
    ) {
      throw new Error(
        `AUTH_STATE_FINALIZATION_FAILED: ${result.code}`,
      );
    }
  };

  const handlers: LifecycleHandlers = {
    set_inactive: async () => {
      await setStatus(false);
    },

    ban_auth: async () => {
      await dependencies.updateAuthBan(true);
    },

    finalize_banned: async () => {
      await finalizeState(false, "banned");
    },

    set_active: async () => {
      await setStatus(true);
    },

    unban_auth: async () => {
      await dependencies.updateAuthBan(false);
    },

    finalize_active: async () => {
      await finalizeState(true, "active");
    },
  };

  return await executeLifecycleActions(
    actions,
    handlers,
  );
}
