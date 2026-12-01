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

function createDependencies(
  calls: string[],
): LifecycleDependencies {
  return {
    setAccountStatus: async (active) => {
      calls.push(`status:${active}`);

      return {
        ok: true,
        code: "UPDATED",
        is_active: active,
        auth_access_state: active ? "pending_unban" : "pending_ban",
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

const active: AccountLifecycleSnapshot = {
  is_active: true,
  auth_access_state: "active",
};

const inactive: AccountLifecycleSnapshot = {
  is_active: false,
  auth_access_state: "banned",
};

Deno.test("Deactivation executes database, Auth ban, and finalization", async () => {
  const calls: string[] = [];
  const dependencies = createDependencies(calls);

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
  const dependencies = createDependencies(calls);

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
  const dependencies = createDependencies(calls);

  const result = await runFarmerLifecycle(
    {
      is_active: false,
      auth_access_state: "pending_ban",
    },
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
  const dependencies = createDependencies(calls);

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
  const dependencies = createDependencies(calls);

  dependencies.setAccountStatus = async (active) => {
    calls.push(`status:${active}`);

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
  const dependencies = createDependencies(calls);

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
  const dependencies = createDependencies(calls);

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
    "No dependencies should be called",
  );
});
