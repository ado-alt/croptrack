
import {
  type LifecycleDependencies,
  runFarmerLifecycle,
} from "./lifecycle-service.ts";

import type {
  AccountLifecycleSnapshot,
  LifecycleAction,
} from "./lifecycle-plan.ts";

function assertEqual(
  actual: unknown,
  expected: unknown,
  message: string,
) {
  if (actual !== expected) {
    throw new Error(
      `${message}: expected ${String(expected)}, got ${String(actual)}`,
    );
  }
}

function assertActions(
  actual: LifecycleAction[],
  expected: LifecycleAction[],
  message: string,
) {
  assertEqual(
    JSON.stringify(actual),
    JSON.stringify(expected),
    message,
  );
}

const active: AccountLifecycleSnapshot = {
  is_active: true,
  auth_access_state: "active",
};

const inactive: AccountLifecycleSnapshot = {
  is_active: false,
  auth_access_state: "banned",
};

function createDependencies(
  calls: string[],
  currentSnapshot: AccountLifecycleSnapshot = active,
): LifecycleDependencies {
  return {
    getAccountSnapshot: async () => currentSnapshot,

    setAccountStatus: async (isActive) => {
      calls.push(`status:${isActive}`);

      return {
        ok: true,
        code: "UPDATED",
        is_active: isActive,
        auth_access_state: isActive ? "pending_unban" : "pending_ban",
      };
    },

    updateAuthBan: async (banned) => {
      calls.push(banned ? "auth:ban" : "auth:unban");
    },

    finalizeAuthState: async (expectedActive, newState) => {
      calls.push(`finalize:${expectedActive}:${newState}`);

      return {
        ok: true,
        code: "UPDATED",
        auth_access_state: newState,
      };
    },
  };
}

Deno.test("Deactivation executes database, Auth ban, and finalization", async () => {
  const calls: string[] = [];
  const dependencies = createDependencies(calls, active);

  const result = await runFarmerLifecycle(
    active,
    false,
    dependencies,
  );

  assertEqual(result.ok, true, "Deactivation should succeed");

  assertEqual(
    JSON.stringify(calls),
    JSON.stringify([
      "status:false",
      "auth:ban",
      "finalize:false:banned",
    ]),
    "Deactivation operation order is incorrect",
  );
});

Deno.test("Reactivation executes database, Auth unban, and finalization", async () => {
  const calls: string[] = [];
  const dependencies = createDependencies(calls, inactive);

  const result = await runFarmerLifecycle(
    inactive,
    true,
    dependencies,
  );

  assertEqual(result.ok, true, "Reactivation should succeed");

  assertEqual(
    JSON.stringify(calls),
    JSON.stringify([
      "status:true",
      "auth:unban",
      "finalize:true:active",
    ]),
    "Reactivation operation order is incorrect",
  );
});

Deno.test("Pending ban is completed before reactivation", async () => {
  const calls: string[] = [];

  const pendingBan: AccountLifecycleSnapshot = {
    is_active: false,
    auth_access_state: "pending_ban",
  };

  const dependencies = createDependencies(calls, pendingBan);

  const result = await runFarmerLifecycle(
    pendingBan,
    true,
    dependencies,
  );

  assertEqual(result.ok, true, "Recovery should succeed");

  assertEqual(
    JSON.stringify(calls),
    JSON.stringify([
      "auth:ban",
      "finalize:false:banned",
      "status:true",
      "auth:unban",
      "finalize:true:active",
    ]),
    "Pending ban recovery order is incorrect",
  );
});

Deno.test("Auth ban failure leaves account in pending state", async () => {
  const calls: string[] = [];
  const dependencies = createDependencies(calls, active);

  dependencies.updateAuthBan = async (banned) => {
    calls.push(banned ? "auth:ban" : "auth:unban");
    throw new Error("Simulated Auth failure");
  };

  const result = await runFarmerLifecycle(
    active,
    false,
    dependencies,
  );

  assertEqual(result.ok, false, "Operation should fail");

  assertEqual(
    result.failedAction,
    "ban_auth",
    "Failed action should be identified",
  );

  assertActions(
    result.completedActions,
    ["set_inactive"],
    "Only database status update should be completed",
  );

  assertEqual(
    calls.includes("finalize:false:banned"),
    false,
    "Auth finalization must not run after ban failure",
  );
});

Deno.test("Database status failure prevents Auth operations", async () => {
  const calls: string[] = [];
  const dependencies = createDependencies(calls, active);

  dependencies.setAccountStatus = async (isActive) => {
    calls.push(`status:${isActive}`);

    return {
      ok: false,
      code: "ACTOR_NOT_ADMIN",
      is_active: true,
      auth_access_state: "active",
    };
  };

  const result = await runFarmerLifecycle(
    active,
    false,
    dependencies,
  );

  assertEqual(result.ok, false, "Operation should fail");

  assertEqual(
    result.failedAction,
    "set_inactive",
    "Database failure should be identified",
  );

  assertEqual(
    calls.includes("auth:ban"),
    false,
    "Auth ban must not happen after database failure",
  );
});

