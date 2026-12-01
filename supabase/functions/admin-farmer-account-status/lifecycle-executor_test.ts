import {
  executeLifecycleActions,
  type LifecycleHandlers,
} from "./lifecycle-executor.ts";

import type { LifecycleAction } from "./lifecycle-plan.ts";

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

function createHandlers(
  calls: LifecycleAction[],
): LifecycleHandlers {
  return {
    set_inactive: async () => {
      calls.push("set_inactive");
    },
    ban_auth: async () => {
      calls.push("ban_auth");
    },
    finalize_banned: async () => {
      calls.push("finalize_banned");
    },
    set_active: async () => {
      calls.push("set_active");
    },
    unban_auth: async () => {
      calls.push("unban_auth");
    },
    finalize_active: async () => {
      calls.push("finalize_active");
    },
  };
}

Deno.test("Executes all lifecycle actions in the requested order", async () => {
  const calls: LifecycleAction[] = [];
  const handlers = createHandlers(calls);

  const result = await executeLifecycleActions(
    ["set_inactive", "ban_auth", "finalize_banned"],
    handlers,
  );

  assertEqual(result.ok, true, "Execution should succeed");

  assertActions(
    calls,
    ["set_inactive", "ban_auth", "finalize_banned"],
    "Actions should execute in order",
  );

  assertActions(
    result.completedActions,
    ["set_inactive", "ban_auth", "finalize_banned"],
    "Completed actions should be recorded",
  );
});

Deno.test("Stops immediately when Auth ban fails", async () => {
  const calls: LifecycleAction[] = [];
  const handlers = createHandlers(calls);

  handlers.ban_auth = async () => {
    calls.push("ban_auth");
    throw new Error("Simulated Auth ban failure");
  };

  const result = await executeLifecycleActions(
    ["set_inactive", "ban_auth", "finalize_banned"],
    handlers,
  );

  assertEqual(result.ok, false, "Execution should fail");

  assertActions(
    calls,
    ["set_inactive", "ban_auth"],
    "Actions after the failed ban must not execute",
  );

  assertActions(
    result.completedActions,
    ["set_inactive"],
    "Only successful actions should be recorded",
  );

  assertEqual(
    result.failedAction,
    "ban_auth",
    "Failed action should be identified",
  );
});

Deno.test("Stops when database finalization fails", async () => {
  const calls: LifecycleAction[] = [];
  const handlers = createHandlers(calls);

  handlers.finalize_banned = async () => {
    calls.push("finalize_banned");
    throw new Error("Simulated database finalization failure");
  };

  const result = await executeLifecycleActions(
    ["set_inactive", "ban_auth", "finalize_banned", "set_active"],
    handlers,
  );

  assertEqual(result.ok, false, "Execution should fail");

  assertActions(
    calls,
    ["set_inactive", "ban_auth", "finalize_banned"],
    "Execution must stop after finalization failure",
  );

  assertActions(
    result.completedActions,
    ["set_inactive", "ban_auth"],
    "Successful actions should be preserved",
  );

  assertEqual(
    result.failedAction,
    "finalize_banned",
    "Finalization failure should be identified",
  );
});

Deno.test("An empty lifecycle plan completes successfully", async () => {
  const calls: LifecycleAction[] = [];
  const handlers = createHandlers(calls);

  const result = await executeLifecycleActions([], handlers);

  assertEqual(result.ok, true, "Empty plan should succeed");

  assertActions(
    result.completedActions,
    [],
    "No actions should be recorded",
  );

  assertActions(
    calls,
    [],
    "No handlers should execute",
  );
});