Deno.test("Failed Auth finalization remains retryable", async () => {
  const calls: string[] = [];
  const dependencies = createDependencies(calls, active);

  dependencies.finalizeAuthState = async (expectedActive, newState) => {
    calls.push(`finalize:${expectedActive}:${newState}`);

    return {
      ok: false,
      code: "AUTH_STATE_NOT_PENDING",
      auth_access_state: "pending_ban",
    };
  };

  const result = await runFarmerLifecycle(
    active,
    false,
    dependencies,
  );

  assertEqual(result.ok, false, "Finalization should fail");

  assertEqual(
    result.failedAction,
    "finalize_banned",
    "Finalization failure should be identified",
  );

  assertActions(
    result.completedActions,
    ["set_inactive", "ban_auth"],
    "Database deactivation and Auth ban should remain completed",
  );
});

Deno.test("Already active account requires no Auth operation", async () => {
  const calls: string[] = [];
  const dependencies = createDependencies(calls, active);

  const result = await runFarmerLifecycle(
    active,
    true,
    dependencies,
  );

  assertEqual(result.ok, true, "No-op should succeed");

  assertActions(
    result.completedActions,
    [],
    "No operation should be completed",
  );

  assertActions(
    calls as LifecycleAction[],
    [],
    "No lifecycle operations should be called",
  );
});

Deno.test("Lifecycle must use the latest account snapshot instead of stale data", async () => {
  const calls: string[] = [];
  const dependencies = createDependencies(calls, inactive);

  dependencies.getAccountSnapshot = async () => {
    calls.push("snapshot:latest");
    return inactive;
  };

  const result = await runFarmerLifecycle(
    active,
    true,
    dependencies,
  );

  assertEqual(
    result.ok,
    true,
    "Lifecycle should reconcile using the latest account state",
  );

  assertEqual(
    calls[0],
    "snapshot:latest",
    "Latest account state must be loaded before planning actions",
  );

  assertEqual(
    JSON.stringify(calls.slice(1)),
    JSON.stringify([
      "status:true",
      "auth:unban",
      "finalize:true:active",
    ]),
    "Lifecycle should reactivate the account using its latest state",
  );
});

Deno.test("Retry completes deactivation after Auth finalization failure", async () => {
  const calls: string[] = [];

  let snapshot: AccountLifecycleSnapshot = active;
  let finalizationAttempts = 0;

  const dependencies = createDependencies(calls, active);

  dependencies.getAccountSnapshot = async () => snapshot;

  dependencies.setAccountStatus = async (isActive) => {
    calls.push(`status:${isActive}`);

    snapshot = {
      is_active: isActive,
      auth_access_state: isActive ? "pending_unban" : "pending_ban",
    };

    return {
      ok: true,
      code: "UPDATED",
      is_active: isActive,
      auth_access_state: snapshot.auth_access_state,
    };
  };

  dependencies.finalizeAuthState = async (expectedActive, newState) => {
    calls.push(`finalize:${expectedActive}:${newState}`);
    finalizationAttempts++;

    if (finalizationAttempts === 1) {
      return {
        ok: false,
        code: "FINALIZATION_FAILED",
        auth_access_state: "pending_ban",
      };
    }

    snapshot = {
      is_active: expectedActive,
      auth_access_state: newState,
    };

    return {
      ok: true,
      code: "UPDATED",
      auth_access_state: newState,
    };
  };

  const firstAttempt = await runFarmerLifecycle(
    active,
    false,
    dependencies,
  );

  assertEqual(
    firstAttempt.ok,
    false,
    "First attempt should fail",
  );

  const retry = await runFarmerLifecycle(
    active,
    false,
    dependencies,
  );

  assertEqual(
    retry.ok,
    true,
    "Retry should complete deactivation",
  );

  assertEqual(
    snapshot.auth_access_state,
    "banned",
    "Account should finish in the banned state",
  );

  assertEqual(
    finalizationAttempts,
    2,
    "Finalization should be attempted twice",
  );
});

Deno.test("Retry completes reactivation after Auth unban failure", async () => {
  const calls: string[] = [];

  let snapshot: AccountLifecycleSnapshot = inactive;
  let unbanAttempts = 0;

  const dependencies = createDependencies(calls, inactive);

  dependencies.getAccountSnapshot = async () => snapshot;

  dependencies.setAccountStatus = async (isActive) => {
    calls.push(`status:${isActive}`);

    snapshot = {
      is_active: isActive,
      auth_access_state: isActive ? "pending_unban" : "pending_ban",
    };

    return {
      ok: true,
      code: "UPDATED",
      is_active: isActive,
      auth_access_state: snapshot.auth_access_state,
    };
  };

  dependencies.updateAuthBan = async (banned) => {
    calls.push(banned ? "auth:ban" : "auth:unban");

    if (!banned) {
      unbanAttempts++;

      if (unbanAttempts === 1) {
        throw new Error("Simulated Auth unban failure");
      }
    }
  };

  dependencies.finalizeAuthState = async (expectedActive, newState) => {
    calls.push(`finalize:${expectedActive}:${newState}`);

    snapshot = {
      is_active: expectedActive,
      auth_access_state: newState,
    };

    return {
      ok: true,
      code: "UPDATED",
      auth_access_state: newState,
    };
  };

  const firstAttempt = await runFarmerLifecycle(
    inactive,
    true,
    dependencies,
  );

  assertEqual(
    firstAttempt.ok,
    false,
    "First attempt should fail",
  );

  const retry = await runFarmerLifecycle(
    inactive,
    true,
    dependencies,
  );

  assertEqual(
    retry.ok,
    true,
    "Retry should complete reactivation",
  );

  assertEqual(
    snapshot.auth_access_state,
    "active",
    "Account should finish in the active state",
  );

  assertEqual(
    unbanAttempts,
    2,
    "Auth unban should be attempted twice",
  );
});
